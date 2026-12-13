// write/pool.js: what can be written now (SPECS S17 "Screens", S18 "Words", "Daily use").
//
//   writeItems(L, cx) -> {letters, syllables, clusters}   met letters in teaching order (no conjuncts);
//                                                    syllables of two Recall parts; clusters (S19): every
//                                                    conjunct {id, glyph, rom, ids, unlocked, need}
//   clusterUnlocked(ids) -> bool                     both member consonants at Copy (stage 3) or beyond
//   loadWords(L) -> Promise<[pool entry]>            S22: the course word pool (content/write-words.json, write/words.js
//                                                    fromDoc), every word with lesson, base letters, unlocked, reason;
//                                                    without the file: words of finished lessons (word.js wordList)
//   loadPool() -> Promise<{L, S, cx, letters, syllables, clusters, words, wordMap, ids, lessonTitle, unitTitle}>
//       ids: every writable id (letters, syllables, unlocked conjuncts, unlocked words); wordMap for ladder.describe
//   pickRun(P, n = SESSION, now) -> [id]             S22: pickSession with at most NEW_WORDS never-written words
//   groupStats(ids) -> {n, by: [new, watch, trace, fade, copy, recall, listen]}   S19 progress bar counts
//   weakest(ids, n = 3) -> [id]                      most fails per attempt (at least one fail)
//   writeCounts(ids, now) -> {due, fresh, words, wordsReady, run}   due: at Recall / Listen with the review date
//                                                    passed; fresh: not yet at Recall (new or still being learnt);
//                                                    S22: never-written open words count in fresh only while there
//                                                    are at most NEW_WORDS of them, else wordsReady ("new words ready")
//   SESSION                                          a practice run is at most this many items
// Reads content and the stores; writes nothing.

import * as store from '../store.js';
import * as content from '../content.js';
import { makeCtx } from '../ex/common.js';
import { wordList } from './word.js';
import { fromDoc, fromList, NEW_WORDS, wordCounts } from './words.js';
import * as prog from './progress.js';
import { clusterParts } from './targets.js';

export const clusterUnlocked = ids => ids.every(id => !id || prog.getItem(id).stage >= 3);

export function writeItems(L, cx) {
  const all = (L && L.letters) || [];
  const order = [];
  const seen = new Set();
  for (const ls of (Array.isArray(L.lessons) ? L.lessons : Object.values(L.lessons || {}))) {
    for (const id of ls.letters || []) if (!seen.has(id)) { seen.add(id); order.push(id); }
  }
  for (const l of all) if (!seen.has(l.id)) { seen.add(l.id); order.push(l.id); }
  const isCluster = id => all.some(l => l.id === id && l.type === 'cluster');
  const letters = order.filter(id => cx.taught.has(id) && all.some(l => l.id === id) && !isCluster(id));
  const clusters = order.filter(isCluster).map(id => {
    const l = all.find(x => x.id === id);
    const cp = clusterParts(l.glyph, all);
    const ids = cp ? cp.ids : [];
    return { id, glyph: l.glyph, rom: l.rom || id, ids, unlocked: !!cp && clusterUnlocked(ids),
      need: ids.filter(x => x && prog.getItem(x).stage < 3) };
  });
  const syll = [];
  const items = prog.allItems();
  const atRecall = id => items[id] && items[id].stage >= 4;
  // signs are written on the carrier (న), so carrier + sign is the sign item itself: not a second cell
  const carrierId = (all.find(l => l.glyph === L.carrier) || {}).id;
  for (const [c, signs] of Object.entries(L.built || {})) {
    if (!atRecall(c) || c === carrierId) continue;
    for (const s of Object.keys(signs || {})) if (atRecall(s)) syll.push(prog.syllableKey(c, s));
  }
  return { letters, syllables: syll, clusters };
}

// lesson and unit names for the Words section and the locked reasons
export function namesFrom(index, L) {
  const lessons = new Map(), units = new Map();
  for (const u of (index && index.units) || []) {
    units.set(u.id, u.title || null);
    for (const l of u.lessons || []) if (l && l.id) lessons.set(l.id, l.title || l.id);
  }
  const all = (L && L.letters) || [];
  const lls = L ? (Array.isArray(L.lessons) ? L.lessons : Object.entries(L.lessons || {}).map(([id, v]) => ({ id, ...v }))) : [];
  for (const ll of lls) {
    // the lesson's letters (signs and marks left out: alone they show on a dotted circle)
    const gs = (ll.letters || []).map(id => all.find(l => l.id === id)).filter(l => l && ['consonant', 'vowel', 'cluster'].includes(l.type)).map(l => l.glyph);
    lessons.set(ll.id, `Letters ${gs.join(' ')}`.trim());
  }
  return { lessonTitle: id => lessons.get(id) || null, unitTitle: id => units.get(id) || null };
}

function doneLessons() {
  const p = store.get('progress') || {};
  return new Set(Object.entries(p.lessons || {}).filter(([, v]) => v && v.done).map(([k]) => k));
}

export async function loadWords(L) {
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  const done = doneLessons();
  const names = namesFrom(index, L);
  const letters = (L && L.letters) || [];
  const ctx = { letters, done, stageOf: id => prog.getItem(id).stage, lessonTitle: names.lessonTitle };
  let doc = null;
  // the pool is fetched only when the index names it (no 404 for content built without it)
  if (index && index.write_words) { try { doc = await content.loadWriteWords(); } catch { doc = null; } }
  if (doc && Array.isArray(doc.words)) return fromDoc(doc, ctx);
  // no generated pool (S18 behaviour): the words of finished lessons, from the units
  if (!index || !done.size) return [];
  const units = [];
  for (const u of index.units || []) {
    if (!(u.lessons || []).some(l => done.has(l.id))) continue;
    try { units.push(await content.loadUnit(u.id)); } catch { /* a unit that does not load has no words */ }
  }
  const letterIds = new Set(letters.map(l => l.id));
  return fromList(wordList(units, letterIds, done, id => prog.getItem(id).stage), ctx);
}

export async function loadPool() {
  let L = null, S = null;
  try { L = await content.loadLetters(); } catch { L = null; }
  try { S = await content.loadStrokes(); } catch { S = null; }
  if (!L || !Array.isArray(L.letters)) return { L: null, S, cx: null, letters: [], syllables: [], clusters: [], words: [], wordMap: new Map(), ids: [], ...namesFrom(null, null) };
  const cx = makeCtx({ carrier: L.carrier });
  const { letters, syllables, clusters } = writeItems(L, cx);
  let words = [];
  try { words = await loadWords(L); } catch { words = []; }
  const wordMap = new Map(words.map(w => [w.id, w]));
  const ids = [...letters, ...syllables, ...clusters.filter(c => c.unlocked).map(c => c.id), ...words.filter(w => w.unlocked).map(w => w.id)];
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  return { L, S, cx, letters, syllables, clusters, words, wordMap, ids, ...namesFrom(index, L) };
}

export const SESSION = 8;

export function writeCounts(ids, now = Date.now()) {
  return wordCounts(ids, prog.allItems(), now, prog.isDue, SESSION);
}

/** S22: a practice run: due first, then learning, with at most NEW_WORDS never-written words (lesson order). */
export function pickRun(P, n = SESSION, now = Date.now()) {
  return prog.pickSession(P.ids, n, now, { isNew: id => String(id).startsWith('W:'), newMax: NEW_WORDS });
}

/** S19 progress bar: how many items sit at each stage (new = no record yet; recall = stage 4). */
export function groupStats(ids) {
  const items = prog.allItems();
  const by = [0, 0, 0, 0, 0, 0, 0];   // S22: the 7th is Listen (words with audio, after Recall)
  for (const id of ids) {
    const r = items[id];
    if (!r) by[0] += 1;
    else by[1 + Math.max(0, Math.min(5, r.stage | 0))] += 1;
  }
  return { n: ids.length, by };
}

/** S19: the n items with the most fails per attempt (passes + fails), at least one fail; ties: more fails. */
export function weakest(ids, n = 3) {
  const items = prog.allItems();
  return ids.map(id => ({ id, r: items[id] }))
    .filter(x => x.r && x.r.fails > 0)
    .map(x => ({ id: x.id, rate: x.r.fails / Math.max(1, x.r.fails + x.r.passes), fails: x.r.fails }))
    .sort((a, b) => b.rate - a.rate || b.fails - a.fails)
    .slice(0, n).map(x => x.id);
}
