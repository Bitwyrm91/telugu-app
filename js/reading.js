// reading.js: the taught words the learner can read by the letters met (S41 P3). Pure, no DOM; used by exgen.js
// (the "Read this word" steps) and ui/stats.js (the line on Progress).
//   readableWords(items, {cards, letters, met, reads}) -> {words: [item], of: n}
//     items    the course's items          cards   the learner's cards: a word is taught when it has one
//     letters  progress.letters ({id: {seen}})   met   more letter ids (this lesson's)
//     reads    "I can already read Telugu": every letter counts as met
//     words    the readable ones, never read yet first, then the longest ago; `of` = all taught single words
//   readAt(card)  when the word was last asked for reading (ms), 0 for never. srs.grade keeps it as `rd`

export const readAt = card => Date.parse(card && card.rd) || 0;

const alone = it => it && it.kind !== 'sentence' && String(it.te || '').trim() && !/\s/.test(String(it.te).trim());
const lettersOf = it => new Set((it.units || []).flatMap(u => u.needs || []));

export function readableWords(items, { cards = {}, letters = {}, met = [], reads = false } = {}) {
  const known = new Set([...Object.keys(cards || {}).filter(id => id.startsWith('L:')).map(id => id.slice(2)),
    ...Object.keys(letters || {}), ...met]);
  const taught = (items || []).filter(it => alone(it) && cards && cards[it.id]);
  const words = taught.filter(it => {
    const own = lettersOf(it);
    return own.size > 0 && (reads || [...own].every(l => known.has(l)));   // no letters named: nobody can say it is readable
  });
  const at = new Map(words.map((it, i) => [it, i]));
  words.sort((a, b) => readAt(cards[a.id]) - readAt(cards[b.id]) || at.get(a) - at.get(b));
  return { words, of: taught.length };
}
