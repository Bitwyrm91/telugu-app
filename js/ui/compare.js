// ui/compare.js: "Compare" (S46 A): two letters that are easy to mix up, large and side by side, the place where they
// differ marked in both, each with its name and its sound, and the one sentence that says the difference
// (pairSentence in write/shape.js, word for word). Not graded and nothing is saved.
//
// A modal <dialog> like "Show large" in ui/phrases.js: Escape, Close and browser Back close it, the focus goes back to
// the button that opened it and the page behind keeps its place. Loaded by ui/compare-button.js when it is tapped.
//
// The letters are outlines from the app's font (ui/compare-data.js), so both have one scale and stand on one line and a
// mark is always where it belongs. A mark is a ring behind the letter, never over it: whole where something stands,
// broken where only the other letter has something; the ink it is about takes the second colour.

import * as audio from '../audio.js';
import { h, icon, audioButtons, hasAudio } from '../ex/common.js';
import { noteNode } from '../ex/letter.js';
import { pairSentence } from '../write/shape.js';
import { sheetReady } from './one-play.js';
import { GLYPHS, MARKS } from './compare-data.js';

const NS = 'http://www.w3.org/2000/svg';
const KEY = 'compare';     // the history entry of the open dialog
const BETWEEN = 350;       // ms of silence between the two sounds of "Play both"
const PAD = 14;            // font units round a letter, for the ring's line

let open = null;           // the open dialog
let clipN = 0;

const s = (tag, attrs, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  n.append(...kids);
  return n;
};

/** The marks of a pair as [marks of a, marks of b]; none for a pair without a place. */
function marksOf(a, b) {
  if (MARKS[`${a}|${b}`]) return MARKS[`${a}|${b}`];
  const m = MARKS[`${b}|${a}`];
  return m ? [m[1], m[0]] : [[], []];
}

/** What a letter takes with its rings: [x0, y0, x1, y1] in font units. */
function room(id, marks) {
  const [x0, y0, x1, y1] = GLYPHS[id][1];
  return [Math.min(x0, ...marks.map(m => m[0] - m[2])) - PAD, Math.min(y0, ...marks.map(m => m[1] - m[3])) - PAD,
    Math.max(x1, ...marks.map(m => m[0] + m[2])) + PAD, Math.max(y1, ...marks.map(m => m[1] + m[3])) + PAD];
}

function drawing(l, marks, box) {
  const parts = GLYPHS[l.id][0];
  const ring = ([cx, cy, rx, ry]) => ({ cx, cy, rx, ry });
  const svg = s('svg', { class: 'cmp-glyph', viewBox: `${box[0]} ${box[1]} ${box[2] - box[0]} ${box[3] - box[1]}`, 'aria-hidden': 'true', focusable: 'false' });
  for (const m of marks) svg.append(s('ellipse', { class: `cmp-ring${m[4] ? '' : ' is-empty'}`, ...ring(m) }));
  svg.append(s('path', { class: 'cmp-ink', d: parts.join('') }));
  for (const m of marks) {
    if (Array.isArray(m[4])) svg.append(s('path', { class: 'cmp-part', d: m[4].map(i => parts[i]).join('') }));
    else if (m[4]) {
      const id = `cmp-clip-${++clipN}`;
      svg.append(s('clipPath', { id }, s('ellipse', ring(m))), s('path', { class: 'cmp-part', d: parts.join(''), 'clip-path': `url(#${id})` }));
    }
  }
  return svg;
}

export async function openCompare(a, b, cx, from) {
  const says = pairSentence(a.id, b.id);
  if (!says || !GLYPHS[a.id] || !GLYPHS[b.id]) throw new Error(`no comparison of ${a.id} and ${b.id}`);
  await sheetReady('compare.css');
  if (open || (from && !from.isConnected)) return;   // the page went on while the files were on their way
  audio.stop();

  const marks = marksOf(a.id, b.id);
  const rooms = [room(a.id, marks[0]), room(b.id, marks[1])];
  const y0 = Math.min(rooms[0][1], rooms[1][1]), y1 = Math.max(rooms[0][3], rooms[1][3]);
  const wide = rooms.map(r => r[2] - r[0]);
  let turn = 0;   // a newer sound, or closing, ends "Play both"
  const pairs = [a, b].map(l => audioButtons(l, cx, { one: true, label: `Play ${l.rom}` }));
  const sides = [a, b].map((l, i) => h('div', { class: 'cmp-side', 'data-letter': l.id, role: 'group', 'aria-label': l.rom },
    drawing(l, marks[i], [rooms[i][0], y0, rooms[i][2], y1]),
    h('p', { class: 'cmp-name rom', text: l.rom }), pairs[i]));
  for (const p of pairs) p.addEventListener('pointerdown', () => { turn++; });
  for (const p of pairs) p.addEventListener('click', () => { turn++; }, true);

  const id = `cmp-title-${++clipN}`;
  const title = h('h2', { class: 'cmp-title', id, text: `Compare ${a.rom} and ${b.rom}` });
  const both = hasAudio(a) && hasAudio(b) ? h('button', { type: 'button', class: 'btn btn-secondary cmp-both', 'data-act': 'both', text: 'Play both' }) : null;
  if (both) both.addEventListener('click', async () => {
    const mine = ++turn;
    if (await pairs[0].playNow() !== true || mine !== turn) return;
    await new Promise(r => setTimeout(r, BETWEEN));
    if (mine === turn) pairs[1].playNow();
  });
  const close = h('button', { type: 'button', class: 'btn btn-main cmp-close', 'data-act': 'close' }, icon('cross'), h('span', { text: 'Close' }));
  const sheet = h('div', { class: 'cmp-pair' }, sides);
  sheet.style.gridTemplateColumns = wide.map(w => `minmax(0, ${w}fr)`).join(' ');
  sheet.style.setProperty('--cmp-shape', ((wide[0] + wide[1]) / (y1 - y0)).toFixed(3));   // both letters: width for a height of 1
  const dlg = h('dialog', { class: 'cmp', 'data-compare-open': `${a.id} ${b.id}`, 'aria-labelledby': id, tabindex: '-1' },
    h('div', { class: 'cmp-in' },
      h('div', { class: 'cmp-body' }, title, sheet, noteNode('p', 'cmp-says', says)),
      h('div', { class: 'cmp-acts' }, both, close)));
  document.body.append(dlg);

  let pushed = false, leaving = false;
  function shut() {
    if (open !== dlg) return;   // the close event comes late: another one may be open by then
    open = null;
    turn++;
    window.removeEventListener('popstate', shut);
    window.removeEventListener('hashchange', shut);
    if (dlg.open) dlg.close();
    dlg.remove();
    audio.stop();
    if (from && from.isConnected) from.focus({ preventScroll: true });
  }
  const mineOnTop = () => pushed && !!(history.state && history.state[KEY]);
  const requestClose = () => {
    if (leaving) return;
    if (mineOnTop()) { leaving = true; history.back(); return; }   // popstate shuts it
    shut();
  };
  close.addEventListener('click', requestClose);
  dlg.addEventListener('cancel', ev => { ev.preventDefault(); requestClose(); });
  dlg.addEventListener('close', () => { if (open === dlg) { const back = mineOnTop(); shut(); if (back && !leaving) history.back(); } });   // closed by the browser itself
  dlg.addEventListener('keydown', ev => ev.stopPropagation());   // no key of the step behind it (Enter: Continue)
  open = dlg;
  dlg.showModal();
  try { history.pushState({ ...(history.state || {}), [KEY]: true }, ''); pushed = true; } catch { pushed = false; }
  window.addEventListener('popstate', shut);
  window.addEventListener('hashchange', shut);
  close.focus();
}
