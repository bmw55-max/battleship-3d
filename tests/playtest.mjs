import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const cdp = process.env.CDP_URL || 'http://localhost:9222';
const url = process.env.GAME_URL || 'http://localhost:8080';
const screenshots = process.env.SCREENSHOTS;
const deviceScaleFactor = Number(process.env.DEVICE_SCALE_FACTOR || 1);
const target = await fetch(new URL('/json/new?about:blank', cdp), { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(target.webSocketDebuggerUrl);
const defer = ms => new Promise(r => setTimeout(r, ms));
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
const pending = new Map();
const errors = [];
let id = 0;
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description);
};
async function send(method, params = {}) {
  const req = ++id;
  const res = new Promise(r => pending.set(req, r));
  ws.send(JSON.stringify({ id: req, method, params }));
  const { result, error } = await res;
  if (error) throw Error(JSON.stringify(error));
  return result;
}
async function run(code) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}
const state = code => run('(() => { const { S } = window.__battleship; return ' + code + ' })()');
async function until(code) {
  for (let i = 0; i < 150; i++) {
    if (await run(code)) return;
    await defer(100);
  }
  throw Error('Timed out: ' + code);
}
async function mouse(x, y, button = 'left') {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button, clickCount: 1, x, y });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button, clickCount: 1, x, y });
}
async function click(id) {
  const [x, y] = await run('(() => { const el = document.getElementById(' + JSON.stringify(id) + '); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()');
  await mouse(x, y);
}
async function onBoard(name, code) {
  await until(`window.__battleship.cam.view === '${name}' && window.__battleship.cam.t === 1`);
  return run(`(() => {
    const { camera, boards, cellToWorld } = window.__battleship;
    const board = '${name}';
    function screen(p) {
      p.project(camera);
      return [(p.x + 1) * innerWidth / 2, (1 - p.y) * innerHeight / 2];
    }
    function tile(r, c) {
      const p = cellToWorld(board, r, c);
      p.y = 0.13;
      return screen(p);
    }
    ${code}
  })()`);
}
async function board(r, c, name = 'enemy', button = 'left') {
  const [x, y] = await onBoard(name, `return tile(${r}, ${c})`);
  for (let i = 0; i < 150; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    if (await state(`S.hover?.board === '${name}' && S.hover.r === ${r} && S.hover.c === ${c}`)) {
      return mouse(x, y, button);
    }
    await defer(100);
  }
  throw Error(`Camera did not settle on ${name} tile ${r},${c}`);
}
function blockedTiles(name) {
  return onBoard(name, `
    const blocked = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const el = document.elementFromPoint(...tile(r, c));
      if (el?.id !== 'scene') blocked.push('ABCDEFGHIJ'[r] + (c + 1) + ':' + (el?.closest('[id]')?.id || el?.tagName));
    }
    return blocked;
  `);
}
function overlappingPowers(name) {
  return onBoard(name, `
    const panels = [...document.querySelectorAll('.fleet-panel')].map(el => [el.id, el.getBoundingClientRect()]);
    const labels = Object.entries(boards).map(([side, group]) => {
      const label = group.getObjectByName('board-title');
      const center = label.getWorldPosition(label.position.clone());
      const right = center.clone().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(label.scale.x / 2);
      const up = center.clone().setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(label.scale.y / 2);
      const [left, top] = screen(center.clone().sub(right).add(up));
      const [r, bottom] = screen(center.clone().add(right).sub(up));
      return [side + ' board title', { left, top, right: r, bottom }];
    });
    const overlaps = [];
    for (const el of document.querySelectorAll('#powers > *')) {
      const r = el.getBoundingClientRect();
      for (const [id, other] of [...panels, ...labels]) {
        if (Math.max(r.left, other.left) < Math.min(r.right, other.right) &&
            Math.max(r.top, other.top) < Math.min(r.bottom, other.bottom)) overlaps.push(el.id + ':' + id);
      }
    }
    return overlaps;
  `);
}
async function resize(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  await until(`(() => {
    const canvas = document.querySelector('#scene')?.getBoundingClientRect();
    return innerWidth === ${width} && innerHeight === ${height} &&
      (!canvas || (canvas.width === innerWidth && canvas.height === innerHeight));
  })()`);
}
async function setup(width, height) {
  await resize(width, height);
  await send('Page.navigate', { url });
  await until('!!window.__battleship');
  await run('window.__battleship.timeScale = 6');
}
const status = 'document.querySelector("#status-text").textContent';
const overlappingAudio = `(() => {
  const controls = [...document.querySelectorAll('#placement-controls button, #view-controls button, #powers button, #streak')];
  const audio = [...document.querySelectorAll('#btn-mute, #btn-music')].map(el => el.getBoundingClientRect());
  return controls.filter(el => {
    const r = el.getBoundingClientRect();
    return audio.some(m => Math.max(r.left, m.left) < Math.min(r.right, m.right) &&
      Math.max(r.top, m.top) < Math.min(r.bottom, m.bottom));
  }).map(el => el.id);
})()`;
async function ready() {
  await click('btn-ready');
  await until('window.__battleship.S.turn === "me"');
  await defer(1200);
}
async function shot(r, c) {
  await board(r, c);
  await until(`window.__battleship.S.enemyGrid[${r}][${c}] !== 0`);
}
async function snap(name) {
  if (!screenshots) return;
  await mkdir(screenshots, { recursive: true });
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(screenshots, name + '.png'), Buffer.from(data, 'base64'));
}
const shortDesktopSizes = [[800, 360], [1024, 320]];
const landscapeSizes = [[667, 375], [568, 320], [740, 360], ...shortDesktopSizes];
const desktopSizes = [[800, 560], [800, 720], [900, 590], [1024, 640], [1100, 720], [1280, 720]];
const storySizes = [...desktopSizes, ...shortDesktopSizes];
const describeSizes = (sizes) => sizes.map(([w, h]) => `${w}×${h}`).join(', ');
async function checkBoardSizes(name, sizes, withFleetLists = false) {
  for (const [width, height] of sizes) {
    await resize(width, height);
    assert.deepEqual(await blockedTiles(name), [], `${width}×${height} ${name} tiles blocked`);
    assert.deepEqual(await run(overlappingAudio), [], `${width}×${height} controls overlap audio`);
    if (withFleetLists) {
      await click('btn-fleets');
      assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'flex');
      assert.deepEqual(await blockedTiles(name), [], `${width}×${height} tiles blocked by fleet lists`);
      await click('btn-fleets');
      assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'none');
      if (width === 667) await snap('landscape-battle');
    }
  }
}
async function checkDesktopBattle(mode) {
  for (const name of ['enemy', 'mine']) {
    if (name === 'mine') await click('btn-view-mine');
    for (const [width, height] of desktopSizes) {
      await resize(width, height);
      assert.deepEqual(await blockedTiles(name), [], `${mode} ${width}×${height} ${name} tiles blocked`);
      assert.deepEqual(await run(overlappingAudio), [], `${mode} ${width}×${height} controls overlap audio`);
      assert.deepEqual(await overlappingPowers(name), [], `${mode} ${width}×${height} ${name} powers overlap HUD`);
      if (mode === 'Classic' && name === 'enemy' && width === 900) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
        await until('!document.querySelector("#toast").classList.contains("show")');
        await snap('desktop-900x590-hud');
      }
    }
  }
  await click('btn-view-enemy');
  await until('window.__battleship.cam.view === "enemy" && window.__battleship.cam.t === 1');
  console.log(`${mode}: powers clear of fleet panels, board labels and all 100 tile centers in both views at ${describeSizes(desktopSizes)}`);
}
try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.origin === ${JSON.stringify(new URL(url).origin)}) {
      let seed = 1942;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    }
  ` });
  await setup(1280, 800);
  await click('btn-ai');
  assert.match(await run(status), /^0\/5 deployed · Place .+ on water\./);
  await defer(900);
  await board(0, 0, 'mine');
  assert.equal(await state('S.myShips.length'), 1);
  await click('btn-rotate');
  await board(0, 0, 'mine');
  assert.equal(await state('S.myShips.length'), 0);
  await click('btn-random');
  assert.equal(await state('S.myShips.length'), 5);
  await click('btn-clear');
  assert.equal(await run('document.querySelector("#btn-ready").disabled'), true);
  await click('btn-random');
  await checkBoardSizes('mine', [...landscapeSizes, ...desktopSizes]);
  await resize(1280, 800);
  await ready();
  await checkBoardSizes('enemy', landscapeSizes, true);
  await checkDesktopBattle('Classic');
  await resize(1280, 800);
  console.log(`Classic: all 100 tile centers clear in placement and battle at ${describeSizes([...landscapeSizes, ...desktopSizes])}`);
  const piece = await state('S.aiShips.find(x => x.len === 2).cells');
  await shot(...piece[0]);
  await until('!window.__battleship.S.busy');
  assert.equal(await state('S.turn'), 'me');
  await board(...piece[0]);
  assert.equal(await state('S.busy'), false);
  await shot(...piece[1]);
  await until('!window.__battleship.S.busy');
  assert.equal(await state('S.enemySunk.length'), 1);
  await defer(1000);
  console.log('Classic: placement, rotate, move, random, clear, hit keeps turn, duplicate ignored, sink counted');
  const miss = await state('Array.from({length: 100}, (_, i) => [Math.floor(i / 10), i % 10]).find(([r,c]) => !S.aiShips.some(x => x.cells.some(([rr,cc]) => rr === r && cc === c)))');
  await shot(...miss);
  await until('window.__battleship.S.turn === "them"');
  await until('window.__battleship.S.turn === "me" && !window.__battleship.S.busy');
  assert.ok(await state('S.myGrid.flat().some(Boolean)'));
  console.log('Classic: miss hands off to AI and control returns after AI miss');
  await defer(1000);
  const middle = await state('S.aiShips.flatMap(x => x.cells).find(([r,c]) => S.enemyGrid[r][c] === 0)');
  await board(...middle, 'enemy', 'middle');
  assert.equal(await state('S.busy'), false);
  assert.equal(await state(`S.enemyGrid[${middle[0]}][${middle[1]}]`), 0);
  console.log('Middle mouse does not fire a shot');
  // Set up a late-game board with an exhausted strike area without playing nine extra turns.
  const original = await state('S.enemyGrid.slice(0,3).map(row => row.slice(0,3))');
  await run('window.__battleship.tryCheat("AIRSTRIKE"); for (let r=0;r<3;r++) for(let c=0;c<3;c++) window.__battleship.S.enemyGrid[r][c]=1');
  const strikes = await state('S.powers.me.strike');
  await click('pw-strike');
  await board(1, 1);
  assert.deepEqual(await state('[S.powers.me.strike, S.turn, S.armed, S.busy]'), [strikes, 'me', 'strike', false]);
  assert.match(await run(status), /No new targets/);
  await until('!document.querySelector("#toast").classList.contains("show")');
  await snap('classic-strike-feedback');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
  assert.equal(await state('S.armed'), null);
  assert.match(await run(status), /Pick a target/);
  await click('btn-view-mine');
  await click('pw-strike');
  await defer(1400);
  await board(1, 1, 'enemy', 'right');
  assert.equal(await state('S.hover.board'), 'enemy');
  assert.equal(await state('S.armed'), null);
  console.log('Exhausted Air Strike keeps the charge and turn; Escape and right-click cancel; arming restores enemy view');
  await run(`window.__battleship.tryCheat("NUCLEAR"); ${JSON.stringify(original)}.forEach((row,r) => row.forEach((cell,c) => window.__battleship.S.enemyGrid[r][c] = cell))`);
  await click('pw-nuke');
  await until('!document.querySelector("#message").classList.contains("hidden")');
  assert.equal(await run('document.querySelector("#message-title").textContent'), 'VICTORY!');
  await click('btn-again');
  assert.equal(await state('S.phase'), 'placement');
  assert.deepEqual(await state('[S.myShips.length,S.enemySunk.length,S.enemyGrid.flat().filter(Boolean).length,S.powers.me.nuke]'), [0, 0, 0, 0]);
  console.log('Classic: win overlay and fresh board on Play Again');
  await setup(320, 568);
  await run('document.querySelector(\'[data-navy="usn"]\').click()');
  await click('btn-story');
  await click('btn-brief-reset');
  assert.match(await run('document.querySelector("#brief-title").textContent'), /Saipan/);
  await click('btn-brief-go');
  assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'none');
  assert.match(await run(status), /^0\/9 deployed · Place .+ on water\./);
  await click('btn-random');
  assert.deepEqual(await run(overlappingAudio), []);
  assert.deepEqual(await blockedTiles('mine'), [], '320×568 placement tiles blocked');
  assert.match(await run(status), /^9\/9 deployed · Ready for battle/);
  assert.deepEqual(await state('[S.myShips.length,S.myShips.filter(x => x.kind === "land").length,S.quota]'), [9, 4, 5]);
  await checkBoardSizes('mine', storySizes);
  await resize(320, 568);
  await defer(800);
  await snap('mobile-story-placement');
  await ready();
  await checkBoardSizes('enemy', shortDesktopSizes);
  await checkDesktopBattle('Story');
  await resize(320, 568);
  console.log(`Story: all 100 tile centers clear in placement and battle at ${describeSizes(storySizes)}`);
  assert.deepEqual(await run(overlappingAudio), []);
  assert.deepEqual(await blockedTiles('enemy'), [], '320×568 battle tiles blocked');
  assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'none');
  await click('btn-fleets');
  assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'flex');
  await board(9, 4);
  assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'none');
  assert.deepEqual(await state('[S.enemyGrid[9][4], S.turn, S.busy]'), [0, 'me', false]);
  await snap('mobile-story-battle');
  await run('window.__battleship.tryCheat("NUCLEAR")');
  await click('pw-nuke');
  await until('!document.querySelector("#message").classList.contains("hidden")');
  await click('btn-again');
  assert.match(await run('document.querySelector("#brief-title").textContent'), /Iwo Jima/);
  console.log('320px Story: clear board, board tap closes fleet lists without firing, nine-piece deployment, Saipan → Iwo Jima');

  await setup(1024, 320);
  await click('btn-command');
  assert.equal(await state('S.mode'), 'command');
  assert.equal(await run(`(() => {
    const pips = [...document.querySelectorAll('#fleets .pips')];
    return pips.length > 0 && pips.every(el => el.textContent && el.getBoundingClientRect().width > 0);
  })()`), true);
  console.log('1024×320 Fleet Command: ship condition indicators remain visible');

  // Fleet Command: shuffle, begin, HUD layout & camera framing across viewports
  await click('cmd-shuffle');
  await click('cmd-begin');
  await until('window.__battleship.command.phase === "battle" && window.__battleship.command.turn === "me"');
  await defer(400);
  const cmdSizes = [[1280, 720], [1024, 640], [900, 590], [800, 560], [1024, 320], [800, 360], [667, 375], [375, 667], [320, 568]];
  for (const [w, h] of cmdSizes) {
    await resize(w, h);
    await defer(250);
    const check = await run(`(() => {
      const { camera } = window.__battleship;
      const blocked = [];
      for (let r = 0; r < 16; r++) for (let c = 0; c < 10; c++) {
        const p = new (camera.position.constructor)(-4.5 + c, 0.13, -7.5 + r);
        p.project(camera);
        const x = (p.x + 1) * innerWidth / 2, y = (1 - p.y) * innerHeight / 2;
        if (x < 0 || x > innerWidth || y < 0 || y > innerHeight) { blocked.push(r + ',' + c + ':OFFSCREEN'); continue; }
        const el = document.elementFromPoint(x, y);
        if (el?.id !== 'scene') blocked.push(r + ',' + c + ':' + (el?.closest('[id]')?.id || el?.tagName));
      }
      const hudEls = ['#cmd-panel', '#btn-music', '#btn-mute', '#btn-fleets', '#status-bar', '#my-fleet-panel', '#enemy-fleet-panel']
        .map(s => [s, document.querySelector(s)])
        .filter(([, el]) => el && getComputedStyle(el).display !== 'none' && !el.classList.contains('hidden') && el.getBoundingClientRect().width > 0)
        .map(([s, el]) => [s, el.getBoundingClientRect()]);
      const overlaps = [];
      for (let i = 0; i < hudEls.length; i++) for (let j = i + 1; j < hudEls.length; j++) {
        const [a, ra] = hudEls[i], [b, rb] = hudEls[j];
        if (Math.max(ra.left, rb.left) < Math.min(ra.right, rb.right) && Math.max(ra.top, rb.top) < Math.min(ra.bottom, rb.bottom)) {
          overlaps.push(a + '<->' + b);
        }
      }
      return { blocked, overlaps };
    })()`);
    assert.deepEqual(check.blocked, [], `Fleet Command ${w}×${h} tiles blocked`);
    assert.deepEqual(check.overlaps, [], `Fleet Command ${w}×${h} HUD overlaps`);
    if (w === 800 && h === 560) {
      await until('!document.querySelector("#toast").classList.contains("show")');
      await snap('command-desktop-800x560');
    }
    if (w === 1024 && h === 320) {
      await snap('command-short-1024x320');
      await click('btn-music');
      await defer(150);
      const panelBounds = await run(`(() => {
        const r = document.getElementById('music-panel').getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, h: innerHeight };
      })()`);
      assert.ok(panelBounds.top >= 0 && panelBounds.bottom <= panelBounds.h, `1024×320 music panel clipped: ${JSON.stringify(panelBounds)}`);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
      assert.equal(await run('document.getElementById("music-panel").classList.contains("hidden")'), true);
    }
    if (w === 375 && h === 667) {
      await snap('command-mobile-375x667');
      await click('btn-fleets');
      assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'flex');
      await mouse(188, 340);
      assert.equal(await run('getComputedStyle(document.querySelector("#fleets")).display'), 'none');
    }
  }
  console.log(`Fleet Command: all 160 tiles clear and zero HUD overlaps at ${describeSizes(cmdSizes)}`);

  // Fleet Command: gameplay mechanics, fog of war, movement, capabilities, AI memory
  await resize(1280, 720);
  await defer(300);
  // Click ship in fleet list selects it
  await run('document.querySelector("#my-fleet-list li[data-ship=carrier]").click()');
  assert.equal(await run('window.__battleship.command.sel?.key'), 'carrier');
  // Middle click does not act
  const carrierActedBefore = await run('window.__battleship.command.sel.acted');
  await mouse(640, 360, 'middle');
  assert.equal(await run('window.__battleship.command.sel.acted'), carrierActedBefore);
  // Clicking outside open music panel closes panel without issuing a board order
  await click('btn-music');
  await defer(150);
  assert.equal(await run('document.getElementById("music-panel").classList.contains("hidden")'), false);
  await mouse(640, 360, 'left');
  assert.equal(await run('document.getElementById("music-panel").classList.contains("hidden")'), true);
  assert.equal(await run('window.__battleship.command.raid.length'), 0);

  // Verify fog of war, stealth sub, moveTargets not leaking hidden enemies, moving fires, and AI memory
  const mechanics = await run(`(async () => {
    const cmd = window.__battleship.command;
    const sub = cmd.ships.find(s => s.side === 'ai' && s.key === 'submarine');
    const divRes = cmd.resolveShot('me', sub.r, sub.c, { plane: true });
    // Put an unspotted enemy right 2 squares ahead of player submarine and verify moveTargets doesn't leak it
    const mySub = cmd.ships.find(s => s.side === 'me' && s.key === 'submarine');
    const hiddenEnemy = cmd.ships.find(s => s.side === 'ai' && s.key === 'destroyer');
    // Move everyone clear first
    cmd.ships.filter(s => s.side === 'me' && s !== mySub).forEach((s, i) => { s.r = 11; s.c = i * 2; cmd._place(s); });
    cmd.ships.filter(s => s.side === 'ai' && s !== hiddenEnemy).forEach((s, i) => { s.r = 0; s.c = i * 2; cmd._place(s); });
    mySub.r = 8; mySub.c = 5; cmd._place(mySub);
    hiddenEnemy.r = 5; hiddenEnemy.c = 5; cmd._place(hiddenEnemy);
    cmd._refresh();
    const hiddenNotSpotted = !cmd.spotted('me', hiddenEnemy);
    const mvKeys = [...cmd.moveTargets(mySub).keys()];
    const noLeak = mvKeys.includes(6 * 10 + 5); // bow at row 6 (2 squares ahead) must still be offered!
    // Damage mySub and move it 1 square right, verify fire emitter moves with it
    const hitRes = cmd.resolveShot('ai', mySub.r, mySub.c);
    cmd._impact('ai', hitRes, true);
    const fireBeforeX = mySub.fires[0]?.emitter.pos.x;
    const aiMemHasAdj = cmd.aiMemory.some(([r, c]) => (r === mySub.r - 1 || r === mySub.r + 1) && c === mySub.c)
      && !cmd.aiMemory.some(([r, c]) => r === mySub.r && c === mySub.c);
    await cmd.move(mySub, mySub.r, mySub.c + 1);
    const fireAfterX = mySub.fires[0]?.emitter.pos.x;
    const fireMoved = Math.abs((fireAfterX - fireBeforeX) - 1) < 0.05;
    // Verify AI memory prunes misses
    const missCell = cmd.aiMemory[0];
    if (missCell) cmd._impact('ai', { r: missCell[0], c: missCell[1], hit: false }, true);
    const missPruned = !missCell || !cmd.aiMemory.some(([r, c]) => r === missCell[0] && c === missCell[1]);
    return { dived: !!divRes.dived, hiddenNotSpotted, noLeak, aiMemHasAdj, fireMoved, missPruned };
  })()`);
  assert.deepEqual(mechanics, { dived: true, hiddenNotSpotted: true, noLeak: true, aiMemHasAdj: true, fireMoved: true, missPruned: true });
  // End turn and verify AI completes its turn cleanly and returns control
  await click('cmd-end');
  await until('window.__battleship.command.turn === "me" && !window.__battleship.command.busy');
  console.log('Fleet Command: fleet list selection, fog of war, stealth sub, moving fires, AI memory, and turn handoff verified');

  // Music modes: theme switching, valid custom audio upload & deletion, invalid file rejection
  await click('btn-music');
  await defer(150);
  await run('document.querySelector("#song-list li[data-id=march] button.pick").click()');
  await defer(150);
  assert.equal(await run('window.__battleship.audio.song?.id'), 'march');
  assert.equal(await run('document.getElementById("song-name").textContent'), 'Dive Bomber March');
  assert.equal(await run('localStorage.getItem("battleship-song")'), 'march');
  // Upload valid minimal WAV file via #song-file
  const uploadOk = await run(`(async () => {
    const before = document.querySelectorAll('#song-list li[data-id^="custom:"]').length;
    const buf = new ArrayBuffer(44 + 800);
    const v = new DataView(buf);
    const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + 800, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, 'data'); v.setUint32(40, 800, true);
    new Uint8Array(buf, 44).fill(128);
    const file = new File([buf], 'Test Anthem Very Long Track Name For Truncation Check.wav', { type: 'audio/wav' });
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.getElementById('song-file');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    for (let i = 0; i < 40; i++) {
      if (document.querySelectorAll('#song-list li[data-id^="custom:"]').length > before && window.__battleship.audio.song === null) return true;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  })()`);
  assert.equal(uploadOk, true, 'Valid custom WAV upload should be added and selected');
  assert.equal(await run('window.__battleship.audio.song'), null);
  await snap('music-custom-track');
  // Verify long custom track name on #btn-music does not overlap #cmd-panel at 800×560
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape' });
  await resize(800, 560);
  await defer(200);
  const customOverlap = await run(`(() => {
    const a = document.getElementById('btn-music').getBoundingClientRect();
    const b = document.getElementById('cmd-panel').getBoundingClientRect();
    return Math.max(a.left, b.left) < Math.min(a.right, b.right) && Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom);
  })()`);
  assert.equal(customOverlap, false, 'Long custom track name on #btn-music must not overlap #cmd-panel at 800×560');
  await resize(1280, 720);
  await click('btn-music');
  await defer(150);
  // Upload invalid file -> should reject with toast and NOT add another custom song
  const customCountBefore = await run('document.querySelectorAll("#song-list li[data-id^=\'custom:\']").length');
  await run(`(async () => {
    const bad = new File(['not audio data'], 'broken.mp3', { type: 'audio/mpeg' });
    const dt = new DataTransfer(); dt.items.add(bad);
    const input = document.getElementById('song-file');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 400));
  })()`);
  assert.equal(await run('document.querySelectorAll("#song-list li[data-id^=\'custom:\']").length'), customCountBefore);
  assert.match(await run('document.getElementById("toast").textContent'), /UNSUPPORTED AUDIO FILE/);
  // Delete the uploaded custom song -> falls back cleanly to Battle Stations
  await run('document.querySelector("#song-list li.selected button.del").click()');
  await until(`window.__battleship.audio.song?.id === "battle" && document.querySelectorAll("#song-list li[data-id^='custom:']").length === ${customCountBefore - 1}`);
  console.log('Music modes: theme switching, custom audio upload/delete, invalid file rejection, and panel bounds verified');

  assert.deepEqual(errors, []);
  console.log('No uncaught browser errors');
} finally {
  ws.close();
  await fetch(new URL('/json/close/' + target.id, cdp));
}
