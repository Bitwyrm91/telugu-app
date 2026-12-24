// write/progress.js: the writing trainer's own record and SRS (SPECS S17 "Data").
//
//   STAGES                          ['watch', 'trace', 'fade', 'copy', 'recall', 'listen'] (0..5; S22: 'listen' is
//                                   the dictation stage after Recall, words with audio only)
//   INTERVALS                       writing SRS days by box: 1, 3, 7, 16, 35
//   getItem(id) -> record           {stage, box, due, last, passes, fails, skips, best} (a fresh one if none)
//   record(id, stage, outcome, {q, firstTry, now, top})   outcome 'pass' | 'fail' | 'skip' | 'shown'; top: the item's
//                                   last stage (4; 5 for a word with audio). Stages 4 and 5 are both on the SRS.
//   isDue(rec, now), pickSession(ids, n, now, {isNew, newMax, joinedMax}) -> [id]   S25 G3: due first, then started
//                                   below Recall, then never-written in teaching order (caps on joined letters, words)
//   syllableKey(consonantId, signId) -> 'S:<c>+<s>'
// Writing never feeds recognition cards or lesson scores: nothing here touches `cards` or `progress`.

import * as store from '../store.js';

export const STAGES = ['watch', 'trace', 'fade', 'copy', 'recall', 'listen'];
export const INTERVALS = [1, 3, 7, 16, 35];
const DAY = 86400000;

const fresh = () => ({ stage: 0, box: 0, due: null, last: null, passes: 0, fails: 0, skips: 0, best: 0 });

function load() {
  let w = null;
  try { w = store.get('writing'); } catch { w = null; }
  if (!w || typeof w !== 'object' || !w.items || typeof w.items !== 'object') w = { items: {} };
  return w;
}

/** The records of what was written. A "My words" record that was only saved, never written, is not one (it is new). */
export function allItems() {
  const items = load().items;
  const idle = Object.keys(items).filter(id => items[id] && items[id].my && !items[id].last);
  if (!idle.length) return items;
  const out = { ...items };
  for (const id of idle) delete out[id];
  return out;
}

/** S36: written from memory at least once. Old records have no `mem`: a stage 5, a box or the last pass says it. */
export const fromMemory = r => !!r && (r.mem > 0 || r.stage >= 5 || r.box >= 1 || !!(r.last && r.last.ok && r.last.stage >= 4));

export function getItem(id) {
  const r = load().items[id];
  return r && typeof r === 'object' ? { ...fresh(), ...r } : fresh();
}

/**
 * One result. A pass moves the stage up one (to 4). At Recall a first-try pass moves the box up and sets
 * the next due date; a first-try fail at Recall resets the box and makes it due tomorrow. A skip or a
 * "Show me" never counts as a pass and changes no stage.
 */
export function record(id, stage, outcome, { q = 0, firstTry = true, now = Date.now(), override = false, top = 4 } = {}) {
  const w = load();
  const r = { ...fresh(), ...(w.items[id] || {}) };
  const at = new Date(now).toISOString();
  if (outcome === 'pass') {
    r.passes += 1;
    r.best = Math.max(r.best || 0, q || 0);
    if (stage >= 4) {
      r.mem = (r.mem || 0) + 1;
      if (firstTry) r.box = Math.min(INTERVALS.length - 1, (r.box || 0) + (r.stage >= 4 ? 1 : 0));
      r.due = new Date(now + INTERVALS[r.box] * DAY).toISOString();
    }
    if (stage >= r.stage) r.stage = Math.min(Math.max(4, top), stage + 1);
    if (r.stage >= 4 && !r.due) r.due = new Date(now + INTERVALS[r.box] * DAY).toISOString();
  } else if (outcome === 'fail') {
    r.fails += 1;
    if (stage >= 4 && firstTry) { r.box = 0; r.due = new Date(now + DAY).toISOString(); }
  } else if (outcome === 'skip') r.skips += 1;
  r.last = { at, ok: outcome === 'pass', q: q || 0, stage, outcome, ...(override ? { override: true } : {}) };
  w.items[id] = r;
  try { store.set('writing', w); } catch { /* storage banner shows */ }
  return r;
}

/** S36 item 9: a letter traced or drawn in a lesson or on the Letters screen starts at Copy (stage 3). */
export function atCopy(id, now = Date.now()) {
  const w = load();
  const r = { ...fresh(), ...(w.items[id] || {}) };
  if (r.stage >= 3) return;
  r.stage = 3;
  r.last = r.last || { at: new Date(now).toISOString(), ok: true, q: 0, stage: 1, outcome: 'pass' };
  w.items[id] = r;
  try { store.set('writing', w); } catch { /* storage banner shows */ }
}

export function isDue(r, now = Date.now()) {
  if (!r) return false;
  if (r.stage < 4) return true;   // learning: always ready
  const t = Date.parse(r.due);
  return !Number.isFinite(t) || t <= now;
}

/** The kind of an id, in teaching order: 0 letter, 1 syllable, 2 joined letter, 3 word. */
export const kindOf = id => (String(id).startsWith('W:') ? 3 : String(id).startsWith('S:') ? 1 : String(id).startsWith('cl-') ? 2 : 0);
export const NEW_JOINED = 2;

/**
 * S25 G3: up to n ids. Due items first (oldest due first); then items already started and below Recall
 * (lowest stage first, then the weakest); then never-written items in teaching order: letters, syllables,
 * joined letters, words (each kind in the given order), at most `joinedMax` never-written joined letters and
 * `newMax` never-written words (S22: isNew marks the words); last the started items not due (weakest first).
 */
export function pickSession(ids, n = 8, now = Date.now(), { isNew = null, newMax = Infinity, joinedMax = NEW_JOINED } = {}) {
  const all = allItems();
  const items = ids.map((id, i) => ({ id, i, r: getItem(id), started: !!all[id] }));
  const weak = x => (x.r.fails - x.r.passes);
  const due = items.filter(x => x.started && x.r.stage >= 4 && isDue(x.r, now))
    .sort((a, b) => (Date.parse(a.r.due) || 0) - (Date.parse(b.r.due) || 0));
  const learning = items.filter(x => x.started && x.r.stage < 4)
    .sort((a, b) => a.r.stage - b.r.stage || weak(b) - weak(a));
  let nWords = 0, nJoined = 0;
  const fresh = items.filter(x => !x.started)
    .sort((a, b) => kindOf(a.id) - kindOf(b.id) || a.i - b.i)
    .filter(x => {
      const k = kindOf(x.id);
      if (k === 3 || (isNew && isNew(x.id))) { nWords += 1; return nWords <= newMax; }
      if (k === 2) { nJoined += 1; return nJoined <= joinedMax; }
      return true;
    });
  const rest = items.filter(x => x.started && x.r.stage >= 4 && !isDue(x.r, now))
    .sort((a, b) => weak(b) - weak(a));
  return [...due, ...learning, ...fresh, ...rest].map(x => x.id).slice(0, n);
}

/**
 * S36 WRT-01: a run with reserved places, so new words and joined letters come from the first week on.
 * Old items (due, then being learnt) can never push out: 2 new words, 1 new joined letter, and up to 2
 * letters learnt today. What is left goes to the old items, one new syllable (only one that an open word
 * uses: `syll`), then the other new letters (`front` first), then anything not due yet.
 * The run itself is played in this order: today's letters, due, being learnt, new letters, syllable, joined, words.
 */
export const RUN_WORDS = 2, RUN_JOINED = 1, RUN_TODAY = 2, RUN_SYLL = 1, RUN_BUSY = 5;
export function pickReserved(ids, n = 8, now = Date.now(), { today = new Set(), syll = new Set(), front = new Set() } = {}) {
  const all = allItems();
  const started = pickSession(ids.filter(id => all[id]), Infinity, now);
  // due: a letter that was never drawn from memory yet comes before a repeat
  const firstTime = id => (((all[id].last || {}).stage | 0) < 4 ? 0 : 1);
  const due = started.filter(id => getItem(id).stage >= 4 && isDue(getItem(id), now)).map((id, i) => ({ id, i }))
    .sort((a, b) => firstTime(a.id) - firstTime(b.id) || a.i - b.i).map(x => x.id);
  // the ones nearest to "from memory" first: finish what was begun before opening more
  const learning = started.filter(id => getItem(id).stage < 4).map((id, i) => ({ id, i })).sort((a, b) => getItem(b.id).stage - getItem(a.id).stage || a.i - b.i).map(x => x.id);
  const old = [];
  for (let i = 0; i < Math.max(due.length, learning.length); i++) { if (due[i]) old.push(due[i]); if (learning[i]) old.push(learning[i]); }
  const fresh = k => ids.filter(id => !all[id] && kindOf(id) === k);
  const letters = fresh(0);
  // letters learnt today, started or not: they are what the learner has in mind now
  const now1 = ids.filter(id => kindOf(id) === 0 && today.has(id) && getItem(id).stage < 4).slice(0, RUN_TODAY);
  const out = new Set();
  const add = (list, max) => { for (const id of list) { if (max <= 0 || out.size >= n) break; if (!out.has(id)) { out.add(id); max -= 1; } } };
  // many old items waiting: one new word instead of two, so the pile does not only grow
  const words = fresh(3).slice(0, old.length > RUN_BUSY ? 1 : RUN_WORDS), joined = fresh(2).slice(0, RUN_JOINED);
  add(words, RUN_WORDS); add(joined, RUN_JOINED); add(now1, RUN_TODAY);
  const freshLetters = [...letters.filter(id => front.has(id)), ...letters.filter(id => !front.has(id))];
  // one new letter keeps its place even when many old items wait
  if (n >= 8 && learning.length < 4 && !now1.some(id => !all[id])) add(freshLetters, 1);
  add(old, n);
  add(fresh(1).filter(id => syll.has(id)), RUN_SYLL);
  add(freshLetters, n);
  add(pickSession(ids.filter(id => all[id]), Infinity, now), n);   // nothing new left: not due yet, weakest first
  const place = id => { const i = old.indexOf(id); return i < 0 ? Infinity : i; };   // not due yet: after the due ones
  const rank = id => (now1.includes(id) ? 0 : old.includes(id) ? 1 : all[id] ? 9 : 2 + kindOf(id));
  return [...out].map((id, i) => ({ id, i })).sort((a, b) => rank(a.id) - rank(b.id) || (all[a.id] && all[b.id] && place(a.id) !== place(b.id) ? place(a.id) - place(b.id) : a.i - b.i)).map(x => x.id);
}

export const syllableKey = (c, s) => `S:${c}+${s}`;
