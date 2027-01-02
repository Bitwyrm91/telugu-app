// Spaced repetition (SPECS S10 "srs.js"): a thin wrapper over the vendored
// ts-fsrs 5.2.3 file (app/js/vendor/ts-fsrs.js, unchanged).
//
// Stored card (SPECS S3 `cards`): {fsrs: <ts-fsrs card>, lapses: n, last: <ISO time>, prod?, lt?, rd?, bt?, pw?}
// S32: `prod` = ISO time of the last success from memory, `lt` = type of the last graded step.
// S41: `rd` = ISO time the word was last asked for reading (optional; an older version drops it, nothing else changes).
// S43: `bt` = how often it was built right from Telugu tiles, 1 or 2 (2 is enough; optional like `rd`). From 2 on its
//      tiles come without the sound in Latin letters (ex/board.js).
// S46: `pw` = days of waiting that the last answer from memory earned, 0 after a miss (optional; a card without it gets by
//      with the days since `prod`).
// The ts-fsrs card is kept JSON-safe: its dates (`due`, `last_review`) are ISO strings.
import { fsrs, createEmptyCard, Rating, State } from './vendor/ts-fsrs.js';

// Library defaults: retention 0.9, learning steps 1m/10m, relearning 10m, no fuzz
// (so the same history always gives the same schedule).
const scheduler = fsrs();

const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good };

// S32 rule 2: a word never produced from memory comes back within this many days. Only the due date
// is cut: the stability stays, so one success from memory gives the full interval.
export const UNPRODUCED_MAX_DAYS = 10;
// S46: a word that was produced once may be picked right as often as you like: until it is produced again each wait
// is at most the one that answer earned, and all of them together twice that (always at least the days above). A date
// that stood already is never brought forward by a right answer.
const FROM_MEMORY = new Set(['typein', 'listen_type', 'bank_en_te', 'say_recall']);
const DAY = 864e5;

function toDate(now) {
  const d = now === undefined ? new Date() : new Date(now);
  if (Number.isNaN(d.getTime())) throw new Error('srs: bad time ' + String(now));
  return d;
}

function iso(v) {
  return v == null ? v : new Date(v).toISOString();
}

// ts-fsrs card -> JSON-safe plain object.
function plain(c) {
  return { ...c, due: iso(c.due), last_review: c.last_review == null ? undefined : iso(c.last_review) };
}

function clean(obj) {
  for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  return obj;
}

/** A new card, due at once. `id` is the card's key in the store (item id or 'L:'+letterId). */
export function newCard(id, now) {
  const t = toDate(now);
  return { fsrs: clean(plain(createEmptyCard(t))), lapses: 0, last: t.toISOString() };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isDate = (v) => (typeof v === 'string' || typeof v === 'number') && Number.isFinite(new Date(v).getTime());
const NUMBERS = ['stability', 'difficulty', 'elapsed_days', 'scheduled_days', 'reps', 'lapses', 'learning_steps'];

/** S37 ENG-03: can this stored card be graded? A field that is missing passes when ts-fsrs can do without it. */
export function validCard(card) {
  const f = isObj(card) ? card.fsrs : null;
  if (!isObj(f) || !isDate(f.due)) return false;
  if (NUMBERS.some((k) => f[k] !== undefined && !(typeof f[k] === 'number' && Number.isFinite(f[k]) && f[k] >= 0))) return false;
  if (f.last_review != null && !isDate(f.last_review)) return false;
  if (card.last != null && !isDate(card.last)) return false;
  if (card.prod != null && !isDate(card.prod)) return false;
  if (f.state === undefined || f.state === State.New) return true;
  return [State.Learning, State.Review, State.Relearning].includes(f.state) && f.stability > 0;
}

const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const when = (v) => (v != null && isDate(v) ? new Date(v).toISOString() : null);

/** Everything ts-fsrs needs to grade it. */
const complete = (card) => validCard(card) && card.fsrs.state !== undefined
  && (card.fsrs.state === State.New || amount(card.fsrs.difficulty) !== null);

/**
 * A damaged card with only what is missing or unreadable filled in: what the learner earned (stability, difficulty,
 * reps, lapses, state) is never thrown away. A new card, due now, only when nothing says how well it is known.
 */
export function repairCard(card, id, now) {
  const f = isObj(card) && isObj(card.fsrs) ? card.fsrs : null;
  if (!f) return newCard(id, now);
  const seen = when(f.last_review) || when(card.last), due = when(f.due), gap = amount(f.scheduled_days);
  const between = due && seen ? (new Date(due) - new Date(seen)) / DAY : 0;
  // an interval is about as long as the stability (the chance to remember is meant to be 90 % when it ends)
  const known = amount(f.stability) || gap || (between > 0 ? between : 0);
  if (!known) {
    const n = newCard(id, now);
    n.lapses = amount(card.lapses) ?? amount(f.lapses) ?? 0;
    return n;
  }
  const from = seen || toDate(now).toISOString();
  const fsrs = {
    ...f, stability: known,
    state: [State.Learning, State.Review, State.Relearning].includes(f.state) ? f.state : State.Review,
    due: due || (seen ? new Date(new Date(seen).getTime() + (gap ?? known) * DAY).toISOString() : from),
    difficulty: amount(f.difficulty) ?? 5,
    elapsed_days: amount(f.elapsed_days) ?? 0,
    scheduled_days: gap ?? Math.max(0, Math.round(between > 0 ? between : known)),
    reps: amount(f.reps) ?? 1,
    lapses: amount(f.lapses) ?? amount(card.lapses) ?? 0,
    learning_steps: amount(f.learning_steps) ?? 0,
    last_review: from,
  };
  const out = { ...card, fsrs, lapses: amount(card.lapses) ?? fsrs.lapses, last: when(card.last) || from };
  if ('prod' in out && !when(out.prod)) delete out.prod;
  return out;
}

/**
 * Grades a stored card; returns a new stored card (the argument is not changed).
 * `type` = the exercise type that gave the grade, `produced` = it was a success from memory.
 * Letter steps (`letter_*`) have no production step, so their cards are not capped. A call without a
 * type cannot tell a word from a letter and is not capped either.
 */
// S42 T6: a letter card picked right at least twice (it is out of the learning steps) is asked from memory next, unless
// that was its last step: so about every second time.
export const recallReady = card => !!(card && card.fsrs && card.fsrs.state === State.Review && card.lt !== 'letter_type');
const PICKED = new Set(['letter_sound', 'letter_name']);

// S43 X2
export const BUILT_ENOUGH = 2;
export const builtTimes = card => (card && Number.isInteger(card.bt) && card.bt > 0 ? Math.min(BUILT_ENOUGH, card.bt) : 0);

export function grade(card, rating, now, { type, produced = false, read = false, built = 0 } = {}) {
  const r = RATINGS[rating];
  if (r === undefined) throw new Error('srs: unknown grade ' + String(rating));
  const t = toDate(now);
  if (!complete(card)) card = repairCard(card, null, t);
  const graduated = card.fsrs.state === State.Review;
  let next = scheduler.next(card.fsrs, t, r).card;
  // S42 T6: a new letter picked right is not yet a letter remembered: its first interval is the shorter one
  if (r === Rating.Good && PICKED.has(type) && !card.prod && card.fsrs.state === State.New) {
    const { stability, difficulty } = scheduler.next(card.fsrs, t, Rating.Hard).card;
    next = { ...next, stability, difficulty };
  }
  const out = {
    fsrs: clean(plain(next)),
    lapses: (card.lapses || 0) + (r === Rating.Again && graduated ? 1 : 0),
    last: t.toISOString(),
  };
  const prod = produced ? t.toISOString() : card.prod;
  const lt = type || card.lt;
  if (prod) out.prod = prod;
  if (lt) out.lt = lt;
  const rd = read ? t.toISOString() : card.rd;
  if (rd) out.rd = rd;
  const bt = Math.min(BUILT_ENOUGH, builtTimes(card) + built);
  if (bt) out.bt = bt;
  const due = Date.parse(out.fsrs.due), soon = t.getTime() + UNPRODUCED_MAX_DAYS * DAY;
  if (r === Rating.Again) { if (card.prod) out.pw = 0; }
  else if (produced) out.pw = Math.round(Math.max(0, due - t.getTime()) / DAY * 100) / 100;
  else if (amount(card.pw) !== null) out.pw = card.pw;
  if (type && !String(type).startsWith('letter_') && !produced && r !== Rating.Again) {
    const at = Date.parse(prod), had = Date.parse(card.fsrs.due), earned = amount(card.pw) !== null ? card.pw * DAY : t.getTime() - at;
    const cap = !prod ? soon : Math.max(soon, Math.min(t.getTime(), at + earned) + earned,
      card.fsrs.state === State.Review ? had : 0);
    if (due > cap) out.fsrs.due = new Date(cap).toISOString();
  }
  return out;
}

/** S46: its wait was cut because it was only picked: it is asked from memory when it comes back. */
export function owed(card) {
  const f = card && card.fsrs;
  if (!f || f.state !== State.Review || !card.lt || FROM_MEMORY.has(card.lt) || String(card.lt).startsWith('letter_')) return false;
  const wait = amount(f.scheduled_days) || 0, full = Date.parse(f.last_review) + wait * DAY;
  return wait > UNPRODUCED_MAX_DAYS && full - Date.parse(f.due) > DAY / 2;
}

/** Days of stability; 0 for no card or one never graded. */
export function stabilityOf(card) {
  const s = Number(card && card.fsrs && card.fsrs.stability);
  return Number.isFinite(s) && s > 0 ? s : 0;
}

/** Chance (0 to 1) that the card is still remembered at `now`; null when it was never graded. */
export function retrievability(card, now) {
  if (!card || !card.fsrs || card.fsrs.state === State.New || !card.fsrs.last_review || !stabilityOf(card)) return null;
  const r = Number(scheduler.get_retrievability(card.fsrs, toDate(now), false));
  return Number.isFinite(r) ? r : null;
}

/** Ids of the cards due at `now`, earliest due first (ties by id). `cards` = {id: card}. */
export function due(cards, now) {
  const t = toDate(now).getTime();
  return Object.entries(cards || {}).filter(([, c]) => c && c.fsrs)
    .map(([id, c]) => [id, new Date(c.fsrs.due).getTime()])
    .filter(([, d]) => d <= t)
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([id]) => id);
}
