// reviewpick.js: which cards a review takes (SPECS S11 F2). Pure, no DOM; used by ui/review.js and
// the Home "Review" card. `ids` = content.contentIds(...) (a Set); cards outside it are left alone.
//   dueIds(cards, ids, now)     the next 15 at most. 15 or fewer due: earliest first. More (S32): words in
//                               the order they are best remembered (save what is still alive), then those
//                               never graded; letters get their share of the pile, 5 to 9 while words wait (S38).
//                               While more than 15 letters wait it takes 20: 5 letters on top (10 to 14)
//   dueCount(cards, ids, now)   the true numbers behind it: {total, words, letters}
//   trickyIds(cards, ids)       cards forgotten 4 times or more, most often first (ties by id)
//   anywayIds(cards, ids)       "Practise anyway": the 10 with the lowest stability (ties by id)
//   mistakeIds(mistakes, ids)   the mistakes list, newest first (ties by id)
//   nextDue(cards, ids)         the earliest fsrs.due (ISO), or null
//   learntOn(cards, list)       the one local day on which all of `list` were met, seen once since; else null

import * as srs from './srs.js';
import { localDate } from './streak.js';

export const SESSION_MAX = 15;
export const ANYWAY_MAX = 10;
export const LETTER_MIN = 5;      // letters in a full review while words wait (S38 F6)
export const LETTER_MAX = 9;
export const LETTER_EXTRA = 5;    // with more than LETTER_PILE letters due, a full review has 5 steps more
export const LETTER_PILE = 15;
export const TRICKY_LAPSES = 4;   // S32 rule 14; exgen.forReview uses the same number

const isLetter = id => id.startsWith('L:');

const cardsIn = (cards, ids) => Object.fromEntries(Object.entries(cards || {})
  .filter(([id, c]) => ids.has(id) && c && c.fsrs));

export function dueIds(cards, ids, now = new Date()) {
  const mine = cardsIn(cards, ids);
  const due = srs.due(mine, now);
  if (due.length <= SESSION_MAX) return due;
  const at = new Map(due.map((id, i) => [id, i]));   // the order by date
  const alive = new Map();
  for (const id of due) if (!isLetter(id)) alive.set(id, srs.retrievability(mine[id], now) ?? -1);
  const words = [...alive.keys()].sort((a, b) => alive.get(b) - alive.get(a) || at.get(a) - at.get(b));
  const letters = due.filter(isLetter);
  const more = letters.length > LETTER_PILE ? LETTER_EXTRA : 0, size = SESSION_MAX + more;
  const share = Math.min(LETTER_MAX + more, Math.max(LETTER_MIN + more, Math.ceil(size * letters.length / due.length)));
  const nLetters = Math.min(letters.length, Math.max(share, size - words.length));
  return [...words.slice(0, size - nLetters), ...letters.slice(0, nLetters)];
}

export function dueCount(cards, ids, now = new Date()) {
  const due = srs.due(cardsIn(cards, ids), now);
  const letters = due.filter(isLetter).length;
  return { total: due.length, words: due.length - letters, letters };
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
  for (const c of Object.values(cardsIn(cards, ids))) {
    const t = Date.parse(c.fsrs.due);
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
