// The player's own songs, saved in the browser (IndexedDB) so they are still there next visit.
const DB = 'battleship-music', STORE = 'songs';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function run(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
}
export const songStore = {
  list: () => run('readonly', (s) => s.getAll()).then((all) => all.map(({ id, name }) => ({ id, name }))),
  get: (id) => run('readonly', (s) => s.get(id)).then((x) => x && x.blob),
  async add(file) {
    const id = 'custom:' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const name = (file.name || '').replace(/\.[^.]+$/, '').trim() || file.name || 'Custom Song';
    await run('readwrite', (s) => s.put({ id, name, blob: file }));
    return id;
  },
  remove: (id) => run('readwrite', (s) => s.delete(id)),
};
