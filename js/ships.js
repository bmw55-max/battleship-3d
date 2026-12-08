import * as THREE from 'three';
import { NAVIES, flagTexture, roundelTexture } from './navies.js';
import { LAND_H, LAND_UNITS } from './campaign.js';

export const FLEET = [
  { key: 'carrier', name: 'Carrier', len: 5 },
  { key: 'battleship', name: 'Battleship', len: 4 },
  { key: 'cruiser', name: 'Cruiser', len: 3 },
  { key: 'submarine', name: 'Submarine', len: 3 },
  { key: 'destroyer', name: 'Destroyer', len: 2 },
];

const shared = {
  white: new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.6 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1c2125, metalness: 0.5, roughness: 0.5 }),
  window: new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xffaa33, emissiveIntensity: 1.2 }),
};
const navyMats = {};
function mats(navy) {
  if (navyMats[navy]) return navyMats[navy];
  const n = NAVIES[navy];
  const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  const hullDark = new THREE.Color(n.hull).multiplyScalar(0.65);
  return (navyMats[navy] = {
    ...shared,
    hull: std(n.hull, 0.55, 0.5),
    hullDark: std(hullDark, 0.55, 0.55),
    deck: std(n.deck, 0.25, 0.75),
    flight: std(n.flight, 0.1, 0.9),
    stripe: std(n.stripe, 0.2, 0.6),
    sub: std(new THREE.Color(n.hull).multiplyScalar(0.5), 0.5, 0.4),
    plane: std(n.plane, 0.3, 0.6),
    uniform: std(n.uniform, 0, 0.9),
    helmet: std(n.helmet, 0.3, 0.6),
    planeUnder: std(n.planeUnder, 0.3, 0.6),
    flag: new THREE.MeshStandardMaterial({ map: flagTexture(navy), side: THREE.DoubleSide, roughness: 0.8 }),
    roundel: new THREE.MeshBasicMaterial({ map: roundelTexture(navy), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  });
}
let M = mats('usn');

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}
function cyl(rt, rb, h, mat, seg = 12) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
}

function hull(length, width, height, bowLen, mat) {
  const h = length / 2, w = width / 2;
  const s = new THREE.Shape();
  s.moveTo(-h, -w * 0.8);
  s.quadraticCurveTo(-h, -w, -h + 0.1, -w);
  s.lineTo(h - bowLen, -w);
  s.quadraticCurveTo(h - bowLen * 0.3, -w * 0.8, h, 0);
  s.quadraticCurveTo(h - bowLen * 0.3, w * 0.8, h - bowLen, w);
  s.lineTo(-h + 0.1, w);
  s.quadraticCurveTo(-h, w, -h, w * 0.8);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, mat);
  return mesh;
}

function turret(dir = 1, scale = 1) {
  const g = new THREE.Group();
  const base = cyl(0.13 * scale, 0.15 * scale, 0.09 * scale, M.hullDark, 14);
  g.add(base);
  const top = box(0.2 * scale, 0.08 * scale, 0.22 * scale, M.hull, 0.02 * dir * scale, 0.06 * scale, 0);
  g.add(top);
  for (const z of [-0.05, 0.05]) {
    const b = cyl(0.018 * scale, 0.022 * scale, 0.36 * scale, M.dark, 8);
    b.rotation.z = Math.PI / 2;
    b.position.set(0.2 * dir * scale, 0.07 * scale, z * scale);
    g.add(b);
  }
  return g;
}

function bridge(h = 0.35) {
  const g = new THREE.Group();
  g.add(box(0.36, h * 0.5, 0.32, M.deck, 0, h * 0.25, 0));
  g.add(box(0.28, h * 0.35, 0.28, M.deck, 0.02, h * 0.67, 0));
  g.add(box(0.03, 0.04, 0.29, M.window, 0.15, h * 0.72, 0));
  const mast = cyl(0.015, 0.02, 0.4, M.dark, 6);
  mast.position.set(-0.02, h + 0.2, 0);
  g.add(mast);
  const yard = box(0.02, 0.02, 0.24, M.dark, -0.02, h + 0.28, 0);
  g.add(yard);
  return g;
}

function funnel() {
  const f = cyl(0.08, 0.1, 0.32, M.hullDark, 12);
  f.position.y = 0.16;
  f.rotation.z = 0.12;
  const cap = cyl(0.085, 0.085, 0.04, M.dark, 12);
  cap.position.y = 0.32;
  const g = new THREE.Group();
  g.add(f, cap);
  return g;
}

function plane() {
  const g = new THREE.Group();
  g.add(box(0.26, 0.04, 0.05, M.plane));
  g.add(box(0.07, 0.015, 0.26, M.plane, 0.02, 0, 0));
  g.add(box(0.05, 0.012, 0.11, M.plane, -0.11, 0.01, 0));
  g.add(box(0.04, 0.06, 0.01, M.plane, -0.11, 0.035, 0));
  return g;
}

function flagstaff(h = 0.5) {
  const g = new THREE.Group();
  const pole = cyl(0.01, 0.014, h, shared.dark, 6); pole.position.y = h / 2; g.add(pole);
  const pivot = new THREE.Group(); pivot.position.y = h - 0.12;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.28), M.flag);
  flag.position.x = -0.21;
  pivot.add(flag); g.add(pivot);
  g.userData.pivot = pivot;
  return g;
}

export function createShipModel(key, len, navy = 'usn') {
  M = mats(navy);
  const g = new THREE.Group();
  const flags = [];
  const addFlag = (x, y, z, h) => { const f = flagstaff(h); f.position.set(x, y, z); g.add(f); flags.push(f.userData.pivot); };
  const L = len * 0.92;
  const deckY = 0.2;
  if (key === 'submarine') {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, L - 0.4, 6, 16), M.sub);
    body.rotation.z = Math.PI / 2;
    body.scale.set(1, 1, 0.85);
    body.position.y = 0.0;
    g.add(body);
    const tower = box(0.42, 0.28, 0.14, M.sub, 0.15, 0.3, 0);
    g.add(tower);
    const towerTop = box(0.3, 0.05, 0.12, M.dark, 0.12, 0.46, 0);
    g.add(towerTop);
    const peri = cyl(0.012, 0.012, 0.25, M.dark, 6);
    peri.position.set(0.18, 0.58, 0);
    g.add(peri);
    const fin = box(0.12, 0.02, 0.5, M.sub, 0.15, 0.28, 0);
    g.add(fin);
    const rudder = box(0.16, 0.22, 0.02, M.sub, -L / 2 + 0.05, 0.05, 0);
    g.add(rudder);
    addFlag(0.02, 0.48, 0, 0.42);
    g.userData.baseY = -0.02;
  } else {
    const width = key === 'carrier' ? 0.62 : key === 'battleship' ? 0.56 : key === 'cruiser' ? 0.48 : 0.4;
    const bowLen = Math.min(0.9, L * 0.28);
    const hullH = 0.45;
    const h = hull(L, width, hullH, bowLen, M.hull);
    h.position.y = -0.25;
    g.add(h);
    // waterline stripe
    const s = hull(L * 1.005, width * 1.02, 0.07, bowLen, M.stripe);
    s.position.y = -0.06;
    g.add(s);

    if (key === 'carrier') {
      const fd = box(L * 1.02, 0.06, width * 1.45, M.flight, -0.05, deckY + 0.03, 0.06);
      g.add(fd);
      const line = box(L * 0.9, 0.005, 0.025, M.white, -0.05, deckY + 0.065, 0.06);
      g.add(line);
      for (let i = 0; i < 6; i++) g.add(box(0.12, 0.005, 0.02, M.white, -L / 2 + 0.4 + i * 0.6, deckY + 0.066, -0.12));
      const island = new THREE.Group();
      island.add(box(0.7, 0.32, 0.16, M.deck, 0, 0.16, 0));
      island.add(box(0.4, 0.14, 0.14, M.deck, 0.05, 0.39, 0));
      island.add(box(0.02, 0.04, 0.15, M.window, 0.26, 0.4, 0));
      const mast = cyl(0.015, 0.02, 0.45, M.dark, 6); mast.position.set(0.05, 0.68, 0); island.add(mast);
      const radar = box(0.02, 0.08, 0.2, M.dark, 0.05, 0.75, 0); island.add(radar);
      island.position.set(0.3, deckY + 0.06, -width * 0.62);
      g.add(island);
      for (let i = 0; i < 3; i++) {
        const p = plane();
        p.position.set(-L / 2 + 0.6 + i * 0.55, deckY + 0.085, 0.18 - (i % 2) * 0.12);
        p.rotation.y = 0.5;
        g.add(p);
      }
      const p2 = plane(); p2.position.set(L / 2 - 0.5, deckY + 0.085, 0.15); g.add(p2);
      if (navy === 'ijn') {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), new THREE.MeshStandardMaterial({ color: 0xbc002d, roughness: 0.8 }));
        disc.rotation.x = -Math.PI / 2; disc.position.set(-L / 2 + 0.35, deckY + 0.064, 0.06); g.add(disc);
      } else {
        g.add(box(0.06, 0.005, 0.3, shared.white, -L / 2 + 0.3, deckY + 0.064, 0.06));
      }
      addFlag(0.05, deckY + 0.6, -width * 0.62, 0.55);
    } else {
      g.add(box(L * 0.7, 0.05, width * 0.7, M.deck, -0.05, deckY + 0.02, 0));
      if (key === 'battleship') {
        g.add(box(1.0, 0.16, 0.36, M.deck, -0.15, deckY + 0.1, 0));
        const b = bridge(0.42); b.position.set(0.15, deckY + 0.18, 0); g.add(b);
        const f = funnel(); f.position.set(-0.35, deckY + 0.18, 0); g.add(f);
        const t1 = turret(1, 1.15); t1.position.set(L / 2 - 0.85, deckY + 0.06, 0); g.add(t1);
        const t2 = turret(1, 1.15); t2.position.set(L / 2 - 1.35, deckY + 0.14, 0); g.add(t2);
        const t3 = turret(-1, 1.15); t3.position.set(-L / 2 + 0.55, deckY + 0.06, 0); g.add(t3);
      } else if (key === 'cruiser') {
        g.add(box(0.7, 0.14, 0.3, M.deck, -0.05, deckY + 0.09, 0));
        const b = bridge(0.34); b.position.set(0.18, deckY + 0.16, 0); g.add(b);
        const f = funnel(); f.position.set(-0.22, deckY + 0.16, 0); g.add(f);
        const t1 = turret(1); t1.position.set(L / 2 - 0.65, deckY + 0.06, 0); g.add(t1);
        const t2 = turret(-1); t2.position.set(-L / 2 + 0.45, deckY + 0.06, 0); g.add(t2);
      } else {
        const b = bridge(0.3); b.position.set(0.05, deckY + 0.04, 0); g.add(b);
        const f = funnel(); f.scale.setScalar(0.8); f.position.set(-0.28, deckY + 0.04, 0); g.add(f);
        const t1 = turret(1, 0.85); t1.position.set(L / 2 - 0.45, deckY + 0.06, 0); g.add(t1);
      }
    }
    if (key !== 'carrier') addFlag(-L / 2 + 0.14, deckY, 0, 0.55);
    g.userData.baseY = 0;
  }
  g.userData.flags = flags;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}

const ghostOk = new THREE.MeshStandardMaterial({ color: 0x55d0ff, transparent: true, opacity: 0.55, emissive: 0x1a6aa0, depthWrite: false });
const ghostBad = new THREE.MeshStandardMaterial({ color: 0xff4433, transparent: true, opacity: 0.55, emissive: 0x801a10, depthWrite: false });

export function makeGhost(model) {
  model.traverse((o) => { if (o.isMesh) o.material = ghostOk; });
  model.userData.setValid = (ok) => model.traverse((o) => { if (o.isMesh) o.material = ok ? ghostOk : ghostBad; });
  return model;
}

const charred = new THREE.MeshStandardMaterial({ color: 0x2a2522, metalness: 0.3, roughness: 0.9 });
const burnt = new Map();
function burntOf(mat) {
  if (!burnt.has(mat)) {
    const m = mat.clone();
    if (m.color) m.color.multiplyScalar(0.32).lerp(new THREE.Color(0x221c18), 0.35);
    if (m.emissive) m.emissive.setHex(0);
    burnt.set(mat, m);
  }
  return burnt.get(mat);
}
// Blackened but still recognisable.
export function charShip(model) {
  model.traverse((o) => { if (o.isMesh && o.material !== shared.window && !o.userData.damage) o.material = burntOf(o.material); });
}

const holeMat = new THREE.MeshStandardMaterial({ color: 0x300800, emissive: 0xff3a08, emissiveIntensity: 1.8 });
// Blast damage on one tile of a piece. `offset` is the tile index along the piece's length.
export function damagePiece(model, offset, len) {
  const g = new THREE.Group();
  g.userData.damage = true;
  const x = offset - (len - 1) / 2;
  // Blacken the parts of the ship that sit on this tile.
  model.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const box3 = new THREE.Box3(), c = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isMesh || o.userData.damage || o.material === shared.window) return;
    box3.setFromObject(o).getCenter(c).applyMatrix4(inv);
    const size = box3.getSize(new THREE.Vector3()).length();
    if (Math.abs(c.x - x) < 0.5 && size < 1.6) o.material = burntOf(o.material);
  });
  for (const z of [-0.2, 0.2]) {
    const hole = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), holeMat);
    hole.userData.damage = true; hole.scale.set(1.4, 0.9, 0.5); hole.position.set(x + (Math.random() - 0.5) * 0.3, 0.16, z);
    g.add(hole);
  }
  for (let i = 0; i < 3; i++) {
    const p = box(0.16, 0.02, 0.1, charred, x + (Math.random() - 0.5) * 0.4, 0.34, (Math.random() - 0.5) * 0.25);
    p.rotation.set(Math.random() - 0.5, Math.random() * 3, Math.random() - 0.5);
    p.userData.damage = true; g.add(p);
  }
  model.add(g);
}

export function createBomb() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3b4a34, metalness: 0.5, roughness: 0.5 });
  const body = cyl(0.12, 0.12, 0.5, mat, 14); g.add(body);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat);
  nose.rotation.x = Math.PI; nose.position.y = -0.25; g.add(nose);
  const tail = cyl(0.12, 0.05, 0.25, mat, 14); tail.position.y = 0.37; g.add(tail);
  const finMat = new THREE.MeshStandardMaterial({ color: 0x2a3326, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const fin = box(0.02, 0.22, 0.2, finMat);
    fin.position.y = 0.45;
    const pivot = new THREE.Group(); pivot.rotation.y = (i * Math.PI) / 2; pivot.add(fin); fin.position.z = 0.1;
    g.add(pivot);
  }
  const band = cyl(0.125, 0.125, 0.04, new THREE.MeshStandardMaterial({ color: 0xd0a020 }), 14);
  band.position.y = -0.1; g.add(band);
  return g;
}

// WW2 dive bomber (SBD Dauntless / Aichi D3A "Val" style). Nose points along +x.
export function createBomber(navy) {
  const m = mats(navy);
  const g = new THREE.Group();
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 1.1, 6, 12), m.plane);
  fus.rotation.z = Math.PI / 2; g.add(fus);
  const belly = box(1.0, 0.08, 0.16, m.planeUnder, 0, -0.08, 0); g.add(belly);
  const cowl = cyl(0.14, 0.13, 0.18, shared.dark, 14); cowl.rotation.z = Math.PI / 2; cowl.position.x = 0.66; g.add(cowl);
  const prop = new THREE.Group(); prop.position.x = 0.77;
  prop.add(box(0.02, 0.62, 0.05, shared.dark), box(0.02, 0.05, 0.62, shared.dark));
  g.add(prop);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 8), new THREE.MeshStandardMaterial({ color: 0x9ec4d8, metalness: 0.8, roughness: 0.15 }));
  canopy.scale.set(3, 0.9, 0.9); canopy.position.set(0.05, 0.1, 0); g.add(canopy);
  const wing = box(0.42, 0.035, 2.3, m.plane, 0.1, -0.05, 0); g.add(wing);
  g.add(box(0.42, 0.01, 2.3, m.planeUnder, 0.1, -0.072, 0));
  g.add(box(0.2, 0.025, 0.8, m.plane, -0.62, 0.02, 0));
  g.add(box(0.26, 0.3, 0.025, m.plane, -0.64, 0.16, 0));
  const decal = new THREE.PlaneGeometry(0.34, 0.34);
  for (const z of [-0.8, 0.8]) {
    const d = new THREE.Mesh(decal, m.roundel); d.rotation.x = -Math.PI / 2; d.position.set(0.1, -0.03, z); g.add(d);
  }
  for (const z of [-0.125, 0.125]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), m.roundel); d.position.set(-0.3, 0, z); g.add(d);
  }
  if (navy === 'ijn') {
    for (const z of [-0.35, 0.35]) {
      const leg = box(0.05, 0.22, 0.04, m.plane, 0.2, -0.17, z); g.add(leg);
      const spat = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), m.plane); spat.scale.set(1.8, 1, 0.7); spat.position.set(0.2, -0.28, z); g.add(spat);
    }
  }
  g.userData.prop = prop;
  g.scale.setScalar(1.7);
  return g;
}

// ---------------- Land units ----------------
const LM = {
  concrete: new THREE.MeshStandardMaterial({ color: 0x8c8a80, roughness: 0.95 }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x62605a, roughness: 0.95 }),
  sandbag: new THREE.MeshStandardMaterial({ color: 0xa08c62, roughness: 1 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xc89a70, roughness: 0.8 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 0.9 }),
};
const LAND_KEYS = new Set(LAND_UNITS.map((u) => u.key));

function sandbags(g, cx, cz, radius, count, from = 0, to = Math.PI * 2) {
  for (let i = 0; i < count; i++) {
    const a = from + ((to - from) * (i + 0.5)) / count;
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.14, 3, 6), LM.sandbag);
    b.rotation.z = Math.PI / 2; b.rotation.y = -a + Math.PI / 2;
    b.position.set(cx + Math.cos(a) * radius, 0.06 + (i % 2) * 0.02, cz + Math.sin(a) * radius);
    g.add(b);
  }
}

function soldier(g, x, z, rot = 0, kneel = false) {
  const s = new THREE.Group();
  const h = kneel ? 0.7 : 1;
  const legs = box(0.09, 0.2 * h, 0.12, M.uniform, 0, 0.1 * h, 0);
  const body = cyl(0.06, 0.075, 0.22, M.uniform, 8); body.position.y = 0.2 * h + 0.11;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), LM.skin); head.position.y = 0.2 * h + 0.27;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.helmet); helmet.position.y = 0.2 * h + 0.28;
  const rifle = box(0.32, 0.025, 0.025, LM.wood, 0.1, 0.2 * h + 0.16, 0.07); rifle.rotation.z = 0.5;
  s.add(legs, body, head, helmet, rifle);
  s.position.set(x, 0, z); s.rotation.y = rot;
  g.add(s);
}

export function createLandModel(key, navy) {
  M = mats(navy);
  const g = new THREE.Group();
  const flags = [];
  const addFlag = (x, y, z, h) => { const f = flagstaff(h); f.position.set(x, y, z); g.add(f); flags.push(f.userData.pivot); };
  if (key === 'bunker') {
    const body = box(1.4, 0.42, 1.4, LM.concrete, 0, 0.21, 0); g.add(body);
    g.add(box(1.62, 0.12, 1.62, LM.concreteDark, 0, 0.48, 0));
    g.add(box(0.04, 0.08, 1.0, shared.dark, 0.71, 0.32, 0));
    g.add(box(1.0, 0.08, 0.04, shared.dark, 0, 0.32, 0.71));
    for (const z of [-0.25, 0.25]) { const b = cyl(0.03, 0.035, 0.5, shared.dark, 8); b.rotation.z = Math.PI / 2; b.position.set(0.85, 0.32, z); g.add(b); }
    sandbags(g, 0, 0, 0.95, 26);
    addFlag(-0.4, 0.54, -0.4, 0.55);
  } else if (key === 'troops') {
    for (let i = 0; i < 7; i++) soldier(g, -1.15 + i * 0.38, (Math.random() - 0.5) * 0.45, Math.PI / 2 + (Math.random() - 0.5) * 0.6, i % 3 === 1);
    sandbags(g, 0, 0.38, 0, 0);
    for (let i = 0; i < 12; i++) { const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.14, 3, 6), LM.sandbag); b.rotation.z = Math.PI / 2; b.rotation.y = Math.PI / 2; b.position.set(-1.25 + i * 0.22, 0.06, 0.38); g.add(b); }
    addFlag(1.25, 0, -0.3, 0.75);
  } else if (key === 'artillery') {
    for (const z of [-0.26, 0.26]) { const w = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.04, 6, 16), LM.wood); w.position.set(0.05, 0.18, z); g.add(w); }
    g.add(box(0.12, 0.08, 0.5, M.helmet, 0.05, 0.18, 0));
    g.add(box(0.06, 0.3, 0.5, M.helmet, 0.15, 0.3, 0));
    const barrel = cyl(0.045, 0.06, 1.0, shared.dark, 10); barrel.rotation.z = -Math.PI / 2 + 0.45; barrel.position.set(0.45, 0.42, 0); g.add(barrel);
    const trail = box(0.8, 0.06, 0.08, M.helmet, -0.4, 0.1, 0); trail.rotation.z = 0.12; g.add(trail);
    g.add(box(0.2, 0.14, 0.14, LM.wood, -0.6, 0.07, 0.3));
    soldier(g, -0.3, 0.35, Math.PI / 2); soldier(g, -0.55, -0.3, Math.PI / 2, true);
    addFlag(-0.8, 0, -0.3, 0.6);
  } else {
    for (const x of [-0.45, 0.45]) {
      g.add(box(0.2, 0.03, 0.2, shared.dark, x, 0.02, 0));
      const tube = cyl(0.045, 0.05, 0.45, shared.dark, 10); tube.rotation.z = -0.55; tube.position.set(x + 0.08, 0.2, 0); g.add(tube);
      sandbags(g, x, 0, 0.34, 12);
      soldier(g, x - 0.18, 0.15, Math.PI / 2, true);
    }
    addFlag(0, 0, -0.4, 0.6);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.baseY = LAND_H;
  g.userData.land = true;
  g.userData.flags = flags;
  return g;
}

export function createPieceModel(key, len, navy) {
  return LAND_KEYS.has(key) ? createLandModel(key, navy) : createShipModel(key, len, navy);
}
