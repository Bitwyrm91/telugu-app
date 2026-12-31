// write/ladder.js: the stage runner for one target (SPECS S17 "Stages", S18).
//
//   describe(id, lettersJson, strokesJson, words?) -> item | null
//     item {id, text, carrier, display, rom, letter (audio), entry (stroke data or null), syllable, word?, cluster?}
//     cluster (S19): {base, sub, ids} for a conjunct (type 'cluster'): Trace first, no Watch, graded with
//     its look-alikes and the "base letter alone" check (write/targets.js)
//     words: Map 'W:<item id>' -> {item, units} (write/word.js wordList) for word ids
//   mountLadder(root, item, opts) -> {ready, destroy()}
//     opts.from      first stage (default: the stored stage; syllables and words start at Copy)
//     opts.to        last stage (default: topStage(item): 4; 5 for a word with audio)
//     opts.record    false: nothing is stored (default true)
//     opts.rivals    look-alike items ([item]) for the rival check
//     opts.onStage(i, outcome, res)  after each stage: outcome 'pass' | 'skip'
//     opts.onFinish({passed, skipped}) after the last stage
//     opts.inLesson  the lesson step: no "Next" after the last stage (the step's Continue goes on)
//     opts.onSkip({passed, skipped})  S25 G6: "Skip" ends the item's turn with no stage change (default: onFinish)
//     opts.close     a node for the header row (the close button), S25 B2
//     opts.ctx       {taught, settings} (ex/common.js makeCtx): look-alikes are named only when met (S25 D6)
//     opts.conf      false: no "unverified" line (the host says it once on its own)
//     opts.seeIt     false: no "See it" step before a joined letter's Trace (S25 G4)
//   newSession()     S25 D6: a new practice session (the difference sheet opens by itself again)
//   topStage(item) -> 4 | 5   S22: a word with audio has a last stage, Listen (5): dictation after Recall
//   memoryStage(key) -> bool  Recall and Listen: written from memory (no model until a pass or a fail)
// S22 Listen: the word's audio plays (the learner's voice and slow settings; on its own only after the page has
// had a user gesture, else from the Play button), Replay, the meaning behind "Show meaning"; graded as Recall.
// Test hooks on [data-ladder]: data-stage (watch|trace|fade|copy|recall|listen|done), data-fails, data-played
// (sounds started), data-meaning (Listen: shown after "Show meaning"),
// data-result (pass|fail while shown), data-stars, data-mode (seq for words: S25 C1, one syllable at a time
// everywhere), data-unit (seq: index), data-sheet (the difference sheet is open), data-showing (Show me),
// data-sound-failed;
// el.__ladder = {item, draw(strokes), check(), next(), graded(), pad(), diff()}.
//
// S18 feedback: Compare (the model over the ink, aligned as graded), Replay mine (the learner's strokes at
// their speed, over the model's stroke demo when there is stroke data), a start ring in Fade and Copy
// ("Hints", settings.writeHints), "I wrote it right" after a failed Recall, diagnostics (write/diag.js).

import { h, icon, makeCtx, romMode, confidenceMark } from '../ex/common.js';
import { noteNode } from '../ex/letter.js';
import { teNode } from '../ui/te.js';
import { mountDraw, drawStyles, confidenceKind } from '../ui/draw.js';
import { placePhrase, pairSentence, regionName } from './shape.js';
import { strokeEntryOk } from '../exgen.js';
import * as audio from '../audio.js';
import * as store from '../store.js';
import * as content from '../content.js';
import { gradeShape, fitCosts, nameLookAlike, otherLetter, strokesFit, SHAPE as SHAPE_CFG } from './shape.js';
import { syllableRivals, rivalIds } from './rivals.js';
import { isIrregular } from './signs.js';
import { isMine } from './mywords.js';
import { keepInk } from './week.js';
import { checkTargets, clusterParts, cellTargets, nearTargets, letterTargets, pairTargets, wholeLetters, sureName, CL } from './targets.js';
import * as wsound from './sounds.js';
import { getTarget, targetFor, fontReady, SIGN_TYPES, strokeFit, frameRivals, drawText, placement, inkBox } from './glyph.js';
import { mountPad, roundRect } from './pad.js';
import { gradeWord, fitFor, ordinal } from './word.js';
import * as prog from './progress.js';
import * as diag from './diag.js';

export const STAGE_NAMES = ['Watch', 'Trace', 'Fade', 'Copy', 'From memory', 'Listen'];
const KEYS = prog.STAGES;
const hasAudio = a => !!(a && (a.f || a.m || typeof a === 'string'));
export const SEE_NAME = 'How it joins';   // S39 S6: shown first for a joined letter, nothing is written
export const topStage = item => (item && item.word && item.word.item && hasAudio(item.word.item.audio) ? 5 : 4);
export const memoryStage = key => key === 'recall' || key === 'listen';
// the grader knows four stage settings: Listen is graded as Recall
const gradeKey = key => (key === 'listen' ? 'recall' : key);
/** S25 A4: what plays for an item (a letter, a word, a sign syllable through its sign letter), or null. */
export function soundOf(item, letters = null) {
  if (!item) return null;
  const s = item.letter || (item.word && item.word.item) || null;
  if (s) return hasAudio(s.audio) ? s : null;
  const L = item.letters || letters || [];
  return L.find(l => l && (l.say === item.text || l.glyph === item.text) && hasAudio(l.audio)) || null;
}
/** S25 E: the app's one wording for a clip that did not play (lessons use the same words). */
export const SOUND_FAILED = 'Audio could not play.';

/** S25 A4: play an item in the learner's voice setting; resolves false when it did not play, null without sound. */
export function playItem(item, letters = null) {
  const s = soundOf(item, letters);
  if (!s) return Promise.resolve(null);
  try { return Promise.resolve(audio.play(s, soundSettings())).then(ok => ok !== false, () => false); } catch { return Promise.resolve(false); }
}
const soundSettings = () => { try { const s = store.get('settings') || {}; return { voice: s.voice || 'f', slow: !!s.slow }; } catch { return { voice: 'f', slow: false }; } };
// nothing plays on its own before the page has had a user gesture (browsers block it; S17 sounds rule)
const mayAutoplay = () => { const u = typeof navigator !== 'undefined' ? navigator.userActivation : null; return !u || !!u.hasBeenActive; };
const AUTO_MS = 1200;
const FADE_AT = 0.6;   // S25 D5: the Fade model goes once this share of the letter's length is written
const FAILS_FOR_HELP = 3;
// design 3 #1: an align cost (shape.js scale: 0 on the centre-line, each term capped at 120) above which the ink
// fits the target so poorly that the message says "That does not look like X yet" (message only)
export const LOOK_POOR = 60;

/** design 2 #4 (SPECS S25 B3): the pad's side for a window height and a column width; 200-480 px (never wider
 *  than the column). PAD_CHROME is what the tallest writing screen (a letter lesson step: lesson bar, heading,
 *  ladder, target, instruction, tools, verdict, sticky bar) needs around the pad on a phone. */
export const PAD_CHROME = 470;
export function padSide(vh, colW, twoCol = false, chrome = twoCol ? 330 : PAD_CHROME) {
  const w = Math.max(0, Math.floor(colW));
  const room = Math.floor(vh - chrome);
  return Math.max(Math.min(200, w), Math.min(480, w, room));
}
/** design 5: a word's pad. A word needs more around the pad than a letter: WORD_ROWS for its longer target (Listen:
 *  Replay and the revealed spelling) and message, and STRIP_ROW for the syllable strip above the pad (S43 V2: 30 px
 *  cells, the strip's margin, the 8 px gap). Beside the pad the cells are 4 px apart (STRIP_GAP).
 *  The letter's side stays when all of that fits; otherwise the side left once those rows are reserved, or (on a
 *  short phone, when that would be below 200 px) the strip goes beside the pad in columns of 30 px cells and the pad
 *  takes the height left without the strip row; whichever gives the larger pad, 200 px at least. When neither
 *  reaches 200 px (a very narrow or zoomed window) the letter's side stays and what is below is scrolled into view.
 *  Returns {pad, side, rows, stripW}. */
export const WORD_ROWS = 32, STRIP_ROW = 44, STRIP_CELL = 30, STRIP_GAP = 4, STRIP_PAD_GAP = 8;
export function wordPad(vh, colW, n, chrome = PAD_CHROME, rowsPx = WORD_ROWS) {
  const w = Math.max(0, Math.floor(colW));
  const p0 = padSide(vh, w, false, chrome);
  const stackedRoom = Math.floor(vh - chrome - rowsPx - STRIP_ROW);
  if (p0 <= stackedRoom) return { pad: p0, side: false, rows: 0, stripW: 0 };
  const stacked = Math.min(480, w, stackedRoom);
  let side = 0, rows = 0, stripW = 0;
  let p = Math.min(480, w, Math.max(200, Math.floor(vh - chrome - rowsPx)));
  for (let k = 0; k < 4 && p >= 200; k++) {
    const r = Math.max(1, Math.floor((p + STRIP_GAP) / (STRIP_CELL + STRIP_GAP)));
    const cols = Math.ceil(Math.max(1, n) / r);
    const sw = cols * STRIP_CELL + (cols - 1) * STRIP_GAP;
    const maxP = w - STRIP_PAD_GAP - sw;
    if (p <= maxP) { side = p; rows = Math.min(r, Math.max(1, n)); stripW = sw; break; }
    p = maxP;
  }
  if (side >= 200 && side > stacked) return { pad: side, side: true, rows, stripW };
  if (stacked >= 200) return { pad: stacked, side: false, rows: 0, stripW: 0 };
  return { pad: p0, side: false, rows: 0, stripW: 0 };
}
export const TIGHT_PAD = 24;   // S21 item 3: target units around a subscript's own bounds in the panel

export function describe(id, L, S, W = null) {
  const letters = (L && L.letters) || [];
  const carrier = (L && L.carrier) || 'న';
  const w = /^W:(.+)$/.exec(String(id));
  if (w) {
    const x = W ? (typeof W.get === 'function' ? W.get(id) : W[id]) : null;
    if (!x || !x.item) return null;
    return { id, text: x.item.te, carrier: null, display: x.item.te, rom: x.item.rom || '', en: x.item.en || '',
      letter: null, entry: null, syllable: false, word: { units: x.units, item: x.item, letters } };
  }
  const m = /^S:([^+]+)\+(.+)$/.exec(String(id));
  if (m) {
    const b = L && L.built && L.built[m[1]] && L.built[m[1]][m[2]];
    if (!b) return null;
    return { id, text: b.te, carrier: null, display: b.te, rom: b.rom, letter: null, entry: null, syllable: true, parts: [m[1], m[2]], letters };
  }
  const letter = letters.find(l => l.id === id);
  if (!letter) return null;
  const t = targetFor(letter, carrier);
  const entry = S && S.letters && strokeEntryOk(S.letters[id]) ? S.letters[id] : null;
  const cluster = letter.type === 'cluster' ? clusterParts(letter.glyph, letters) : null;
  return { id, text: t.text, carrier: t.carrier, display: t.display, rom: letter.rom || id, letter, entry: cluster ? null : entry,
    syllable: false, sign: SIGN_TYPES.has(letter.type), cluster, letters };
}

/** design 3 #1: the romanization of a letter, joined letter or syllable made from the letters list (a consonant's
 *  rom ends in "a"; a virama drops it; a sign's rom is its carrier syllable, "nā", so its vowel replaces the "a";
 *  the anusvara adds "m"). Null when a part is unknown. */
export function composeRom(text, L) {
  let out = '';
  for (const ch of [...String(text || '')]) {
    if (ch === '్') { out = out.replace(/a$/, ''); continue; }
    const l = (L || []).find(x => x && (x.glyph === ch || String(x.glyph || '').replace(/^◌/, '') === ch));
    if (!l || !l.rom) return null;
    if (l.type === 'consonant' || l.type === 'vowel') out += l.rom;
    else if (l.id === 'anusvara') out += 'm';
    else if (l.type === 'sign') out = out.replace(/a$/, '') + l.rom.replace(/^n/, '');
    else return null;
  }
  return out || null;
}

/** The first stage an item can be at: words and syllables start at Copy, joined letters at Trace. */
export const firstStage = item => (item && (item.syllable || item.word) ? 3 : item && item.cluster ? 1 : 0);

function starSvg(on) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `wl-star${on ? ' is-on' : ''}`);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = '<path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" stroke-linejoin="round" stroke-width="1.6"/>';
  return s;
}
export function starsNode(n) {
  return h('span', { class: 'wl-stars', role: 'img', 'aria-label': `${n} of 3 stars` }, [1, 2, 3].map(i => starSvg(i <= n)));
}

export const hintsOn = () => { try { return (store.get('settings') || {}).writeHints !== false; } catch { return true; } };
function setHints(on) {
  try { const s = store.get('settings') || {}; s.writeHints = !!on; store.set('settings', s); } catch { /* banner */ }
}

const PRAISE = {
  3: 'Clean shape.',
  2: 'Right shape. A little neater next time.',
  1: 'It counts. Slow down for a neater shape.',
};

/** What a pass says, from the grade: the weakest of fit, coverage and size. */
function praise(res) {
  if (!res || !res.stars) return PRAISE[1];
  if (res.note) return `It counts. Next time ${res.note}.`;   // S45 F: a loop closed or open that should not be
  if (res.stars === 3) return PRAISE[3];
  const tips = [];
  if (res.R < 0.92) tips.push('reach every part of the letter');
  if (res.P < 0.92) tips.push('keep the ink on the letter');
  if (res.C < SHAPE_CFG.closeC) tips.push('stay nearer the middle of each line');   // S41 P6: right, but not a close match
  return tips.length ? `${res.stars === 2 ? 'Right shape' : 'It counts'}. Next time ${tips[0]}.` : PRAISE[res.stars];
}

const SEEN = new Set();       // S25 G4: joined letters met ("See it") in this page's life
const PAIRS_SHOWN = new Set(); // S25 D6: look-alike pairs whose sheet opened by itself in this session
/** S25 D6: a new practice session: each look-alike pair's sheet opens by itself again the first time. */
export function newSession() { PAIRS_SHOWN.clear(); }

let uid = 0;
export function mountLadder(root, item, opts = {}) {
  drawStyles();
  let alive = true;
  const stored = prog.getItem(item.id);
  const first = firstStage(item);
  const top = topStage(item);
  let stageI = Math.max(first, Math.min(top, opts.from ?? stored.stage));
  const to = Math.min(top, opts.to ?? top);
  if (stageI > to) stageI = to;
  const record = opts.record !== false;
  // S36 WRT-02: no pad without look-alikes: a caller that names none gets the letter's own list
  const itemRivals = opts.rivals || (item.word || item.syllable || item.cluster ? []
    : rivalIds(item.id, item.letters || opts.letters || []).map(id => describe(id, { letters: item.letters || opts.letters || [], carrier: 'న' }, null)).filter(Boolean));
  let passed = 0, skipped = 0;
  let fails = 0, timer = 0, sub = null, pad = null, graded = null, shownHelp = false, busy = false;
  let tools = null;          // the tools row's refresh function for the current pad stage
  let row = null;            // the buttons under the pad: writing, after a failed drawing, or during Show me
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); if (alive) fn(); }, ms); timers.add(t); return t; };

  const el = h('div', { class: 'wl', 'data-ladder': '', 'data-item': item.id });
  if (item.word) el.dataset.word = '';
  if (item.sign) el.dataset.sign = '';
  // S25 A3: the stages this context really runs, as numbered dots with names for assistive tech; only the
  // current one is printed in full ("Trace · step 2 of 5")
  // (a context that names its first stage shows from there; otherwise the item's whole ladder, passed stages
  // marked as past, so "From memory · step 5 of 5" stays true)
  const shownFrom = opts.from != null ? Math.min(stageI, Math.max(first, opts.from)) : first;
  const dots = h('ol', { class: 'wl-dots', 'aria-label': 'Stages' }, STAGE_NAMES.slice(0, top + 1).map((n, i) => {
    const li = h('li', { 'data-i': String(i) },
      h('span', { class: 'wl-dot', 'aria-hidden': 'true', text: String(i - shownFrom + 1) }), h('span', { class: 'wl-dot-name', text: n }));
    li.hidden = i < shownFrom || i > to;
    return li;
  }));
  const stageNow = h('p', { class: 'wl-stage-now', 'aria-hidden': 'true' });
  // S39 S7: beside the pad on a wide window: how the letter is made (hidden while it is to be remembered; write.css)
  const about = !opts.inLesson && item.letter && item.letter.shape_note ? noteNode('p', 'wl-about', item.letter.shape_note) : null;
  const top_ = h('div', { class: 'wl-top' }, opts.close || null, h('div', { class: 'wl-ladder' }, dots, stageNow));
  // S25 B1: the target head, one component on every stage (Telugu, romanization, meaning, speaker)
  const target = h('div', { class: 'wl-target' });
  const head = h('p', { class: 'wl-line', tabindex: '-1' });
  const live = h('p', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const body = h('div', { class: 'wl-body' });
  const actions = h('div', { class: 'wl-actions', role: 'group', 'aria-label': 'Writing box' });
  const padCol = h('div', { class: 'wl-padcol' }, body, actions);
  // S36 item 4: one slot above the pad holds the instruction or the message (two lines reserved), so a failed
  // drawing never makes the page longer
  const sayEl = h('p', { class: 'wl-say', tabindex: '-1' });
  const result = h('div', { class: 'wl-result', hidden: true });
  const diffOpen = h('button', { type: 'button', class: 'btn btn-secondary wl-diff-open', hidden: true, text: 'How they differ' });
  const help = h('div', { class: 'wl-help', hidden: true });
  const verdict = h('div', { class: 'wl-verdict' }, sayEl, result);
  const slot_ = h('div', { class: 'wl-slot' }, head, verdict);
  const toolRow = h('div', { class: 'wl-tools', role: 'group', 'aria-label': 'Writing help' });
  const confKind = item.entry ? confidenceKind(item.entry, item.id) : 'low';
  // S35: one small mark, no text label; a tap says what it means
  const conf = confidenceMark(confKind);
  const foot = h('div', { class: 'wl-foot' }, opts.conf === false || opts.inLesson ? null : conf, toolRow);
  // S25 D6: "How they differ" is a sheet over the screen (the lesson feedback sheet's look); "Got it" closes it
  const diffBox = h('div', { class: 'wl-sheet wl-diff', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `wl-diff-t-${++uid}` });
  const sheet = h('div', { class: 'wl-sheet-backdrop', hidden: true }, diffBox);
  if (!opts.close) top_.dataset.bare = '';
  el.append(...[top_, target, slot_, padCol, about, foot, sheet, live].filter(Boolean));
  root.replaceChildren(el);

  // the instruction line: plain text, set once per stage
  function instruct(text) {
    head.replaceChildren(...(Array.isArray(text) ? text : [text]));
    head.removeAttribute('data-hint');
  }
  // the verdict message (hint: a fail's message, data-hint)
  function say(text, hint = false, speak = false) {
    sayEl.replaceChildren(...(Array.isArray(text) ? text : [text]).filter(x => x !== null && x !== undefined));
    sayEl.toggleAttribute('data-hint', hint);
    slot_.toggleAttribute('data-said', !!sayEl.textContent);   // the message takes the instruction's place
    delete sayEl.dataset.look;
    const spoken = sayEl.textContent;
    live.textContent = '';
    if (!spoken || (sub && !speak)) return;   // the stroke panel speaks for itself (its own line and live region)
    const nodes = liveCopy(sayEl);
    later(() => { live.replaceChildren(...nodes); }, 30);
  }
  function speakLine() {
    const t = head.textContent;
    if (!t || sub) return;
    live.textContent = '';
    const nodes = liveCopy(head);
    later(() => { live.replaceChildren(...nodes); }, 30);
  }
  // S31 #6 (WCAG 3.1.2): the spoken copy keeps lang="te" on Telugu runs (same text as before; no buttons)
  function liveCopy(el) {
    const out = [];
    const walk = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out.push(c.textContent);
        else if (c.nodeType !== 1 || c.tagName === 'BUTTON') continue;
        else if (c.getAttribute('lang')) out.push(h('span', { lang: c.getAttribute('lang'), text: c.textContent }));
        else walk(c);
      }
    };
    walk(el);
    return out;
  }
  function btn(text, cls, onclick, extra = {}) {
    const b = h('button', { type: 'button', class: `btn ${cls}`, text, ...extra });
    b.addEventListener('click', onclick);
    return b;
  }
  function focus(n) { try { n.focus({ preventScroll: true }); } catch { /* ignore */ } }
  function setDots() {
    [...dots.children].forEach((d, i) => {
      d.toggleAttribute('data-on', i === stageI);
      d.toggleAttribute('data-past', i < stageI);
      if (i === stageI) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current');
    });
    const n = to - shownFrom + 1, k = Math.min(n, stageI - shownFrom + 1);
    dots.hidden = false;
    // S41 N6: one line on every step; where it cannot fit, the count goes (the dots above it say it) and the name stays
    stageNow.replaceChildren(...(stageI > to ? [] : [STAGE_NAMES[stageI], n > 1 ? h('span', { class: 'wl-stage-count', text: ` · step ${k} of ${n}` }) : ''].filter(Boolean)));
  }
  function setAttr() {
    const now = stageI > to || stageI > top ? 'done' : KEYS[stageI];
    if (el.dataset.stage !== now) el.dataset.stage = now;   // set again, it reads as a new step: write.js would scroll the message away
    el.dataset.fails = String(fails);
  }

  function teardown() {
    clearTimeout(timer);
    if (sub) { sub.destroy(); sub = null; }
    if (pad) { pad.destroy(); pad = null; }
    body.replaceChildren(); actions.replaceChildren(); toolRow.replaceChildren();
    result.hidden = true; result.replaceChildren(); help.hidden = true; help.replaceChildren(); showDiff(null);
    diffOpen.hidden = true; say('');
    const pl = slot_.querySelector('.draw-line');
    if (pl) pl.remove();
    el.removeAttribute('data-result'); el.removeAttribute('data-close'); el.removeAttribute('data-small'); el.removeAttribute('data-showing'); el.removeAttribute('data-stars'); el.removeAttribute('data-mode'); el.removeAttribute('data-unit');
    fails = 0; shownHelp = false; graded = null; tools = null; row = null;
    head.hidden = false;
  }

  // ---- S25 B1: the target head ----
  const cx = (() => { try { return makeCtx(opts.ctx || {}); } catch { return { settings: {}, taught: new Set(), item: () => null }; } })();
  let soundFail = null, soundMsg = null;
  function buildTarget(key) {
    const mem = memoryStage(key), listen = key === 'listen', word = item.word;
    const te = word
      ? h('div', { class: 'wl-target-te wl-word-te', lang: 'te' }, word.units.map((u, i) => {
        const n = teNode(u, { class: 'wl-unit' });
        n.dataset.u = String(i);
        return n;
      }))
      : h('div', { class: 'wl-target-te' }, teNode(item.display, { class: 'wl-glyph' }));
    if (key === 'copy') { te.classList.add('wl-copy-model'); if (word) te.classList.add('wl-copy-word'); }
    // Recall and Listen: the Telugu is the answer; it appears after the check
    if (mem) { te.classList.add('wl-reveal'); te.hidden = true; }
    const rm = romMode(item, cx);
    const rom = rm !== 'none' && item.rom ? h('span', { class: 'wl-rom rom', text: item.rom }) : null;
    if (rom && listen) rom.hidden = true;   // dictation: the spelling would give the answer away
    const en = word && item.en ? h('span', { class: 'wl-en', id: `wl-en-${++uid}`, text: `“${item.en}”` }) : null;
    let hear, meaning = null;
    const s = sound();
    if (listen) {
      // S22 dictation; S25 F6: Replay carries the speaker icon
      hear = h('button', { type: 'button', class: 'btn btn-secondary wl-hear wl-play' }, icon('play'), h('span', { text: mayAutoplay() ? 'Replay' : 'Play the word' }));
      hear.addEventListener('click', () => { playSound(); hear.lastChild.textContent = 'Replay'; });
      if (en) {
        en.hidden = true;
        meaning = btn('Show meaning', 'btn-quiet wl-meaning', () => showMeaning(), { 'aria-expanded': 'false', 'aria-controls': en.id });
      }
    } else if (s) {
      hear = h('button', { type: 'button', class: 'audio-btn wl-hear', 'aria-label': `Play ${word ? 'the word' : item.rom || 'the sound'}` }, icon('play'));
      hear.addEventListener('click', () => playSound());
    } else {
      hear = h('button', { type: 'button', class: 'audio-btn wl-hear wl-noaudio', disabled: true, 'aria-label': 'No audio yet' }, icon('noaudio'));
    }
    // S25 E: a sound that cannot play says so in words, next to its button; the app's one wording and its
    // message component (.audio-msg, as in lessons), filled only when a clip fails
    soundMsg = h('span', { class: 'audio-msg wl-sound-fail-text' });
    soundFail = h('div', { class: 'wl-sound-fail', hidden: true, role: 'group', 'aria-label': 'Sound' },
      soundMsg,
      btn('Try again', 'btn-quiet wl-sound-again', () => playSound()),
      listen && en ? btn('Show the meaning instead', 'btn-quiet wl-sound-meaning', () => showMeaning()) : null,
      listen ? btn('Skip this one', 'btn-quiet wl-sound-skip', () => skipItem()) : null);
    const words = h('div', { class: 'wl-target-words' }, rom, en, meaning);
    target.replaceChildren(te, h('div', { class: 'wl-target-row' }, hear, words), soundFail);
    target.className = `wl-target${mem ? ' wl-recall' : ''}${listen ? ' wl-listen' : ''}`;
    if (word) fitWord(te);
    later(headFit, 0);
  }
  // S44 A4: the romanization stands under the script. The speaker beside the script when both fit ("mid": the script in
  // the middle; "side": the two together in the middle), else under it with the words, as before ("long")
  function headFit() {
    const te = target.querySelector('.wl-target-te'), hear = target.querySelector('.wl-hear');
    if (!te || !hear || !target.clientWidth || target.classList.contains('wl-listen')) return;
    target.removeAttribute('data-head');
    const s = getComputedStyle(te), kids = [...te.children].map(c => c.getBoundingClientRect().width);
    const w = kids.reduce((a, b) => a + b, 0) + (parseFloat(s.columnGap) || 0) * Math.max(0, kids.length - 1);
    const room = target.clientWidth - w, b = hear.getBoundingClientRect().width + 12;
    target.dataset.head = room >= 2 * b ? 'mid' : room >= b ? 'side' : 'long';
    if (target.dataset.head === 'long' && item.word) fitWord(te);
    sizePad();
  }
  function showMeaning() {
    const en = target.querySelector('.wl-en'), sm = target.querySelector('.wl-meaning');
    if (en) en.hidden = false;
    if (sm) { sm.hidden = true; sm.setAttribute('aria-expanded', 'true'); }
    el.dataset.meaning = '';
  }
  function revealTarget() {
    const te = target.querySelector('.wl-reveal');
    if (te) te.hidden = false;
    const rom = target.querySelector('.wl-rom');
    if (rom) rom.hidden = false;
  }
  // a word's syllables wrap between syllables only; a long word steps its size down so the longest
  // syllable fits the column (S25 A2: no sideways scroll at 180 px). Design 3 (round-2 #21): a word that
  // fits on one line at 26 px or more is set on one line (no last syllable alone on a second line).
  function fitWord(te) {
    te.style.removeProperty('--wl-word-px');
    later(() => {
      const w = te.clientWidth;
      const kids = [...te.children];
      if (!w || !kids.length) return;
      const fs = parseFloat(getComputedStyle(kids[0]).fontSize) || 36;
      const gap = parseFloat(getComputedStyle(te).columnGap) || 0;
      const total = kids.reduce((s, c) => s + c.getBoundingClientRect().width, 0) + gap * (kids.length - 1);
      // padding, border and gaps keep their size; only the glyphs scale
      const fixed = kids.reduce((s, c) => { const k = getComputedStyle(c);
        return s + ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((a, p) => a + (parseFloat(k[p]) || 0), 0); }, 0)
        + gap * (kids.length - 1);
      const one = Math.floor(fs * (w - 2 - fixed) / Math.max(1, total - fixed));
      const widest = Math.max(...kids.map(c => c.scrollWidth || 0));
      if (total > w && one >= 26) te.style.setProperty('--wl-word-px', `${one}px`);
      else if (widest > w) te.style.setProperty('--wl-word-px', `${Math.max(18, Math.floor(fs * w / widest))}px`);
    }, 0);
  }

  // S20 "teach the difference": d = a grade's diff (shape.js diffInfo) plus pl, the target's placement.
  // Both glyphs drawn at the same size in the same frame, the differing region ringed on both, and the
  // plain sentence. null: hidden.
  let lastDiff = null;   // S21: the last panel's difference (tests: the ring boxes)
  function showDiff(d) {
    lastDiff = d || null;
    diffBox.replaceChildren();
    diffBox.hidden = !d;
    if (!d) { closeSheet(false); diffOpen.hidden = true; return; }
    const rpl = d.framed ? { ...d.pl, text: d.rival } : { ...placement(d.rival) };
    // the view: the marks and both glyphs as drawn (a wider look-alike can run past the target's frame)
    const v = [...d.view];
    for (const [pl, text] of [[d.pl, d.text], [rpl, d.rival]]) {
      try {
        const b = inkBox(pl, text), P = 24;
        v[0] = Math.min(v[0], b[0] - P); v[1] = Math.min(v[1], b[1] - P); v[2] = Math.max(v[2], b[2] + P); v[3] = Math.max(v[3], b[3] + P);
      } catch { /* font not ready: the marks' view */ }
    }
    // S20 review: the ring (shape.js ringBox: never the whole glyph) and its padding, wholly inside the view
    // S21 item 3: a joined letter's subscript (d.tight) gets a rounded box on its own bounds, small padding, one per glyph
    const shapeOf = b => {
      const [bx0, by0, bx1, by1] = b;
      if (d.tight) {
        const P = TIGHT_PAD;
        return { tight: true, x0: bx0 - P, y0: by0 - P, x1: bx1 + P, y1: by1 + P, r: 28,
          inside: p => p[0] >= bx0 - P && p[0] <= bx1 + P && p[1] >= by0 - P && p[1] <= by1 + P };
      }
      const R = Math.max(46, 0.1 * Math.max(v[2] - v[0], v[3] - v[1]));   // a small mark still gets a ring you can see
      const ecx = (bx0 + bx1) / 2, ecy = (by0 + by1) / 2, erx = (bx1 - bx0) / 2 + R, ery = (by1 - by0) / 2 + R;
      return { tight: false, ecx, ecy, erx, ery, x0: ecx - erx, y0: ecy - ery, x1: ecx + erx, y1: ecy + ery,
        inside: p => ((p[0] - ecx) / erx) ** 2 + ((p[1] - ecy) / ery) ** 2 <= 1 };
    };
    const ringT = shapeOf(d.ring || d.box), ringRv = shapeOf(d.tight && d.ringR ? d.ringR : (d.ring || d.box));
    const EP = 20;
    for (const g of [ringT, ringRv]) { v[0] = Math.min(v[0], g.x0 - EP); v[1] = Math.min(v[1], g.y0 - EP); v[2] = Math.max(v[2], g.x1 + EP); v[3] = Math.max(v[3], g.y1 + EP); }
    const [vx0, vy0, vx1, vy1] = v;
    const vw = vx1 - vx0, vh = vy1 - vy0;
    // S25 D6: figures 120 px or more on a phone; the rest of the letter plain, the part that differs heavy,
    // in the look-alike spot's own style (a double ring)
    const H = 132, W = Math.round(Math.max(120, Math.min(150, H * vw / vh)));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const col = (n, fb) => { try { return getComputedStyle(el).getPropertyValue(n).trim() || fb; } catch { return fb; } };
    const ink = col('--ink-2', '#574C44'), ring = col('--wl-spot', '#A86B00'), heavy = col('--ink', '#1F1A17');
    const fig = (text, pl, marks, cap, cls, g) => {
      const c = h('canvas', { class: 'wl-diff-glyph', width: String(Math.round(W * dpr)), height: String(Math.round(H * dpr)),
        role: 'img', 'aria-label': `${text}, the place where they differ ringed` });
      c.style.width = `${W}px`; c.style.height = `${H}px`;
      const ctx = c.getContext('2d');
      if (ctx) {
        // fit the whole view (a wide pair is capped at W: scale down rather than clip), centred
        const k = Math.min((H * dpr) / vh, (W * dpr) / vw);
        ctx.save();
        ctx.translate((W * dpr - vw * k) / 2 - vx0 * k, (H * dpr - vh * k) / 2 - vy0 * k);
        try { drawText(ctx, pl, k, ink, text); } catch { /* font not ready: the ring still shows */ }
        // the differing part heavy: the glyph again, clipped to the ring, in full ink
        ctx.save();
        ctx.beginPath();
        if (g.tight) roundRect(ctx, g.x0 * k, g.y0 * k, (g.x1 - g.x0) * k, (g.y1 - g.y0) * k, g.r * k);
        else ctx.ellipse(g.ecx * k, g.ecy * k, g.erx * k, g.ery * k, 0, 0, Math.PI * 2);
        ctx.clip();
        try { drawText(ctx, pl, k, heavy, text); } catch { /* font */ }
        ctx.fillStyle = heavy;
        for (const p of marks) if (g.inside(p)) { ctx.beginPath(); ctx.arc(p[0] * k, p[1] * k, 9 * k, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
        // the double ring (the pad's "differs" mark)
        ctx.strokeStyle = ring; ctx.lineWidth = 2 * dpr;
        for (const inset of [0, 5 * dpr]) {
          ctx.beginPath();
          if (g.tight) roundRect(ctx, g.x0 * k + inset, g.y0 * k + inset, (g.x1 - g.x0) * k - 2 * inset, (g.y1 - g.y0) * k - 2 * inset, g.r * k);
          else ctx.ellipse(g.ecx * k, g.ecy * k, Math.max(4, g.erx * k - inset), Math.max(4, g.ery * k - inset), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
      const L = item.letters || opts.letters || [];
      const lt = L.find(l => l && (l.glyph === text || l.say === text));
      const name = lt && lt.rom ? lt.rom : null;
      const play = lt && hasAudio(lt.audio) ? h('button', { type: 'button', class: 'audio-btn wl-diff-play', 'aria-label': `Play ${name || text}` }, icon('play')) : null;
      if (play) play.addEventListener('click', () => { try { audio.play(lt, soundSettings()); } catch { /* no sound */ } });
      return h('figure', { class: `wl-diff-fig ${cls}` }, c,
        h('figcaption', {}, ...[teNode(text, { class: 'te-md' }), name ? h('span', { class: 'wl-diff-name rom', text: name }) : null, play,
          h('span', { class: 'wl-diff-cap', text: cap })].filter(Boolean)));
    };
    const idOf = t => { const l = (item.letters || opts.letters || []).find(x => x && (x.glyph === t || x.say === t)); return l ? l.id : null; };
    const listed = pairSentence(idOf(d.text), idOf(d.rival));
    const titleId = diffBox.getAttribute('aria-labelledby');
    const got = btn('Got it', 'btn-main wl-diff-close', () => closeSheet(true));
    diffBox.append(
      h('h2', { class: 'wl-diff-title', id: titleId, text: 'How they differ' }),
      h('div', { class: 'wl-diff-pair' },
        fig(d.text, d.pl, d.own, 'Write this', 'wl-diff-t', ringT),
        fig(d.rival, rpl, d.other, 'Not this', 'wl-diff-r', ringRv)),
      h('p', { class: 'wl-diff-say', text: listed || d.sentence }),
      got);
  }
  let sheetReturn = null;
  function openSheet() {
    if (!lastDiff) return;
    sheet.hidden = false; diffBox.hidden = false;
    el.dataset.sheet = '';
    sheetReturn = document.activeElement;
    later(() => { const b = diffBox.querySelector('.wl-diff-close'); if (b) focus(b); }, 0);
  }
  function closeSheet(toPad) {
    if (sheet.hidden) return;
    sheet.hidden = true;
    delete el.dataset.sheet;
    if (lastDiff) diffOpen.hidden = false;
    if (toPad) {
      const cv = el.querySelector('[data-pad] canvas');
      focus(cv || sheetReturn || head);
    }
  }
  diffOpen.addEventListener('click', () => openSheet());
  sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(true); });
  sheet.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(true); }
    if (e.key === 'Tab') {   // focus stays in the sheet
      const f = [...diffBox.querySelectorAll('button')].filter(b => !b.disabled && !b.hidden);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      focus(f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]);
    }
  });

  // S25 A4: what the speaker plays: the letter, the word, or for a syllable the letter whose sound is that
  // syllable (a sign's "say": నా); null: no recording (the button says "No audio yet")
  function sound() { return soundOf(item, opts.letters); }
  let played = 0;
  function playSound() {
    const s = sound();
    if (!s) return;
    played += 1; el.dataset.played = String(played);
    if (soundFail) { soundFail.hidden = true; soundMsg.replaceChildren(); }
    const failed = () => {
      if (!alive) return;
      if (soundFail) {
        soundMsg.replaceChildren(h('span', { class: 'audio-msg-text', text: SOUND_FAILED }));
        soundFail.hidden = false;
      }
      el.dataset.soundFailed = '';
      later(() => { live.textContent = SOUND_FAILED; }, 30);
    };
    try {
      Promise.resolve(audio.play(s, soundSettings())).then(ok => { if (ok === false) failed(); }, failed);
    } catch { failed(); }
  }

  // ---- stages ----
  function start() {
    teardown();
    setDots(); setAttr();
    if (stageI > to) { finish(); return; }
    const key = KEYS[stageI];
    buildTarget(key);
    if ((key === 'trace' && item.cluster || item.syllable) && !seenIt()) { seeIt(); later(sizePad, 0); return; }
    if ((key === 'watch' || key === 'trace') && item.entry) strokeStage();
    else if (key === 'watch') watchPlain();
    else padStage(key);
    speakLine();
    sizePad();
    later(sizePad, 0);
  }

  // S25 G4: the first meeting with a joined letter: "See it" before Trace (the two letters, a plus, the
  // joined form, its sound and shape note); one line about joined letters the first time ever
  function seenIt() {
    if (opts.seeIt === false || SEEN.has(item.id)) return true;
    const r = prog.getItem(item.id);
    if (r.passes || r.fails || r.skips || r.last) return true;
    // S36 item 6: a sign is shown joining its letter once, the first time any syllable with it is written;
    // a syllable whose shape changes is always shown
    if (!item.syllable || isIrregular(item.id)) return false;
    const end = `+${item.parts[1]}`;
    return [...Object.keys(prog.allItems()), ...SEEN].some(id => id.startsWith('S:') && id.endsWith(end));
  }
  function seeIt() {
    el.dataset.stage = 'see';
    // S39 S6: this step only shows, so it has its own name; the numbered stages begin after it
    dots.hidden = true;
    stageNow.textContent = SEE_NAME;
    const syl = !!item.syllable, odd = syl && isIrregular(item.id);
    let firstEver = false;
    try { const s = store.get('writing') || {}; firstEver = !s.joinedIntro; } catch { firstEver = false; }
    const parts = (syl ? item.parts : item.cluster && item.cluster.ids || []).map(id => (item.letters || []).find(l => l.id === id)).filter(Boolean);
    instruct(parts.length < 2 ? 'Look at the joined letter.' : odd ? 'Together, the letter and the sign take a new shape.' : syl ? 'The letter and the sign become one syllable.'
      : 'The two letters on the left are written as the one on the right.');
    const sum = parts.length >= 2
      ? h('p', { class: 'wl-see-sum', lang: 'te' }, teNode(parts[0].glyph, { class: 'wl-see-te' }), h('span', { class: 'wl-see-op', 'aria-label': 'plus', text: '+' }),
        teNode(parts[1].glyph, { class: 'wl-see-te' }), h('span', { class: 'wl-see-op', 'aria-label': 'makes', text: '=' }), teNode(item.display, { class: 'wl-see-te wl-see-joined' }))
      : h('p', { class: 'wl-see-sum' }, teNode(item.display, { class: 'wl-see-te wl-see-joined' }));
    // in a lesson the card just before this step has said it
    const note = !opts.inLesson && item.letter && item.letter.shape_note ? noteNode('p', 'wl-note', item.letter.shape_note) : null;
    const intro = firstEver && !syl ? h('p', { class: 'wl-see-intro', text: 'Joined letters: when two consonants meet with no vowel between them, the second is written small, below or beside the first.' }) : null;
    body.append(h('div', { class: 'wl-see' }, intro, sum, note));
    const go = btn(`Next: ${STAGE_NAMES[stageI]}`, 'btn-main wl-next wl-see-next', () => {
      SEEN.add(item.id);
      if (record) prog.record(item.id, stageI, 'shown');
      if (!syl) try { const s = store.get('writing') || { items: {} }; s.joinedIntro = true; store.set('writing', s); } catch { /* banner */ }
      start(); focus(head);
    });
    actions.append(go);
    playSound();
    speakLine();
  }

  function finish() {
    el.dataset.stage = 'done';
    if (typeof opts.onFinish === 'function') opts.onFinish({ passed, skipped });
  }

  function stageDone(outcome, res = null, firstTry = true, override = false) {
    const st = stageI;
    if (record) prog.record(item.id, st, outcome, { q: res ? res.q : 0, firstTry, override, top });
    if (outcome === 'pass') passed += 1; else if (outcome === 'skip') skipped += 1;
    if (typeof opts.onStage === 'function') opts.onStage(st, outcome, res);
  }

  function nextBtn(primary = true) {
    const last = stageI >= to;
    if (last && opts.inLesson) return null;
    const b = btn(last ? (opts.lastLabel || 'Done') : `Next: ${STAGE_NAMES[stageI + 1]}`, `${primary ? 'btn-main' : 'btn-secondary'} wl-next`, () => { stageI += 1; start(); focus(head); });
    return b;
  }

  // Watch without stroke data: the big glyph, its sound, the shape note
  function watchPlain() {
    instruct(item.syllable ? 'Look at the syllable and listen. Then write it.' : `Look at the letter ${item.rom} and listen. Then write it.`);
    const note = item.letter && item.letter.shape_note ? noteNode('p', 'wl-note', item.letter.shape_note) : null;
    body.append(h('div', { class: 'wl-watch' }, h('div', { class: 'wl-watch-box' }, teNode(item.display, { class: 'te-xl wl-big' })), note));
    actions.append(btn('Next: Trace', 'btn-main wl-next', () => { stageDone('pass'); stageI += 1; start(); focus(head); }));
    playSound();
  }

  // Watch + Trace with stroke data: the S16 panel, per-stroke check
  function strokeStage() {
    const slot = h('div', { class: 'wl-draw' });
    body.append(slot);
    head.hidden = true;   // the panel has its own instruction line; one line, not two
    let traceFails = 0;
    sub = mountDraw(slot, item.id, {
      ladder: true, lineHost: slot_, letter: item.letter, data: opts.strokes ? opts.strokes : undefined,
      onStage: s => {
        if (s === 'trace' && stageI === 0) {
          if (record) prog.record(item.id, 0, 'pass');
          passed += 1;
          if (typeof opts.onStage === 'function') opts.onStage(0, 'pass', null);
          stageI = 1; setDots(); setAttr();
          if (stageI > to) { later(finish, 0); }
        }
      },
      onFail: () => {
        traceFails += 1; fails = traceFails; setAttr();
        if (traceFails >= FAILS_FOR_HELP && !shownHelp) offerHelp(() => {
          const panel = slot.querySelector('[data-draw]');
          // the stroke animation (from Trace: "Watch again"; already watching: play it once more)
          const again = panel && (panel.querySelector('.draw-rewatch') || panel.querySelector('.draw-again-watch'));
          if (again) again.click();
        });
      },
      onTraced: () => {
        const res = { q: Math.max(40, 100 - 12 * traceFails), stars: traceFails === 0 ? 3 : traceFails <= 2 ? 2 : 1 };
        stageDone('pass', res, traceFails === 0);
        if (opts.inLesson && record) prog.atCopy(item.id);   // S36 item 9: its own practice starts at Copy
        showPass(res, traceFails === 0 ? 'Every stroke right first time.' : 'Traced. Each stroke is right now.');
      },
    });
    sub.ready.then(ok => {
      if (!alive) return;
      if (!ok) { sub = null; head.hidden = false; if (stageI === 0) watchPlain(); else padStage('trace'); return; }
      if (stageI === 1) { const b = slot.querySelector('.draw-myturn'); if (b) b.click(); }
      sizePad();
    });
  }

  // ---- the pad stages (Trace / Fade / Copy / Recall), letters and words ----
  // A word is written in one wide box (one cell per akshara) when every cell gets at least 64 px; otherwise
  // one akshara at a time in the letter box, with a strip of the word's cells above.
  let seq = null;            // {j, res: []} while a word is written akshara by akshara
  let layout = null;         // the wide word box layout
  let t0 = null;             // the current target (letters, or the current akshara)
  let fit = null;            // stroke data -> pad (letters with stroke data)
  let signT = null;          // a sign: the syllable with the carrier taken out (where the sign is)

  // S25 A6: "Write the whole syllable: న with the i sign."
  function signInstruction() {
    const L = item.letters || [];
    const base = L.find(l => l.glyph === item.carrier);
    const cons = base && base.rom ? base.rom.replace(/a$/, '') : '';
    const v = item.rom && cons && item.rom.startsWith(cons) ? item.rom.slice(cons.length) : '';
    const mark = item.letter && item.letter.type === 'sign' && v ? `the ${v} sign` : (item.letter && item.letter.glyph ? `${item.letter.glyph.replace(/^◌/, '')} added` : 'its sign');
    return [`Write the whole syllable: `, teNode(item.carrier || 'న', { class: 'wl-inline-te' }), ` with ${mark}.`];
  }
  function signName() {
    const L = item.letters || [];
    const base = L.find(l => l.glyph === item.carrier);
    const cons = base && base.rom ? base.rom.replace(/a$/, '') : '';
    const v = item.rom && cons && item.rom.startsWith(cons) ? item.rom.slice(cons.length) : '';
    return item.letter && item.letter.type === 'sign' && v ? `${v} sign` : 'mark';
  }

  function padStage(key) {
    const word = item.word;
    const recall = memoryStage(key);
    const listen = key === 'listen';
    seq = null; layout = null; t0 = null; fit = null;
    // S25 C1: a word is written one syllable at a time on every screen size (a strip of its syllables on top)
    if (word) { seq = { j: 0, res: [], ink: [] }; el.dataset.mode = 'seq'; }
    const kind = item.cluster ? 'joined letter' : item.sign || item.syllable ? 'syllable' : 'letter';
    const instr = word ? {
      copy: 'Copy the word, one syllable at a time.',
      recall: `Write the word for “${item.en}”. One syllable at a time.`,
      listen: 'Write the word you hear. One syllable at a time.',
    }[key] : {
      trace: item.cluster ? 'Trace over the grey joined letter. Write the lower part too.' : `Trace over the grey ${kind}.`,
      fade: `Write over the dots. They soon fade.`,
      copy: `Copy the ${kind} shown above.`,   // design 3 (round-2 #20): the model is in the header, not in a box
      recall: `Write the ${kind} you hear: ${item.rom}.`,
    }[key];
    // S25 A6: a sign is written with its consonant: the whole syllable, never a grey consonant to add to
    const signLine = item.sign && !recall ? signInstruction() : null;
    instruct(signLine && key !== 'trace' ? signLine : instr);
    if (key === 'copy' && word && mayAutoplay()) playSound();   // S25 A4: the word is said once when Copy opens
    if (listen) {
      delete el.dataset.meaning;
      if (mayAutoplay()) playSound();
    } else if (recall) playSound();
    if (seq) body.append(stripNode());
    const box = h('div', { class: 'wl-box' });
    body.append(box);
    // S25 D5: Trace: the model filled (3:1 on the pad); Fade: a dotted outline until most of it is written
    const startAlpha = key === 'trace' || key === 'fade' ? 1 : 0;
    const startStyle = key === 'fade' ? 'outline' : 'fill';
    const undo = btn('Undo', 'btn-secondary wl-undo', () => { pad.undo(); clearTimeout(timer); unfail(); setUndo(); fadeModel(); });
    const wipe = () => { pad.clear(); clearTimeout(timer); unfail(); clearVerdict(); setUndo(); fadeModel(); };
    const clear = btn('Clear', 'btn-secondary wl-clear', wipe);
    function fadeModel() {
      if (key !== 'fade' || !pad) return;
      const done = t0 && pad.inkLength() >= FADE_AT * Math.max(1, t0.len);
      pad.setModel(done ? 0 : 1, 'outline');
    }
    const chk = btn('Check', 'btn-main wl-check', () => check(false));
    function setUndo() {
      const none = !pad || !pad.count(); undo.disabled = none; clear.disabled = none; chk.disabled = none;
      if (pad) pad.setHint(none ? hintPoint(key) : null);
      if (tools) tools();
    }
    // S36 item 4: after a failed drawing "Try again" (it clears) stands where Check was, with "Show me" beside it.
    // A second tap meant for Check must not wipe the box before the message is read.
    let failedAt = 0;
    const retry = btn('Try again', 'btn-main wl-retry', () => { if (performance.now() - failedAt > 400) { wipe(); focusPad(); } });
    const show = btn('Show me', 'btn-secondary wl-showme', () => showModelHelp());
    const mine = btn('My turn', 'btn-main wl-myturn', () => { endShowing(); wipe(); focusPad(); });
    actions.append(undo, clear, show, chk, retry, mine);
    let rowNow = '';
    row = () => {
      const st = el.hasAttribute('data-showing') ? 'show' : el.dataset.result === 'fail' ? 'fail' : 'write';
      if (st === rowNow) return;
      const had = actions.contains(document.activeElement);
      rowNow = st;
      if (st === 'fail') failedAt = performance.now();
      for (const b of [undo, clear, chk]) b.hidden = st !== 'write';
      for (const b of [show, retry]) b.hidden = st !== 'fail';
      mine.hidden = st !== 'show';
      // the button just used went away: focus goes to the one in its place
      if (had) { if (st === 'fail') focus(retry); else if (st === 'show') focus(mine); else focusPad(); }
    };
    row();

    const mount = () => {
      if (pad) pad.destroy();
      box.replaceChildren();
      const text = seq ? word.units[seq.j] : item.text;
      pad = mountPad(box, {
        text, carrier: null, modelAlpha: startAlpha, modelStyle: startStyle,
        layout: layout || undefined, cellMarks: !!layout,
        label: word ? `Writing box for the word${recall ? '' : ` ${item.rom}`}${seq ? `, syllable ${seq.j + 1} of ${word.units.length}` : ''}` : `Writing box for ${item.rom}`,
        disabled: () => busy || el.hasAttribute('data-result') && el.dataset.result === 'pass',
        onPenDown: () => {
          clearTimeout(timer);
          endShowing();
          if (pad && (pad.marked() || pad.comparing())) {
            pad.unmark(); pad.compare(null);
          }
          // from memory, the next stroke after a wrong try starts a new drawing (with or without marks shown)
          if (pad && recall && el.dataset.result === 'fail') pad.clear();
          if (el.dataset.result === 'fail') { unfail(); say(''); diffOpen.hidden = true; if (tools) tools(); }
          if (pad) pad.setHint(null);
        },
        onResting: () => say('Another finger is resting on the pad.', false, true),
        onPenUp: () => {
          fadeModel();
          setUndo();
          clearTimeout(timer);
          timer = later(() => check(true), AUTO_MS);
        },
      });
      if (seq) { el.dataset.unit = String(seq.j); stripNode(true); }
      t0 = null; fit = null;
      if (!layout) {
        getTarget(text).then(t => {
          if (!alive) return;
          t0 = t;
          fit = item.entry && !seq && !item.sign ? strokeFit(item.entry, t) : null;
          setUndo();
          fadeModel();
        }).catch(() => {});
        // a sign's stroke data holds the sign's strokes: fitted onto the sign as the font draws it (draw.js panelFit)
        if (item.sign && item.entry && item.carrier) {
          getTarget(text, { carrier: item.carrier }).then(ts => {
            if (!alive) return;
            signT = ts;
            fit = strokeFit({ strokes: item.entry.strokes }, ts);
            setUndo();
          }).catch(() => {});
        }
      }
      setUndo();
    };
    mount();
    seqMount = mount;
    tools = toolsFor(key);
    tools();
  }
  let seqMount = null;

  function hintPoint(key) {
    if (!(key === 'fade' || key === 'copy') || !fit || !item.entry || !hintsOn()) return null;
    const s0 = item.entry.strokes && item.entry.strokes[0];
    return s0 && s0.length ? fit.map(s0[0]) : null;
  }

  function stripNode(update = false) {
    const n = item.word.units.length;
    let strip = body.querySelector('.wl-strip');
    if (!strip) {
      strip = h('ol', { class: 'wl-strip', 'aria-label': 'Syllables of the word' },
        item.word.units.map((_, i) => h('li', { class: 'wl-strip-cell', 'data-i': String(i) })));
    }
    if (update || !strip.isConnected) {
      // S25 C1: a written syllable shows the learner's own ink, small; the current one says "now" in words
      [...strip.children].forEach((li, i) => {
        const done = seq && i < seq.j, on = seq && i === seq.j;
        li.toggleAttribute('data-done', done);
        li.toggleAttribute('data-on', on);
        if (on) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
        const mine = done && seq.ink && seq.ink[i] ? miniInk(seq.ink[i]) : null;
        li.replaceChildren(...[
          mine || (done ? teNode(item.word.units[i], { class: 'te-sm' }) : h('span', { class: 'wl-strip-n', text: String(i + 1) })),
          on ? h('span', { class: 'wl-strip-now', text: 'now' }) : null,
          h('span', { class: 'visually-hidden', text: done ? ` ${item.word.units[i]}, written` : ` of ${n}` })].filter(Boolean));
      });
      const cm = target.querySelector('.wl-copy-word');
      if (cm) [...cm.children].forEach((s, i) => s.toggleAttribute('data-on', !!(seq && i === seq.j)));
    }
    return strip;
  }
  // the learner's ink of one syllable, small (pad units -> a 24 px square, the ink's own box)
  function miniInk(strokes) {
    const S = 24, dpr = Math.min(3, window.devicePixelRatio || 1);
    const c = h('canvas', { class: 'wl-strip-ink', width: String(S * dpr), height: String(S * dpr), 'aria-hidden': 'true' });
    c.style.width = `${S}px`; c.style.height = `${S}px`;
    const ctx = c.getContext('2d');
    const pts = strokes.flat();
    if (!ctx || !pts.length) return c;
    const x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
    const y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
    const k = (S - 4) * dpr / Math.max(1, x1 - x0, y1 - y0);
    const ox = (S * dpr - (x1 - x0) * k) / 2 - x0 * k, oy = (S * dpr - (y1 - y0) * k) / 2 - y0 * k;
    let ink = '#1F1A17';
    try { ink = getComputedStyle(el).getPropertyValue('--ink').trim() || ink; } catch { /* default */ }
    ctx.strokeStyle = ink; ctx.lineWidth = 2.5 * dpr; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (!s.length) continue;
      ctx.beginPath(); ctx.moveTo(s[0][0] * k + ox, s[0][1] * k + oy);
      for (const p of s.slice(1)) ctx.lineTo(p[0] * k + ox, p[1] * k + oy);
      if (s.length === 1) ctx.lineTo(s[0][0] * k + ox + 0.5, s[0][1] * k + oy);
      ctx.stroke();
    }
    return c;
  }

  // S36 item 4: the tools row under the buttons: "I wrote it right" or "How they differ" after a failed drawing,
  // and "More", which holds the rest (Hints, Compare, Replay mine, Skip)
  function unfail() { el.removeAttribute('data-result'); el.removeAttribute('data-close'); el.removeAttribute('data-small'); if (row) row(); }
  function focusPad() { const cv = el.querySelector('[data-pad] canvas'); if (cv) focus(cv); }
  function toolsFor(key) {
    const recall = memoryStage(key);
    const lesson = !!opts.inLesson;
    const hintsBtn = (key === 'fade' || key === 'copy') && item.entry && !lesson
      ? btn('', 'btn-quiet wl-hints', () => {
        setHints(!hintsOn());
        hintsBtn.setAttribute('aria-pressed', String(hintsOn()));
        hintsBtn.textContent = hintsOn() ? 'Hints: on' : 'Hints: off';
        if (pad) pad.setHint(pad.count() ? null : hintPoint(key));
      }, { 'aria-pressed': String(hintsOn()), title: 'Show a dot where the first stroke starts' })
      : null;
    if (hintsBtn) hintsBtn.textContent = hintsOn() ? 'Hints: on' : 'Hints: off';
    const cmp = btn('Compare', 'btn-quiet wl-compare', () => compare(), { 'aria-pressed': 'false' });
    const rep = btn('Replay mine', 'btn-quiet wl-replay', () => replayMine());
    const skip = btn('Skip for now', 'btn-quiet wl-skip', () => skipItem());
    skip.setAttribute('aria-label', 'Skip for now: it comes back in your next practice');
    const ok = btn('I wrote it right', 'btn-quiet wl-override', () => override());
    const list = [hintsBtn, cmp, rep, skip].filter(Boolean);
    const menu = h('div', { class: 'wl-menu', id: `wl-menu-${++uid}`, role: 'group', 'aria-label': 'More help', hidden: true }, list);
    const more = btn('More', 'btn-quiet wl-more', () => openMenu(menu.hidden), { 'aria-expanded': 'false', 'aria-controls': menu.id });
    const wrap = h('div', { class: 'wl-more-wrap' }, menu, more);
    function openMenu(on) {
      menu.hidden = !on;
      more.setAttribute('aria-expanded', String(on));
      if (on) { const f = list.find(b => !b.hidden); if (f) focus(f); }
    }
    // a choice, a press elsewhere, Escape or leaving with Tab closes it
    menu.addEventListener('click', e => { if (e.target.closest('button')) { const back = menu.contains(document.activeElement); openMenu(false); if (back) focus(more); } });
    wrap.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); openMenu(false); focus(more); } });
    wrap.addEventListener('focusout', e => { if (e.relatedTarget && !wrap.contains(e.relatedTarget)) openMenu(false); });
    closeMenu = e => { if (!menu.hidden && !(e && wrap.contains(e.target))) openMenu(false); };
    toolRow.replaceChildren(diffOpen, ok, wrap);
    return () => {
      if (row) row();
      const has = !!(pad && pad.count());
      const failed = el.dataset.result === 'fail';
      const passedNow = el.dataset.result === 'pass';
      // From memory: the model only after a fail or a pass (never on demand before)
      cmp.hidden = !(has && (!recall || failed || passedNow) && (!lesson || failed));
      // S25 F6: the on state shows by more than an outline: pressed look, aria-pressed, "Hide model"
      const on = !!(pad && pad.comparing());
      cmp.setAttribute('aria-pressed', String(on));
      cmp.classList.toggle('is-on', on);
      cmp.textContent = on ? 'Hide model' : 'Compare';
      rep.hidden = !has || (lesson && !failed);
      skip.hidden = passedNow || (lesson && !fails);   // a lesson step has its own "Can't draw now"
      ok.hidden = !(recall && failed && !el.hasAttribute('data-small'));
      wrap.hidden = list.every(b => b.hidden);
    };
  }
  let closeMenu = null;
  const onOutside = e => { if (closeMenu) closeMenu(e); };
  document.addEventListener('pointerdown', onOutside, true);

  async function compare() {
    if (!pad || !pad.count()) return;
    if (pad.comparing()) { pad.compare(null); if (el.dataset.result !== 'fail') say(''); if (tools) tools(); return; }
    let res = graded;
    if (!res || res.__strokes !== pad.count()) { try { res = await grade(); } catch { res = null; } }
    if (!res || !pad) return;
    pad.compare(res.fits);
    if (tools) tools();
    if (el.dataset.result !== 'fail') say('The dotted outline is the model.', false, true);
  }

  function clearVerdict() {
    say(''); diffOpen.hidden = true;
    if (pad) pad.compare(null);
    if (tools) tools();
  }

  // S25 B3: the pad's side from the width and the height left in the window (everything else of B2 and any
  // bar fixed or sticky at the bottom counted), 200-480 px; words and letters alike
  function bottomBars() {
    let used = 0;
    const vh = window.innerHeight;
    for (const n of document.querySelectorAll('.nav, .ex-actions, .lesson-foot, .fb')) {
      if (!n.isConnected || n.contains(el)) continue;
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      const r = n.getBoundingClientRect();
      if (!r.height || r.top > vh || r.bottom < vh - 2 - r.height) continue;
      if (cs.position === 'sticky' && r.bottom < vh - 1) continue;   // a sticky bar not stuck at the bottom
      used = Math.max(used, vh - r.top);
    }
    return Math.max(0, used);
  }
  // S36 item 8 (WRT-18): the pad takes the free space: the window less everything around it, measured. It is
  // measured when a stage opens and when the window changes, never after a check: the message has its own two
  // lines, so nothing moves while the learner writes.
  function sizePad() {
    if (!alive) return;
    const twoCol = getComputedStyle(el).getPropertyValue('--wl-cols').trim() === '2';
    // two columns: the pad column takes what the 260 px text column and the 24 px gap leave
    const colW = Math.floor(twoCol ? (el.clientWidth || 640) - 260 - 24 : (padCol.clientWidth || el.clientWidth || 320));
    const vh = window.innerHeight;
    const strip = body.querySelector('.wl-strip');
    const box = body.querySelector('.wl-box, .draw-box, .wl-watch-box');
    let chrome;   // undefined: nothing to measure yet, the old fixed allowance
    if (box && el.isConnected && el.getBoundingClientRect().height) {
      // a lesson step and the review tail have their own buttons under the ladder
      const outer = (!twoCol && el.closest('.ex-draw, .ww-tail')) || (twoCol ? padCol : el);
      const bars = bottomBars();
      const bodyH = body.getBoundingClientRect().height;
      // a word's strip is reckoned in wordPad; the stroke panel's own buttons are part of what is around the pad
      const low = outer.getBoundingClientRect().bottom + window.scrollY - bodyH + (strip ? 0 : bodyH - box.getBoundingClientRect().height);
      const tail = outer.querySelector('.ex-actions');
      // the step's own bar sticks to the bottom: it is part of `outer`, not on top of it
      // a small gap, and room for a message of three lines (two have their place already)
      chrome = Math.ceil(low + (tail && outer.contains(tail) ? 0 : bars) + (item.word ? 28 : 23));   // a word's line holds Telugu: taller
      if (vh - chrome < 0) chrome = undefined;
    }
    const nu = item.word ? item.word.units.length : 0;
    const more = nu ? (Math.ceil(nu / Math.max(1, Math.floor((colW + 6) / 42))) - 1) * 36 : 0;   // a long word's second strip row
    const wp = nu && strip && !twoCol ? wordPad(vh, colW, nu, chrome, chrome === undefined ? WORD_ROWS : more) : null;
    const side = wp ? wp.pad : padSide(vh, colW, twoCol, chrome === undefined ? undefined : chrome + (item.word && strip ? STRIP_ROW : 0));
    const px = `${side}px`;
    if (el.style.getPropertyValue('--wl-pad') !== px) el.style.setProperty('--wl-pad', px);
    if (wp && wp.side) {
      el.dataset.strip = 'side';
      el.style.setProperty('--wl-strip-rows', String(wp.rows));
      el.style.setProperty('--wl-strip-w', `${wp.stripW}px`);
    } else el.removeAttribute('data-strip');
  }
  const onResize = () => { if (alive) later(() => { headFit(); sizePad(); }, 0); };
  window.addEventListener('resize', onResize);

  // S25 B5: after a check the verdict is scrolled into view (zoomed phones; the sticky bar of a lesson).
  // design 3: after a pass only the Next button has to be in view (the pad already says "That's it."), so a
  // pass whose Next is on screen does not move the page.
  function showVerdict(pass = false) {
    later(() => {
      const vb = (sayEl.offsetHeight ? sayEl : verdict).getBoundingClientRect(), ab = actions.getBoundingClientRect();
      const vh = window.innerHeight - bottomBars();
      if (pass && ab.height && ab.top >= 0 && ab.bottom <= vh) return;
      const bottom = Math.max(vb.bottom, ab.bottom);
      if (bottom > vh || vb.top < 0) {
        try { window.scrollBy({ top: vb.top < 0 ? vb.top - 8 : bottom - vh + 8, behavior: 'auto' }); } catch { /* old browsers */ }
      }
    }, 0);
  }

  // S25 G6: "Skip" ends this item's turn, with no stage change (a run goes on to the next item; single-item
  // practice goes back to the hub)
  function skipItem() {
    if (!alive) return;
    clearTimeout(timer);
    stageDone('skip');
    if (typeof opts.onSkip === 'function') opts.onSkip({ passed, skipped });
    else finish();
  }

  async function replayMine() {
    if (!pad || !pad.count()) return;
    let model = null;
    if (fit && item.entry && !seq) model = item.entry.strokes.map(s => s.map(fit.map));
    say(model ? 'Your strokes, as you wrote them, over the model strokes.' : 'Your strokes, as you wrote them.', false, true);
    await pad.replay(model);
  }

  async function grade() {
    const key = KEYS[stageI];
    if (layout) {
      const r = await gradeWord(layout, pad.strokes(), gradeKey(key), { letters: item.word.letters || [] });
      r.fits = r.cells.map(c => c.fit).filter(Boolean);
      r.__strokes = pad.count();
      return r;
    }
    const text = seq ? item.word.units[seq.j] : item.text;
    // S25 A6: a sign is graded as the whole syllable it makes (consonant and sign, both written)
    const t = await getTarget(text);
    const alone = await letterOf(text);
    if (alone) return withMarks(t, await gradeLetter(t, alone, gradeKey(key)), alone.rivals);
    const rivals = [];
    let parts = [];
    if (!seq) for (const r of itemRivals) { try { rivals.push(await getTarget(r.text, { carrier: item.sign ? null : r.carrier })); } catch { /* skip */ } }
    // a word's akshara, one at a time: its look-alikes (first letter or a vowel sign swapped)
    if (seq) for (const x of syllableRivals(text, item.word.letters || [])) { try { rivals.push(await getTarget(x)); } catch { /* skip */ } }
    // S20: an akshara holding a joined letter: the part check and look-alike joined letters, as in a word cell
    let subRivals = [], seqNear = [];
    if (seq) {
      const cc = await cellTargets(t, text, item.word.letters || []);
      for (const r of cc.rivals) if (!rivals.includes(r)) rivals.push(r);
      parts = cc.parts; subRivals = cc.rivals;
      seqNear = cc.near.filter(r => !rivals.includes(r));   // S38: the other joined letters of the course
      rivals.push(...seqNear);
    }
    // S19: a syllable item gets the same look-alikes; a joined letter its look-alikes and the base-alone check
    // S20: and the kind's measured settings (targets.js CL.over / SYL.over), as checks/write/accuracy.html runs them
    let kindOver = {};
    if (!seq && (item.syllable || item.cluster)) {
      const { rivals: xr, parts: xp, ...xo } = await checkTargets(item.cluster ? 'cluster' : 'syllable', text, { id: item.id, letters: item.letters || opts.letters || [] });
      for (const r of xr) if (!rivals.includes(r)) rivals.push(r);
      parts = xp; kindOver = xo;
    }
    await frameRivals(t, rivals);   // S20: look-alikes in the target's frame for the difference-region check
    const r = gradeShape(t, pad.strokes(), gradeKey(key), { ...kindOver, rivals, parts,
      entry: null, ...(seq || item.syllable || item.cluster ? { rivalQ: null } : {}),
      ...(seq ? { subRivals, near: seqNear, nearK: CL.cellNearK, diffLSub: CL.over.diffL, diffKSub: CL.over.diffK } : {}) });
    return withMarks(t, r, rivals);
  }

  // S44 A1: one letter with its stored strokes is checked the same way alone and as a syllable of a word
  // -> {entry, rivals: [target]} | null (a syllable, a joined letter, a sign, a letter without strokes)
  async function letterOf(text) {
    if (item.syllable || item.cluster || item.sign) return null;
    let entry = item.entry || null, list = itemRivals;
    const L = item.letters || opts.letters || (item.word && item.word.letters) || [];
    if (seq) {
      const l = L.find(x => x && x.glyph === text && (x.type === 'vowel' || x.type === 'consonant'));
      if (!l) return null;
      const S = opts.strokes || await content.loadStrokes().catch(() => null), e = S && S.letters && S.letters[l.id];
      entry = e && strokeEntryOk(e) ? e : null;
      list = rivalIds(l.id, L).map(id => describe(id, { letters: L, carrier: 'న' }, null)).filter(Boolean);
    }
    const t = await getTarget(text);
    return entry && strokesFit(t, entry) ? { entry, L, rivals: await pairTargets(t, list) } : null;
  }
  async function gradeLetter(t, a, k) {
    const ink = pad.strokes(), o = { rivals: a.rivals, parts: [], entry: a.entry }, r = gradeShape(t, ink, k, o);
    // it passes but fits badly: held against every letter of the course before it counts
    return r.ok && r.cost > SHAPE_CFG.other.from ? gradeShape(t, ink, k, { ...o, others: await letterTargets(wholeLetters(a.L)) }) : r;
  }
  // the fail's marks in pad space, and what the message needs
  function withMarks(t, r, rivals) {
    if (r.diff) r.diff.pl = t.pl;
    // marks on the pad: the missing runs undo the grader's normalise, so they sit on the aligned model
    const off = r.map([0, 0]), s = r.s || 1;
    const inv = typeof r.inv === 'function' ? r.inv : q => [(q[0] - off[0]) / s, (q[1] - off[1]) / s];
    // a stroke that was left out is drawn whole; otherwise the unwritten runs
    const gone = r.missingStroke && r.missingStroke.pts ? [r.missingStroke.pts] : (r.missing || []);
    r.padMarks = { missing: gone.map(run => run.map(inv)), extra: r.extra || [] };
    if (r.place && r.place.box) {   // the one spot to look at, ringed
      const [a, b, c, d] = r.place.box, q = [[a, b], [c, b], [a, d], [c, d]].map(inv);
      r.padSpot = [Math.min(...q.map(p => p[0])), Math.min(...q.map(p => p[1])), Math.max(...q.map(p => p[0])), Math.max(...q.map(p => p[1]))];
    }
    r.padOff = r.firstOff ? { n: r.firstOff.index + 1, of: r.firstOff.of, pts: r.firstOff.pts.map(inv) } : null;
    r.padFirst = r.first && r.first.at ? inv(r.first.at) : null;
    const f = fitFor(r, t.pl);
    r.fits = f ? [f] : [];
    r.__strokes = pad.count();
    r.__map = r.map;
    r.__t = t; r.__cands = rivals;   // design 3 #1: for the message's look-alike rule (never the verdict)
    return r;
  }

  // design 3 #1 (SPECS S29 B): the fit costs of the ink against the target and its look-alikes, for the
  // message only. A word cell is measured on its own ink in its letter frame.
  async function lookCosts(res, cell, key) {
    try {
      if (!cell) return res.__t ? fitCosts(res.__t, res.__cands || [], pad.strokes(), gradeKey(key)) : null;
      if (!cell.ink || !cell.ink.length) return null;
      const t = await getTarget(cell.text);
      const cands = [];
      for (const x of [cell.rival, ...syllableRivals(cell.text, item.word.letters || [])]) {
        if (!x || x === cell.text) continue;
        try { cands.push(await getTarget(x)); } catch { /* skip */ }
      }
      await frameRivals(t, cands);
      return fitCosts(t, cands, cell.ink, gradeKey(key));
    } catch { return null; }
  }
  // S41 P6: the other letter of the course the ink really is, met or not, for the message only: a letter against every
  // letter, a consonant with a sign against the other consonants and signs (and the bare consonant). null: none.
  async function otherWritten(res, cell, text, key) {
    try {
      const cps = [...String(text || '')], L = item.letters || opts.letters || (item.word && item.word.letters) || [];
      const t = cell ? await getTarget(text) : res.__t;
      if (!t || res.mirrored || cps.length > 2) return null;
      let cands = [], entryOf = null;
      if (cps.length === 1) {
        let S = opts.strokes || null;
        if (!S) { try { S = await content.loadStrokes(); } catch { /* shapes alone */ } }
        const all = L.filter(l => l && (l.type === 'vowel' || l.type === 'consonant') && l.glyph !== text);
        cands = await letterTargets(all.map(l => l.glyph));
        const by = (S && S.letters) || {};
        entryOf = x => { const l = all.find(y => y.glyph === x), e = l && by[l.id]; return e && strokeEntryOk(e) ? e : null; };
      } else {
        cands = await nearTargets('syllable', text, L);
        if (!item.sign && cands.length) cands = [...cands, await getTarget(cps[0])];
      }
      const ink = cell ? cell.ink : pad.strokes(), o = otherLetter(t, cands, ink, gradeKey(key), { entryOf, missingStroke: res.missingStroke });
      const name = o && entryOf ? await sureName(o.text, ink, gradeKey(key), { asked: text, letters: L, entryOf }) : o && o.text;
      return name ? { ...o, text: name } : null;
    } catch { return null; }
  }
  async function standsAs(name, res, key, asked) {
    if ([...name].length > 1 || [...asked].length > 1) return true;   // syllables: as before
    try {
      const L = item.letters || opts.letters || (item.word && item.word.letters) || [], S = opts.strokes || await content.loadStrokes();
      const entryOf = x => { const l = L.find(y => y.glyph === x && (y.type === 'vowel' || y.type === 'consonant')), e = l && S.letters[l.id]; return e && strokeEntryOk(e) ? e : null; };
      return await sureName(name, pad.strokes(), gradeKey(key), { asked, letters: L, entryOf }) === name;
    } catch { return true; }
  }
  // the named look-alike's sound and romanization (a letter, or a syllable a lesson lists); null when unknown
  async function lookInfo(text) {
    const want = String(text || '').normalize('NFC');
    const L = item.letters || opts.letters || [];
    const l = L.find(x => x && (x.glyph === text || x.say === text));
    if (l && l.rom && l.audio) return l;
    try {
      const all = await content.loadLetters();
      for (const ls of (all && all.lessons) || []) {
        for (const x of ls.syllables || []) if (String(x.te).normalize('NFC') === want && x.rom && x.audio) return x;
      }
    } catch { /* no letters file */ }
    if (l && l.rom) return l;
    const rom = composeRom(text, L);
    return rom ? { te: text, rom, audio: null } : null;
  }
  function lookLine(text, info) {
    let play = null;
    if (info.audio) {
      play = h('button', { type: 'button', class: 'wl-look-play', 'aria-label': `Play ${info.rom}` }, icon('play'));
      play.addEventListener('click', () => { try { audio.play(info, soundSettings()); } catch { /* no sound */ } });
    }
    return ['That looks like ', teNode(text, { class: 'wl-inline-te' }), ' ', h('span', { class: 'wl-look-rom', text: info.rom }), '. ', play,
      ' Look at the model.'];
  }

  function diagInk(res) {
    if (!res) return { ink: [] };
    if (res.cells) return { ink: res.cells.flatMap(c => diag.compactInk(c.ink, c.map)), cells: res.cells.map(c => ({ text: c.text, q: c.q, ok: c.ok })) };
    return { ink: diag.compactInk(pad ? pad.strokes() : [], res.map) };
  }

  async function check(auto) {
    if (!pad || busy || !pad.count()) return;
    if (el.dataset.result === 'pass') return;
    clearTimeout(timer);
    busy = true;
    let res;
    try { res = await grade(); } catch { res = null; } finally { busy = false; }
    if (!alive || !res || !pad) return;
    graded = res;
    const key = KEYS[stageI];
    if (res.ok) {
      showDiff(null);
      if (seq && seq.j < item.word.units.length - 1) { unitPassed(res); return; }
      let all = res;
      if (seq) {
        seq.res.push(res);
        all = { ...res, q: Math.round(seq.res.reduce((a, r) => a + r.q, 0) / seq.res.length), stars: Math.min(...seq.res.map(r => r.stars || 1)), note: null };
      }
      const firstTry = fails === 0;
      if (res.borderline && !own) diag.log({ id: item.id, stage: key, kind: 'borderline', text: item.text, scores: all, ...diagInk(res) });
      if (fails >= 2 && !own) diag.log({ id: item.id, stage: key, kind: 'tries', tries: fails + 1, text: item.text, scores: all, ...diagInk(res) });
      stageDone('pass', all, firstTry);
      // right shape, another order: say where the usual writing starts, once, with a dot there
      const odd = !seq && !res.note && res.order === 'other' && res.first && res.first.phrase;
      showPass(all, odd ? `Right shape. Usual order: start ${res.first.phrase}.` : praise(all));
      if (odd && res.padFirst && pad) pad.setHint(res.padFirst);
      return;
    }
    if (auto) return;   // an automatic check only ever passes; a fail needs the learner's Check
    // a close call (one look-alike is the only doubt) is a question, not a failure: nothing is counted
    const close = !!res.close, tiny = !layout && res.size < SHAPE_CFG.small;
    el.toggleAttribute('data-small', tiny);
    if (tiny) { tooSmall(res); return; }
    if (!close) { wsound.fail(); fails += 1; }
    setAttr();
    el.dataset.result = 'fail';
    el.toggleAttribute('data-close', close);
    // S20: a look-alike fail shows how the two differ (under the buttons); the line names the look-alike
    const cell = layout && res.cells ? res.cells[res.bad] : null;
    // not at Recall: the panel draws the target, which Recall hides until a pass (S17)
    const dif = memoryStage(key) ? null : cell ? (cell.diff ? { ...cell.diff, pl: cell.pl } : null) : res.diff || null;
    // S20 review: the differing spot on the pad too, in the panel's ring colour (target space -> pad by the fit)
    const ff = cell ? cell.fit : (res.fits || [])[0];
    const rb = dif && (dif.ring || dif.box);
    const spot = rb && dif.pl && ff ? [ff.ox + ff.s * rb[0], ff.oy + ff.s * rb[1], ff.ox + ff.s * rb[2], ff.oy + ff.s * rb[3]] : null;
    // design 3 #1 (SPECS S29 B): a look-alike is named only when the learner has met it, it is not the target,
    // its fit is clearly good and clearly better than the next candidate, and its sound and romanization are
    // known. Otherwise the plain message (a part missing, extra ink, or "does not look like" for a scribble).
    // Message only: the verdict above is the grader's and does not change.
    const cellText = cell ? cell.text : seq ? item.word.units[seq.j] : item.text;
    const rivalText = (dif && dif.rival) || res.rival || (cell && cell.rival) || null;
    let costs = null, info = null, named = null, other = null;
    busy = true;   // a second Check waits for the message
    try {
      costs = await lookCosts(res, cell, key);
      // S41 P6: first the letter the ink really is, of the whole course; a sign left out is said as that, below
      if (!(item.sign && !seq && signMissing(res))) other = await otherWritten(res, cell, cellText, key);
      const otherInfo = other ? await lookInfo(other.text) : null;
      if (otherInfo) { named = other.text; info = otherInfo; } else {
        other = null;
        info = rivalText && rivalText !== cellText && met(rivalText) ? await lookInfo(rivalText) : null;
      }
    } finally { busy = false; }
    if (!alive || !pad) return;
    if (info && !named) {
      const me = costs ? costs.list.find(x => x.text === rivalText) : null;
      const byCost = !!(me && me.cost < costs.own * SHAPE_CFG.rivalK - SHAPE_CFG.rivalD);
      if (nameLookAlike(costs, rivalText, !byCost)) named = rivalText;
      // S44 A2: "That looks like X" is said only when the ink stands as X against X's own look-alikes
      if (named && !close && !cell && !(await standsAs(named, res, key, cellText))) named = null;
      if (!alive || !pad) return;
    }
    // the comparison only for the letter that was named, once the learner has met it
    const useDif = dif && dif.pl && named && (!other || (named === dif.rival && met(named))) && (other || !res.missingStroke) && !res.mirrored ? dif : null;
    const src = cell || res;
    const farOff = !!(costs && costs.own > LOOK_POOR);
    const poorFit = !named && farOff;
    const marks = { ...(res.padMarks || res), spot: useDif ? spot : (!other && !cell && !res.missingStroke && res.padSpot) || null, spotTight: !!(useDif && spot && dif.tight) };
    // nothing like the letter: the outline alone, not a dozen marks
    // S44 A3: from memory the first stroke that is missing or differs is drawn on the pad, with its number
    const showOff = memoryStage(key) && res.padOff && !close ? res.padOff : null;
    if (showOff && res.missingStroke) marks.missing = [];   // drawn whole instead of dashed
    if (!farOff || (res.missingStroke && !other)) pad.mark(marks, showOff);
    else if (showOff) pad.mark({}, showOff);
    pad.compare(res.fits);
    if (memoryStage(key) && fails === 1 && !close && record) prog.record(item.id, stageI, 'fail', { q: res.q, firstTry: true, top });
    let hint = named ? (cell ? cell.hint : res.hint) : (src.plainHint || res.hint);
    // on Check, in this order: a stroke left out, a mirrored letter, a close call, then the older rules
    // (S41 P6: another letter altogether comes before "a stroke is missing": otherLetter keeps the asked letter that is nearly there)
    if ((res.missingStroke && !other) || res.mirrored) hint = res.hint || hint;
    else if (close && named && (!other || useDif)) hint = ['Is this ', teNode(cellText, { class: 'wl-inline-te' }), ' or ', teNode(named, { class: 'wl-inline-te' }), marks.spot ? '? Look at the ring.' : '?'];
    else if (named) hint = lookLine(named, info);
    else if (poorFit) hint = ['That does not look like ', teNode(cellText, { class: 'wl-inline-te' }), item.sign && !seq ? ' yet. Write the whole syllable: the letter and its sign.' : ' yet.'];
    else if (item.sign && !seq && signMissing(res)) hint = `The ${signName()} ${placePhrase(signRegion(res))} is missing: add it.`;
    if (showOff && !(close && named)) hint = withStroke(hint, showOff);
    // the difference sheet opens by itself the first time a pair comes up in a session; then a button
    showDiff(useDif);
    if (useDif) {
      const pk = [cellText, useDif.rival].sort().join('|');
      if (!PAIRS_SHOWN.has(pk)) { PAIRS_SHOWN.add(pk); openSheet(); } else diffOpen.hidden = false;
    }
    const hintParts = h => (Array.isArray(h) ? h : [h || 'Not quite.']);
    if (item.word) {
      const te = item.word.units[layout ? res.bad : seq.j];
      // the sentences about its looks already name the syllable
      say((named || poorFit) && (other || !res.missingStroke) && !res.mirrored ? hintParts(hint) : [teNode(te, { class: 'wl-inline-te' }), ': ', ...hintParts(hint)], true);
    } else say(hintParts(hint), true);
    sayEl.dataset.look = named ? 'named' : poorFit ? 'poor' : 'plain';   // design 3 #1: which message rule spoke
    revealAfterCheck();
    if (tools) tools();
    showVerdict();
  }

  // S44 A2: so small that its parts cannot be told apart: no failure, nothing is counted and the answer stays hidden
  function tooSmall(res) {
    el.dataset.result = 'fail';
    el.setAttribute('data-close', '');   // the calm frame of a question
    setAttr();
    showDiff(null); pad.unmark();
    const text = res.why.length === 1 && res.why[0] === 'small' ? 'Right shape. Write it bigger.' : 'Too small to check. Write it bigger.';
    if (item.word) say([teNode(item.word.units[seq.j], { class: 'wl-inline-te' }), ': ', text], true); else say(text, true);
    sayEl.dataset.look = 'small';
    if (tools) tools();
    showVerdict();
  }
  // "... Watch stroke 2." in the place of the advice that sends the learner to the model
  function withStroke(hint, d) {
    const add = d.of > 1 ? ` Watch stroke ${d.n}.` : ' Watch the stroke.';
    const cut = s => s.replace(/ (Look at the model( again)?( and try again)?|The dashed line shows the (missing part|shape there))\.$/, '');
    if (!Array.isArray(hint)) return cut(hint || 'Not quite.') + add;
    return [...hint.slice(0, -1), cut(hint[hint.length - 1]) + add];
  }

  // met: taught by a finished letter lesson (the taught set), or the item now being practised. A syllable or
  // joined letter is met when each of its letters is.
  function met(text) {
    if (!text) return false;
    if (text === item.text || text === item.display) return true;
    const L = item.letters || opts.letters || [];
    const taught = id => cx.taught.has(id) || id === item.id || (item.cluster && (item.cluster.ids || []).includes(id) && cx.taught.has(item.id));
    const whole = L.find(l => l && (l.glyph === text || l.say === text));
    if (whole && taught(whole.id)) return true;
    const chars = [...text].filter(ch => ch !== '్');
    if (!chars.length) return false;
    return chars.every(ch => {
      const l = L.find(x => x && (x.glyph === ch || (x.glyph || '').replace(/^◌/, '') === ch));
      return l ? taught(l.id) : false;
    });
  }
  // a syllable whose sign is missing: most of the missing ink sits where the sign is
  function signMissing(res) {
    if (!signT || !signT.bbox) return false;
    const [x0, y0, x1, y1] = signT.bbox, P = 20;
    const pts = (res.missing || []).flat();
    if (pts.length < 2) return false;
    const inside = pts.filter(p => p[0] >= x0 - P && p[0] <= x1 + P && p[1] >= y0 - P && p[1] <= y1 + P).length;
    return inside / pts.length >= 0.6;
  }
  function signRegion(res) {
    const pts = (res.missing || []).flat();
    const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);
    try { return regionName(c, (t0 && t0.bbox) || signT.bbox); } catch { return null; }
  }
  // Recall / Listen: the Telugu (the answer) shows after a check
  function revealAfterCheck() {
    if (memoryStage(KEYS[stageI])) revealTarget();
  }

  // S25 G5: "Show me" always shows something: with stroke data the strokes are drawn one by one (the stroke
  // animation), then the model stays large and solid on the pad, with the sound, until "My turn"
  function showModelHelp() {
    if (!pad) return;
    clearTimeout(timer);
    const key = KEYS[stageI];
    pad.unmark(); pad.compare(null);
    // design 3 #5: help clears the fail state (border, verdict), so My turn is the one primary
    el.removeAttribute('data-result'); diffOpen.hidden = true; showDiff(null);
    const strokesOf = fit && item.entry && !seq ? item.entry.strokes.map(s => s.map(fit.map)) : null;
    pad.clear();
    if (strokesOf && pad.replay) {
      pad.setModel(0);
      el.dataset.animating = '';
      const p = pad;
      p.replay(strokesOf, { only: true }).then(() => {
        delete el.dataset.animating;
        if (pad === p && el.hasAttribute('data-showing')) p.setModel(1, 'fill');
      });
    } else pad.setModel(1, 'fill');
    el.dataset.showing = '';
    say('Look at it, then tap My turn.', false, true);
    playSound();
    if (tools) tools();
  }
  // drawing during Show me is the learner's turn: the model goes back to the stage's own, the ink stays
  function endShowing() {
    if (!el.hasAttribute('data-showing')) return;
    delete el.dataset.showing;
    const key = KEYS[stageI];
    if (pad) {
      if (key === 'trace') pad.setModel(1, 'fill');
      else if (key === 'fade') pad.setModel(1, 'outline');
      else pad.setModel(0);
    }
    say('');
    if (tools) tools();
  }

  function unitPassed(res) {
    seq.res.push(res);
    if (!seq.ink) seq.ink = [];
    if (pad) seq.ink[seq.j] = pad.strokes();
    seq.j += 1;
    diffOpen.hidden = true; showDiff(null);
    fails = 0; setAttr();
    unfail();
    say(`Good. Now the ${ordinal(seq.j)} syllable.`, false, true);
    if (seqMount) seqMount();
    if (tools) tools();
  }

  function override() {
    if (!pad || el.dataset.result !== 'fail' || !memoryStage(KEYS[stageI])) return;
    const res = graded;
    if (!own) diag.log({ id: item.id, stage: KEYS[stageI], kind: 'override', tries: fails, text: item.text, scores: res || {}, ...diagInk(res) });
    const r = { q: 0, stars: 1, override: true };
    // in a word it speaks for this syllable only: the others are still to write
    if (seq && seq.j < item.word.units.length - 1) { unitPassed(r); return; }
    stageDone('pass', r, false, true);
    showPass(r, 'Counted as right, with one star.');
  }

  function offerHelp(showMe) {
    shownHelp = true;
    help.hidden = false;
    // the stroke panel (Watch, Trace) has no "Try again": after three wrong strokes its help comes into the tools row
    help.replaceChildren(
      btn('Show me', 'btn-secondary wl-showme', () => showMe()),
      btn('Skip for now', 'btn-quiet wl-skip', () => skipItem()));
    toolRow.append(help);
  }

  function showPass(res, text) {
    clearTimeout(timer);
    wsound.pass(res.stars || 1);   // S19: the success sound and buzz, behind settings.writeSounds
    if (pad && pad.settle) pad.settle();
    el.dataset.result = 'pass';
    el.dataset.stars = String(res.stars || 1);
    const n = res.stars || 1;
    result.hidden = false;
    // (replaceChildren would print a null as the text "null", so the optional reveal is spread in)
    // Recall hides the target until it is written; after the pass it shows in the target head
    result.replaceChildren(starsNode(n), h('p', { class: 'wl-praise', text }));
    say(`${STAGE_NAMES[stageI]} passed.`, false, true);
    diffOpen.hidden = true; closeSheet(false);
    revealAfterCheck();
    if (KEYS[stageI] === 'listen') showMeaning();   // after the pass the meaning is shown too
    if (pad && pad.marked()) pad.unmark();
    if (pad && pad.comparing()) pad.compare(null);
    if (seq) { if (pad && seq.ink) seq.ink[seq.j] = pad.strokes(); seq.j = item.word.units.length; stripNode(true); }
    if (seq && seq.ink) keepInk(item, seq.ink);   // S36 item 12: for the week's picture
    help.hidden = true;
    const nb = nextBtn();
    actions.replaceChildren(...(nb ? [nb] : []));
    if (tools) tools();
    showVerdict(true);
    if (nb) later(() => focus(nb), 0);
    if (stageI >= to && opts.inLesson) later(finish, 0);
    else if (stageI >= to && opts.autoFinish) later(finish, 0);
  }

  el.__ladder = {
    item,
    draw: list => { if (pad) el.querySelector('[data-pad]').__pad.add(list); },
    check: () => check(false),
    next: () => { const b = el.querySelector('.wl-next'); if (b) b.click(); },
    graded: () => graded,
    pad: () => pad,
    diff: () => lastDiff,
  };
  const own = isMine(item.id);   // a family name never goes into the writing log

  const ready = fontReady().then(() => { if (alive) start(); return true; });
  return {
    el, ready,
    destroy() {
      alive = false;
      clearTimeout(timer);
      for (const t of timers) clearTimeout(t);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('pointerdown', onOutside, true);
      if (sub) sub.destroy();
      if (pad) pad.destroy();
    },
  };
}
