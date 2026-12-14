// ui/stats.js: the stats screen (SPECS S11 F3). Route: #/stats.
//
//   render(el, route) -> cleanup
// Every number comes from streak.stats() over the store and the compiled content (pure, tested in
// tests/js/f3.streak.test.js). Empty state: the same layout with zeros and one line to lesson 1.

import * as store from '../store.js';
import * as content from '../content.js';
import * as streak from '../streak.js';
import { h, ensureStyles, icon } from '../ex/common.js';

let styled = false;
function statsStyles() {
  ensureStyles();
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/review.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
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

const DAY_FMT = { weekday: 'short', day: 'numeric', month: 'short' };
function dateOf(d) { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 12); }

export async function render(el) {
  statsStyles();
  let index, units, letters;
  try {
    index = await content.loadIndex();
    units = (await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null)))).filter(Boolean);
    letters = await content.loadLetters().catch(() => null);
  } catch {
    el.replaceChildren(h('section', { class: 'state-error', role: 'alert' },
      h('h1', { class: 'screen-title', text: 'Your progress' }),
      h('p', { text: 'Your progress could not be loaded. Check your connection and try again.' }),
      h('a', { class: 'btn btn-quiet', href: '#/', text: 'Go to Learn' })));
    return;
  }
  const ids = contentStatsIds(units, letters);
  const today = streak.localDate(new Date());
  const st = streak.stats({ streak: store.get('streak'), progress: store.get('progress'), cards: store.get('cards'),
    goal: (store.get('settings') || {}).goal, ids, today });

  const tile = (cls, num, label) => h('li', { class: `st-tile ${cls}` },
    h('span', { class: 'st-num', text: num }), h('span', { class: 'st-label', text: label }));
  const days = n => `${n} ${n === 1 ? 'day' : 'days'}`;

  const page = h('section', { class: 'stats', 'data-empty': String(st.empty) },
    h('h1', { class: 'screen-title', text: 'Your progress' }));

  if (st.empty) {
    const first = (index.units && index.units[0] && index.units[0].lessons && index.units[0].lessons[0]) || null;
    page.append(h('p', { class: 'st-empty-line' }, 'Nothing done yet. ',
      first ? h('a', { href: `#/lesson/${encodeURIComponent(first.id)}`, class: 'st-start', text: 'Start with lesson 1' })
        : h('a', { href: '#/', class: 'st-start', text: 'Start with lesson 1' }), '.'));
  }

  page.append(h('ul', { class: 'st-grid', 'aria-label': 'Totals' },
    tile('st-current', days(st.current), 'Current streak'),
    tile('st-longest', days(st.longest), 'Longest streak'),
    tile('st-goal', `${st.goal.done} of ${st.goal.goal}`, st.goal.goal === 1 ? 'Session today' : 'Sessions today'),
    tile('st-xp-today', String(st.xpToday), 'XP today'),
    tile('st-xp-total', String(st.xpTotal), 'XP in total'),
    tile('st-time', fmtTime(st.secs), 'Time spent')));

  // last 14 days: a mark per day (a tick when done, an empty ring when not), date as text
  const marks = st.days.map(d => {
    const dt = dateOf(d.date);
    const said = dt.toLocaleDateString('en-GB', DAY_FMT);
    return h('li', { class: 'st-day', 'data-date': d.date, 'data-done': String(d.done), ...(d.date === today ? { 'data-today': '' } : {}) },
      h('span', { class: 'st-mark', 'aria-hidden': 'true' }, d.done ? icon('tick') : null),
      h('span', { class: 'st-day-label', 'aria-hidden': 'true', text: String(dt.getDate()) }),
      h('span', { class: 'visually-hidden', text: `${said}${d.date === today ? ' (today)' : ''}: ${d.done ? 'done' : 'not done'}` }));
  });
  page.append(h('section', { class: 'st-card st-last14', 'aria-labelledby': 'st-14-h' },
    h('h2', { class: 'st-h2', id: 'st-14-h', text: 'Last 14 days' }),
    h('ol', { class: 'st-days' }, marks),
    h('p', { class: 'st-legend', text: 'A tick marks a day with at least one finished lesson or review.' })));

  const bar = (cls, label, a, b) => h('li', { class: `st-bar-row ${cls}` },
    h('div', { class: 'st-bar-head' }, h('span', { text: label }), h('span', { text: `${a} of ${b}` })),
    h('div', { class: 'st-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${b ? Math.round((a / b) * 100) : 0}%` })));
  page.append(h('section', { class: 'st-card st-course', 'aria-labelledby': 'st-c-h' },
    h('h2', { class: 'st-h2', id: 'st-c-h', text: 'Course' }),
    h('ul', { class: 'st-bars' },
      bar('st-lessons', 'Lessons done', st.lessons.done, st.lessons.total),
      bar('st-letters', 'Letters seen', st.letters.seen, st.letters.total))));

  page.append(h('section', { class: 'st-card st-cards', 'aria-labelledby': 'st-k-h' },
    h('h2', { class: 'st-h2', id: 'st-k-h', text: 'Words and letters' }),
    h('ul', { class: 'st-grid st-grid-cards' },
      tile('st-new', String(st.cards.new), 'New'),
      tile('st-learning', String(st.cards.learning), 'Learning'),
      tile('st-known', String(st.cards.known), 'Known')),
    h('p', { class: 'st-legend', text: 'Known: remembered well enough to come back in three weeks or more.' })));

  el.replaceChildren(page);
}
