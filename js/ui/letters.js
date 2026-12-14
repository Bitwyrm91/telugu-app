// ui/letters.js: the Letters screen, #/letters (task E11; SPECS S10 "Letters screen", "Unlocking";
// DESIGN 7 "Letter grid cell", "Letter card").
//
//   render(el, route) -> cleanup
//   lessonHeading(id, lessons) -> "Letters 3" (course order in `lessons`, letters.json order; S27 D)
//
// Grid: every letter of letters.json, in teaching order (letter lessons in order, each lesson's
// letters in order; letters in no lesson last, under "More letters"). A letter not in `taught`
// (progress.letters[id].seen; all letters with settings.reads) is greyed but still plays. Tapping
// a cell plays the letter and opens its letter card under that group. Below: every letter lesson
// with its state (done / open / locked; states from home.pathModel), open and done ones link to
// #/letters/<lessonId>. Telugu goes in only through teNode; signs sit on their carrier.
// S27 E: groups and lessons past the built units (nothing taught or open in them) fold behind
// "Show later letters (n)" / "Show later lessons (n)", closed. A card has one write action,
// "Practise writing", only when the letter is taught; the inline panel pushes a history entry so
// Back closes it. Example words: a course word the learner can read is preferred ("From your lessons").

import * as store from '../store.js';
import * as content from '../content.js';
import * as audio from '../audio.js';
import { teNode } from './te.js';
import { pathModel } from './home.js';
import { h, icon, ensureStyles, makeCtx, audioMsg, playWithMsg } from '../ex/common.js';
import { letterCard, shownGlyph, letterStyles } from '../ex/letter.js';
import { mountDraw, drawStyles } from './draw.js';
import { strokeEntryOk } from '../exgen.js';
import { downloadRow } from './download.js';

// lessonHeading lives in home.js (S28) so lesson.js can name a letters lesson without loading this
// screen, whose stroke panel (draw.js) pulls in the writing modules; re-exported here unchanged.
import { lessonHeading } from './home.js';
export { lessonHeading };

const STATE_TEXT = { done: 'Done', open: 'Open', locked: 'Locked' };

// S27 E (walk N8): a course word made only of letters taught by this letter's lesson (or before),
// containing the letter itself, is the preferred example.
function courseExamples(units, lessons) {
  const known = new Set();
  const out = new Map();
  const words = [];
  for (const u of units) for (const it of (u && u.items) || []) {
    if (!it || it.kind !== 'word' || !it.te || !Array.isArray(it.units) || !it.units.length) continue;
    const needs = it.units.flatMap(x => (x && Array.isArray(x.needs) ? x.needs : ['?']));
    words.push({ it, needs });
  }
  words.sort((a, b) => a.it.te.length - b.it.te.length);
  for (const ls of lessons) {
    for (const id of ls.letters || []) known.add(id);
    for (const id of ls.letters || []) {
      if (out.has(id)) continue;
      const w = words.find(x => x.needs.includes(id) && x.needs.every(n => known.has(n)));
      if (w) out.set(id, { te: w.it.te, en: w.it.en, rom: w.it.rom, audio: w.it.audio || {}, confidence: w.it.confidence, course: true });
    }
  }
  return out;
}

export async function render(el) {
  ensureStyles();
  letterStyles();
  let letters;
  try {
    letters = await content.loadLetters();
  } catch {
    letters = null;
  }
  const page = h('section', { class: 'letters' }, h('h1', { class: 'screen-title', text: 'Letters' }));
  if (!letters || !Array.isArray(letters.letters) || !letters.letters.length) {
    page.append(h('div', { class: 'state-empty' }, h('p', { text: 'The letters are not in the app yet.' })));
    el.replaceChildren(page);
    return () => {};
  }
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  // F7 (S12): "Download audio (n MB)" for every letter clip, under the title
  {
    const row = index ? downloadRow('letters', index.letters && index.letters.audio) : null;
    if (row) page.querySelector('.screen-title').after(row);
  }
  const built = new Set(((index && index.units) || []).map(u => u.id));
  const units = await Promise.all(((index && index.units) || []).map(u => content.loadUnit(u.id).catch(() => null)));

  const settings = store.get('settings') || {};
  const progress = store.get('progress') || {};
  const all = letters.letters;
  const byId = new Map(all.map(l => [l.id, l]));
  const cx = makeCtx({ settings, carrier: letters.carrier });
  const taught = settings.reads ? new Set(all.map(l => l.id)) : cx.taught;
  let lessons = letters.lessons || [];
  if (!Array.isArray(lessons)) lessons = Object.entries(lessons).map(([id, v]) => ({ id, ...v }));
  const model = pathModel(null, { ...letters, lessons }, progress, settings);
  const stateOf = new Map(model.letterLessons.map(x => [x.id, x.state]));
  const unitOf = ls => ls.unit || String(ls.id).split('.')[0];
  const later = ls => !built.has(unitOf(ls)) && stateOf.get(ls.id) === 'locked';
  const examples = courseExamples(units, lessons);

  // groups in teaching order
  const placed = new Set();
  const groups = [];
  for (const ls of lessons) {
    const ls2 = (ls.letters || []).map(id => byId.get(id)).filter(l => l && !placed.has(l.id));
    ls2.forEach(l => placed.add(l.id));
    if (ls2.length) {
      groups.push({ id: ls.id, heading: lessonHeading(ls.id, lessons) || String(ls.id), letters: ls2,
        later: later(ls) && !ls2.some(l => taught.has(l.id)) });
    }
  }
  // design 1 #7c / S27 D: the letter lesson that teaches each letter ("Letters 4", course order)
  const teachIn = new Map();
  for (const ls of lessons) {
    const name = lessonHeading(ls.id, lessons);
    for (const id of ls.letters || []) if (name && !teachIn.has(id)) teachIn.set(id, name);
  }
  const rest = all.filter(l => !placed.has(l.id));
  if (rest.length) groups.push({ id: 'more', heading: 'More letters', letters: rest, later: groups.some(g => g.later) });

  // S16: the inline writing panel on a letter with stroke data
  let strokes = null;
  try {
    const s = await content.loadStrokes();
    strokes = s && s.letters && typeof s.letters === 'object' ? s : null;
  } catch { strokes = null; }
  let drawM = null;
  let panelClose = null;   // closes the open panel (S27 E: Back does this)
  const stopDraw = () => { if (drawM) { drawM.destroy(); drawM = null; } };
  const PANEL_KEY = 'lettersPanel';
  const onPop = () => {
    if (panelClose && !(history.state && history.state[PANEL_KEY])) { const c = panelClose; panelClose = null; c(false); }
  };
  window.addEventListener('popstate', onPop);

  // S27 E: one write action. Taught + stroke data: "Practise writing" opens the panel on the card.
  // Taught without stroke data: "Practise writing" links to the writing ladder. Not taught: none.
  function addWrite(card, l) {
    const rec = strokes && strokes.letters[l.id];
    if (!strokeEntryOk(rec)) {
      const a = h('a', { class: 'btn btn-secondary lc-practise', href: '#/write/' + encodeURIComponent(l.id), text: 'Practise writing' });
      const row = card.querySelector('.lc-row');
      if (row) row.after(a); else card.append(a);
      return;
    }
    drawStyles();
    // R8: the button controls the panel; the panel is a labelled group; Escape closes it
    const slotId = `lc-draw-${String(l.id).replace(/[^\w-]/g, '_')}`;
    const btn = h('button', { type: 'button', class: 'btn btn-secondary lc-write', 'aria-expanded': 'false',
      'aria-controls': slotId, text: 'Practise writing' });
    const slot = h('div', { class: 'lc-draw-slot', id: slotId, role: 'group', 'aria-live': 'off', 'aria-label': `Practise writing ${l.rom || l.id}` });   // off: the panel has its own live line
    const shut = (popHistory = true) => {
      stopDraw();
      slot.replaceChildren();
      btn.setAttribute('aria-expanded', 'false');
      panelClose = null;
      if (popHistory && history.state && history.state[PANEL_KEY]) history.back();
      if (btn.isConnected) { try { btn.focus({ preventScroll: true }); } catch { /* ignore */ } }
    };
    slot.addEventListener('keydown', e => {
      if (e.key === 'Escape' && slot.firstChild) { e.preventDefault(); e.stopPropagation(); shut(); }
    });
    btn.addEventListener('keydown', e => {
      if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') { e.preventDefault(); e.stopPropagation(); shut(); }
    });
    btn.addEventListener('click', () => {
      if (btn.getAttribute('aria-expanded') === 'true') { shut(); return; }
      if (panelClose) { const c = panelClose; panelClose = null; c(); }
      stopDraw();
      btn.setAttribute('aria-expanded', 'true');
      try { history.pushState({ ...(history.state || {}), [PANEL_KEY]: l.id }, ''); } catch { /* ignore */ }
      panelClose = shut;
      // R5: the panel comes into view; the watch starts once the box is 60 % visible
      drawM = mountDraw(slot, l.id, { data: strokes, letter: l, onDone: () => shut(), waitVisible: true });
      drawM.ready.then(ok => {
        if (!ok || !slot.isConnected) return;
        let reduce = false;
        try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* ignore */ }
        try { slot.scrollIntoView({ block: 'nearest', behavior: reduce ? 'instant' : 'smooth' }); } catch { /* ignore */ }
      });
    });
    const row = card.querySelector('.lc-row');
    if (row) row.after(btn, slot); else card.append(btn, slot);
  }
  const closePanel = () => { if (panelClose) { const c = panelClose; panelClose = null; c(); } };

  // S27 E: the example word: a course word when one fits; otherwise the content's own, labelled "Example"
  function withExample(l) {
    const own = l.example && l.example.te ? l.example : null;
    if (!own) return l;
    const words = new Set(units.flatMap(u => ((u && u.items) || []).map(it => it && it.te)));
    if (words.has(own.te)) return { ...l, example: { ...own, course: true } };
    const pick = examples.get(l.id);
    return pick ? { ...l, example: pick } : l;
  }

  let openCell = null;
  const gridBox = h('div', { class: 'lg-groups' });
  const laterBox = h('div', { class: 'lg-later', id: 'lg-later', hidden: true });
  let laterCount = 0;
  for (const g of groups) {
    const slot = h('div', { class: 'lg-card-slot', 'aria-live': 'polite' });
    const msg = audioMsg(); // Q3c S2: a cell's clip that won't play says so, under the grid
    const cells = g.letters.map(l => {
      const on = taught.has(l.id);
      const b = h('button', { type: 'button', class: 'lg-cell', 'data-letter': l.id, 'data-taught': String(on),
        'aria-expanded': 'false', 'aria-label': `${l.rom || l.id}${on ? '' : ', not taught yet'}` },
        teNode(shownGlyph(l), { class: 'te-xl' }),
        h('span', { class: 'lg-rom', text: l.rom || '' }));
      b.addEventListener('click', () => {
        playWithMsg(l, cx, msg);
        if (openCell === b) {
          b.setAttribute('aria-expanded', 'false');
          closePanel(); stopDraw(); slot.replaceChildren();
          openCell = null;
          return;
        }
        if (openCell) {
          openCell.setAttribute('aria-expanded', 'false');
          const old = openCell.closest('.lg-group').querySelector('.lg-card-slot');
          closePanel(); stopDraw(); if (old) old.replaceChildren();
        }
        openCell = b;
        b.setAttribute('aria-expanded', 'true');
        // design 1 #7c: a letter not taught yet says where it is taught, above its card
        const where = teachIn.get(l.id);
        const note = on ? null : h('p', { class: 'lg-locked-note',
          text: where ? `Taught in ${where}.` : 'Taught in a later lesson.' });
        // design 3 #11: the open card has its own close button and comes into view
        const close = h('button', { type: 'button', class: 'lg-card-close', 'aria-label': 'Close' }, icon('cross'));
        close.addEventListener('click', () => {
          b.setAttribute('aria-expanded', 'false');
          closePanel(); stopDraw(); slot.replaceChildren();
          openCell = null;
          try { b.focus({ preventScroll: true }); } catch { /* ignore */ }
        });
        const shown = withExample(l);
        const card = letterCard(shown, cx);
        if (shown.example && shown.example.course) {
          const cap = card.querySelector('.lc-example .caption');
          if (cap) cap.textContent = 'From your lessons';
          const ex = card.querySelector('.lc-example');
          if (ex) ex.dataset.course = '';
        }
        if (on) addWrite(card, l);
        const wrap = h('div', { class: 'lg-card-wrap' }, ...[note, card, close].filter(Boolean));
        slot.replaceChildren(wrap);
        try { wrap.scrollIntoView({ block: 'nearest', behavior: 'instant' }); } catch { /* ignore */ }
      });
      return b;
    });
    const section = h('section', { class: 'lg-group', 'data-group': g.id },
      h('h2', { class: 'lg-heading', text: g.heading }),
      h('div', { class: 'lg-grid' }, cells),
      msg, slot);
    if (g.later) { laterBox.append(section); laterCount += g.letters.length; } else gridBox.append(section);
  }
  if (laterCount) {
    const btn = h('button', { type: 'button', class: 'btn btn-quiet lg-later-toggle', 'aria-expanded': 'false', 'aria-controls': 'lg-later',
      text: `Show later letters (${laterCount})` });
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      laterBox.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? 'Hide later letters' : `Show later letters (${laterCount})`;
    });
    gridBox.append(btn, laterBox);
  }

  const rows = model.letterLessons.map((x, i) => {
    const name = lessonHeading(x.id, lessons) || x.id;
    const kids = [h('span', { class: 'll-name', text: name }), h('span', { class: 'll-state', text: x.state === 'locked' && x.reason ? x.reason : (STATE_TEXT[x.state] || '') })];
    const row = x.state === 'locked'
      ? h('div', { class: 'll-row', 'data-lesson': x.id, 'data-state': x.state, 'aria-disabled': 'true' }, kids)
      : h('a', { class: 'll-row', 'data-lesson': x.id, 'data-state': x.state, href: x.href }, kids);
    return h('li', { 'data-later': later(lessons[i]) ? '' : null }, row);
  });
  // S27 E: lessons past the built units (locked) fold behind "Show later lessons (n)", in place
  const list = h('ul', { class: 'll-list' }, rows);
  let more = null;
  const hiddenRows = rows.filter(r => r.hasAttribute('data-later'));
  hiddenRows.forEach(r => { r.hidden = true; });
  if (hiddenRows.length) {
    more = h('button', { type: 'button', class: 'btn btn-quiet ll-more', 'aria-expanded': 'false', text: `Show later lessons (${hiddenRows.length})` });
    more.addEventListener('click', () => {
      hiddenRows.forEach(r => { r.hidden = false; });
      more.remove();
      const first = hiddenRows[0].querySelector('.ll-row');
      if (first) { first.setAttribute('tabindex', '-1'); try { first.focus({ preventScroll: true }); } catch { /* ignore */ } }
    });
  }

  page.append(gridBox,
    h('section', { class: 'll' }, h('h2', { class: 'lg-heading', text: 'Letter lessons' }), list, more));
  el.replaceChildren(page);
  return () => {
    window.removeEventListener('popstate', onPop);
    panelClose = null;
    stopDraw(); audio.stop();
  };
}
