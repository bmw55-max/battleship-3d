import * as THREE from 'three';

// The two sides: Pacific theater, 1942.
export const NAVIES = {
  usn: {
    id: 'usn', name: 'US Navy', fleet: 'US Pacific Fleet',
    ships: { carrier: 'USS Enterprise', battleship: 'USS Washington', cruiser: 'USS Houston', submarine: 'USS Wahoo', destroyer: 'USS Fletcher',
      bunker: 'Marine Bunker', troops: 'US Marines', artillery: 'Howitzer', mortar: 'Mortar Team' },
    uniform: 0x55593a, helmet: 0x434a2e,
    hull: 0x45525f, deck: 0x58616b, flight: 0x4a5160, stripe: 0x1d1f22, plane: 0x5d7590, planeUnder: 0xc4c9ce,
  },
  ijn: {
    id: 'ijn', name: 'Imperial Japanese Navy', fleet: 'Imperial Japanese Navy',
    ships: { carrier: 'IJN Akagi', battleship: 'IJN Yamato', cruiser: 'IJN Takao', submarine: 'IJN I-19', destroyer: 'IJN Yukikaze',
      bunker: 'Pillbox', troops: 'Imperial Infantry', artillery: 'Field Gun', mortar: 'Mortar Team' },
    uniform: 0x7a6c42, helmet: 0x5e5836,
    hull: 0x6e7376, deck: 0x7a5f45, flight: 0x8b6b45, stripe: 0x6e1c14, plane: 0x3f4a32, planeUnder: 0xb9b8a6,
  },
};
export const otherNavy = (id) => (id === 'usn' ? 'ijn' : 'usn');

function star(x, cx, cy, R, r) {
  x.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? r : R;
    x.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  x.closePath(); x.fill();
}

function flagCanvas(id) {
  const c = document.createElement('canvas'); c.width = 96; c.height = 64;
  const x = c.getContext('2d');
  if (id === 'usn') {
    for (let i = 0; i < 13; i++) { x.fillStyle = i % 2 ? '#fff' : '#b22234'; x.fillRect(0, (i * 64) / 13, 96, 64 / 13 + 0.5); }
    x.fillStyle = '#3c3b6e'; x.fillRect(0, 0, 40, 34.5);
    x.fillStyle = '#fff';
    for (let r = 0; r < 6; r++) for (let k = 0; k < 8; k++) star(x, 3.4 + k * 4.75, 3.3 + r * 5.6, 1.7, 0.7);
  } else {
    x.fillStyle = '#fff'; x.fillRect(0, 0, 96, 64);
    x.fillStyle = '#bc002d'; x.beginPath(); x.arc(48, 32, 19, 0, Math.PI * 2); x.fill();
  }
  return c;
}

function roundelCanvas(id) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  if (id === 'usn') {
    x.fillStyle = '#26386a'; x.beginPath(); x.arc(32, 32, 30, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#fff'; star(x, 32, 33, 29, 11.5);
  } else {
    x.fillStyle = '#fff'; x.beginPath(); x.arc(32, 32, 30, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#bc002d'; x.beginPath(); x.arc(32, 32, 25, 0, Math.PI * 2); x.fill();
  }
  return c;
}

export const flagURL = (id) => flagCanvas(id).toDataURL();

const cache = {};
function tex(key, make) {
  if (!cache[key]) { const t = new THREE.CanvasTexture(make()); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; cache[key] = t; }
  return cache[key];
}
export const flagTexture = (id) => tex('flag-' + id, () => flagCanvas(id));
export const roundelTexture = (id) => tex('roundel-' + id, () => roundelCanvas(id));
