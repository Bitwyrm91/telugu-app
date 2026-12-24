// live.js: several open pages of the app, and a page that was left open overnight (S37 ENG-01, ENG-13).
// Import it once (main.js); it only listens.
//
// Another page saved something, or this page becomes visible again: Learn, Practice and Progress are drawn again
// when what they show changed, or the date did. The store itself reads the disk every time (store.js), so
// nothing has to be dropped there. When the data was wiped or put back elsewhere, this page starts again.

import * as store from './store.js';
import { currentRoute } from './router.js';
import { localDate } from './streak.js';

const DRAWN = { home: () => import('./ui/home.js'), practice: () => import('./ui/practice.js'), stats: () => import('./ui/stats.js') };
const WATCHED = ['settings', 'progress', 'cards', 'streak', 'mistakes', 'writing', 'resume', 'game', 'repaired'];
const QUIET = /^telugu\.(__|bad\.|errors$|meta$)/;

let shown = '';
let busy = null;

function signature() {
  let s = localDate();
  for (const k of WATCHED) {
    try { s += '\n' + (localStorage.getItem('telugu.' + k) || ''); } catch { /* blocked */ }
  }
  return s;
}

function visible() { return document.visibilityState !== 'hidden'; }

async function redraw() {
  const route = currentRoute();
  const load = route && DRAWN[route.name];
  const main = document.getElementById('main');
  if (!load || !main || main.querySelector('[aria-busy="true"]')) return;
  const now = signature();
  if (now === shown) return;
  // a question or a typed word on the screen is not thrown away; the next visit draws it fresh
  if (main.querySelector('dialog[open], .set-confirm')) return;
  shown = now;
  const screen = await load();
  const box = document.createElement('main');
  await screen.render(box, route);
  if (currentRoute() !== route) return;
  const had = document.activeElement, inside = main.contains(had);
  const key = inside && (had.getAttribute('href') || had.id || had.textContent);
  const y = window.scrollY;
  (main.querySelector('.screen-host') || main).replaceChildren(...box.childNodes);
  window.scrollTo(0, y);
  if (!inside) return;
  const same = [...main.querySelectorAll('a[href], button')].find((n) => (n.getAttribute('href') || n.id || n.textContent) === key);
  const to = same || main.querySelector('.screen-title');
  if (!to) return;
  if (!same) to.tabIndex = -1;
  to.focus({ preventScroll: true });
}

function look() {
  if (store.lifeChanged()) { location.reload(); return; }
  if (!visible()) return;   // drawn when it is looked at
  busy = (busy || Promise.resolve()).then(redraw).catch(() => {});
}

export const _settled = () => busy;

if (typeof window !== 'undefined') {
  let timer = null;
  window.addEventListener('storage', (e) => {
    let local = null;
    try { local = localStorage; } catch { return; }
    if (e.storageArea !== local) return;
    if (e.key !== null && (!e.key.startsWith('telugu.') || (QUIET.test(e.key) && e.key !== 'telugu.meta'))) return;
    clearTimeout(timer);
    timer = setTimeout(look, 60);   // a finished run writes several keys
  });
  document.addEventListener('visibilitychange', () => { if (visible()) look(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) look(); });
  document.addEventListener('screen', () => { shown = signature(); });
  document.addEventListener('store-changed', () => { shown = ''; look(); });
  window.addEventListener('appinstalled', () => { store.askPersist(); });   // ENG-05
  shown = signature();
}
