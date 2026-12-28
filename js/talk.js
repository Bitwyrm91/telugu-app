// talk.js: conversations, the pure part (SPECS S23 "Conversations"). No DOM, no store.
//
//   lessonDone(progress, lessonId) -> bool
//   rowState(d, progress, lessonTitle) -> {locked, reason, rec, text}     one row of #/talk
//   stateText(rec) -> 'New' | 'Done 2 times · best 7 of 8'
//   isDone(progress, id) -> bool                                           finished at least once
//   openList(rows, progress) -> rows whose `after` lesson is done
//   homeText(rows, progress) -> null | 'Talk · 2 conversations ready' | 'Talk · all done, practise again'
//   summaryOffer(dialogues, lessonId, progress) -> the first conversation unlocked by that lesson, not yet done
//   choiceOrder(line, key) -> [item ids]          the line's item and its two wrong ids, seeded order
//   picksPerRun(d) -> number                      choices in one run (every line, once: part 2 + part 3)
//   record(prev, right, of, at) -> {done, best, of, at, slip?}   slip: true = a miss in this run although an earlier one had none
//   knowsIt(rec) -> bool                          the last run had every line right: the next one opens at From memory (S42 T3)
//   mergeTalk(a, b), mergeTalkMap(a, b)           import merge: higher done, higher best, later at
//   addMark(marks, itemId, ok), countFor(prev, now) -> 0 | 1                 after a run (S34 item 1)

import { localDate } from './streak.js';

export function lessonDone(progress, lessonId) {
  const l = progress && progress.lessons && progress.lessons[lessonId];
  return !!(l && l.done);
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function isDone(progress, id) {
  const r = progress && progress.talk && progress.talk[id];
  return !!(r && num(r.done) > 0);
}

export function stateText(rec) {
  if (!rec || num(rec.done) <= 0) return 'New';
  const n = num(rec.done);
  const best = num(rec.of) > 0 ? ` · best ${num(rec.best)} of ${num(rec.of)}` : '';
  return `Done ${n} ${n === 1 ? 'time' : 'times'}${best}`;
}

export function rowState(d, progress, lessonTitle) {
  const rec = (progress && progress.talk && progress.talk[d.id]) || null;
  if (!lessonDone(progress, d.after)) {
    const reason = `Finish “${lessonTitle || 'the lesson before it'}” first`;
    return { locked: true, reason, rec, text: reason };
  }
  return { locked: false, reason: null, rec, text: stateText(rec) };
}

export function openList(rows, progress) {
  return (rows || []).filter(d => lessonDone(progress, d.after));
}

export function homeText(rows, progress) {
  const open = openList(rows, progress);
  if (!open.length) return null;
  const fresh = open.filter(d => !isDone(progress, d.id)).length;
  if (!fresh) return 'Talk · all done, practise again';
  return `Talk · ${fresh} ${fresh === 1 ? 'conversation' : 'conversations'} ready`;
}

export function summaryOffer(dialogues, lessonId, progress) {
  return (dialogues || []).find(d => d.after === lessonId && !isDone(progress, d.id)) || null;
}

// mulberry32 over a string hash: the same key gives the same order.
function hash(s) {
  let x = 2166136261;
  for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function choiceOrder(line, key) {
  const list = [line.item, ...(line.wrong || [])];
  const r = rng(hash(key));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function picksPerRun(d) {
  return (d && Array.isArray(d.lines) ? d.lines.length : 0);
}

export function record(prev, right, of, at) {
  const p = prev && typeof prev === 'object' ? prev : {};
  const best = Math.max(num(p.best), num(right));
  return { done: num(p.done) + 1, best, of, at, ...(best >= num(of) && num(right) < num(of) ? { slip: true } : {}) };
}

// S42 T3. A record from before has no `slip`: its best says it.
export function knowsIt(rec) {
  return !!(rec && num(rec.done) > 0 && num(rec.of) > 0 && num(rec.best) >= num(rec.of) && rec.slip !== true);
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const time = s => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

export function mergeTalk(a, b) {
  if (!isObj(a)) return isObj(b) ? { ...b } : a;
  if (!isObj(b)) return { ...a };
  const out = { ...a };
  if (num(b.done) > num(a.done)) out.done = b.done;
  if (num(b.best) > num(a.best)) { out.best = b.best; if (b.of !== undefined) out.of = b.of; }
  if (out.of === undefined && b.of !== undefined) out.of = b.of;
  const ta = time(a.at), tb = time(b.at);
  if (tb !== null && (ta === null || tb > ta)) {
    out.at = b.at;
    if (b.slip === true) out.slip = true; else delete out.slip;   // it is about the last run
  }
  return out;
}

export function mergeTalkMap(a, b) {
  const out = isObj(a) ? { ...a } : {};
  if (!isObj(b)) return out;
  for (const [id, v] of Object.entries(b)) {
    out[id] = Object.prototype.hasOwnProperty.call(out, id) ? mergeTalk(out[id], v) : (isObj(v) ? { ...v } : v);
  }
  return out;
}

// ---- after a run (S34 item 1) ----

/** One line of a run into its {itemId: 'wrong' | 'right'} map: a miss stays a miss for the whole run. */
export function addMark(marks, itemId, ok) {
  if (marks[itemId] !== 'wrong') marks[itemId] = ok ? 'right' : 'wrong';
  return marks;
}

/** What a finished conversation adds to the day's goal count: 1 the first time that day, then 0. */
export function countFor(prev, now = new Date()) {
  const t = prev && time(prev.at);
  return t && localDate(new Date(t)) === localDate(new Date(now)) ? 0 : 1;
}
