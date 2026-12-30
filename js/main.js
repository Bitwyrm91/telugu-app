// main.js: app shell (task E1). Starts the router and shows each route's screen in <main>.
//
// Screen modules live in js/ui/ (PLAN 4.1) and are written by later tasks. Each exports
//   render(el, route) -> cleanup function, or nothing (may be async)
// where `el` is the <main> element (emptied first) and `route` = {name, params, path}.
// The cleanup may also be an object with destroy(). When a screen's module or its content does not
// arrive, the shell shows loadFailed() with "Try again" (S37).

import './errlog.js'; // S37: first, so it hears every error
import { start, setRedirect } from './router.js';
import './store.js'; // first-run steps; shows the "can't be saved" banner when storage throws
import './live.js'; // S37: Home, Practice and Progress are drawn again when another page saved
import { retry as retryReports } from './report.js'; // E7: unsent reports are posted at every start (S3)
import { get as getStored } from './store.js'; // E10: first-run check below
import { register as registerOffline } from './pwa.js'; registerOffline(); // F7: the offline copy (S12)
import { loadFailed, wayOut } from './ui/load-failed.js';
import { emptyKolam } from './ui/kolam.js';

// route name -> [module in js/ui/, screen title, layout]
// layout 'nav': main navigation shown. 'focus': navigation hidden (lesson, letter lesson,
// onboarding; DESIGN 5 "Inside a lesson"), content column max 560 px.
const SCREENS = {
  home: ['home', 'Learn', 'nav'],
  onboard: ['onboard', 'Welcome', 'focus'],
  lesson: ['lesson', 'Lesson', 'focus'],
  letters: ['letters', 'Letters', 'nav'],
  letterLesson: ['lesson', 'Letter lesson', 'focus'],
  notes: ['notes', 'Unit notes', 'nav'],
  settings: ['settings', 'Settings', 'nav'],
  devType: ['devtype', 'Typography', 'nav'],
  write: ['write', 'Writing', 'nav'],
  writeItem: ['write', 'Writing', 'focus'],
  talk: ['talk', 'Conversations', 'nav'],                 // S23 conversations
  talkRun: ['talk', 'Conversation', 'focus'],
  phrases: ['phrases', 'Phrasebook', 'nav'],     // S24 phrasebook (reached by its address only for now)
  game: ['../game/view', 'Sky Shield', 'focus'], // js/game/view.js (GAME-PLAN.md)
  review: ['review', 'Review', 'nav'],     // S11 F2 (a run inside it switches to 'focus' itself)
  stats: ['stats', 'Progress', 'nav'], // S11 F3
  practice: ['practice', 'Practice', 'nav'], // S27 A: the Practice tab
  two: ['two', 'Which of the two?', 'focus'],   // S42 T5
};

// Which main-navigation entry a route belongs to.
const NAV_OF = { home: 'home', notes: 'home', letters: 'letters', settings: 'settings' };
// S27 A: every practice mode lights up Practice (writing too, walk S22)
for (const r of ['practice', 'review', 'write', 'writeItem', 'talk', 'talkRun', 'phrases', 'game', 'two']) NAV_OF[r] = 'practice';
NAV_OF.stats = 'home';   // S35: Progress opens from the Today card
NAV_OF.lesson = 'home'; NAV_OF.letterLesson = 'letters';   // S43: a lesson that could not open keeps its tab marked

// S27 D: one name for letter lessons ("Letters 3", course order) in the page title too.
const LETTERS_TITLE = (() => {
  let order = null;
  return async id => {
    try {
      if (!order) {
        const { loadLetters } = await import('./content.js');
        const L = await loadLetters();
        const ls = Array.isArray(L.lessons) ? L.lessons : Object.entries(L.lessons || {}).map(([k, v]) => ({ id: k, ...v }));
        order = ls.map(l => l.id);
      }
      const i = order.indexOf(id);
      return i >= 0 ? `Letters ${i + 1}` : null;
    } catch { return null; }
  };
})();

// The dot: "Practice, <n> ready" (a card due, writing due or new, a conversation open and never done).
let dotTicket = 0;
async function refreshDot() {
  const mine = ++dotTicket;
  const a = document.querySelector('[data-nav="practice"]');
  if (!a) return;
  let n = 0;
  try { n = await (await import('./ui/practice.js')).readyCount(); } catch { n = 0; }
  if (mine !== dotTicket) return;
  const dot = a.querySelector('.nav-dot');
  if (dot) dot.hidden = !(n > 0);
  if (n > 0) a.setAttribute('aria-label', `Practice, ${n} ready`);
  else a.removeAttribute('aria-label');
  a.dataset.ready = String(n);
}

const APP_NAME = 'Telugu';

const shell = document.getElementById('shell');
const main = document.getElementById('main');
let cleanup = null;
let ticket = 0;
let wait = null;   // the grey shapes on the page now

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v; else if (k === 'hidden') n.hidden = true; else n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
}

function setNav(name) {
  const active = NAV_OF[name] || null;
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

/** S41 N3: the grey shapes stand until the screen has drawn something, then `end()` takes them away. A wait longer than
 *  half a second is said once ("Loading"), so a quick screen does not chatter. */
function loading() {
  const say = el('p', { class: 'visually-hidden', role: 'status' });
  const box = el('div', { class: 'state-loading' }, say,
    el('div', { class: 'state-loading-shapes', 'aria-busy': 'true', 'aria-hidden': 'true' },
      el('div', { class: 'skeleton skeleton-title' }),
      el('div', { class: 'skeleton skeleton-card' }),
      el('div', { class: 'skeleton skeleton-card' })));
  const timer = setTimeout(() => { say.textContent = 'Loading'; }, 500);
  return { box, end() { clearTimeout(timer); box.remove(); } };
}

// The browser may remember that a module did not arrive, so a new try is a reload; but only when the
// file is there now, else the learner would be left with the browser's own error page.
async function moduleRetry(file) {
  const r = await fetch(file, { cache: 'no-store' });
  if (r.ok) { location.reload(); await new Promise(() => {}); }
}

function failed(title) {
  return el('section', { class: 'state-error load-failed', role: 'alert' }, emptyKolam('away'),
    el('h1', { class: 'screen-title' }, title),
    el('p', {}, 'Something went wrong while opening this screen. Reload the page to try again.'),
    el('button', { class: 'btn btn-secondary', type: 'button' }, 'Reload'));
}

// A screen returns its cleanup as a function, or an object with destroy() (S37, ENG-22).
function leave(out) {
  const end = typeof out === 'function' ? out : out && typeof out.destroy === 'function' ? () => out.destroy() : null;
  if (end) { try { end(); } catch { /* old screen gone */ } }
}

async function show(route) {
  const mine = ++ticket;
  const [mod, title, layout] = SCREENS[route.name];
  leave(cleanup);
  cleanup = null;

  shell.dataset.layout = layout;
  shell.dataset.route = route.name;
  setNav(route.name);
  document.title = `${title} · ${APP_NAME}`;
  if (route.name === 'letterLesson') {
    LETTERS_TITLE(route.params.lessonId).then(t => { if (t && mine === ticket) document.title = `${t} · ${APP_NAME}`; });
  }
  // S27 D: a lesson opened by its address; if the lesson screen sends it home as locked, Home says why.
  if (route.name === 'lesson' || route.name === 'letterLesson') {
    try { sessionStorage.setItem('telugu.tried-lesson', JSON.stringify({ id: route.params.lessonId, at: Date.now() })); } catch { /* storage blocked */ }
  }
  if (wait) wait.end();
  const mineWait = wait = loading();
  main.replaceChildren(wait.box);
  window.scrollTo(0, 0);

  let screen = null;
  try {
    screen = await import(`./ui/${mod}.js`);
  } catch (e) {
    console.warn(`${mod}.js:`, e);
  }
  if (mine !== ticket) return;

  if (!screen || typeof screen.render !== 'function') {
    mineWait.end();
    main.replaceChildren(loadFailed(() => moduleRetry(new URL(`./ui/${mod}.js`, import.meta.url)), { title, home: route.name !== 'home' }));
  } else {
    // Each visit draws into a box of its own. A screen that was left while it was still loading keeps
    // drawing into its own box, which is no longer on the page, and never over the screen shown now.
    const host = document.createElement('div');
    host.className = 'screen-host';
    main.replaceChildren(mineWait.box, host);
    // the observer runs before the next paint: never both, never neither
    const drawn = new MutationObserver(() => { if (host.textContent.trim()) { drawn.disconnect(); mineWait.end(); } });
    drawn.observe(host, { childList: true, subtree: true, characterData: true });
    const done = () => { drawn.disconnect(); mineWait.end(); };
    try {
      const out = await screen.render(host, route);
      done();
      if (mine !== ticket) { leave(out); return; }
      cleanup = out;
    } catch (e) {
      done();
      console.error(e);
      if (mine !== ticket) return;
      if (e && e.load) {
        main.replaceChildren(loadFailed(() => show(route), { title, home: route.name !== 'home' }));
      } else {
        shell.dataset.layout = 'nav';   // S41 N3: a way out, whatever the screen was
        const box = failed(title);
        box.querySelector('button').addEventListener('click', () => location.reload());
        main.replaceChildren(box);
        wayOut(route.name !== 'home').then(a => { if (a) box.append(a); });   // S44: a way on that works
      }
    }
  }
  main.dataset.ready = 'true';
  if (layout === 'nav') refreshDot();
  // Q3d m5: on arrival focus is never left on BODY: the screen's own focus wins, else its heading.
  const a = document.activeElement;
  if (!a || a === document.body || !a.isConnected) {
    const head = main.querySelector('h1');
    if (head) {
      if (!head.hasAttribute('tabindex')) head.setAttribute('tabindex', '-1');
      try { head.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }
  document.dispatchEvent(new CustomEvent('screen', { detail: route }));
}

// S37: quiet audio work once the first screen is up. Saved clips follow the content (newer recordings in,
// dropped ones out); the open lesson and the next two are fetched before they are needed.
let audioChecked = false;
document.addEventListener('screen', e => {
  const { name, params } = e.detail;
  if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return;
  const open = (name === 'lesson' || name === 'letterLesson') && params.lessonId;
  if (audioChecked && !open && name !== 'home') return;
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 300));
  idle(async () => {
    try {
      const clips = await import('./clips.js');
      if (open) await clips.keepLesson(open);
      if (!audioChecked) { audioChecked = true; await clips.refreshSaved(); }
      if (name === 'home') await clips.prepare();
    } catch { /* the clips still play online */ }
  });
});

// The read-only hooks the tests use (`el.__lesson` and so on) are found on <main>, whichever box holds the screen.
for (const k of ['__lesson', '__game', '__onboard']) {
  Object.defineProperty(main, k, { get: () => (main.querySelector('.screen-host') || {})[k] });
}

main.dataset.ready = 'false';
retryReports();
// E10 / Q3c minor 2: before onboarding is done, every route goes to onboarding first (S10), on
// load and on every later route change (one rule in the router). A route other than home (say
// #/lesson/u01.l1) is kept and opened when onboarding finishes. Settings stays reachable (import on
// a new device), and the typography page is a developer page.
const FIRST_RUN_OPEN = new Set(['onboard', 'settings', 'devType']);
setRedirect(next => {
  let onboarded = true;
  try { onboarded = !!getStored('settings').onboarded; } catch { /* storage blocked: don't trap the app */ }
  if (onboarded || FIRST_RUN_OPEN.has(next.name)) return null;
  if (next.name !== 'home') {
    try { sessionStorage.setItem('telugu.after-onboard', '#' + next.path); } catch { /* storage blocked */ }
  }
  return '/onboard';
});
start(route => {
  main.dataset.ready = 'false';
  show(route);
});
