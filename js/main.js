import * as THREE from 'three';
import { createWorld, cellToWorld, worldToCell, BOARD_X, createMarker } from './world.js';
import { FLEET, createPieceModel, makeGhost, charShip, damagePiece, createBomb, createBomber } from './ships.js';
import { LAND_H, LAND_UNITS, LOCATIONS, battleQuota, genIsland, loadFront, saveFront } from './campaign.js';
import { NAVIES, otherNavy, flagURL } from './navies.js';
import { Effects } from './effects.js';
import { AudioEngine, SONGS } from './audio.js';
import { songStore } from './songstore.js';
import { AI } from './ai.js';
import { FleetCommand } from './command.js';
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
  roster: FLEET, quota: FLEET.length, myTerrain: emptyGrid(), enemyTerrain: emptyGrid(), front: 3,
  streak: { me: 0, them: 0 }, powers: { me: { recon: 0, strike: 0, nuke: 0 }, them: { recon: 0, strike: 0, nuke: 0 } },
  armed: null, spots: new Map(), waiters: {},
};
const isLocal = () => S.mode !== 'online';
const POWERS = { recon: { name: 'Spy Plane', size: 4, color: 0x55c8ff }, strike: { name: 'Air Strike', size: 3, color: 0xff8a3a }, nuke: { name: 'Nuke', size: 10, color: 0xff2a10 } };
const CHEATS = { SPYPLANE: 'recon', AIRSTRIKE: 'strike', NUCLEAR: 'nuke' };
const shipName = (navy, key) => NAVIES[navy].ships[key];
const navyOf = (board) => (board === 'mine' ? S.navy : S.enemyNavy);
const animations = [];

// ---------------- Helpers ----------------
function shipCells(r, c, spec, horiz) {
  if (spec.shape === 'square') return [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]];
  const cells = [];
  for (let i = 0; i < spec.len; i++) cells.push(horiz ? [r, c + i] : [r + i, c]);
  return cells;
}
function canPlace(ships, r, c, spec, horiz, terrain) {
  const cells = shipCells(r, c, spec, horiz);
  if (cells.some(([rr, cc]) => rr < 0 || cc < 0 || rr > 9 || cc > 9)) return false;
  const land = spec.kind === 'land';
  if (cells.some(([rr, cc]) => (terrain[rr][cc] === 1) !== land)) return false;
  return !ships.some((s) => s.cells.some(([a, b]) => cells.some(([rr, cc]) => rr === a && cc === b)));
}
function randomFleet(navy = S.navy, roster = S.roster, terrain = S.myTerrain) {
  const ships = [];
  for (const f of roster) {
    let placed = false;
    for (let tries = 0; tries < 3000 && !placed; tries++) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * 10), c = Math.floor(Math.random() * 10);
      if (canPlace(ships, r, c, f, horiz, terrain)) {
        ships.push({ ...f, name: shipName(navy, f.key), r, c, horiz, cells: shipCells(r, c, f, horiz), hits: new Set(), sunk: false });
        placed = true;
      }
    }
    if (!placed) return null;
  }
  return ships;
}
const isLand = (board, r, c) => (board === 'mine' ? S.myTerrain : S.enemyTerrain)[r][c] === 1;
function targetPos(board, r, c) { const p = cellToWorld(board, r, c); if (isLand(board, r, c)) p.y = LAND_H; return p; }
function shipAt(ships, r, c) { return ships.find((s) => s.cells.some(([a, b]) => a === r && b === c)); }

function positionModel(model, board, s) {
  const p = cellToWorld(board, s.r, s.c);
  if (s.shape === 'square') { p.x += 0.5; p.z += 0.5; } else if (s.horiz) p.x += (s.len - 1) / 2; else p.z += (s.len - 1) / 2;
  model.position.set(p.x, model.userData.baseY ?? 0, p.z);
  model.rotation.order = 'YXZ';
  model.rotation.y = s.horiz || s.shape === 'square' ? 0 : -Math.PI / 2;
}
function addShipModel(board, s) {
  const m = createPieceModel(s.key, s.len, navyOf(board));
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
    sunk = { key: ship.key, name: ship.name, len: ship.len, shape: ship.shape, kind: ship.kind, r: ship.r, c: ship.c, horiz: ship.horiz, cells: ship.cells };
  }
  return { r, c, hit: true, sunk, over: ships.filter((s) => s.sunk).length >= S.quota };
}

// ---------------- Camera ----------------
const cam = { pos: new THREE.Vector3(0, 12, 26), look: new THREE.Vector3(), fromPos: new THREE.Vector3(), fromLook: new THREE.Vector3(),
  toPos: new THREE.Vector3(), toLook: new THREE.Vector3(), t: 1, dur: 1.2, orbit: true, angle: 0, view: 'overview' };

function viewFor(target) {
  if (target === 'command') {
    const vfov = (camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    const halfV = Math.tan(vfov / 2);
    const topInset = Math.max(0, $('status-bar').getBoundingClientRect().bottom + 6);
    const cmdEl = $('cmd-panel');
    const bottomInset = !cmdEl.classList.contains('hidden') ? Math.max(0, innerHeight - cmdEl.getBoundingClientRect().top + 6) : 0;
    const availH = Math.max(innerHeight * 0.35, innerHeight - topInset - bottomInset);
    const d = Math.max(12.5 / 2 / Math.tan(hfov / 2), (17.5 / 2 / halfV) * (innerHeight / availH)) * 1.05;
    const look = new THREE.Vector3(0, 0, 0.4);
    const shiftPx = (bottomInset - topInset) / 2;
    look.z += (shiftPx / innerHeight) * (2 * d * halfV) * 1.15;
    return { look, pos: look.clone().add(new THREE.Vector3(0, 1, 0.42).normalize().multiplyScalar(d)) };
  }
  const overview = target === 'overview';
  const W = overview ? 27 : 13.5, H = overview ? 13 : 12.5;
  const cx = overview ? 0 : BOARD_X[target];
  const vfov = (camera.fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const bottomInset = !overview && S.phase === 'battle'
    ? parseFloat(getComputedStyle($('hud')).getPropertyValue('--battle-controls-inset')) || 0 : 0;
  const framingHeight = innerHeight - bottomInset;
  const halfV = Math.tan(vfov / 2);
  const d = Math.max(W / 2 / Math.tan(hfov / 2), H / 2 / halfV * innerHeight / framingHeight) * 1.08;
  const look = new THREE.Vector3(cx, 0, -0.6);
  if (bottomInset) {
    const statusBottom = $('status-bar').getBoundingClientRect().bottom;
    const lift = (bottomInset - statusBottom) / innerHeight * d * halfV;
    look.addScaledVector(new THREE.Vector3(0, -0.67, 0.74).normalize(), lift);
  }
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
  if (S.phase === 'placement') updatePlacementStatus();
  $('my-fleet-title').innerHTML = navyLabel(S.navy);
  $('enemy-fleet-title').innerHTML = navyLabel(S.enemyNavy);
  $('my-fleet-list').innerHTML = S.roster.map((f) => {
    const s = S.myShips.find((x) => x.key === f.key);
    const pips = s ? s.cells.map(([r, c]) => (s.hits.has(r * 10 + c) ? '✕' : '■')).join('') : '□'.repeat(f.len);
    return `<li class="${s && s.sunk ? 'sunk' : ''}"><span>${shipName(S.navy, f.key)}</span><span class="pips">${pips}</span></li>`;
  }).join('');
  $('enemy-fleet-list').innerHTML = S.roster.map((f) => {
    const sunk = S.enemySunk.includes(f.key);
    return `<li class="${sunk ? 'sunk' : ''}"><span>${shipName(S.enemyNavy, f.key)}</span><span class="pips">${'■'.repeat(f.len)}</span></li>`;
  }).join('');
  updatePowersUI();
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
  markers.clear(); fires.clear();
  fx.clearFires();
  if (ghost) { scene.remove(ghost); ghost = null; ghostKey = null; }
}

const craterMat = new THREE.MeshBasicMaterial({ color: 0x2a2018, transparent: true, opacity: 0.9 });
const craterGeo = new THREE.CircleGeometry(0.34, 16).rotateX(-Math.PI / 2);
function addMarker(board, r, c, hit) {
  if (board === 'enemy') clearSpot(r, c);
  const land = isLand(board, r, c);
  const p = cellToWorld(board, r, c);
  const m = land && !hit ? new THREE.Mesh(craterGeo, craterMat) : createMarker(hit);
  m.position.set(p.x, land ? LAND_H + 0.01 : 0, p.z);
  m.userData.marker = true; m.userData.land = land; m.userData.baseY = m.position.y; m.userData.phase = Math.random() * 10;
  layer.add(m);
  markers.set(`${board}${r * 10 + c}`, m);
}
const markers = new Map();
const fires = new Map();
function burn(board, r, c, k = 1) {
  const key = `${board}${r * 10 + c}`;
  if (fires.has(key)) return;
  const p = targetPos(board, r, c);
  fires.set(key, fx.addFire({ x: p.x, y: p.y + 0.3, z: p.z }, k));
}
// Show blast damage on the real piece and keep its wreck burning on every tile.
function wreck(board, s) {
  s.cells.forEach(([r, c], i) => {
    const key = `${board}${r * 10 + c}`;
    const m = markers.get(key);
    if (m) { layer.remove(m); markers.delete(key); }
    if (s.model && !s.model.userData.damaged?.has(i)) damageAt(s, i);
    burn(board, r, c, 0.7);
  });
}
function damageAt(s, i) {
  if (!s.model) return;
  s.model.userData.damaged = s.model.userData.damaged || new Set();
  if (s.model.userData.damaged.has(i)) return;
  s.model.userData.damaged.add(i);
  damagePiece(s.model, s.shape === 'square' ? 0 : i, s.shape === 'square' ? 1 : s.len);
}

const sandMat = new THREE.MeshStandardMaterial({ color: 0xb59c6a, roughness: 1 });
const grassMat = new THREE.MeshStandardMaterial({ color: 0x3f6a32, roughness: 1 });
const landGeo = new THREE.BoxGeometry(0.98, 0.34, 0.98);
function buildLand(board, terrain) {
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
    if (!terrain[r][c]) continue;
    const inner = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dr, dc]) => terrain[r + dr]?.[c + dc] === 1);
    const m = new THREE.Mesh(landGeo, inner ? grassMat : sandMat);
    const p = cellToWorld(board, r, c);
    m.position.set(p.x, LAND_H - 0.17, p.z);
    layer.add(m);
  }
}

const spotMat = new THREE.MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.6, depthWrite: false });
const clearMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.18, depthWrite: false });
const spotGeo = new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2);
function addSpot(r, c, occupied) {
  const m = new THREE.Mesh(spotGeo, occupied ? spotMat : clearMat);
  const p = targetPos('enemy', r, c);
  m.position.set(p.x, p.y + 0.16, p.z);
  layer.add(m);
  S.spots.set(r * 10 + c, m);
}
function clearSpot(r, c) {
  const m = S.spots.get(r * 10 + c);
  if (m) { layer.remove(m); S.spots.delete(r * 10 + c); }
}

function revealEnemyShip(s, sinkNow = true) {
  if (S.revealed.has(s.key)) return;
  S.revealed.add(s.key);
  const ship = { ...s };
  const m = addShipModel('enemy', ship);
  if (sinkNow) { charShip(m); m.userData.bob.sinking = true; wreck('enemy', ship); }
  else s.cells.forEach(([r, c], i) => {
    const key = `enemy${r * 10 + c}`;
    if (!markers.has(key) || !S.enemyGrid[r][c]) return;
    layer.remove(markers.get(key)); markers.delete(key); damageAt(ship, i);
  });
}

// ---------------- Bomb drop ----------------
function dropBomb(target, navy, { plane: withPlane = true, sound = true, scale = 1 } = {}) {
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
    bomb.scale.setScalar(scale);
    scene.add(bomb);
    if (withPlane) scene.add(plane); else bomb.visible = false;
    if (withPlane && sound) audio.flyby(approach + 2.4);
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
          if (!released) { released = true; bomb.visible = true; if (sound) audio.whistle(dur); }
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

function impact(board, res, { quiet = false, silent = false } = {}) {
  const { r, c, hit, sunk } = res;
  const p = targetPos(board, r, c);
  const land = isLand(board, r, c);
  const mine = board === 'mine';
  const say = (text, color, ms) => { if (!quiet) toast(text, color, ms); };
  if (!hit) {
    if (!silent) {
      if (land) { fx.dirt(p); audio.explosion(false); } else { fx.splash(p); audio.splash(); }
    }
    if (!silent || land) addMarker(board, r, c, false);
    say(mine ? 'THEY MISSED' : 'MISS', '#9fd0ff');
    return;
  }
  if (!silent) {
    fx.explosion(p, !!sunk, land);
    audio.explosion(!!sunk);
    flashScreen(sunk ? 0.5 : 0.3);
  }
  if (!mine) addMarker(board, r, c, true);
  else { const s = shipAt(S.myShips, r, c); if (s) damageAt(s, s.cells.findIndex(([a, b]) => a === r && b === c)); }
  burn(board, r, c, sunk ? 1.3 : 1);
  if (sunk) {
    if (!quiet) setTimeout(() => audio.stinger('sunk'), 350);
    const verb = sunk.kind === 'land' ? 'DESTROYED' : 'SUNK';
    if (mine) {
      const s = S.myShips.find((x) => x.key === sunk.key);
      if (s && s.model) { charShip(s.model); s.model.userData.bob.sinking = true; wreck('mine', s); }
      say(`${sunk.name.toUpperCase()} ${verb}!`, '#ff5a3c', 2200);
    } else {
      revealEnemyShip(sunk);
      say(`YOU ${sunk.kind === 'land' ? 'DESTROYED' : 'SANK'} ${sunk.name.toUpperCase()}!`, '#ffb36b', 2200);
    }
  } else {
    say(mine ? "WE'RE HIT!" : 'HIT!', '#ff6a3a');
  }
}

// Apply one resolved shot to the local view of a board, including kill streak bookkeeping.
function applyResult(board, res, opts = {}) {
  const grid = board === 'mine' ? S.myGrid : S.enemyGrid;
  grid[res.r][res.c] = res.hit ? 2 : 1;
  impact(board, res, opts);
  if (res.sunk) {
    if (board === 'enemy') S.enemySunk.push(res.sunk.key);
    recordKill(board === 'enemy' ? 'me' : 'them');
  }
}

function recordKill(attacker) {
  const victim = attacker === 'me' ? 'them' : 'me';
  S.streak[victim] = 0;
  const n = ++S.streak[attacker];
  const reward = n === 2 ? 'recon' : n === 3 ? 'strike' : n >= 4 ? 'nuke' : null;
  if (n >= 4) S.streak[attacker] = 0;
  if (reward) {
    S.powers[attacker][reward]++;
    const name = POWERS[reward].name.toUpperCase();
    setTimeout(() => {
      if (attacker === 'me') { toast(`${n} IN A ROW! ${name} READY`, '#7fe0ff', 2400); audio.sonar(); }
      else toast(`ENEMY EARNED A ${name}!`, '#ff5a3c', 2200);
    }, 2300);
  }
  updatePowersUI();
}

// ---------------- Game flow ----------------
function resetBoards() {
  clearLayer();
  setFleetListsOpen(false);
  Object.assign(S, {
    myShips: [], myGrid: emptyGrid(), enemyGrid: emptyGrid(), enemySunk: [], revealed: new Set(),
    turn: null, busy: false, localReady: false, pendingIncoming: [], resultWaiter: null, selectedKey: null,
    roster: FLEET, quota: FLEET.length, myTerrain: emptyGrid(), enemyTerrain: emptyGrid(),
    streak: { me: 0, them: 0 }, powers: { me: { recon: 0, strike: 0, nuke: 0 }, them: { recon: 0, strike: 0, nuke: 0 } },
    armed: null, spots: new Map(), waiters: {},
  });
}

function goMenu() {
  net.destroy();
  stopCommand();
  resetBoards();
  S.phase = 'menu';
  // decorative fleets
  decorFleets();
  cam.orbit = true;
  audio.setIntensity(0);
  show('hud', false); show('message', false); show('menu', true);
  showMenuSection('menu-main');
}

function showMenuSection(id) {
  for (const s of ['menu-main', 'menu-host', 'menu-join']) show(s, s === id);
  show('briefing', false);
}

function startPlacement() {
  resetBoards();
  S.phase = 'placement';
  if (S.mode === 'story') {
    const loc = LOCATIONS[S.front];
    S.roster = [...FLEET, ...LAND_UNITS];
    S.quota = battleQuota(S.front);
    for (;;) {
      S.myTerrain = genIsland(loc.land); S.enemyTerrain = genIsland(loc.land);
      S.aiShips = randomFleet(S.enemyNavy, S.roster, S.enemyTerrain);
      if (S.aiShips && randomFleet(S.navy, S.roster, S.myTerrain)) break;
    }
    buildLand('mine', S.myTerrain); buildLand('enemy', S.enemyTerrain);
  } else if (isLocal()) S.aiShips = randomFleet(S.enemyNavy);
  if (isLocal()) S.ai = new AI(S.roster, S.myTerrain);
  show('powers', false);
  show('menu', false); show('message', false); show('hud', true);
  show('placement-controls', true); show('view-controls', false);
  $('btn-ready').disabled = true;
  moveCamera('mine', 1.8);
  audio.setIntensity(0);
  updateFleetUI();
}

function currentPlacingSpec() {
  if (S.selectedKey) return S.roster.find((f) => f.key === S.selectedKey);
  return S.roster.find((f) => !S.myShips.some((s) => s.key === f.key));
}

function updatePlacementStatus() {
  const spec = currentPlacingSpec();
  const count = `${S.myShips.length}/${S.roster.length} deployed`;
  const next = spec ? `Place ${shipName(S.navy, spec.key)} on ${spec.kind === 'land' ? 'land' : 'water'}.`
    : 'Ready for battle. Select any piece to move it.';
  const opponent = S.mode === 'online' && S.remoteReadyRound === S.round ? ' Your opponent is ready.' : '';
  setStatus('DEPLOY YOUR FLEET', `${count} · ${next}${opponent}`);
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
  if (spec && canPlace(S.myShips, h.r, h.c, spec, S.horiz, S.myTerrain)) {
    const s = { ...spec, name: shipName(S.navy, spec.key), r: h.r, c: h.c, horiz: S.horiz, cells: shipCells(h.r, h.c, spec, S.horiz), hits: new Set(), sunk: false };
    S.myShips.push(s);
    addShipModel('mine', s);
    (spec.kind === 'land' ? fx.dirt.bind(fx) : fx.splash.bind(fx))(targetPos('mine', h.r, h.c).add(new THREE.Vector3(S.horiz ? (spec.len - 1) / 2 : 0, 0, S.horiz ? 0 : (spec.len - 1) / 2)), 0.25);
    audio.click();
    S.selectedKey = null;
  } else if (occupied) {
    S.myShips = S.myShips.filter((s) => s !== occupied);
    layer.remove(occupied.model);
    S.selectedKey = occupied.key;
    S.horiz = occupied.horiz;
    audio.click();
  }
  $('btn-ready').disabled = S.myShips.length !== S.roster.length;
  updateFleetUI();
}

function randomPlacement() {
  for (const s of S.myShips) layer.remove(s.model);
  S.myShips = randomFleet(S.navy, S.roster, S.myTerrain);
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
  if (S.myShips.length !== S.roster.length) return;
  S.localReady = true;
  S.phase = 'waiting';
  if (ghost) { scene.remove(ghost); ghost = null; ghostKey = null; }
  show('placement-controls', false);
  audio.sonar();
  if (isLocal()) return startBattle();
  net.send({ t: 'ready', round: S.round });
  if (S.remoteReadyRound === S.round) startBattle();
  else setStatus('STANDBY', 'Waiting for your opponent to deploy their fleet...');
}

function startBattle() {
  S.phase = 'battle';
  audio.setIntensity(1);
  show('view-controls', true);
  show('powers', true);
  updatePowersUI();
  toast('BATTLE STATIONS!', '#ffcf6b', 1800);
  const meFirst = isLocal() ? true : (S.round % 2 === 1) === net.isHost;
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
    if (isLocal()) setTimeout(aiFire, 1700);
  }
  updatePowersUI();
  if (S.pendingIncoming.length) S.pendingIncoming.shift()();
}

async function fireAt(r, c) {
  S.busy = true;
  S.enemyGrid[r][c] = 9; // pending
  setStatus('YOUR TURN', `Bombs away on ${coord(r, c)}!`, 'mine');
  let resultP;
  if (isLocal()) resultP = Promise.resolve(resolveShot(S.aiShips, r, c));
  else {
    resultP = new Promise((res) => { S.resultWaiter = { r, c, res }; });
    net.send({ t: 'fire', r, c });
  }
  const [res] = await Promise.all([resultP, dropBomb(targetPos('enemy', r, c), S.navy)]);
  if (S.phase !== 'battle') return;
  applyResult('enemy', res);
  updateFleetUI();
  if (res.over) { await sleep(2200); return endGame(true); }
  await sleep(res.sunk ? 2400 : 1700);
  S.busy = false;
  setTurn(res.hit ? 'me' : 'them', res.hit);
}

function aiFire() {
  if (S.phase !== 'battle' || S.turn !== 'them' || S.busy) return;
  const p = S.powers.them;
  if (p.nuke) { p.nuke--; return incomingStrike('nuke', unknownCells(S.myGrid)); }
  if (p.strike) {
    p.strike--;
    const [r0, c0] = S.ai.bestArea(3);
    return incomingStrike('strike', areaCells(r0, c0, 3).filter(([r, c]) => S.myGrid[r][c] === 0));
  }
  if (p.recon && !S.ai.hasOpenHits()) { p.recon--; const [r0, c0] = S.ai.bestArea(4); return incomingScan(areaCells(r0, c0, 4)); }
  const [r, c] = S.ai.next();
  incomingFire(r, c);
}

const canReceive = () => !S.busy && S.phase === 'battle' && S.turn === 'them';

async function incomingFire(r, c) {
  if (!canReceive()) { S.pendingIncoming.push(() => incomingFire(r, c)); return; }
  S.busy = true;
  const res = resolveShot(S.myShips, r, c);
  if (S.mode === 'online') net.send({ t: 'result', ...res });
  if (isLocal()) S.ai.report(r, c, res.hit, res.sunk);
  setStatus('ENEMY TURN', `Incoming at ${coord(r, c)}!`, 'theirs');
  if (cam.view !== 'mine') { moveCamera('mine', 0.8); await sleep(500); }
  await dropBomb(targetPos('mine', r, c), S.enemyNavy);
  if (S.phase !== 'battle') return;
  applyResult('mine', res);
  updateFleetUI();
  if (res.over) { await sleep(2200); return endGame(false); }
  await sleep(res.sunk ? 2400 : 1700);
  S.busy = false;
  setTurn(res.hit ? 'them' : 'me', res.hit);
}

// ---------------- Kill streak powers ----------------
function areaStart(r, c, n) {
  const k = Math.floor((n - 1) / 2);
  return [Math.max(0, Math.min(10 - n, r - k)), Math.max(0, Math.min(10 - n, c - k))];
}
function areaCells(r0, c0, n) {
  const out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push([r0 + i, c0 + j]);
  return out;
}
function unknownCells(grid) {
  const out = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (grid[r][c] === 0) out.push([r, c]);
  return out;
}
const scanCells = (ships, cells) => cells.filter(([r, c]) => { const s = shipAt(ships, r, c); return s && !s.hits.has(r * 10 + c); });
function waitFor(type, msg) { return new Promise((res) => { S.waiters[type] = res; net.send(msg); }); }
const areaCenter = (board, r0, c0, n) => cellToWorld(board, r0, c0).add(new THREE.Vector3((n - 1) / 2, 0, (n - 1) / 2));

// A plane that passes over `center`; resolves when it is overhead.
function flyover(center, navy, { height = 9, speed = 13, scale = 1 } = {}) {
  return new Promise((resolve) => {
    const plane = createBomber(navy);
    plane.scale.multiplyScalar(scale);
    const a = Math.random() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const lead = 1.4;
    const spawn = center.clone().setY(height).addScaledVector(dir, -speed * lead);
    plane.rotation.y = Math.atan2(-dir.z, dir.x);
    plane.position.copy(spawn);
    scene.add(plane);
    audio.flyby(lead + 2.2);
    let t = 0, over = false;
    setTimeout(() => { if (!over) { over = true; resolve(); } }, lead * 1000 + 500);
    animations.push((dt) => {
      t += dt;
      plane.userData.prop.rotation.x += dt * 60;
      plane.position.copy(spawn).addScaledVector(dir, speed * t);
      if (!over && t >= lead) { over = true; resolve(); }
      if (t > lead + 3) { scene.remove(plane); return true; }
      return false;
    });
  });
}

function nukeBlast(board) {
  const center = cellToWorld(board, 4.5, 4.5);
  fx.nuke(center);
  audio.nuke();
  flashScreen(1);
  setTimeout(() => flashScreen(0.6), 250);
}

async function useRecon(r0, c0) {
  S.powers.me.recon--; S.armed = null; S.busy = true; updatePowersUI();
  const cells = areaCells(r0, c0, 4);
  setStatus('YOUR TURN', 'Spy plane en route...', 'mine');
  toast('SPY PLANE LAUNCHED', '#7fe0ff');
  const occP = isLocal() ? Promise.resolve(scanCells(S.aiShips, cells)) : waitFor('scanResult', { t: 'scan', cells }).then((m) => m.occupied);
  const [occ] = await Promise.all([occP, flyover(areaCenter('enemy', r0, c0, 4), S.navy)]);
  if (S.phase !== 'battle') return;
  audio.sonar();
  const occSet = new Set(occ.map(([r, c]) => r * 10 + c));
  for (const [r, c] of cells) if (S.enemyGrid[r][c] === 0 && !S.spots.has(r * 10 + c)) addSpot(r, c, occSet.has(r * 10 + c));
  toast(`${occ.length} TARGET${occ.length === 1 ? '' : 'S'} SPOTTED`, '#7fe0ff', 2000);
  await sleep(1200);
  S.busy = false;
  setTurn('me');
  setStatus('YOUR TURN', 'Spy plane report is in. Red squares hide enemy targets.', 'mine');
}

async function volley(board, cells, navy, resultsP) {
  await Promise.all(cells.map(async ([r, c], i) => {
    await sleep(i * 140);
    await dropBomb(targetPos(board, r, c), navy, { plane: i % 3 === 1, sound: i % 3 === 1 });
    const res = (await resultsP)[i];
    if (S.phase === 'battle') applyResult(board, res, { quiet: true });
  }));
}

async function finishVolley(attacker, results, label) {
  updateFleetUI();
  const hits = results.filter((x) => x.hit).length, kills = results.filter((x) => x.sunk).length;
  const mine = attacker === 'me';
  toast(`${label}: ${hits} HIT${hits === 1 ? '' : 'S'}${kills ? `, ${kills} DESTROYED` : ''}`, mine ? '#ffb36b' : '#ff5a3c', 2400);
  if (kills) setTimeout(() => audio.stinger('sunk'), 300);
  if (results.some((x) => x.over)) { await sleep(2600); return endGame(mine); }
  await sleep(2400);
  S.busy = false;
  if (mine) setTurn(hits ? 'me' : 'them', hits > 0);
  else setTurn(hits ? 'them' : 'me', hits > 0);
}

async function useStrike(kind, r0, c0) {
  const cells = kind === 'nuke' ? unknownCells(S.enemyGrid) : areaCells(r0, c0, 3).filter(([r, c]) => S.enemyGrid[r][c] === 0);
  if (!cells.length) {
    setStatus('YOUR TURN', 'No new targets in that area. Pick another area or select Air Strike again to cancel.', 'mine');
    return;
  }
  S.powers.me[kind]--; S.armed = null; S.busy = true; updatePowersUI();
  for (const [r, c] of cells) S.enemyGrid[r][c] = 9;
  const resultsP = isLocal() ? Promise.resolve(cells.map(([r, c]) => resolveShot(S.aiShips, r, c)))
    : waitFor('strikeResult', { t: 'strike', kind, cells }).then((m) => m.results);
  if (kind === 'nuke') {
    setStatus('YOUR TURN', 'Nuclear strike inbound!', 'mine');
    toast('NUCLEAR STRIKE INBOUND', '#ff5a3c', 2200);
    moveCamera('enemy', 0.8);
    await flyover(cellToWorld('enemy', 4.5, 4.5), S.navy, { height: 12, speed: 10, scale: 1.6 });
    await dropBomb(cellToWorld('enemy', 4.5, 4.5), S.navy, { plane: false, scale: 2.2 });
    nukeBlast('enemy');
    const results = await resultsP;
    for (const res of results) applyResult('enemy', res, { quiet: true, silent: true });
    await sleep(1500);
    return finishVolley('me', results, 'NUKE');
  }
  setStatus('YOUR TURN', 'Air strike inbound!', 'mine');
  toast('AIR STRIKE INBOUND!', '#ffb36b');
  await volley('enemy', cells, S.navy, resultsP);
  return finishVolley('me', await resultsP, 'AIR STRIKE');
}

async function incomingStrike(kind, cells) {
  if (!canReceive()) { S.pendingIncoming.push(() => incomingStrike(kind, cells)); return; }
  S.busy = true;
  const results = cells.map(([r, c]) => resolveShot(S.myShips, r, c));
  if (S.mode === 'online') net.send({ t: 'strikeResult', results });
  else for (const x of results) S.ai.report(x.r, x.c, x.hit, x.sunk);
  moveCamera('mine', 0.8);
  if (kind === 'nuke') {
    setStatus('ENEMY TURN', 'The enemy has launched a nuclear strike!', 'theirs');
    toast('ENEMY NUKE INBOUND!', '#ff5a3c', 2200);
    await flyover(cellToWorld('mine', 4.5, 4.5), S.enemyNavy, { height: 12, speed: 10, scale: 1.6 });
    await dropBomb(cellToWorld('mine', 4.5, 4.5), S.enemyNavy, { plane: false, scale: 2.2 });
    nukeBlast('mine');
    for (const res of results) applyResult('mine', res, { quiet: true, silent: true });
    await sleep(1500);
  } else {
    setStatus('ENEMY TURN', 'Enemy air strike incoming!', 'theirs');
    toast('ENEMY AIR STRIKE!', '#ff5a3c');
    await volley('mine', cells, S.enemyNavy, Promise.resolve(results));
  }
  if (S.phase !== 'battle') return;
  return finishVolley('them', results, kind === 'nuke' ? 'ENEMY NUKE' : 'ENEMY AIR STRIKE');
}

async function incomingScan(cells) {
  if (!canReceive()) { S.pendingIncoming.push(() => incomingScan(cells)); return; }
  S.busy = true;
  const occ = scanCells(S.myShips, cells);
  if (S.mode === 'online') net.send({ t: 'scanResult', occupied: occ });
  else S.ai.scan(cells, occ);
  setStatus('ENEMY TURN', 'An enemy spy plane is scouting your positions!', 'theirs');
  toast('ENEMY SPY PLANE!', '#7fb6ff');
  moveCamera('mine', 0.8);
  const [r0, c0] = cells[0];
  await flyover(areaCenter('mine', r0, c0, 4), S.enemyNavy);
  await sleep(900);
  if (S.phase !== 'battle') return;
  S.busy = false;
  setTurn('them');
}

function armPower(kind) {
  if (S.phase !== 'battle' || S.turn !== 'me' || S.busy || !S.powers.me[kind]) return;
  audio.click();
  if (kind === 'nuke') return useStrike('nuke');
  setArmedPower(S.armed === kind ? null : kind);
  if (S.armed && cam.view !== 'enemy') moveCamera('enemy');
}

function setArmedPower(kind) {
  S.armed = kind;
  setStatus('YOUR TURN', kind ? `${POWERS[kind].name}: pick an area in enemy waters. Select the power again to cancel.` : 'Pick a target in enemy waters and drop a bomb.', 'mine');
  updatePowersUI();
}

function updatePowersUI() {
  const ready = S.phase === 'battle' && S.turn === 'me' && !S.busy;
  for (const k of Object.keys(POWERS)) {
    const b = $('pw-' + k);
    b.querySelector('span').textContent = S.powers.me[k];
    b.disabled = !ready || !S.powers.me[k];
    b.classList.toggle('armed', S.armed === k);
    b.classList.toggle('has', S.powers.me[k] > 0);
  }
  $('streak-count').textContent = S.streak.me;
  const lost = S.myShips.filter((s) => s.sunk).length;
  $('score').textContent = `Destroyed ${S.enemySunk.length}/${S.quota} · Lost ${lost}/${S.quota}`;
}

let cheatBuf = '';
function tryCheat(code) {
  const kind = CHEATS[code.toUpperCase().replace(/[^A-Z]/g, '')];
  if (!kind || !isLocal() || !['battle', 'waiting', 'placement'].includes(S.phase)) return false;
  S.powers.me[kind]++;
  cheatBuf = '';
  toast(`CHEAT ACTIVATED: ${POWERS[kind].name.toUpperCase()}`, '#9dff7a', 2200);
  audio.stinger('sunk');
  updatePowersUI();
  return true;
}
function cheatKey(key) {
  if (key.length !== 1 || !/[a-z]/i.test(key)) return;
  cheatBuf = (cheatBuf + key.toUpperCase()).slice(-12);
  for (const code of Object.keys(CHEATS)) if (cheatBuf.endsWith(code)) tryCheat(code);
}

// ---------------- Game over / story ----------------
function endGame(won) {
  S.phase = 'over';
  S.busy = false;
  S.armed = null;
  show('view-controls', false);
  show('powers', false);
  audio.stinger(won ? 'victory' : 'defeat');
  audio.setIntensity(0);
  if (isLocal()) {
    for (const s of S.aiShips) if (!s.sunk) revealEnemyShip(s, false);
  } else {
    net.send({ t: 'reveal', ships: S.myShips.filter((s) => !s.sunk).map(({ key, name, len, shape, kind, r, c, horiz }) => ({ key, name, len, shape, kind, r, c, horiz })) });
  }
  setStatus(won ? 'VICTORY' : 'DEFEAT', won ? `The ${NAVIES[S.enemyNavy].fleet} rests on the ocean floor.` : 'Your forces have been destroyed.', won ? 'mine' : 'theirs');
  toast(won ? 'VICTORY!' : 'DEFEAT', won ? '#ffcf6b' : '#ff5a3c', 2500);
  moveCamera('overview', 2.5);
  let title = won ? 'VICTORY!' : 'DEFEAT', text, again = 'Play Again';
  if (S.mode === 'story') {
    const loc = LOCATIONS[S.front];
    const dir = S.navy === 'usn' ? 1 : -1;
    const next = S.front + (won ? dir : -dir);
    if (next < 0 || next >= LOCATIONS.length) {
      title = won ? 'THE WAR IS WON!' : 'THE WAR IS LOST';
      text = won ? `${loc.name} has fallen. The ${NAVIES[S.enemyNavy].fleet} has surrendered. Your navy rules the Pacific!`
        : `${loc.name} has fallen. The ${NAVIES[S.navy].fleet} has surrendered. Start a new campaign and change history.`;
      saveFront(S.navy, 3);
      S.front = 3;
      again = 'New Campaign';
    } else {
      text = won ? `${loc.name} is ours! The front pushes forward to ${LOCATIONS[next].name}.`
        : `We lost ${loc.name}. The front falls back to ${LOCATIONS[next].name}.`;
      saveFront(S.navy, next);
      S.front = next;
      again = 'Continue Campaign';
    }
  } else {
    text = won ? `You sank the entire ${NAVIES[S.enemyNavy].fleet}. Victory in the Pacific!` : `The ${NAVIES[S.navy].fleet} lies at the bottom of the sea. Revenge awaits.`;
  }
  setTimeout(() => {
    if (S.phase !== 'over') return;
    $('message-title').textContent = title;
    $('message-text').textContent = text;
    $('btn-again').textContent = again;
    show('btn-again', true);
    show('message', true);
  }, 3500);
}

function showBriefing() {
  S.mode = 'story';
  S.front = loadFront(S.navy);
  const loc = LOCATIONS[S.front];
  const toward = S.navy === 'usn' ? LOCATIONS[LOCATIONS.length - 1].name : LOCATIONS[0].name;
  $('brief-title').textContent = `Battle of ${loc.name}`;
  $('brief-place').textContent = `${loc.place}, ${loc.year}`;
  $('brief-text').textContent = loc.text;
  $('brief-goal').textContent = `Destroy ${battleQuota(S.front)} enemy ships or land units before they destroy ${battleQuota(S.front)} of yours. Win to push the front toward ${toward}.`;
  $('front-map').innerHTML = LOCATIONS.map((l, i) => {
    const cls = i === S.front ? 'front' : i < S.front ? 'usn' : 'ijn';
    return `<div class="node ${cls}"><i></i><span>${l.name}</span></div>`;
  }).join('');
  $('front-map').insertAdjacentHTML('afterbegin', `<img class="flag" src="${flags.usn}" alt="">`);
  $('front-map').insertAdjacentHTML('beforeend', `<img class="flag" src="${flags.ijn}" alt="">`);
  show('menu', false); show('message', false); show('briefing', true);
}

function playAgain() {
  if (S.mode === 'command') return startCommand();
  if (S.mode === 'story') return showBriefing();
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
    else if (S.phase === 'placement' && m.round === S.round) updatePlacementStatus();
  } else if (m.t === 'hello') {
    if (!net.isHost && S.phase === 'menu') { applyNavy(otherNavy(m.navy)); startOnline(); }
  } else if (m.t === 'fire') {
    incomingFire(m.r, m.c);
  } else if (m.t === 'strike') {
    incomingStrike(m.kind, m.cells);
  } else if (m.t === 'scan') {
    incomingScan(m.cells);
  } else if (m.t === 'strikeResult' || m.t === 'scanResult') {
    const w = S.waiters[m.t];
    if (w) { delete S.waiters[m.t]; w(m); }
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

function commandCell(e) {
  updatePointer(e);
  return raycaster.ray.intersectPlane(gridPlane, hitPt) ? command.pickCell(hitPt) : null;
}
function setFleetListsOpen(open) {
  $('btn-fleets').setAttribute('aria-expanded', open);
}

canvas.addEventListener('pointermove', (e) => { if (command.active) return command.onHover(commandCell(e)); updatePointer(e); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (!$('music-panel').classList.contains('hidden')) {
    $('music-panel').classList.add('hidden');
    return;
  }
  if (!e.isPrimary || (e.button !== 0 && e.button !== 2)) return;
  if (command.active) {
    const fleetButton = $('btn-fleets');
    if (e.button === 0 && fleetButton.getAttribute('aria-expanded') === 'true' && fleetButton.offsetParent) {
      return setFleetListsOpen(false);
    }
    const cell = commandCell(e);
    if (e.button === 2) return command.select(command.sel);
    command.onHover(cell);
    return command.onClick(cell);
  }
  updatePointer(e);
  const fleetButton = $('btn-fleets');
  if (e.button === 0 && S.hover && fleetButton.getAttribute('aria-expanded') === 'true' && fleetButton.offsetParent) {
    return setFleetListsOpen(false);
  }
  if (e.button === 2) return S.armed ? setArmedPower(null) : rotate();
  if (S.phase === 'placement') return placementClick();
  const h = S.hover;
  if (S.armed && S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'enemy') {
    const [r0, c0] = areaStart(h.r, h.c, POWERS[S.armed].size);
    return S.armed === 'recon' ? useRecon(r0, c0) : useStrike(S.armed, r0, c0);
  }
  if (S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'enemy' && S.enemyGrid[h.r][h.c] === 0) fireAt(h.r, h.c);
  else if (S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'mine') moveCamera('enemy');
});
document.addEventListener('pointerdown', () => audio.init(), { capture: true });
window.addEventListener('keydown', (e) => {
  audio.init();
  if (e.target && e.target.tagName === 'INPUT') return;
  cheatKey(e.key);
  if (e.key === 'r' || e.key === 'R') rotate();
  if (e.key === 'Escape') {
    if (!$('music-panel').classList.contains('hidden')) $('music-panel').classList.add('hidden');
    else if (command.active && command.phase === 'battle' && command.turn === 'me' && !command.busy) command.select(command.sel);
    else if (S.armed) setArmedPower(null);
  }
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
    if (S.phase === 'menu') { clearLayer(); decorFleets(); }
  };
}
try { const saved = localStorage.getItem('battleship-navy'); if (NAVIES[saved]) applyNavy(saved); } catch (_) {}

function decorFleets() {
  for (const s of randomFleet(S.navy, FLEET, emptyGrid())) addShipModel('mine', s);
  for (const s of randomFleet(S.enemyNavy, FLEET, emptyGrid())) addShipModel('enemy', s);
}
for (const k of Object.keys(POWERS)) $('pw-' + k).onclick = () => armPower(k);
$('streak').onclick = () => { const code = window.prompt('Enter cheat code'); if (code && !tryCheat(code)) toast('INVALID CODE', '#aaa'); };
$('btn-story').onclick = showBriefing;
$('btn-brief-go').onclick = () => { S.mode = 'story'; show('briefing', false); startPlacement(); };
$('btn-brief-reset').onclick = () => { saveFront(S.navy, 3); showBriefing(); };
$('btn-brief-menu').onclick = () => { show('briefing', false); show('menu', true); showMenuSection('menu-main'); };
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
$('btn-fleets').onclick = (e) => setFleetListsOpen(e.currentTarget.getAttribute('aria-expanded') !== 'true');
$('btn-view-mine').onclick = () => moveCamera('mine', 0.9);
$('btn-view-enemy').onclick = () => moveCamera('enemy', 0.9);
$('btn-mute').onclick = () => {
  audio.init();
  const muted = audio.toggleMute();
  $('btn-mute').innerHTML = muted ? 'Sound OFF' : 'Sound ON';
};

// ---------------- Music picker ----------------
const SONG_KEY = 'battleship-song';
let currentSong = SONGS[0].id;
try { currentSong = localStorage.getItem(SONG_KEY) || SONGS[0].id; } catch (_) {}
async function customSongs() { try { return await songStore.list(); } catch (_) { return []; } }
async function renderSongs() {
  const list = [...SONGS.map(({ id, name }) => ({ id, name })), ...(await customSongs())];
  $('song-list').innerHTML = list.map((x) => `<li class="${x.id === currentSong ? 'selected' : ''}" data-id="${x.id}">
    <button class="pick" title="${escapeHtml(x.name)}">${x.id === currentSong ? '&#9654; ' : ''}${escapeHtml(x.name)}${x.id.startsWith('custom:') ? '<small>your song</small>' : ''}</button>
    ${x.id.startsWith('custom:') ? '<button class="del" title="Remove">&#10005;</button>' : ''}</li>`).join('');
  const cur = list.find((x) => x.id === currentSong);
  $('song-name').textContent = cur ? cur.name : SONGS[0].name;
}
const escapeHtml = (t) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
function validateAudioFile(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.src = '';
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 4000);
    el.onloadedmetadata = () => done(true);
    el.onerror = () => done(false);
    el.preload = 'metadata';
    el.src = url;
  });
}
async function selectSong(id) {
  audio.init();
  if (id.startsWith('custom:')) {
    const blob = await songStore.get(id).catch(() => null);
    if (!blob) return selectSong(SONGS[0].id);
    audio.playCustom(blob, () => {
      toast('COULD NOT PLAY SONG', '#ff8a4c');
      selectSong(SONGS[0].id);
    });
  } else audio.setSong(id);
  currentSong = id;
  try { localStorage.setItem(SONG_KEY, id); } catch (_) {}
  renderSongs();
}
$('btn-music').onclick = () => { $('music-panel').classList.toggle('hidden'); renderSongs(); };
$('song-list').onclick = async (e) => {
  const li = e.target.closest('li'); if (!li) return;
  const id = li.dataset.id;
  if (e.target.closest('.del')) {
    await songStore.remove(id);
    if (id === currentSong) return selectSong(SONGS[0].id);
    return renderSongs();
  }
  selectSong(id);
};
$('song-file').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  if (!(await validateAudioFile(file))) { toast('UNSUPPORTED AUDIO FILE', '#ff8a4c'); return; }
  try { await selectSong(await songStore.add(file)); } catch (_) { toast('COULD NOT SAVE SONG', '#aaa'); }
};
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#music-panel, #btn-music')) $('music-panel').classList.add('hidden');
});
(async () => {
  if (currentSong.startsWith('custom:')) {
    const blob = await songStore.get(currentSong).catch(() => null);
    if (blob) audio.playCustom(blob, () => { toast('COULD NOT PLAY SONG', '#ff8a4c'); selectSong(SONGS[0].id); });
    else currentSong = SONGS[0].id;
  } else audio.setSong(currentSong);
  renderSongs();
})();

// ---------------- Main loop ----------------
const clock = new THREE.Clock();
let elapsed = 0, nextLightning = 8, flash = 0, flashSeq = [];

function updateHover(t) {
  const h = S.hover;
  // targeting reticle
  const myMove = S.phase === 'battle' && S.turn === 'me' && !S.busy && h && h.board === 'enemy';
  const armed = myMove && S.armed && S.armed !== 'nuke';
  const targeting = armed || (myMove && S.enemyGrid[h.r][h.c] === 0);
  hoverMesh.visible = cross.visible = !!targeting;
  if (targeting) {
    let p = cellToWorld('enemy', h.r, h.c);
    const n = armed ? POWERS[S.armed].size : 1;
    if (armed) { const [r0, c0] = areaStart(h.r, h.c, n); p = areaCenter('enemy', r0, c0, n); }
    hoverMesh.scale.set(n, n, 1);
    hoverMat.color.set(armed ? POWERS[S.armed].color : 0xff7a30);
    hoverMesh.position.y = isLand('enemy', h.r, h.c) && !armed ? LAND_H + 0.03 : armed ? 0.5 : 0.15;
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
    ghost = makeGhost(createPieceModel(spec.key, spec.len, S.navy));
    ghostKey = spec.key;
    scene.add(ghost);
  }
  if (h && h.board === 'mine') {
    ghost.visible = true;
    positionModel(ghost, 'mine', { ...spec, r: h.r, c: h.c, horiz: S.horiz });
    ghost.position.y = (ghost.userData.baseY ?? 0) + 0.05 + Math.sin(t * 4) * 0.03;
    ghost.userData.setValid(canPlace(S.myShips, h.r, h.c, spec, S.horiz, S.myTerrain));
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
      if (o.userData.land) { o.position.y = o.userData.baseY - e * 0.12; o.rotation.z = e * 0.12; continue; }
      o.position.y = (o.userData.baseY ?? 0) + Math.sin(elapsed * 1.3 + b.phase) * 0.025 * (1 - e * 0.6) - e * 0.17;
      o.rotation.x = Math.sin(elapsed * 1.1 + b.phase) * 0.025 + e * 0.26;
      o.rotation.z = Math.sin(elapsed * 0.9 + b.phase * 2) * 0.012 + e * 0.07;
      for (const f of o.userData.flags || []) f.rotation.y = Math.sin(elapsed * 3 + b.phase) * 0.35;
    } else if (o.userData.marker) {
      o.position.y = (o.userData.baseY || 0) + (o.userData.land ? 0 : Math.sin(elapsed * 2 + o.userData.phase) * 0.03);
      if (o.userData.ripple) for (const ring of o.children) {
        const k = (elapsed * 0.45 + o.userData.phase + ring.userData.ripple) % 1;
        ring.scale.setScalar(0.6 + k * 1.3); ring.material.opacity = 0.55 * (1 - k);
      }
    }
  }
  spotMat.opacity = 0.45 + Math.sin(elapsed * 5) * 0.2;
  updateHover(elapsed);
  command.update(dt, elapsed);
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

// ---------------- Fleet Command ----------------
const command = new FleetCommand({
  scene, fx, audio, animations, sleep, dropBomb,
  ui: {
    setStatus, toast, flash: flashScreen,
    panel(state) {
      show('cmd-panel', state !== 'none');
      show('cmd-deploy', state === 'deploy');
      show('cmd-battle', state === 'battle' || state === 'wait');
      if (command.active && cam.view === 'command') {
        requestAnimationFrame(() => {
          if (!command.active || cam.view !== 'command') return;
          const v = viewFor('command');
          cam.toPos.copy(v.pos); cam.toLook.copy(v.look);
          if (cam.t >= 1) { cam.pos.copy(v.pos); cam.look.copy(v.look); }
        });
      }
    },
    fleet: renderCommandUI,
    gameOver(won, text) {
      audio.stinger(won ? 'victory' : 'defeat');
      audio.setIntensity(0);
      setStatus(won ? 'VICTORY' : 'DEFEAT', text, won ? 'mine' : 'theirs');
      toast(won ? 'VICTORY!' : 'DEFEAT', won ? '#ffcf6b' : '#ff5a3c', 2500);
      setTimeout(() => {
        if (!command.active) return;
        $('message-title').textContent = won ? 'VICTORY!' : 'DEFEAT';
        $('message-text').textContent = text;
        $('btn-again').textContent = 'Play Again';
        show('btn-again', true); show('message', true);
      }, 3000);
    },
  },
});
function renderCommandUI(cmd) {
  const li = (s, mine) => {
    const pips = mine ? '■'.repeat(s.len - s.hits.size) + '□'.repeat(s.hits.size) : '■'.repeat(s.len);
    const extra = mine && s.key === 'carrier' ? `<small>${s.planes} planes</small>` : '';
    const cls = [s.sunk ? 'sunk' : '', mine && cmd.sel === s ? 'sel' : '', mine && s.acted && cmd.turn === 'me' ? 'done' : ''].join(' ');
    return `<li class="${cls}"${mine ? ` data-ship="${s.key}"` : ''}><span>${s.name}${extra}</span><span class="pips">${pips}</span></li>`;
  };
  $('my-fleet-list').innerHTML = cmd.ships.filter((s) => s.side === 'me').map((s) => li(s, true)).join('');
  $('enemy-fleet-list').innerHTML = cmd.ships.filter((s) => s.side === 'ai').map((s) => li(s, false)).join('');
  const s = cmd.sel, myTurn = cmd.phase === 'battle' && cmd.turn === 'me' && !cmd.busy;
  if (s) {
    $('cmd-ship').textContent = `${s.name}${s.acted ? ' (orders given)' : ''}`;
    const sp = s.spec;
    const extraDesc = s.key === 'carrier' && s.planes <= 0 ? ' No planes left — Move only.' : cmd.mode === 'raid' ? ` Pick up to ${Math.min(3, s.planes)} targets.` : '';
    $('cmd-desc').textContent = `${sp.desc} Moves ${sp.move}${sp.range ? `, range ${sp.range}` : ''}.${extraDesc}`;
  } else {
    $('cmd-ship').textContent = myTurn ? 'Select a ship' : cmd.phase === 'battle' ? 'Enemy turn' : '';
    $('cmd-desc').textContent = myTurn ? 'Click one of your ships in the blue waters.' : '';
  }
  const can = myTurn && s && !s.acted;
  const isCarrier = s && s.key === 'carrier';
  $('cmd-move').disabled = !can;
  $('cmd-fire').disabled = !can || isCarrier;
  $('cmd-raid').disabled = !can || !isCarrier || s.planes <= 0;
  $('cmd-launch').disabled = !(can && cmd.mode === 'raid' && cmd.raid.length);
  $('cmd-fire').classList.toggle('hidden', !!isCarrier);
  $('cmd-raid').classList.toggle('hidden', !isCarrier);
  $('cmd-launch').classList.toggle('hidden', !isCarrier);
  $('cmd-end').disabled = !myTurn;
  for (const [id, m] of [['cmd-move', 'move'], ['cmd-fire', 'fire'], ['cmd-raid', 'raid']]) $(id).classList.toggle('on', cmd.mode === m && !!can);
}
function startCommand() {
  net.destroy();
  resetBoards();
  S.mode = 'command'; S.phase = 'command';
  world.boards.mine.visible = world.boards.enemy.visible = false;
  for (const id of ['menu', 'message', 'placement-controls', 'view-controls', 'powers', 'briefing']) show(id, false);
  show('hud', true);
  $('my-fleet-title').innerHTML = navyLabel(S.navy);
  $('enemy-fleet-title').innerHTML = navyLabel(S.enemyNavy);
  document.body.classList.add('command');
  moveCamera('command', 1.6);
  command.start(S.navy, S.enemyNavy);
}
function stopCommand() {
  if (!command.active) return;
  command.stop();
  fx.clearFires();
  document.body.classList.remove('command');
  world.boards.mine.visible = world.boards.enemy.visible = true;
  show('cmd-panel', false);
}
$('btn-command').onclick = startCommand;
$('cmd-shuffle').onclick = () => command.shuffle();
$('cmd-begin').onclick = () => command.begin();
$('cmd-move').onclick = () => command.setMode('move');
$('cmd-fire').onclick = () => command.setMode('fire');
$('cmd-raid').onclick = () => command.setMode('raid');
$('cmd-launch').onclick = () => command.launch();
$('cmd-end').onclick = () => command.endTurn();
$('cmd-quit').onclick = $('cmd-quit2').onclick = goMenu;
$('my-fleet-list').onclick = (e) => {
  if (!command.active || command.phase !== 'battle' || command.turn !== 'me' || command.busy) return;
  const key = e.target.closest('li[data-ship]')?.dataset.ship;
  if (!key) return;
  const ship = command.ships.find((s) => s.side === 'me' && s.key === key && !s.sunk);
  if (ship) { audio.click(); command.select(ship); setFleetListsOpen(false); }
};

// ---------------- Boot ----------------
goMenu();
loop();
const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam) {
  showMenuSection('menu-join');
  $('join-code').value = joinParam.toUpperCase().slice(0, 4);
  joinGame();
}
window.__battleship = { S, audio, command, camera, cam, boards: world.boards, fireAt, fx, cellToWorld, useRecon, useStrike, tryCheat, timeScale: 1 };
