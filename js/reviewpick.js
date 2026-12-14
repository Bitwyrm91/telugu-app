// reviewpick.js: which cards a review takes (SPECS S11 F2). Pure, no DOM; used by ui/review.js and
// the Home "Review" card. `ids` = content.contentIds(...) (a Set); cards outside it are left alone.
//   dueIds(cards, ids, now)     due now, earliest first, at most 15
//   anywayIds(cards, ids)       "Practise anyway": the 10 with the lowest stability (ties by id)
//   mistakeIds(mistakes, ids)   the mistakes list, newest first (ties by id)
//   nextDue(cards, ids)         the earliest fsrs.due (ISO), or null

import * as srs from './srs.js';

export const SESSION_MAX = 15;
export const ANYWAY_MAX = 10;

const cardsIn = (cards, ids) => Object.fromEntries(Object.entries(cards || {})
  .filter(([id, c]) => ids.has(id) && c && c.fsrs));

export function dueIds(cards, ids, now = new Date()) {
  return srs.due(cardsIn(cards, ids), now).slice(0, SESSION_MAX);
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

export function anyCards(cards, ids) {
  return Object.keys(cardsIn(cards, ids)).length > 0;
}
