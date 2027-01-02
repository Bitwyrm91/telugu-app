// ui/stats.js: the Progress screen (SPECS S11 F3, S33.5, S35). Route: #/stats, reached from Home.
//
//   render(el, route) -> cleanup
// First what the learner can say now (the `can` line of every lesson that is earned, with its sound; S43 W2: the other
// finished ones are one quiet line under it), then the numbers. The numbers come from streak.stats() (pure, tested in tests/js/f3.streak.test.js); a number
// that is still nothing is left out.

import * as store from '../store.js';
import * as content from '../content.js';
import * as streak from '../streak.js';
import { goalText, goalMore } from '../today.js';
import { dueCount } from '../reviewpick.js';
import { readableWords } from '../reading.js';
import { lessonEarned } from '../earned.js';
import { backLink } from './back.js';
import { meaning } from './meaning.js';   // S44 D6: how a meaning looks in a list
import { emptyKolam } from './kolam.js';
import { dataStyles } from './data-views.js';   // S46: data.css has the sign of a rest day
import { partMissing, retryPart } from './load-failed.js';
import { h, ensureStyles, icon, makeCtx, teWords, audioButtons } from '../ex/common.js';

const SAY_FIRST = 3;   // how many "can say" lines show before "Show all"

let styled = false;
function statsStyles() {
  ensureStyles();
  dataStyles();
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/review.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

/** S46: the sign of a rest day: a crescent, filled, so it is neither the tick nor the empty ring */
function moon() {
  const s = icon('', 'st-moon');
  s.innerHTML = '<path d="M19.5 14.6A8.2 8.2 0 0 1 9.4 4.5a8.2 8.2 0 1 0 10.1 10.1z" fill="currentColor"/>';
  return s;
}

/** "0 min", "12 min", "1 h 5 min" */
export function fmtTime(secs) {
  const m = Math.floor((Number(secs) || 0) / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The content's ids for streak.stats(): lessons (word and letter), letters taught in lessons, card ids. */
export function contentStatsIds(units, letters) {
  const lessons = [], cards = [];
  for (const u of units) {
    for (const l of u.lessons || []) lessons.push(l.id);
    for (const it of u.items || []) cards.push(it.id);
  }
  const lettersIn = [];
  for (const ll of (letters && letters.lessons) || []) {
    lessons.push(ll.id);
    for (const id of ll.letters || []) if (!lettersIn.includes(id)) lettersIn.push(id);
  }
  for (const id of lettersIn) cards.push('L:' + id);
  return { lessons, letters: lettersIn, cards };
}

/** S41 P3: how many taught words are made only of letters the learner knows (S43 W2: not just met). Nothing before the first one. */
function canRead(units, progress) {
  const { words } = readableWords(units.flatMap(u => u.items || []), { cards: store.get('cards') || {},
    letters: (progress && progress.letters) || {}, reads: !!(store.get('settings') || {}).reads, known: true });
  return words.length ? h('p', { class: 'st-goal-more st-read', text: `You can read ${words.length} of your words` }) : null;
}

/** The phrase that shows a lesson's `can` line: its `show` phrase, else tonight's when it is more than one word, else a sentence. */
const example = (l, items) => {
  const own = items.get(l.tonight), many = (it) => it && /\s/.test(it.te.trim());
  return items.get(l.show) || (many(own) ? own : (l.practice || []).map((id) => items.get(id)).find(many) || own || items.get((l.items || [])[0]) || null);
};

/**
 * What the learner can say now, newest lesson first: [{id, can, item}]. A lesson without a `can` line gives
 * no row. item = the phrase that shows it (example()). `again` = the finished lessons that are not earned yet
 * (earned.js), in course order: [{id, title}].
 */
export function canSay(units, progress, cards) {
  const done = (progress && progress.lessons) || {};
  const out = [], again = [];
  for (const u of units) {
    const items = new Map([...(u.items || []), ...(u.sentences || [])].map(x => [x.id, x]));
    for (const l of u.lessons || []) {
      if (!l.can || !(done[l.id] && done[l.id].done)) continue;
      if (!lessonEarned(l, { progress, cards })) { again.push({ id: l.id, title: l.title }); continue; }
      const can = String(l.can).trim();
      out.push({ id: l.id, can: can[0].toUpperCase() + can.slice(1), item: example(l, items) });
    }
  }
  return { say: out.reverse(), again };
}

const DAY_FMT = { weekday: 'short', day: 'numeric', month: 'short' };
function dateOf(d) { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 12); }

function saySection(list, again) {
  const cx = makeCtx({});
  const row = (x, i) => h('li', { class: 'st-say-row', 'data-lesson': x.id, hidden: i >= SAY_FIRST ? '' : null },
    h('div', { class: 'st-say-text' },
      h('p', { class: 'st-say-can', text: x.can }),
      x.item ? teWords(x.item, cx, 'sm') : null,
      x.item ? h('p', { class: 'st-say-en', text: meaning(x.item, x.item.en.replace(/\s*\([^)]*\)\s*$/, '')) }) : null),
    x.item ? audioButtons(x.item, cx, { one: true, label: `Play ${x.item.en}` }) : null);
  const ul = list.length ? h('ul', { class: 'st-say-list' }, list.map(row)) : null;
  // the way back is the first of them: another good run, or its words right in a review, and it is on the list
  const round = again.length ? h('div', { class: 'st-goal-more st-again' },
    h('p', { text: `${again.length} ${again.length === 1 ? 'lesson' : 'lessons'} worth another round.` }),
    h('a', { class: 'btn btn-quiet', href: `#/lesson/${encodeURIComponent(again[0].id)}`, text: `Do “${again[0].title}” again` })) : null;
  const more = list.length > SAY_FIRST
    ? h('button', { type: 'button', class: 'btn btn-quiet st-say-more', text: `Show all ${list.length}` }) : null;
  if (more) more.addEventListener('click', () => {
    const hid = [...ul.querySelectorAll('[hidden]')];
    for (const li of hid) li.hidden = false;
    more.remove();
    const b = hid[0].querySelector('button');   // focus goes to the first new row, never to the page
    if (b) b.focus();
  });
  return h('section', { class: 'st-card st-say', 'aria-labelledby': 'st-s-h' },
    h('h2', { class: 'st-h2', id: 'st-s-h', text: 'What you can say now' }), ul, more, round);
}

export async function render(el) {
  statsStyles();
  const index = await content.loadIndex();   // S37/S38: a failed load is main.js's shared view with "Try again"
  const metas = index.units || [];
  const units = (await Promise.all(metas.map(u => content.loadUnit(u.id).catch(() => null)))).filter(Boolean);
  const letters = await content.loadLetters().catch(() => null);
  // S38: a file is missing: said at the top, and the numbers counted from it are left out, not shown too low
  const whole = units.length === metas.length && !!letters;
  const ids = contentStatsIds(units, letters);
  const today = streak.localDate(new Date());
  const progress = store.get('progress');
  const st = streak.stats({ streak: store.get('streak'), progress, cards: store.get('cards'),
    goal: (store.get('settings') || {}).goal, ids, today });

  const tile = (cls, num, label) => h('li', { class: `st-tile ${cls}` },
    h('span', { class: 'st-num', text: num }), h('span', { class: 'st-label', text: label }));
  const count = n => n.toLocaleString('en-GB');   // 12,350
  const days = n => `${count(n)} ${n === 1 ? 'day' : 'days'}`;
  const bar = (cls, label, a, b) => h('li', { class: `st-bar-row ${cls}` },
    h('div', { class: 'st-bar-head' }, h('span', { text: label }), h('span', { text: `${a} of ${b}` })),
    h('div', { class: 'st-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${b ? Math.round((a / b) * 100) : 0}%` })));
  const course = h('section', { class: 'st-card st-course', 'aria-labelledby': 'st-c-h' },
    h('h2', { class: 'st-h2', id: 'st-c-h', text: 'Course' }),
    h('ul', { class: 'st-bars' },
      bar('st-lessons', 'Lessons done', st.lessons.done, st.lessons.total),
      bar('st-letters', 'Letters seen', st.letters.seen, st.letters.total)),
    canRead(units, progress));

  const page = h('section', { class: 'stats', 'data-empty': String(st.empty) },
    backLink('#/', 'Learn'), h('h1', { class: 'screen-title', text: 'Progress' }));
  el.replaceChildren(page);
  const pm = whole ? null : partMissing(retryPart(
    () => Promise.all([...metas.map(u => content.loadUnit(u.id)), content.loadLetters()]), () => render(el)));
  if (pm) page.append(pm);

  if (st.empty) {
    const first = (index.units && index.units[0] && index.units[0].lessons && index.units[0].lessons[0]) || null;
    page.append(
      h('div', { class: 'state-empty' }, emptyKolam('steps'),
        h('p', { class: 'st-empty-line', text: 'What you can say will be listed here after your first lesson.' }),
        h('a', { href: first ? `#/lesson/${encodeURIComponent(first.id)}` : '#/', class: 'btn btn-main st-start', text: 'Start your first lesson' })),
      whole ? course : '');
    return;
  }

  const { say, again } = canSay(units, progress, store.get('cards') || {});
  if (say.length || again.length) page.append(saySection(say, again));

  // last 14 days: a mark per day (a tick when done, an empty ring when not, a moon on a rest day), date as text
  const rests = new Set(streak.restDays(store.get('streak'), today)), rested = d => !d.done && rests.has(d.date);
  const marks = st.days.map(d => {
    const dt = dateOf(d.date);
    const said = dt.toLocaleDateString('en-GB', DAY_FMT);
    return h('li', { class: 'st-day', 'data-date': d.date, 'data-done': String(d.done), 'data-rest': rested(d) ? '' : null, ...(d.date === today ? { 'data-today': '' } : {}) },
      h('span', { class: rested(d) ? 'st-mark st-rest-mark' : 'st-mark', 'aria-hidden': 'true' }, d.done ? icon('tick') : rested(d) ? moon() : null),
      h('span', { class: 'st-day-label', 'aria-hidden': 'true', text: String(dt.getDate()) }),
      h('span', { class: 'visually-hidden', text: `${said}${d.date === today ? ' (today)' : ''}: ${d.done ? 'done' : rested(d) ? 'rest day' : 'not done'}` }));
  });
  const goal = goalText(st.goal);
  // S38: the run may start again, the days practised never fall. S42 S5: each fact once: the same number of days is not
  // said twice, and "days" stands in one of the two only
  const twice = st.current === st.practised;
  const totals = [
    st.current ? tile('st-current', days(st.current), 'Streak') : null,
    st.practised && !twice ? tile('st-practised', count(st.practised), 'Days practised') : null,
    st.longest > st.current ? tile('st-longest', count(st.longest), 'Longest streak') : null,
    st.secs >= 60 ? tile('st-time', fmtTime(st.secs), 'Time spent') : null,
    st.xpTotal ? tile('st-xp-total', count(st.xpTotal), 'XP') : null].filter(Boolean);
  const more = goalMore(st.goal, ((store.get('streak') || {}).cards || {})[today],
    whole ? dueCount(store.get('cards'), content.contentIds(units, letters), new Date()).total : Infinity);
  page.append(h('section', { class: 'st-card st-last14', 'aria-labelledby': 'st-14-h' },
    h('div', { class: 'st-head' }, h('h2', { class: 'st-h2', id: 'st-14-h', text: 'Last 14 days' }),
      h('p', { class: 'st-goal', 'data-met': st.goal.done >= st.goal.goal ? '' : null, text: goal })),
    more ? h('p', { class: 'st-goal-more', text: more }) : null,
    h('ol', { class: 'st-days' }, marks),
    st.days.some(rested) ? h('p', { class: 'st-rest' }, moon(), h('span', { text: 'One rest day in any 7 days does not break the streak.' })) : null,
    h('ul', { class: 'st-grid', 'aria-label': 'Totals', 'data-n': String(totals.length) }, totals)));

  if (!whole) return;
  page.append(course);

  const known = [['st-known', st.cards.known, 'Known'], ['st-learning', st.cards.learning, 'Learning'], ['st-new', st.cards.new, 'New']];
  page.append(h('section', { class: 'st-card st-cards', 'aria-labelledby': 'st-k-h' },
    h('h2', { class: 'st-h2', id: 'st-k-h', text: 'Words and letters' }),
    h('ul', { class: 'st-grid st-grid-cards' }, known.map(([cls, n, label]) => (n ? tile(cls, String(n), label) : null))),
    st.cards.known ? h('p', { class: 'st-legend', text: 'Known: you remember it for three weeks or more.' }) : null));
}
