// streak.js: streak, daily goal, XP and the stats numbers (SPECS S11 F3). Pure: no DOM, no store.
// The only caller that writes is session.finish (through record()).
//
// streak = {days: ['YYYY-MM-DD'], xp: {date: n}, count?: {date: n}, secs?: {date: n}}
// Dates are local calendar dates ('YYYY-MM-DD'); they are stepped as calendar dates (UTC arithmetic
// on the date alone), never by adding 24 hours, so a 23- or 25-hour day changes nothing (S7).
//
//   localDate(d)                         the device's calendar date of a Date
//   addDays(date, n)                     'YYYY-MM-DD' n calendar days later (n may be negative)
//   current(streak, today)               run ending today, or yesterday when today has no entry yet
//   longest(streak)                      the longest run
//   goalToday(streak, progress, goal, today) -> {done, goal}   done = streak.count[today]
//   record(streak, now, {xp, secs})      a new streak with one finished session added
//   merge(a, b)                          union of days; xp, count and secs higher per date
//   xpToday / xpTotal / secsTotal / last14
//   cardStates(cards, cardIds)           {new, learning, known}   known = review state, stability >= 21
//   stats({...})                         every number the stats screen shows
//   dueText(dueIso, now)                 "in 3 hours" / "tomorrow" / "Mon 21 Dec"

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_DAYS = 21;
const REVIEW_STATE = 2; // ts-fsrs State.Review

export function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  const p = v => String(v).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const n0 = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function days(streak) {
  const list = streak && Array.isArray(streak.days) ? streak.days : [];
  return [...new Set(list.filter(d => typeof d === 'string' && DATE.test(d)))].sort();
}

/** Length of the run of consecutive dates ending at `end` (a date in `set`). */
function runEnding(set, end) {
  let n = 0;
  for (let d = end; set.has(d); d = addDays(d, -1)) n++;
  return n;
}

/**
 * The run ending today, or ending yesterday when today has no entry yet. Dates after today (the
 * clock was set back) are kept in the store and ignored here: the run ends at the latest stored
 * date <= today, and only counts while that date is today or yesterday.
 */
export function current(streak, today) {
  const list = days(streak).filter(d => d <= today);
  if (!list.length) return 0;
  const last = list[list.length - 1];
  if (last < addDays(today, -1)) return 0;
  return runEnding(new Set(list), last);
}

export function longest(streak) {
  const list = days(streak);
  let best = 0, run = 0, prev = null;
  for (const d of list) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

/** {done, goal}: sessions finished today (lessons + letter lessons + reviews) against settings.goal. */
export function goalToday(streak, progress, goal, today) {
  const g = Math.max(1, Math.round(n0(Number(goal))) || 1);
  const done = isObj(streak && streak.count) ? n0(streak.count[today]) : 0;
  return { done, goal: g };
}

/** A copy of `streak` with one finished session on the local date of `now`. */
export function record(streak, now = new Date(), { xp = 0, secs = 0 } = {}) {
  const out = isObj(streak) ? structuredClone(streak) : {};
  out.days = Array.isArray(out.days) ? out.days : [];
  out.xp = isObj(out.xp) ? out.xp : {};
  out.count = isObj(out.count) ? out.count : {};
  out.secs = isObj(out.secs) ? out.secs : {};
  const day = localDate(new Date(now));
  if (!out.days.includes(day)) { out.days.push(day); out.days.sort(); }
  out.xp[day] = n0(Number(out.xp[day])) + xp;
  out.count[day] = n0(Number(out.count[day])) + 1;
  out.secs[day] = n0(Number(out.secs[day])) + Math.max(0, Math.round(secs));
  return out;
}

function higher(a, b) {
  const na = typeof a === 'number' && Number.isFinite(a) ? a : null;
  const nb = typeof b === 'number' && Number.isFinite(b) ? b : null;
  if (nb === null) return a;
  if (na === null) return b;
  return nb > na ? b : a;
}

/** Two devices' streaks: days are a union; xp, count and secs are the higher value per date. */
export function merge(a, b) {
  const out = { days: [...new Set([...days(a), ...days(b)])].sort(), xp: {} };
  for (const k of ['xp', 'count', 'secs']) {
    const A = isObj(a && a[k]) ? a[k] : null, B = isObj(b && b[k]) ? b[k] : null;
    if (k !== 'xp' && !A && !B) continue;
    out[k] = { ...(A || {}) };
    for (const [d, v] of Object.entries(B || {})) out[k][d] = higher(out[k][d], v);
  }
  return out;
}

export const xpToday = (streak, today) => n0(isObj(streak && streak.xp) ? streak.xp[today] : 0);
export const xpTotal = streak => Object.values(isObj(streak && streak.xp) ? streak.xp : {}).reduce((s, v) => s + n0(v), 0);
export const secsTotal = streak => Object.values(isObj(streak && streak.secs) ? streak.secs : {}).reduce((s, v) => s + n0(v), 0);

/** The 14 dates ending today, oldest first: [{date, done}]. */
export function last14(streak, today) {
  const set = new Set(days(streak));
  const out = [];
  for (let i = 13; i >= 0; i--) { const date = addDays(today, -i); out.push({ date, done: set.has(date) }); }
  return out;
}

/** Cards by state over the card ids of the compiled content (items and 'L:' letters). */
export function cardStates(cards, cardIds) {
  const out = { new: 0, learning: 0, known: 0 };
  for (const id of cardIds || []) {
    const c = cards && cards[id];
    if (!c) { out.new++; continue; }
    const f = c.fsrs || {};
    if (Number(f.state) === REVIEW_STATE && Number(f.stability) >= KNOWN_DAYS) out.known++;
    else out.learning++;
  }
  return out;
}

/**
 * Every number on the stats screen.
 * ids = {lessons: [lesson ids, word and letter], letters: [letter ids that have a card], cards: [card ids]}
 */
export function stats({ streak, progress, cards, goal, ids, today }) {
  const lessons = (progress && progress.lessons) || {};
  const seen = (progress && progress.letters) || {};
  const done = (ids.lessons || []).filter(id => lessons[id] && lessons[id].done).length;
  const lettersSeen = (ids.letters || []).filter(id => seen[id] && seen[id].seen).length;
  const total = xpTotal(streak);
  return {
    current: current(streak, today),
    longest: longest(streak),
    goal: goalToday(streak, progress, goal, today),
    xpToday: xpToday(streak, today),
    xpTotal: total,
    lessons: { done, total: (ids.lessons || []).length },
    letters: { seen: lettersSeen, total: (ids.letters || []).length },
    cards: cardStates(cards, ids.cards),
    days: last14(streak, today),
    secs: secsTotal(streak),
    empty: !days(streak).length && !done && !total,
  };
}

/** When the next card falls due, said simply: "in 5 minutes", "in 3 hours", "tomorrow", "Mon 21 Dec". */
export function dueText(dueIso, now = new Date()) {
  const due = new Date(dueIso), at = new Date(now);
  const ms = due - at;
  if (!Number.isFinite(ms)) return '';
  if (ms <= 60e3) return 'in a minute';
  const today = localDate(at), day = localDate(due);
  if (ms < 3600e3) { const m = Math.round(ms / 60e3); return `in ${m} minute${m === 1 ? '' : 's'}`; }
  if (day === today) { const hr = Math.round(ms / 3600e3); return `in ${hr} hour${hr === 1 ? '' : 's'}`; }
  if (day === addDays(today, 1)) return 'tomorrow';
  return due.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
