// ui/letters.js: the Letters screen, #/letters (task E11; SPECS S10 "Letters screen", "Unlocking";
// DESIGN 7 "Letter grid cell", "Letter card").
//
//   render(el, route) -> cleanup
//   lessonHeading(id, lessons) -> "Letters 3" (course order in `lessons`, letters.json order; S27 D)
//
// S35 (UX-24): "Next: Letters 2" with Start first; then the letters met, by lesson; then folds, closed:
// "Letters to come", "All letter lessons" (done / open / locked; states from home.pathModel; open and
// done ones link to #/letters/<lessonId>) and "How to read the sound marks" (moved here from
// onboarding; #/letters?view=marks opens it). Downloads are in Settings only.
// Grid: letters in teaching order (letters in no lesson last, under "More letters"). A letter not in
// `taught` (progress.letters[id].seen; all letters with settings.reads) is greyed but still plays. Tapping
// a cell plays the letter and opens its letter card under that group. Telugu goes in only through
// teNode; signs sit on their carrier.
// S27 E: a card has one write action,
// "Practise writing", only when the letter is taught; the inline panel pushes a history entry so
// Back closes it. Example words: a course word the learner can read is preferred ("From your lessons").

import * as store from '../store.js';
import * as content from '../content.js';
import * as audio from '../audio.js';
import { teNode } from './te.js';
import { emptyKolam } from './kolam.js';
import { pathModel } from './home.js';
import { h, icon, ensureStyles, makeCtx, audioMsg, playWithMsg, audioButtons } from '../ex/common.js';
import { letterCard, shownGlyph, letterStyles } from '../ex/letter.js';
import { mountDraw, drawStyles } from './draw.js';
import { strokeEntryOk } from '../exgen.js';
import { fold, sheetReady } from './one-play.js';
import { compareButton, partnerOf } from './compare-button.js';   // S46 A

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

// ---- "How to read the sound marks" (S35: moved from onboarding) ----

/** English meanings for the examples, from the built units. */
function meanings(units) {
  const out = new Map();
  for (const u of units) for (const it of (u && u.items) || []) if (it && it.te && it.en && !out.has(it.te)) out.set(it.te, it.en);
  return out;
}

async function fillMarks(body, cx, enOf) {
  let rows;
  try { rows = await content.loadOnboard(); } catch { rows = null; }
  if (!Array.isArray(rows) || !rows.length) {
    body.replaceChildren(h('p', { class: 'lm-text', role: 'alert', text: 'The examples could not be loaded. Try again when you are online.' }));
    return;
  }
  const list = h('ul', { class: 'lm-list' }, rows.map((r, i) => h('li', { class: 'lm-row', 'data-row': String(i) },
    h('p', { class: 'lm-mark rom', text: r.mark }),
    h('p', { class: 'lm-text', text: r.text }),
    h('div', { class: 'lm-example' },
      audioButtons(r, cx, { one: true, label: `Play ${enOf.get(r.te) || 'example'}` }),
      h('div', { class: 'lm-stack' },
        teNode(r.te, { class: 'te-md' }),
        r.rom ? h('span', { class: 'rom', text: r.rom }) : null,
        enOf.get(r.te) ? h('span', { class: 'lm-en', text: enOf.get(r.te) }) : null)))));
  // walk N2: ñ (as in mañchidi) is explained where the marks are
  const nasal = rows.some(r => /ñ/.test(r.rom || ''))
    ? h('p', { class: 'lm-text', 'data-nasal': '', text: 'ñ, as in mañchidi, is the n of “pinch”: an n said just before ch or j.' }) : null;
  body.replaceChildren(...[list, nasal].filter(Boolean));
}

export async function render(el, route) {
  ensureStyles();
  letterStyles();
  await sheetReady('fold.css');
  let letters;
  try {
    letters = await content.loadLetters();
  } catch (e) {
    if (e && e.load) throw e;   // S37: the file did not arrive; main.js shows the shared view with "Try again"
    letters = null;
  }
  const page = h('section', { class: 'letters' }, h('h1', { class: 'screen-title', text: 'Letters' }));
  if (!letters || !Array.isArray(letters.letters) || !letters.letters.length) {
    page.append(h('div', { class: 'state-empty' }, emptyKolam('letters'), h('p', { text: 'The letters are not in the app yet.' }),
      h('a', { class: 'btn btn-main', href: '#/', text: 'Go to Learn' })));
    el.replaceChildren(page);
    return () => {};
  }
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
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
  const examples = courseExamples(units, lessons);

  // groups in teaching order
  const placed = new Set();
  const groups = [];
  for (const ls of lessons) {
    const ls2 = (ls.letters || []).map(id => byId.get(id)).filter(l => l && !placed.has(l.id));
    ls2.forEach(l => placed.add(l.id));
    if (ls2.length) {
      groups.push({ id: ls.id, heading: lessonHeading(ls.id, lessons) || String(ls.id), letters: ls2,
        later: !ls2.some(l => taught.has(l.id)) });
    }
  }
  // design 1 #7c / S27 D: the letter lesson that teaches each letter ("Letters 4", course order)
  const teachIn = new Map();
  for (const ls of lessons) {
    const name = lessonHeading(ls.id, lessons);
    for (const id of ls.letters || []) if (name && !teachIn.has(id)) teachIn.set(id, name);
  }
  const rest = all.filter(l => !placed.has(l.id));
  if (rest.length) groups.push({ id: 'more', heading: 'More letters', letters: rest, later: !rest.some(l => taught.has(l.id)) });

  // S16: the inline writing panel on a letter with stroke data
  // S37: the stroke file (224 KB) is fetched when the first taught letter's card opens, not with the screen
  let strokes = null, strokesP = null;
  const strokesReady = () => (strokesP = strokesP || content.loadStrokes().then(
    s => { strokes = s && s.letters && typeof s.letters === 'object' ? s : null; },
    () => { strokes = null; strokesP = null; }));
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
        const show = () => { try { slot.scrollIntoView({ block: 'nearest', behavior: reduce ? 'instant' : 'smooth' }); } catch { /* ignore */ } };
        show();
        // S45: opened right after it was closed, the browser may put the page back where it was before (the step back in
        // the history) and stop this scroll: once more then, unless the learner has moved on themself
        let own = false;
        const mine = () => { own = true; }, on = ['pointerdown', 'wheel', 'touchmove', 'keydown'];
        for (const t of on) window.addEventListener(t, mine, { passive: true, capture: true });
        setTimeout(() => {
          for (const t of on) window.removeEventListener(t, mine, { capture: true });
          if (!own && slot.isConnected && slot.querySelector('[data-waiting]')) show();
        }, 700);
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
  const laterBox = h('div', { class: 'lg-groups' });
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
        // S46 A: beside its sound, with a letter that is taught too
        const cmp = on ? compareButton(l, byId.get(partnerOf(l.id, taught)), cx) : null;
        if (cmp) card.querySelector('.lc-row').append(cmp);
        if (shown.example && shown.example.course) {
          const cap = card.querySelector('.lc-example .caption');
          if (cap) cap.textContent = 'From your lessons';
          const ex = card.querySelector('.lc-example');
          if (ex) ex.dataset.course = '';
        }
        const wrap = h('div', { class: 'lg-card-wrap' }, ...[note, card, close].filter(Boolean));
        slot.replaceChildren(wrap);
        const see = () => { try { wrap.scrollIntoView({ block: 'nearest', behavior: 'instant' }); } catch { /* ignore */ } };
        see();
        if (on) strokesReady().then(() => { if (card.isConnected) { addWrite(card, l); see(); } });
      });
      return b;
    });
    const section = h('section', { class: 'lg-group', 'data-group': g.id },
      h('h3', { class: 'lg-heading', text: g.heading }),
      h('div', { class: 'lg-grid' }, cells),
      msg, slot);
    if (g.later) { laterBox.append(section); laterCount += g.letters.length; } else gridBox.append(section);
  }

  const rows = model.letterLessons.map(x => {
    const name = lessonHeading(x.id, lessons) || x.id;
    const kids = [h('span', { class: 'll-name', text: name }), h('span', { class: 'll-state', text: x.state === 'locked' && x.reason ? x.reason : (STATE_TEXT[x.state] || '') })];
    return h('li', {}, x.state === 'locked'
      ? h('div', { class: 'll-row', 'data-lesson': x.id, 'data-state': x.state, 'aria-disabled': 'true' }, kids)
      : h('a', { class: 'll-row', 'data-lesson': x.id, 'data-state': x.state, href: x.href }, kids));
  });

  // S35: the next lesson first, with its letters. Someone who reads Telugu gets no "next": all are open to them.
  const nextUp = settings.reads ? null : model.letterLessons.find(x => x.state === 'open');
  const nextName = nextUp && (lessonHeading(nextUp.id, lessons) || nextUp.id);
  const nextCard = nextUp ? h('section', { class: 'lt-next', 'data-next': nextUp.id, 'aria-labelledby': 'lt-next-h' },
    h('div', { class: 'lt-next-text' },
      h('h2', { class: 'lt-next-title', id: 'lt-next-h', text: `Next: ${nextName}` }),
      h('p', { class: 'lt-next-letters' }, nextUp.letters.map(id => byId.get(id)).filter(Boolean).map(l => teNode(shownGlyph(l), { class: 'te-lg' })))),
    h('a', { class: 'btn btn-main lt-start', href: nextUp.href, 'aria-label': `Start ${nextName}`, text: 'Start' })) : null;

  const wantMarks = !!(route && route.query && route.query.view === 'marks');
  const marks = fold({ title: 'How to read the sound marks', cls: 'lt-marks', id: 'lt-marks',
    onOpen: body => fillMarks(body, makeCtx({}), meanings(units)) });
  const met = gridBox.childElementCount
    ? h('section', { class: 'lt-met' }, h('h2', { class: 'lt-h', text: settings.reads ? 'All letters' : 'Letters you have met' }), gridBox) : null;
  const later = laterCount ? fold({ title: 'Letters to come', note: String(laterCount), cls: 'lg-later' }, laterBox) : null;
  // S44 D1: a wide window has the room, so the letters to come are open there from the start
  if (later && typeof matchMedia === 'function' && matchMedia('(min-width: 768px) and (min-width: 48em) and (min-height: 600px)').matches) later.setOpen(true);
  page.append(...[nextCard, met, h('div', { class: 'lt-folds' },
    later,
    rows.length ? fold({ title: 'All letter lessons', note: String(rows.length), cls: 'll' }, h('ul', { class: 'll-list' }, rows)) : null,
    marks)].filter(Boolean));
  el.replaceChildren(page);
  if (wantMarks) {
    marks.setOpen(true);
    // scrolled once its rows are there (before that the page may be too short to scroll)
    marks.filled.then(() => {
      if (!marks.isConnected) return;
      marks.scrollIntoView({ block: 'start', behavior: 'instant' });
      marks.button.focus({ preventScroll: true });
    });
  }
  return () => {
    window.removeEventListener('popstate', onPop);
    panelClose = null;
    stopDraw(); audio.stop();
  };
}
