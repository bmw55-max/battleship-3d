import * as THREE from 'three';
import { createWorld, cellToWorld, worldToCell, BOARD_X, createMarker } from './world.js';
import { FLEET, createShipModel, makeGhost, charShip, createBomb, createBomber } from './ships.js';
import { NAVIES, otherNavy, flagURL } from './navies.js';
import { Effects } from './effects.js';
import { AudioEngine } from './audio.js';
import { AI } from './ai.js';
import { Net } from './net.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LETTERS = 'ABCDEFGHIJ';
const coord = (r, c) => `${LETTERS[r]}${c + 1}`;

const world = createWorld($('scene'));
const { scene, camera, renderer } = world;
const fx = new Effects(scene);
const audio = new AudioEngine();
const net = new Net();
const layer = new THREE.Group();
scene.add(layer);

// ---------------- State ----------------
const emptyGrid = () => Array.from({ length: 10 }, () => Array(10).fill(0));
const S = {
  mode: 'ai', phase: 'menu', round: 1,
  myShips: [], myGrid: emptyGrid(), enemyGrid: emptyGrid(), enemySunk: [], revealed: new Set(),
  aiShips: [], ai: null, turn: null, busy: false,
  localReady: false, remoteReadyRound: 0, pendingIncoming: [], resultWaiter: null,
  horiz: true, selectedKey: null, hover: null,
  navy: 'usn', enemyNavy: 'ijn',
};
const shipName = (navy, key) => NAVIES[navy].ships[key];
const navyOf = (board) => (board === 'mine' ? S.navy : S.enemyNavy);
const animations = [];

// ---------------- Helpers ----------------
function shipCells(r, c, len, horiz) {
  const cells = [];
  for (let i = 0; i < len; i++) cells.push(horiz ? [r, c + i] : [r + i, c]);
  return cells;
}
function canPlace(ships, r, c, len, horiz) {
  const cells = shipCells(r, c, len, horiz);
  if (cells.some(([rr, cc]) => rr < 0 || cc < 0 || rr > 9 || cc > 9)) return false;
  return !ships.some((s) => s.cells.some(([a, b]) => cells.some(([rr, cc]) => rr === a && cc === b)));
}
function randomFleet(navy = S.navy) {
  const ships = [];
  for (const f of FLEET) {
    for (;;) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * 10), c = Math.floor(Math.random() * 10);
      if (canPlace(ships, r, c, f.len, horiz)) {
        ships.push({ ...f, name: shipName(navy, f.key), r, c, horiz, cells: shipCells(r, c, f.len, horiz), hits: new Set(), sunk: false });
        break;
      }
    }
  }
  return ships;
}
function shipAt(ships, r, c) { return ships.find((s) => s.cells.some(([a, b]) => a === r && b === c)); }

function positionModel(model, board, s) {
  const p = cellToWorld(board, s.r, s.c);
  if (s.horiz) p.x += (s.len - 1) / 2; else p.z += (s.len - 1) / 2;
  model.position.set(p.x, model.userData.baseY ?? 0, p.z);
  model.rotation.order = 'YXZ';
  model.rotation.y = s.horiz ? 0 : -Math.PI / 2;
}
function addShipModel(board, s) {
  const m = createShipModel(s.key, s.len, navyOf(board));
  positionModel(m, board, s);
  m.userData.bob = { phase: Math.random() * 10, sink: 0, sinking: false };
  layer.add(m);
  s.model = m;
  return m;
}

function resolveShot(ships, r, c) {
  const ship = shipAt(ships, r, c);
  if (!ship) return { r, c, hit: false, sunk: null, over: false };
  ship.hits.add(r * 10 + c);
  let sunk = null;
  if (ship.hits.size === ship.len && !ship.sunk) {
    ship.sunk = true;
    sunk = { key: ship.key, name: ship.name, len: ship.len, r: ship.r, c: ship.c, horiz: ship.horiz, cells: ship.cells };
  }
  return { r, c, hit: true, sunk, over: ships.every((s) => s.sunk) };
}

// ---------------- Camera ----------------
const cam = { pos: new THREE.Vector3(0, 12, 26), look: new THREE.Vector3(), fromPos: new THREE.Vector3(), fromLook: new THREE.Vector3(),
  toPos: new THREE.Vector3(), toLook: new THREE.Vector3(), t: 1, dur: 1.2, orbit: true, angle: 0, view: 'overview' };

function viewFor(target) {
  const overview = target === 'overview';
  const W = overview ? 27 : 13.5, H = overview ? 13 : 12.5;
  const cx = overview ? 0 : BOARD_X[target];
  const vfov = (camera.fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const d = Math.max(W / 2 / Math.tan(hfov / 2), H / 2 / Math.tan(vfov / 2)) * 1.08;
  const look = new THREE.Vector3(cx, 0, -0.6);
  const pos = look.clone().add(new THREE.Vector3(0, 0.74, 0.67).normalize().multiplyScalar(d));
  return { pos, look };
}
function moveCamera(target, dur = 1.3) {
  cam.orbit = false;
  cam.view = target;
  const v = viewFor(target);
  cam.fromPos.copy(cam.pos); cam.fromLook.copy(cam.look);
  cam.toPos.copy(v.pos); cam.toLook.copy(v.look);
  cam.t = 0; cam.dur = dur;
}
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

// ---------------- UI ----------------
function show(id, on = true) { $(id).classList.toggle('hidden', !on); }
function setStatus(turnText, text, cls = '') {
  const t = $('turn-indicator');
  t.textContent = turnText; t.className = cls;
  $('status-text').textContent = text;
}
let toastTimer;
function toast(text, color = '#fff', ms = 1500) {
  const t = $('toast');
  t.textContent = text; t.style.color = color;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function flashScreen(a = 0.4) {
  const f = $('flash');
  f.style.transition = 'none'; f.style.opacity = a;
  void f.offsetWidth;
  f.style.transition = 'opacity 0.6s ease-out'; f.style.opacity = 0;
}
function navyLabel(id) { return `<img class="flag" src="${flags[id]}" alt=""> ${NAVIES[id].name}`; }
function updateFleetUI() {
  $('my-fleet-title').innerHTML = navyLabel(S.navy);
  $('enemy-fleet-title').innerHTML = navyLabel(S.enemyNavy);
  $('my-fleet-list').innerHTML = FLEET.map((f) => {
    const s = S.myShips.find((x) => x.key === f.key);
    const pips = s ? s.cells.map(([r, c]) => (s.hits.has(r * 10 + c) ? '✕' : '■')).join('') : '□'.repeat(f.len);
    return `<li class="${s && s.sunk ? 'sunk' : ''}"><span>${shipName(S.navy, f.key)}</span><span class="pips">${pips}</span></li>`;
  }).join('');
  $('enemy-fleet-list').innerHTML = FLEET.map((f) => {
    const sunk = S.enemySunk.includes(f.key);
    return `<li class="${sunk ? 'sunk' : ''}"><span>${shipName(S.enemyNavy, f.key)}</span><span class="pips">${'■'.repeat(f.len)}</span></li>`;
  }).join('');
}

// ---------------- Scene objects ----------------
const hoverMat = new THREE.MeshBasicMaterial({ color: 0xff7a30, transparent: true, opacity: 0.4, depthWrite: false });
const hoverMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.94, 0.94), hoverMat);
hoverMesh.rotation.x = -Math.PI / 2; hoverMesh.position.y = 0.15; hoverMesh.visible = false;
const crossMat = new THREE.LineBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.9 });
const crossGeo = new THREE.BufferGeometry().setFromPoints([
  new THREE.Vector3(-0.6, 0, 0), new THREE.Vector3(-0.2, 0, 0), new THREE.Vector3(0.2, 0, 0), new THREE.Vector3(0.6, 0, 0),
  new THREE.Vector3(0, 0, -0.6), new THREE.Vector3(0, 0, -0.2), new THREE.Vector3(0, 0, 0.2), new THREE.Vector3(0, 0, 0.6)]);
const cross = new THREE.LineSegments(crossGeo, crossMat);
cross.position.y = 0.17; cross.visible = false;
scene.add(hoverMesh, cross);
let ghost = null, ghostKey = null;

function clearLayer() {
  while (layer.children.length) layer.remove(layer.children[0]);
  fx.clearFires();
  if (ghost) { scene.remove(ghost); ghost = null; ghostKey = null; }
}

function addMarker(board, r, c, hit) {
  const m = createMarker(hit);
  const p = cellToWorld(board, r, c);
  m.position.set(p.x, 0, p.z);
  m.userData.marker = true;
  layer.add(m);
}

function revealEnemyShip(s, sinkNow = true) {
  if (S.revealed.has(s.key)) return;
  S.revealed.add(s.key);
  const ship = { ...s };
  const m = addShipModel('enemy', ship);
  if (sinkNow) { charShip(m); m.userData.bob.sinking = true; }
}

// ---------------- Bomb drop ----------------
function dropBomb(target, navy) {
  return new Promise((resolve) => {
    const plane = createBomber(navy);
    const bomb = createBomb();
    const speed = 11, approach = 1.0, height = 18;
    const start = target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, height, -10));
    const horiz = new THREE.Vector3(target.x - start.x, 0, target.z - start.z);
    const dist = horiz.length();
    horiz.normalize();
    const dur = dist / speed;
    plane.rotation.y = Math.atan2(-horiz.z, horiz.x);
    const spawn = start.clone().addScaledVector(horiz, -speed * approach);
    plane.position.copy(spawn);
    scene.add(plane, bomb);
    audio.flyby(approach + 2.4);
    const vel = new THREE.Vector3();
    let t = 0, trailT = 0, done = false, released = false;
    const cleanupPlane = () => scene.remove(plane);
    const finish = () => { if (done) return; done = true; scene.remove(bomb); resolve(); };
    // Safety net: keep the game moving even if animation frames pause (e.g. background tab).
    setTimeout(finish, (approach + dur) * 1000 + 600);
    setTimeout(cleanupPlane, (approach + 4) * 1000);
    animations.push((dt) => {
      t += dt;
      plane.userData.prop.rotation.x += dt * 60;
      const after = Math.max(0, t - approach);
      plane.position.copy(spawn).addScaledVector(horiz, speed * t);
      plane.position.y += after * after * 2.2;
      plane.rotation.z = Math.min(0.5, after * 0.5);
      if (!done) {
        if (t < approach) {
          bomb.position.copy(plane.position).y -= 0.45;
          bomb.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), horiz);
        } else {
          if (!released) { released = true; audio.whistle(dur); }
          const k = Math.min(1, after / dur);
          bomb.position.copy(start).addScaledVector(horiz, dist * k);
          bomb.position.y = start.y - 0.45 - (start.y - 0.45 - target.y) * k * k;
          vel.copy(horiz).multiplyScalar(speed).setY(-2 * (start.y - target.y) * k / dur - 0.01);
          bomb.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), vel.normalize());
          trailT -= dt;
          if (trailT <= 0) { trailT = 0.03; fx.trail(bomb.position); }
          if (k >= 1) finish();
        }
      }
      if (t > approach + 4) { cleanupPlane(); return true; }
      return false;
    });
  });
}

function impact(board, res) {
  const { r, c, hit, sunk } = res;
  const p = cellToWorld(board, r, c);
  const mine = board === 'mine';
  if (!hit) {
    fx.splash(p);
    audio.splash();
    addMarker(board, r, c, false);
    toast(mine ? 'THEY MISSED' : 'MISS', '#9fd0ff');
    return;
  }
  fx.explosion(p, !!sunk);
  audio.explosion(!!sunk);
  flashScreen(sunk ? 0.5 : 0.3);
  if (!mine) addMarker(board, r, c, true);
  fx.addFire({ x: p.x, y: 0.3, z: p.z }, sunk ? 1.3 : 1);
  if (sunk) {
    setTimeout(() => audio.stinger('sunk'), 350);
    if (mine) {
      const s = S.myShips.find((x) => x.key === sunk.key);
      if (s && s.model) { charShip(s.model); s.model.userData.bob.sinking = true; }
      toast(`${sunk.name.toUpperCase()} IS SUNK!`, '#ff5a3c', 2200);
    } else {
      revealEnemyShip(sunk);
      toast(`YOU SANK ${sunk.name.toUpperCase()}!`, '#ffb36b', 2200);
    }
  } else {
    toast(mine ? "WE'RE HIT!" : 'HIT!', '#ff6a3a');
  }
}

// ---------------- Game flow ----------------
function resetBoards() {
  clearLayer();
  Object.assign(S, {
    myShips: [], myGrid: emptyGrid(), enemyGrid: emptyGrid(), enemySunk: [], revealed: new Set(),
    turn: null, busy: false, localReady: false, pendingIncoming: [], resultWaiter: null, selectedKey: null,
  });
}

function goMenu() {
  net.destroy();
  resetBoards();
  S.phase = 'menu';
  // decorative fleets
  for (const s of randomFleet(S.navy)) addShipModel('mine', s);
  for (const s of randomFleet(S.enemyNavy)) addShipModel('enemy', s);
  cam.orbit = true;
  audio.setIntensity(0);
  show('hud', false); show('message', false); show('menu', true);
  showMenuSection('menu-main');
}

function showMenuSection(id) {
  for (const s of ['menu-main', 'menu-host', 'menu-join']) show(s, s === id);
}

function startPlacement() {
  resetBoards();
  S.phase = 'placement';
  if (S.mode === 'ai') {
    S.aiShips = randomFleet(S.enemyNavy);
    S.ai = new AI(FLEET.map((f) => f.len));
  }
  show('menu', false); show('message', false); show('hud', true);
  show('placement-controls', true); show('view-controls', false);
  $('btn-ready').disabled = true;
  setStatus('DEPLOY YOUR FLEET', 'Click your grid to place ships. Press R or right-click to rotate. Click a placed ship to move it.');
  moveCamera('mine', 1.8);
  audio.setIntensity(0);
  updateFleetUI();
}

function currentPlacingSpec() {
  if (S.selectedKey) return FLEET.find((f) => f.key === S.selectedKey);
  return FLEET.find((f) => !S.myShips.some((s) => s.key === f.key));
}

function rotate() {
  if (S.phase !== 'placement') return;
  S.horiz = !S.horiz;
  audio.click();
}

function placementClick() {
  const h = S.hover;
  if (!h || h.board !== 'mine') return;
  const spec = currentPlacingSpec();
  const occupied = shipAt(S.myShips, h.r, h.c);
  if (spec && canPlace(S.myShips, h.r, h.c, spec.len, S.horiz)) {
    const s = { ...spec, name: shipName(S.navy, spec.key), r: h.r, c: h.c, horiz: S.horiz, cells: shipCells(h.r, h.c, spec.len, S.horiz), hits: new Set(), sunk: false };
    S.myShips.push(s);
    addShipModel('mine', s);
    fx.splash(cellToWorld('mine', h.r, h.c).add(new THREE.Vector3(S.horiz ? (spec.len - 1) / 2 : 0, 0, S.horiz ? 0 : (spec.len - 1) / 2)), 0.25);
    audio.click();
    S.selectedKey = null;
  } else if (occupied) {
    S.myShips = S.myShips.filter((s) => s !== occupied);
    layer.remove(occupied.model);
    S.selectedKey = occupied.key;
    S.horiz = occupied.horiz;
    audio.click();
  }
  $('btn-ready').disabled = S.myShips.length !== FLEET.length;
  updateFleetUI();
}

function randomPlacement() {
  for (const s of S.myShips) layer.remove(s.model);
  S.myShips = randomFleet();
  for (const s of S.myShips) addShipModel('mine', s);
  S.selectedKey = null;
  $('btn-ready').disabled = false;
  audio.click();
  updateFleetUI();
}

function clearPlacement() {
  for (const s of S.myShips) layer.remove(s.model);
  S.myShips = []; S.selectedKey = null;
  $('btn-ready').disabled = true;
  updateFleetUI();
}

function ready() {
  if (S.myShips.length !== FLEET.length) return;
  S.localReady = true;
  S.phase = 'waiting';
  if (ghost) { scene.remove(ghost); ghost = null; ghostKey = null; }
  show('placement-controls', false);
  audio.sonar();
  if (S.mode === 'ai') return startBattle();
  net.send({ t: 'ready', round: S.round });
  if (S.remoteReadyRound === S.round) startBattle();
  else setStatus('STANDBY', 'Waiting for your opponent to deploy their fleet...');
}

function startBattle() {
  S.phase = 'battle';
  audio.setIntensity(1);
  show('view-controls', true);
  toast('BATTLE STATIONS!', '#ffcf6b', 1800);
  const meFirst = S.mode === 'ai' ? true : (S.round % 2 === 1) === net.isHost;
  setTimeout(() => setTurn(meFirst ? 'me' : 'them'), 600);
}

function setTurn(who, again = false) {
  if (S.phase !== 'battle') return;
  S.turn = who;
  if (who === 'me') {
    setStatus('YOUR TURN', again ? 'Direct hit! Fire again.' : 'Pick a target in enemy waters and drop a bomb.', 'mine');
    moveCamera('enemy');
  } else {
    setStatus('ENEMY TURN', again ? 'The enemy scored a hit and fires again...' : 'The enemy is taking aim at your fleet...', 'theirs');
    moveCamera('mine');
    if (S.mode === 'ai') setTimeout(aiFire, 1700);
  }
  if (S.pendingIncoming.length) { const [r, c] = S.pendingIncoming.shift(); incomingFire(r, c); }
}

async function fireAt(r, c) {
  S.busy = true;
  S.enemyGrid[r][c] = 9; // pending
  setStatus('YOUR TURN', `Bombs away on ${coord(r, c)}!`, 'mine');
  let resultP;
  if (S.mode === 'ai') resultP = Promise.resolve(resolveShot(S.aiShips, r, c));
  else {
    resultP = new Promise((res) => { S.resultWaiter = { r, c, res }; });
    net.send({ t: 'fire', r, c });
  }
  const [res] = await Promise.all([resultP, dropBomb(cellToWorld('enemy', r, c), S.navy)]);
  if (S.phase !== 'battle') return;
  S.enemyGrid[r][c] = res.hit ? 2 : 1;
  impact('enemy', res);
  if (res.sunk) S.enemySunk.push(res.sunk.key);
  updateFleetUI();
  if (res.over) { await sleep(2200); return endGame(true); }
  await sleep(res.sunk ? 2400 : 1700);
  S.busy = false;
  setTurn(res.hit ? 'me' : 'them', res.hit);
}

function aiFire() {
  if (S.phase !== 'battle' || S.turn !== 'them') return;
  const [r, c] = S.ai.next();
  incomingFire(r, c);
}

async function incomingFire(r, c) {
  if (S.busy || S.phase !== 'battle' || S.turn !== 'them') { S.pendingIncoming.push([r, c]); return; }
  S.busy = true;
  const res = resolveShot(S.myShips, r, c);
  S.myGrid[r][c] = res.hit ? 2 : 1;
  if (S.mode === 'online') net.send({ t: 'result', ...res });
  if (S.mode === 'ai') S.ai.report(r, c, res.hit, res.sunk);
  setStatus('ENEMY TURN', `Incoming at ${coord(r, c)}!`, 'theirs');
  if (cam.view !== 'mine') { moveCamera('mine', 0.8); await sleep(500); }
  await dropBomb(cellToWorld('mine', r, c), S.enemyNavy);
  if (S.phase !== 'battle') return;
  impact('mine', res);
  updateFleetUI();
  if (res.over) { await sleep(2200); return endGame(false); }
  await sleep(res.sunk ? 2400 : 1700);
  S.busy = false;
  setTurn(res.hit ? 'them' : 'me', res.hit);
}

function endGame(won) {
  S.phase = 'over';
  S.busy = false;
  show('view-controls', false);
  audio.stinger(won ? 'victory' : 'defeat');
  audio.setIntensity(0);
  if (S.mode === 'ai') {
    for (const s of S.aiShips) if (!s.sunk) revealEnemyShip(s, false);
  } else {
    net.send({ t: 'reveal', ships: S.myShips.filter((s) => !s.sunk).map(({ key, name, len, r, c, horiz }) => ({ key, name, len, r, c, horiz })) });
  }
  setStatus(won ? 'VICTORY' : 'DEFEAT', won ? `The ${NAVIES[S.enemyNavy].fleet} rests on the ocean floor.` : 'Your fleet has been destroyed.', won ? 'mine' : 'theirs');
  toast(won ? 'VICTORY!' : 'DEFEAT', won ? '#ffcf6b' : '#ff5a3c', 2500);
  moveCamera('overview', 2.5);
  setTimeout(() => {
    if (S.phase !== 'over') return;
    $('message-title').textContent = won ? 'VICTORY!' : 'DEFEAT';
    $('message-text').textContent = won ? `You sank the entire ${NAVIES[S.enemyNavy].fleet}. Victory in the Pacific!` : `The ${NAVIES[S.navy].fleet} lies at the bottom of the sea. Revenge awaits.`;
    show('btn-again', true);
    show('message', true);
  }, 3500);
}

function playAgain() {
  if (S.mode === 'online') {
    if (!net.conn) return goMenu();
    S.round++;
  }
  startPlacement();
}

// ---------------- Networking ----------------
function startOnline() {
  S.mode = 'online';
  S.round = 1;
  S.remoteReadyRound = 0;
  net.onMessage = handleMessage;
  net.onClose = () => {
    if (S.phase === 'menu') return;
    S.phase = 'over';
    $('message-title').textContent = 'CONNECTION LOST';
    $('message-text').textContent = 'Your opponent left the game.';
    show('btn-again', false);
    show('message', true);
  };
  audio.sonar();
  startPlacement();
}

function handleMessage(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'ready') {
    S.remoteReadyRound = m.round;
    if (S.phase === 'waiting' && S.localReady && m.round === S.round) startBattle();
    else if (S.phase === 'placement' && m.round === S.round) $('status-text').textContent = 'Your opponent is ready and waiting for you!';
  } else if (m.t === 'hello') {
    if (!net.isHost && S.phase === 'menu') { applyNavy(otherNavy(m.navy)); startOnline(); }
  } else if (m.t === 'fire') {
    incomingFire(m.r, m.c);
  } else if (m.t === 'result') {
    const w = S.resultWaiter;
    if (w && w.r === m.r && w.c === m.c) { S.resultWaiter = null; w.res(m); }
  } else if (m.t === 'reveal') {
    for (const s of m.ships || []) revealEnemyShip(s, false);
  }
}

function hostGame() {
  showMenuSection('menu-host');
  $('host-code').textContent = '....';
  $('host-status').textContent = 'Connecting to matchmaking...';
  net.host(
    (code) => {
      $('host-code').textContent = code;
      $('host-status').textContent = 'Waiting for your friend to join...';
    },
    () => { applyNavy(S.navy); startOnline(); net.send({ t: 'hello', navy: S.navy }); },
    (err) => { $('host-status').textContent = 'Connection problem: ' + (err.type || err.message || err) + '. Try again.'; },
  );
}

function joinGame() {
  const code = $('join-code').value.trim().toUpperCase();
  if (code.length !== 4) { $('join-status').textContent = 'Codes are 4 letters.'; return; }
  $('join-status').textContent = 'Connecting...';
  net.onMessage = handleMessage;
  net.join(code, () => { $('join-status').textContent = 'Connected! Receiving orders...'; }, (err) => {
    $('join-status').textContent = err.type === 'peer-unavailable' ? 'No game found with that code.' : 'Connection problem: ' + (err.type || err.message || err);
  });
}

// ---------------- Input ----------------
const canvas = renderer.domElement;
const pointer = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const gridPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.13);
const hitPt = new THREE.Vector3();

function updatePointer(e) {
  pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  S.hover = raycaster.ray.intersectPlane(gridPlane, hitPt) ? worldToCell(hitPt) : null;
}

canvas.addEventListener('pointermove', updatePointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  updatePointer(e);
  if (e.button === 2) return rotate();
  if (S.phase === 'placement') return placementClick();
  const h = S.hover;
  if (S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'enemy' && S.enemyGrid[h.r][h.c] === 0) fireAt(h.r, h.c);
  else if (S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'mine') moveCamera('enemy');
});
document.addEventListener('pointerdown', () => audio.init(), { capture: true });
window.addEventListener('keydown', (e) => {
  audio.init();
  if (e.key === 'r' || e.key === 'R') rotate();
  if (e.key === 'Enter' && !$('menu-join').classList.contains('hidden')) joinGame();
});
window.addEventListener('resize', () => {
  world.resize();
  if (!cam.orbit) { const v = viewFor(cam.view); cam.toPos.copy(v.pos); cam.toLook.copy(v.look); if (cam.t >= 1) { cam.pos.copy(v.pos); cam.look.copy(v.look); } }
});

const flags = { usn: flagURL('usn'), ijn: flagURL('ijn') };
function applyNavy(id) {
  S.navy = id; S.enemyNavy = otherNavy(id);
  for (const b of document.querySelectorAll('#side-select button')) b.classList.toggle('selected', b.dataset.navy === id);
}
for (const b of document.querySelectorAll('#side-select button')) {
  b.querySelector('img').src = flags[b.dataset.navy];
  b.onclick = () => {
    if (S.navy === b.dataset.navy) return;
    applyNavy(b.dataset.navy);
    try { localStorage.setItem('battleship-navy', S.navy); } catch (_) {}
    audio.click();
    if (S.phase === 'menu') { clearLayer(); for (const s of randomFleet(S.navy)) addShipModel('mine', s); for (const s of randomFleet(S.enemyNavy)) addShipModel('enemy', s); }
  };
}
try { const saved = localStorage.getItem('battleship-navy'); if (NAVIES[saved]) applyNavy(saved); } catch (_) {}

$('btn-ai').onclick = () => { S.mode = 'ai'; startPlacement(); };
$('btn-host').onclick = hostGame;
$('btn-join-open').onclick = () => { showMenuSection('menu-join'); $('join-status').textContent = ''; $('join-code').focus(); };
$('btn-join').onclick = joinGame;
$('btn-host-cancel').onclick = () => { net.destroy(); showMenuSection('menu-main'); };
$('btn-join-cancel').onclick = () => { net.destroy(); showMenuSection('menu-main'); };
$('btn-copy-link').onclick = async () => {
  const code = $('host-code').textContent;
  const url = `${location.origin}${location.pathname}?join=${code}`;
  try { await navigator.clipboard.writeText(url); $('host-status').textContent = 'Invite link copied! Send it to your friend.'; }
  catch (_) { $('host-status').textContent = url; }
};
$('btn-rotate').onclick = rotate;
$('btn-random').onclick = randomPlacement;
$('btn-clear').onclick = clearPlacement;
$('btn-ready').onclick = ready;
$('btn-again').onclick = playAgain;
$('btn-menu').onclick = goMenu;
$('btn-view-mine').onclick = () => moveCamera('mine', 0.9);
$('btn-view-enemy').onclick = () => moveCamera('enemy', 0.9);
$('btn-mute').onclick = () => {
  audio.init();
  const muted = audio.toggleMute();
  $('btn-mute').innerHTML = muted ? '&#9835; OFF' : '&#9835; ON';
};

// ---------------- Main loop ----------------
const clock = new THREE.Clock();
let elapsed = 0, nextLightning = 8, flash = 0, flashSeq = [];

function updateHover(t) {
  const h = S.hover;
  // targeting reticle
  const targeting = S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'enemy' && S.enemyGrid[h.r][h.c] === 0;
  hoverMesh.visible = cross.visible = !!targeting;
  if (targeting) {
    const p = cellToWorld('enemy', h.r, h.c);
    hoverMesh.position.x = cross.position.x = p.x;
    hoverMesh.position.z = cross.position.z = p.z;
    hoverMat.opacity = 0.3 + Math.sin(t * 8) * 0.15;
    cross.rotation.y = t * 1.5;
  }
  // placement ghost
  const spec = S.phase === 'placement' ? currentPlacingSpec() : null;
  if (!spec) { if (ghost) ghost.visible = false; return; }
  if (ghostKey !== spec.key) {
    if (ghost) scene.remove(ghost);
    ghost = makeGhost(createShipModel(spec.key, spec.len, S.navy));
    ghostKey = spec.key;
    scene.add(ghost);
  }
  if (h && h.board === 'mine') {
    ghost.visible = true;
    positionModel(ghost, 'mine', { r: h.r, c: h.c, len: spec.len, horiz: S.horiz });
    ghost.position.y = 0.05 + Math.sin(t * 4) * 0.03;
    ghost.userData.setValid(canPlace(S.myShips, h.r, h.c, spec.len, S.horiz));
  } else ghost.visible = false;
}

function updateLightning(dt) {
  nextLightning -= dt;
  if (nextLightning <= 0) {
    nextLightning = 9 + Math.random() * 14;
    flashSeq = [[0, 1], [0.08, 0.2], [0.16, 0.8], [0.3, 0]];
    flash = 0.0001;
    flashSeq.start = elapsed;
    audio.thunder();
  }
  if (flashSeq.length) {
    const tt = elapsed - flashSeq.start;
    let v = 0;
    for (const [at, val] of flashSeq) if (tt >= at) v = val;
    flash = Math.max(0, v - (tt % 0.08) * 2);
    if (tt > 0.6) { flashSeq = []; flash = 0; }
    world.setFlash(flash * 0.6);
  }
}

function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05) * (window.__battleship?.timeScale ?? 1);
  elapsed += dt;
  world.setTime(elapsed);

  for (let i = animations.length - 1; i >= 0; i--) if (animations[i](dt)) animations.splice(i, 1);
  fx.update(dt);

  for (const o of layer.children) {
    const b = o.userData.bob;
    if (b) {
      if (b.sinking) b.sink = Math.min(1, b.sink + dt / 4);
      const e = 1 - Math.pow(1 - b.sink, 2);
      o.position.y = (o.userData.baseY ?? 0) + Math.sin(elapsed * 1.3 + b.phase) * 0.025 - e * 0.38;
      o.rotation.x = Math.sin(elapsed * 1.1 + b.phase) * 0.025 + e * 0.42;
      o.rotation.z = Math.sin(elapsed * 0.9 + b.phase * 2) * 0.012 + e * 0.1;
      for (const f of o.userData.flags || []) f.rotation.y = Math.sin(elapsed * 3 + b.phase) * 0.35;
    } else if (o.userData.marker) {
      o.position.y = Math.sin(elapsed * 2 + o.userData.phase) * 0.03;
    }
  }
  updateHover(elapsed);
  updateLightning(dt);

  if (cam.orbit) {
    cam.angle += dt * 0.06;
    cam.pos.set(Math.sin(cam.angle) * 24, 10 + Math.sin(elapsed * 0.2) * 1.5, Math.cos(cam.angle) * 24);
    cam.look.set(0, 0, 0);
  } else if (cam.t < 1) {
    cam.t = Math.min(1, cam.t + dt / cam.dur);
    const k = ease(cam.t);
    cam.pos.lerpVectors(cam.fromPos, cam.toPos, k);
    cam.look.lerpVectors(cam.fromLook, cam.toLook, k);
  }
  camera.position.copy(cam.pos);
  if (fx.shake > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(fx.shake * 0.5));
  camera.lookAt(cam.look);
  renderer.render(scene, camera);
}

// ---------------- Boot ----------------
goMenu();
loop();
const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam) {
  showMenuSection('menu-join');
  $('join-code').value = joinParam.toUpperCase().slice(0, 4);
  joinGame();
}
window.__battleship = { S, fireAt, fx, cellToWorld, timeScale: 1 };
