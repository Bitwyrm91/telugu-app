// write/pool.js: what can be written now (SPECS S17 "Screens", S18 "Words", "Daily use").
//
//   writeItems(L, cx) -> {letters, syllables, clusters}   met letters in teaching order (no conjuncts);
//                                                    syllables of two Recall parts; clusters (S19): every
//                                                    conjunct {id, glyph, rom, ids, unlocked, need}
//   clusterUnlocked(ids) -> bool                     both member consonants at Copy (stage 3) or beyond
//   loadWords(L) -> Promise<[pool entry]>            S22: the course word pool (content/write-words.json, write/words.js
//                                                    fromDoc), every word with lesson, base letters, unlocked, reason;
//                                                    without the file: words of finished lessons (word.js wordList)
//   loadPool() -> Promise<{L, S (null until strokes()), strokes(), cx, letters, syllables, clusters, words, wordMap, ids, lessonTitle, unitTitle}>
//       ids: every writable id (letters, syllables, unlocked conjuncts, unlocked words); wordMap for ladder.describe
//   pickRun(P, n = SESSION, now) -> [id]             S22: pickSession with at most NEW_WORDS never-written words
//   groupStats(ids) -> {n, by: [new, watch, trace, fade, copy, recall, listen]}   S19 progress bar counts
//   weakest(ids, n = 3) -> [id]                      most fails per attempt (S25 F5: at least 3 fails, rate >= 40 %)
//   writeCounts(ids, now) -> {due, fresh, words, wordsReady, run}   due: at Recall / Listen with the review date
//                                                    passed; fresh: not yet at Recall (new or still being learnt);
//                                                    S22: never-written open words count in fresh only while there
//                                                    are at most NEW_WORDS of them, else wordsReady ("new words ready")
//       S25 G7: + left = items of today's run not yet passed today (Home may show it)
//   letterLessons(L) -> [{id, num, letters, done, open}]   S25 G2: letters lessons in course order
//   clusters carry S25 G1 `taught` and `reason` ("Comes in Letters 6" / "Write మ at Copy first")
//   SESSION                                          a practice run is at most this many items
// Reads content and the stores; writes nothing.

import * as store from '../store.js';
import * as content from '../content.js';
import { makeCtx } from '../ex/common.js';
import { wordList } from './word.js';
import { fromDoc, fromList, NEW_WORDS, wordCounts, listJoin } from './words.js';
import * as prog from './progress.js';
import { myEntries } from './mywords.js';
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
  const lessonList = Array.isArray(L.lessons) ? L.lessons : Object.entries(L.lessons || {}).map(([id, v]) => ({ id, ...v }));
  const glyphOf = id => (all.find(x => x.id === id) || {}).glyph || id;
  const clusters = order.filter(isCluster).map(id => {
    const l = all.find(x => x.id === id);
    const cp = clusterParts(l.glyph, all);
    const ids = cp ? cp.ids : [];
    const need = [...new Set(ids.filter(x => x && prog.getItem(x).stage < 3))];   // మ్మ needs మ once
    // S25 G1: open when its letters lesson is finished (taught) and both members are at Copy or beyond
    const taught = cx.taught.has(id);
    const num = lessonList.findIndex(ls => (ls.letters || []).includes(id)) + 1;
    const reason = taught || !num
      ? (need.length ? `Write ${listJoin(need.map(glyphOf))} at Copy first` : (!cp ? 'Not ready yet' : null))
      : `Comes in Letters ${num}`;
    const unlocked = !!cp && (taught || !num) && !need.length;
    return { id, glyph: l.glyph, rom: l.rom || id, ids, unlocked, need, taught, reason: unlocked ? null : reason };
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

/** S25 G2: the letters lessons in course order with their number and whether they can be opened now. */
export function letterLessons(L) {
  const p = store.get('progress') || {};
  const reads = !!(store.get('settings') || {}).reads;
  const done = id => !!(p.lessons && p.lessons[id] && p.lessons[id].done);
  const lls = L ? (Array.isArray(L.lessons) ? L.lessons : Object.entries(L.lessons || {}).map(([id, v]) => ({ id, ...v }))) : [];
  let prevDone = true;
  return lls.map((ls, i) => {
    const x = { id: ls.id, num: i + 1, letters: (ls.letters || []).slice(), done: done(ls.id), open: done(ls.id) || reads || prevDone };
    prevDone = x.done;
    return x;
  });
}

export async function loadWords(L) {
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  const done = doneLessons();
  const names = namesFrom(index, L);
  const letters = (L && L.letters) || [];
  const ctx = { letters, done, stageOf: id => prog.getItem(id).stage, lessonTitle: names.lessonTitle,
    taught: makeCtx({}).taught, letterLessons: letterLessons(L) };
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
  let L = null;
  try { L = await content.loadLetters(); } catch { L = null; }
  if (!L || !Array.isArray(L.letters)) return { L: null, S: null, strokes: async () => null, cx: null, letters: [], syllables: [], clusters: [], words: [], my: [], wordMap: new Map(), ids: [], ...namesFrom(null, null) };
  const cx = makeCtx({ carrier: L.carrier });
  const { letters, syllables, clusters } = writeItems(L, cx);
  let words = [];
  try { words = await loadWords(L); } catch { words = []; }
  // S36 WRT-08: the learner's own words come before the course words; one with a letter not met yet is only
  // practised when the learner opens it
  let my = [];
  try { my = myEntries({ letters: L.letters, taught: cx.taught }); } catch { my = []; }
  const wordMap = new Map([...words, ...my].map(w => [w.id, w]));
  const ids = [...letters, ...syllables, ...clusters.filter(c => c.unlocked).map(c => c.id),
    ...my.filter(w => !w.unmet.length || store.get('writing')?.items?.[w.id]?.last).map(w => w.id), ...words.filter(w => w.unlocked).map(w => w.id)];
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  // S37: strokes.json (224 KB) is fetched when a drawing step opens, not with the hub: `await P.strokes()` fills P.S
  const P = { L, S: null, cx, letters, syllables, clusters, words, my, wordMap, ids, ...namesFrom(index, L) };
  P.strokes = async () => { if (!P.S) { try { P.S = await content.loadStrokes(); } catch { P.S = null; } } return P.S; };
  return P;
}

export const SESSION = 8;

const sameDay = (a, b) => { const x = new Date(a), y = new Date(b); return x.toDateString() === y.toDateString(); };
/** S25 G7: passed today = the last attempt was a pass, today (local day). */
export const passedToday = (r, now = Date.now()) => !!(r && r.last && r.last.ok && sameDay(r.last.at, now));

/** S36: words written from memory at least once ("I can write: N words"), the learner's own words included. */
export function canWrite(P) {
  const items = prog.allItems();
  return [...(P.my || []), ...P.words].filter(w => prog.fromMemory(items[w.id])).map(w => w.id);
}

/** S36: what a run holds, for the hub's one line: {letters, joined, words, n, minutes}. */
export function runCounts(ids) {
  const k = [0, 0, 0, 0];
  for (const id of ids) k[prog.kindOf(id)] += 1;
  // about 35 seconds a letter, 60 a word (the critic's timings with a finger)
  return { letters: k[0] + k[1], joined: k[2], words: k[3], n: ids.length, minutes: Math.max(1, Math.round((35 * (k[0] + k[1] + k[2]) + 60 * k[3]) / 60)) };
}

export function writeCounts(ids, now = Date.now()) {
  const items = prog.allItems();
  const c = wordCounts(ids, items, now, prog.isDue, SESSION);
  // S25 G7: left = items of today's run not yet passed today (falls as the learner practises; 0 when done)
  const passed = ids.filter(id => passedToday(items[id], now)).length;
  const rest = wordCounts(ids.filter(id => !passedToday(items[id], now)), items, now, prog.isDue, SESSION);
  c.left = Math.max(0, Math.min(SESSION - passed, rest.run));
  return c;
}

/** S36 WRT-01: a practice run with reserved places (progress.js pickReserved). */
export function pickRun(P, n = SESSION, now = Date.now()) {
  const items = prog.allItems();
  const seen = (store.get('progress') || {}).letters || {};
  const today = new Set(P.letters.filter(id => seen[id] && typeof seen[id].seen === 'string' && sameDay(seen[id].seen, now)));
  // syllables an open word not yet written from memory is made of
  const used = new Set([...P.words, ...(P.my || [])].filter(w => w.unlocked && !(items[w.id] && items[w.id].stage >= 5)).flatMap(w => w.units));
  const built = (P.L && P.L.built) || {};
  const syll = new Set(P.syllables.filter(id => {
    const [c, s] = id.slice(2).split('+');
    return used.has(((built[c] || {})[s] || {}).te);
  }));
  // the letters that hold back the fewest-missing words come before the other new letters
  const near = P.words.filter(w => w.lessonDone && w.need.length).sort((a, b) => a.need.length - b.need.length).slice(0, 3);
  return prog.pickReserved(P.ids, n, now, { today, syll, front: new Set(near.flatMap(w => w.need)) });
}

/** S19 progress bar: how many items sit at each stage (new = no record yet; recall = stage 4). */
/** S36: "Practise words": due ones first, then at most two new, then the rest, least practised first. */
export function pickWords(P, n = 5, now = Date.now()) {
  const items = prog.allItems();
  const ids = P.ids.filter(id => id.startsWith('W:'));
  const st = id => (items[id] ? items[id].stage || 0 : -1);
  const met = ids.filter(id => items[id] && items[id].last);
  const due = met.filter(id => prog.isDue(prog.getItem(id), now) && !passedToday(items[id], now));
  const fresh = ids.filter(id => !met.includes(id)).slice(0, NEW_WORDS);
  const rest = [...met.filter(id => !due.includes(id)).sort((a, b) => st(a) - st(b)), ...ids];
  return [...new Set([...due.slice(0, n - Math.min(fresh.length, 1)), ...fresh, ...rest])].slice(0, n);
}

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
    .filter(x => x.r && x.r.fails >= 3)
    .map(x => ({ id: x.id, rate: x.r.fails / Math.max(1, x.r.fails + x.r.passes), fails: x.r.fails }))
    .filter(x => x.rate >= 0.4)   // S25 F5: at least 3 fails and a fail rate of 40 % or more
    .sort((a, b) => b.rate - a.rate || b.fails - a.fails)
    .slice(0, n).map(x => x.id);
}
