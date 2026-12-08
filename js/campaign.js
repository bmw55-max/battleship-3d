// Story mode: the Pacific War as a front line between the two home ports.
export const LAND_H = 0.24;

export const LAND_UNITS = [
  { key: 'bunker', name: 'Bunker', len: 4, shape: 'square', kind: 'land' },
  { key: 'troops', name: 'Troops', len: 3, kind: 'land' },
  { key: 'artillery', name: 'Artillery', len: 2, kind: 'land' },
  { key: 'mortar', name: 'Mortar Team', len: 2, kind: 'land' },
];

// Index 0 is the US home port, the last index is Japan's.
export const LOCATIONS = [
  { name: 'Pearl Harbor', place: 'Hawaii', year: 1941, land: 26, text: 'The home port of the US Pacific Fleet, and the last line of defense for America.' },
  { name: 'Midway', place: 'Midway Atoll', year: 1942, land: 16, text: 'A tiny atoll with a vital airstrip guarding the approach to Hawaii.' },
  { name: 'Guadalcanal', place: 'Solomon Islands', year: 1942, land: 24, text: 'Jungle island with an airfield that controls the South Pacific sea lanes.' },
  { name: 'Saipan', place: 'Mariana Islands', year: 1944, land: 22, text: 'The decisive battle. Whoever holds the Marianas controls the central Pacific.' },
  { name: 'Iwo Jima', place: 'Volcano Islands', year: 1945, land: 20, text: 'Black volcanic sand, bunkers dug deep, and an airfield halfway to Tokyo.' },
  { name: 'Okinawa', place: 'Ryukyu Islands', year: 1945, land: 26, text: 'The doorstep of the Japanese home islands, defended to the last.' },
  { name: 'Tokyo Bay', place: 'Japan', year: 1945, land: 28, text: 'The heart of the Empire and home of the Imperial Japanese Navy.' },
];
export const START_FRONT = 3;
export const battleQuota = (front) => (front === 0 || front === LOCATIONS.length - 1 ? 6 : 5);

export function genIsland(size) {
  const g = Array.from({ length: 10 }, () => Array(10).fill(0));
  const r0 = 2 + Math.floor(Math.random() * 6), c0 = 2 + Math.floor(Math.random() * 6);
  const cells = [[r0, c0]];
  g[r0][c0] = 1;
  while (cells.length < size) {
    const [r, c] = cells[Math.floor(Math.random() * cells.length)];
    const [dr, dc] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(Math.random() * 4)];
    const rr = r + dr, cc = c + dc;
    if (rr < 0 || cc < 0 || rr > 9 || cc > 9 || g[rr][cc]) continue;
    g[rr][cc] = 1; cells.push([rr, cc]);
  }
  return g;
}

const KEY = 'battleship-campaign';
export function loadFront(navy) {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '{}')[navy]; if (Number.isInteger(v) && v >= 0 && v < LOCATIONS.length) return v; } catch (_) {}
  return START_FRONT;
}
export function saveFront(navy, front) {
  try { const all = JSON.parse(localStorage.getItem(KEY) || '{}'); all[navy] = front; localStorage.setItem(KEY, JSON.stringify(all)); } catch (_) {}
}
