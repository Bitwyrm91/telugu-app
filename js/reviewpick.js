// reviewpick.js: which cards a review takes (SPECS S11 F2). Pure, no DOM; used by ui/review.js and
// the Home "Review" card. `ids` = content.contentIds(...) (a Set); cards outside it are left alone.
// `ids.rare` (optional, a Set of card ids) = the letters few course words use: see rareLetters().
//   dueIds(cards, ids, now)     the next 15 at most. Fewer than 15 due today: all, earliest first. Else (S41 P2) words
//                               first: at least 8 of 15, topped up with words due within three days; letters get the
//                               rest, at least 5 while they wait. While more than 15 letters wait it takes 20.
//                               A 4th argument `most` makes the review smaller, by the same order (S44 B2: Home's number)
//   dueCount(cards, ids, now)   the true numbers behind it: {total, words, letters}. Everything that falls due today
//                               counts (S41 P5), so `total` minus one review is never less than what waits after it
//   dueAt(id, card, rare)       when a card is due (ms): its own date; the day after for one missed in a review; later for
//                               a rare letter known twice
//   rareLetters(units, letters) the ids ('L:x') of the letters that at most RARE_WORDS course words use
//   trickyIds(cards, ids)       cards forgotten 4 times or more, most often first (ties by id)
//   anywayIds(cards, ids)       "Practise anyway": the 10 with the lowest stability (ties by id)
//   mistakeIds(mistakes, ids)   the mistakes list, newest first (ties by id)
//   nextDue(cards, ids)         the earliest fsrs.due (ISO), or null
//   pileDays(cards, ids, counts, now, over)  S43 W3: days in a row, with today, that began with more than `over` cards
//                               waiting (0 to 3). counts = streak.cards. Past days are worked out, not kept
//   learntOn(cards, list)       the one local day on which all of `list` were met, seen once since; else null

import * as srs from './srs.js';
import { localDate } from './streak.js';

export const SESSION_MAX = 15;
export const ANYWAY_MAX = 10;
export const LETTER_MIN = 5;      // letters in a full review while words wait (S38 F6)
export const WORD_MIN = 8;        // words in a review of 15 when that many are due or nearly due (S41 P2)
export const LETTER_EXTRA = 5;    // with more than LETTER_PILE letters due, a full review has 5 steps more
export const LETTER_PILE = 15;
export const TRICKY_LAPSES = 4;   // S32 rule 14; exgen.forReview uses the same number

const isLetter = id => id.startsWith('L:');

const cardsIn = (cards, ids) => Object.fromEntries(Object.entries(cards || {})
  .filter(([id, c]) => ids.has(id) && c && c.fsrs));

const DAY = 864e5;
const nextDay = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };
const SOON = 3 * DAY;             // a word due within three days may come early
const WAITED = 7 * DAY, WAITED_SLOTS = 2;   // two places of a full review are for the words that wait longest
const RARE_WORDS = 2, RARE_KNOWN = 2, RARE_FACTOR = 2, RARE_MORE = 30 * DAY, RARE_BACK = 7 * DAY;

/** Worked out from the words themselves, so a letter stops being rare when later units use it. */
export function rareLetters(units, letters) {
  const used = new Map();
  const items = (units || []).flatMap(u => (u && u.items) || []);
  if (!items.length) return new Set();
  for (const it of items) for (const l of new Set((it.units || []).flatMap(u => u.needs || []))) used.set(l, (used.get(l) || 0) + 1);
  return new Set(((letters && letters.letters) || []).map(l => l.id).filter(id => (used.get(id) || 0) <= RARE_WORDS).map(id => 'L:' + id));
}

// Only worked out here: the card itself is not changed, so an older version of the app reads it as before.
// - A card missed in a review was asked again in that same review: it is back the next day, not minutes later, so the
//   number that waits does not grow again after a review (S41 P5). A word met today for the first time does come back.
// - A rare letter answered right twice waits twice as long, at most 30 days more (S41 P2).
export function dueAt(id, card, rare = null) {
  const f = card.fsrs, at = Date.parse(f.due), last = Date.parse(card.last || f.last_review);
  if (last < at && (Number(f.reps) || 0) > 1 && at < nextDay(last)) return nextDay(last);
  if (!rare || !rare.has(id) || f.state !== 2 || (Number(f.reps) || 0) - (Number(f.lapses) || 0) < RARE_KNOWN) return at;
  const gap = at - Date.parse(f.last_review || card.last);
  return gap > 0 ? at + Math.min(gap * (RARE_FACTOR - 1), RARE_MORE) : at;
}

// What waits today, earliest first: due now, or due before the learner's day ends and not answered yet today.
// `later`: met today for the first time and due again within minutes; counted, but not taken before it is due.
function today(mine, ids, now) {
  const t = new Date(now), end = nextDay(+t), day = localDate(t);
  const at = new Map(), today = new Set(), later = [];
  for (const [id, c] of Object.entries(mine)) {
    const d = dueAt(id, c, ids.rare);
    at.set(id, d);
    if (Date.parse(c.last) <= +t && localDate(new Date(c.last)) === day) today.add(id);
    if (d > +t && d < end && today.has(id) && Number(c.fsrs.reps) === 1) later.push(id);
  }
  const list = [...at.keys()].filter(id => at.get(id) <= +t || (at.get(id) < end && !today.has(id)))
    .sort((a, b) => at.get(a) - at.get(b) || (a < b ? -1 : a > b ? 1 : 0));
  return { list, at, today, later, now: +t };
}

function take(mine, ids, now, most = Infinity) {
  const w = today(mine, ids, now), { list, at } = w;
  if (list.length < SESSION_MAX && list.length <= most) return { ...w, taken: list };
  const byDate = (a, b) => at.get(a) - at.get(b) || (a < b ? -1 : a > b ? 1 : 0);
  // rare letters give way to the others, but not for more than a week
  const turn = id => at.get(id) + (ids.rare && ids.rare.has(id) ? RARE_BACK : 0);
  const letters = list.filter(isLetter).sort((a, b) => turn(a) - turn(b) || byDate(a, b));
  const more = letters.length > LETTER_PILE ? LETTER_EXTRA : 0, size = Math.min(list.length < SESSION_MAX ? list.length : SESSION_MAX + more, most);
  const min = size !== SESSION_MAX ? Math.ceil(size * WORD_MIN / SESSION_MAX) : WORD_MIN;

  // words in the order they are best remembered (save what is still alive), after the ones that waited very long
  const alive = new Map(list.filter(id => !isLetter(id)).map(id => [id, srs.retrievability(mine[id], now) ?? -1]));
  const old = [...alive.keys()].filter(id => w.now - at.get(id) > WAITED).slice(0, WAITED_SLOTS);
  const words = [...old, ...[...alive.keys()].filter(id => !old.includes(id)).sort((a, b) => alive.get(b) - alive.get(a) || byDate(a, b))];
  // once a day: a second review finishes what is there, so what waits only gets less
  const had = [...w.today].filter(id => !isLetter(id) && Number(mine[id].fsrs.reps) > 1).length;
  if (words.length < min && had < min && list.length >= SESSION_MAX) {
    words.push(...[...at.keys()].filter(id => !isLetter(id) && !alive.has(id) && !w.today.has(id) && at.get(id) <= w.now + SOON)
      .sort(byDate).slice(0, min - words.length));
  }
  const share = Math.min(size - min, Math.max(LETTER_MIN, Math.ceil(size * letters.length / list.length)));
  const nLetters = Math.min(letters.length, Math.max(share, size - words.length));
  const said = words.slice(0, size - nLetters);
  return { ...w, taken: [...said.filter(id => !old.includes(id)), ...said.filter(id => old.includes(id)), ...letters.slice(0, nLetters)] };
}

export function dueIds(cards, ids, now = new Date(), most = Infinity) {
  return take(cardsIn(cards, ids), ids, now, most).taken;
}

export function dueCount(cards, ids, now = new Date()) {
  const { list, taken, later } = take(cardsIn(cards, ids), ids, now);
  const all = [...new Set([...list, ...taken, ...(taken.length ? later : [])])];
  const letters = all.filter(isLetter).length;
  return { total: all.length, words: all.length - letters, letters };
}

const DAYS_BACK = 2;
/** A past day began with the cards that wait since then, untouched, and the ones answered since. Of those answered on a
 *  later day only half count, the others fell due later; and a review also takes a few words that were not due yet. */
export function pileDays(cards, ids, counts, now = new Date(), over = 30) {
  const t = new Date(now), start = k => new Date(t.getFullYear(), t.getMonth(), t.getDate() - k).getTime();
  const done = k => Number((counts || {})[localDate(new Date(start(k)))]) || 0;
  if (dueCount(cards, ids, t).total + done(0) <= over) return 0;
  const mine = Object.entries(cardsIn(cards, ids));
  let later = done(0), n = 1;
  for (let k = 1; k <= DAYS_BACK; k++) {
    const wait = mine.filter(([id, c]) => !(Date.parse(c.last) >= start(k)) && dueAt(id, c, ids.rare) < start(k - 1)).length;
    if (wait + done(k) * 0.8 + later / 2 <= over) break;
    later += done(k);
    n++;
  }
  return n;
}

export function trickyIds(cards, ids) {
  return Object.entries(cardsIn(cards, ids)).filter(([, c]) => (Number(c.lapses) || 0) >= TRICKY_LAPSES)
    .sort(([a, ca], [b, cb]) => cb.lapses - ca.lapses || (a < b ? -1 : a > b ? 1 : 0))
    .map(([id]) => id);
}

export function anywayIds(cards, ids) {
  return Object.entries(cardsIn(cards, ids))
    .sort(([a, ca], [b, cb]) => (Number(ca.fsrs.stability) || 0) - (Number(cb.fsrs.stability) || 0)
      || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, ANYWAY_MAX).map(([id]) => id);
}

export function mistakeIds(mistakes, ids) {
  return Object.entries(mistakes || {}).filter(([id, m]) => ids.has(id) && m && typeof m === 'object')
    .sort(([a, ma], [b, mb]) => (Date.parse(mb.at) || 0) - (Date.parse(ma.at) || 0) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([id]) => id);
}

export function nextDue(cards, ids) {
  let best = null;
  for (const [id, c] of Object.entries(cardsIn(cards, ids))) {
    const t = dueAt(id, c, ids.rare);
    if (Number.isFinite(t) && (best === null || t < best)) best = t;
  }
  return best === null ? null : new Date(best).toISOString();
}

export function learntOn(cards, list) {
  const day = id => {
    const c = cards && cards[id];
    const at = c && c.fsrs && Number(c.fsrs.reps) === 1 ? Date.parse(c.last || c.fsrs.last_review) : NaN;
    return Number.isFinite(at) ? localDate(new Date(at)) : null;
  };
  const days = new Set(list.map(day));
  return days.size === 1 ? [...days][0] : null;
}

export function anyCards(cards, ids) {
  return Object.keys(cardsIn(cards, ids)).length > 0;
}
