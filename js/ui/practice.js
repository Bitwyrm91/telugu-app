// ui/practice.js: the Practice tab (S24 Part 2, S27 A). One row per practice mode, each a link with an
// icon, a title, one state line and a chevron; rows with something ready carry a "Ready" tag.
//
//   render(el, route)                -> the #/practice screen
//   practiceState(opts) -> Promise<{review, write, talk, phrases, play, stats, ready}>
//       the facts every row shows; Home's "next up" card and the nav dot use the same facts
//   readyCount() -> Promise<number>  rows with something ready (the nav dot: "Practice, <n> ready")
//   writingText(n), reviewText(r), talkText(t), phrasesText(p), statsText(s)   the state lines (pure)
//
// Test hooks: [data-practice], a.pr-row[data-row=review|write|talk|phrases|play|stats][data-ready],
// .pr-state (the state line), .pr-tag ("Ready").

import * as store from '../store.js';
import * as content from '../content.js';
import { h } from '../ex/common.js';
import { dueIds, nextDue, mistakeIds, anyCards } from '../reviewpick.js';
import { current as currentStreak, xpTotal, dueText, localDate } from '../streak.js';
import { isDone, lessonDone } from '../talk.js';
import { buildList } from '../phrases.js';

let styled = false;
function practiceStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/practice.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
export const PR_ICONS = {
  review: `<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1" ${S}/><path d="M17.8 3.5v3.6h-3.6M6.2 20.5v-3.6h3.6" ${S}/>`,
  write: `<path d="M15.5 4.5l4 4L9 19H5v-4z" ${S}/><path d="M13 7l4 4" ${S}/>`,
  talk: `<path d="M4 5h11v8H9l-3 3v-3H4z" ${S}/><path d="M17 9h3v8h-2v3l-3-3h-4v-2" ${S}/>`,
  phrases: `<path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5v13c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z" ${S}/><path d="M12 6v13" ${S}/>`,
  play: `<path d="M12 3.5l7 2.8v5.2c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6.3z" ${S}/><path d="M12 8.5v6M9 11.5h6" ${S}/>`,
  stats: `<path d="M5 20V12M10 20V6M15 20v-9M20 20V9" ${S}/>`,
  chev: `<path d="M9.5 6l6 6-6 6" ${S}/>`,
  practice: `<path d="M4 7h16M4 12h10M4 17h7" ${S}/><circle cx="18" cy="16" r="3" ${S}/>`,
};
export function prIcon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = PR_ICONS[name];
  return s;
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---- the facts ---------------------------------------------------------------------------------

/** Writing counts as the writing trainer sees them. `left` (items of today's run not passed yet,
 *  S27 writing builder) caps due + new when present, so the counts fall as the learner practises. */
export async function writingState({ fetchWhenEmpty = true } = {}) {
  const none = { due: 0, fresh: 0, words: 0, wordsReady: false, run: 0, left: null, taught: 0, allLetters: true, started: false };
  let w = null;
  try { w = store.get('writing'); } catch { w = null; }
  const started = !!(w && w.items && Object.keys(w.items).length);
  if (!started && !fetchWhenEmpty) return none;
  // S28: nothing written and no letter met (the taught set is progress.letters[*].seen, as makeCtx reads
  // it) means the pool is empty: every count is 0. Answer without loading the writing modules, so a
  // learner who only does word lessons never downloads the writing trainer (w4).
  if (!started) {
    let p = null;
    try { p = store.get('progress'); } catch { p = null; }
    const met = Object.values((p && p.letters) || {}).some(v => v && v.seen);
    if (!met) return none;
  }
  try {
    const { loadPool, writeCounts } = await import('../write/pool.js');
    const { getItem, allItems } = await import('../write/progress.js');
    const P = await loadPool();
    const n = writeCounts(P.ids);
    const items = allItems();
    const allLetters = P.ids.filter(id => getItem(id).stage < 4 && !(n.wordsReady && id.startsWith('W:') && !items[id]))
      .every(id => P.letters.includes(id));
    let due = n.due || 0, fresh = n.fresh || 0, wordsReady = !!n.wordsReady;
    const left = typeof n.left === 'number' && Number.isFinite(n.left) ? Math.max(0, n.left) : null;
    if (left !== null) {
      due = Math.min(due, left);
      fresh = Math.min(fresh, left - due);
      if (left === 0) wordsReady = false;
    }
    return { due, fresh, words: n.words || 0, wordsReady, run: n.run || 0, left, taught: (P.letters || []).length, allLetters, started };
  } catch {
    return none;
  }
}

export const writeReady = n => !!(n && (n.due + n.fresh > 0 || n.wordsReady));

/** The Writing row's line: the writing screen's own summary ("2 due · 18 new · new words ready"). */
export function writingText(n) {
  if (!n || !n.taught) return 'Meet a letter in a lesson first';
  const parts = [n.due ? `${n.due} due` : '', n.fresh ? `${n.fresh} new` : '', n.wordsReady ? 'new words ready' : ''].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  return n.left === 0 ? 'Today’s run done · practise any letter' : 'Nothing due · practise any letter';
}

export function reviewText(r) {
  let line;
  if (!r.any) line = 'Finish a lesson to start reviewing';
  else if (r.due) line = plural(r.due, 'card') + ' due';
  else line = r.next ? `Nothing due · next ${dueText(r.next)}` : 'Nothing due';
  if (r.mistakes) line += ` · ${plural(r.mistakes, 'mistake')} to practise`;
  return line;
}

export function talkText(t) {
  if (!t.total) return 'No conversations yet';
  if (!t.open) return `Finish “${t.firstAfterTitle || 'your first lesson'}” to open the first one`;
  const parts = [];
  if (t.ready) parts.push(`${t.ready} ready`);
  if (t.done) parts.push(`${t.done} done`);
  if (!t.ready) parts.push('practise any again');
  return parts.join(' · ');
}

export function phrasesText(p) {
  return p.learnt ? plural(p.learnt, 'phrase') + ' learnt' : 'Opens after your first lesson';
}

export function streakLine(run) {
  return run > 0 ? `${run} day streak` : 'Start your streak today';   // "2 day streak", like the lesson summary
}

export function statsText(s) {
  return s.xp ? `${streakLine(s.run)} · ${s.xp} XP` : streakLine(s.run);
}

export const PLAY_LINE = 'Sky Shield: shoot down falling letters and words';

function dialoguesOf(index) {
  return ((index && index.units) || []).flatMap(u => (Array.isArray(u.dialogues) ? u.dialogues : []));
}

function lessonTitle(index, id) {
  for (const u of (index && index.units) || []) {
    for (const l of u.lessons || []) if ((typeof l === 'string' ? l : l.id) === id) return typeof l === 'string' ? l : l.title;
  }
  return null;
}

/** Conversations: open = its lesson done; ready = open and never done. `fresh` = the first ready one. */
export function talkState(index, progress) {
  const rows = dialoguesOf(index);
  const open = rows.filter(d => lessonDone(progress, d.after));
  const readyRows = open.filter(d => !isDone(progress, d.id));
  return {
    total: rows.length, open: open.length, ready: readyRows.length,
    done: rows.filter(d => isDone(progress, d.id)).length,
    fresh: readyRows[0] || null,
    firstAfterTitle: rows.length ? lessonTitle(index, rows[0].after) : null,
  };
}

/** Everything the Practice rows show. Pass index / letters / units when the caller has them. */
export async function practiceState({ index = null, letters, units = null, writing = true } = {}) {
  if (!index) index = await content.loadIndex();
  if (letters === undefined) letters = await content.loadLetters().catch(() => null);
  if (!units) units = await Promise.all(((index && index.units) || []).map(u => content.loadUnit(u.id).catch(() => null)));
  const progress = store.get('progress') || {};
  const cards = store.get('cards') || {};
  const ids = content.contentIds(units.filter(Boolean), letters);
  const review = {
    any: anyCards(cards, ids),
    due: dueIds(cards, ids).length,
    next: nextDue(cards, ids),
    mistakes: mistakeIds(store.get('mistakes'), ids).length,
  };
  const talk = talkState(index, progress);
  let learnt = 0;
  try { learnt = buildList(index, units, progress.lessons || {}).entries.filter(e => e.learnt).length; } catch { learnt = 0; }
  const streak = store.get('streak');
  const stats = { run: currentStreak(streak, localDate(new Date())), xp: xpTotal(streak) };
  const write = writing ? await writingState() : null;
  const out = { review, write, talk, phrases: { learnt }, stats };
  out.ready = (review.due > 0 ? 1 : 0) + (writeReady(write) ? 1 : 0) + (talk.ready > 0 ? 1 : 0);
  return out;
}

export async function readyCount() {
  try { return (await practiceState()).ready; } catch { return 0; }
}

// ---- drawing -----------------------------------------------------------------------------------

function row(key, href, title, line, ready) {
  return h('a', { class: 'pr-row', href, 'data-row': key, 'data-ready': ready ? '' : null },
    h('span', { class: 'pr-icon' }, prIcon(key)),
    h('span', { class: 'pr-text' },
      h('span', { class: 'pr-title', text: title }),
      h('span', { class: 'pr-state', text: line })),
    ready ? h('span', { class: 'pr-tag', text: 'Ready' }) : null,
    prIcon('chev', 'pr-chev'));
}

export async function render(el) {
  practiceStyles();
  const head = h('h1', { class: 'screen-title', text: 'Practice' });
  const st = await practiceState();
  const list = h('div', { class: 'pr-list', 'data-practice': '' },
    row('review', '#/review', 'Review', reviewText(st.review), st.review.due > 0),
    row('write', '#/write', 'Writing', writingText(st.write), writeReady(st.write)),
    row('talk', '#/talk', 'Conversations', talkText(st.talk), st.talk.ready > 0),
    row('phrases', '#/phrases', 'Phrasebook', phrasesText(st.phrases), false),
    row('play', '#/game', 'Play', PLAY_LINE, false),
    row('stats', '#/stats', 'Your progress', statsText(st.stats), false));
  el.append(h('header', { class: 'pr-head' }, head), list);
}
