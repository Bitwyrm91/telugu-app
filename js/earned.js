// earned.js: what the app may say the learner can do (S43 W1). Pure, no DOM, no store; nothing stored is changed.
//   lastRight(card)                                   was the card right at its last graded try? No card, or one
//                                                     never asked: false. A card of an older version that cannot
//                                                     say it: true (no claim is lost without a reason)
//   lessonEarned(lesson, {progress, cards})           finished, and its best run was not weak or every word (letter)
//                                                     it taught was right at its last try
//   knownLetters(ids, {cards, letters, reads}) -> ids the letters (no 'L:') of `ids` that are known, in that order;
//                                                     letters = progress.letters, reads = settings.reads

// session.js: a run under this share of right first tries is a weak one (a test keeps the two the same)
export const WEAK_BELOW = 0.7;

const MIN = 60000;
// ts-fsrs keeps no last answer, but the next date tells it: after a miss a card is back in 1 minute (new) or 10 minutes
// (it was known before), after any other answer in 6 minutes or more (new), 15 or more (known before)
const MISS_NEW = 3 * MIN, MISS_AGAIN = 12 * MIN;

export function lastRight(card) {
  const f = card && card.fsrs;
  if (!f || typeof f !== 'object') return false;
  if (f.state === 0) return false;   // met, never asked
  const gap = Date.parse(f.due) - Date.parse(f.last_review || card.last);
  if (f.state === 1) return !(gap < MISS_NEW);
  if (f.state === 3) return gap > MISS_AGAIN;
  return true;
}

export function lessonEarned(lesson, { progress, cards } = {}) {
  const rec = lesson && ((progress && progress.lessons) || {})[lesson.id];
  if (!rec || !rec.done) return false;
  if (typeof rec.best !== 'number' || !(rec.best < WEAK_BELOW)) return true;
  const own = lesson.items && lesson.items.length ? lesson.items : (lesson.letters || []).map(id => 'L:' + id);
  return own.length > 0 && own.every(id => lastRight((cards || {})[id]));
}

export function knownLetters(ids, { cards, letters, reads = false } = {}) {
  return (ids || []).filter(id => {
    if (reads) return true;
    const card = (cards || {})['L:' + id];
    return card ? lastRight(card) : !!(letters && letters[id]);   // met before letters had cards
  });
}
