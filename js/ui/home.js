// ui/home.js: the home path (task E8; SPECS S10 "Unlocking", S3 `progress`; DESIGN 7 "Path node").
//
//   render(el, route) -> nothing
//   pathModel(index, letters, progress, settings) -> {units, letterLessons, next}   (pure; tests use it)
//   lessonSteps(resume, totalSteps) -> {step, total} | null                       (pure; S27 D)
//   nextUpKind(facts) -> 'review' | 'talk' | 'write' | null                        (pure; S27 A)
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
// S27: top to bottom: header, strip (streak, XP, daily goal), notices (home-notices.js), ONE "next up"
// card (review due > a new conversation > writing) or the "Unit N complete" card, "All practice", path.
// Telugu (the side node glyph) goes in only through teNode.

import * as store from '../store.js';
import * as content from '../content.js';
import { teNode } from './te.js';
import { shownLetter } from '../aksharas.js';   // design 2 A1: a sign is shown on its carrier
import { h } from '../ex/common.js';
import { localDate } from '../session.js';
import { current as currentStreak, goalToday, xpTotal, dueText } from '../streak.js'; // S11 F3
import { homeExtras } from './home-notices.js'; // F5/F7: update line, save reminder, audio downloads
import { practiceState, writingState, writeReady, streakLine } from './practice.js'; // S27 A

// ---- styles ---------------------------------------------------------------------------------

// S30: resolves once home.css has loaded. render() waits for it, because nextLessonCard measures the path:
// measured unstyled (a slow first load, seen in WebKit) the first node sat ~1200 px down and a needless
// "Next up" card was added.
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
  again: `<path d="M5 12a7 7 0 1 0 2.1-5" ${S}/><path d="M6.5 3.5v4h4" ${S}/>`,
  talk: `<path d="M4 5h11v8H9l-3 3v-3H4z" ${S}/><path d="M17 9h3v8h-2v3l-3-3h-4v-2" ${S}/>`,
  letters: `<path d="M5 19l5-14 5 14M7 14h6" ${S}/><path d="M17 11v8" ${S}/>`,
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

function muggu(cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 120 120');
  s.setAttribute('class', `muggu ${cls}`);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  let dots = '';
  for (let y = 30; y <= 90; y += 30) for (let x = 30; x <= 90; x += 30) dots += `<circle cx="${x}" cy="${y}" r="2.5" class="muggu-dot"/>`;
  s.innerHTML = '<path class="muggu-line" d="M15 60 C15 25 35 15 60 15 C85 15 105 25 105 60 C105 95 85 105 60 105 C35 105 15 95 15 60 Z'
    + ' M45 45 C55 33 65 33 75 45 C87 55 87 65 75 75 C65 87 55 87 45 75 C33 65 33 55 45 45 Z"/>' + dots;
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
  const base = Number(totalSteps);
  if (!Number.isFinite(base) || base <= 0) return null;
  const again = resume.results.filter(r => r && r.first && r.state === 'wrong' && !Array.isArray(r.wrong)).length;
  const total = base + again;
  const step = Math.min(resume.results.length + 1, total);
  return { step, total };
}

/** S27 A: the one "next up" card, by the first rule that holds. */
export function nextUpKind({ reviewDue = 0, talkReady = 0, writeIsReady = false } = {}) {
  if (reviewDue > 0) return 'review';
  if (talkReady > 0) return 'talk';
  if (writeIsReady) return 'write';
  return null;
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
    h('span', { class: 'node-state', text: stateText }));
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

function unitHeader(u) {
  const title = `Unit ${u.n ?? ''}`.trim();
  return h('div', { class: 'unit-card', 'data-unit': u.id, 'data-open': String(u.open) },
    muggu('unit-muggu'),
    h('div', { class: 'unit-text' },
      h('h2', { class: 'unit-kicker', text: title }),
      h('p', { class: 'unit-title', text: u.title || '' }),
      h('p', { class: 'unit-progress' },
        u.open ? null : icon('lock', 'unit-lock'),
        h('span', { text: u.open ? `${u.done} of ${u.total} lessons done` : `Locked · ${u.done} of ${u.total} lessons done` }))),
    h('a', { class: 'btn btn-quiet unit-notes', href: '#/notes/' + encodeURIComponent(u.id) }, icon('book'), 'Notes'));
}

// S27 C: the streak in words. No day yet: an invitation; a run that ended yesterday: keep it today.
function streakFacts() {
  const st = store.get('streak') || {};
  const today = localDate(new Date());
  const run = currentStreak(st, today);
  const days = Array.isArray(st.days) ? st.days : [];
  const settings = store.get('settings') || {};
  return {
    run, today: days.includes(today), xp: xpTotal(st),
    goal: goalToday(st, store.get('progress'), settings.goal || 1, today),
  };
}
function streakWords(f) {
  if (f.run > 0 && !f.today) return `${streakLine(f.run)} · practise today to keep it`;
  return streakLine(f.run);
}
const nextName = next => (next.kind === 'letters' ? lettersName(next.num) : next.title);

// S27 C: the daily goal in sessions (settings.goal: "Sessions a day"), a bar, and praise when met.
function goalLine(f) {
  const { done, goal } = f.goal;
  const met = done >= goal;
  const text = met ? 'Daily goal met' : `${done} of ${goal} ${goal === 1 ? 'session' : 'sessions'} today`;
  const fill = h('span', { class: 'home-goal-fill' });
  fill.style.setProperty('--goal', String(Math.min(1, done / goal)));
  return h('div', { class: 'home-goal', 'data-met': met ? 'true' : 'false', 'data-done': String(done), 'data-goal': String(goal) },
    met ? icon('tick', 'home-goal-tick') : null,
    h('span', { class: 'home-goal-text', text }),
    h('span', { class: 'home-goal-bar', 'aria-hidden': 'true' }, fill));
}

function streakLink(cls, f) {
  const words = streakWords(f);
  return h('a', { class: `${cls} home-stats-link`, href: '#/stats', 'aria-label': `${words}${f.xp ? `, ${f.xp} XP` : ''}. See your progress` },
    icon('flame', 'home-flame'),
    h('span', { class: 'home-streak-text', text: words }),
    f.xp ? h('span', { class: 'home-xp', text: `${f.xp} XP` }) : null,
    icon('chev', 'home-chev'));   // S11 F3
}

// design 1 #9: the panel is always there from 1100 px, so the path column never moves.
function sidePanel(side, next, units, f, cont) {
  if (!side) return;
  const streak = streakLink('home-streak', f);
  side.append(next
    ? h('section', { class: 'home-next' },
      h('h2', { class: 'home-next-title', text: 'Next up' }),
      h('p', { class: 'home-next-name', text: nextName(next) }),
      h('a', { class: 'btn btn-main home-next-go', href: next.href }, cont ? 'Continue' : 'Start'), streak, goalLine(f))
    : h('section', { class: 'home-next home-done' },
      // the unit-complete card sits in the main column (S27 B); this panel only carries the day
      h('h2', { class: 'home-next-name', text: 'Today' }), streak, goalLine(f)));
  side.hidden = false;
}

// design 4 #3: under 1100 px (no side panel) the next lesson gets a compact "Next up" card above the
// practice card when its node on the path is not on the first screen (Unit 2 started on a phone put
// Start ~2100 px down). Units keep their order; the card only links to the node's own address.
function nextLessonCard(el, next, cont, before) {
  if (!next || next.state !== 'open' || innerWidth >= 1100) return;
  const node = el.querySelector(`.home-path [data-id="${CSS.escape(next.id)}"]`);
  if (!node) return;
  const nav = document.getElementById('nav');
  const navTop = nav && nav.offsetParent ? nav.getBoundingClientRect().top : innerHeight;
  const bottom = Math.min(innerHeight, navTop > 0 ? navTop : innerHeight);
  if (node.getBoundingClientRect().bottom <= bottom) return;
  const name = nextName(next);
  const go = cont ? 'Continue' : 'Start';
  const card = h('section', { class: 'home-lesson-next', 'aria-labelledby': 'home-lesson-next-h', 'data-next': next.id },
    h('div', { class: 'hln-text' },
      h('h2', { class: 'hln-kicker', id: 'home-lesson-next-h', text: 'Next up' }),
      h('p', { class: 'hln-name', text: name }),
      cont ? h('p', { class: 'hln-step', text: `Step ${cont.step} of ${cont.total}` }) : null),
    h('a', { class: 'btn btn-main hln-go', href: next.href, 'aria-label': `${go}: ${name}` }, go));
  before.before(card);
}

// design 1 #8: under 1100 px, the day strip under the title: streak and XP at left, today's goal at right.
function homeStrip(f) {
  return h('div', { class: 'home-strip' }, streakLink('home-strip-streak', f), goalLine(f));
}

// ---- the "next up" card (S27 A) and the unit-complete card (S27 B) ------------------------------

function reviewCardEl(due) {
  return h('a', { class: 'home-play home-review home-review-due home-up', href: '#/review', 'data-review-due': String(due) },
    h('span', { class: 'home-play-icon' }, icon('review')),
    h('span', { class: 'home-play-text' },
      h('span', { class: 'home-play-title', text: `Review: ${due} ${due === 1 ? 'card' : 'cards'} due` }),
      h('span', { class: 'home-play-note', text: 'A few minutes now keeps them in memory' })),
    h('span', { class: 'home-review-badge', 'aria-hidden': 'true', text: String(due) }));
}

function talkCardEl(d) {
  return h('a', { class: 'home-play home-talk home-up', href: '#/talk/' + encodeURIComponent(d.id), 'data-talk': d.id },
    h('span', { class: 'home-play-icon' }, icon('talk')),
    h('span', { class: 'home-play-text' },
      h('span', { class: 'home-play-title', text: `New conversation: ${d.title}` }),
      h('span', { class: 'home-play-note', text: 'Listen to a short exchange, then take a part' })));
}

function writeCardEl(n) {
  // due: review date passed; new: not yet written from memory (never shown as a backlog of "due" work)
  const ready = n.wordsReady ? ' · new words ready' : '';
  const title = n.due ? `Writing: ${n.due} due${n.fresh ? ` · ${n.fresh} new` : ''}${ready}`
    : n.fresh ? `Writing: ${n.fresh} new ${n.allLetters ? (n.fresh === 1 ? 'letter' : 'letters') : (n.fresh === 1 ? 'item' : 'items')}${ready}`
      : 'Writing: new words ready';
  const runLen = n.run;
  return h('a', { class: 'home-play home-write-due home-up', href: '#/write/practice', 'data-write-due': String(n.due), 'data-write-new': String(n.fresh), 'data-write-words': String(n.words) },
    h('span', { class: 'home-play-icon' }, icon('pen')),
    h('span', { class: 'home-play-text' },
      h('span', { class: 'home-play-title', text: title }),
      h('span', { class: 'home-play-note', text: `A short run of ${runLen} ${runLen === 1 ? 'item' : 'items'}, most needed first` })));
}

function glyphsOf(ll, letters) {
  const byId = new Map(((letters && letters.letters) || []).map(l => [l.id, l]));
  return (ll.letters || []).map(id => byId.get(id)).filter(Boolean).map(shownLetter).filter(Boolean).join(' ');
}

function completeCard(u, st, model, letters) {
  const rows = [];
  const row = (key, ic, text, href, te) => {
    // design 3 #9: the letters sit on their own line under the label (no lone separator dot when it wraps)
    const label = te ? h('span', { class: 'uc-text uc-stack' }, h('span', { text }), teNode(te, { class: 'uc-te' }))
      : h('span', { class: 'uc-text', text });
    const kids = [h('span', { class: 'uc-icon' }, icon(ic)), label];
    return h('li', { class: 'uc-row', 'data-row': key },
      href ? h('a', { class: 'uc-link', href }, ...kids, icon('chev', 'uc-chev')) : h('span', { class: 'uc-plain' }, ...kids));
  };
  const r = st.review;
  if (r.due) rows.push(row('review', 'review', `Review: ${r.due} ${r.due === 1 ? 'card' : 'cards'} due`, '#/review'));
  else if (r.any && r.next) rows.push(row('review', 'review', `Next review ${dueText(r.next)}`, null));
  const notDone = st.talk.open - Math.min(st.talk.open, st.talk.done);
  if (st.talk.ready > 0 || notDone > 0) {
    const n = Math.max(st.talk.ready, notDone);
    rows.push(row('talk', 'talk', `Conversations: ${n} not done yet`, '#/talk'));
  }
  const nextL = model.letterLessons.find(x => x.state !== 'done');
  if (nextL) {
    const g = glyphsOf(nextL, letters);
    rows.push(row('letters', 'letters', `Next: ${lettersName(nextL.num)}`, nextL.href, g || null));
  }
  return h('section', { class: 'card unit-end home-complete home-up', 'data-unit': u.id, 'aria-labelledby': 'home-complete-h' },
    h('h2', { class: 'unit-end-title', id: 'home-complete-h', text: `Unit ${u.n ?? ''} complete`.replace('  ', ' ') }),
    rows.length ? h('ul', { class: 'uc-rows' }, ...rows.slice(0, 3)) : null,
    h('p', { class: 'unit-end-note', text: 'More units are being written.' }));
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
  ]);
  const settings = store.get('settings') || {};
  const model = pathModel(index, letters, store.get('progress'), settings);
  const tried = triedLocked();

  const header = h('header', { class: 'home-head' },
    h('h1', { class: 'screen-title', text: 'Learn' }), muggu('home-muggu'));

  if (!model.units.length) {
    el.append(header, h('section', { class: 'state-empty' },
      h('p', { text: 'No lessons are here yet.' }),
      h('a', { class: 'btn btn-secondary', href: '#/letters' }, 'Go to Letters')));
    return;
  }

  const units = await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)));
  let st = null;
  try { st = await practiceState({ index, letters, units, writing: false }); } catch { st = null; }

  // S27 D: the half-done lesson (session store `resume`): "Continue · step 6 of 14"
  const resume = store.get('resume');
  let cont = null;
  if (resume && !resume.kind && typeof resume.lessonId === 'string') {
    const isLetters = /\.a\d+$/.test(resume.lessonId);
    let steps = null;
    if (isLetters) {
      const ls = (letters && (Array.isArray(letters.lessons) ? letters.lessons : Object.entries(letters.lessons || {}).map(([id, v]) => ({ id, ...v })))) || [];
      const l = ls.find(x => x.id === resume.lessonId);
      steps = l && l.steps;
    } else {
      for (const u of units) {
        const l = u && (u.lessons || []).find(x => x.id === resume.lessonId);
        if (l) { steps = l.steps; break; }
      }
    }
    const s = lessonSteps(resume, steps);
    if (s) cont = { id: resume.lessonId, ...s };
  }

  const builtIds = new Set(model.units.map(u => u.id));
  const path = h('div', { class: 'home-path', 'data-reads': String(!!settings.reads) });
  for (const u of model.units) {
    const list = h('ol', { class: 'path-list', 'aria-label': `Unit ${u.n ?? ''} lessons`.replace('  ', ' ') });
    // design 2 #2: which part of the line each row carries (first main node to last main node)
    const mains = u.nodes.map((n, k) => (n.kind === 'lesson' ? k : -1)).filter(k => k >= 0);
    const first = mains[0], last = mains[mains.length - 1];
    u.nodes.forEach((n, k) => {
      const isNext = model.next === n;
      const c = cont && cont.id === n.id && n.state === 'open' ? cont : null;
      const row = n.kind === 'lesson' ? lessonNode(n, isNext, c) : sideNode(n, isNext, c);
      row.dataset.seg = first === undefined || first === last || k < first || k > last ? 'none'
        : k === first ? 'first' : k === last ? 'last' : 'mid';
      list.append(row);
    });
    const section = h('section', { class: 'path-unit', 'data-unit': u.id }, unitHeader(u), list);
    // design 2 #16: a finished unit (not the last one built: that one gets the top card) ends in a closing card
    const isLast = model.units.indexOf(u) === model.units.length - 1;
    if (u.total && u.done >= u.total && !isLast) {
      section.append(h('div', { class: 'card unit-end', 'data-unit': u.id },
        h('h2', { class: 'unit-end-title', text: `Unit ${u.n ?? ''} complete`.replace('  ', ' ') })));
    }
    path.append(section);
  }
  if (!settings.reads) { const more = moreLetters(model, builtIds, letters); if (more) path.append(more); }

  const f = streakFacts();
  const nextCont = cont && model.next && model.next.id === cont.id ? cont : null;

  // one card at most: the unit-complete card, else the first "next up" rule that holds
  const slot = h('div', { class: 'home-review-slot home-up-slot' });
  const lastUnit = model.units[model.units.length - 1];
  const allDone = lastUnit && lastUnit.total && lastUnit.done >= lastUnit.total;
  if (allDone && st) {
    slot.append(completeCard(lastUnit, st, model, letters));
  } else if (st) {
    let kind = nextUpKind({ reviewDue: st.review.due, talkReady: st.talk.ready });
    let w = null;
    if (!kind) {
      const prog = store.get('progress') || {};
      const met = prog.letters && Object.keys(prog.letters).length;
      w = await writingState({ fetchWhenEmpty: !!met });
      if (writeReady(w)) kind = 'write';
    }
    if (kind === 'review') slot.append(reviewCardEl(st.review.due));
    else if (kind === 'talk') slot.append(talkCardEl(st.talk.fresh));
    else if (kind === 'write') slot.append(writeCardEl(w));
  }
  const all = h('a', { class: 'home-all-practice', href: '#/practice' }, h('span', { text: 'All practice' }), icon('chev', 'home-chev'));
  live = h('p', { class: 'visually-hidden home-live', role: 'status', 'aria-live': 'polite' });

  el.append(header, homeStrip(f), slot, all, path, live);
  homeExtras(el, index); // F5/F7 (S12): right under the strip, and on each unit header
  sidePanel(document.getElementById('side'), model.next, model.units, f, nextCont);
  nextLessonCard(el, model.next, nextCont, slot);

  if (tried) {
    const node = el.querySelector(`[data-kind][data-id="${CSS.escape(tried)}"][data-state="locked"]`);
    if (node) {
      const n = model.units.flatMap(u => u.nodes).find(x => x.id === tried);
      showReason(node, n && n.reason);
      try { node.focus({ preventScroll: true }); node.scrollIntoView({ block: 'center' }); } catch { /* ignore */ }
    }
  }
}
