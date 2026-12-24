// pwa.js: the offline copy, page side (SPECS S12 F7, F5 theme).
//
//   register()            main.js calls it once; registers sw.js where it can
//   updateReady()         true when a new version is installed and waiting (fires 'sw-update' on document)
//   applyUpdate()         the "reload" of "Update ready: reload"
//   offlineState()        {kind: 'saved', version} | {kind: 'none'} | {kind: 'unavailable'}; the first
//                         two also have saving: {done, total} while a version is only partly saved
//   offlineWords(state)   the same as one plain line, for Settings
//   lastChecked()         Date of the last update check that worked, or null
//   checkForUpdate()      'ready' | 'latest' | 'saved' | 'failed' | 'unavailable'
//   updated()             true when another page switched to a new version under this one
//   removeOfflineCopy()   unregisters every worker and deletes every telugu- cache
//   applyTheme(value)     'system' | 'light' | 'dark' on <html data-theme>
//
// The worker is not registered under automation (navigator.webdriver): Playwright's page.route
// cannot see requests a worker serves, and many tests depend on it. The F7 tests turn it back on.
// ?nosw=1 is handled by the inline script in index.html (it works even when this file is broken).

const state = { reg: null, ready: false, applying: false, updated: false };
const CHECKED = 'telugu-checked';   // not a store key: it says something about this phone, not the learner

export function supported() {
  return 'serviceWorker' in navigator && window.isSecureContext === true && 'caches' in window;
}

function allowed() {
  return supported() && !navigator.webdriver && !new URLSearchParams(location.search).has('nosw');
}

function markReady() {
  if (state.ready) return;
  state.ready = true;
  document.dispatchEvent(new CustomEvent('sw-update'));
}

function watch(reg) {
  const seen = state.reg === reg;
  state.reg = reg;
  const check = () => { if (reg.waiting && navigator.serviceWorker.controller) markReady(); };
  check();
  if (seen) return;
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') check(); });
  });
}

export function register() {
  if (!allowed()) return Promise.resolve(null);
  watchController();
  // a cut connection stops an install; what arrived is kept, so go on as soon as there is a connection
  window.addEventListener('online', () => { checkForUpdate(); });
  return navigator.serviceWorker.register('sw.js').then((reg) => {
    watch(reg);
    checkForUpdate();
    return reg;
  }, () => null);
}

// Another page pressed Reload: the new worker now serves this page too, and old and new modules must
// not mix. With no run open the page reloads at once; inside a run it says so and keeps the place
// (every answer is saved), and the next screen starts with a reload.
function watchController() {
  let had = !!navigator.serviceWorker.controller;   // the very first worker takes over too: nothing to reload
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had && !state.applying) { had = true; return; }
    if (state.updated) return;
    state.updated = true;
    if (state.applying || !runOpen()) { location.reload(); return; }
    updatedBanner();
    document.addEventListener('screen', () => location.reload(), { once: true });
  });
}

// 'focus' = a lesson, a review run, a writing item, a conversation, the game or the welcome (main.js)
const runOpen = () => (document.getElementById('shell') || { dataset: {} }).dataset.layout === 'focus';

function updatedBanner() {
  const b = document.createElement('div');
  b.className = 'banner updated-banner';
  b.id = 'updated-banner';
  b.setAttribute('role', 'status');
  const t = document.createElement('span');
  t.textContent = 'Updated. Reload to continue.';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'btn btn-quiet';
  go.textContent = 'Reload';
  go.addEventListener('click', () => location.reload());
  b.append(t, go);
  document.body.prepend(b);
}

export const updated = () => state.updated;
export const updateReady = () => state.ready;

export function applyUpdate() {
  const w = state.reg && state.reg.waiting;
  if (!w) { location.reload(); return; }
  state.applying = true;
  w.postMessage({ type: 'skipWaiting' });
}

function ask(worker, msg, ms = 2000) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), ms);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
    try { worker.postMessage(msg, [ch.port2]); } catch { clearTimeout(t); resolve(null); }
  });
}

export async function offlineState() {
  if (!supported()) return { kind: 'unavailable' };
  let reg = null;
  try { reg = await navigator.serviceWorker.getRegistration(); } catch { reg = null; }
  const w = reg && reg.active;
  const info = w ? await ask(w, { type: 'version' }) : null;
  const out = info && info.saved ? { kind: 'saved', version: info.version } : { kind: 'none' };
  const saving = await partSaved();
  if (saving) out.saving = saving;
  return out;
}

// The worker leaves a note of the file count while it installs (sw.js).
async function partSaved() {
  try {
    const note = await caches.match(new URL('installing', document.baseURI).href, { cacheName: 'telugu-state' });
    if (!note) return null;
    const { version, total } = await note.json();
    const shell = 'telugu-shell-' + version;
    const done = (await caches.has(shell)) ? (await (await caches.open(shell)).keys()).length : 0;
    return done < total ? { done, total } : null;
  } catch { return null; }
}

export function offlineWords(s) {
  if (s.kind === 'unavailable') return 'Not available on this address';
  const part = s.saving ? `${s.saving.done} of ${s.saving.total}` : '';
  if (s.kind === 'saved') return part ? `Saved for offline use. Update: ${part}` : `Saved for offline use · version ${s.version}`;
  return part ? `Saving for offline: ${part}` : 'Not saved yet';
}

export function lastChecked() {
  let d = null;
  try { d = new Date(localStorage.getItem(CHECKED) || NaN); } catch { return null; }
  return Number.isNaN(d.getTime()) ? null : d;
}

function noteChecked(result) {
  if (result === 'failed' || result === 'unavailable') return result;
  try { localStorage.setItem(CHECKED, new Date().toISOString()); } catch { /* storage blocked */ }
  return result;
}

function settled(w) {
  return new Promise((resolve) => {
    const done = () => { if (['installed', 'activated', 'redundant'].includes(w.state)) resolve(w.state); };
    w.addEventListener('statechange', done);
    done();
  });
}

export async function checkForUpdate() {
  return noteChecked(await check());
}

async function check() {
  if (!supported()) return 'unavailable';
  let reg = state.reg;
  try { reg = reg || await navigator.serviceWorker.getRegistration(); } catch { reg = null; }
  if (!reg) {
    if (!allowed()) return 'unavailable';
    if (!navigator.onLine) return 'failed';
    try { reg = await navigator.serviceWorker.register('sw.js'); } catch { return 'failed'; }
    watch(reg);
    const w = reg.installing || reg.waiting || reg.active;
    return w && (await settled(w)) !== 'redundant' ? 'saved' : 'failed';
  }
  watch(reg);
  if (!reg.active && reg.installing) {       // the very first copy is on its way
    if ((await settled(reg.installing)) !== 'redundant') return 'saved';
    state.reg = null;                        // it stopped half-way: the next check registers again
    return 'failed';
  }
  try { await reg.update(); } catch { return 'failed'; }
  const w = reg.installing;
  if (w && (await settled(w)) === 'redundant') return 'failed';
  if (reg.waiting && navigator.serviceWorker.controller) { markReady(); return 'ready'; }
  return 'latest';
}

export async function removeOfflineCopy() {
  if ('serviceWorker' in navigator) {
    try {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    } catch { /* nothing registered here */ }
  }
  if ('caches' in window) {
    try {
      localStorage.removeItem(CHECKED);
      for (const k of await caches.keys()) if (k.startsWith('telugu-')) await caches.delete(k);
    } catch { /* no cache storage */ }
  }
  state.reg = null;
  state.ready = false;
}

export function applyTheme(value) {
  const root = document.documentElement;
  const fixed = value === 'light' || value === 'dark';
  if (fixed) root.dataset.theme = value;
  else delete root.dataset.theme;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', fixed ? value : 'light dark');
}
