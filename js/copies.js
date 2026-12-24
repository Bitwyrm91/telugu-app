// copies.js: the automatic safety copies (S37 ENG-02), in IndexedDB. store.js makes them and puts them back.
//
//   keep({data, at, day, device, lessons, words, tag})   one copy a day (the newest of the day). tag 'before' =
//                                 the state just before the learner went back to an earlier copy
//   list() -> newest first        [{id, at, day, device, lessons, words, tag, data: {key: raw text}}]
//   get(id)
// Kept: the 3 newest days of this device, its 'before' copy, and the newest copy of data that was there before
// this device's data began (site data cleared, then started again), so a fresh start never pushes it out.

const DB = 'telugu-copies', STORE = 'copies';
const DAYS = 3;

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('blocked'));
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((res, rej) => {
      const tx = db.transaction(STORE, mode);
      let out;
      fn(tx.objectStore(STORE), (v) => { out = v; });
      tx.oncomplete = () => res(out);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  } finally { db.close(); }
}

const newest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

export function extra(all, device) {   // the ids that may go (pure)
  const mine = all.filter((c) => c.device === device && c.tag !== 'before').sort(newest);
  const before = all.filter((c) => c.device === device && c.tag === 'before').sort(newest);
  const other = all.filter((c) => c.device !== device).sort(newest);
  return [...mine.slice(DAYS), ...before.slice(1), ...other.slice(1)].map((c) => c.id);
}

export function keep(copy) {
  const c = { ...copy, tag: copy.tag || '' };
  c.id = [c.device, c.tag || c.day].join('|');
  return run('readwrite', (s) => {
    s.put(c);
    const all = s.getAll();
    all.onsuccess = () => { for (const id of extra(all.result, c.device)) s.delete(id); };
  });
}

export async function list() {
  const all = await run('readonly', (s, done) => { const r = s.getAll(); r.onsuccess = () => done(r.result); });
  return (all || []).filter((c) => c && c.data && c.at).sort(newest);
}

export async function get(id) {
  return (await list()).find((c) => c.id === id) || null;
}
