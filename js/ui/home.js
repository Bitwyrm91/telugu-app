// ui/home.js: the home path (task E8; SPECS S10 "Unlocking", S3 `progress`; DESIGN 7 "Path node").
//
//   render(el, route) -> nothing
//   pathModel(index, letters, progress, settings) -> {units, letterLessons, next}   (pure; tests use it)
//   lessonSteps(resume, totalSteps) -> {step, total} | null                       (pure; S27 D)
//   talkPicks(index, progress, today) -> {fresh, last, worst, today, since}       (pure; S33 2-3, S39)
//   pathWindow(model) -> [node ids kept in sight while the path is folded]         (pure; S35)
//
// Units in index order, each a header card then its word lessons as path nodes. Letter lessons are
// side nodes: a1 after lesson 1 of its unit, a2 after lesson 3, a3 (and any later) after lesson 4,
// or after the unit's last lesson when it has fewer. With settings.reads they are not on the path.
// States come only from the store's `progress` (kept across reloads by store.js):
//   word lesson: done if progress.lessons[id].done; else open if its unit is open and it is the
//     unit's first lesson or the lesson before it is done; else locked.
//   unit: the first is open; unit N+1 opens when every lesson of unit N listed in index.json is done.
//   letter lesson: own sequence across the course (letters.json order); the first is open, each later
//     one opens when the one before it is done; never blocked by word lessons, never blocks them.
// Letter lessons are named "Letters <n>" in course order (letters.json order, from 1) everywhere (S27 D).
// S33/S35, top to bottom: header, the "Today" card (today.js decides its rows; goal and streak are inside
// it; its button is the only filled one on the screen), notices (home-notices.js), "At their house", the
// path with the current lesson and its neighbours, "Show all lessons".
// Telugu (the side node glyph) goes in only through teNode.

import * as store from '../store.js';
import * as content from '../content.js';
import { teNode } from './te.js';
import { shownLetter } from '../aksharas.js';   // design 2 A1: a sign is shown on its carrier
import { h, ensureStyles, makeCtx, teWords, audioButtons, hasAudio } from '../ex/common.js';
import { localDate, savedRuns, loadResume } from '../session.js';
import * as streaks from '../streak.js';
import * as pick from '../reviewpick.js';
import { plan, learnFacts, daysAway, writeTurn, talkTurn, dayOf, writeLeft, weakToday, tonightOf, AWAY_DAYS, PILE } from '../today.js'; // S33 1-4
import { nextGain, ownWords } from '../reading.js';   // S44 B4, B5
import { isDone, lessonDone } from '../talk.js';
import { WEAK_BELOW, lessonEarned } from '../earned.js';
import { partMissing, retryPart } from './load-failed.js'; // S37: "Unit 2 could not load."
import { meaning } from './meaning.js';
import { emptyKolam } from './kolam.js';
import { homeExtras } from './home-notices.js'; // F5/F7: update line, save reminder
import { dataStyles } from './data-views.js';
import '../live.js'; // S37: drawn again when another page saved something, or the date changed
import { practiceState, writingState, writeReady } from './practice.js'; // S27 A

// ---- styles ---------------------------------------------------------------------------------

// S30: resolves once home.css has loaded; render() waits for it, so Home is never drawn unstyled first.
let styled = null;
function homeStyles() {
  if (typeof document === 'undefined') return Promise.resolve();
  if (styled) return styled;
  const href = new URL('../../css/home.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return (styled = Promise.resolve());
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  styled = new Promise(res => {
    link.addEventListener('load', res, { once: true });
    link.addEventListener('error', res, { once: true });
    setTimeout(res, 5000); // a stylesheet that never answers must not block the screen
  });
  document.head.append(link);
  return styled;
}

// ---- icons ----------------------------------------------------------------------------------

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const ICONS = {
  tick: `<path d="M5 12.5l4.5 4.5L19 7.5" ${S}/>`,
  play: `<path d="M8 5.5v13l10.5-6.5z" ${S}/>`,
  lock: `<rect x="5" y="11" width="14" height="9.5" rx="2" ${S}/><path d="M8 11V8a4 4 0 0 1 8 0v3" ${S}/>`,
  flame: `<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.6 3-5.6 3.8-9 2.2 1.3 3.2 3.4 3.2 5.2 1-.6 1.6-1.6 1.8-2.8 1.7 1.5 4.2 3.8 4.2 6.6 0 3.4-2.6 6-6.5 6z" ${S}/>`,
  pen: `<path d="M15.5 4.5l4 4L9 19H5v-4z" ${S}/><path d="M13 7l4 4" ${S}/>`,
  book: `<path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5v13c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z" ${S}/><path d="M12 6v13" ${S}/>`,
  review: `<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1" ${S}/><path d="M17.8 3.5v3.6h-3.6M6.2 20.5v-3.6h3.6" ${S}/>`, // S11 F2
  chev: `<path d="M9.5 6l6 6-6 6" ${S}/>`, // S11 F3: the streak line links to stats
  talk: `<path d="M4 5h11v8H9l-3 3v-3H4z" ${S}/><path d="M17 9h3v8h-2v3l-3-3h-4v-2" ${S}/>`,
  letters: `<rect x="4" y="4" width="16" height="16" rx="4" ${S}/><path d="M9 15.5l3-7.5 3 7.5M10 13h4" ${S}/>`,
  shield: `<path d="M12 3.5l7 2.8v5.2c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6.3z" ${S}/>`,
  house: `<path d="M4 11.5L12 5l8 6.5" ${S}/><path d="M6.5 10v9h11v-9M10.5 19v-5h3v5" ${S}/>`,
  cross: `<path d="M6 6l12 12M18 6L6 18" ${S}/>`,
  down: `<path d="M6 9.5l6 6 6-6" ${S}/>`,
  stats: `<path d="M5 20V12M10 20V6M15 20v-9M20 20V9" ${S}/>`,
};
function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = ICONS[name];
  return s;
}

// ---- the model (pure) -------------------------------------------------------------------------

const SIDE_AFTER = [0, 2, 3]; // a1 after lesson 1, a2 after lesson 3, a3 after lesson 4 (0-based)

function unitNumber(id) {
  const m = /^u(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : null;
}

function letterNumber(id) {
  const m = /\.a(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : null;
}

function unitOfLetterLesson(l) {
  return l.unit || String(l.id).split('.')[0];
}

// The glyph a side node shows: the lesson's first letter; a sign or mark sits on its carrier (`say`).
function sideGlyph(lesson, letters) {
  const first = (lesson.letters || [])[0];
  const l = (letters && letters.letters || []).find(x => x.id === first);
  return shownLetter(l) || null;
}

/** "Letters 3": the course-order name of a letter lesson (S27 D). */
export const lettersName = num => `Letters ${num || ''}`.trim();

/** "Letters 3" for a letter lesson id: course order in `lessons` (letters.json order), else the id's
 *  number. Moved here from letters.js (S28; letters.js re-exports it) so lesson.js does not load the
 *  Letters screen and its writing modules for a word lesson (w4). */
export function lessonHeading(id, lessons = null) {
  if (Array.isArray(lessons)) {
    const i = lessons.findIndex(l => l && l.id === id);
    if (i >= 0) return `Letters ${i + 1}`;
  }
  const m = /^u(\d+)\.a(\d+)$/.exec(String(id));
  return m ? `Letters ${Number(m[2])}` : null;
}

export function pathModel(index, letters, progress, settings = {}) {
  const done = id => !!(progress && progress.lessons && progress.lessons[id] && progress.lessons[id].done);
  const best = id => (progress && progress.lessons && progress.lessons[id] && progress.lessons[id].best) || 0;

  // Letter lessons: one sequence across the course.
  let lls = letters && letters.lessons;
  if (lls && !Array.isArray(lls)) lls = Object.entries(lls).map(([id, v]) => ({ id, ...v }));
  const letterLessons = [];
  let prevDone = true;
  (lls || []).forEach((l, i) => {
    const state = done(l.id) ? 'done' : (settings.reads || prevDone ? 'open' : 'locked');
    letterLessons.push({
      kind: 'letters', id: l.id, unit: unitOfLetterLesson(l), n: letterNumber(l.id), num: i + 1,
      state, best: best(l.id), glyph: sideGlyph(l, letters), letters: (l.letters || []).slice(),
      reason: state === 'locked' ? `Finish ${lettersName(i)} first` : null,
      href: '#/letters/' + encodeURIComponent(l.id),
    });
    prevDone = done(l.id);
  });

  const units = [];
  let unitOpen = true;
  let prevUnit = null;
  for (const u of (index && index.units) || []) {
    const lessons = (u.lessons || []).map(l => (typeof l === 'string' ? { id: l, title: l } : l));
    const nodes = [];
    let before = true;
    lessons.forEach((l, i) => {
      const state = done(l.id) ? 'done' : (unitOpen && before ? 'open' : 'locked');
      let reason = null;
      if (state === 'locked') {
        reason = unitOpen || i > 0 ? `Finish “${lessons[i - 1].title || lessons[i - 1].id}” first`
          : `Finish Unit ${prevUnit && prevUnit.n != null ? prevUnit.n : ''} first`.replace('  ', ' ');
      }
      nodes.push({ kind: 'lesson', id: l.id, title: l.title, state, best: best(l.id), reason, href: '#/lesson/' + encodeURIComponent(l.id) });
      before = done(l.id);
    });
    // Side nodes, placed after their word lesson (display only).
    if (!settings.reads && lessons.length) {
      const mine = letterLessons.filter(x => x.unit === u.id);
      const placed = new Map(); // lesson index -> side nodes after it
      for (const x of mine) {
        const k = x.n ? x.n - 1 : 0;
        const after = Math.min(SIDE_AFTER[Math.min(k, SIDE_AFTER.length - 1)], lessons.length - 1);
        if (!placed.has(after)) placed.set(after, []);
        placed.get(after).push(x);
      }
      for (let i = lessons.length - 1; i >= 0; i--) {
        if (placed.has(i)) nodes.splice(nodes.findIndex(n => n.id === lessons[i].id) + 1, 0, ...placed.get(i));
      }
    }
    const doneCount = lessons.filter(l => done(l.id)).length;
    const unit = {
      id: u.id, n: unitNumber(u.id), title: u.title, open: unitOpen,
      done: doneCount, total: lessons.length, nodes,
    };
    units.push(unit);
    prevUnit = unit;
    unitOpen = unitOpen && doneCount === lessons.length;
  }

  // "Next up": the first open word lesson, else the first open letter lesson on the path.
  const all = units.flatMap(u => u.nodes);
  const next = all.find(n => n.kind === 'lesson' && n.state === 'open') || all.find(n => n.state === 'open') || null;
  return { units, letterLessons, next };
}

/** S27 D: where a half-done lesson stands. `total` = the lesson's planned steps (content `steps`) plus
 *  the steps answered wrong at first try and queued again; step = answers so far + 1. An estimate:
 *  the lesson screen may still drop or add a step, so the numbers are shown as words, never as a bar. */
export function lessonSteps(resume, totalSteps) {
  if (!resume || !Array.isArray(resume.results) || !resume.results.length) return null;
  if (resume.total > 0) return { step: Math.min(resume.results.length + 1, resume.total), total: resume.total };   // S41 P4: saved with the run
  const base = Number(totalSteps);
  if (!Number.isFinite(base) || base <= 0) return null;
  const again = resume.results.filter(r => r && r.first && r.state === 'wrong' && !Array.isArray(r.wrong)).length;
  const total = base + again;
  const step = Math.min(resume.results.length + 1, total);
  return { step, total };
}

// ---- drawing ----------------------------------------------------------------------------------

const STATE_WORD = { done: 'Done', open: 'Open', locked: 'Locked' };

// S27 D: a locked node is a focusable button; a tap or Enter shows why, in place, and says it.
function lockedNode(attrs, kids, n) {
  const b = h('button', { ...attrs, type: 'button', 'aria-disabled': 'true', 'aria-expanded': 'false' }, ...kids);
  b.addEventListener('click', () => showReason(b, n.reason));
  return b;
}

let live = null;
function announce(text) {
  if (!live || !live.isConnected) return;
  live.textContent = '';
  setTimeout(() => { if (live) live.textContent = text; }, 30);
}

function showReason(node, reason) {
  if (!reason) return;
  const st = node.querySelector('.node-state');
  if (st) { st.textContent = reason; st.classList.add('node-reason'); }
  node.setAttribute('aria-expanded', 'true');
  node.dataset.reason = 'shown';
  announce(reason);
}

// S31 #4 (WCAG 2.5.3 label in name): the name starts with the words shown on the node, in their order (bubble,
// title, state), so a voice-control user can say what they see; a done node adds what it does.
function nodeName(bubble, title, stateText, done) {
  const state = stateText.replace(' · ', ', ').replace(/^Step /, 'step ').replace(/^(Open|Locked)$/, w => w.toLowerCase());
  const name = `${bubble ? `${bubble}: ` : ''}${title}, ${state}`;
  return done ? `${name}. Done: go through this lesson again` : name;
}

// design 2 #2: a straight path; the Start bubble sits in the label column
function lessonNode(n, isNext, cont) {
  const done = n.state === 'done';
  const bubble = cont ? 'Continue' : 'Start';
  const stateText = cont ? `Step ${cont.step} of ${cont.total}`
    : done ? (n.best >= 1 ? 'Practise again · perfect' : 'Practise again') : STATE_WORD[n.state];
  const label = h('span', { class: 'node-label' },
    isNext || cont ? h('span', { class: 'node-bubble', 'aria-hidden': 'true', text: bubble }) : null, ' ',
    h('span', { class: 'node-title', text: n.title }), ' ',
    isNext && !cont ? null : h('span', { class: 'node-state', text: stateText }));
  const circle = h('span', { class: 'node-circle' }, icon(done ? 'tick' : n.state === 'open' ? 'play' : 'lock'));
  const aria = nodeName(isNext || cont ? bubble : '', n.title, stateText, done);
  const attrs = {
    class: 'path-node', 'data-id': n.id, 'data-kind': 'lesson', 'data-state': n.state,
    'data-perfect': done && n.best >= 1 ? 'true' : null,
    'data-continue': cont ? `${cont.step}/${cont.total}` : null,
    'aria-label': aria,
    title: done ? 'Go through this lesson again' : null,
  };
  const node = n.state === 'locked' ? lockedNode(attrs, [circle, label], n) : h('a', { ...attrs, href: n.href }, circle, label);
  const row = h('li', { class: 'path-row' }, node);
  if (isNext) row.classList.add('is-next');
  return row;
}

function sideNode(n, isNext, cont) {
  const name = lettersName(n.num);
  const square = h('span', { class: 'side-square', 'data-card': '' });
  if (n.glyph) square.append(teNode(n.glyph, { class: 'side-glyph' }));
  if (n.state !== 'open') square.append(h('span', { class: 'side-badge' }, icon(n.state === 'done' ? 'tick' : 'lock')));
  const stateText = cont ? `Step ${cont.step} of ${cont.total}` : n.state === 'done' ? 'Practise again' : STATE_WORD[n.state];
  const label = h('span', { class: 'node-label side-label' },
    isNext || cont ? h('span', { class: 'node-bubble', 'aria-hidden': 'true', text: cont ? 'Continue' : 'Start' }) : null, ' ',
    h('span', { class: 'node-title', text: name }), ' ',
    h('span', { class: 'node-state', text: stateText }));
  const attrs = {
    class: 'side-node', 'data-id': n.id, 'data-kind': 'letters', 'data-state': n.state,
    'data-continue': cont ? `${cont.step}/${cont.total}` : null,
    'aria-label': nodeName(isNext || cont ? (cont ? 'Continue' : 'Start') : '', name, stateText, n.state === 'done'),
  };
  const node = n.state === 'locked' ? lockedNode(attrs, [square, label], n) : h('a', { ...attrs, href: n.href }, square, label);
  const row = h('li', { class: 'path-row path-side' }, h('span', { class: 'side-link', 'aria-hidden': 'true' }), node);
  if (isNext) row.classList.add('is-next');
  return row;
}

/**
 * S46: the unit's kolam at the size of a header. The big one (ui/end-art.js) is drawn with crossing lines, which run
 * together this small: here one petal round a dot for each lesson, whole when it is finished, a thin line when not.
 */
const MARK_PETALS = 10;
function unitMark(done, total) {
  const n = Math.max(3, Math.min(MARK_PETALS, total)), full = done >= total;
  const lit = full ? n : Math.min(n - 1, Math.max(done ? 1 : 0, Math.floor(n * done / total)));
  const w = Math.min(6.4, 13 * Math.tan(Math.PI / n));   // half as wide as its place allows, so two never touch
  const node = (tag, attrs) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null) e.setAttribute(k, v);
    return e;
  };
  const s = node('svg', { viewBox: '0 0 44 44', width: 44, height: 44, class: 'unit-mark', 'aria-hidden': 'true', focusable: 'false', 'data-lit': lit, 'data-of': n });
  const f = x => Number(x.toFixed(2));
  const petal = `M22 ${22 - 6.5} C${f(22 - w * 0.5)} ${22 - 9} ${f(22 - w)} ${22 - 11.5} ${f(22 - w)} ${22 - 14.5} A${f(w)} ${f(Math.min(w, 5.5))} 0 0 1 ${f(22 + w)} ${22 - 14.5} C${f(22 + w)} ${22 - 11.5} ${f(22 + w * 0.5)} ${22 - 9} 22 ${22 - 6.5}Z`;
  for (let i = 0; i < n; i++) s.append(node('path', { d: petal, transform: `rotate(${f(i * 360 / n)} 22 22)`, 'data-lit': i < lit ? '' : null }));
  s.append(node('circle', { cx: 22, cy: 22, r: 3, 'data-lit': full ? '' : null }));
  return s;
}

function unitHeader(u) {
  const title = `Unit ${u.n ?? ''}`.trim();
  return h('div', { class: 'unit-card', 'data-unit': u.id, 'data-open': String(u.open) },
    // S38: the unit's own kolam, one loop per finished lesson; the line beside it says the same in words
    u.open && u.total ? h('span', { class: 'unit-art' }, unitMark(u.done, u.total)) : null,
    h('div', { class: 'unit-text' },
      h('h2', { class: 'unit-kicker', text: title }),
      h('p', { class: 'unit-title', text: u.title || '' }),
      h('p', { class: 'unit-progress' },
        u.open ? null : icon('lock', 'unit-lock'),
        h('span', { text: u.open ? `${u.done} of ${u.total} done` : `Locked · ${u.done} of ${u.total} done` }))),
    h('a', { class: 'btn btn-quiet unit-notes', href: '#/notes/' + encodeURIComponent(u.id) }, icon('book'), 'Unit notes'));
}

const nextName = next => (next.kind === 'letters' ? lettersName(next.num) : next.title);

// ---- today's facts (S33 1-4) --------------------------------------------------------------------

// The half-done run (session store `resume`): a lesson at its step, or a review at its card.
function halfDone(resume, model, letters, units) {
  if (!resume || typeof resume.lessonId !== 'string' && !resume.kind) return null;
  if (resume.kind) {
    const total = Number(resume.total) || (Array.isArray(resume.ids) ? resume.ids.length : 0);   // S41 P4: as its header counts
    const n = Array.isArray(resume.results) ? resume.results.length : 0;
    if (!n || !total || n >= total) return null;
    return { key: 'review', id: null, title: 'Your review', step: n + 1, total, href: '#/review' };
  }
  const id = resume.lessonId;
  const node = model.units.flatMap(u => u.nodes).concat(model.letterLessons).find(n => n.id === id);
  if (!node || node.state !== 'open') return null;
  const s = lessonSteps(resume, stepsOf(id, letters, units));
  return s && { key: node.kind, id, title: nextName(node), href: node.href, ...s };
}

/** S38: can this run really go on with this version of the app? The same question the lesson asks (loadResume:
 *  settings, step order) and Review asks (its cards are all still there); without it Home would promise
 *  "Step 9 of 24" and the lesson would start at 1. */
async function canGoOn(r, key, ids) {
  const s = store.get('settings') || {};
  const opts = { typing: s.typing, speak: s.speak };
  if (r.kind) return !!loadResume(r.lessonId, opts) && (r.ids || []).every(id => ids.has(id));
  if (key === 'lesson') opts.gen = (await import('../exgen.js')).LESSON_GEN;   // letter lessons have none
  return !!loadResume(r.lessonId, opts);
}

/** Days since the last writing: 0 = today, null = never. */
function wroteDays(today) {
  const items = (store.get('writing') || {}).items || {};
  const at = Object.values(items).map(r => r && r.last && r.last.at).filter(Boolean).map(x => localDate(new Date(x)));
  return at.length ? daysAway(at, today) : null;
}

/** Letters and words written today, right or not: the number only grows, so a row that is ticked off stays so. */
function writtenToday(today) {
  const items = (store.get('writing') || {}).items || {};
  return Object.values(items).filter(r => r && r.last && r.last.at && localDate(new Date(r.last.at)) === today).length;
}

/** The next gain and what it was counted from: the line stands for the day, until that changes. */
const gainOf = (key, text) => (text ? { key, text } : null);

/** S44 B4: "3 words more and you can write 10 from memory." */
function writeGain(can, of) {
  const next = Math.min(of, 5 * Math.floor(can / 5) + 5), more = next - can;
  return gainOf(`w${can}`, more > 0 ? `${more} ${more === 1 ? 'word' : 'words'} more and you can write ${next} from memory.` : null);
}

const letterLessonList = letters => {
  const l = letters && letters.lessons;
  return Array.isArray(l) ? l : Object.entries(l || {}).map(([id, v]) => ({ id, ...v }));
};
const lessonOf = (id, units) => units.flatMap(u => (u && u.lessons) || []).find(l => l.id === id) || null;
function stepsOf(id, letters, units) {
  const l = letterLessonList(letters).find(x => x.id === id) || lessonOf(id, units);
  return l && l.steps;
}

// S39: a finished conversation comes back after 3 days, then after longer and longer; a weak one always after 3
const TALK_GAPS = [3, 7, 14, 30];

/** The conversations Home may offer: a new one, the last one finished, the one it is time to do again (`worst`);
 *  `known` = the one that went well and was heard longest ago (S43 W3), `today` = those finished today, `since` = days since the last one (null = never). */
export function talkPicks(index, progress, today = localDate(new Date())) {
  const all = ((index && index.units) || []).flatMap(u => u.dialogues || []);
  const rec = d => ((progress && progress.talk) || {})[d.id];
  const row = d => d && { id: d.id, title: d.title, href: '#/talk/' + encodeURIComponent(d.id), best: (rec(d) || {}).best || 0, of: (rec(d) || {}).of || 0, times: Number((rec(d) || {}).done) || 0, isNew: !isDone(progress, d.id) };
  const done = all.filter(d => isDone(progress, d.id));
  const at = d => String(rec(d).at || '');
  const share = d => (rec(d).of ? rec(d).best / rec(d).of : 0);
  const away = d => { const t = Date.parse(at(d)); return Number.isFinite(t) ? daysAway([localDate(new Date(t))], today) : 99; };
  // how late it is, as a share of its own wait
  const late = d => away(d) / (share(d) < 0.8 ? TALK_GAPS[0] : TALK_GAPS[Math.min(TALK_GAPS.length, Number(rec(d).done) || 1) - 1]);
  return {
    fresh: row(all.find(d => lessonDone(progress, d.after) && !isDone(progress, d.id))) || null,
    last: row([...done].sort((a, b) => (at(a) < at(b) ? 1 : -1))[0]) || null,
    worst: row(done.filter(d => late(d) >= 1).sort((a, b) => late(b) - late(a) || share(a) - share(b))[0]) || null,
    known: row([...done].filter(d => away(d) > 0 && (!rec(d).of || share(d) >= WEAK_BELOW)).sort((a, b) => away(b) - away(a))[0]) || null,
    list: all.filter(d => isDone(progress, d.id) || lessonDone(progress, d.after)).map(row),   // S44 B1: to find the one the day's plan names
    today: done.filter(d => away(d) === 0).map(d => ({ title: d.title })),
    since: done.length ? Math.min(...done.map(away)) : null,
  };
}

const isoDay = iso => localDate(new Date(/T/.test(iso) ? iso : `${iso}T12:00`));   // the learner's own date of a finish
const lessonAny = (id, units, letters) => lessonOf(id, units) || letterLessonList(letters).find(l => l.id === id) || null;
// S46: "Greetings, once more"
const againFacts = (o, units, letters) => o && { ...o, steps: stepsOf(o.id, letters, units) };

async function todayPlan({ index, letters, units, model, run, st, ids }) {
  const settings = store.get('settings') || {};
  const progress = store.get('progress') || {};
  const s = store.get('streak') || {};
  const today = localDate(new Date());
  const words = model.units.flatMap(u => u.nodes).filter(n => n.kind === 'lesson');
  const order = [...words.map(n => ({ id: n.id, key: 'lesson', title: n.title, href: n.href })),
    ...model.letterLessons.map(n => ({ id: n.id, key: 'letters', title: lettersName(n.num), href: n.href }))];
  const nextWord = words.find(n => n.state === 'open') || null;
  const nextLetters = model.letterLessons.find(n => n.state === 'open') || null;
  const w = nextWord && lessonOf(nextWord.id, units);
  const review = (st && st.review) || {};
  const partial = units.some(u => !u) || !letters;   // a file did not load: what is counted is too low
  const before = (s.days || []).filter(d => d < today);
  const talk = talkPicks(index, progress, today);
  talk.turn = talkTurn({ since: talk.since, practised: before.length });
  const cards = store.get('cards') || {}, anyway = pick.anywayIds(cards, ids).length;
  // S44 B1: the day is decided once, at its first opening, and only ticked off until midnight
  const stored = store.get('day'), day = dayOf(stored, today);
  const items = units.flatMap(u => (u && u.items) || []);
  const canRead = settings.reads || partial ? 0 : ownWords(items, { cards, letters: progress.letters }).length;   // S44 B5
  const facts = {
    run, today, day, anyway,
    lessonWaits: !day && !!(stored && Array.isArray(stored.items) && stored.items.some(x => x && x.k === 'lesson')),
    again: againFacts(weakToday(progress, order, today, isoDay, id => lessonEarned(lessonAny(id, units, letters), { progress, cards })), units, letters),
    gain: nextWord || partial ? null : gainOf(`l${model.letterLessons.filter(n => n.state === 'done').length}`, nextGain(items, { cards, letters: progress.letters, lessons: letterLessonList(letters), done: progress.lessons, reads: settings.reads })),
    due: { total: review.due, words: review.words, letters: review.letters, now: pick.dueIds(cards, ids).length },
    piled: pick.pileDays(cards, ids, s.cards, new Date(), PILE),
    anyCards: !!review.any,
    lesson: nextWord && { title: nextWord.title, href: nextWord.href, steps: w && w.steps, can: w && w.can },
    letters: nextLetters && { title: lettersName(nextLetters.num), href: nextLetters.href,
      te: glyphsOf(nextLetters, letters) || null, steps: stepsOf(nextLetters.id, letters, units) },
    ...learnFacts(progress, order, today, isoDay, s.days || []),
    reviewed: (s.cards && s.cards[today]) || 0,
    reads: !!settings.reads,
    allDone: !nextWord,
    talk,
    away: daysAway(s.days, today),
    goal: streaks.goalToday(s, progress, settings.goal || 1, today),
    days: streaks.current(s, today),
    practised: streaks.practised(s, today),
    firstDayBack: daysAway(before, today) >= AWAY_DAYS,
    rest: streaks.restUsed(s, today),
    phrases: partial ? null : (st && st.phrases.learnt) || 0,
    partial,
  };
  const passed = writtenToday(today), toWrite = writeLeft(day, passed);   // S44 B2: the number the day's plan still asks
  facts.wrote = passed;
  // S44 B4: no letters are left either: the next round number of words written from memory
  if (facts.allDone && !partial && !facts.gain && (passed || wroteDays(today) !== null)) {
    const { loadPool, canWrite } = await import('../write/pool.js');
    facts.gain = await loadPool().then(P => writeGain(canWrite(P).filter(id => P.words.some(x => x.id === id)).length, P.words.length)).catch(() => null);
  }
  const decide = p => {
    if (partial || p.day === day || !p.day.items.length) return p;   // half of the course did not load: nothing is decided on that
    store.set('day', p.day);
    // drawn from what is stored, as every later look is; another open page may have decided first: its plan holds
    return plan({ ...facts, ...p.write, day: dayOf(store.get('day'), today) || p.day });
  };
  // S44 B5: offered after a letter lesson and when the day's plan is done, never with nothing to read
  const keep = p => { const q = decide(p); return { ...q, own: canRead > 1 && (q.extra || facts.doneToday.some(d => d.key === 'letters')) ? canRead : 0 }; };
  const p = plan(facts);
  // Writing: on its turn (S38) or when there is room for it. Its modules load only then (w4: a learner who has
  // met no letter never downloads them).
  const wrote = wroteDays(today);
  const turn = left => writeTurn({ wrote, left, practised: before.length });   // plan() weighs it against a conversation (S39)
  if (day ? !toWrite && !(p.extra && toWrite === null) : p.rows.length >= 3 && !turn(null)) return keep(p);
  const wr = await writingState();
  if (!writeReady(wr)) return keep(p);
  const most = toWrite || (wr.left === null ? wr.run : Math.min(wr.run, wr.left));
  // S43 W5: the run Writing would make, so both say the same minutes
  const { loadPool, pickRun, runCounts } = await import('../write/pool.js');
  // S44 B2: the number is counted from the very run the link opens
  const k = await loadPool().then(P => {
    let list = pickRun(P, most);
    for (let i = 0; i < 3 && list.length < most; i++) { const again = pickRun(P, list.length); if (again.length === list.length) break; list = again; }
    return runCounts(list);
  }).catch(() => null);
  if (!k || !k.n) return keep(p);
  const write = { run: k.n, words: k.words, letters: !k.words, passed, turn: turn(wr.left), late: wrote === 0 || wrote >= 3 };
  return keep({ ...plan({ ...facts, write }), write: { write } });
}

// ---- the Today card (S35 Home) ------------------------------------------------------------------

const ROW_ICON = { lesson: 'play', letters: 'letters', review: 'review', talk: 'talk', write: 'pen', game: 'shield' };

function rowText(r) {
  return h('span', { class: 'today-text' },
    h('span', { class: 'today-name', text: r.title }),
    r.note ? [' ', h('span', { class: 'today-note', text: r.note })] : null,
    r.te ? [' ', teNode(r.te, { class: 'today-te' })] : null);
}

function todayRow(r, isMain) {
  const attrs = { class: 'today-row', 'data-row': r.key, 'data-done': r.done ? '' : null, 'data-main': isMain ? '' : null };
  const mark = h('span', { class: 'today-icon' }, icon(r.done ? 'tick' : ROW_ICON[r.key]));
  if (r.done) return h('li', attrs, mark, h('span', { class: 'visually-hidden', text: 'Done: ' }), rowText(r));
  if (!isMain) return h('li', attrs, h('a', { class: 'today-link', href: r.href }, mark, rowText(r), icon('chev', 'home-chev')));
  return h('li', attrs, h('div', { class: 'today-main' }, mark, rowText(r)),
    h('a', { class: 'btn btn-main today-go', href: r.href, 'aria-label': `${r.go}: ${r.title}` }, r.go));
}

// S42 S6: what waits for review is said once: a review row with "15 now, 31 more after" needs no sentence above it
// and no "15 more" in the row under it
function saidOnce(p) {
  const at = p.rows.findIndex(r => !r.done && r.key === 'review' && /^\d+ now, \d+ more after$/.test(r.note || ''));
  if (at < 0) return p;
  return { ...p, lead: p.lead ? p.lead.replace(/^\d+ to review\.(?: Start with \d+\.)?\s*/, '') : p.lead,
    rows: p.rows.map((r, i) => (i > at && r.key === 'review' && /^\d+ more$/.test(r.note || '') ? { ...r, note: null } : r)) };
}

function todayCard(plan) {
  const p = saidOnce(plan), g = p.goal;
  const fill = h('span', { class: 'home-goal-fill' });
  fill.style.setProperty('--goal', String(Math.min(1, g.done / g.goal)));
  const progress = p.streak.text || 'Progress';
  return h('section', { class: 'today', 'aria-labelledby': 'today-h', 'data-today': '', 'data-comeback': p.comeback ? '' : null, 'data-all-done': p.allDone ? '' : null },
    h('div', { class: 'today-head' },
      h('h2', { class: 'today-title', id: 'today-h', text: p.title }), ' ',
      h('p', { class: 'today-mins', text: `about ${p.mins} min` })),
    p.lead ? h('p', { class: 'today-lead', text: p.lead }) : null,
    h('ol', { class: 'today-rows' }, ...p.rows.map((r, i) => todayRow(r, i === p.main))),
    p.own ? h('a', { class: 'today-own', href: '#/review?read=1' }, h('span', { class: 'today-icon' }, icon('book')), h('span', { class: 'today-own-name', text: `Read ${p.own} of your own words` }), icon('chev', 'home-chev')) : null,
    // the streak links to Progress; without a run it is just the word, so a missed day is never held up
    h('div', { class: 'home-strip' },
      h('a', { class: 'home-stats-link', href: '#/stats', 'aria-label': p.streak.text ? `${progress}. See your progress` : null },
        icon(p.streak.text ? 'flame' : 'stats', 'home-flame'), h('span', { class: 'home-streak-text', text: progress }), icon('chev', 'home-chev')),
      h('span', { class: 'home-goal', 'data-met': String(g.met), 'data-done': String(g.done), 'data-goal': String(g.goal) },
        g.met ? icon('tick', 'home-goal-tick') : null,
        h('span', { class: 'home-goal-text', text: g.text }),
        g.met ? null : h('span', { class: 'home-goal-bar', 'aria-hidden': 'true' }, fill)),
      g.more ? h('p', { class: 'home-goal-more', text: g.more }) : null,
      p.streak.rest ? h('p', { class: 'home-rest', text: '1 rest day used this week' }) : null));
}

// ---- "Say it tonight" (S46) ----------------------------------------------------------------------
// The phrase from the end of today's lesson comes back here: that day as it was, the two days after as a question.
// No count, no reward. Kept: the phrase, the day and the answer (progress.tonight).

function tonightNow(units, today) {
  const all = units.filter(Boolean), items = new Map(all.flatMap(u => (u.items || []).map(it => [it.id, it])));
  // the end screen shows it with its sound: one that has none, or is not sure, does not come back
  const fits = it => !!it && hasAudio(it) && it.confidence !== 'low';
  const lessons = all.flatMap(u => (u.lessons || []).map(l => ({ id: l.id, tonight: fits(items.get(l.tonight)) ? l.tonight : null })));
  const t = tonightOf(store.get('progress'), lessons, today, isoDay);
  return t && { ...t, it: items.get(t.id) };
}

/** Puts the card under Today. Folded to its one line when it would push the next lesson out of the first screen. */
function placeTonight(el, t, today) {
  const after = el.querySelector('.today');
  if (!t || !after) return;
  let state = t, fold = false, open = true;
  const card = h('section', { class: 'tonight', 'aria-labelledby': 'tonight-h', 'data-tonight': t.id });
  const answer = a => {
    const p = store.get('progress') || {};
    store.set('progress', { ...p, tonight: { id: t.id, day: today, a } });
    if (a === 'later') { state = { ...t, ask: false, later: true }; draw(); card.querySelector('#tonight-h').focus(); return; }
    if (a === 'yes') {
      const said = h('p', { class: 'tonight-said', tabindex: '-1', text: 'You said it.' });
      card.replaceWith(said); said.focus({ preventScroll: true });
      return;
    }
    card.remove();
    const title = el.querySelector('.screen-title');
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
  };
  const words = () => state.ask ? 'Did you say it?' : state.later ? 'Say this tonight' : t.weak ? 'Say this together with your partner tonight' : 'Say this to your partner tonight';
  function draw() {
    const cx = makeCtx({}), it = t.it;
    const head = h('h2', { class: 'tonight-h', id: 'tonight-h', tabindex: '-1' });
    if (fold) {
      const b = h('button', { type: 'button', class: 'tonight-fold', 'aria-expanded': String(open), 'aria-controls': 'tonight-body' }, h('span', { text: words() }), icon('down', 'tonight-chev'));
      b.addEventListener('click', () => { open = !open; b.setAttribute('aria-expanded', String(open)); body.hidden = !open; });
      head.append(b);
    } else head.textContent = words();
    const close = h('button', { type: 'button', class: 'tonight-close', 'aria-label': 'Close this phrase' }, icon('cross'));
    close.addEventListener('click', () => answer('closed'));
    const pick = (text, a) => { const b = h('button', { type: 'button', class: 'btn btn-secondary', text }); b.addEventListener('click', () => answer(a)); return b; };
    const body = h('div', { class: 'tonight-body', id: 'tonight-body' },
      h('div', { class: 'tonight-row' }, audioButtons(it, cx, { one: true, label: `Play ${it.en}` }),
        h('div', { class: 'tonight-words' }, teWords(it, cx, 'te-md'), h('p', { class: 'en', text: meaning(it) }))),
      state.ask ? h('div', { class: 'tonight-ask' }, pick('Yes', 'yes'), pick('Not yet', 'later')) : null);
    body.hidden = !open;
    card.replaceChildren(h('div', { class: 'tonight-head' }, head, close), body);
  }
  draw();
  const next = el.querySelector('.home-path .is-next') || el.querySelector('.home-path .path-row');
  const bar = document.getElementById('nav');
  const room = innerHeight - (bar && bar.getBoundingClientRect().top > innerHeight / 2 ? innerHeight - bar.getBoundingClientRect().top : 0);
  // the loading picture still stands above the screen here: its height does not count
  const load = el.parentElement && el.parentElement.querySelector(':scope > .state-loading');
  const above = load ? el.querySelector('.home-head').getBoundingClientRect().top - load.getBoundingClientRect().top : 0;
  const seen = () => !!next && next.getBoundingClientRect().bottom + scrollY - above <= room, before = seen();
  after.after(card);
  if (before && !seen()) { fold = true; open = false; draw(); }
}

function glyphsOf(ll, letters) {
  const byId = new Map(((letters && letters.letters) || []).map(l => [l.id, l]));
  return (ll.letters || []).map(id => byId.get(id)).filter(Boolean).map(shownLetter).filter(Boolean).join(' ');
}

// S27 B: letter lessons past the built units, so the letter course never hides behind the Letters screen.
function moreLetters(model, builtIds, letters) {
  const beyond = model.letterLessons.filter(x => !builtIds.has(x.unit) && x.state !== 'done').slice(0, 3);
  if (!beyond.length) return null;
  const items = beyond.map(x => {
    const g = glyphsOf(x, letters);
    const square = h('span', { class: 'side-square more-square', 'data-card': '' });
    if (x.glyph) square.append(teNode(x.glyph, { class: 'side-glyph' }));
    const text = h('span', { class: 'node-label more-label' },
      h('span', { class: 'node-title', text: lettersName(x.num) }),
      g ? teNode(g, { class: 'more-glyphs' }) : null,
      h('span', { class: 'node-state', text: x.state === 'open' ? 'Open' : x.reason }));
    const attrs = { class: 'more-node', 'data-more': x.id, 'data-state': x.state };
    const node = x.state === 'open'
      ? h('a', { ...attrs, href: x.href, 'aria-label': `${lettersName(x.num)}, open` }, square, text)
      : h('div', { ...attrs }, square, text);
    return h('li', { class: 'more-row' }, node);
  });
  return h('section', { class: 'path-more', 'aria-labelledby': 'path-more-h' },
    h('h2', { class: 'path-more-title', id: 'path-more-h', text: 'More letters' }),
    h('ol', { class: 'more-list' }, ...items));
}

// ---- the folded path (S35 Home) -----------------------------------------------------------------

/** Which path nodes stay in sight: the current one, the word lesson done before it in its unit (with any
 *  letters between them) and the next two. With no lesson left: the whole last unit. Everything else waits under "Show all lessons". */
export function pathWindow(model) {
  const flat = model.units.flatMap(u => u.nodes.map(n => ({ id: n.id, unit: u.id, kind: n.kind })));
  const last = model.units[model.units.length - 1];
  const at = model.next && model.next.kind === 'lesson' ? flat.findIndex(x => x.id === model.next.id) : -1;
  if (at < 0) return flat.filter(x => last && x.unit === last.id).map(x => x.id);
  let from = at;
  for (let i = at - 1; i >= 0 && flat[i].unit === flat[at].unit; i--) if (flat[i].kind === 'lesson') { from = i; break; }
  return flat.slice(from, at + 3).map(x => x.id);
}

let showAll = false;   // kept while the app is open, so coming back from a lesson keeps the list as it was

function foldPath(path, model) {
  const keep = new Set(pathWindow(model));
  const rows = [...path.querySelectorAll('.path-row')];
  const idOf = r => r.querySelector('[data-id]').dataset.id;
  const more = path.querySelector('.path-more');
  if (rows.every(r => keep.has(idOf(r))) && !more) { segments(path); return { open() {} }; }
  const btn = h('button', { type: 'button', class: 'btn btn-quiet path-all', 'aria-controls': 'home-path' });
  const apply = () => {
    for (const r of rows) r.hidden = !showAll && !keep.has(idOf(r));
    for (const u of path.querySelectorAll('.path-unit')) {
      const mine = [...u.querySelectorAll('.path-row')];
      u.hidden = mine.length > 0 && mine.every(r => r.hidden);
      const end = u.querySelector('.unit-end');
      if (end) end.hidden = !mine.length || mine[mine.length - 1].hidden;
    }
    if (more) more.hidden = !showAll;
    btn.textContent = showAll ? 'Show fewer lessons' : 'Show all lessons';
    btn.setAttribute('aria-expanded', String(showAll));
    segments(path);
  };
  btn.addEventListener('click', () => {
    // the current lesson stays where it is on the screen while rows appear above and below it
    const anchor = rows.find(r => !r.hidden && keep.has(idOf(r)));
    const top = anchor && anchor.getBoundingClientRect().top;
    const lastSeen = rows.filter(r => !r.hidden).pop();
    showAll = !showAll;
    apply();
    if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - top);
    if (!showAll) { btn.scrollIntoView({ block: 'nearest' }); return; }
    const next = rows.slice(rows.indexOf(lastSeen) + 1).find(r => !r.hidden) || (more && !more.hidden ? more : null);
    const to = next && next.querySelector('a, button');
    if (to) to.focus({ preventScroll: true });
  });
  apply();
  path.append(btn);
  return { open() { showAll = true; apply(); } };
}

// design 2 #2: which part of the line each shown row carries (first main node to last main node)
function segments(path) {
  for (const list of path.querySelectorAll('.path-list')) {
    const rows = [...list.children].filter(r => !r.hidden);
    const mains = rows.map((r, k) => (r.classList.contains('path-side') ? -1 : k)).filter(k => k >= 0);
    const first = mains[0], last = mains[mains.length - 1];
    rows.forEach((r, k) => {
      r.dataset.seg = first === undefined || first === last || k < first || k > last ? 'none'
        : k === first ? 'first' : k === last ? 'last' : 'mid';
    });
  }
}

// S27 D: a deep link to a locked lesson came back here: say why at that node.
function triedLocked() {
  let t = null;
  try {
    t = JSON.parse(sessionStorage.getItem('telugu.tried-lesson') || 'null');
    sessionStorage.removeItem('telugu.tried-lesson');
  } catch { t = null; }
  return t && typeof t.id === 'string' && Date.now() - (Number(t.at) || 0) < 15000 ? t.id : null;
}

export async function render(el) {
  const [index, letters] = await Promise.all([
    content.loadIndex(),
    content.loadLetters().catch(() => null), // no letters file: the path simply has no letter nodes
    homeStyles(),
    dataStyles(),
  ]);
  const settings = store.get('settings') || {};
  const model = pathModel(index, letters, store.get('progress'), settings);
  const tried = triedLocked();

  const header = h('header', { class: 'home-head' },
    h('h1', { class: 'screen-title', text: 'Learn' }));

  if (!model.units.length) {
    el.append(header, h('section', { class: 'state-empty' }, emptyKolam(),
      h('p', { text: 'No lessons are here yet.' }),
      h('a', { class: 'btn btn-secondary', href: '#/letters' }, 'Go to Letters')));
    return;
  }

  const units = await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)));
  let st = null;
  try { st = await practiceState({ index, letters, units, writing: false }); } catch { st = null; }
  // S37: up to 5 half-done runs are kept; Today offers the newest one that can be continued
  const ids = content.contentIds(units.filter(Boolean), letters);
  let run = null;
  for (const r of savedRuns()) {
    const half = halfDone(r, model, letters, units);
    if (half && await canGoOn(r, half.key, ids)) { run = half; break; }
  }
  const today = await todayPlan({ index, letters, units, model, run, st, ids });
  const now = localDate(new Date()), tonight = tonightNow(units, now);
  if (tonight) await ensureStyles();   // ex.css: the Play button and the Telugu line, before the card is measured

  const builtIds = new Set(model.units.map(u => u.id));
  const path = h('div', { class: 'home-path', id: 'home-path', 'data-reads': String(!!settings.reads) });
  for (const u of model.units) {
    const list = h('ol', { class: 'path-list', 'aria-label': `Unit ${u.n ?? ''} lessons`.replace('  ', ' ') });
    for (const n of u.nodes) {
      const isNext = model.next === n;
      const c = run && run.id === n.id ? run : null;   // S27 D: "Continue", step 6 of 14
      list.append(n.kind === 'lesson' ? lessonNode(n, isNext, c) : sideNode(n, isNext, c));
    }
    const section = h('section', { class: 'path-unit', 'data-unit': u.id }, unitHeader(u), list);
    // design 2 #16: a finished unit ends in a closing card
    if (u.total && u.done >= u.total) {
      const isLast = model.units.indexOf(u) === model.units.length - 1;
      section.append(h('div', { class: 'card unit-end', 'data-unit': u.id },
        h('h2', { class: 'unit-end-title', text: `Unit ${u.n ?? ''} complete`.replace('  ', ' ') }),
        isLast ? h('p', { class: 'unit-end-note', text: 'More units are being written.' }) : null));
    }
    path.append(section);
  }
  if (!settings.reads) { const more = moreLetters(model, builtIds, letters); if (more) path.append(more); }
  const fold = foldPath(path, model);

  const house = h('a', { class: 'home-house', href: '#/phrases?view=house' },
    icon('house'), h('span', { text: 'At their house' }), icon('chev', 'home-chev'));
  live = h('p', { class: 'visually-hidden home-live', role: 'status', 'aria-live': 'polite' });

  el.append(header, todayCard(today), house, path, live);
  const pm = partMissing(retryPart(
    () => Promise.all([...index.units.map(u => content.loadUnit(u.id)), content.loadLetters()]),
    async () => { el.replaceChildren(); await render(el); }));
  if (pm) el.querySelector('.today').after(pm);
  homeExtras(el, model.units); // F5/F7 (S12), S37: the update line under Today, the save reminder as its last row

  placeTonight(el, tonight, now);

  if (tried) {
    const node = el.querySelector(`[data-kind][data-id="${CSS.escape(tried)}"][data-state="locked"]`);
    if (node) {
      if (node.closest('[hidden]')) fold.open();
      const n = model.units.flatMap(u => u.nodes).find(x => x.id === tried);
      showReason(node, n && n.reason);
      try { node.focus({ preventScroll: true }); node.scrollIntoView({ block: 'center' }); } catch { /* ignore */ }
    }
  }
}
