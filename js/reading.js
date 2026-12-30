// reading.js: the taught words the learner can read by the letters met (S41 P3). Pure, no DOM; used by exgen.js
// (the "Read this word" steps) and ui/stats.js (the line on Progress).
//   readableWords(items, {cards, letters, met, reads, known}) -> {words: [item], of: n}
//     items    the course's items          cards   the learner's cards: a word is taught when it has one
//     letters  progress.letters ({id: {seen}})   met   more letter ids (this lesson's)
//     reads    "I can already read Telugu": every letter counts as met
//     known    true: only letters that were right at their last try count (S43 W2, earned.js), not every one met
//     only     just these letters count, whatever was met
//     words    the readable ones, never read yet first, then the longest ago; `of` = all taught single words
//   nextGain(items, {cards, letters, lessons, done, reads}) -> "4 letters more and you can read 6 of your words" (S44 B4),
//     counted over the letter lessons not done yet; null when no letters are left or none of them helps
//   ownWords(items, {cards, letters, reads, fresh, turn, max}) -> [item]   S44 B5: the words of a short "Read your own words"
//     run: said already and readable now. Those with a letter of `fresh` come first; `turn` (a day number) moves on
//     through the others, since nothing about the run is stored
//   readAt(card)  when the word was last asked for reading (ms), 0 for never. srs.grade keeps it as `rd`

import { knownLetters } from './earned.js';

export const readAt = card => Date.parse(card && card.rd) || 0;

const alone = it => it && it.kind !== 'sentence' && String(it.te || '').trim() && !/\s/.test(String(it.te).trim());
const lettersOf = it => new Set((it.units || []).flatMap(u => u.needs || []));

export function readableWords(items, { cards = {}, letters = {}, met = [], reads = false, known = false, only = null } = {}) {
  const seen = [...new Set([...Object.keys(cards || {}).filter(id => id.startsWith('L:')).map(id => id.slice(2)),
    ...Object.keys(letters || {}), ...met])];
  const have = new Set(only || (known ? knownLetters(seen, { cards, letters }) : seen));
  const taught = (items || []).filter(it => alone(it) && cards && cards[it.id]);
  const words = taught.filter(it => {
    const own = lettersOf(it);
    return own.size > 0 && (reads || [...own].every(l => have.has(l)));   // no letters named: nobody can say it is readable
  });
  const at = new Map(words.map((it, i) => [it, i]));
  words.sort((a, b) => readAt(cards[a.id]) - readAt(cards[b.id]) || at.get(a) - at.get(b));
  return { words, of: taught.length };
}

export const OWN_WORDS = 5;

export function ownWords(items, { cards = {}, letters = {}, reads = false, fresh = [], turn = 0, max = OWN_WORDS } = {}) {
  const { words } = readableWords(items, { cards, letters, reads, known: true });
  const now = new Set(fresh || []), isNew = it => [...lettersOf(it)].some(l => now.has(l));
  const rest = words.filter(it => !isNew(it)), at = rest.length > max ? (turn * max) % rest.length : 0;
  return [...words.filter(isNew), ...rest.slice(at), ...rest.slice(0, at)].slice(0, max);
}

export function nextGain(items, { cards = {}, letters = {}, lessons = [], done = {}, reads = false } = {}) {
  const now = readableWords(items, { cards, letters, reads, known: true });   // the count Progress says
  if (reads || !now.of) return null;
  const met = new Set([...Object.keys(letters || {}), ...Object.keys(cards || {}).filter(id => id.startsWith('L:')).map(id => id.slice(2))]);
  const have = knownLetters([...met], { cards, letters }), more = [];
  for (const l of lessons || []) {
    if (done && done[l.id] && done[l.id].done) continue;
    more.push(...(l.letters || []).filter(id => !met.has(id) && !more.includes(id)));
    const n = readableWords(items, { cards, only: [...have, ...more] }).words.length;
    if (n > now.words.length) return `${more.length} ${more.length === 1 ? 'letter' : 'letters'} more and you can read ${n} of your ${now.of} words.`;
  }
  return null;
}
