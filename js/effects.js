import * as THREE from 'three';

function radialTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const TEX = {
  soft: radialTexture([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]),
  drop: radialTexture([[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(230,245,255,0.9)'], [1, 'rgba(255,255,255,0)']]),
  smoke: radialTexture([[0, 'rgba(255,255,255,0.8)'], [0.5, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]),
};

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.meshes = []; // rings, debris, etc. {mesh, life, maxLife, update}
    this.emitters = [];
    this.shake = 0;
    this.flashLight = new THREE.PointLight(0xffa040, 0, 18, 2);
    scene.add(this.flashLight);
    this.pool = [];
    this.ringGeo = new THREE.RingGeometry(0.85, 1, 48);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.discGeo = new THREE.CircleGeometry(1, 32);
    this.discGeo.rotateX(-Math.PI / 2);
    this.debrisGeo = new THREE.BoxGeometry(0.08, 0.04, 0.12);
    this.debrisMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.5, roughness: 0.6 });
  }

  spawn(o) {
    let s = this.pool.pop();
    if (!s) s = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false }));
    const m = s.material;
    m.map = o.tex || TEX.soft;
    m.blending = o.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.color.set(o.color ?? 0xffffff);
    m.opacity = o.opacity ?? 1;
    m.rotation = Math.random() * Math.PI * 2;
    m.needsUpdate = true;
    s.position.copy(o.pos);
    s.scale.setScalar(o.size0);
    this.scene.add(s);
    this.particles.push({
      s, vel: o.vel.clone(), life: 0, maxLife: o.life, size0: o.size0, size1: o.size1 ?? o.size0,
      opacity: o.opacity ?? 1, gravity: o.gravity ?? 0, drag: o.drag ?? 0, color1: o.color1 ? new THREE.Color(o.color1) : null,
      color0: new THREE.Color(o.color ?? 0xffffff), killBelowWater: o.killBelowWater ?? false, fadeIn: o.fadeIn ?? 0, spin: (Math.random() - 0.5) * (o.spin ?? 0),
    });
  }

  ring(pos, { color = 0xe8f6ff, size0 = 0.2, size1 = 3, life = 1.6, opacity = 0.8, delay = 0 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(pos.x, 0.09, pos.z);
    mesh.scale.setScalar(size0);
    this.scene.add(mesh);
    this.meshes.push({
      mesh, life: -delay, maxLife: life,
      update: (k) => { if (k < 0) return; const e = 1 - Math.pow(1 - k, 2); mesh.scale.setScalar(size0 + (size1 - size0) * e); mat.opacity = opacity * (1 - k); },
    });
  }

  foam(pos, size = 1.4, life = 3) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xdff2ff, transparent: true, opacity: 0.6, depthWrite: false, map: TEX.smoke });
    const mesh = new THREE.Mesh(this.discGeo, mat);
    mesh.position.set(pos.x, 0.08, pos.z);
    this.scene.add(mesh);
    this.meshes.push({ mesh, life: 0, maxLife: life, update: (k) => { mesh.scale.setScalar(size * (0.5 + k)); mat.opacity = 0.6 * (1 - k); } });
  }

  splash(pos, scale = 1) {
    const p = new THREE.Vector3(pos.x, 0.05, pos.z);
    // central water column
    for (let i = 0; i < 34 * scale; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.6;
      this.spawn({ pos: p.clone().add(new THREE.Vector3(Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1)), vel: new THREE.Vector3(Math.cos(a) * r, 5 + Math.random() * 6 * scale, Math.sin(a) * r),
        life: 1.3 + Math.random() * 0.5, size0: 0.35, size1: 0.9 + Math.random() * 0.5, color: 0xf2faff, color1: 0xa8cde0, opacity: 0.9, gravity: -11, drag: 0.4, tex: TEX.drop, killBelowWater: true });
    }
    // crown of droplets
    for (let i = 0; i < 70 * scale; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 3;
      this.spawn({ pos: p.clone(), vel: new THREE.Vector3(Math.cos(a) * sp, 2.5 + Math.random() * 5, Math.sin(a) * sp),
        life: 1.4, size0: 0.08 + Math.random() * 0.12, size1: 0.06, color: 0xffffff, opacity: 1, gravity: -12, tex: TEX.drop, killBelowWater: true });
    }
    // mist
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 0.8;
      this.spawn({ pos: p.clone().add(new THREE.Vector3(0, 0.3 + Math.random() * 1.5, 0)), vel: new THREE.Vector3(Math.cos(a) * sp, 0.6 + Math.random() * 0.6, Math.sin(a) * sp),
        life: 2.2, size0: 0.6, size1: 2.6, color: 0xd8ecff, opacity: 0.35, drag: 0.8, tex: TEX.smoke, fadeIn: 0.15 });
    }
    this.ring(p, { size1: 2.6 * scale, life: 1.6 });
    this.ring(p, { size1: 1.8 * scale, life: 1.8, delay: 0.25, opacity: 0.6 });
    this.ring(p, { size1: 3.4 * scale, life: 2.4, delay: 0.5, opacity: 0.35 });
    this.foam(p, 1.2 * scale);
    this.shake = Math.max(this.shake, 0.18 * scale);
  }

  explosion(pos, big = false) {
    const p = new THREE.Vector3(pos.x, 0.35, pos.z);
    const k = big ? 1.6 : 1;
    this.flashLight.position.set(p.x, 1.5, p.z);
    this.flashLight.intensity = big ? 90 : 55;
    for (let i = 0; i < 26 * k; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).normalize();
      const sp = 1 + Math.random() * 3 * k;
      this.spawn({ pos: p.clone(), vel: dir.multiplyScalar(sp), life: 0.5 + Math.random() * 0.6, size0: 0.35 * k, size1: (0.9 + Math.random() * 0.7) * k,
        color: 0xffb040, color1: 0xb01800, opacity: 0.75, additive: true, drag: 2.2, spin: 3 });
    }
    for (let i = 0; i < 30 * k; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6 + 0.4, Math.random() - 0.5).normalize();
      this.spawn({ pos: p.clone().add(new THREE.Vector3(0, 0.3, 0)), vel: dir.multiplyScalar(0.5 + Math.random() * 1.5), life: 2 + Math.random() * 1.5,
        size0: 0.5 * k, size1: (2.2 + Math.random() * 1.2) * k, color: 0x3a3330, color1: 0x15120f, opacity: 0.75, drag: 1.2, gravity: 0.5, tex: TEX.smoke, fadeIn: 0.1, spin: 1 });
    }
    // sparks
    for (let i = 0; i < 25 * k; i++) {
      const a = Math.random() * Math.PI * 2, sp = 3 + Math.random() * 5;
      this.spawn({ pos: p.clone(), vel: new THREE.Vector3(Math.cos(a) * sp * 0.6, 3 + Math.random() * 5, Math.sin(a) * sp * 0.6), life: 0.9 + Math.random() * 0.5,
        size0: 0.1, size1: 0.04, color: 0xffd080, color1: 0xff5500, additive: true, gravity: -9.8, killBelowWater: true });
    }
    // debris
    for (let i = 0; i < 12 * k; i++) {
      const mesh = new THREE.Mesh(this.debrisGeo, this.debrisMat);
      mesh.position.copy(p);
      const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 3;
      const vel = new THREE.Vector3(Math.cos(a) * sp, 4 + Math.random() * 4, Math.sin(a) * sp);
      const spin = new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10);
      this.scene.add(mesh);
      this.meshes.push({ mesh, life: 0, maxLife: 2.5, update: (_k, dt) => {
        vel.y -= 9.8 * dt; mesh.position.addScaledVector(vel, dt);
        mesh.rotation.x += spin.x * dt; mesh.rotation.y += spin.y * dt; mesh.rotation.z += spin.z * dt;
        if (mesh.position.y < -0.3) mesh.visible = false;
      } });
    }
    this.splash(pos, 0.55);
    this.ring(p, { color: 0xffaa55, size1: 3.5 * k, life: 0.6, opacity: 0.7 });
    this.shake = Math.max(this.shake, big ? 0.7 : 0.45);
  }

  // Persistent fire + smoke on a hit cell. Returns emitter.
  addFire(pos, intensity = 1) {
    const e = { pos: new THREE.Vector3(pos.x, pos.y ?? 0.3, pos.z), t: 0, smokeT: 0, intensity, alive: true };
    this.emitters.push(e);
    return e;
  }
  clearFires() { this.emitters.length = 0; }

  trail(pos) {
    this.spawn({ pos: pos.clone(), vel: new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.2, (Math.random() - 0.5) * 0.2), life: 0.8,
      size0: 0.15, size1: 0.6, color: 0xbbbbbb, opacity: 0.35, tex: TEX.smoke, drag: 1 });
  }

  update(dt) {
    for (const e of this.emitters) {
      if (!e.alive) continue;
      e.t -= dt; e.smokeT -= dt;
      if (e.t <= 0) {
        e.t = 0.09 / e.intensity;
        this.spawn({ pos: e.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.25, 0, (Math.random() - 0.5) * 0.25)),
          vel: new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.9 + Math.random() * 0.6, (Math.random() - 0.5) * 0.2), life: 0.55 + Math.random() * 0.3,
          size0: 0.35, size1: 0.08, color: 0xffcc55, color1: 0xff2200, opacity: 0.95, additive: true, spin: 2 });
      }
      if (e.smokeT <= 0) {
        e.smokeT = 0.35;
        this.spawn({ pos: e.pos.clone().add(new THREE.Vector3(0, 0.35, 0)), vel: new THREE.Vector3(0.15 + Math.random() * 0.1, 0.7 + Math.random() * 0.3, -0.05),
          life: 2.6, size0: 0.25, size1: 1.4, color: 0x2e2a28, color1: 0x55504c, opacity: 0.5, tex: TEX.smoke, fadeIn: 0.15, spin: 0.8 });
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      const k = p.life / p.maxLife;
      if (k >= 1 || (p.killBelowWater && p.s.position.y < 0 && p.vel.y < 0)) {
        this.scene.remove(p.s); this.pool.push(p.s); this.particles.splice(i, 1); continue;
      }
      p.vel.y += p.gravity * dt;
      if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.s.position.addScaledVector(p.vel, dt);
      p.s.scale.setScalar(p.size0 + (p.size1 - p.size0) * k);
      const fade = p.fadeIn && k < p.fadeIn ? k / p.fadeIn : 1 - Math.pow(k, 2);
      p.s.material.opacity = p.opacity * fade;
      if (p.color1) p.s.material.color.copy(p.color0).lerp(p.color1, k);
      if (p.spin) p.s.material.rotation += p.spin * dt;
    }

    for (let i = this.meshes.length - 1; i >= 0; i--) {
      const m = this.meshes[i];
      m.life += dt;
      const k = m.life / m.maxLife;
      if (k >= 1) {
        this.scene.remove(m.mesh);
        if (m.mesh.material !== this.debrisMat) m.mesh.material.dispose();
        this.meshes.splice(i, 1); continue;
      }
      m.update(k, dt);
    }

    if (this.flashLight.intensity > 0) this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 160);
    this.shake = Math.max(0, this.shake - dt * 1.2);
  }
}
