// ui/load-failed.js: one way to say "a file did not arrive" (S37, ENG-09).
//
//   loadFailed(retry, {title, home}) -> element   the whole screen, or a card inside one
//   partMissing(retry)               -> element | null   one line when only a unit or the letters failed
//   retryPart(load, draw)            -> the retry for it: loads again, draws the screen again, keeps the focus
//
// retry() may be async; when it fails too, the button comes back and the line says so.

import { missingFiles } from '../content.js';
import { emptyKolam } from './kolam.js';

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

function retryButton(retry, say) {
  const b = el('button', { class: 'btn btn-secondary load-retry', type: 'button' }, 'Try again');
  b.addEventListener('click', async () => {
    if (b.getAttribute('aria-disabled') === 'true') return;
    b.setAttribute('aria-disabled', 'true');          // not `disabled`: the focus stays on it
    say('Trying again…');
    try { await retry(); } catch { /* said below */ }
    if (!b.isConnected) return;                       // the screen is back
    b.removeAttribute('aria-disabled');
    say('Still not loaded. Check your connection.');
  });
  return b;
}

/** `title`: the screen's name as its h1 (leave it out inside a screen that has one). home: false = no way out. */
export function loadFailed(retry, { title = '', home = true } = {}) {
  const text = el('p', {}, 'Could not load this. Check your connection.');
  // S41 N3: a whole screen that failed shows the main navigation, a lesson too; a new try has the screen's own layout
  const shell = document.querySelector('.shell[data-layout]'), own = shell && shell.dataset.layout;
  const tabs = on => { if (title && shell && box.isConnected) shell.dataset.layout = on ? 'nav' : own; };
  const again = async () => { tabs(false); try { await retry(); } finally { tabs(true); } };
  const box = el('section', { class: 'state-error load-failed', role: 'alert' });
  box.append(emptyKolam('away'));   // S40: the same small drawing as an empty screen
  if (title) box.append(el('h1', { class: 'screen-title' }, title));
  box.append(text, retryButton(again, t => { text.textContent = t; }));
  queueMicrotask(() => tabs(true));   // on the page by then, unless the learner has left it
  if (home) box.append(el('a', { class: 'btn btn-quiet', href: '#/' }, 'Go to Learn'));
  return box;
}

/** load() rejects when a file still fails; draw() puts the whole screen up again. The button is gone after
 *  that, so the focus goes to the screen's title. */
export const retryPart = (load, draw) => async () => {
  await load();
  await draw();
  const t = document.querySelector('#main .screen-title');
  if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); }
};

/** For Home, Progress, Phrasebook and Conversations: "Unit 2 could not load." + Try again; null when everything arrived. */
export function partMissing(retry) {
  const names = missingFiles().map(f => {
    const u = /^units\/u0*(\d+)\.json$/.exec(f);
    return u ? `Unit ${u[1]}` : f === 'letters.json' ? 'Letters' : null;
  }).filter(Boolean);
  if (!names.length) return null;
  const text = el('span', {}, `${names.join(' and ')} could not load.`);
  return el('div', { class: 'part-missing', role: 'status' }, text, retryButton(retry, t => { text.textContent = t; }));
}
