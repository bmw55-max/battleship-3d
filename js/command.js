// Fleet Command: one shared board, fog of war, ships that move and fire with their own abilities.
import * as THREE from 'three';
import { createPieceModel, charShip, damagePiece, FLEET } from './ships.js';
import { createMarker } from './world.js';
import { NAVIES } from './navies.js';

const ROWS = 16, COLS = 10, HALF = 8;
export const SPECS = {
  carrier: { move: 1, range: 0, vision: 2, planes: 5, ability: 'Air Raid', desc: 'Launches up to 3 planes at any squares. Loses a plane for every hit it takes.' },
  battleship: { move: 1, range: 5, vision: 2, ability: 'Main Guns', desc: 'Long-range big guns, but slow.' },
  cruiser: { move: 2, range: 4, vision: 2, ability: 'Guns', desc: 'Medium range and medium speed.' },
  submarine: { move: 2, range: 3, vision: 1, stealth: true, ability: 'Torpedo', desc: 'Planes cannot hit it. Only seen up close or by destroyers.' },
  destroyer: { move: 3, range: 3, vision: 3, evade: 0.4, aa: 2, ability: 'Guns', desc: 'Fast, hard to hit (40%), shoots down planes within 2 squares.' },
};
const ORDER = ['destroyer', 'submarine', 'cruiser', 'battleship', 'carrier'];
const key = (r, c) => r * COLS + c;
const homeOf = (side) => (side === 'me' ? [HALF, ROWS - 1] : [0, HALF - 1]);
const inHome = (side, r) => { const [a, b] = homeOf(side); return r >= a && r <= b; };
const other = (side) => (side === 'me' ? 'ai' : 'me');
const cheb = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function cellPos(r, c) { return new THREE.Vector3(-4.5 + c, 0, -7.5 + r); }

function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 9; i++) {
    const x = 30 + Math.random() * 68, y = 30 + Math.random() * 68, rad = 22 + Math.random() * 26;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class FleetCommand {
  constructor(ctx) {
    this.x = ctx; // { scene, fx, audio, ui, dropBomb, sleep, camera }
    this.group = new THREE.Group();
    this.group.visible = false;
    ctx.scene.add(this.group);
    this.active = false;
    this._buildBoard();
  }

  // ---------- Scene ----------
  _buildBoard() {
    const g = new THREE.Group();
    const pts = [];
    for (let i = 0; i <= COLS; i++) pts.push(-5 + i, 0, -8, -5 + i, 0, 8);
    for (let i = 0; i <= ROWS; i++) pts.push(-5, 0, -8 + i, 5, 0, -8 + i);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x9fc8e8, transparent: true, opacity: 0.35, depthWrite: false }));
    lines.position.y = 0.13; g.add(lines);
    for (const [side, z, col] of [['ai', -4, 0xff6a3a], ['me', 4, 0x3fb4ff]]) {
      const base = new THREE.Mesh(new THREE.PlaneGeometry(10, 8), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.07, depthWrite: false }));
      base.rotation.x = -Math.PI / 2; base.position.set(0, 0.1, z); g.add(base);
      const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b3640, metalness: 0.8, roughness: 0.35, emissive: col, emissiveIntensity: 0.35 });
      const zz = side === 'ai' ? -8.1 : 8.1;
      const f = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.12, 0.2), frameMat); f.position.set(0, 0.1, zz); g.add(f);
      for (const x of [-5.1, 5.1]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 8.1), frameMat); s.position.set(x, 0.1, z); g.add(s); }
    }
    const mid = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.05, 0.08), new THREE.MeshBasicMaterial({ color: 0xffd27a }));
    mid.position.set(0, 0.14, 0); g.add(mid);
    this.group.add(g);

    this.tileGeo = new THREE.PlaneGeometry(0.94, 0.94).rotateX(-Math.PI / 2);
    this.tiles = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const m = new THREE.Mesh(this.tileGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      const p = cellPos(r, c); m.position.set(p.x, 0.15, p.z); m.visible = false;
      this.group.add(m); this.tiles.push(m);
    }
    const tex = cloudTexture();
    this.clouds = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xc9d2dc, transparent: true, opacity: 0, depthWrite: false }));
      const p = cellPos(r, c);
      s.position.set(p.x + (Math.random() - 0.5) * 0.3, 0.9 + Math.random() * 0.5, p.z + (Math.random() - 0.5) * 0.3);
      s.scale.setScalar(1.6 + Math.random() * 0.4);
      s.material.rotation = Math.random() * Math.PI * 2;
      s.userData.phase = Math.random() * 10; s.userData.base = s.position.clone();
      s.renderOrder = 5;
      this.group.add(s); this.clouds.push(s);
    }
    this.layer = new THREE.Group(); this.group.add(this.layer);
  }

  // ---------- Game lifecycle ----------
  start(navy, enemyNavy) {
    this.navy = { me: navy, ai: enemyNavy };
    this.active = true; this.group.visible = true;
    while (this.layer.children.length) this.layer.remove(this.layer.children[0]);
    this.x.fx.clearFires();
    this.ships = []; this.markers = []; this.turn = null; this.busy = false; this.turnNo = 0;
    this.sel = null; this.mode = null; this.raid = []; this.hover = null; this.aiMemory = [];
    this.phase = 'deploy';
    this._deploy('me'); this._deploy('ai');
    this.x.ui.setStatus('DEPLOY', 'Your fleet is in the blue waters. Shuffle until you like it, then start.');
    this.x.ui.panel('deploy');
    this._refresh();
  }
  stop() {
    this.active = false; this.group.visible = false;
    while (this.layer.children.length) this.layer.remove(this.layer.children[0]);
    this.ships = [];
  }
  shuffle() { if (this.phase !== 'deploy') return; for (const s of this.ships.filter((s) => s.side === 'me')) this.layer.remove(s.model); this.ships = this.ships.filter((s) => s.side !== 'me'); this._deploy('me'); this._refresh(); }
  begin() { if (this.phase !== 'deploy') return; this.phase = 'battle'; this.x.audio.setIntensity(1); this.x.ui.toast('BATTLE STATIONS!', '#ffcf6b', 1600); this._startTurn('me'); }

  _deploy(side) {
    const [a] = homeOf(side);
    for (const f of FLEET) {
      for (let tries = 0; tries < 500; tries++) {
        const r = a + Math.floor(Math.random() * (HALF - f.len + 1)), c = Math.floor(Math.random() * COLS);
        if (this._fits(f.len, r, c, null)) {
          const s = { side, key: f.key, len: f.len, r, c, hits: new Set(), fires: [], sunk: false, acted: false, spec: SPECS[f.key],
            name: NAVIES[this.navy[side]].ships[f.key], planes: f.key === 'carrier' ? SPECS.carrier.planes : 0 };
          s.model = createPieceModel(f.key, f.len, this.navy[side]);
          s.model.rotation.order = 'YXZ';
          s.model.rotation.y = side === 'me' ? Math.PI / 2 : -Math.PI / 2;
          s.model.userData.phase = Math.random() * 10;
          this._place(s);
          this.layer.add(s.model);
          this.ships.push(s);
          break;
        }
      }
    }
  }
  _place(s) { const p = cellPos(s.r + (s.len - 1) / 2, s.c); s.model.position.set(p.x, s.model.userData.baseY ?? 0, p.z); this._syncFires(s); }
  _syncFires(s) {
    if (!s.fires?.length) return;
    for (const { emitter, idx } of s.fires) {
      emitter.pos.set(s.model.position.x, 0.3, s.model.position.z - (s.len - 1) / 2 + idx);
      emitter.alive = s.model.visible;
    }
  }
  cells(s, r = s.r, c = s.c) { const out = []; for (let i = 0; i < s.len; i++) out.push([r + i, c]); return out; }
  _fits(len, r, c, self, ignoreUnspottedFor = null) {
    if (r < 0 || c < 0 || c >= COLS || r + len - 1 >= ROWS) return false;
    for (const o of this.ships) {
      if (o === self || o.c !== c) continue;
      if (ignoreUnspottedFor && o.side !== ignoreUnspottedFor && !this.spotted(ignoreUnspottedFor, o)) continue;
      if (r <= o.r + o.len - 1 && o.r <= r + len - 1) return false;
    }
    return true;
  }
  shipAt(r, c, side = null, includeSunk = false) { return this.ships.find((s) => (includeSunk || !s.sunk) && (!side || s.side === side) && s.c === c && r >= s.r && r < s.r + s.len); }
  _isBlockedTarget(r, c) {
    if (this.shipAt(r, c, 'me')) return true;
    const sunkEnemy = this.shipAt(r, c, 'ai', true);
    if (sunkEnemy?.sunk) return true;
    const liveEnemy = this.shipAt(r, c, 'ai');
    if (liveEnemy && this.spotted('me', liveEnemy) && liveEnemy.hits.has(r - liveEnemy.r)) return true;
    return false;
  }
  alive(side) { return this.ships.filter((s) => s.side === side && !s.sunk); }

  // ---------- Fog of war ----------
  visibleCells(side) {
    const v = new Set();
    for (const s of this.alive(side)) for (const [r, c] of this.cells(s)) {
      const R = s.spec.vision;
      for (let dr = -R; dr <= R; dr++) for (let dc = -R; dc <= R; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) v.add(key(rr, cc));
      }
    }
    return v;
  }
  spotted(viewer, target) {
    if (target.side === viewer || target.sunk) return true;
    const vis = this.visibleCells(viewer);
    const cells = this.cells(target);
    if (!target.spec.stealth) return cells.some(([r, c]) => vis.has(key(r, c)));
    return this.alive(viewer).some((o) => this.cells(o).some((oc) => cells.some((tc) => cheb(oc, tc) <= (o.key === 'destroyer' ? 3 : 1))));
  }

  // ---------- Turns ----------
  _startTurn(side) {
    if (this.phase !== 'battle') return;
    this.turn = side; this.turnNo++;
    for (const s of this.ships) if (s.side === side) s.acted = false;
    for (const m of this.markers) m.ttl--;
    this.markers = this.markers.filter((m) => { if (m.ttl > 0) return true; this.layer.remove(m.obj); return false; });
    this.sel = null; this.mode = null; this.raid = [];
    if (side === 'me') {
      this.x.ui.setStatus('YOUR TURN', 'Click a ship, then Move or Fire. Each ship gets one order per turn.', 'mine');
      this.x.ui.panel('battle');
      const first = this.alive('me').sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key))[0];
      if (first) this.select(first);
    } else {
      this.x.ui.setStatus('ENEMY TURN', 'The enemy fleet is moving under the clouds...', 'theirs');
      this.x.ui.panel('wait');
      this._aiTurn();
    }
    this._refresh();
  }
  endTurn() { if (this.turn !== 'me' || this.busy || this.phase !== 'battle') return; this.x.audio.click(); this._startTurn('ai'); }

  select(s) {
    if (!s || s.side !== 'me' || s.sunk) return;
    this.sel = s; this.raid = [];
    this.mode = s.acted ? null : s.key === 'carrier' ? (s.planes > 0 ? 'raid' : 'move') : 'fire';
    this._refresh();
  }
  setMode(m) {
    if (!this.sel || this.sel.acted || this.busy) return;
    if (m === 'raid' && this.sel.planes <= 0) return;
    this.mode = m; this.raid = []; this.x.audio.click(); this._refresh();
  }

  moveTargets(s) {
    const out = new Map();
    const R = s.spec.move;
    const visited = new Set([key(s.r, s.c)]);
    const queue = [[s.r, s.c, 0]];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    while (queue.length) {
      const [cr, cc, d] = queue.shift();
      if (d > 0) {
        const bow = s.side === 'me' ? [cr, cc] : [cr + s.len - 1, cc];
        out.set(key(bow[0], bow[1]), [cr, cc]);
      }
      if (d >= R) continue;
      for (const [dr, dc] of dirs) {
        const nr = cr + dr, nc = cc + dc, nk = key(nr, nc);
        if (visited.has(nk) || !this._fits(s.len, nr, nc, s, s.side)) continue;
        visited.add(nk);
        queue.push([nr, nc, d + 1]);
      }
    }
    return out;
  }
  _resolveMoveDest(s, tr, tc) {
    if (this._fits(s.len, tr, tc, s)) return { r: tr, c: tc, contact: false };
    // Destination is blocked by an unspotted enemy ship; stop at the furthest clear step along the shortest path.
    const startK = key(s.r, s.c), targetK = key(tr, tc);
    const parent = new Map([[startK, null]]);
    const queue = [[s.r, s.c, 0]];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    while (queue.length) {
      const [cr, cc, d] = queue.shift();
      if (d >= s.spec.move) continue;
      for (const [dr, dc] of dirs) {
        const nr = cr + dr, nc = cc + dc, nk = key(nr, nc);
        if (parent.has(nk) || !this._fits(s.len, nr, nc, s, s.side)) continue;
        parent.set(nk, [cr, cc]);
        if (nk === targetK) break;
        queue.push([nr, nc, d + 1]);
      }
    }
    const path = [];
    let cur = [tr, tc];
    while (cur && key(cur[0], cur[1]) !== startK) { path.unshift(cur); cur = parent.get(key(cur[0], cur[1])); }
    let last = [s.r, s.c];
    for (const step of path) {
      if (!this._fits(s.len, step[0], step[1], s)) return { r: last[0], c: last[1], contact: true };
      last = step;
    }
    return { r: last[0], c: last[1], contact: true };
  }
  inRange(s, r, c) { return this.cells(s).some((sc) => cheb(sc, [r, c]) <= s.spec.range); }

  // ---------- Input ----------
  onHover(cell) { this.hover = cell; this._refreshTiles(); }
  onClick(cell) {
    if (!cell || this.phase !== 'battle' || this.turn !== 'me' || this.busy) return;
    const [r, c] = cell;
    const own = this.shipAt(r, c, 'me');
    if (this.mode === 'move' && this.sel) {
      const t = this.moveTargets(this.sel).get(key(r, c));
      if (t) return this._order(this.sel, () => this.move(this.sel, t[0], t[1]));
    }
    if (this.mode === 'fire' && this.sel && !own && this.inRange(this.sel, r, c)) {
      if (this._isBlockedTarget(r, c)) {
        const sunkEnemy = this.shipAt(r, c, 'ai', true);
        this.x.ui.toast(sunkEnemy?.sunk ? 'ALREADY SUNK' : 'SECTION ALREADY DAMAGED', '#9fd0ff', 1200);
        return;
      }
      return this._order(this.sel, () => this.gunFire(this.sel, r, c));
    }
    if (this.mode === 'raid' && this.sel && !own) {
      if (this._isBlockedTarget(r, c)) {
        const sunkEnemy = this.shipAt(r, c, 'ai', true);
        this.x.ui.toast(sunkEnemy?.sunk ? 'ALREADY SUNK' : 'SECTION ALREADY DAMAGED', '#9fd0ff', 1200);
        return;
      }
      const n = Math.min(3, this.sel.planes);
      const i = this.raid.findIndex(([a, b]) => a === r && b === c);
      if (i >= 0) this.raid.splice(i, 1); else this.raid.push([r, c]);
      this.x.audio.click();
      if (this.raid.length >= n) return this.launch();
      this._refresh();
      return;
    }
    if (own) { this.x.audio.click(); this.select(own); }
  }
  launch() {
    if (!this.sel || this.mode !== 'raid' || !this.raid.length || this.busy) return;
    const targets = this.raid.slice(); this.raid = [];
    this._order(this.sel, () => this.airRaid(this.sel, targets));
  }
  async _order(s, fn) {
    this.busy = true; s.acted = true; this.mode = null; this._refresh();
    await fn();
    this.busy = false;
    if (this.phase !== 'battle') return;
    const next = this.alive('me').filter((x) => !x.acted).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key))[0];
    if (next) this.select(next);
    else { const turnNo = this.turnNo; this.sel = null; this._refresh(); this.x.ui.setStatus('YOUR TURN', 'All ships have their orders. Ending turn...', 'mine'); await this.x.sleep(900); if (this.phase === 'battle' && this.turn === 'me' && this.turnNo === turnNo && !this.busy) this.endTurn(); }
  }

  // ---------- Actions ----------
  move(s, r, c) {
    const dest = this._resolveMoveDest(s, r, c);
    return new Promise((resolve) => {
      const wasSpotted = s.side === 'me' || this.spotted('me', s);
      const from = s.model.position.clone();
      s.r = dest.r; s.c = dest.c;
      const nowSpotted = s.side === 'me' || this.spotted('me', s);
      if (nowSpotted && !wasSpotted) { s.model.visible = true; this._syncFires(s); }
      const p = cellPos(dest.r + (s.len - 1) / 2, dest.c);
      const to = new THREE.Vector3(p.x, from.y, p.z);
      const dist = from.distanceTo(to);
      if (dist < 0.01) {
        if (dest.contact && s.side === 'me') this.x.ui.toast('CONTACT AHEAD!', '#ffcf6b', 1600);
        this._refresh();
        resolve();
        return;
      }
      const dur = 0.5 + dist * 0.25;
      let t = 0;
      if (wasSpotted || nowSpotted) this.x.fx.foam(from, 1.2, 2);
      this.x.animations.push((dt) => {
        t += dt / dur;
        const k = t >= 1 ? 1 : t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        s.model.position.x = from.x + (to.x - from.x) * k;
        s.model.position.z = from.z + (to.z - from.z) * k;
        this._syncFires(s);
        if (t >= 1) {
          if (dest.contact && s.side === 'me') this.x.ui.toast('CONTACT AHEAD!', '#ffcf6b', 1600);
          this._refresh();
          resolve();
          return true;
        }
        return false;
      });
    });
  }

  resolveShot(attacker, r, c, { plane = false } = {}) {
    const target = this.ships.find((s) => s.side !== attacker && !s.sunk && s.c === c && r >= s.r && r < s.r + s.len);
    const res = { r, c, hit: false, target };
    if (plane) {
      const guard = this.alive(other(attacker)).find((d) => d.spec.aa && this.cells(d).some((dc) => cheb(dc, [r, c]) <= d.spec.aa));
      if (guard && Math.random() < 0.5) { res.shotDown = guard; return res; }
    }
    if (!target) return res;
    if (plane && target.spec.stealth) { res.dived = true; return res; }
    if (plane && inHome(attacker, r) && Math.random() < 0.5) { res.evaded = true; return res; }
    if (target.spec.evade && Math.random() < target.spec.evade) { res.evaded = true; return res; }
    res.hit = true;
    const idx = r - target.r;
    res.fresh = !target.hits.has(idx);
    target.hits.add(idx);
    if (target.key === 'carrier') target.planes = Math.min(target.planes, SPECS.carrier.planes - target.hits.size);
    if (target.hits.size >= target.len) { target.sunk = true; res.sunk = true; }
    return res;
  }

  _impact(attacker, res, quiet = false) {
    const { fx, audio, ui } = this.x;
    const p = cellPos(res.r, res.c);
    const mine = attacker === 'me';
    if (res.hit) {
      fx.explosion(p, !!res.sunk); audio.explosion(!!res.sunk); ui.flash(res.sunk ? 0.5 : 0.25);
      const t = res.target;
      if (res.fresh) {
        const idx = res.r - t.r;
        damagePiece(t.model, t.side === 'me' ? t.len - 1 - idx : idx, t.len);
        const emitter = fx.addFire({ x: p.x, y: 0.3, z: p.z }, 0.8);
        emitter.alive = t.model.visible;
        t.fires.push({ emitter, idx });
      }
      if (res.sunk) {
        charShip(t.model); t.model.userData.sinking = 0.001;
        setTimeout(() => audio.stinger('sunk'), 300);
        ui.toast(mine ? `YOU SANK ${t.name.toUpperCase()}!` : `${t.name.toUpperCase()} IS SUNK!`, mine ? '#ffb36b' : '#ff5a3c', 2200);
      } else if (!quiet) {
        ui.toast(res.fresh ? (mine ? 'HIT!' : `${t.name.toUpperCase()} HIT!`) : (mine ? 'ALREADY DAMAGED' : `${t.name.toUpperCase()} HIT!`), '#ff6a3a');
      }
      if (!this.spotted('me', t)) this._marker(res.r, res.c, true);
      if (!mine) {
        this.aiMemory = this.aiMemory.filter(([a, b]) => a !== res.r || b !== res.c);
        if (res.sunk) {
          const drop = new Set(this.cells(t).flatMap(([rr, cc]) => [key(rr, cc), key(rr - 1, cc), key(rr + 1, cc)]));
          this.aiMemory = this.aiMemory.filter(([a, b]) => !drop.has(key(a, b)));
        } else {
          for (const nr of [res.r - 1, res.r + 1]) {
            if (nr < 0 || nr >= ROWS || this.shipAt(nr, res.c, 'ai')) continue;
            if (!this.aiMemory.some(([a, b]) => a === nr && b === res.c)) this.aiMemory.push([nr, res.c]);
          }
        }
      }
    } else {
      fx.splash(p, 0.8); audio.splash();
      this._marker(res.r, res.c, false);
      if (!mine) this.aiMemory = this.aiMemory.filter(([a, b]) => a !== res.r || b !== res.c);
      if (!quiet) ui.toast(res.evaded ? 'EVADED!' : res.dived ? 'SUB DIVED!' : mine ? 'MISS' : 'THEY MISSED', '#9fd0ff');
    }
  }
  _marker(r, c, hit) {
    const m = createMarker(hit); const p = cellPos(r, c);
    m.position.set(p.x, 0, p.z); m.userData.marker = true;
    this.layer.add(m); this.markers.push({ obj: m, ttl: hit ? 2 : 2 });
  }

  async gunFire(s, r, c) {
    const { fx, audio } = this.x;
    const from = s.model.position.clone().setY(0.5);
    const to = cellPos(r, c);
    fx.ring(from, { color: 0xffc070, size1: 1.4, life: 0.4, opacity: 0.8 });
    fx.flashLight.position.set(from.x, 1.2, from.z); fx.flashLight.intensity = 30;
    audio.explosion(false);
    const torpedo = s.key === 'submarine';
    const shell = new THREE.Mesh(new THREE.SphereGeometry(torpedo ? 0.08 : 0.1, 8, 6), new THREE.MeshBasicMaterial({ color: torpedo ? 0xbfe8ff : 0xffd080 }));
    this.layer.add(shell);
    const dist = from.distanceTo(to), dur = 0.5 + dist * 0.08;
    await new Promise((resolve) => {
      let t = 0, trail = 0;
      this.x.animations.push((dt) => {
        t += dt / dur; trail -= dt;
        const k = Math.min(1, t);
        shell.position.lerpVectors(from, to, k);
        shell.position.y = torpedo ? 0.05 : 0.5 + Math.sin(k * Math.PI) * dist * 0.35;
        if (trail <= 0) { trail = 0.03; torpedo ? fx.foam(shell.position.clone().setY(0), 0.4, 1) : fx.trail(shell.position.clone()); }
        if (t >= 1) { this.layer.remove(shell); resolve(); return true; }
        return false;
      });
    });
    const res = this.resolveShot(s.side, r, c);
    this._impact(s.side, res);
    this._refresh();
    await this.x.sleep(res.sunk ? 1600 : 900);
    this._checkEnd();
  }

  async airRaid(carrier, targets) {
    const n = Math.min(targets.length, 3, carrier.planes);
    this.x.ui.toast(`${n} PLANE${n > 1 ? 'S' : ''} LAUNCHED`, '#7fe0ff');
    const results = [];
    await Promise.all(targets.slice(0, n).map(async ([r, c], i) => {
      await this.x.sleep(i * 350);
      const res = this.resolveShot(carrier.side, r, c, { plane: true });
      results.push(res);
      if (res.shotDown) {
        const p = cellPos(r, c);
        await this.x.sleep(900);
        this.x.fx.explosion({ x: p.x, y: 4, z: p.z }); this.x.audio.explosion(false);
        carrier.planes = Math.max(0, carrier.planes - 1);
        this.x.ui.toast(carrier.side === 'me' ? 'PLANE SHOT DOWN!' : 'ENEMY PLANE SHOT DOWN!', '#ffcf6b');
        return;
      }
      await this.x.dropBomb(cellPos(r, c), this.navy[carrier.side]);
      if (this.phase === 'battle') this._impact(carrier.side, res, true);
    }));
    const hits = results.filter((x) => x.hit).length;
    const sunkCount = results.filter((x) => x.sunk).length;
    const shotDown = results.filter((x) => x.shotDown).length;
    const parts = [`${hits} HIT${hits === 1 ? '' : 'S'}`];
    if (sunkCount) parts.push(`${sunkCount} SUNK`);
    if (shotDown) parts.push(`${shotDown} SHOT DOWN`);
    this.x.ui.toast(`AIR RAID: ${parts.join(', ')}`, carrier.side === 'me' ? '#ffb36b' : '#ff5a3c', 1800);
    this._refresh();
    await this.x.sleep(1200);
    this._checkEnd();
  }

  _checkEnd() {
    if (this.phase !== 'battle') return;
    const meDead = !this.alive('me').length, aiDead = !this.alive('ai').length;
    if (!meDead && !aiDead) return;
    this.phase = 'over';
    for (const s of this.ships) s.model.visible = true;
    for (let i = 0; i < this.clouds.length; i++) this.clouds[i].userData.target = 0;
    this.x.ui.panel('none');
    this.x.ui.gameOver(aiDead, aiDead ? `You destroyed the entire ${NAVIES[this.navy.ai].fleet}. The Pacific is yours!`
      : `The ${NAVIES[this.navy.me].fleet} has been wiped out. Regroup and strike back.`);
  }

  // ---------- Computer opponent ----------
  async _aiTurn() {
    const { sleep } = this.x;
    await sleep(900);
    const order = this.alive('ai').sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
    for (const s of order) {
      if (this.phase !== 'battle') return;
      if (s.sunk) continue;
      const enemies = this.alive('me').filter((t) => this.spotted('ai', t));
      const targets = [];
      for (const t of enemies) this.cells(t).forEach(([r, c], i) => { if (!t.hits.has(i)) targets.push([r, c]); });
      const memory = this.aiMemory.slice();
      if (s.key === 'carrier') {
        if (s.planes > 0) {
          const n = Math.min(3, s.planes), picks = [];
          const seen = new Set();
          const pool = [...targets.filter(([r, c]) => !this.shipAt(r, c, 'me')?.spec.stealth), ...memory]
            .filter(([r, c]) => { const k = key(r, c); if (seen.has(k)) return false; seen.add(k); return true; });
          while (picks.length < n && pool.length) picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
          while (picks.length < n) {
            const r = HALF + Math.floor(Math.random() * HALF), c = Math.floor(Math.random() * COLS);
            if ((r + c) % 2 === 0 && !picks.some(([a, b]) => a === r && b === c)) picks.push([r, c]);
          }
          s.acted = true;
          await this.airRaid(s, picks);
          continue;
        }
        await this._aiMoveToward(s, [2, s.c]);
        continue;
      }
      const shot = targets.filter(([r, c]) => this.inRange(s, r, c));
      const remembered = memory.filter(([r, c]) => this.inRange(s, r, c));
      if (shot.length || remembered.length) {
        const [r, c] = shot.length ? pick(shot) : pick(remembered);
        s.acted = true;
        await this.gunFire(s, r, c);
        continue;
      }
      // Nothing to shoot at: manoeuvre.
      let goal;
      const near = enemies.concat().sort((a, b) => cheb([a.r, a.c], [s.r, s.c]) - cheb([b.r, b.c], [s.r, s.c]))[0];
      if (s.key === 'destroyer') goal = near && near.r < HALF + 2 ? [near.r, near.c] : [HALF - 2, s.c + (Math.random() < 0.5 ? -1 : 1)];
      else if (s.key === 'submarine') goal = near ? [near.r, near.c] : [HALF + 3, s.c];
      else goal = near ? [near.r, near.c] : memory.length ? memory[0] : [HALF - 1, s.c];
      const moved = await this._aiMoveToward(s, goal);
      if (!moved && Math.random() < 0.6) {
        const opts = [];
        for (let r = HALF; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (this.inRange(s, r, c)) opts.push([r, c]);
        if (opts.length) { s.acted = true; await this.gunFire(s, ...pick(opts)); }
      }
    }
    if (this.phase !== 'battle') return;
    await sleep(600);
    this._startTurn('me');
  }
  async _aiMoveToward(s, goal) {
    const bow = [s.r + s.len - 1, s.c];
    let best = null, bestD = cheb(bow, goal) + Math.abs(bow[1] - goal[1]) * 0.1;
    for (const [k, [r, c]] of this.moveTargets(s)) {
      const b = [Math.floor(k / COLS), k % COLS];
      const d = cheb(b, goal) + Math.abs(b[1] - goal[1]) * 0.1 + Math.random() * 0.3;
      if (d < bestD) { bestD = d; best = [r, c]; }
    }
    if (!best) return false;
    s.acted = true;
    this._refresh();
    const seen = this.spotted('me', s);
    await this.move(s, best[0], best[1]);
    if (seen || this.spotted('me', s)) await this.x.sleep(300);
    return true;
  }

  // ---------- Rendering ----------
  _refresh() {
    if (!this.active) return;
    const vis = this.visibleCells('me');
    for (const s of this.ships) { s.model.visible = this.phase === 'over' || this.spotted('me', s); this._syncFires(s); }
    for (let i = 0; i < this.clouds.length; i++) this.clouds[i].userData.target = this.phase === 'over' || vis.has(i) ? 0 : i >= HALF * COLS ? 0.45 : 0.7;
    this._refreshTiles();
    this.x.ui.fleet(this);
  }
  _refreshTiles() {
    for (const t of this.tiles) t.visible = false;
    const tint = (r, c, color, op) => { const t = this.tiles[key(r, c)]; t.visible = true; t.material.color.set(color); t.material.opacity = op; };
    const s = this.sel;
    if (this.phase === 'battle' && this.turn === 'me' && s && !this.busy) {
      for (const [r, c] of this.cells(s)) tint(r, c, 0xffd27a, 0.35);
      if (this.mode === 'move') {
        const mv = this.moveTargets(s);
        for (const k of mv.keys()) tint(Math.floor(k / COLS), k % COLS, 0x3fb4ff, 0.35);
        const h = this.hover && mv.get(key(this.hover[0], this.hover[1]));
        if (h) for (const [r, c] of this.cells(s, h[0], h[1])) tint(r, c, 0x8fe0ff, 0.55);
      } else if (this.mode === 'fire') {
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (this.inRange(s, r, c) && !this._isBlockedTarget(r, c)) tint(r, c, 0xff7a30, 0.16);
        if (this.hover && this.inRange(s, ...this.hover) && !this._isBlockedTarget(...this.hover)) tint(...this.hover, 0xff5a20, 0.6);
      } else if (this.mode === 'raid') {
        for (const [r, c] of this.raid) tint(r, c, 0x55c8ff, 0.65);
        if (this.hover && !this._isBlockedTarget(...this.hover)) tint(...this.hover, 0x55c8ff, 0.4);
      }
    }
  }
  update(dt, t) {
    if (!this.active) return;
    for (const c of this.clouds) {
      const target = c.userData.target ?? 0;
      c.material.opacity += (target - c.material.opacity) * Math.min(1, dt * 3);
      c.position.x = c.userData.base.x + Math.sin(t * 0.3 + c.userData.phase) * 0.15;
      c.material.rotation += dt * 0.03;
    }
    for (const s of this.ships) {
      const m = s.model, ph = m.userData.phase;
      if (m.userData.land) continue;
      let sink = m.userData.sinking || 0;
      if (sink) { sink = Math.min(1, sink + dt / 4); m.userData.sinking = sink; }
      const e = 1 - Math.pow(1 - sink, 2);
      m.position.y = (m.userData.baseY ?? 0) + Math.sin(t * 1.3 + ph) * 0.025 - e * 0.17;
      m.rotation.x = Math.sin(t * 1.1 + ph) * 0.025 + e * 0.26;
      m.rotation.z = Math.sin(t * 0.9 + ph * 2) * 0.012 + e * 0.07;
      for (const f of m.userData.flags || []) f.rotation.y = Math.sin(t * 3 + ph) * 0.35;
    }
    for (const { obj } of this.markers) {
      if (obj.userData.ripple) for (const ring of obj.children) {
        const k = (t * 0.45 + ring.userData.ripple) % 1;
        ring.scale.setScalar(0.6 + k * 1.3); ring.material.opacity = 0.55 * (1 - k);
      }
    }
  }
  pickCell(point) {
    const c = Math.floor(point.x + 5), r = Math.floor(point.z + 8);
    return r >= 0 && r < ROWS && c >= 0 && c < COLS ? [r, c] : null;
  }
}
