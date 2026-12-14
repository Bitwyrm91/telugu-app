// pwa.js: the offline copy, page side (SPECS S12 F7, F5 theme).
//
//   register()            main.js calls it once; registers sw.js where it can
//   updateReady()         true when a new version is installed and waiting (fires 'sw-update' on document)
//   applyUpdate()         the "reload" of "Update ready: reload"
//   offlineState()        {kind: 'saved', version} | {kind: 'none'} | {kind: 'unavailable'}
//   checkForUpdate()      'ready' | 'latest' | 'saved' | 'failed' | 'unavailable'
//   removeOfflineCopy()   unregisters every worker and deletes every telugu- cache
//   applyTheme(value)     'system' | 'light' | 'dark' on <html data-theme>
//
// The worker is not registered under automation (navigator.webdriver): Playwright's page.route
// cannot see requests a worker serves, and many tests depend on it. The F7 tests turn it back on.
// ?nosw=1 is handled by the inline script in index.html (it works even when this file is broken).

const state = { reg: null, ready: false };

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
  state.reg = reg;
  const check = () => { if (reg.waiting && navigator.serviceWorker.controller) markReady(); };
  check();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') check(); });
  });
}

export function register() {
  if (!allowed()) return Promise.resolve(null);
  return navigator.serviceWorker.register('sw.js').then((reg) => { watch(reg); return reg; }, () => null);
}

export const updateReady = () => state.ready;

export function applyUpdate() {
  const w = state.reg && state.reg.waiting;
  if (!w) { location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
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
  return info && info.saved ? { kind: 'saved', version: info.version } : { kind: 'none' };
}

function settled(w) {
  return new Promise((resolve) => {
    const done = () => { if (['installed', 'activated', 'redundant'].includes(w.state)) resolve(w.state); };
    w.addEventListener('statechange', done);
    done();
  });
}

export async function checkForUpdate() {
  if (!supported()) return 'unavailable';
  let reg = state.reg;
  try { reg = reg || await navigator.serviceWorker.getRegistration(); } catch { reg = null; }
  if (!reg) {
    if (!allowed()) return 'unavailable';
    try { reg = await navigator.serviceWorker.register('sw.js'); } catch { return 'failed'; }
    watch(reg);
    const w = reg.installing || reg.waiting || reg.active;
    return w && (await settled(w)) !== 'redundant' ? 'saved' : 'failed';
  }
  watch(reg);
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
