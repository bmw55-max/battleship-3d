import * as THREE from 'three';

export const BOARD_X = { mine: -7, enemy: 7 };
export const SUN_DIR = new THREE.Vector3(0.35, 0.13, -1).normalize();

export function cellToWorld(board, r, c) {
  return new THREE.Vector3(BOARD_X[board] - 4.5 + c, 0, -4.5 + r);
}
export function worldToCell(p) {
  for (const board of ['mine', 'enemy']) {
    const c = Math.floor(p.x - (BOARD_X[board] - 5));
    const r = Math.floor(p.z + 5);
    if (c >= 0 && c < 10 && r >= 0 && r < 10) return { board, r, c };
  }
  return null;
}

function createOcean() {
  const geo = new THREE.PlaneGeometry(400, 400, 260, 260);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR },
      uDeep: { value: new THREE.Color(0x0a3448) },
      uShallow: { value: new THREE.Color(0x1f7286) },
      uSky: { value: new THREE.Color(0xb88a8c) },
      uSun: { value: new THREE.Color(0xffa25c) },
      uFog: { value: new THREE.Color(0x3d2f45) },
      uFlash: { value: 0 },
    },
    vertexShader: /* glsl */`
      uniform float uTime;
      varying vec3 vWorld; varying vec3 vN; varying float vH;
      float wave(vec2 p, vec2 d, float f, float s, float a, inout vec2 g) {
        float ph = dot(d, p) * f + uTime * s;
        g += d * f * a * cos(ph);
        return a * sin(ph);
      }
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec2 p = wp.xz;
        float calm = smoothstep(0.85, 1.6, max(abs(p.x) / 13.0, abs(p.y) / 6.5));
        float a = mix(0.045, 0.42, calm);
        vec2 g = vec2(0.0); float h = 0.0;
        h += wave(p, normalize(vec2(1.0, 0.3)), 0.32, 1.0, a, g);
        h += wave(p, normalize(vec2(-0.4, 1.0)), 0.55, 1.5, a * 0.55, g);
        h += wave(p, normalize(vec2(0.7, -0.8)), 1.2, 2.2, a * 0.25, g);
        h += wave(p, normalize(vec2(-1.0, -0.25)), 2.3, 3.2, a * 0.12, g);
        wp.y += h;
        vH = h / max(a, 0.001);
        vN = normalize(vec3(-g.x, 1.0, -g.y));
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec3 uSunDir, uDeep, uShallow, uSky, uSun, uFog; uniform float uFlash;
      varying vec3 vWorld; varying vec3 vN; varying float vH;
      void main() {
        vec2 q = vWorld.xz;
        vec3 n = normalize(vN + vec3(
          sin(q.x * 3.1 + uTime * 2.0) * 0.05 + sin(q.y * 5.7 - uTime * 1.7 + q.x) * 0.04,
          0.0,
          cos(q.y * 3.3 + uTime * 1.9) * 0.05 + cos(q.x * 6.3 + uTime * 2.3 - q.y) * 0.04));
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        vec3 base = mix(uDeep, uShallow, clamp(vH * 0.5 + 0.5, 0.0, 1.0) * 0.7);
        vec3 col = mix(base, uSky, clamp(fres * 0.9, 0.0, 1.0));
        float spec = pow(max(dot(reflect(-uSunDir, n), V), 0.0), 90.0);
        col += uSun * spec * 1.6;
        col += uSun * pow(max(dot(reflect(-uSunDir, n), V), 0.0), 8.0) * 0.12;
        col += vec3(0.6, 0.7, 1.0) * uFlash * (0.25 + fres);
        float d = length(cameraPosition - vWorld);
        col = mix(col, uFog, smoothstep(40.0, 190.0, d));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return mesh;
}

function createSky() {
  const geo = new THREE.SphereGeometry(300, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uSunDir: { value: SUN_DIR }, uFlash: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir; uniform float uFlash; varying vec3 vDir;
      float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
      void main(){
        float y = vDir.y;
        vec3 horizon = vec3(0.95, 0.42, 0.2);
        vec3 mid = vec3(0.32, 0.18, 0.32);
        vec3 top = vec3(0.03, 0.05, 0.13);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, y));
        col = mix(col, top, smoothstep(0.15, 0.6, y));
        col = mix(col, vec3(0.24, 0.18, 0.27), smoothstep(0.0, -0.1, y));
        float s = max(dot(vDir, uSunDir), 0.0);
        col += vec3(1.0, 0.55, 0.25) * pow(s, 12.0) * 0.7 + vec3(1.0, 0.85, 0.6) * pow(s, 400.0) * 2.0;
        // cheap streaky clouds
        float band = sin(vDir.x * 9.0 + sin(vDir.z * 7.0) * 1.5) * sin(vDir.z * 5.0 + vDir.x * 3.0);
        col = mix(col, col * 0.55, smoothstep(0.3, 0.9, band) * smoothstep(0.02, 0.12, y) * (1.0 - smoothstep(0.35, 0.6, y)));
        // stars
        float st = step(0.9985, hash(floor(vDir * 300.0))) * smoothstep(0.35, 0.7, y);
        col += vec3(st);
        col += vec3(0.55, 0.6, 0.9) * uFlash * (0.4 + 0.6 * smoothstep(0.0, 0.5, y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

function textSprite(text, { size = 64, color = '#bfe3ff', font = 'bold', scale = 0.55, glow = 'rgba(80,180,255,0.9)' } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `${font} ${size}px Segoe UI, Arial, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + size;
  c.width = w; c.height = size * 1.5;
  ctx.font = `${font} ${size}px Segoe UI, Arial, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = glow; ctx.shadowBlur = size * 0.3;
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set((w / c.height) * scale, scale, 1);
  return s;
}

function createBoard(board, title, accent) {
  const g = new THREE.Group();
  const cx = BOARD_X[board];
  // translucent tinted base
  const base = new THREE.Mesh(new THREE.PlaneGeometry(10, 10),
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.08, depthWrite: false }));
  base.rotation.x = -Math.PI / 2; base.position.set(cx, 0.1, 0);
  g.add(base);
  // grid lines
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    pts.push(cx - 5 + i, 0, -5, cx - 5 + i, 0, 5);
    pts.push(cx - 5, 0, -5 + i, cx + 5, 0, -5 + i);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55, depthWrite: false }));
  lines.position.y = 0.13;
  g.add(lines);
  // frame
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b3640, metalness: 0.8, roughness: 0.35, emissive: accent, emissiveIntensity: 0.25 });
  for (const [w, d, x, z] of [[10.4, 0.2, cx, -5.1], [10.4, 0.2, cx, 5.1], [0.2, 10.4, cx - 5.1, 0], [0.2, 10.4, cx + 5.1, 0]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), frameMat);
    m.position.set(x, 0.1, z);
    g.add(m);
  }
  // corner buoys with lights
  const lightMat = new THREE.MeshBasicMaterial({ color: accent });
  for (const [x, z] of [[-5.1, -5.1], [5.1, -5.1], [-5.1, 5.1], [5.1, 5.1]]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.5, 10), frameMat);
    post.position.set(cx + x, 0.25, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), lightMat);
    bulb.position.set(cx + x, 0.55, z);
    g.add(post, bulb);
  }
  // labels
  const letters = 'ABCDEFGHIJ';
  for (let i = 0; i < 10; i++) {
    const l = textSprite(letters[i]); l.position.set(cx - 5.7, 0.3, -4.5 + i); g.add(l);
    const n = textSprite(String(i + 1)); n.position.set(cx - 4.5 + i, 0.3, -5.7); g.add(n);
  }
  const t = textSprite(title, { size: 80, scale: 0.9, color: board === 'mine' ? '#9fd8ff' : '#ffb38a', glow: board === 'mine' ? 'rgba(60,160,255,0.9)' : 'rgba(255,90,40,0.9)' });
  t.name = 'board-title';
  t.position.set(cx, 0.9, -6.8);
  g.add(t);
  return g;
}

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x3d2f45, 60, 220);
  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);

  const sky = createSky();
  scene.add(sky);
  const ocean = createOcean();
  scene.add(ocean);

  const hemi = new THREE.HemisphereLight(0x9fb0e0, 0x2a3440, 1.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb27a, 2.4);
  sun.position.copy(SUN_DIR).multiplyScalar(50);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x6f8fd0, 0.9);
  fill.position.set(-10, 15, 20);
  scene.add(fill);

  const boards = { mine: createBoard('mine', 'YOUR FLEET', 0x3fb4ff), enemy: createBoard('enemy', 'ENEMY WATERS', 0xff6a3a) };
  scene.add(boards.mine, boards.enemy);

  // Tropical Pacific islands on the horizon
  const islandMat = new THREE.MeshStandardMaterial({ color: 0x1f3a28, roughness: 1, flatShading: true });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0x8a7a5c, roughness: 1 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x1d4a26, roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
  const palm = (h) => {
    const g = new THREE.Group();
    const lean = (Math.random() - 0.5) * 0.5;
    let y = 0, x = 0;
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * h * (1 - i * 0.15), 0.14 * h * (1 - i * 0.15), h / 4, 6), trunkMat);
      x += lean * (h / 4) * (i + 1) * 0.3;
      seg.position.set(x, y + h / 8, 0); seg.rotation.z = -lean * (i + 1) * 0.3;
      g.add(seg); y += h / 4;
    }
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.22 * h, 1.1 * h, 4, 1, true), leafMat);
      leaf.scale.z = 0.15;
      const piv = new THREE.Group(); piv.position.set(x, y, 0); piv.rotation.y = (i / 7) * Math.PI * 2;
      leaf.position.x = 0.45 * h; leaf.rotation.z = -Math.PI / 2 - 0.5;
      piv.add(leaf); g.add(piv);
    }
    return g;
  };
  const island = (a, d, size, palms) => {
    const g = new THREE.Group();
    const hill = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), islandMat);
    hill.scale.set(size, size * (0.35 + Math.random() * 0.35), size * (0.6 + Math.random() * 0.5));
    g.add(hill);
    const beach = new THREE.Mesh(new THREE.CylinderGeometry(size * 1.15, size * 1.3, 0.6, 20), sandMat);
    beach.scale.z = hill.scale.z / size; beach.position.y = 0.6; g.add(beach);
    for (let i = 0; i < palms; i++) {
      const p = palm(size * (0.12 + Math.random() * 0.06));
      const pa = Math.random() * Math.PI * 2;
      p.position.set(Math.cos(pa) * size * 0.85, 0.8, Math.sin(pa) * size * 0.85 * beach.scale.z);
      g.add(p);
    }
    g.position.set(Math.cos(a) * d, -0.5, Math.sin(a) * d);
    g.rotation.y = Math.random() * Math.PI;
    scene.add(g);
  };
  for (let i = 0; i < 9; i++) island(-Math.PI / 2 + (Math.random() - 0.5) * 2.2, 120 + Math.random() * 70, 8 + Math.random() * 12, 0);
  island(-Math.PI / 2 - 0.7, 70, 9, 6);
  island(-Math.PI / 2 + 0.55, 85, 12, 8);
  island(-Math.PI / 2 + 0.05, 150, 22, 10);

  return {
    renderer, scene, camera, ocean, sky, hemi, boards,
    setTime(t) { ocean.material.uniforms.uTime.value = t; },
    setFlash(f) { ocean.material.uniforms.uFlash.value = f; sky.material.uniforms.uFlash.value = f; hemi.intensity = 1.6 + f * 3; },
    resize() {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    },
  };
}

// Markers: a ripple ring for a miss, a burning chunk of hull for a hit.
const rippleMat = new THREE.MeshBasicMaterial({ color: 0xe8f6ff, transparent: true, opacity: 0.5, depthWrite: false });
const rippleGeo = new THREE.RingGeometry(0.2, 0.26, 28).rotateX(-Math.PI / 2);
const wreckMat = new THREE.MeshStandardMaterial({ color: 0x2c2826, metalness: 0.4, roughness: 0.85 });
const plateMat = new THREE.MeshStandardMaterial({ color: 0x4a4540, metalness: 0.5, roughness: 0.7, side: THREE.DoubleSide });
const emberMat = new THREE.MeshStandardMaterial({ color: 0x401000, emissive: 0xff4a10, emissiveIntensity: 2.2 });

export function createMarker(hit) {
  const g = new THREE.Group();
  if (!hit) {
    for (let i = 0; i < 2; i++) { const r = new THREE.Mesh(rippleGeo, rippleMat.clone()); r.position.y = 0.02; r.userData.ripple = i * 0.5; g.add(r); }
    g.userData.ripple = true;
  } else {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.2, 0.46), wreckMat);
    hull.position.y = 0.04; hull.rotation.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI, 0.18);
    g.add(hull);
    for (let i = 0; i < 4; i++) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.22 + Math.random() * 0.15, 0.16), plateMat);
      plate.position.set((Math.random() - 0.5) * 0.5, 0.18 + Math.random() * 0.06, (Math.random() - 0.5) * 0.3);
      plate.rotation.set(Math.random() * 1.2 - 0.6, Math.random() * Math.PI, Math.random() * 1.2 - 0.6);
      g.add(plate);
    }
    const ember = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), emberMat);
    ember.scale.set(1.4, 0.5, 1); ember.position.y = 0.15; g.add(ember);
  }
  g.userData.phase = Math.random() * 10;
  return g;
}
