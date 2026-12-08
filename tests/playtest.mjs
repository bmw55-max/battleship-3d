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

  assert.deepEqual(errors, []);
  console.log('No uncaught browser errors');
} finally {
  ws.close();
  await fetch(new URL('/json/close/' + target.id, cdp));
}
