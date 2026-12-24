// errlog.js: the last 20 errors on this phone (S37 item 9), for "Copy details" in Settings. Import it first.
// Each: {at, message, screen, version}. Nothing the learner typed: quoted text and addresses' queries are cut out.

const KEY = 'telugu.errors';
const MAX = 20;
let version = '';

export function clean(message) {
  return String(message ?? '')
    .replace(/(["'“‘`])(?:(?!\1).){3,}?["'”’`]/gs, '"…"')
    .replace(/[?#][^\s:)]*/g, '')
    .replace(/[^\x20-\x7e…]+/g, '…')
    .slice(0, 200);
}

export function errors() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((e) => e && typeof e === 'object') : [];
  } catch { return []; }
}

export function note(err) {
  try {
    const name = err && err.name && err.name !== 'Error' ? `${err.name}: ` : '';
    const message = clean(name + (err && err.message !== undefined ? err.message : err));
    const screen = (location.hash || '#/').split('?')[0].slice(0, 60);
    const list = errors(), last = list[list.length - 1];
    if (last && last.message === message && last.screen === screen) list.pop();   // the same one again and again
    list.push({ at: new Date().toISOString(), message, screen, version });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch { /* no room: nothing is lost */ }
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => { if (e.message || e.error) note(e.error || e.message); });
  window.addEventListener('unhandledrejection', (e) => note(e.reason));
  try {
    if (globalThis.caches) {
      caches.keys().then((ks) => {
        const mine = ks.filter((k) => k.startsWith('telugu-shell-')).pop();
        if (mine) version = mine.slice('telugu-shell-'.length);
      }).catch(() => {});
    }
  } catch { /* not allowed here */ }
}
