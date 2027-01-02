// streak.js: streak, daily goal, XP and the stats numbers (SPECS S11 F3). Pure: no DOM, no store.
// The only caller that writes is session.finish (through record()).
//
// streak = {days: ['YYYY-MM-DD'], xp: {date: n}, count?: {date: n}, secs?: {date: n}, cards?: {date: n}}
// Dates are local calendar dates ('YYYY-MM-DD'); they are stepped as calendar dates (UTC arithmetic
// on the date alone), never by adding 24 hours, so a 23- or 25-hour day changes nothing (S7).
//
//   localDate(d)                         the device's calendar date of a Date
//   addDays(date, n)                     'YYYY-MM-DD' n calendar days later (n may be negative)
//   current(streak, today)               days practised in the run that is still alive (today may be empty).
//                                        S32: one missed day in any 7 is a rest day; it is not counted and
//                                        does not end the run
//   longest(streak)                      the longest run, by the same rule
//   practised(streak, today)             every day ever practised, up to today: it never falls (S38)
//   restDays(streak, today)              the dates of all its rest days, also in earlier runs (S46)
//   restUsed(streak, today)              true when the live run used its rest day in the last 7 days
//   goalToday(streak, progress, goal, today) -> {done, goal}   done = streak.count[today]
//   record(streak, now, {xp, secs, count = 1, cards = 0, clear = false})   a new streak with one finished
//                                        session added. S39, the goal's one rule: a lesson counts 1, and so do
//                                        8 review `cards`, added up over the day. A review that leaves nothing
//                                        to review (`clear`) counts 1 from 5 cards on
//   merge(a, b)                          union of days; xp, count, secs and cards higher per date
//   xpToday / xpTotal / secsTotal / last14
//   cardStates(cards, cardIds)           {new, learning, known}   known = review state, stability >= 21, and
//                                        said or written from memory once (S32; not asked of letters)
//   stats({...})                         every number the stats screen shows
//   dueText(dueIso, now)                 "in 3 hours" / "tomorrow" / "Mon 21 Dec"

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KNOWN_DAYS = 21;
const REVIEW_STATE = 2; // ts-fsrs State.Review
const REST_WINDOW = 7;   // one rest day in any 7 days
export const CARDS_PER_GOAL = 8;   // S32 rule 9: reviewed cards that count as one session
export const CLEAR_CARDS = 5;      // S39: enough when nothing is left to review after it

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

/**
 * Walks the calendar from the first stored date to `end` (today, or the last stored date).
 * -> {run, best, rest}: the live run, the longest one, and the date of the live run's last rest day.
 * `open`: `end` itself may still be empty (the day is not over), which is not a missed day.
 */
function walk(list, end, open) {
  const set = new Set(list);
  let run = 0, best = 0, rest = null;
  for (let d = list[0]; d && d <= end; d = addDays(d, 1)) {
    if (set.has(d)) { run++; if (run > best) best = run; continue; }
    if (!run || (open && d === end)) continue;
    if (rest === null || addDays(rest, REST_WINDOW) <= d) rest = d;
    else { run = 0; rest = null; }
  }
  return { run, best, rest };
}

/**
 * The run that is still alive today. Dates after today (the clock was set back) are kept in the
 * store and ignored here.
 */
export function current(streak, today) {
  return walk(days(streak).filter(d => d <= today), today, true).run;
}

export function longest(streak) {
  const list = days(streak);
  return walk(list, list[list.length - 1], false).best;
}

export const practised = (streak, today) => days(streak).filter(d => d <= today).length;

/** True when the live run has a rest day among the 7 days ending today. */
export function restUsed(streak, today) {
  const w = walk(days(streak).filter(d => d <= today), today, true);
  return w.run > 0 && w.rest !== null && w.rest > addDays(today, -REST_WINDOW);
}

/**
 * S46: the dates of the rest days, for the row of days on Progress: a missed day that the run went over. The rule is
 * walk()'s own, one in any 7 days. A missed day with the run broken right after it was no rest day.
 */
export function restDays(streak, today) {
  const list = days(streak).filter(d => d <= today), set = new Set(list), out = [];
  let run = 0, rest = null, waits = null;
  for (let d = list[0]; d && d <= today; d = addDays(d, 1)) {
    if (set.has(d)) { run++; if (waits) out.push(waits); waits = null; continue; }
    if (!run || d === today) continue;
    if (rest === null || addDays(rest, REST_WINDOW) <= d) { rest = d; waits = d; }
    else { run = 0; rest = null; waits = null; }
  }
  return waits ? [...out, waits] : out;
}

/** {done, goal}: sessions finished today (lessons + letter lessons + reviews) against settings.goal. */
export function goalToday(streak, progress, goal, today) {
  const g = Math.max(1, Math.round(n0(Number(goal))) || 1);
  const done = isObj(streak && streak.count) ? n0(streak.count[today]) : 0;
  return { done, goal: g };
}

/** A copy of `streak` with one finished session on the local date of `now`. */
export function record(streak, now = new Date(), { xp = 0, secs = 0, count = 1, cards = 0, clear = false } = {}) {
  const out = isObj(streak) ? structuredClone(streak) : {};
  out.days = Array.isArray(out.days) ? out.days : [];
  out.xp = isObj(out.xp) ? out.xp : {};
  out.count = isObj(out.count) ? out.count : {};
  out.secs = isObj(out.secs) ? out.secs : {};
  const day = localDate(new Date(now));
  if (!out.days.includes(day)) { out.days.push(day); out.days.sort(); }
  out.xp[day] = n0(Number(out.xp[day])) + xp;
  let done = Math.max(0, Math.round(n0(Number(count))));
  const more = Math.max(0, Math.round(n0(Number(cards))));
  if (more) {   // small reviews add up over the day
    out.cards = isObj(out.cards) ? out.cards : {};
    const was = n0(Number(out.cards[day]));
    out.cards[day] = was + more;
    const full = Math.floor((was + more) / CARDS_PER_GOAL) - Math.floor(was / CARDS_PER_GOAL);
    done += full || (clear && more >= CLEAR_CARDS ? 1 : 0);
  }
  out.count[day] = n0(Number(out.count[day])) + done;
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

/** Two devices' streaks: days are a union; xp, count, secs and cards are the higher value per date. */
export function merge(a, b) {
  const out = { days: [...new Set([...days(a), ...days(b)])].sort(), xp: {} };
  for (const k of ['xp', 'count', 'secs', 'cards']) {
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

/** Cards by state over the card ids of the compiled content (items and 'L:' letters). S32: a word counts
 *  as known only once it was said or written from memory (`prod`); letters have no such step. */
export function cardStates(cards, cardIds) {
  const out = { new: 0, learning: 0, known: 0 };
  for (const id of cardIds || []) {
    const c = cards && cards[id];
    if (!c) { out.new++; continue; }
    const f = c.fsrs || {};
    if (Number(f.state) === REVIEW_STATE && Number(f.stability) >= KNOWN_DAYS
      && (c.prod || id.startsWith('L:'))) out.known++;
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
    practised: practised(streak, today),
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
