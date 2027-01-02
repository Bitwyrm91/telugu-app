// ui/lesson.js: the lesson screen (task E7; SPECS S10 "Session", "Feedback sheet", "Report button";
// DESIGN 5 "Inside a lesson", DESIGN 7 "Feedback sheet", "Report sheet", "Summary screen").
// Routes: #/lesson/<lessonId> (word lesson) and #/letters/<lessonId> (letter lesson).
//
//   render(el, route) -> cleanup
// Exercises come from exgen and are drawn by ex/index.js with ctx.verdict = false; this screen
// grades them (grade.check), shows its own feedback sheet with "Continue", and keeps the run in
// session.js terms (results, re-queue, resume, summary). Telugu goes in only through teNode.
// For tests, `el.__lesson` exposes {exercises, queue(), pos(), current()} (read only).

import * as store from '../store.js';
import * as content from '../content.js';
import * as exgen from '../exgen.js';
import * as grade from '../grade.js';
import * as ex from '../ex/index.js';
import * as audio from '../audio.js';
import * as router from '../router.js';
import * as session from '../session.js';
import * as report from '../report.js';
import { split } from '../aksharas.js';
import { teNode } from './te.js';
import { meaning } from './meaning.js';   // S44 D6: only how a meaning looks
import { noteNode, buildWhy } from '../ex/letter.js';
import { situationWhy } from '../ex/situation.js';
import { compareButton } from './compare-button.js';   // S46 A
import { pathModel, lessonHeading } from './home.js';   // lessonHeading: S26 follow-up 2 "Letters N" (in home.js since S28)
import { summaryTalkCard } from './talk-cards.js';   // S23
import { SESSION_MAX, dueIds, dueCount } from '../reviewpick.js';
import { notFound } from './back.js';
import { endArt, endFacts, endMark } from './end-art.js';   // S38 V12: the unit's kolam
import { streakText, goalMore } from '../today.js';
import { lessonEarned, knownLetters } from '../earned.js';   // S43: the one rule for "you can"
import { loadFailed } from './load-failed.js';   // S37
import { kolamMargin } from './kolam.js';   // S42 R4
import { unsavedView, reportDone } from './data-views.js';
import { goalToday, current as currentRun, practised } from '../streak.js';   // S26 follow-up 3: the Home goal count
import {
  h, ensureStyles, addStyles, makeCtx, romMode, audioButtons, confidenceMark, infoRow, icon, hasTelugu, hasAudio, teWords, soundOn, builtClip,
  endAtRest, romWithEnd,
} from '../ex/common.js';

// ---- styles ---------------------------------------------------------------------------------

let styled = null;
function lessonStyles() {
  return (styled = styled || Promise.all([ensureStyles(), addStyles(new URL('../../css/lesson.css', import.meta.url))]));
}

// ---- icons this screen needs beyond ex/common.js ----------------------------------------------

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const MORE = {
  close: `<path d="M6 6l12 12M18 6L6 18" ${S}/>`,
  flag: `<path d="M5 21V4M5 4h11l-2 4 2 4H5" ${S}/>`,
  star: `<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" ${S}/>`,
  flame: `<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.6 3-5.6 3.8-9 2.2 1.3 3.2 3.4 3.2 5.2 1-.6 1.6-1.6 1.8-2.8 1.7 1.5 4.2 3.8 4.2 6.6 0 3.4-2.6 6-6.5 6z" ${S}/>`,
  clock: `<circle cx="12" cy="12" r="9" ${S}/><path d="M12 7v5l3 2" ${S}/>`,
  "chevron-down": `<path d="M6 9l6 6 6-6" ${S}/>`,
};
function icon2(name, cls = '') {
  if (!MORE[name]) return icon(name, cls);
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = MORE[name];
  return s;
}

// ---- small helpers ----------------------------------------------------------------------------

const UNGRADED = new Set(['intro', 'letter_intro', 'letter_draw', 'pattern']);
const TRY_AGAIN = 3;   // words shown to try again at the end (S35)
const SPEAKING = new Set(['speak', 'say_recall']);
const DONE_KEY = 'telugu.summary-shown';
let firstRender = true;
let describeSeq = 0; // S31 #5: ids for the feedback description
function pageWasReloaded() {
  try {
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav) return nav.type === 'reload';
    return performance.navigation && performance.navigation.type === 1;
  } catch { return false; }
}
const LISTEN = new Set(['listen_choice', 'listen_bank', 'listen_type', 'letter_sound', 'letter_build']);
const SPACE_OR_PUNCT = /^[\s.,?!\-‌]*$/;
const VOWEL_ROM = /[aāiīuūeēoōṛṝḷ]/;
const SIGN = /[ా-ౌౕౖౢౣ]/;

function noteText(note) {
  if (!note) return '';
  if (typeof note === 'string') return note;
  if (Array.isArray(note)) return note.map(b => (b.spans || []).map(s => s.s ?? s.b ?? s.i ?? '').join('')).join(' ');
  return String(note.text ?? '');
}

// design 2 #3: short enough for one stat column ("45 s", "4 min 5 s", "12 min")
export function fmtSecs(secs) {
  secs = Math.max(0, Math.round(Number(secs) || 0));
  const m = Math.floor(secs / 60), s = secs % 60;
  if (m >= 10) return `${Math.round(secs / 60)} min`;
  return m ? `${m} min ${s} s` : `${s} s`;
}

// design 2 #3: the lesson clock counts active time only. It stops while the tab is hidden, and the time
// between two readings (an answer and the next) counts for at most GAP_CAP seconds, so a phone put down
// mid-lesson does not add an hour. `now` and `hidden` are injectable for tests.
export const GAP_CAP = 60;
export function activeClock(now = () => Date.now(), hidden = () => (typeof document !== 'undefined' && document.hidden)) {
  let total = 0, last = now(), away = hidden();
  const tick = () => {
    const t = now();
    if (!away) total += Math.min(GAP_CAP, Math.max(0, (t - last) / 1000));
    last = t;
  };
  return {
    read() { tick(); return total; },
    reset() { total = 0; last = now(); away = hidden(); },
    visibility() { tick(); away = hidden(); },
  };
}

/** te -> rom for every unit, syllable and letter the compiled content names (rom is never made up). */
function romIndex(units, letters) {
  const map = new Map();
  const put = (te, rom) => { if (te && rom && !map.has(te.normalize('NFC'))) map.set(te.normalize('NFC'), rom); };
  const walkW = list => { for (const w of list || []) put(w.te, w.rom); };
  for (const u of units) {
    for (const it of u.items || []) {
      walkW(it.units);
      walkW(it.tokens);
      put(it.te, it.rom);
      for (const a of it.alts || []) { walkW(a.units); put(a.te, a.rom); }
    }
  }
  if (letters) {
    for (const l of letters.letters || []) {
      if (l.type === 'consonant' || l.type === 'vowel' || l.type === 'cluster') put(l.glyph, l.rom);
      put(l.say, l.rom);
      if (l.example) { walkW(l.example.units); put(l.example.te, l.example.rom); }
    }
    for (const byC of Object.values(letters.built || {})) for (const b of Object.values(byC || {})) put(b.te, b.rom);
    for (const ls of letters.lessons || []) for (const s of ls.syllables || []) put(s.te, s.rom);
  }
  return map;
}

// S2 step 5 pieces of one unit (consonants, vowel, mark, tail), for the per-part lines.
function vowelOf(unit) {
  const s = Array.from(String(unit).split('‌').join(''));
  let i = 0;
  const isC = ch => { const o = ch.codePointAt(0); return (o >= 0x0C15 && o <= 0x0C39) || (o >= 0x0C58 && o <= 0x0C5A) || o === 0x0C5D; };
  if (s.length && isC(s[0])) {
    i = 1;
    while (i + 1 < s.length && s[i] === '్' && isC(s[i + 1])) i += 2;
    return i < s.length && SIGN.test(s[i]) ? s[i] : '';
  }
  return s[0] || '';
}

// The vowel part of a unit's romanization: drop the shared consonant start.
function vowelRoms(expRom, gotRom) {
  if (!expRom || !gotRom) return [null, null];
  let n = 0;
  while (n < expRom.length && n < gotRom.length && expRom[n] === gotRom[n]) n++;
  while (n > 0 && VOWEL_ROM.test(expRom[n - 1])) n--;
  return [expRom.slice(n), gotRom.slice(n)];
}

// ---- the screen -------------------------------------------------------------------------------

// S11 F4: set by the notes screen's "Back to the lesson"; the lesson then carries on without asking.
export const NOTES_BACK_KEY = 'telugu.notes-back';

/** S11 F2: a review run ({kind: 'due'|'anyway'|'mistakes', ids}) drawn by this screen (called by ui/review.js). */
export function renderReview(el, review) {
  return render(el, { name: 'review', params: { lessonId: 'review' }, path: '/review', review });
}

export async function render(el, route) {
  await lessonStyles();
  const review = route.review || null;   // S11 F2: a review run, not a lesson
  const lessonId = review ? 'review' : route.params.lessonId;
  const isLetters = route.name === 'letterLesson';
  let notesBack = null;
  try { notesBack = sessionStorage.getItem(NOTES_BACK_KEY); sessionStorage.removeItem(NOTES_BACK_KEY); } catch { /* storage blocked */ }
  const settings = store.get('settings');
  const cleanups = [];
  const cleanup = () => { for (const f of cleanups.splice(0)) { try { f(); } catch { /* gone */ } } };
  // Q3c minor 6: this lesson's summary was on screen when the page was reloaded: go home.
  // Only a reload of the page counts: a new visit to the address in the same tab (typed, a link,
  // a bookmark) opens the lesson as usual, and so does any later render in this page.
  let doneHere = null;
  try { doneHere = sessionStorage.getItem(DONE_KEY); sessionStorage.removeItem(DONE_KEY); } catch { /* storage blocked */ }
  const reloaded = firstRender && pageWasReloaded();
  firstRender = false;
  if (!review && reloaded && doneHere && doneHere === location.hash) {
    location.replace(location.pathname + location.search + '#/');
    return cleanup;
  }

  // Content: the index, every unit (for `prior`, distractors and romanization), letters.
  let index, units, letters, unit = null, lesson = null;
  const notLoaded = () => {
    // "Try again" draws the lesson anew in this place; leaving the screen must then clean up that one too
    let later = null, left = false;
    el.replaceChildren(loadFailed(async () => {
      const c = await render(el, route);
      if (left) { if (typeof c === 'function') c(); return; }
      later = c;
      const b = el.querySelector('.load-retry');
      if (b) b.focus();   // still not loaded: the focus stays on the button
    }, { title: 'Lesson' }));
    return () => { left = true; cleanup(); if (typeof later === 'function') later(); };
  };
  try {
    index = await content.loadIndex();
    units = await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)));
    letters = await content.loadLetters().catch(() => null);
  } catch {
    return notLoaded();
  }
  // S38 V3: a file that did not arrive is not a missing lesson. A word lesson also needs the units before its own:
  // their words are in its steps.
  if (!review) {
    const own = (index.units || []).findIndex(u => u.id === String(lessonId).split('.')[0]);
    if (isLetters ? !letters : units.slice(0, own + 1).some(u => !u)) return notLoaded();
  }
  const notAll = units.some(u => !u) || !letters;   // a review without a file: nothing is counted at its end
  units = units.filter(Boolean);
  if (review) {
    lesson = { id: 'review', title: 'Review' };
  } else if (isLetters) {
    lesson = letters && (letters.lessons || []).find(l => l.id === lessonId) || null;
  } else {
    for (const u of units) {
      const l = (u.lessons || []).find(x => x.id === lessonId);
      if (l) { unit = u; lesson = l; break; }
    }
  }
  if (!lesson) {
    el.replaceChildren(notFound({ title: "We can’t find that lesson" }));
    return cleanup;
  }
  // S6: a lesson the home path shows as locked can't be opened from its address: go home.
  if (!review && lockedOnPath(index, letters, lessonId, isLetters, settings)) {
    location.replace(location.pathname + location.search + '#/');
    return cleanup;
  }

  const items = new Map();
  for (const u of units) for (const it of u.items || []) items.set(it.id, it);
  const letterById = new Map(((letters && letters.letters) || []).map(l => [l.id, l]));
  const ids = content.contentIds(units, letters);
  const roms = romIndex(units, letters);
  // S5 / design 4: distractors come from at most the two units before this one (content-index order),
  // never from a later unit, so a first lesson never shows words the learner has not met.
  const unitAt = unit ? units.indexOf(unit) : -1;
  const pool = unitAt >= 0 ? units.slice(Math.max(0, unitAt - 2), unitAt).flatMap(u => u.items || []) : [];
  // S5: in a lesson and in review every unit's bank_avoid is in force (the pool holds every unit's items)
  const lessonAvoid = [...new Set(units.flatMap(u => u.bank_avoid || []))];

  // S11 F4: the unit that owns an item or a letter card, and whether it has a compiled note.
  const unitOfItem = new Map();
  for (const u of units) for (const it of u.items || []) unitOfItem.set(it.id, u);
  const unitById = new Map(units.map(u => [u.id, u]));
  function unitOfCard(cid) {
    if (!cid) return null;
    if (!cid.startsWith('L:')) return unitOfItem.get(cid) || null;
    const ll = ((letters && letters.lessons) || []).find(l => (l.letters || []).includes(cid.slice(2)));
    const uid = ll ? String(ll.id).split('.')[0] : isLetters ? String(lessonId).split('.')[0] : null;
    return uid ? unitById.get(uid) || null : null;
  }
  function notesLink(exercise) {
    const u = unitOfCard((exercise.itemIds || [])[0]);
    if (!u || !Array.isArray(u.note) || !u.note.length) return null;
    // `at`: the note opens at the part about this word; `from`: before the first answer nothing is saved yet to come back to
    const id = (exercise.itemIds || [])[0];
    const q = [items.has(id) ? `at=${encodeURIComponent(id)}` : '', !results.length && !review ? `from=${encodeURIComponent(lessonId)}` : ''].filter(Boolean).join('&');
    const a = h('a', { class: 'btn btn-quiet fb-notes', href: `#/notes/${encodeURIComponent(u.id)}${q ? `?${q}` : ''}`, 'data-unit': u.id },
      icon('book'), h('span', { text: 'Unit notes' }));
    // the place is already saved after each answer (S11 F4): no "leave?" question for this link
    a.addEventListener('click', () => { leaving = true; });
    return a;
  }

  // S11 F2: what a review run is built from: its cards, the learned pool, every unit's bank_avoid
  // (S5, as in a lesson) and the owning units' names and loan.
  function reviewPool(cards) {
    const learned = Object.keys(cards || {}).filter(id => cards[id] && ids.has(id));
    return [...learned.filter(id => !id.startsWith('L:')).map(id => items.get(id)).filter(Boolean),
      ...learned.filter(id => id.startsWith('L:'))];   // letters only lend their choices (as forLetters)
  }
  function reviewArgs() {
    const sess = review.ids.map(id => (id.startsWith('L:') ? id : items.get(id))).filter(Boolean);
    const owners = [...new Set(review.ids.map(unitOfCard).filter(Boolean))];
    const bankAvoid = lessonAvoid;
    const names = Object.assign({}, ...owners.map(u => exgen.namesMap(u)));
    const loan = Object.assign({}, ...owners.map(u => u.loan || {}));
    return { sess, bankAvoid, names, loan };
  }

  // `speak` needs E9's module; without it, lessons are made without speaking.
  let canSpeak = false, headStep = null;
  if (!isLetters && settings.speak) {
    try { await import('../ex/speak.js'); canSpeak = true; } catch { canSpeak = false; }
    try { ({ headStep } = await import('../ex/say.js')); } catch { headStep = null; }
  }

  // S16: stroke data for `letter_draw`; missing or unloadable = no draw steps, no message.
  let strokes = null;
  if (isLetters) {
    try {
      const s = await content.loadStrokes();
      strokes = s && s.letters && typeof s.letters === 'object' ? s : null;
    } catch { strokes = null; }
  }

  // S26 rule 12: a replay of a finished lesson has no intro cards (fixed for the run, so a resume
  // rebuilds the same steps)
  const isReplay = (() => {
    if (review || isLetters) return false;
    try { const pr = store.get('progress'); return !!(pr && pr.lessons && pr.lessons[lessonId] && pr.lessons[lessonId].done); } catch { return false; }
  })();
  // S32: a review may ask the situations whose lesson is behind the learner
  function metSituations() {
    const done = (store.get('progress') || {}).lessons || {};
    return units.flatMap(u => u.situations || []).filter(s => s && done[s.after] && done[s.after].done);
  }
  // The steps follow the learner's cards. S38: a run keeps what its steps were made from, so a review or a game in
  // between does not change them. This short text of the step list tells when they are others all the same (a run
  // saved before S38, or new content).
  const madeNow = () => ({ cards: session.freezeCards(review ? 'review' : isLetters ? 'letters' : 'lesson', store.get('cards'), ids),
    ...(isReplay ? { replay: true } : {}), ...(review || isLetters ? { way: 2, reads: !!settings.reads } : {}), ...(review ? { sits: metSituations().map(s => s.id) } : {}) });
  const signOf = list => list.map(e => `${e.type}:${(e.itemIds || []).join('+')}`).join(' ');
  function generate(seed, from) {
    const cards = session.thawCards(from.cards);
    if (review) {
      const a = reviewArgs(), rpool = reviewPool(cards);
      return exgen.forReview(a.sess, rpool, { seed, typing: settings.typing || 'tiles',
        letters: (letters && letters.letters) || [], bank_avoid: a.bankAvoid, names: a.names, loan: a.loan,
        cards, now: new Date(), speak: canSpeak, recall: true, way: from.way, reads: from.reads,
        situations: units.flatMap(u => u.situations || []).filter(s => s && (from.sits || []).includes(s.id)),
        built: (letters && letters.built) || {}, lessons: (letters && letters.lessons) || [] });
    }
    if (isLetters) {
      return exgen.forLetters(lesson, session.knownIds(cards, ids),
        { seed, built: letters.built, letters: letters.letters, lessons: letters.lessons,
          strokes: strokes ? strokes.letters : null, way: from.way, reads: from.reads, cards, items: [...items.values()] });
    }
    // prior goes in as item objects (looked up in every unit), so a card from a unit outside the
    // distractor pool still counts as prior exactly as before (design 4: the pool is smaller now)
    return exgen.forLesson(unit, lessonId, session.priorIds(cards, ids).map(id => items.get(id) || id),
      { seed, speak: canSpeak, typing: settings.typing || 'tiles', pool, replay: !!from.replay, bank_avoid: lessonAvoid,
        cards, now: new Date(), recall: true, situations: true, patterns: true });
  }

  // ---- run state ----
  let seed = 0;
  let exercises = [];
  let results = [];
  let queue = [];
  let pos = 0;
  let quiet = false;   // S32: "Can’t speak now": the later speaking steps are said in your head (S46)
  let askedAgain = false;
  let shown = 0;       // the widest the progress bar has been (it never goes back)
  let base = 0;        // seconds already spent before this sitting (resume)
  let t0 = Date.now();
  let ctrl = null;
  let finished = false;
  let lastAnswer;      // the answer given at this step (for a report)
  let keyOff = null;
  let mine = 0;
  let paintAt = 0;     // S11 F3: when the current step was first painted
  let answerAt = 0;

  const clock = activeClock();
  const onVis = () => { if (!el.isConnected) { document.removeEventListener('visibilitychange', onVis); return; } clock.visibility(); };
  document.addEventListener('visibilitychange', onVis);
  const elapsed = () => base + clock.read();

  el.__lesson = {
    get exercises() { return exercises; },
    queue: () => queue.slice(),
    pos: () => pos,
    current: () => (pos < queue.length ? { k: queue[pos], exercise: stepNow() } : null),
    results: () => results.slice(),
  };

  // ---- layout: top bar, stage, sheet ----
  const fill = h('span', { class: 'lp-fill' });
  const stepText = h('span', { class: 'visually-hidden lp-text' });
  const closeBtn = h('button', { type: 'button', class: 'lesson-close icon-btn', 'aria-label': 'Leave lesson' }, icon2('close'));
  const flagBtn = h('button', { type: 'button', class: 'lesson-report icon-btn', 'aria-label': 'Report a problem' }, icon2('flag'));
  const top = h('header', { class: 'lesson-top' },
    closeBtn,
    h('div', { class: 'lesson-progress' }, h('span', { class: 'lp-track', 'aria-hidden': 'true' }, fill), stepText),
    flagBtn);
  const stage = h('div', { class: 'lesson-stage' });
  const sheetSlot = h('div', { class: 'lesson-sheet-slot' });
  const page = h('section', { class: 'lesson', 'data-lesson': lessonId, 'data-kind': review ? 'review' : isLetters ? 'letters' : 'lesson' },
    h('h1', { class: 'visually-hidden', text: (isLetters && lessonHeading(lesson.id, letters && letters.lessons)) || lesson.title || (isLetters ? 'Letter lesson' : 'Lesson') }),
    top, stage, sheetSlot, ...kolamMargin());
  // S26 rule 11: the one-line acknowledgement of a skip, shown on the step that follows it
  const ack = h('p', { class: 'lesson-ack', role: 'status', 'aria-live': 'polite' });
  ack.hidden = true;
  const line = top.querySelector('.lesson-progress');
  line.append(ack);
  // S32 rule 29 (LRN-20): the line says what really happens to the step (`text`; '' clears it)
  const acked = new Set();   // S44 C6: the same words are said once in a run
  function setAck(text) {
    const say = text && !acked.has(text) ? text : '';
    if (say) acked.add(say);
    ack.hidden = !say;
    ack.classList.remove('is-past');
    ack.textContent = say;
    if (ack.parentNode !== line) line.append(ack);
  }
  // S44 C6: under the progress line, which stays in sight. S43 U1: a text too long for the bar stands over the step's
  // button, so the title of the step stays at its height
  function placeAck() {
    const bar = stage.querySelector(':scope > .ex > .ex-actions');
    if (ack.hidden || !bar || ack.getBoundingClientRect().bottom <= top.getBoundingClientRect().bottom + 1) return;
    const text = ack.textContent;
    ack.textContent = '';
    bar.prepend(ack);
    ack.textContent = text;   // set in its new place, so a screen reader still says it
  }
  // S38 F8: a recognition step that was missed comes back as its harder one
  const stepNow = () => session.stepAt(exercises, results, queue[pos]);
  const comesBack = k => queue.slice(results.length).includes(k);
  const skipText = (type, k) => (type === 'letter_draw' ? 'Skipped. You can write it later in Practice.'
    : comesBack(k) ? 'Skipped. It comes back once.' : 'Skipped.');
  if (review) { closeBtn.setAttribute('aria-label', 'Leave review'); page.dataset.review = review.kind; }

  closeBtn.addEventListener('click', () => router.go('#/'));
  flagBtn.addEventListener('click', () => openReport());

  // Q3h M1: a double click/tap on Continue must not also press the next card's Continue.
  // For a short while after a step renders, its Continue (and the Enter shortcut) is ignored.
  // Nothing changes visually; the button stays enabled.
  const GUARD_MS = 400;
  let guardUntil = 0;
  const guarded = () => performance.now() < guardUntil;
  stage.addEventListener('click', e => {
    if (!guarded() || !(e.target instanceof Element)) return;
    if (!e.target.closest('.ex-continue, .ex-skip-missing')) return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  const guardKey = e => {
    if (e.key !== 'Enter' || !guarded() || document.querySelector('.rp-backdrop')) return;
    if (!stage.querySelector('.ex-continue, .ex-skip-missing')) return;
    // Enter on another control (the flag, a Play button) keeps its own job
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('button, input, textarea, select, a[href], [role="button"], [role="radio"]')
      && !t.closest('.ex-continue, .ex-skip-missing')) return;
    e.preventDefault(); e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', guardKey, true);
  // S46 B: the writing pad's chime and buzz, behind the same setting; loaded at the first tap or key, as a sound may start
  // only after one
  let wsound = null, wsoundAsked = false;
  const wake = () => {
    if (wsound) { wsound.unlock(); return; }
    if (wsoundAsked || (store.get('settings') || {}).writeSounds === false) return;
    wsoundAsked = true;
    import('../write/sounds.js').then(m => { wsound = m; m.unlock(); }).catch(() => { wsoundAsked = false; });
  };
  for (const type of ['click', 'keydown']) page.addEventListener(type, wake, true);
  cleanups.push(() => window.removeEventListener('keydown', guardKey, true));
  function armGuard() {
    guardUntil = performance.now() + GUARD_MS;
    stage.dataset.guardUntil = String(guardUntil);
  }

  // Q3d m6: once a step's report is sent, its report buttons show "sent" and cannot send again.
  const reported = new Set();
  const stepKey = () => `${pos}:${pos < queue.length ? queue[pos] : 'end'}`;
  function markReported() {
    const sent = reported.has(stepKey());
    // stays focusable (aria-disabled, not disabled): a sent report's dialog returns focus here
    if (sent) flagBtn.setAttribute('aria-disabled', 'true'); else flagBtn.removeAttribute('aria-disabled');
    flagBtn.toggleAttribute('data-sent', sent);
    flagBtn.setAttribute('aria-label', sent ? 'Problem reported' : 'Report a problem');
    for (const b of page.querySelectorAll('.fb-report')) {
      b.disabled = sent;
      b.toggleAttribute('data-sent', sent);
      const s = b.querySelector('span:last-child');
      if (s) s.textContent = sent ? 'Reported' : 'Report';
    }
  }

  const guard = next => {
    if (finished || !results.length || leaving) return true;
    confirmLeave(next);
    return false;
  };
  if (el.isConnected) router.setGuard(guard);   // left while still loading: nothing to guard
  cleanups.push(() => router.dropGuard(guard));
  cleanups.push(() => { if (ctrl && ctrl.destroy) ctrl.destroy(); ctrl = null; });
  cleanups.push(() => { if (keyOff) keyOff(); keyOff = null; });
  const refit = () => {
    fitStep();
    const t = stage.querySelector('.ex-held');   // a turned phone: the title goes back into the flow
    if (t) { t.classList.remove('ex-held'); t.style.top = ''; }
  };
  window.addEventListener('resize', refit);
  cleanups.push(() => window.removeEventListener('resize', refit));
  if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (page.isConnected) fitStep(); });
  cleanups.push(() => audio.stop());
  cleanups.push(() => { delete el.__lesson; });
  let leaving = false;

  function updateProgress() {
    const n = queue.length || 1;
    const step = Math.min(pos + 1, queue.length);
    // S35: an answer moves the bar at once, and a step that comes back never moves it backwards
    shown = Math.max(shown, Math.min(100, Math.round((Math.max(pos, results.length) / n) * 100)));
    fill.style.width = `${shown}%`;
    stepText.textContent = `${step} of ${queue.length}`;
    page.dataset.step = String(step);
    page.dataset.steps = String(queue.length);
  }

  // ---- start / resume ----
  function begin(s, res = [], hush = false, from = madeNow()) {
    seed = s;
    made = from;
    quiet = hush;
    askedAgain = false;
    shown = 0;
    exercises = generate(seed, made);
    sign = signOf(exercises);
    results = res.slice();
    queue = session.queueOf(exercises, results);
    pos = results.length;
    base = results.length ? Number(results[results.length - 1].t) || 0 : 0;
    t0 = Date.now();
    clock.reset();
    finished = false;
    el.replaceChildren(page);
    showStep();
  }

  let sign = '', made = null;
  function newSeed() { return Math.floor(Math.random() * 2147483647); }

  // (b) a resume made with other typing / speaking settings is dropped: its exercises would differ.
  const runOpts = { typing: settings.typing, speak: settings.speak };
  if (!review && !isLetters) runOpts.gen = exgen.LESSON_GEN;   // S26: the paced step order
  let saved = session.loadResume(lessonId, runOpts);
  // S11: a review resume belongs to the same cards in the same order
  if (saved && review && JSON.stringify(saved.ids || []) !== JSON.stringify(review.ids)) saved = null;
  const from = (saved && saved.made) || madeNow();
  const valid = saved && saved.results.every(r => r && Number.isInteger(r.k) && r.k >= 0)
    && (() => { try { const list = generate(saved.seed, from); return saved.results.every(r => r.k < list.length) && (!saved.sign || saved.sign === signOf(list)); } catch { return false; } })();
  // S38: other steps because a file did not arrive: the half-done run waits for it
  if (saved && !valid && !review && saved.results.length && (notAll || (settings.speak && !isLetters && !canSpeak))) return notLoaded();
  if (valid && saved.results.length && notesBack === lessonId) {
    begin(saved.seed, saved.results, !!saved.quiet, from);   // S11 F4: back from the unit notes: carry on where it was
  } else if (valid && saved.results.length) {
    // design 2 #5: the lesson's own top row (close) and a progress bar, then the card
    const rClose = h('button', { type: 'button', class: 'lesson-close icon-btn resume-close', 'aria-label': 'Leave lesson' }, icon2('close'));
    rClose.addEventListener('click', () => router.go('#/'));
    const rFill = h('span', { class: 'lp-fill' });
    const box = h('section', { class: 'lesson-resume', 'data-card': '' },
      h('h1', { class: 'screen-title', text: lesson.title || (isLetters ? 'Letters' : 'Lesson') }),
      h('p', { text: review ? 'You were partway through this review.' : 'You were partway through this lesson.' }));
    // design 1 #12: how far the saved run got ("4 of 11 done")
    try {
      const total = session.queueOf(generate(saved.seed, from), saved.results).length;
      const done = Math.min(saved.results.length, total);
      if (total) {
        rFill.style.width = `${Math.round((done / total) * 100)}%`;
        box.append(h('div', { class: 'resume-bar' },
          h('span', { class: 'lp-track resume-track', role: 'progressbar', 'aria-label': review ? 'Review progress' : 'Lesson progress',
            'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(done) }, rFill),
          h('p', { class: 'resume-progress', text: `${done} of ${total} done` })));
      }
    } catch { /* no fraction */ }
    const cont = h('button', { type: 'button', class: 'btn btn-main resume-continue', text: 'Continue' });
    const over = h('button', { type: 'button', class: 'btn btn-secondary resume-over', text: 'Start over' });
    cont.addEventListener('click', () => begin(saved.seed, saved.results, !!saved.quiet, from));
    over.addEventListener('click', () => { session.clearResume(lessonId); begin(newSeed()); });
    box.append(h('div', { class: 'lesson-resume-actions' }, cont, over));
    el.replaceChildren(h('div', { class: 'lesson-resume-page' }, h('header', { class: 'lesson-top resume-top' }, rClose), box));
    try { cont.focus({ preventScroll: true }); } catch { /* ignore */ }
  } else if (valid) {
    begin(saved.seed, [], false, from); // a run saved before its first answer: nothing to offer, same exercises
  } else {
    const raw = session.savedRun(lessonId);
    if (saved) session.clearResume(lessonId);
    // Q3b minor 2: a resume dropped because typing / speaking changed says so in one line.
    const dropped = raw && Array.isArray(raw.results) && raw.results.length > 0
      && (!review || JSON.stringify(raw.ids || []) === JSON.stringify(review.ids));
    if (dropped) session.clearResume(lessonId);
    begin(newSeed());
    if (dropped) {
      // S26: a run saved with the old step order (same settings) was dropped for that reason
      const o = raw.opts || {};
      const genOnly = (saved && saved.made) || (!saved && (runOpts.gen || isLetters || review) && o.typing === runOpts.typing && !!o.speak === !!runOpts.speak);
      stage.before(h('p', { class: 'lesson-notice', role: 'status', text: genOnly
        ? `The app was updated, so this ${review ? 'review' : 'lesson'} starts again.`
        : saved ? `Your words changed since then, so this ${review ? 'review' : 'lesson'} starts again.`
        : `Settings changed, so this ${review ? 'review' : 'lesson'} starts again.` }));
    }
  }

  // ---- one step ----
  async function showStep() {
    const ticket = ++mine;
    if (ctrl && ctrl.destroy) ctrl.destroy();
    ctrl = null;
    if (keyOff) { keyOff(); keyOff = null; }
    sheetSlot.replaceChildren();
    markReported();
    stage.removeAttribute('data-answered');
    stage.removeAttribute('data-ready');
    stage.style.paddingBottom = '';
    lastAnswer = undefined;
    audio.stop();
    updateProgress();
    if (pos >= queue.length) { setAck(''); summary(); return; }
    const k = queue[pos];
    // 24 steps feel shorter with one word at the middle; a skip message is never replaced
    if (queue.length >= 16 && pos === Math.ceil(queue.length / 2) && !ack.textContent) setAck('Halfway there.');
    const exercise = stepNow();
    page.dataset.type = exercise.type;
    page.dataset.k = String(k);
    const ctx = { item: id => items.get(id) || null, settings, verdict: false,
      letters: letters ? letters.letters : [], built: letters ? letters.built : {}, letter: id => letterById.get(id) || null,
      strokes, byTe: itemByTe, retry: results.filter(r => r.k === k).length };   // S32 rule 25: how often this step was shown before
    let answered = false;
    paintAt = 0;
    // S46: after "Can’t speak now" a later speaking step shows its phrase to say in your head: never graded, never counted
    // as said aloud. After two of them speaking is offered once more.
    if (quiet && headStep && SPEAKING.has(exercise.type)) {
      if (!askedAgain && results.filter(r => r.state === 'skipped' && SPEAKING.has(exercises[r.k].type)).length === 3) { offerSpeaking(); return; }
      const it = exercise.item || items.get((exercise.itemIds || [])[0]);
      if (it) {
        ctrl = headStep(stage, { item: it, cx: makeCtx(ctx), onDone: () => {
          if (answered || ticket !== mine) return;
          answered = true;
          answerAt = performance.now();
          record(k, { correct: false, skipped: true, quiet: true });
          setAck('');
          next();
        } });
        arrive();
        return;
      }
    }
    const onAnswer = answer => {
      if (answered || ticket !== mine) return;
      answered = true;
      lastAnswer = answer;
      answerAt = performance.now();
      const skipped = !!(answer && typeof answer === 'object' && answer.skip);
      // S26 rule 11: a skip ("Can’t draw now", "Skip this one") says so in one line on the next step
      if (UNGRADED.has(exercise.type)) { record(k, null); setAck(skipped ? skipText(exercise.type, k) : ''); next(); return; }
      if ((answer && answer.quiet === true) || (exercise.type === 'speak' && answer === 'skip')) {
        quiet = true;
        record(k, { correct: false, skipped: true, quiet: true });
        setAck('Skipped. No speaking for now.');
        next();
        return;
      }
      // S32: a step the learner rates (say_recall) sends its finished result; the answer was on its own screen, so
      // there is no sheet: one line, and on.
      if (answer && typeof answer === 'object' && answer.self === true) {
        record(k, answer);
        // S38 F5: the learner's own rating, in neutral words
        setAck(answer.skipped ? skipText(exercise.type, k)
          : answer.correct ? 'Last one: you knew it.' : comesBack(k) ? 'Last one. You will say it aloud.' : answer.close ? 'Last one: you nearly knew it.' : '');
        next();
        return;
      }
      const res = grade.check(exercise, answer, settings);
      // B2: "Skip this one" when a listening clip won't play: no grade, no sheet, straight on.
      if (res.skipped && LISTEN.has(exercise.type)) { record(k, res); setAck(skipText(exercise.type, k)); next(); return; }
      holdStep();   // design 4 #5: before the step marks itself (a graded pool shrinks), so its top stays put
      try { ctrl && ctrl.showResult(res); } catch { /* a screen that can't mark itself still gets the sheet */ }
      record(k, res, answer);
      stage.setAttribute('data-answered', '');
      updateProgress();
      feedback(exercise, answer, res);
    };
    try {
      const c = await ex.render(exercise, stage, onAnswer, ctx);
      if (ticket !== mine) { if (c && c.destroy) c.destroy(); return; }
      ctrl = c;
      if (exercise.type === 'intro') {   // S11 F4: the unit's notes from the intro card
        const link = notesLink(exercise);
        const card = stage.querySelector('.intro-card');
        if (link && card) card.append(h('p', { class: 'intro-notes' }, link));
      }
      arrive();
    } catch {
      if (ticket !== mine) return;
      armGuard();
      paintAt = performance.now();
      stage.setAttribute('data-ready', String(results.length));
      // A type whose screen is not built yet (E9 speak, E11 letters): passed over as skipped.
      stage.replaceChildren(h('section', { class: 'ex ex-missing', 'data-type': exercise.type },
        infoRow("This exercise isn’t ready yet."),
        h('div', { class: 'ex-actions' }, Object.assign(h('button', { type: 'button', class: 'btn btn-main ex-skip-missing', text: 'Continue' }),
          { onclick: () => { if (answered) return; answered = true; record(k, UNGRADED.has(exercise.type) ? null : { skipped: true }); next(); } }))));
    }
  }

  // a step stands on the stage
  function arrive() {
    paintAt = performance.now();   // S11 F3: active time runs from here to the answer
    placeAck();
    fitStep();
    window.scrollTo({ top: 0, behavior: 'instant' });   // a new step starts at its top
    armGuard();
    stage.setAttribute('data-ready', String(results.length));
    focusStep();
  }

  // S46: asked once in a run, before a speaking step, two speaking steps after "Can’t speak now"
  function offerSpeaking() {
    const pick = yes => () => { if (askedAgain) return; askedAgain = true; quiet = !yes; showStep(); };
    const yes = h('button', { type: 'button', class: 'btn btn-main ask-speak-yes', text: 'Yes' });
    const no = h('button', { type: 'button', class: 'btn btn-secondary ask-speak-no', text: 'Not now' });
    yes.addEventListener('click', pick(true));
    no.addEventListener('click', pick(false));
    page.dataset.type = 'ask_speak';
    stage.replaceChildren(h('section', { class: 'ex ex-ask-speak', 'data-type': 'ask_speak' },
      h('h2', { class: 'ex-title', text: 'Can you speak now?' }),
      h('p', { class: 'ask-speak-p', text: 'The next step is a speaking step.' }),
      h('div', { class: 'ex-actions' }, yes, no)));
    arrive();
  }

  // S46 B: a right answer sounds and feels as on the writing pad, once, and never over a word that is still playing (the
  // last pair of a match): then it waits for the end of that word.
  let inARow = 0;
  function cheer(five) {
    const ticket = mine, start = performance.now(), a = audio.element();
    const busy = () => !a.paused && !a.ended;
    (function ring() {
      if (ticket !== mine || performance.now() - start > 4000) return;
      if (busy()) { setTimeout(ring, 80); return; }
      if (wsound) wsound.pass(five ? 3 : 1);
    })();
  }

  // Q3d m5: on arrival at a step, focus goes to the step heading unless the screen already
  // focused its own control (a typing box); never left on BODY.
  function focusStep() {
    const a = document.activeElement;
    if (a && a !== document.body && stage.contains(a)) return;
    if (document.querySelector('.rp-backdrop')) return;
    const head = stage.querySelector('.ex-title, .ex-title-small, h2, h1');
    const first = [...stage.querySelectorAll('button, input, textarea, [tabindex="0"]')]
      .find(b => !b.disabled && !b.hidden && b.offsetParent !== null);
    const target = head || first;
    if (!target) return;
    if (target === head && !head.hasAttribute('tabindex')) head.setAttribute('tabindex', '-1');
    try { target.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function record(k, res, answer = null) {
    const e = session.entry(exercises, results, k, res, elapsed(), answer);
    // S11 F3: active seconds of this step (first paint to answer), capped at 60
    const now = answerAt || performance.now();
    answerAt = 0;
    e.a = paintAt ? Math.min(60, Math.max(0, Math.round((now - paintAt) / 100) / 10)) : 0;
    results.push(e);
    queue = session.queueOf(exercises, results);
    session.saveResume(lessonId, seed, results, runOpts,
      { ...(review ? { kind: review.kind, ids: review.ids } : {}), quiet, sign, made, total: queue.length });
  }

  function next() {
    pos = results.length;
    showStep();
  }

  // design 2 #4 / design 3 #2: after answering, the learner's answer (and the question, when both
  // fit) stays fully visible between the header and the sheet, and nothing is left half cut by the
  // header or the sheet: a block that cannot fit goes fully out of sight instead. Candidate scroll
  // positions are tried and measured (no paint happens in between), and the best one is kept.
  const ATOMS = ['.ex-title', '.ex-title-small', '.ex-prompt-listen', '.speak-prompt', '.intro-card', '.letter-card', '.lx-say',
    '.lb-result', '.lx-grid > *', '.choice', '.match-row', '.tile', '.answer-line', '.type-input', 'textarea',
    '.howto-btn', '.howto', '.audio-btn', '.speak-rec-row', '.speak-plays .btn', '.chip', '.btn', 'p', 'h2', 'h3',
    'label', '.te', '.rom', '.en', '.caption', 'img', 'svg'].join(', ');
  function keepInView(sheet, onSheet = false) {   // onSheet: the question and the answer both stand on the sheet
    const ex = stage.querySelector('.ex');
    if (!ex || !sheet.isConnected) return;
    for (const c of ex.querySelectorAll('.kiv-cut, .kiv-frame, .kiv-fold')) c.classList.remove('kiv-cut', 'kiv-frame', 'kiv-fold');
    for (const c of ex.querySelectorAll('.kiv-up')) { c.style.marginTop = ''; c.classList.remove('kiv-up'); }
    // S43 U1: the air liftStep gave the step, and what is left of it over this sheet
    const airy = ex.querySelector(':scope > .ex-air');
    let air = airy ? parseFloat(airy.dataset.air) : 0;
    const setAir = n => { air = Math.max(0, Math.floor(n)); airy.style.setProperty('--air', `${air}px`); };
    if (airy) setAir(air);
    ex.classList.remove('kiv-tight', 'kiv-small');
    // S41 M1: a finished board is a plain list: only as far up as it takes to stand above the sheet, never past its
    // first row; a longer one runs under the sheet and is scrolled like any page
    const list = ex.querySelector('.match-done');
    if (list) {
      const S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight), r = list.getBoundingClientRect();
      const by = Math.min(Math.max(0, r.bottom + 12 - S), r.top - top.getBoundingClientRect().bottom - 8);
      window.scrollBy({ top: by, behavior: 'instant' });
      sheet.classList.toggle('fb-clear', list.getBoundingClientRect().bottom <= S);
      return;
    }
    const y0 = window.scrollY;
    // room to scroll a cut prompt fully out under the header: spare space under the step, trimmed
    // to what the chosen position needs at the end
    const baseMax = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
    stage.style.paddingBottom = `${window.innerHeight}px`;
    const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
    let held = ex.querySelector('.ex-held');
    // a very low window: the title gives way when the question fits only without it
    const asked = held && ex.querySelector('.ex-prompt, .ex-prompt-listen, .speak-prompt, .lx-say');
    if (asked) {
      const need = asked.getBoundingClientRect().height + 8, S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
      if (need > S - held.getBoundingClientRect().bottom && need <= S - top.getBoundingClientRect().bottom) { held.classList.remove('ex-held'); held.style.top = ''; held = null; }
    }
    const edge = () => Math.max(top.getBoundingClientRect().bottom, held ? held.getBoundingClientRect().bottom : 0);
    const all = [...ex.querySelectorAll(ATOMS)].filter(b => b.offsetParent !== null && !b.closest('.ex-actions, .tile-probe, .ex-held')
      && !b.matches('.audio-msg:empty') && b.getBoundingClientRect().height > 0);
    // a prompt card is judged by what is in it (its frame may run under the header; its words may not)
    const FRAMES = '.ex-prompt-listen, .speak-prompt, .intro-card, .letter-card, .lx-say';
    const frames = all.filter(b => b.matches(FRAMES));
    // S43 U3: a choice that was neither picked nor right is background now: it may run under the sheet like any page
    // (S44 C1: so are the tiles left in a word bank)
    const spare = [...ex.querySelectorAll('[aria-checked="true"]')].some(b => b.matches('.choice'))
      ? [...ex.querySelectorAll('.choice')].filter(c => !c.matches('[aria-checked="true"], .is-answer')) : [...ex.querySelectorAll('.bank .tile')];
    const inner = all.filter(b => !b.matches(FRAMES) && !spare.some(c => c.contains(b)));
    const atoms = inner.filter(b => !inner.some(o => o !== b && o.contains(b)));
    if (!atoms.length) { stage.style.paddingBottom = ''; return; }
    const answerEl = ex.querySelector('[aria-checked="true"], .answer-line, textarea, input[type="text"], .match-done, .lb-forms') || atoms[atoms.length - 1];
    // S35 (UX-03): after a wrong pick, the picked and the right choice count as one block, both in sight. When the
    // gap cannot hold the choices between them, those fold away.
    const isChoice = answerEl.matches('.choice');
    // S40: "Build what you hear": what the answer was is the row of forms, not the words above it
    const isForms = answerEl.matches('.lb-forms') && !!answerEl.querySelector('.lb-row');
    // S41 M3: and the row of letters over it
    const forms = isForms ? answerEl.querySelector('.lb-row') : null, letters = isForms ? ex.querySelector('.lb-cons-row') : null;
    let pair = isChoice ? [answerEl, ...ex.querySelectorAll('.choice.is-answer')] : isForms ? [letters, forms].filter(Boolean) : [answerEl];
    const own = l => pair.some(a => a.contains(l) || l.contains(a));
    const ansRect = () => {
      const rs = pair.map(a => a.getBoundingClientRect());
      const t = Math.min(...rs.map(r => r.top)), b = Math.max(...rs.map(r => r.bottom));
      return { top: t, bottom: b, height: b - t };
    };
    const room = () => Math.min(sheet.getBoundingClientRect().top, window.innerHeight) - edge() - 8 - 24;
    const promptEl = ex.querySelector('.ex-prompt, .ex-prompt-listen, .speak-prompt, .lx-say');
    const both = () => ansRect().bottom - (promptEl || answerEl).getBoundingClientRect().top;
    let S0 = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    // S44 C1: what is marked stands clear of the sheet already: nothing moves, shrinks or goes. No fade over it either.
    // (a second look at a page this sheet has scrolled already: the title may not stand on half a line)
    const sliced = () => shifted.has(ex) && atoms.some(l => { const b = l.getBoundingClientRect(); return b.top < edge() - 0.5 && b.bottom > edge() + 0.5; });
    const calm = () => {
      const r = ansRect();
      if (r.top < edge() - 0.5 || r.bottom > S0 - 3) return false;
      if (sliced()) return false;
      const under = [...atoms, ...spare].some(l => { const b = l.getBoundingClientRect(); return b.top < S0 && b.bottom > S0 + 0.5; });
      sheet.classList.toggle('fb-clear', !under || r.bottom > S0 - 23.5);
      stage.style.paddingBottom = window.scrollY > baseMax ? `${Math.ceil(window.scrollY - baseMax)}px` : '';
      return true;
    };
    if (calm()) return;
    sheet.classList.add('fb-tight');   // a closer sheet, then a few px with the title, before anything else moves
    S0 = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    if (calm()) return;
    if (stage.dataset.room && (isChoice || isForms)) {   // S45 E: large answers: a still lower sheet, so that they stay where they are
      const norom = sheet.classList.contains('fb-norom');
      sheet.classList.add('fb-norom');
      S0 = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
      if (calm()) return;
      sheet.classList.toggle('fb-norom', norom);
      S0 = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    }
    { const need = Math.ceil(ansRect().bottom - S0 + 4), above = held ? held.getBoundingClientRect().top - top.getBoundingClientRect().bottom : 0;
      if (need > 0 && need <= Math.min(20, above - 2)) {
        held.classList.remove('ex-held'); held.style.top = '';
        window.scrollBy({ top: need, behavior: 'instant' });
        if (calm()) return;
        window.scrollTo({ top: y0, behavior: 'instant' });
        held.style.top = `${held.getBoundingClientRect().top}px`; held.classList.add('ex-held');
      } }
    // S39 L4: also when the sheet would stand on one of them: the page need not move then
    const tooTall = () => both() > room() || ansRect().bottom > S0 - 23.5;
    // S43 U3, S44 C1: every choice keeps its place. Only on a phone, when the sheet would cover a marked one, do others give
    // way: those between the marked one in sight (it stays where it is) and the covered one, from the last up
    const covered = () => ansRect().bottom > S0 - 4;
    if (isChoice && covered() && !wide()) {
      const y = c => c.getBoundingClientRect().top, marked = [...pair].sort((a, b) => y(a) - y(b));
      const last = marked[marked.length - 1], seen = marked.filter(c => c.getBoundingClientRect().bottom <= S0 - 4).pop();
      for (const c of spare.filter(c => y(c) < y(last) && (!seen || y(c) > y(seen))).reverse()) {
        if (!covered()) break;
        c.classList.add('kiv-fold');
      }
      if (seen && !covered() && !sliced()) { sheet.classList.add('fb-clear'); stage.style.paddingBottom = ''; watchBack(); return; }
    }
    if (isChoice && tooTall()) {   // a few pixels short: closer rows are enough
      ex.classList.add('kiv-tight');
      if (tooTall()) ex.classList.remove('kiv-tight');
    }
    // then the air under the question, as much of it as it takes
    if (airy && air && tooTall()) setAir(air - Math.max(both() - room(), ansRect().bottom - (S0 - 24)));
    if (isForms && tooTall() && !wide()) {
      ex.classList.add('kiv-small');   // S44 C1: smaller tiles before the row labels, and those before a row
      if (tooTall()) for (const c of ex.querySelectorAll('.lb-prompt .listen-hint, .lb-board .caption')) c.classList.add('kiv-fold');
    }
    // S40: still too much for the gap: the question gets smaller before anything is taken out of sight
    if ((isChoice || isForms) && both() > room() && !(isForms && wide())) ex.classList.add('kiv-tight');
    if (letters && ansRect().height > room()) { if (!wide()) letters.classList.add('kiv-fold'); pair = [forms]; }
    // S41 M4: no room for all of it: the tile the sheet talks about
    const bad = isForms || answerEl.matches('.answer-line') ? answerEl.querySelector('.is-wrong') : null;
    let gone = null;
    if (bad && !isForms && held && both() > room()) { gone = held; held.classList.remove('ex-held'); held.style.top = ''; held = null; }   // its title may go, not the question
    if (bad && ansRect().height > room()) pair = [bad];
    // S44: no room for the picked and the right choice together: the picked one alone, if need be without the title over it
    // (the sheet names both)
    if (isChoice && ansRect().height > room()) {
      const one = answerEl.getBoundingClientRect().height;
      if (one > room() && held && one <= S0 - top.getBoundingClientRect().bottom - 32) { gone = held; held.classList.remove('ex-held'); held.style.top = ''; held = null; }
      if (one <= room()) pair = [answerEl];
    }
    // a gap too low for the pair (a phone on its side) keeps the question instead: the sheet names both answers
    const pairFirst = (isChoice || isForms || !!bad) && ansRect().height <= room();
    // S26 rule 10 (N13): the question (its prompt) is kept in sight above the sheet when it fits
    const measure = () => {
      const Hh = edge(), H = Hh + 8;   // the header (and the title held under it), and it with its fade
      const S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
      let cuts = 0, seen = 0;
      const edges = [];
      const ar = ansRect();
      for (const l of atoms) {
        const r = l.getBoundingClientRect();
        // cut: partly hidden by the header or by the sheet
        const v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
        if (v > 0.5 && v < r.height - 0.5) cuts += 1;
        else if (v >= r.height - 0.5 && r.top < ar.top) seen += 1;
        edges.push(r.top - H, r.bottom - S, r.bottom - Hh, r.top - S);
      }
      // design 4 #4: a whole block left inside the sheet's fade reads as sliced too
      let fades = 0;
      for (const l of atoms) {
        if (own(l)) continue;
        const r = l.getBoundingClientRect();
        if (r.height < 0.5) continue;   // folded
        if (r.bottom > S - 23.5 && r.top < S - 0.5 && r.bottom - r.top > 0.5 && Math.min(r.bottom, S) - Math.max(r.top, Hh) > 0.5) fades += 1;
        edges.push(r.bottom - S + 24);
      }
      let frameCuts = 0;
      for (const f of frames) {
        const r = f.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
        // a card that would fit whole counts as cut; one taller than the gap may run under the header
        if (v > 0.5 && v < r.height - 0.5) { if (r.height <= S - H) cuts += 1; else frameCuts += 1; }
        edges.push(r.top - H, r.bottom - S, r.bottom - Hh, r.top - S);
      }
      const fits = ar.height <= S - H;
      // 0: the answer shown whole (or, too tall for the gap, its end with whole tiles / cards);
      // 1: the answer out of the gap altogether; 2: the answer cut
      const av = Math.min(ar.bottom, S) - Math.max(ar.top, Hh);
      let answerOk = fits ? (ar.top >= H - 0.5 && ar.bottom <= S + 0.5 ? 0 : av <= 0.5 ? 1 : 2) : av <= 0.5 ? 1 : 2;
      // the answer's end under the sheet's 24px fade: avoided when nothing gets cut for it
      const fadeHit = answerOk === 0 && ar.bottom > S - 23.5 && ar.bottom <= S + 0.5 ? 1 : 0;
      if (!fits) {
        let parts = [...answerEl.querySelectorAll('.tile, .match-row')].filter(t => !t.closest('.tile-probe'));
        if (!parts.length) parts = [...answerEl.querySelectorAll('.te, .rom, .en, svg')].filter(t => t.getBoundingClientRect().height > 0);
        let whole = 0, cut = 0;
        for (const t of parts) {
          const r = t.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
          if (v >= r.height - 0.5) whole += 1; else if (v > 0.5) cut += 1;
          edges.push(r.top - H, r.bottom - S, r.top - S, r.bottom - Hh);
        }
        if (ar.bottom <= S + 0.5 && (parts.length ? whole > 0 && !cut : ar.bottom - H >= 48)) answerOk = 0;
        else if (cut) answerOk = 2;
      }
      edges.push(ar.top - H, ar.bottom - S, ar.bottom - S + 24);
      let promptOff = 0;
      if (promptEl && !promptEl.contains(answerEl)) {
        const pr = promptEl.getBoundingClientRect();
        // fits: judged against the header's stuck height (at a small scroll it can still sit lower)
        if (pr.height > 0 && pr.height <= S - H - 24) promptOff = pr.top >= H - 0.5 && pr.bottom <= S - 23.5 ? 0 : 1;
        edges.push(pr.top - H, pr.bottom - S + 24);
      }
      return { y: window.scrollY, key: [...(pairFirst ? [answerOk, promptOff] : [promptOff, answerOk]), cuts, frameCuts, fadeHit, fades, -seen, Math.abs(window.scrollY - y0)], edges };
    };
    const better = (p, q) => { for (let i = 0; i < p.key.length; i++) if (p.key[i] !== q.key[i]) return p.key[i] < q.key[i]; return false; };
    const at = y => { window.scrollTo({ top: y, behavior: 'instant' }); return measure(); };
    let best = measure();
    const tried = new Set([Math.round(best.y)]);
    let round = [best];
    // a sheet up to the title leaves nothing to look for: the page stays where it is
    const none = Math.min(sheet.getBoundingClientRect().top, window.innerHeight) - edge() < 40;
    for (let pass = 0; pass < (none ? 0 : 2); pass++) {
      const next = [];
      for (const m of round) {
        for (const e of [...m.edges, -m.y, maxY - m.y]) {
          const y = Math.round(Math.min(maxY, Math.max(0, m.y + e)));
          if (tried.has(y)) continue;
          tried.add(y);
          const r = at(y);
          next.push(r);
          if (better(r, best)) best = r;
        }
      }
      round = [best].filter(r => next.includes(r));
      if (!round.length) break;
    }
    // S39 L3: a few px are taken from the gap under the question instead: the page and the question stay where they were
    const px = best.y - y0, below = promptEl && promptEl.parentElement === ex ? promptEl.nextElementSibling : null;
    if (px > 0 && below && px <= parseFloat(getComputedStyle(ex).rowGap) - 4 + air) { below.style.marginTop = `${air - px}px`; below.classList.add('kiv-up'); best = { ...best, y: y0 }; }
    stage.style.paddingBottom = best.y > baseMax ? `${Math.ceil(best.y - baseMax)}px` : '';
    window.scrollTo({ top: best.y, behavior: 'instant' });
    if (best.y !== y0) shifted.add(ex);
    // whatever still straddles the header or the sheet (no position avoided it) is taken out of
    // sight whole rather than shown half cut; the answer itself never is
    const Hh = edge(), S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    if (gone && gone.getBoundingClientRect().top < top.getBoundingClientRect().bottom - 0.5) gone.classList.add('kiv-cut');   // never sliced by the header
    if (held && held.getBoundingClientRect().bottom > S + 0.5) held.classList.add('kiv-cut');   // the sheet covers it (and names it)
    // (design 4 #4: the sheet's 24px fade counts as the sheet)
    for (const l of atoms) {
      if (own(l)) continue;
      const r = l.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
      if ((v > 0.5 && v < r.height - 0.5) || (v > 0.5 && r.bottom > S - 23.5)) l.classList.add('kiv-cut');
    }
    // S39: "Pick the letter" does not stay behind alone when its tiles are out of sight
    for (const c of ex.querySelectorAll('.lb-board .caption')) {
      const tiles = c.nextElementSibling ? [...c.nextElementSibling.querySelectorAll('.tile')] : [];
      if (tiles.length && tiles.every(t => t.classList.contains('kiv-cut') || t.getBoundingClientRect().top >= S)) c.classList.add('kiv-cut');
    }
    // the answer box itself stays, but a frame the header or the sheet's fade would slice is dropped
    { const r = answerEl.getBoundingClientRect();
      if (answerEl.matches('.answer-line, .lb-forms') && (r.top < Hh - 0.5 || r.bottom > S - 23.5) && r.bottom > Hh && r.top < S) answerEl.classList.add('kiv-frame'); }
    // a card frame left as an empty sliver (nothing in it fully in sight) goes too
    for (const f of frames) {
      if (f.contains(answerEl)) continue;
      const r = f.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
      if (!(v > 0.5 && (v < r.height - 0.5 || r.bottom > S - 23.5))) continue;
      const shown = atoms.some(l => f.contains(l) && !l.classList.contains('kiv-cut') && (() => {
        const q = l.getBoundingClientRect(); return Math.min(q.bottom, S) - Math.max(q.top, Hh) >= q.height - 0.5; })());
      f.classList.add(shown ? 'kiv-frame' : 'kiv-cut');
    }
    if (onSheet || isChoice || isForms) for (const a of pair) {   // S40: a slice of a choice says nothing: the sheet names both
      const r = a.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
      if (v > 0.5 && v < r.height - 0.5) a.classList.add('kiv-cut');
    }
    // S44: large text can leave only a strip over the sheet: a tile or choice cut through its letters says nothing there
    if (S - Hh < 140) for (const t of [...answerEl.querySelectorAll('.tile'), ...spare]) {
      const r = t.getBoundingClientRect(), v = Math.min(r.bottom, S) - Math.max(r.top, Hh);
      if (v > 0.5 && v < r.height * 0.85) t.classList.add('kiv-cut');
    }
    // S44: the mark of a tile behind the sheet does not look out over it
    for (const m of ex.querySelectorAll('.tile-mark')) { const r = m.getBoundingClientRect(); if (r.height && r.top < S && r.bottom > S + 0.5) m.classList.add('kiv-cut'); }
    // S39: nothing runs under the sheet: no fade over the last line above it
    sheet.classList.toggle('fb-clear', ![...atoms, ...spare].some(l => { const r = l.getBoundingClientRect(); return !l.classList.contains('kiv-cut') && r.height > 0.5 && r.top < S && r.bottom > S + 0.5; }));
    watchBack();
    // S38: what was put away comes back as soon as the learner scrolls: everything can be looked at again
    function watchBack() {
      const yKept = window.scrollY;
      const back = () => {
        if (keptScroll !== back) { window.removeEventListener('scroll', back); return; }
        if (sheet.isConnected && Math.abs(window.scrollY - yKept) < 4) return;   // a page may have only a few pixels to go
        window.removeEventListener('scroll', back);
        if (!sheet.isConnected) return;
        const t = answerEl.getBoundingClientRect().top;
        for (const c of ex.querySelectorAll('.kiv-cut, .kiv-frame, .kiv-fold')) c.classList.remove('kiv-cut', 'kiv-frame', 'kiv-fold');
        sheet.classList.remove('fb-clear');
        const d = answerEl.getBoundingClientRect().top - t;
        if (Math.abs(d) > 1) window.scrollBy({ top: d, behavior: 'instant' });
      };
      keptScroll = back;
      window.addEventListener('scroll', back, { passive: true });
    }
  }
  let keptScroll = null;
  const shifted = new WeakSet();   // the steps keepInView has scrolled

  // S38: with large text the sheet can leave no room for the question. Its words then stand on the sheet (S39 L6:
  // on a line of their own under the title; not after a right answer, and not for a match).
  function questionOnSheet(sheet) {
    if (sheet.dataset.state === 'right' || stage.querySelector('.match-done')) return;
    const q = stage.querySelector('.ex-prompt, .ex-prompt-listen, .speak-prompt, .lx-say'), title = stage.querySelector('.ex-title');
    const words = q && !q.matches('.ex-prompt-listen, .lx-say') ? [...q.querySelectorAll(q.matches('.pat-ask') ? '.pat-goal .en' : '.te, .en')].filter(e => e.offsetParent && !e.closest('button') && !e.parentElement.closest('.te, .en')) : [];
    const Hh = top.getBoundingClientRect().bottom, S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    const seen = e => { const r = e.getBoundingClientRect(); return !e.closest('.kiv-cut') && r.height > 0 && r.top >= Hh - 0.5 && r.bottom <= S + 0.5; };
    // S41: a question that slid under the title is not in sight either
    const held = title && title.classList.contains('ex-held') ? title.getBoundingClientRect().bottom : 0;
    const clear = e => seen(e) && e.getBoundingClientRect().top >= held - 4;
    // a question that is only heard: its title, its play button or the word it now shows is enough
    if (words.length ? words.every(clear) : [title, ...(q ? q.querySelectorAll('button, .te') : [])].filter(Boolean).some(seen)) return;
    // S44: the right answer on the sheet is that word already: only the title is said then
    const bare = e => e.textContent.normalize('NFC').replace(/[\s.,?!“”]+/g, ''), there = [...sheet.querySelectorAll('.fb-answer .te, .fb-answer .en')].map(bare);
    if (words.every(w => there.includes(bare(w)))) words.length = 0;
    if (!words.length && title && seen(title)) return;
    const line = h('p', { class: 'fb-question' }, title ? h('span', { class: 'caption', text: title.textContent.trim() }) : null, ' ',
      words.length ? h('span', { class: 'fb-q-prompt' }, words.flatMap((w, i) => { const c = w.classList.contains('te') ? 'te' : 'en';
        return [i ? ' ' : null, h('span', { class: c, lang: c, text: w.textContent.trim() })]; })) : null);
    if (!line.textContent.trim()) return;
    // S43 U2: one order at every text size: verdict, reason, right answer, then this
    const body = sheet.querySelector('.fb-body');
    ([...body.querySelectorAll(':scope > .fb-own, :scope > .fb-answer')].pop() || body.querySelector(':scope > .fb-why, :scope > .fb-head')).after(line);
    fitSheet(sheet);
    keepInView(sheet, true);
    // S44: the title still stands above: the sheet does not say it a second time
    const t = title && title.getBoundingClientRect();
    if (t && words.length && !title.matches('.kiv-cut') && t.top >= top.getBoundingClientRect().bottom - 1 && t.bottom <= sheet.getBoundingClientRect().top) {
      line.querySelector('.caption').remove();
      fitSheet(sheet);
      keepInView(sheet, true);   // the sheet is a line lower now
    }
  }

  // S43 U2: the learner's own answer stays in sight above the sheet; where there is no room for it, the sheet says it
  function ownOnSheet(sheet, exercise, answer) {
    if (sheet.dataset.state === 'right' || answer == null || typeof answer === 'object' && !Array.isArray(answer)) return;
    const mine = stage.querySelector('.choice[aria-checked="true"], .answer-line, textarea, .type-input');
    if (!mine) return;
    const Hh = top.getBoundingClientRect().bottom, S = Math.min(sheet.getBoundingClientRect().top, window.innerHeight);
    const shown = e => { const r = e.getBoundingClientRect(); return !e.closest('.kiv-cut') && r.height > 0 && r.top >= Hh - 1 && r.bottom <= S + 1; };
    const parts = mine.matches('.answer-line') ? [...mine.querySelectorAll('.tile')] : [mine];
    if (parts.every(shown)) return;
    const c = mine.matches('.choice') ? (exercise.choices || [])[answer] : null;
    const said = mine.matches('.choice') ? String(c && typeof c === 'object' ? c.te || '' : c || '')
      : Array.isArray(answer) ? answer.join(' ') : String(answer);
    const bare = s => s.normalize('NFC').replace(/[\s.,?!“”]+/g, '');
    if (!bare(said) || [...sheet.querySelectorAll('.fb-body > .fb-why, .fb-body > .ex-info')].some(e => bare(e.textContent).includes(bare(said)))) return;
    const typed = !mine.matches('.choice') && !Array.isArray(answer);
    const line = noteNode('p', `fb-own${typed ? ' fb-typed' : ''}`, `${typed ? 'You typed' : mine.matches('.choice') ? 'You picked' : 'You built'}: ${said}`);
    const body = sheet.querySelector('.fb-body');
    (body.querySelector(':scope > .fb-answer') || body.querySelector(':scope > .fb-why, :scope > .fb-head')).after(line);
    fitSheet(sheet);
    keepInView(sheet, !!sheet.querySelector('.fb-question'));
  }

  // S35 (UX-03): the answer is on the sheet without a scroll: first tighter, then a taller sheet
  function fitSheet(sheet) {
    const b = sheet.querySelector('.fb-body');
    // S43 U2: then the question said again and the romanization in the reason fold (behind "More"), before the sheet takes
    // the page. S44 C3: that of the answer never does. Last, which word comes next: the answer under it shows that
    for (const cls of ['fb-tight', 'fb-tall', 'fb-noq', 'fb-norom', 'fb-max', 'fb-nonext']) if (b.scrollHeight - b.clientHeight > 2) sheet.classList.add(cls);
  }

  // S39 L4: when the sheet opens the title stays on its line; what stands under it scrolls away beneath it
  function holdStep() {
    ack.classList.add('is-past');   // said once
    const t = stage.querySelector('.ex > .ex-title, .ex > .ex-head');
    if (!t || stage.querySelector('.match-done')) return;   // S41 M1: a finished board is a list: its title scrolls away with it
    const y = t.getBoundingClientRect().top;
    if (y >= top.getBoundingClientRect().bottom - 0.5) { t.style.top = `${y}px`; t.classList.add('ex-held'); }
    // S44: what scrolls away under the title does not show again between it and the bar
    const ex = t.parentElement;
    const over = () => {
      if (!t.isConnected) { window.removeEventListener('scroll', over); return; }
      const gap = t.getBoundingClientRect().top - Math.max(top.getBoundingClientRect().bottom, ex.getBoundingClientRect().top + 2);
      t.style.setProperty('--over', `${Math.max(0, Math.floor(gap))}px`);
    };
    window.addEventListener('scroll', over, { passive: true });
  }

  // S39 L4: every choice stands above the bar when the step opens, where the window can hold them: closer lines
  // (data-fit 1), then low rows (2). A step that is too long either way keeps its normal spacing.
  function fitStep() {
    if (!fitRoom()) {
      fitChoices();
      fitLow();
    }
    liftStep();
  }

  // S45 E: large where there is room. --room (1 to 0) sets the size of the Telugu answers, of the letter being taught and
  // of the letter tiles (ex.css); the largest one that fits without a scroll and stays clear of the answer sheet is
  // taken, with the closer gaps (data-fit, data-low) where they are needed. No size fits: the sizes of S39 L4 and S44 C1.
  // The same step in the same width never grows again: nothing changes under the finger.
  const ROOMS = [1, .8, .6, .4, .2];
  const LOW_SHEET = { choice_te_en: 268, choice_en_te: 244, listen_choice: 244, pattern_ask: 244, situation: 268, letter_sound: 250, letter_name: 240, letter_build: 260 };   // with .fb-tight
  let roomed = null;
  function fitRoom() {
    if (stage.hasAttribute('data-answered')) return !!stage.dataset.room;
    delete stage.dataset.room;
    const step = stage.querySelector(':scope > .ex'), type = pos < queue.length ? stepNow().type : '';
    if (!step || type === 'letter_draw') return false;
    for (const e of step.querySelectorAll('.ex-air')) e.classList.remove('ex-air');   // liftStep gives it anew
    fitPair(step);
    const large = window.matchMedia('(min-width: 48em) and (min-height: 43.75em)').matches;
    if (!large && !step.querySelector('.choice-te, .lx-say, .lb-row')) return false;
    const last = LIFT[type] && [...step.querySelectorAll('.choice, .lb-row')].pop();
    const sheet = wide() && rootFont() < 19.2 ? 176 : rootFont() < 19.2 && LOW_SHEET[type] || sheetHigh(type);
    const fits = () => {
      if (document.scrollingElement.scrollHeight - innerHeight > 1) return false;
      if (!last) return true;
      const rows = type === 'letter_build' && !step.querySelector('.lb-forms .lb-row') ? step.querySelector('.lb-row .tile').offsetHeight + 36 : 0;
      return last.getBoundingClientRect().bottom + scrollY + rows <= innerHeight - sheet - 4;
    };
    const tight = type === 'letter_build' ? ['low', '1', '2'] : step.querySelector('.choices') ? ['fit', '1', ...(step.querySelector('.choice-te') ? [] : ['2'])] : ['fit'];
    const from = roomed && roomed.step === step && roomed.width === innerWidth ? roomed.k : 1;
    stage.style.setProperty('--fit-pad', '2px');
    for (const k of ROOMS.filter(n => n <= from)) {
      stage.dataset.room = String(k);
      stage.style.setProperty('--room', String(k));
      for (const n of ['', ...tight.slice(1)]) {
        delete stage.dataset.fit;
        delete stage.dataset.low;
        if (n) stage.dataset[tight[0]] = n;
        if (fits()) { roomed = { step, width: innerWidth, k }; return true; }
      }
    }
    delete stage.dataset.room;
    roomed = { step, width: innerWidth, k: 0 };
    return false;
  }

  // S45 E: "Easy to mix up": both letters in one size, as large as the wider one may be in its box
  function fitPair(step) {
    const two = [...step.querySelectorAll('.la-glyph')];
    for (const g of two) g.style.fontSize = '';
    const by = Math.min(1, ...two.map(g => { const r = document.createRange(); r.selectNodeContents(g); const c = getComputedStyle(g.parentElement);
      return (g.parentElement.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) / (r.getBoundingClientRect().width || 1); }));
    if (by < 1) for (const g of two) g.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(g).fontSize) * by)}px`;
  }

  // S44 C1: how high the answer sheet will be, by kind of step (LIFT, at normal text); from 768 px it has two columns
  const wide = () => window.innerWidth >= 768;
  const rootFont = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const sheetHigh = type => {
    const big = rootFont() / 16;
    return wide() && big < 1.2 ? 216 : Math.min(LIFT[type] * big, innerHeight * .6);
  };
  // S44 C1: a step whose answers the sheet would cover opens a little closer, so that Check need not move or fold anything
  function fitLow() {
    if (stage.hasAttribute('data-answered')) return;
    delete stage.dataset.low;
    const step = stage.querySelector(':scope > .ex'), type = pos < queue.length ? stepNow().type : '';
    if (!step || !LIFT[type]) return;
    const build = type === 'letter_build', last = [...step.querySelectorAll('.choice, .lb-row')].pop();
    if (!last) return;
    // the row of forms comes when a letter is picked: as high as a row of letters, with its label
    const rows = build && !step.querySelector('.lb-forms .lb-row') ? step.querySelector('.lb-row .tile').offsetHeight + 40 : 0;
    const under = () => last.getBoundingClientRect().bottom + scrollY + rows > innerHeight - sheetHigh(type) - 8;
    if (!under()) return;
    stage.dataset.low = '1';
    if (build) { if (under()) stage.dataset.low = '2'; return; }
    if (type === 'letter_name') return;
    const had = stage.dataset.fit, count = step.querySelectorAll('.choice').length;
    if (had === '2') return;
    stage.dataset.fit = '1';
    if (!under()) return;
    // then low rows, with a little air in them, more where there is room
    stage.dataset.fit = '2';
    stage.style.setProperty('--fit-pad', '1px');
    const left = innerHeight - sheetHigh(type) - 8 - last.getBoundingClientRect().bottom - scrollY;
    stage.style.setProperty('--fit-pad', `${1 + Math.max(0, Math.min(5, Math.floor(left / count / 2)))}px`);
  }

  // S43 U1: the title and the question stand at one height on every step. A short step has air under its question: half of
  // what is spare, never a gap over 72 px, and only as far as the answer sheet leaves the answers where they are (its
  // height by kind of step). Not for a step that fills the page, nor one with a keyboard on the way.
  const GAP_MAX = 72;
  const LIFT = { choice_te_en: 310, choice_en_te: 310, listen_choice: 310, pattern_ask: 310, situation: 330, letter_sound: 310,
    letter_name: 310, bank_te_en: 330, bank_en_te: 330, listen_bank: 350, typein: 310, listen_type: 330, letter_build: 330 };
  function liftStep() {
    if (stage.hasAttribute('data-answered')) return;
    const step = stage.querySelector(':scope > .ex');
    if (!step) return;
    for (const e of step.querySelectorAll('.ex-air')) { e.classList.remove('ex-air'); delete e.dataset.air; e.style.removeProperty('--air'); }
    const type = pos < queue.length ? stepNow().type : '', bar = step.querySelector(':scope > .ex-actions');
    const asked = step.querySelector(':scope > :is(.ex-prompt, .ex-prompt-listen, .speak-prompt, .lx-say, .pat-ask, .sit-prompt)');
    let below = asked && asked.nextElementSibling;
    if (below && below.matches('.audio-msg')) below = below.nextElementSibling;   // the line for a sound that failed: empty till then
    if (!LIFT[type] || !bar || !below || below === bar || step.querySelector('input, textarea')) return;
    const foot = Math.max(...[...step.children].filter(c => c !== bar).map(c => c.getBoundingClientRect().bottom)) + scrollY;
    const free = bar.getBoundingClientRect().top + scrollY - foot - 24;
    // a board's tiles may go under the sheet, as they do now: what was built is the answer, and it stays above it
    const built = step.querySelector('.answer-line'), keep = built ? built.getBoundingClientRect().bottom + scrollY + 24 : foot;
    const gap = below.getBoundingClientRect().top - asked.getBoundingClientRect().bottom;
    const air = Math.floor(Math.min(free / 2, GAP_MAX - gap, innerHeight - sheetHigh(type) - keep));
    if (air < 8) return;
    below.classList.add('ex-air');
    below.dataset.air = String(air);
    below.style.setProperty('--air', `${air}px`);
  }

  function fitChoices() {
    if (stage.hasAttribute('data-answered') || !stage.querySelector('.ex .choices')) { if (!stage.hasAttribute('data-answered')) delete stage.dataset.fit; return; }
    delete stage.dataset.fit;
    const over = () => document.scrollingElement.scrollHeight - window.innerHeight > 1;
    for (const n of ['1', '2']) { if (!over()) return; stage.dataset.fit = n; }
    if (over()) { delete stage.dataset.fit; return; }
    // S41: what is left over goes back into the rows, so no letter stands on its frame
    const rows = [...stage.querySelectorAll('.choice')], bar = stage.querySelector('.ex-actions');
    stage.style.removeProperty('--fit-pad');
    if (!rows.length || !bar) return;
    const left = bar.getBoundingClientRect().top - rows[rows.length - 1].getBoundingClientRect().bottom - 24;
    stage.style.setProperty('--fit-pad', `${Math.max(0, Math.min(6, Math.floor(left / rows.length / 2)))}px`);
  }

  // S44 C2: the word with its romanization (where the setting shows it) and its meaning all stand in the step above: the
  // sheet does not say them again. inSight: they are also clear of the sheet.
  function standsAbove(it, sheet = null) {
    const step = stage.querySelector('.ex');
    if (!step || !it) return false;
    // (the "(respectful)" of an English sentence to build is not on its tiles)
    const en = stepNow() && stepNow().type === 'bank_te_en' ? String(it.en || '').replace(/ *\([^)]*\)/g, '') : it.en;
    const bare = t => String(t || '').normalize('NFC').toLowerCase().replace(/[\s.,;:!?…“”‘’"'()-]+/g, '');
    const S = sheet ? Math.min(sheet.getBoundingClientRect().top, innerHeight) : Infinity, Hh = top.getBoundingClientRect().bottom;
    const boxes = [...step.querySelectorAll('.ex-prompt, .ex-prompt-listen, .sit-prompt, .answer-line, .choice[aria-checked="true"], .type-input')];
    const seen = e => { const r = e.getBoundingClientRect(); return e.offsetParent && !e.closest('.kiv-cut, .kiv-fold') && (!sheet || r.top >= Hh - 1 && r.bottom <= S + 1); };
    const say = sel => boxes.map(b => bare([...(b.matches(sel) ? [b] : []), ...b.querySelectorAll(sel)].filter(seen).map(e => ('value' in e && e.value) || e.textContent).join(''))).join('|');
    const cx = makeCtx({ item: id => items.get(id) || null, settings });
    return say('.te, .tile .te, .type-input').includes(bare(it.te)) && (romMode(it, cx) !== 'show' || !it.rom || say('.rom').includes(bare(it.rom)))
      && (!en || say('.en, .sit-prompt, .answer-line').includes(bare(en)));
  }
  const noted = new Set();   // S44 C2: the first sentence of a word's note is said once in a run

  // ---- feedback sheet (S10, DESIGN 7) ----
  function feedback(exercise, answer, res) {
    const st = session.stateOf(res);
    const it = items.get((exercise.itemIds || [])[0])
      || (exercise.type === 'pattern_ask' ? itemByTe((exercise.choices[exercise.answer] || {}).te) || { ...exercise.choices[exercise.answer], en: exercise.en } : null);
    const typed = typeof res.typed === 'string' ? res.typed : (typeof answer === 'string' ? answer.trim() : null);
    const latin = !!(typed && !hasTelugu(typed) && (exercise.type === 'typein' || exercise.type === 'listen_type'));
    const cx = makeCtx({ item: id => items.get(id) || null, settings: latin ? { ...settings, rom: 'on' } : settings });
    const WORD = { right: ['tick', 'Correct'], close: ['almost', 'Almost'], wrong: ['cross', 'Not quite'], skipped: ['info', 'Skipped'] };
    // Q3d m4: a speak step the learner rated "Not yet" is graded `again` (SPECS S2 table) but the
    // app did not judge the voice, so the sheet is neutral: no "Not quite", no "Correct answer".
    const selfAgain = exercise.type === 'speak' && st === 'wrong';
    // S38 F5: nor is "yes" a verdict: nobody checked it
    const selfDone = exercise.type === 'speak' && st === 'right';
    // S26 rule 5 (S1): a match with every pair matched but some slips is neutral, not "Not quite"
    const slips = exercise.type === 'match' && st === 'wrong';
    const [ic, word] = selfAgain ? ['info', 'You will practise this one again'] : slips ? ['info', 'All matched'] : selfDone ? ['info', 'Said aloud'] : WORD[st];
    const good = st === 'right' && !selfDone;
    if (good) inARow += 1; else if (st === 'wrong' || st === 'close') inARow = 0;
    const five = good && inARow % 5 === 0;
    if (good) cheer(five);
    const row = h('div', { class: 'fb-state', role: 'status', tabindex: '-1' },
      icon(ic, 'fb-icon'), h('span', { class: 'fb-word', text: word }));
    // S35 (UX-03): the sheet is the verdict, one why line and the right answer with its sound; the rest is `rest`,
    // behind "More".
    const head = h('div', { class: 'fb-head' }, row);
    const parts = [head];
    const rest = [];
    let diffWhy = null;   // the first difference in words, when nothing better explains the miss

    const teBank = exercise.type === 'bank_en_te' || exercise.type === 'listen_bank';
    // S31 #5 (WCAG 4.1.3): the focused "Correct" / "Not quite" line is described by the why line and the
    // answer (its caption and words, not its play buttons), so a screen reader says the answer too
    function describeState(state, sheet) {
      const ans = sheet.querySelector('.fb-body > .fb-answer');
      const els = [sheet.querySelector('.fb-body > .fb-why'),
        ans && ans.querySelector(':scope > .caption'), ans && ans.querySelector('.stack')].filter(Boolean);
      if (!els.length) return;
      const ids = els.map(el => { if (!el.id) el.id = `fb-d${++describeSeq}`; return el.id; });
      state.setAttribute('aria-describedby', ids.join(' '));
    }
    let teach = null;
    if (selfAgain) {
      if (it) {
        parts.push(h('div', { class: 'fb-answer fb-listen-again' },
          h('p', { class: 'caption', text: 'Listen once more' }),
          h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true }),
            h('div', { class: 'stack' }, teWords(it, cx, teSize(it.te), { tapReveal: true }), it.en ? h('p', { class: 'en', text: meaning(it) }) : null))));
      }
    } else if ((st === 'wrong' || st === 'close') && teBank) {
      // S2/S3: a word bank shows the item's own sentence with its romanization, no syllable diff.
      parts.push(bankAnswer(it, cx, exercise));
    } else if ((st === 'wrong' || st === 'close') && exercise.type === 'letter_build' && exercise.syllable) {
      // design 1 E3: the syllable with its audio and romanization, like a word sheet
      const syl = exercise.syllable;
      parts.push(letterAnswer(syllableSrc(syl), syl.te, syl.rom, cx));
    } else if ((st === 'wrong' || st === 'close') && exercise.type !== 'match' && exercise.type !== 'letter_sound' && exercise.type !== 'letter_name') {
      // design 1 #3b / design 2: when more than half of the syllables are wrong, no part list and no
      // per-syllable marks (a whole word in red with a row of triangles says nothing more)
      const hasDiff = Array.isArray(res.diff) && res.diff.length && 'status' in res.diff[0];
      const units = hasDiff ? res.diff.filter(d => !(d.exp ? SPACE_OR_PUNCT.test(d.exp) : (!d.got || SPACE_OR_PUNCT.test(d.got)))) : [];
      // S43 U7: not for "Almost": there every syllable that was off is marked, also when that is the whole word
      const most = st !== 'close' && hasDiff && units.filter(d => d.status !== 'ok').length * 2 > units.length;
      parts.push(answerBlock(exercise, res, it, cx, st, latin, most));
      const alt = takeTaught(parts[parts.length - 1]);
      if (alt) rest.push(alt);
      if (hasDiff) {
        const tiles = exercise.mode === 'tiles' && !latin && st === 'wrong';
        if (!tiles) rest.push(youWrote(res.diff, st, most));
        const lines = most ? [] : partLines(res.diff, res.expected);
        if (lines.length) {
          diffWhy = h('p', { class: 'fb-why fb-part', 'data-why': exercise.type, 'data-part': lines[0].dataset.part }, ...[...lines[0].cloneNode(true).childNodes]);
          if (lines.length > 1 || tiles) rest.push(h('ul', { class: 'fb-parts' }, lines));   // one line is the reason itself
        }
        if (tiles) diffWhy = youBuilt(exercise, res.diff, cx);
      }
    } else if (st === 'wrong' && exercise.type === 'match') {
      parts.push(missedPairs(exercise, res, answer));
    } else if (st === 'right' && it && !NO_REPLAY.has(exercise.type)) {
      // design 1 #4, S44 C2: a right answer shows and plays the word, its romanization and its meaning, small; where all of
      // that stands above, what its note says first
      // (at large text on a phone that would push the answer out of sight: there the note stays behind "More")
      if (!standsAbove(it)) parts.push(rightBlock(it));
      else if (wide() || rootFont() < 24) teach = firstNote(it);
    } else if (st === 'right' && exercise.type === 'letter_build' && exercise.syllable) {
      // design 4 #1: a listening step's sheet always shows and plays what was heard
      const syl = exercise.syllable;
      parts.push(letterAnswer(syllableSrc(syl), syl.te, syl.rom, cx, true));
    } else if (st === 'right' && (exercise.type === 'letter_sound' || exercise.type === 'letter_name')) {
      // design 3 #8: the name question's right sheet plays the letter too
      const l = letterById.get(String((exercise.itemIds || [])[0] || '').slice(2)) || null;
      if (l) parts.push(letterAnswer(l, (l.type === 'sign' || l.type === 'mark' || l.type === 'final') ? l.say : (l.glyph || l.say), l.rom, cx, true));
    }
    // S40: a right choice can be heard again too, without a row of its own
    if (st === 'right' && it && hasAudio(it) && !NO_REPLAY.has(exercise.type) && !parts.some(p => p.matches('.fb-answer'))) {
      const again = audioButtons(it, cx, { one: true });
      again.classList.add('fb-again');
      head.append(again);
    }
    if (res.message === 'spaces') parts.push(infoRow('Check the spaces'));
    // S26 rule 3 (S4): strict typing says which mark, with the key to type
    if (res.message === 'strict') parts.splice(1, 0, infoRow(grade.nearMissText(expRom(exercise, res), typed, true)));
    // S26 rules 2, 3: one sentence that says what was wrong, above "Correct answer"
    const why = selfAgain || res.message === 'strict' ? null : whyLine(exercise, answer, res, cx, st, typed, latin) || diffWhy;
    if (why) parts.splice(1, 0, why);
    // S44 C3: large text: which part of a built letter was off waits behind "More", or both tiles go out of sight
    const off = why && exercise.type === 'letter_build' && rootFont() >= 24 ? why.lastChild : null;
    if (off && off.data && off.data.startsWith('. ')) {
      rest.unshift(h('p', { class: 'fb-why-more', text: off.data.slice(2) }));
      off.data = '.';
    }
    if (res.message === 'respell') {
      const exp = res.expected || (exercise.accept || [])[0] || {};
      parts.push(infoRow(`Accepted. In this app’s spelling: ${exp.rom || ''}`));
    }
    if (it && exercise.type !== 'match') {
      const more = extras(it, cx), note = more.find(e => e.matches('.fb-note'));
      if (teach) {   // the rest of the note stays behind "More"
        parts.push(noteNode('p', 'fb-teach', teach));
        const left = note.textContent.slice(teach.length).trim();
        if (left) note.textContent = left; else more.splice(more.indexOf(note), 1);
      }
      rest.push(...more);
      // S35 (UX-15): the small mark, not after a speak step (design 3 #14: it read as a verdict on the voice)
      const mark = exercise.type === 'speak' ? null : confidenceMark(it.confidence, it.source);
      if (mark) head.append(mark);
    }
    else if (String((exercise.itemIds || [])[0] || '').startsWith('L:')) letterExtras(exercise, st, cx, parts, rest);
    if (st === 'wrong') addCompare(exercise, answer, cx, parts, rest);
    const rep = h('button', { type: 'button', class: 'btn btn-quiet fb-report' }, icon2('flag'), h('span', { text: 'Report' }));
    rep.addEventListener('click', () => openReport());
    // S11 F4: on a wrong or close answer, the owning unit's notes (when it has one)
    const nl = st === 'wrong' || st === 'close' ? notesLink(exercise) : null;
    rest.push(h('div', { class: 'fb-links' }, nl, rep));   // S46 B: "More" and "Report" stand in the same places on every sheet
    if (reported.has(stepKey())) {
      rep.disabled = true;
      rep.setAttribute('data-sent', '');
      rep.querySelector('span:last-child').textContent = 'Reported';
    }

    const look = selfAgain || slips || selfDone ? 'skipped' : st;
    const cont = h('button', { type: 'button', class: `btn btn-main fb-continue cont-${look}`, text: 'Continue' });
    cont.addEventListener('click', () => { setAck(''); next(); });
    // S35: one "More" beside Continue opens everything else in place, and closes it again
    const extra = h('div', { class: 'fb-extra', id: `fb-extra-${++describeSeq}`, hidden: true }, rest);
    const openBtn = h('button', { type: 'button', class: 'btn btn-quiet fb-open', 'aria-expanded': 'false', 'aria-controls': extra.id },
      h('span', { text: 'More' }), icon2('chevron-down'));
    openBtn.addEventListener('click', () => {
      const open = extra.hidden;
      extra.hidden = !open;
      openBtn.setAttribute('aria-expanded', String(open));
      openBtn.firstChild.textContent = open ? 'Less' : 'More';
      sheet.toggleAttribute('data-open', open);
      const b = sheet.querySelector('.fb-body');
      b.scrollTop = open ? Math.max(0, extra.offsetTop - b.offsetTop - 24) : 0;
    });
    const sheet = h('section', { class: `fb fb-${look}${selfAgain ? ' fb-self-again' : ''}${slips ? ' fb-slips' : ''}${five ? ' fb-five' : ''}`, 'data-state': st, 'data-card': '', 'aria-label': 'Feedback' },
      h('div', { class: 'fb-body' }, parts, extra), h('div', { class: 'fb-actions' }, openBtn, cont));
    sheetSlot.replaceChildren(sheet);
    describeState(row, sheet);
    try { row.focus({ preventScroll: true }); } catch { /* ignore */ }
    fitSheet(sheet);
    keepInView(sheet);
    questionOnSheet(sheet);
    ownOnSheet(sheet, exercise, answer);
    if (st === 'right' && it && !NO_REPLAY.has(exercise.type) && !sheet.querySelector('.fb-answer') && !standsAbove(it, sheet)) {   // large text: it went out of sight
      for (const e of sheet.querySelectorAll('.fb-again')) e.remove();
      sheet.querySelector('.fb-body > .fb-head').after(rightBlock(it));
      describeState(row, sheet);
      fitSheet(sheet);
      keepInView(sheet);
    }
    // S26 rule 4 (S5): after a wrong answer the correct answer plays once by itself (never with the
    // sound off; a speak step's own "Listen once more" and a match's slips do not)
    if (st === 'wrong' && !selfAgain && !slips && soundOn(cx)) {
      const pair = sheet.querySelector('.fb-answer .audio-pair');
      if (pair && typeof pair.playNow === 'function') { try { pair.playNow(); } catch { /* the line shows a failure */ } }
    }
    // Q3c minor 1: when the sheet grows after it opens (an audio-failure line), Continue is kept
    // fully on screen.
    // design 2 #2: when the sheet body scrolls, a small "More below" button above Continue says so
    // (and scrolls on); it goes once the end of the body is in view
    const fbBody = sheet.querySelector('.fb-body');
    const more = h('button', { type: 'button', class: 'btn btn-quiet fb-more', hidden: '' }, h('span', { text: 'More below' }), icon2('chevron-down'));
    more.addEventListener('click', () => { try { fbBody.scrollBy({ top: Math.max(48, fbBody.clientHeight * 0.8), behavior: 'smooth' }); } catch { fbBody.scrollTop += fbBody.clientHeight * 0.8; } });
    sheet.querySelector('.fb-actions').prepend(more);
    const moreSync = () => { if (sheet.isConnected) more.hidden = !((!extra.hidden || sheet.matches('.fb-tall, .fb-max')) && fbBody.scrollHeight - fbBody.scrollTop - fbBody.clientHeight > 8); };
    fbBody.addEventListener('scroll', moreSync, { passive: true });
    requestAnimationFrame(moreSync);
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => moreSync()).observe(fbBody);
    if (typeof ResizeObserver === 'function') {
      let h0 = sheet.offsetHeight;
      const ro = new ResizeObserver(() => {
        if (!sheet.isConnected) { ro.disconnect(); return; }
        const grown = sheet.offsetHeight > h0;
        h0 = sheet.offsetHeight;
        if (!grown) return;
        // S44 C1: it grew by itself (a sound that did not play says so): not over what is marked
        if (extra.hidden && [...stage.querySelectorAll('.ex :is(.is-right, .is-wrong, .is-answer)')].some(e => {
          const q = e.getBoundingClientRect(), t = sheet.getBoundingClientRect().top; return q.top < t - 1 && q.bottom > t + 1;
        })) keepInView(sheet);
        const r = sheet.getBoundingClientRect();
        if (r.bottom > window.innerHeight || cont.getBoundingClientRect().top < 0) {
          // the whole sheet (with its padding under Continue) when it fits, else Continue itself
          const target = r.height <= window.innerHeight ? sheet : cont;
          try { target.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
        }
      });
      ro.observe(sheet);
    }
    // Enter continues (added after this key press has finished, so the Enter that checked doesn't skip).
    const t = setTimeout(() => {
      const onKey = e => {
        if (e.key !== 'Enter' || e.repeat || e.isComposing || document.querySelector('.rp-backdrop')) return; // Q3f minor 1: held Enter
        const tg = e.target;
        const ctl = tg && tg.closest && tg.closest('button, a, textarea, input, select');
        // Q3g minor 2: an inert control (the sent report flag) does not block Continue
        if (ctl && ctl !== cont && ctl.getAttribute('aria-disabled') !== 'true') return;
        e.preventDefault();
        cont.click();
      };
      document.addEventListener('keydown', onKey);
      keyOff = () => document.removeEventListener('keydown', onKey);
    }, 0);
    keyOff = () => clearTimeout(t);
  }

  // S44 C2: a right answer's word: sound, script, romanization, meaning
  function rightBlock(it) {
    const rcx = makeCtx({ item: id => items.get(id) || null, settings });
    return h('div', { class: 'fb-answer', 'data-of': 'right' },
      h('div', { class: 'stack-row' }, hasAudio(it) ? audioButtons(it, rcx, { one: true }) : null,
        h('div', { class: 'stack' }, teWords(it, rcx, teSize(it.te), { tapReveal: true }), it.en ? h('p', { class: 'en', text: meaning(it) }) : null)));
  }
  function firstNote(it) {
    const text = noteText(it.note), key = it.id || it.te;
    if (!text || noted.has(key)) return null;
    noted.add(key);
    return text.split(/(?<=[.!?]) +(?=[A-Z“"\u0c00-\u0c7f])/)[0];
  }

  // S35: a long sentence takes the smaller Telugu size, so the sheet stays under half of a small phone
  const teSize = te => ([...String(te || '')].length > 16 ? 'md' : 'lg');
  // The taught form under an accepted alternate goes behind "More" (S35: one right answer on the sheet).
  function takeTaught(block) {
    const t = block && block.querySelector('.fb-taught');
    if (t) t.remove();
    return t;
  }

  // The accepted answer: marked units (S6) at te-lg, its romanization, its English, audio.
  function answerBlock(exercise, res, it, cx, st, latin, plain = false) {
    const exp = res.expected;
    let line = null, rom = '', needs = [];
    if (Array.isArray(res.diff) && res.diff.length && 'status' in res.diff[0]) {
      const segs = res.diff.filter(d => d.exp !== null).map(d => ({ te: d.exp, mark: !plain && d.status !== 'ok' }));
      line = markedLine(withPunct(segs, exp && exp.te ? exp.te : it ? it.te : ''), st, exp && exp.te ? teSize(exp.te) : 'lg');
      if (exp && typeof exp === 'object' && !Array.isArray(exp)) { rom = exp.rom || ''; needs = (exp.units || []).flatMap(u => u.needs || []); }
      else if (it && Array.isArray(exp) && grade.tokens(it.te).join(' ') === exp.join(' ')) { rom = it.rom; needs = (it.units || []).flatMap(u => u.needs || []); }
    } else if (Array.isArray(res.diff) && res.diff.length && 'unit' in res.diff[0] && exp && typeof exp === 'object') {
      const flags = res.diff.map(d => d.marked);
      let q = 0;
      const all = Array.isArray(exp.units) && exp.units.length ? exp.units : res.diff.map(d => d.unit);
      const most = st !== 'close' && flags.filter(Boolean).length * 2 > flags.length;   // S40, S43 U7: as above
      const segs = all.map(u => (SPACE_OR_PUNCT.test(u.te) ? { te: u.te, mark: false } : { te: u.te, mark: !!flags[q++] && !most }));
      const shown = segs.map(s => s.te).join('');
      if (exp.te && shown.replace(/\s+/g, '') !== String(exp.te).replace(/[\s.,?!]+/g, '').replace(/\s+/g, '')
        && shown.replace(/\s+/g, '') !== String(exp.te).replace(/\s+/g, '')) segs.push({ te: '', mark: false });
      line = markedLine(withPunct(segs, exp.te), st, teSize(exp.te));
      rom = exp.rom || ''; needs = all.flatMap(u => u.needs || []);
    }
    const en = exercise.type === 'bank_te_en' && typeof exp === 'string' ? exp : (it && (HEARD.has(exercise.type) || !ASKED_EN.has(exercise.type)) ? it.en : '');
    let stack;
    if (line) {
      const mode = romMode({ rom, needs }, cx);
      const r = mode === 'none' ? null : h('span', { class: 'rom rom-lg fb-rom', text: romWithEnd(exp && exp.te ? exp.te : it ? it.te : '', rom) });
      if (r && mode === 'tap') {
        r.hidden = true;
        line.addEventListener('click', () => { r.hidden = false; });
        line.setAttribute('data-rom', 'tap');
      }
      stack = h('div', { class: 'stack' }, line, r, en ? h('p', { class: 'en', text: en }) : null);
    } else {
      let src = it;
      if (exercise.type === 'letter_build' && exercise.syllable) src = exercise.syllable;
      stack = h('div', { class: 'stack' }, src ? teWords(src, cx, teSize(src.te), { tapReveal: true }) : null,
        en ? h('p', { class: 'en', text: en }) : null);
    }
    // Q3b S2: an accepted alternate (not the item's own form) has a play button only when it has a clip of its
    // own; the taught form with its romanization and audio goes behind "More".
    const nfc = s => String(s || '').normalize('NFC').trim();
    const alt = !!(it && exp && typeof exp === 'object' && !Array.isArray(exp) && exp.te
      && Array.isArray(exercise.accept) && exercise.accept[0] && exp !== exercise.accept[0]
      && nfc(exp.te) !== nfc(it.te));
    if (alt) {
      const own = (it.alts || []).find(a => a && nfc(a.te) === nfc(exp.te));
      const rcx = { ...cx, settings: { ...cx.settings, rom: cx.settings.rom === 'off' ? 'off' : 'on' } };
      return h('div', { class: 'fb-answer', 'data-alt': '' },
        h('p', { class: 'caption', text: 'Correct answer' }),
        h('div', { class: 'stack-row' }, own && hasAudio(own) ? audioButtons(own, cx, { one: true }) : null, stack),
        h('div', { class: 'fb-taught' },
          h('p', { class: 'caption', text: 'Taught form:' }),
          h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true }),
            h('div', { class: 'stack' }, teWords(it, rcx, 'md')))));
    }
    return h('div', { class: 'fb-answer' },
      h('p', { class: 'caption', text: 'Correct answer' }),
      h('div', { class: 'stack-row' }, it && hasAudio(it) ? audioButtons(it, cx, { one: true }) : null, stack));
  }

  // S2: the bank item's main sentence (never a te_alt) as a te-stack with romanization shown.
  function bankAnswer(it, cx, exercise) {
    if (!it) return null;
    const rcx = { ...cx, settings: { ...cx.settings, rom: cx.settings.rom === 'off' ? 'off' : 'on' } };
    return h('div', { class: 'fb-answer', 'data-of': 'item' },
      h('p', { class: 'caption', text: 'Correct answer' }),
      h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true }),
        h('div', { class: 'stack' }, teWords(it, rcx, teSize(it.te)), it.en && (HEARD.has(exercise.type) || !ASKED_EN.has(exercise.type)) ? h('p', { class: 'en', text: meaning(it) }) : null)));
  }

  // S26 rule 5, S41 M1: how many pairs took more than one try. Which ones stands in the finished list itself.
  function missedPairs(exercise, res, answer) {
    const misses = (answer && answer.misses) || {};
    const ids = (exercise.pairs || []).map(p => p && p.t && p.t.itemId).filter(id => id && (res.perItem || {})[id] === 'wrong');
    const N = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    const tries = (Number(misses[ids[0]]) || 1) + 1, many = N[ids.length] || String(ids.length);
    return h('p', { class: 'fb-missed', text: ids.length === 1 ? `One pair took ${N[tries] || tries} tries.`
      : `${many[0].toUpperCase()}${many.slice(1)} pairs took more than one try.` });
  }

  // ---- S26 rule 2/3: the "why" sentence ----
  // The romanization a typed answer was graded against.
  function expRom(exercise, res) {
    const e = res && res.expected;
    if (e && typeof e === 'object' && !Array.isArray(e) && e.rom) return e.rom;
    return ((exercise.accept || [])[0] || {}).rom || '';
  }
  // Telugu inline, with its romanization when the setting shows it for this word.
  function teSay(w, cx) {
    const out = [teNode(String(w.te || ''), { class: 'te-sm' })];
    if (w.rom && romMode(w, cx) === 'show') out.push(h('span', { class: 'rom', text: ` (${romWithEnd(w.te, w.rom)})` }));   // the space goes with it when it folds
    return out;
  }
  const quote = s => `“${String(s).replace(/[.]$/, '').replace(/“/g, '‘').replace(/”/g, '’')}”`;   // a quotation inside it takes single marks
  // The course item that is exactly this Telugu. S41 M2: not one that only accepts it as another spelling: that is
  // another word with another romanization, and what it means need not be what this one means.
  const sameTe = (a, b) => { const t = grade.treatTelugu(String(a || '')); return !!t && t === grade.treatTelugu(String(b || '')); };
  function itemByTe(te) {
    for (const it of items.values()) if (sameTe(it.te, te)) return it;
    return null;
  }
  // S41 M2: what was picked, as its own tile says it; `it`: the item it is, for the meaning (none: no meaning is said)
  function pickedWord(w, id) {
    const own = id ? items.get(id) : null;
    const it = own && sameTe(own.te, w.te) ? own : itemByTe(w.te);
    const toks = Array.isArray(w.tokens) ? w.tokens : [];
    const rom = w.rom || (toks.length && toks.every(t => t.rom) ? toks.map(t => t.rom).join(' ') : '') || (it ? it.rom : '');
    const needs = w.needs || (toks.length ? toks.flatMap(t => t.needs || []) : it ? (it.units || []).flatMap(u => u.needs || []) : []);
    return { word: { te: w.te, rom, needs }, it };
  }
  // Whose English this is (S38 V1): the whole text with its brackets first ("you (informal)"), then without them.
  // Two items that both fit: null, so nothing wrong is said.
  function itemByEn(en) {
    const full = s => String(s || '').normalize('NFC').trim().toLowerCase();
    for (const same of [it => full(it.en) === full(en), it => [it.en, ...(it.en_alt || [])].some(a => grade.normEnglish(a) === grade.normEnglish(String(en || '')))]) {
      const hits = [...items.values()].filter(same);
      if (hits.length) return hits.length === 1 ? hits[0] : null;
    }
    return null;
  }
  function letterSay(l) { return { te: l.say || l.glyph, rom: l.rom, needs: [l.id] }; }
  const endStop = te => (/[?!.।]\s*$/.test(String(te || '')) ? '' : '.');

  // S32 rule 30 (LRN-10): two words that are easy to mix up say how they differ. The reason is written on one of
  // the two items or on both.
  function contrastWhy(exercise, picked) {
    const right = items.get((exercise.itemIds || [])[0]);
    if (!right || !picked || picked.id === right.id) return null;
    const of = (a, b) => (Array.isArray(a.contrast) ? a.contrast : []).find(x => x && x.id === b.id && x.why);
    const hit = of(right, picked) || of(picked, right);
    return hit ? [...noteNode('span', '', hit.why).childNodes] : null;
  }

  // S46 B: which other word was typed in Latin letters. The words the learner has met come first, also when only a vowel
  // length or a dot is off; a word further on in the course only when it is typed exactly. Two that fit: nothing is said.
  function typedItem(typed, mine) {
    const cards = store.get('cards') || {};
    const met = new Set(results.flatMap(r => (exercises[r.k] && exercises[r.k].itemIds) || []));
    const exact = [], near = [], later = [];
    for (const it of items.values()) {
      if (mine.has(it.id) || !it.rom || !it.en) continue;
      const known = met.has(it.id) || !!cards[it.id];
      if (!known && it.kind === 'sentence') continue;
      const r = grade.check({ type: 'typein', accept: [{ te: it.te, rom: it.rom, units: it.units }], names: {}, loan: {} }, typed, {});
      if (r.correct || r.close) (known ? (r.close ? near : exact) : r.close ? [] : later).push(it);
    }
    const hits = [exact, near, later].find(l => l.length) || [];
    return hits.every(x => x.te === hits[0].te) ? hits[0] || null : null;
  }

  // S46 B: the only slip is two neighbouring letters swapped, or one letter missing or too many: the grader takes the
  // text once that is put right. '' when it is anything else.
  function oneSlip(exercise, typed) {
    const text = typed.trim().toLowerCase();
    if (text.length < 3 || text.length > 40) return '';
    const right = s => { const r = grade.check(exercise, s, {}); return r.correct && !r.close && r.expected && r.expected.rom ? r.expected.rom : ''; };
    const abc = [...text];
    const cut = (i, n, ...put) => [...abc.slice(0, i), ...put, ...abc.slice(i + n)].join('');
    const letter = c => c && /\p{L}/u.test(c);
    for (let i = 0; i + 1 < abc.length; i++) {
      if (!letter(abc[i]) || !letter(abc[i + 1]) || abc[i] === abc[i + 1]) continue;
      const rom = right(cut(i, 2, abc[i + 1], abc[i]));
      if (rom) return `Two letters are swapped (${grade.typeKeys(rom)}).`;
    }
    const keys = new Set((exercise.accept || []).flatMap(a => [...grade.typeKeys(a.rom || '')]).filter(letter));
    for (let i = 0; i <= abc.length; i++) {
      for (const c of keys) {
        const rom = right(cut(i, 0, c));
        if (rom) return `One letter is missing: ${c} (${grade.typeKeys(rom)}).`;
      }
    }
    for (let i = 0; i < abc.length; i++) {
      const rom = letter(abc[i]) ? right(cut(i, 1)) : '';
      if (rom) return `One letter too many: ${abc[i]} (${grade.typeKeys(rom)}).`;
    }
    return '';
  }

  function whyLine(exercise, answer, res, cx, st, typed, latin) {
    const t = exercise.type;
    const p = (...kids) => h('p', { class: 'fb-why', 'data-why': t }, ...kids);
    // rule 3: a near miss in Latin letters says what to type
    if (st === 'close' && latin && typed) {
      const text = grade.nearMissText(expRom(exercise, res), typed, false) || oneSlip(exercise, typed);
      return text ? p(text) : null;
    }
    if (st !== 'wrong') return null;
    // S32, S39 L9: the reason is the politeness when both phrases mean the same, else what the picked one means
    if (t === 'situation') {
      const c = (exercise.choices || [])[answer] || {};
      const { word, it } = pickedWord(c, c.itemId);
      const picked = it || c;
      const kind = situationWhy(picked, items.get((exercise.itemIds || [])[0]), exercise);
      if (kind === 'polite') return p(`With ${exercise.who}, be polite. `, ...teSay(word, cx), ' is the everyday way.');
      if (kind === 'plain') return p(`With ${exercise.who}, keep it everyday. `, ...teSay(word, cx), ' is the formal way.');
      return picked.en ? p(...teSay(word, cx), ` means ${quote(picked.en.replace(/ *\((formal|everyday|respectful|polite|informal)\)$/, ''))}${endStop(picked.en)}`) : null;   // S39 L9
    }
    if (t === 'pattern_ask') {
      const c = (exercise.choices || [])[answer];
      return c && c.en ? p(...teSay(c, cx), ` means ${quote(c.en)}${endStop(c.en)}`) : null;
    }
    if (t === 'choice_te_en' || t === 'choice_en_te' || t === 'listen_choice') {
      const c = (exercise.choices || [])[answer];
      if (c == null) return null;
      if (typeof c === 'object') {
        const { word, it } = pickedWord(c, c.itemId);
        const cw = contrastWhy(exercise, it);
        if (cw) return p(...cw);
        return it && it.en ? p(...teSay(word, cx), ` means ${quote(it.en)}.`) : p('You picked ', ...teSay(word, cx), endStop(word.te));
      }
      const id = (exercise.choiceIds || [])[answer];   // the item the choice was made from
      const it = id ? items.get(id) || null : itemByEn(c);
      const cw = contrastWhy(exercise, it);
      if (cw) return p(...cw);
      // S28: a phrase that ends in its own ? or ! takes no extra full stop ("is మరి మీరు?", not "?.")
      return it ? p(`${quote(c)} is `, ...teSay(it, cx), endStop(it.te)) : null;
    }
    if (t === 'letter_sound' || t === 'letter_name') {
      const c = (exercise.choices || [])[answer];
      const picked = pickedLetter(t, c);
      if (!picked) return null;
      const lcx = makeCtx({ item: () => null, settings: { ...settings, rom: settings.rom === 'off' ? 'off' : 'on' } });
      return p('You picked ', ...teSay(letterSay(picked), lcx), '.');   // S44: the right one stands under it
    }
    if (t === 'bank_te_en' || t === 'bank_en_te' || t === 'listen_bank') {
      const english = t === 'bank_te_en';
      const b = grade.bankWhy(Array.isArray(answer) ? answer : [], exercise.accept || [], english);
      if (b.why === 'order') return p('The words are right, but the order is not.');
      // S42 R3: what stands at the place where it goes wrong, not only that something is missing
      const next = grade.nextWanted(Array.isArray(answer) ? answer : [], exercise.accept || [], { english, tiles: (exercise.bank || []).map(b => (b && b.te) || b) });
      const said = nextSaid(next, w => (english ? [quote(w)] : teSay(pickedWord((exercise.bank || []).find(b => b && b.te === w) || { te: w }).word, cx)),
        w => (english ? quote(w) : teNode(w, { class: 'te-sm' })));
      if (b.why === 'extra') {
        const start = Array.isArray(answer) && answer.length === 1 && said ? [h('span', { class: 'why-next' }, ' ', ...said)] : [];
        const xs = b.extra.slice(0, 2);
        // S41 M2: a Telugu tile is named as it stands on the board, with its own romanization
        const mine = xs.map(x => (english ? null : pickedWord((exercise.bank || []).find(b => b && b.te === x) || { te: String(x) })));
        const word = (x, i = 0) => (english ? quote(x) : teSay(mine[i].word, cx));
        // S40: what the word means says why it does not fit, as after a wrong choice
        const known = xs.length === 1 ? (english ? itemByEn(String(xs[0])) : mine[0].it) : null;
        if (known && known.en && known.te) {
          return english ? p(word(xs[0]), h('span', { class: 'why-mean' }, ', ', ...teSay(known, cx), ','), ' is not in this sentence.', start)
            : p(word(xs[0])[0], h('span', { class: 'why-mean' }, ...word(xs[0]).slice(1), `, ${quote(known.en)},`), ' is not in this sentence.', start);
        }
        const kids = xs.length === 1 ? [word(xs[0])] : [word(xs[0]), ' and ', word(xs[1], 1)];
        return p(...kids.flat(), xs.length === 1 ? ' is not in this sentence.' : ' are not in this sentence.', start);
      }
      if (b.why === 'missing') return said ? p(said) : p('A word is missing.');
      return null;
    }
    if ((t === 'typein' || t === 'listen_type') && typed && exercise.mode !== 'tiles') {
      // a wrong typed word that is another word of the course: what it means
      const mine = new Set(exercise.itemIds || []);
      const hit = hasTelugu(typed) ? itemByTe(typed) : typedItem(typed, mine);
      if (hit && !mine.has(hit.id)) return p(...teSay(hasTelugu(typed) ? pickedWord({ te: typed.trim() }, hit.id).word : hit, cx), ` means ${quote(hit.en)}${endStop(hit.en)}`);
      const slip = latin ? oneSlip(exercise, typed) : '';
      if (slip) return p(slip);
    }
    if (t === 'letter_build' && answer && typeof answer === 'object' && exercise.syllable) {
      // design 3 #8: the wrong build sheet says which tap was off: the letter, or its form
      const nfc = x => String(x || '').normalize('NFC');
      const want = exercise.syllable;
      const builtTe = nfc(answer.syllable);
      const form = Object.values(exercise.forms || {}).flat().find(f => f && nfc(f.te) === builtTe);
      const built = { te: builtTe, rom: (form && form.rom) || '' };
      const lcx = makeCtx({ item: () => null, settings: { ...settings, rom: settings.rom === 'off' ? 'off' : 'on' } });
      const part = buildWhy(want.te, answer.syllable);
      return p('You built ', ...teSay(built, lcx), `.${part ? ` ${part}` : ''}`);   // S44: which part is off; the right one stands under it
    }
    return null;
  }

  // S42 R3: grade.nextWanted as a sentence. It names two different words, and says "can" when another accepted answer
  // goes on in another way. say(w): a word with its romanization; bare(w): the word alone.
  function nextSaid(n, say, bare) {
    if (!n) return null;
    if (n.twice) return [...say(n.next), ' comes twice here.'];
    if (!n.after) return [`It ${n.sure ? 'should' : 'can'} start with `, ...say(n.next), '.'];
    if (!n.sure) return [...say(n.next), ' can come after ', bare(n.after), '.'];
    const not = n.got !== null && grade.treatTelugu(n.got) !== grade.treatTelugu(n.after) ? [', not ', bare(n.got)] : [];
    return ['After ', bare(n.after), ' comes ', ...say(n.next), ...not, '.'];
  }

  // A line of units; each marked unit is its own teNode (cut only at unit boundaries).
  function markedLine(segs, st, size) {
    const line = h('span', { class: `fb-line fb-line-${size}` });
    let run = '';
    const flush = () => {
      if (!run) return;
      // S39 L8: a space or a "?" on its own is set in the Telugu size too, on the same baseline
      if (!/[A-Za-z]/.test(run)) line.append(teNode(run, { class: `te-${size}` }));
      else line.append(document.createTextNode(run));
      run = '';
    };
    for (const s of segs) {
      if (!s.mark) { run += s.te; continue; }
      flush();
      line.append(teNode(s.te, { class: `te-${size} fb-mark fb-mark-${st === 'close' ? 'close' : 'wrong'}` }));
    }
    flush();
    return line;
  }

  // S39 L8: the grader leaves out the "?" and the commas; the answer is shown with the marks its spelling has
  function withPunct(segs, te) {
    const out = [], s = String(te || '').normalize('NFC').trim(), P = /[.,?!]/;
    let at = 0;
    for (const g of segs) {
      const w = String(g.te).normalize('NFC');
      while (at < s.length && P.test(s[at]) && !P.test(w[0] || '')) out.push({ te: s[at++], mark: false });
      if (!s.startsWith(w, at)) return segs;
      out.push(g);
      at += w.length;
    }
    if ([...s.slice(at)].some(c => !P.test(c))) return segs;
    return at < s.length ? [...out, { te: s.slice(at), mark: false }] : out;
  }

  function youWrote(diff, st, plain = false) {
    const segs = diff.filter(d => d.got !== null).map(d => ({ te: d.got, mark: !plain && d.status !== 'ok' }));
    return h('div', { class: 'fb-wrote' }, h('p', { class: 'caption', text: 'You wrote' }), markedLine(segs, st, 'lg'));
  }

  // S39 L11: a word built from tiles: what was built, and what is wrong, missing or too many. S41 M4: the tile is named
  function youBuilt(exercise, diff, cx) {
    const off = diff.filter(d => d.status !== 'ok'), all = s => off.every(d => d.status === s);
    const got = diff.filter(d => d.got !== null), sorted = k => diff.map(d => d[k]).filter(Boolean).sort().join('|');
    const space = off.every(d => !String(d.exp || d.got).trim()), one = off.length === 1;
    const tileOf = te => (exercise.tiles || []).find(t => String(t.te).normalize('NFC') === te);
    const glyph = s => (String(s).trim() ? teNode(s, { class: 'te-sm' }) : 'a space');
    // S42 R3: what stands at the place where it goes wrong; with more than one accepted spelling only what holds for each
    const accept = (exercise.accept || []).map(a => split(String(a.te).normalize('NFC')).filter(u => !/^[.,?!]+$/.test(u)));
    const shown = accept.findIndex(a => a.join('') === diff.map(d => d.exp || '').join(''));
    const next = grade.nextWanted(got.map(d => d.got), shown > 0 ? [accept[shown], ...accept] : accept, { tiles: (exercise.tiles || []).map(t => t.te) });
    const said = nextSaid(next, u => (String(u).trim() ? teSay(tileOf(u) || { te: u }, cx) : ['a space']), glyph);
    const text = all('missing') ? (space ? (one ? 'A space is missing.' : 'The spaces are missing.') : said ? null : one ? 'One tile is missing.' : `${off.length} tiles are missing.`)
      : all('extra') ? (space ? 'There is a space too many.' : one ? null : `There are ${off.length} tiles too many.`)
      : sorted('exp') === sorted('got') ? 'The tiles are right, but the order is not.' : null;
    const at = got.findIndex(d => d.status !== 'ok');
    const nth = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][at] || 'next';
    const tile = () => [`The ${nth} tile, `, glyph(got[at].got), ', '];
    const fits = accept.every(a => a[at] !== got[at]?.got), sure = accept.every(a => a[at] === got[at]?.exp);
    const say = text !== null ? [text] : at >= 0 && all('extra') && fits ? [...tile(), 'should not be there.']
      : at >= 0 && one && sure && got.length > 1 && !all('extra') ? [...tile(), 'should be ', glyph(got[at].exp), '.'] : said || ['Look at the correct answer.'];
    const known = got.map(d => tileOf(d.got));
    const word = { rom: known.every(Boolean) ? known.map(t => t.rom).join('') : '', needs: known.flatMap(t => (t && t.needs) || []) };
    return h('p', { class: 'fb-why fb-built', 'data-why': exercise.type }, 'You built ',
      markedLine(got.map(d => ({ te: d.got, mark: false })), 'wrong', 'sm'),
      word.rom && romMode(word, cx) === 'show' ? h('span', { class: 'rom', text: ` (${word.rom})` }) : null, '. ', say);
  }

  // Per-part lines (S2 step 6). design 2 #1: a vowel line shows the learner's own syllable and the
  // expected one, whole (a conjunct with all its consonants), never a sign on a fixed carrier.
  function partLines(diff, expected) {
    const expRoms = new Map();
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      for (const u of expected.units || []) if (u.te && u.rom) expRoms.set(u.te.normalize('NFC'), u.rom);
    }
    const romOf = te => expRoms.get(String(te).normalize('NFC')) || roms.get(String(te).normalize('NFC')) || null;
    const te = s => teNode(s, { class: 'te-md' });
    // A space is named in words (S3: never an empty "( )").
    // design 2 #1 / design 3 #1: a glyph, its romanization and the mark after it never break apart
    const piece = (glyph, rom, after = '') => (!String(glyph ?? '').trim() ? [h('span', { class: 'fb-unit', text: `a space${after}` })]
      : [h('span', { class: 'fb-unit' }, te(glyph), rom ? ` (${rom})${after}` : after)]);
    const endWith = (li, mark) => { const u = li.querySelector('.fb-unit:last-of-type'); (u || li).append(mark); };
    const out = [];
    let missing = null; // design 1 #3b: every missing part on one line, where the first one was
    for (const d of diff) {
      if (d.status === 'ok') continue;
      if ((d.exp && SPACE_OR_PUNCT.test(d.exp)) && (!d.got || SPACE_OR_PUNCT.test(d.got))) continue;
      let kids;
      if (d.status === 'missing') {
        const bit = piece(d.exp, romOf(d.exp));
        if (missing) { endWith(missing, ','); missing.append(' ', ...bit); continue; }
        missing = h('li', { class: 'fb-part', 'data-part': 'missing' }, 'Missing: ', ...bit);
        out.push(missing);
        continue;
      } else if (d.status === 'extra') kids = ['Extra: ', ...piece(d.got, romOf(d.got), '.')];
      else if (d.part === 'vowel') {
        const ev = vowelOf(d.exp), gv = vowelOf(d.got);
        const label = (SIGN.test(ev) || SIGN.test(gv) || ev === '' || gv === '') ? 'Vowel sign: ' : 'Vowel: ';
        kids = [label, 'you wrote ', ...piece(d.got, romOf(d.got), ';'), ' it should be ', ...piece(d.exp, romOf(d.exp), '.')];
      } else {
        const label = d.part === 'consonant' ? 'Consonant: you wrote ' : d.part === 'nasal' ? 'Ending: you wrote ' : 'You wrote ';
        kids = [label, ...piece(d.got, romOf(d.got), ';'), ' it should be ', ...piece(d.exp, romOf(d.exp), '.')];
      }
      out.push(h('li', { class: 'fb-part', 'data-part': d.status === 'wrong' ? (d.part || 'whole') : d.status }, kids));
    }
    if (missing) endWith(missing, '.');
    return out;
  }

  // E11: a letter exercise's sheet: the right letter after a miss (a sign on its carrier, its `say`)
  // and the confidence label of the letter (letter_build: of the answer syllable).
  function letterExtras(exercise, st, cx, parts, rest) {
    const out = [];
    const l = letterById.get(String(exercise.itemIds[0]).slice(2)) || null;
    if (l && st === 'wrong' && (exercise.type === 'letter_sound' || exercise.type === 'letter_name')) {
      const shown = (l.type === 'sign' || l.type === 'mark' || l.type === 'final') ? l.say : (l.glyph || l.say);
      out.push(letterAnswer(l, shown, l.rom, cx));
    }
    parts.push(...out);
    // S35 (UX-15): one small mark in the verdict row; a tap says what it means
    const conf = exercise.type === 'letter_build' && exercise.syllable ? exercise.syllable.confidence : l && l.confidence;
    const mark = confidenceMark(conf);
    if (mark) parts[0].append(mark);
  }

  /** The letter behind a choice of "Which letter did you hear?" (Telugu) or of a letter's name (romanization). */
  function pickedLetter(type, c) {
    const all = [...letterById.values()];
    return (type === 'letter_sound' ? all.find(l => l.say === c) || all.find(l => l.glyph === c) : all.find(l => l.rom === c)) || null;
  }

  /** S46 A: [the right letter, the picked one] after a wrong answer; a built syllable: the one part that was off. */
  function mixedUp(exercise, answer) {
    const t = exercise.type;
    if (t === 'letter_sound' || t === 'letter_name') {
      return [letterById.get(String((exercise.itemIds || [])[0] || '').slice(2)), pickedLetter(t, (exercise.choices || [])[answer])];
    }
    if (t !== 'letter_build' || !exercise.syllable || !answer || typeof answer !== 'object') return [];
    const nfc = x => String(x || '').normalize('NFC'), want = nfc(exercise.syllable.te), got = nfc(answer.syllable);
    const of = g => [...letterById.values()].find(l => g && l.glyph === g);
    if (want.slice(1) === got.slice(1)) return [of(want[0]), of(got[0])];
    return want[0] === got[0] ? [of(want.slice(1)), of(got.slice(1))] : [];
  }

  /** "Compare" stands at the end of the answer's own row, so the sheet stays as tall; large text on a phone: under "More". */
  function addCompare(exercise, answer, cx, parts, rest) {
    const [right, picked] = mixedUp(exercise, answer);
    const btn = compareButton(right, picked, cx);
    if (!btn) {   // S46 B: no pair to compare: what the right letter looks like, as on its card
      if (right && right.shape_note && exercise.type !== 'letter_build') rest.unshift(noteNode('p', 'fb-shape', right.shape_note));
      return;
    }
    const row = parts.map(p => p.querySelector && p.querySelector('.stack-row')).find(Boolean);
    if (row && window.innerWidth / rootFont() >= 20) row.append(btn);
    else rest.unshift(btn);
  }

  // design 1 E3: a letter or syllable answer: audio buttons, then te-xl over its romanization.
  function letterAnswer(src, te, rom, cx, right = false) {
    return h('div', { class: 'fb-answer', 'data-of': right ? 'right' : 'letter' }, right ? null : h('p', { class: 'caption', text: 'Correct answer' }),
      h('div', { class: 'stack-row' }, audioButtons(src, cx, { one: true }),
        h('div', { class: 'stack' }, teNode(te || '', { class: 'te-xl' }),
          rom ? h('span', { class: 'rom rom-lg fb-rom', text: rom }) : null)));
  }

  // The syllable's clip from letters.json; none: no audio.
  function syllableSrc(syl) {
    const c = builtClip(letters, syl.te);
    return c ? { ...c, rom: c.rom || syl.rom } : { te: syl.te, rom: syl.rom };
  }

  // Note, literary and hyd forms (te-sm stacks).
  function extras(it, cx) {
    const out = [];
    const note = noteText(it.note);
    if (note) out.push(h('p', { class: 'fb-note', text: note }));
    // S26 rule 6: a related form's romanization follows the main word's (shown, on tap, or none)
    const mode = romMode(it, cx);
    const variant = (label, v, cls) => {
      if (!v || !v.te) return null;
      const r = v.rom && mode !== 'none' ? h('span', { class: 'rom', text: v.rom }) : null;
      const clip = cls === 'hyd' ? it.audio_hyd : v.audio;   // S39 S2: each form plays its own clip, as on the new-word card
      const said = clip && (clip.f || clip.m) ? { ...it, te: v.te, audio: clip } : null;
      const box = h('div', { class: `fb-variant fb-${cls}`, 'data-variant': cls },
        h('p', { class: 'en fb-variant-label', text: label }),
        h('div', { class: 'stack-row' },
          said ? audioButtons(said, cx, { one: true, label: cls === 'hyd' ? 'Play the Hyderabad form' : 'Play the written form' }) : null,
          h('div', { class: 'stack' }, teNode(v.te, { class: 'te-sm' }), r)),
        v.note ? h('p', { class: 'fb-variant-note', text: noteText(v.note) }) : null);
      if (r && mode === 'tap') { r.hidden = true; box.addEventListener('click', () => { r.hidden = false; }); }
      return box;
    };
    const lit = variant('Written / formal:', it.literary, 'literary');
    const hyd = variant("In Hyderabad you’ll also hear:", it.hyd, 'hyd');
    if (lit) out.push(lit);
    if (hyd) out.push(hyd);
    return out;
  }

  // ---- report sheet (S10, S3; DESIGN 7) ----
  const KIND_TEXT = {
    'wrong-telugu': 'The Telugu is wrong',
    'wrong-english': 'The English is wrong',
    'my-answer-should-count': 'My answer should count',
    audio: 'Something is wrong with the audio',
    other: 'Something else',
  };

  function answerSoFar() {
    if (lastAnswer !== undefined) return lastAnswer;
    const inp = stage.querySelector('.type-input');
    if (inp) return inp.value;
    const placed = stage.querySelectorAll('.answer-line .tile');
    if (placed.length) return [...placed].map(t => t.dataset.value);
    const sel = stage.querySelector('.choice.is-selected');
    if (sel) return Number(sel.dataset.index);
    return null;
  }

  function modal(build, opts = {}) {
    const prev = document.activeElement;
    const backdrop = h('div', { class: 'rp-backdrop' });
    const close = () => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      // a report button that just went to its sent state is disabled: focus Continue (or the step) instead
      const to = typeof opts.returnTo === 'function' ? opts.returnTo() : null;
      const back = to && to.isConnected ? to : prev && !prev.disabled && prev.isConnected ? prev
        : page.querySelector('.fb-continue') || page.querySelector('.ex-title');
      try { back && back.focus && back.focus({ preventScroll: true }); } catch { /* ignore */ }
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') {
        const f = [...backdrop.querySelectorAll('button, input, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    const dialog = build(close);
    backdrop.append(dialog);
    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    cleanups.push(() => backdrop.remove());
    const first = (opts.focus && dialog.querySelector(opts.focus)) || dialog.querySelector('input, button');
    try { first && first.focus({ preventScroll: true }); } catch { /* ignore */ }
    return close;
  }

  // Q3h M2: on a typing step with a keyboard (fine pointer), closing the report dialog puts
  // focus back in the text box so typing and Enter carry on; other steps return to the flag.
  function typingBox() {
    if (stage.hasAttribute('data-answered') || pos >= queue.length) return null;
    const inp = stage.querySelector('.type-input');
    if (!inp || inp.disabled || inp.readOnly) return null;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    return coarse ? null : inp;
  }

  function openReport() {
    if (document.querySelector('.rp-backdrop')) return;
    if (reported.has(stepKey())) return;
    const key = stepKey();
    // after an answer the step on screen is still the one that was answered
    const cur = pos < queue.length ? session.stepAt(exercises, results.slice(0, pos), queue[pos]) : null;
    const snapshot = {
      itemId: cur ? ((cur.itemIds || [])[0] ?? null) : null,
      exercise: { type: cur ? cur.type : null, lessonId, step: Math.min(pos + 1, queue.length),
        itemIds: cur && Array.isArray(cur.itemIds) ? cur.itemIds.slice() : [] },
      answer: cur && UNGRADED.has(cur.type) ? null : answerSoFar(),
    };
    modal(close => {
      const name = 'rp-kind-' + Math.random().toString(36).slice(2, 8);
      const send = h('button', { type: 'button', class: 'btn btn-main rp-send', disabled: true, text: 'Send' });
      const cancel = h('button', { type: 'button', class: 'btn btn-quiet rp-cancel', text: 'Cancel' });
      const rows = report.KINDS.map(k => {
        const input = h('input', { type: 'radio', name, value: k, class: 'rp-radio' });
        input.addEventListener('change', () => { send.disabled = false; });
        return h('label', { class: 'rp-row', 'data-kind': k }, input, h('span', { text: KIND_TEXT[k] }));
      });
      const tid = 'rp-text-' + Math.random().toString(36).slice(2, 8);
      const text = h('textarea', { id: tid, class: 'rp-text', rows: '3', maxlength: '1000' });
      const body = h('div', { class: 'rp-body' },
        h('fieldset', { class: 'rp-kinds' }, h('legend', { class: 'visually-hidden', text: 'What is wrong?' }), rows),
        h('label', { class: 'rp-text-label', for: tid, text: 'Tell us more (optional)' }), text);
      const actions = h('div', { class: 'rp-actions' }, cancel, send);
      const dialog = h('section', { class: 'rp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': name + '-t' },
        h('h2', { class: 'rp-title', id: name + '-t', text: 'Report a problem' }), body, actions);
      cancel.addEventListener('click', close);
      send.addEventListener('click', () => {
        const picked = dialog.querySelector('.rp-radio:checked');
        if (!picked || reported.has(key)) return;
        reported.add(key);
        send.disabled = true;
        report.add({ ...snapshot, kind: picked.value, text: text.value }).catch(() => {});
        markReported();
        const done = h('button', { type: 'button', class: 'btn btn-main rp-close', text: 'Close' });
        done.addEventListener('click', close);
        body.replaceChildren(reportDone());
        actions.replaceChildren(done);
        try { done.focus({ preventScroll: true }); } catch { /* ignore */ }
      });
      return dialog;
    }, { returnTo: () => typingBox() || (reported.has(key) ? flagBtn : null) }); // Q3f minor 3
  }

  // ---- leaving ----
  function confirmLeave(nextRoute) {
    if (document.querySelector('.rp-backdrop')) return;
    modal(close => {
      const stay = h('button', { type: 'button', class: 'btn btn-main leave-stay', text: 'Keep going' });
      const go = h('button', { type: 'button', class: 'btn btn-secondary leave-go', text: 'Leave' });
      stay.addEventListener('click', close);
      go.addEventListener('click', () => {
        close();
        leaving = true;
        router.setGuard(null);
        router.go('#' + nextRoute.path);
      });
      return h('section', { class: 'rp rp-leave', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'leave-t' },
        h('h2', { class: 'rp-title', id: 'leave-t', text: review ? 'Leave this review?' : 'Leave this lesson?' }),
        h('p', { text: 'Your place is saved. You can carry on later.' }),
        h('div', { class: 'rp-actions' }, go, stay));
    }, { focus: '.leave-stay' }); // Q3f minor 5: the safe choice is the default; Esc stays too
  }

  // ---- summary (S10; DESIGN 7 "Summary screen") ----
  // S32 rule 9: is there still a lesson to do? (then a short review alone is not the day's goal)
  function lessonOpen() {
    try {
      const m = pathModel(index, letters, store.get('progress'), settings);
      return [...m.letterLessons, ...m.units.flatMap(u => u.nodes)].some(n => n.state === 'open' && !(settings.reads && n.kind === 'letters'));
    } catch { return true; }
  }

  function summary() {
    finished = true;
    router.setGuard(null);
    const secs = Math.round(elapsed());
    // S37 ENG-13: a run begun just before midnight counts for that day
    const run = session.savedRun(lessonId);
    const today = session.localDate(session.practiceDay((run && run.started) || Date.now() - secs * 1000));
    // S26 follow-up 3: the daily goal (Home's goalToday) before and after this session is written
    const goalOf = () => goalToday(store.get('streak'), store.get('progress'), (store.get('settings') || {}).goal || 1, today);
    const goalBefore = goalOf(), daysBefore = structuredClone(store.get('streak') || {});
    const s = session.finish({ kind: review ? 'review' : isLetters ? 'letters' : 'lesson', lesson: review ? null : lesson, exercises, results, secs,
      nothingElse: !!review && !lessonOpen(), ids });
    // S37 ENG-04: nothing is praised that is not on the phone
    if (s.saved === false) {
      el.replaceChildren(unsavedView({ onLeave: () => router.go('#/') }));
      window.scrollTo(0, 0);
      el.querySelector('#unsaved-h').focus({ preventScroll: true });
      return;
    }
    const goalAfter = goalOf();
    const goalMet = goalBefore.done < goalBefore.goal && goalAfter.done >= goalAfter.goal;
    // S39: a review too short for the goal says what is missing
    const goalLeft = review ? goalMore(goalAfter, ((store.get('streak') || {}).cards || {})[today],
      dueCount(store.get('cards'), ids, new Date()).total) : null;
    const missed = s.revisit.filter(id => (id.startsWith('L:') ? letterById.has(id.slice(2)) : items.has(id)))
      .map((id, i) => ({ id, i, r: s.grades[id] === 'again' ? 0 : 1 })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.id);

    // S38 V12: the unit's kolam, one part for each of its lessons that is finished: the word lessons, as on Home, and
    // after a letters lesson the letter lessons
    const uid = String(lessonId).split('.')[0];
    const inUnit = review ? [] : isLetters ? letters.lessons.filter(l => String(l.id).split('.')[0] === uid) : unit.lessons || [];
    // S42 R2: nothing missed: every graded step right the first time, none "Almost", none passed over (saying it aloud may be)
    const clean = s.graded > 0 && s.right === s.graded && !results.some(r => r.state === 'wrong' || r.state === 'close'
      || (r.state === 'skipped' && !SPEAKING.has((exercises[r.k] || {}).type)));
    const art = s.graded ? endArt({ share: { right: s.right, of: s.graded, clean } })
      : endArt({ done: inUnit.filter(l => (s.progress.lessons[l.id] || {}).done).length, total: inUnit.length, weak: !!s.weak, fresh: !s.replay });
    // S35 "Lesson end": at most three to try again, the missed ones before the near misses; one play button each
    const cx = makeCtx({ item: x => items.get(x) || null, settings });
    const revisit = missed.slice(0, TRY_AGAIN).map(id => {
      if (id.startsWith('L:')) {
        const l = letterById.get(id.slice(2));
        return h('li', { class: 'sum-word sum-letter', 'data-card': '' },
          h('div', { class: 'stack-row' }, audioButtons(l, cx, { one: true, label: `Play ${l.rom || 'letter'}` }),
            h('div', { class: 'stack' }, teNode(l.say || l.glyph, { class: 'te-lg' }), h('span', { class: 'rom', text: l.rom || '' }))));
      }
      const it = items.get(id);
      return h('li', { class: 'sum-word', 'data-card': '', 'data-item': id },
        h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true, label: `Play ${it.en}` }),
          h('div', { class: 'stack' }, teWords(it, cx, 'md'), h('p', { class: 'en', text: meaning(it) }))));
    });

    // Q3c minor 5: an Almost counts as right, so the summary does not claim "first try" then and
    // heads the list as near misses (when nothing was plainly wrong).
    const anyClose = results.some(r => r.state === 'close');
    const anyWrong = results.some(r => r.state === 'wrong');
    // Q3c minor 6: a reload on this screen goes home, not into a new run of the lesson.
    if (!review) {
      try { sessionStorage.setItem(DONE_KEY, location.hash); } catch { /* storage blocked */ }
      cleanups.push(() => { try { sessionStorage.removeItem(DONE_KEY); } catch { /* storage blocked */ } });
    }
    const cont = h('button', { type: 'button', class: 'btn btn-main sum-continue', text: 'Continue' });
    cont.addEventListener('click', () => router.go('#/'));
    // S32 rule 26: a weak run is not dressed up, and its first button goes back to what was missed
    let again = null;
    if (s.weak && missed.length) {
      again = h('button', { type: 'button', class: 'btn btn-main sum-again', text: 'Go again on the ones you missed' });
      const list = missed.slice(0, SESSION_MAX);
      again.addEventListener('click', () => (review && review.run ? review.run('again', list)
        : router.go(`#/review?again=${encodeURIComponent(list.join(','))}`)));
      cont.className = 'btn btn-quiet sum-continue';
    }
    // S32 rule 28: what is still to review after a run, and the next 15
    let togo = null, moreBtn = null;
    if (review && review.run && !notAll) {
      const left = dueCount(s.cards, ids, new Date()).total;
      if (left) {
        togo = h('div', { class: 'sum-hero', 'data-card': '' }, h('p', { class: 'sum-togo' }, h('strong', { text: String(left) }), ' to go'),
          h('p', { class: 'sum-togo-sub', text: 'Still waiting to be reviewed. Now or later is fine.' }));
        moreBtn = h('button', { type: 'button', class: `btn ${again ? 'btn-quiet' : 'btn-main'} sum-next`,
          text: `Do ${dueIds(s.cards, ids, new Date()).length} more` });
        moreBtn.addEventListener('click', () => review.run('due', dueIds(store.get('cards'), ids, new Date())));
        cont.className = 'btn btn-quiet sum-continue';
      } else togo = h('div', { class: 'sum-hero', 'data-card': '' }, h('p', { class: 'sum-togo', text: missed.length ? 'Nothing else is due' : 'All caught up' }),
        missed.length ? h('p', { class: 'sum-togo-sub', text: `${missed.length} to go again. They come back soon by themselves.` }) : null);
    }
    // S40: the lesson that finishes its unit says so, with everything the unit was for
    const unitDone = !review && !s.replay && inUnit.length > 0 && inUnit.every(l => (s.progress.lessons[l.id] || {}).done);
    const unitNo = Number(uid.replace(/\D/g, '')) || '';
    const unitCard = unitDone && !s.weak ? unitEnd(inUnit, unitNo, cx, s) : null;   // S43: a weak run claims nothing
    // S46 B: a weak run begins with what went right, counted, then the round
    const title = s.weak ? (s.right ? `${s.right} answer${s.right === 1 ? '' : 's'} right` : review ? 'You went through them all' : isLetters ? 'You met every letter' : 'You met every word') : review && clean ? 'Nothing missed' : review ? (togo && togo.querySelector('strong') ? 'This round is done' : 'Review complete')
      : unitDone ? `Unit ${unitNo} ${isLetters ? 'letters ' : ''}complete` : clean ? 'Nothing missed' : s.replay ? 'Lesson practised' : 'Lesson complete';
    // S32 rule 27, S35: what the lesson was for comes first, and the one thing to say tonight. A weak run leaves
    // the claim out: the phrase stays.
    const tonight = !review && !isLetters && lesson.tonight ? items.get(lesson.tonight) : null;
    const can = !review && !isLetters && lesson.can && !s.weak && !unitCard ? String(lesson.can).replace(/[.]$/, '') : null;   // S40: the unit's list has it
    // S38 UX-16: a letters lesson too: what it was for, before the score
    const learnt = isLetters && !review && !s.weak && !unitCard ? known(lesson.letters, s).filter(id => !missed.includes(`L:${id}`)).map(id => letterById.get(id)).filter(Boolean) : [];   // S44: not a letter that stands under "Try these again"
    const hero = learnt.length ? h('div', { class: 'sum-hero', 'data-card': '' }, h('p', { class: 'sum-can sum-read' },
      h('span', { class: 'sum-can-label', text: 'You can now read' }), ' ',
      h('span', { class: 'sum-can-what' }, learnt.flatMap((l, i) => [i ? '  ' : '', teNode(l.say || l.glyph, { class: 'te-lg' })]))))
      : can || tonight ? h('div', { class: 'sum-hero', 'data-card': '' },
      can ? h('p', { class: 'sum-can' }, h('span', { class: 'sum-can-label', text: 'You can now' }), ' ', h('span', { class: 'sum-can-what', text: can })) : null,
      tonight ? h('div', { class: 'sum-tonight', 'data-item': tonight.id },
        h('p', { class: 'caption', text: s.weak || s.grades[tonight.id] === 'again' ? 'Say this together with your partner tonight:' : 'Say this to your partner tonight:' }),
        h('div', { class: 'stack-row' }, audioButtons(tonight, cx, { one: true, label: `Play ${tonight.en}` }),
          h('div', { class: 'stack' }, teWords(tonight, cx, teSize(tonight.te)), h('p', { class: 'en', text: meaning(tonight) })))) : null) : null;
    const mark = endMark(daysBefore, store.get('streak') || {}, today);
    const days = streakText(currentRun(store.get('streak'), today), practised(store.get('streak'), today));
    // S26 follow-up 1: only when Review's mistakes list (store 'mistakes', words and letters alike) now holds one of them
    const toReview = revisit.length && !again && s.revisit.some(id => s.mistakes && s.mistakes[id]) ? h('a', { class: 'btn btn-quiet sum-review-link', href: '#/review?go=mistakes',
      text: missed.length > TRY_AGAIN ? `Practise all ${missed.length} in Review` : 'Practise these in Review' }) : null;
    const ways = h('div', { class: 'sum-ways' });
    const box = h('section', { class: 'lesson-summary', 'data-score': String(s.score), 'data-right': String(s.right),
      'data-graded': String(s.graded), 'data-pct': String(s.pct), 'data-weak': String(!!s.weak), 'data-xp': String(s.xp), 'data-secs': String(s.secs),
      'data-replay': String(s.replay), 'data-kind': s.kind, 'data-unit-done': String(unitDone) },
    h('header', { class: 'sum-head' }, h('h1', { class: 'screen-title sum-title', tabindex: '-1', text: title }),
      s.weak ? h('p', { class: 'sum-round', text: `${s.right ? 'The others are' : 'They are'} worth one more round.` }) : null, art),
    mark ? h('p', { class: 'sum-mark' }, icon('tick', 'sum-goal-tick'), h('span', { text: mark })) : null,
    // S42 R2: up to three plain facts with the day's goal and the long run; no seconds
    endFacts([['sum-fraction', s.graded && (unitDone && clean ? 'Nothing missed' : `${s.right} of ${s.graded} right`)], ...(mark ? [] : [['sum-streak', days]]),
      ['sum-said', s.said && `${s.said} said from memory`]].filter(f => f[1]).slice(0, 3 - [goalMet || goalLeft, mark].filter(Boolean).length)),
    togo, unitCard, hero,
    goalMet ? h('p', { class: 'sum-goal', 'data-met': 'true' }, icon('tick', 'sum-goal-tick'), h('span', { class: 'sum-goal-text', text: 'Daily goal met' }))
      : goalLeft ? h('p', { class: 'sum-goal', 'data-met': 'false', text: goalLeft }) : null,
    revisit.length ? h('div', { class: 'sum-revisit' }, h('h2', { class: 'sum-h2',
      text: anyClose && !anyWrong ? 'Almost right: look at these again' : 'Try these again' }),
      h('ul', { class: 'sum-words' }, revisit)) : null,
    // S42 R2: one filled button and at most one more, outlined (S46 B); every other way on is a link under them
    // (the way to the missed words stands right under the bar, not in it: a second row there covers the card on a small phone)
    h('div', { class: 'sum-actions' }, again || moreBtn || cont, again || moreBtn ? cont : null),
    ways);
    if (again && moreBtn) ways.append(moreBtn);
    if (toReview) ways.append(toReview);
    // S20 lesson-to-writing bridge: a quiet card, with the other ways on under the buttons (S42 R2). Decided here from the
    // lesson, the writing record and the stroke data already loaded for the lesson: no writing module loads.
    const meet = isLetters && !review ? newToWriting(lesson, letters, strokes) : [];
    if (meet.length) ways.append(meetCard(meet, lesson, letters));
    if (!review && !isLetters) { const talk = summaryTalkCard(unit, lessonId, store.get('progress')); if (talk) ways.append(talk); }   // S23
    el.replaceChildren(box);
    window.scrollTo({ top: 0, behavior: 'instant' });   // S40: the page starts at its heading, wherever the last step stood
    if (!review) writeBlock(box, s);
    cleanups.push(endAtRest(box, box.querySelector('.sum-actions')));   // S39 L7
    const first = again || moreBtn || cont;   // S42 R2: with large text it stands after the page: the title has the focus then
    try { (first.getBoundingClientRect().bottom > innerHeight + 1 ? box.querySelector('.sum-title') : first).focus({ preventScroll: true }); } catch { /* ignore */ }
    // S18 "Writing in reviews" (default off): after a "Practise again" run, up to two letters from memory.
    // Not scored: the lesson result above is already saved and writing never changes it.
    if (!review && s.replay && (store.get('settings') || {}).writeInReviews) {
      const slot = h('div', { class: 'sum-write' });
      box.querySelector('.sum-actions').before(slot);
      import('./write.js').then(m => m.reviewTail(slot, {})).then(ok => { if (!ok) slot.remove(); })
        .catch(() => slot.remove());
    }
  }

  // S40: the end of a unit: what each of its lessons was for, with its phrase to hear (or all the letters it taught)
  // S43: only what was right at its last try; the rest is named as worth another round, without a claim
  function known(ids, s) {
    return knownLetters(ids, { cards: s.cards, letters: (store.get('progress') || {}).letters, reads: (store.get('settings') || {}).reads });
  }
  function unitEnd(lessons, n, cx, s) {
    const earned = isLetters ? [] : lessons.filter(l => lessonEarned(l, { progress: s.progress, cards: s.cards }));
    const rest = isLetters ? [] : lessons.filter(l => !earned.includes(l));
    const rows = earned.filter(l => l.can).map(l => {
      const say = items.get(l.show) || items.get(l.tonight);   // the phrase that shows the claim, as on Progress
      return h('li', { class: 'sum-unit-row' }, say && hasAudio(say) ? audioButtons(say, cx, { one: true, label: `Play ${say.en}` }) : null,
        h('div', { class: 'sum-unit-text' }, h('p', { class: 'sum-unit-can', text: String(l.can).replace(/[.]$/, '').replace(/^./, c => c.toUpperCase()) }),
          say ? teWords(say, cx, 'sm') : null));
    });
    const all = isLetters ? [...new Set(lessons.flatMap(l => l.letters || []))].filter(id => letterById.has(id)) : [];
    const read = known(all, s), glyphs = (read.length ? read : all).map(id => letterById.get(id));
    const later = read.length ? all.length - read.length : 0;
    if (!rows.length && !glyphs.length) return null;
    return h('section', { class: 'sum-unit', 'data-card': '' },
      h('h2', { class: 'sum-unit-h', text: rows.length ? `What you can do after Unit ${n}` : `The ${glyphs.length} letters and signs you ${read.length ? 'can read now' : 'have met'}` }),
      rows.length ? h('ul', { class: 'sum-unit-list' }, rows)
        : h('p', { class: 'sum-unit-letters' }, glyphs.flatMap((l, i) => [i ? ' ' : '', teNode(l.say || l.glyph, { class: 'te-md' })])),
      rest.length ? h('p', { class: 'sum-togo-sub sum-unit-rest' }, `${rest.length} ${rest.length === 1 ? 'lesson is' : 'lessons are'} worth another round: `,
        rest.flatMap((l, i) => [i ? ', ' : '', h('a', { href: `#/lesson/${l.id}`, text: l.title })]), '.')
        : later ? h('p', { class: 'sum-togo-sub sum-unit-rest', text: `${later} more ${later === 1 ? 'needs' : 'need'} another look. Review brings ${later === 1 ? 'it' : 'them'} back.` }) : null);
  }

  // S36 items 10 and 11: a known word to read after a letters lesson, one word to write by hand after a word lesson,
  // both with the other ways on. Neither changes a score.
  function writeBlock(box, s) {
    // a word can only be written once its letters are, so without any writing nothing is loaded
    if (!isLetters && !Object.keys((store.get('writing') || {}).items || {}).length) return;
    const done = (store.get('progress') || {}).lessons || {};
    const met = isLetters ? (letters.lessons || []).filter(l => l.id === lessonId || (done[l.id] || {}).done).flatMap(l => l.letters || []) : [];
    // S44 C8: not a word made for letters that were just missed; after a run with nothing right, none
    if (isLetters && s.graded && !s.right) return;
    const fresh = (lesson.letters || []).filter(id => !s.revisit.includes(`L:${id}`));
    import('./write.js').then(m => (isLetters ? m.readThisCard(met, { fresh, read: exercises.some(e => e.read) }) : m.writeThisLink(lessonId)))
      .then(n => { if (!n || !box.isConnected) return; box.querySelector('.sum-ways').append(n); }).catch(() => { /* the lesson is finished without it */ });
  }

  return cleanup;
}

// S20 lesson-to-writing bridge. The letters and syllables a letter lesson introduced that the learner has
// not yet written: a letter or joined letter below stage 2 (Trace not passed), a syllable below 4 (Copy,
// its first stage, not passed). A letter needs usable stroke data, a syllable its built entry. Read only:
// nothing here touches cards, progress or the writing record.
export const MEET_KEY = 'telugu.write-meet';
export const MEET_RUN = 8;
const MEET_SHOW = 6;
function newToWriting(lesson, L, strokes) {
  if (!lesson || !L || !Array.isArray(L.letters) || !strokes || !strokes.letters) return [];
  let w = null;
  try { w = store.get('writing'); } catch { w = null; }
  const rec = id => (w && w.items && w.items[id] && typeof w.items[id] === 'object' ? w.items[id] : {});
  const stage = id => Number(rec(id).stage) || 0;
  const byId = new Map(L.letters.map(l => [l.id, l]));
  const out = [];
  for (const id of lesson.letters || []) {
    const l = byId.get(id);
    if (!l || stage(id) >= 2) continue;
    if (l.type === 'cluster' ? !l.glyph : !exgen.strokeEntryOk(strokes.letters[id])) continue;
    out.push({ id, te: l.say || l.glyph });
  }
  const carrierId = (L.letters.find(l => l.glyph === L.carrier) || {}).id;
  for (const s of lesson.syllables || []) {
    const p = s && s.parts;
    if (!p) continue;
    const c = L.letters.find(l => l.glyph === p.c && l.type !== 'cluster' && !/sign|mark|final/.test(l.type || ''));
    const g = L.letters.find(l => l.glyph === p.s && /sign/.test(l.type || ''));
    if (!c || !g || c.id === carrierId || !(L.built && L.built[c.id] && L.built[c.id][g.id])) continue;
    const id = `S:${c.id}+${g.id}`;
    if (stage(id) >= 4 || out.some(x => x.id === id)) continue;
    out.push({ id, te: L.built[c.id][g.id].te || s.te, syl: s });
  }
  return out.slice(0, MEET_RUN);
}

// S26 rule 7: the card lists every letter the lesson taught (a sign on its carrier, as `say` has it),
// each chip with its own 44 px play control; the ones the writing run will take carry data-meet-item.
function meetCard(meet, lesson, L) {
  const shown = meet.slice(0, MEET_SHOW);
  const rest = meet.length - shown.length;
  const go = h('button', { type: 'button', class: 'btn btn-secondary sum-meet-go', text: 'Write them' });
  go.addEventListener('click', () => {
    try { sessionStorage.setItem(MEET_KEY, JSON.stringify(meet.map(x => x.id))); } catch { /* storage blocked */ }
    router.go('#/write/meet');
  });
  const byId = new Map(((L && L.letters) || []).map(l => [l.id, l]));
  const taught = ((lesson && lesson.letters) || []).map(id => byId.get(id)).filter(Boolean);
  const inRun = new Set(shown.map(x => x.id));
  // a11y phase 4: a chip whose audio fails says so in visible text, in a polite live region (not only a title)
  const msg = h('div', { class: 'audio-msg sum-meet-msg', role: 'status', 'aria-live': 'polite', 'data-meet-msg': '' });
  const chip = (l, runId) => {
    const te = l.say || l.glyph || l.te;
    const attrs = { class: 'sum-meet-item', 'data-meet-letter': l.id, ...(runId ? { 'data-meet-item': runId } : {}) };
    // design 3 #7: a chip has both its play button and its romanization, or neither (never a dead play button)
    if (!(l.audio && l.rom)) return h('li', attrs, teNode(te, { class: 'te-md' }));
    const play = h('button', { type: 'button', class: 'sum-meet-play', 'aria-label': `Play ${l.rom}` }, icon('play'));
    play.addEventListener('click', () => {
      const s = store.get('settings');
      audio.play(l, { voice: s.voice, slow: !!s.slow })
        .then(() => { play.removeAttribute('data-failed'); play.removeAttribute('title'); msg.replaceChildren(); })
        .catch(() => { play.dataset.failed = 'true'; play.title = 'Audio could not play. Tap to try again.';
          msg.replaceChildren(h('span', { class: 'audio-msg-text', text: `Audio for ${l.rom} could not play. Tap play to try again.` })); });
    });
    return h('li', attrs, play, teNode(te, { class: 'te-md' }), h('span', { class: 'rom rom-sm', text: l.rom }));
  };
  const items = taught.map(l => chip(l, inRun.has(l.id) ? l.id : null));
  // the writing run's syllables (S:c+sign) that are not a taught letter's own chip
  for (const x of shown) {
    if (byId.has(x.id) && taught.some(l => l.id === x.id)) continue;
    // design 3 #7: a syllable chip has its play button and romanization like a letter's (from the lesson's syllable)
    const syl = x.syl && x.syl.rom && x.syl.audio ? { te: x.te, rom: x.syl.rom, audio: x.syl.audio } : null;
    if (syl) { const li = chip(syl, x.id); li.classList.add('sum-meet-syl'); li.removeAttribute('data-meet-letter'); items.push(li); continue; }
    items.push(h('li', { class: 'sum-meet-item sum-meet-syl', 'data-meet-item': x.id }, teNode(x.te, { class: 'te-md' })));
  }
  return h('section', { class: 'sum-meet', 'data-write-meet': '', 'data-n': String(meet.length), 'aria-labelledby': 'sum-meet-h' },
    h('h2', { class: 'sum-meet-h', id: 'sum-meet-h', text: 'Write this lesson’s letters' }),
    h('p', { class: 'sum-meet-note', text: 'Optional, and only letters from this lesson. Writing does not change your lesson score.' }),
    h('ul', { class: 'sum-meet-list', 'aria-label': 'Letters this lesson taught' }, items,
      rest > 0 ? h('li', { class: 'sum-meet-more', text: `+${rest} more` }) : null),
    msg, go);
}

// design 1 #4: steps whose right sheet shows the answer block (no caption)
// design 4 #1/#3: listening and speaking steps too (the card above may be out of sight)
// design 3 (round-2 #14): not 'speak': its prompt card with the word and its audio stays right above the sheet
// the English of the answer already stands in the question of these (the listening ones show it once answered)
const HEARD = new Set(['listen_choice', 'listen_bank', 'listen_type']);   // S40: only the sound was asked: the answer says what it means
const ASKED_EN = new Set(['pattern_ask', 'choice_en_te', 'bank_en_te', 'typein', 'listen_bank', 'listen_type']);
const NO_REPLAY = new Set(['speak', 'match', 'letter_build', 'letter_sound', 'letter_name']);   // S40: these have it already, or need none

// The home screen's lock rule (home.pathModel); a lesson the path does not list is not locked.
function lockedOnPath(index, letters, lessonId, isLetters, settings) {
  try {
    const m = pathModel(index, letters, store.get('progress'), settings);
    const nodes = isLetters ? m.letterLessons : m.units.flatMap(u => u.nodes).filter(n => n.kind === 'lesson');
    const n = nodes.find(x => x.id === lessonId);
    return !!(n && n.state === 'locked');
  } catch {
    return false;
  }
}

