// session.js: the rules of a lesson run (task E7; SPECS S10 "Session"). No DOM.
//
// A run is an exercise list (from exgen) plus `results`, one entry per answer, in order:
//   {k, state, first, wrong?, t}
//     k      index of the exercise in the list
//     state  'right' | 'close' | 'wrong' | 'skipped' | 'seen' (intro / letter_intro / letter_draw)
//     first  true on the exercise's first showing, false on its re-queued retry
//     wrong  match only: item ids that had a miss (from grade.check perItem)
//     t      seconds since the run began, when this answer was given (gives `secs` after a resume)
//     other  S38: a letter_build that was wrong about another letter than the one its card is about
//     a      S11: active seconds, from the exercise's first paint to this answer (summed capped at 60)
// The queue is rebuilt from the results, so `resume` = {lessonId, seed, index, results} is enough:
//   queueOf(exercises, results)    every exercise in order, then the ones that come back (S32): a wrong
//                                  one until it is right, at most 3 times; a self-rated one ("Not yet")
//                                  once; a skipped listening step once; never a match or an intro
//   stepAt(exercises, results, k)  S38: what is shown for k now: the exercise, or after its first miss `again`
//   entry(exercises, results, k, gradeResult, t, answer)   the results entry for an answer
//   score(exercises, results)      {right, graded, score, said, aloud}: first-try right (an Almost counts, SPECS S10) over
//                                  graded first tries (skipped and intros are not counted). S38: the learner's own
//                                  ratings are not in it; `said` = how many were said from memory (say_recall, not "Not yet"),
//                                  `aloud` = how many were read off the screen and said (speak)
//   gradesFor(exercises, results, opts) -> {id: 'again'|'hard'|'good'}   (S10 card rule)
//   evidenceFor(exercises, results, opts) -> {id: {type, produced, built}}   S32: what srs.grade keeps on the card
//   summarize({...}) -> everything the summary writes, without writing it (pure)
//   finish({...})    summarize + write cards, progress, streak in one piece; clears resume. S37: `saved` false = the
//                    disk is as it was before (store.flush() tries again); `day` = the date it counts for
//   priorIds(cards, ids) / knownIds(cards, ids)   S10 `prior` and `known`
//   saveResume / loadResume / clearResume(id)      the store's `resume` key: up to 5 half-done runs by id (S37)
//   savedRun(id) / savedRuns()                     one of them / all, newest first, none older than 14 days
//   practiceDay(start, now)                        the time whose date a run counts for (S37: past midnight)
//   localDate(d)                                    'YYYY-MM-DD' in local time (streak days)

import * as store from './store.js';
import * as srs from './srs.js';
import * as streaks from './streak.js';
import { runsOf, packRuns } from './merge.js';
import { dueCount } from './reviewpick.js';
import { readAt } from './reading.js';

const UNGRADED = new Set(['intro', 'letter_intro', 'letter_draw', 'pattern']);
const RANK = { good: 0, hard: 1, again: 2 };
const LISTENING = new Set(['listen_choice', 'listen_bank', 'listen_type', 'letter_sound', 'letter_build']);
const SELF = new Set(['say_recall', 'speak']);          // rated by the learner
const MEMORY = new Set(['typein', 'listen_type', 'bank_en_te', 'say_recall']);   // S32 rule 1: from memory
// S43 X2: the answer is put together from Telugu tiles
const overTiles = ex => ex.type === 'bank_en_te' || ex.type === 'listen_bank'
  || ((ex.type === 'typein' || ex.type === 'listen_type') && ex.mode !== 'keyboard');
// say nothing about one card's schedule. A review's letter_build is about one letter alone, so that one counts.
const noCard = ex => ex.type === 'situation' || (ex.type === 'letter_build' && ex.isNew !== false);
const RETRY_MAX = 3;
const WEAK_BELOW = 0.7, WEAK_MIN = 5;                   // S32 rule 8
// S32: how reviews are made. A saved review from before (no `gen`) would map onto other steps.
// S38: 3, letters are built from memory in reviews too.
export const REVIEW_GEN = 3;
// S38: the same for letter lessons (they had no number before)
export const LETTER_GEN = 1;
const isLetterRun = id => /\.a\d+$/.test(String(id));

export function stateOf(r) {
  if (!r || r.skipped) return 'skipped';
  if (r.close) return 'close';
  return r.correct ? 'right' : 'wrong';
}

/** S38 F8: the step shown for exercise k: missed once, it comes back from memory (`again`); missed again, as it was. */
export function stepAt(exercises, results, k) {
  const ex = exercises[k];
  if (!ex || !ex.again) return ex;
  return results.filter(r => r.k === k && r.state === 'wrong').length === 1 ? ex.again : ex;
}

// Built from the answers given so far, so a run saved under older rules carries on without a gap.
export function queueOf(exercises, results = []) {
  const seen = new Set(), wrongs = new Map(), skips = new Set();
  const back = [];   // what still has to come back, in order
  for (const r of results) {
    const ex = exercises[r.k];
    if (seen.has(r.k)) { const i = back.indexOf(r.k); if (i >= 0) back.splice(i, 1); }
    seen.add(r.k);
    if (!ex || ex.type === 'match' || UNGRADED.has(ex.type)) continue;
    if (r.state === 'wrong') {
      const n = (wrongs.get(r.k) || 0) + 1;
      wrongs.set(r.k, n);
      if (n <= (SELF.has(ex.type) ? 1 : RETRY_MAX)) back.push(r.k);
    } else if (r.state === 'skipped' && LISTENING.has((ex.again && wrongs.get(r.k) === 1 ? ex.again : ex).type) && !skips.has(r.k)) {
      skips.add(r.k); back.push(r.k);
    }
  }
  return [...results.map(r => r.k), ...exercises.map((_, k) => k).filter(k => !seen.has(k)), ...back];
}

/** The results entry for an answer to exercise k. `res` is a grade.check result, or null for an intro.
 *  `answer`: what was picked (a letter_build needs it: which of its letters was wrong). */
export function entry(exercises, results, k, res, t = 0, answer = null) {
  const ex = exercises[k];
  const first = !results.some(r => r.k === k);
  const e = { k, state: UNGRADED.has(ex.type) ? 'seen' : stateOf(res), first, t: Math.max(0, Math.round(t)) };
  if (ex.type === 'match' && res && res.perItem) {
    e.wrong = Object.keys(res.perItem).filter(id => res.perItem[id] === 'wrong').sort();
    if (e.state === 'right' && e.wrong.length) e.state = 'wrong';
  }
  if (e.state === 'wrong' && ex.type === 'letter_build' && (ex.ok || []).includes(answer && answer.syllable)) e.other = true;
  return e;
}

const firstTries = (exercises, results) =>
  results.filter(r => r.first && exercises[r.k] && !UNGRADED.has(exercises[r.k].type) && r.state !== 'skipped');

export function score(exercises, results) {
  const all = firstTries(exercises, results);
  const f = all.filter(r => !SELF.has(exercises[r.k].type));   // S38 F5: nobody checked those
  // S41 P1: only say_recall is from memory; a speak step has its word on the screen, so it is counted apart
  const ok = type => all.filter(r => exercises[r.k].type === type && r.state !== 'wrong').length;
  const said = ok('say_recall'), aloud = ok('speak');
  const right = f.filter(r => r.state === 'right' || r.state === 'close').length; // close counts as right (S10); still revisited
  return { right, graded: f.length, score: f.length ? right / f.length : 0, said, aloud };
}

function worse(map, id, g) {
  if (!(id in map) || RANK[g] > RANK[map[id]]) map[id] = g;
}

/**
 * Card grades from first tries (S10). opts.only(ex) picks the exercises that count.
 * Word exercises: wrong (not match) -> again; close or a match miss -> hard; else good.
 * Letter exercises (letter_sound / letter_name, a review's letter_build): wrong -> again, else good (also when a
 * letter_build was wrong about another letter). A letter lesson's letter_build: nothing.
 * say_recall: Not yet -> again, Nearly -> hard, Got it -> good. situation: nothing (it asks about
 * politeness, not about the word).
 * A match pair with `fill: true` grades nothing.
 * S46: a word asked for a letter in it (ex.letters): right -> that letter good too; else the letter gets nothing, it stays due.
 */
export function gradesFor(exercises, results, opts = {}) {
  const only = opts.only || (() => true);
  const out = {};
  for (const r of firstTries(exercises, results)) {
    const ex = exercises[r.k];
    if (!only(ex) || noCard(ex)) continue;
    if (ex.type === 'match') {
      const missed = new Set(r.wrong || []);
      for (const p of ex.pairs || []) {
        const id = p && p.t && p.t.itemId;
        if (!id || p.fill) continue;
        worse(out, id, missed.has(id) ? 'hard' : 'good');
      }
      continue;
    }
    const letter = ex.type.startsWith('letter_');
    const g = r.state === 'wrong' && !r.other ? 'again' : (r.state === 'close' && !letter) ? 'hard' : 'good';
    for (const id of ex.itemIds || []) worse(out, id, g);
    if (r.state === 'right') for (const id of ex.letters || []) worse(out, id, 'good');   // S46: the letter a word was asked for
  }
  return out;
}

/**
 * What the run tells each card besides the grade (S32 rule 1): `type` = its last graded step (a match only
 * when there was nothing else: a review never has one), `produced` = a right or close first try from memory,
 * `built` = how often it was built right from Telugu tiles (S43 X2).
 */
export function evidenceFor(exercises, results, opts = {}) {
  const only = opts.only || (() => true);
  const out = {};
  for (const r of firstTries(exercises, results)) {
    const ex = exercises[r.k];
    if (!only(ex) || noCard(ex)) continue;
    const match = ex.type === 'match';
    const ids = match ? (ex.pairs || []).filter(p => p && p.t && !p.fill).map(p => p.t.itemId) : ex.itemIds || [];
    for (const id of ids) {
      const e = out[id] || (out[id] = { type: null, produced: false });
      if (!match || !e.type) e.type = ex.recall ? 'letter_type' : ex.type;   // S42 T6
      if ((MEMORY.has(ex.type) || ex.recall) && r.state !== 'wrong') e.produced = true;
      if (r.state === 'right' && overTiles(ex)) e.built = (e.built || 0) + 1;
      if (ex.read) e.read = true;   // S41 P3: "Read this word"
    }
    if (r.state === 'right') for (const id of ex.letters || []) if (!out[id]) out[id] = { type: 'letter_word', produced: false };
  }
  return out;
}

// ---- prior / known ----------------------------------------------------------------------

function weakestFirst(cards, ids) {
  return ids.sort((a, b) => {
    const ca = cards[a], cb = cards[b];
    const la = ca.lapses || 0, lb = cb.lapses || 0;
    if (la !== lb) return lb - la;
    const sa = Number(ca.fsrs && ca.fsrs.stability) || 0, sb = Number(cb.fsrs && cb.fsrs.stability) || 0;
    if (sa !== sb) return sa - sb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/** Item ids with a card that are in the content (`ids`: Set), weakest first. */
export function priorIds(cards, ids) {
  cards = cards || {};
  return weakestFirst(cards, Object.keys(cards).filter(id => !id.startsWith('L:') && ids.has(id) && cards[id]));
}

/** Letter ids (no 'L:') with an L: card in the content, weakest first. */
export function knownIds(cards, ids) {
  cards = cards || {};
  return weakestFirst(cards, Object.keys(cards).filter(id => id.startsWith('L:') && ids.has(id) && cards[id]))
    .map(id => id.slice(2));
}

// ---- dates --------------------------------------------------------------------------------

export function localDate(d = new Date()) {
  return streaks.localDate(d);
}

// ---- mistakes (S11 F2) ----------------------------------------------------------------------

/**
 * What a run says about each card for the mistakes list: {id: 'wrong' | 'right'}. First tries only.
 * S32 rule 5: one wrong answer anywhere in the run wins over any right one. A match shows the answers and
 * a `speak` step reads the word out first, so they can add a miss and never clear one. `fill` pairs,
 * a letter lesson's letter_build, intros and skips say nothing.
 */
export function mistakeOutcome(exercises, results) {
  const out = {};
  for (const r of firstTries(exercises, results)) {
    const ex = exercises[r.k];
    if (ex.type === 'letter_build' && noCard(ex)) continue;
    if (ex.type === 'match') {
      const missed = new Set(r.wrong || []);
      for (const p of ex.pairs || []) {
        const id = p && p.t && p.t.itemId;
        if (id && !p.fill && missed.has(id)) out[id] = 'wrong';
      }
      continue;
    }
    for (const id of ex.itemIds || []) {
      if (r.state === 'wrong' && !r.other) out[id] = 'wrong';
      else if (ex.type !== 'speak' && !out[id]) out[id] = 'right';
    }
  }
  return out;
}

/** A new mistakes map: each 'wrong' card added (or n + 1, at = now), each 'right' card removed (so a card
 *  leaves the list only through a later run without a mistake on it). */
export function applyMistakes(mistakes, outcome, now = new Date()) {
  const out = mistakes && typeof mistakes === 'object' && !Array.isArray(mistakes) ? structuredClone(mistakes) : {};
  const at = new Date(now).toISOString();
  for (const [id, o] of Object.entries(outcome || {})) {
    if (o === 'wrong') out[id] = { at, n: (Number(out[id] && out[id].n) || 0) + 1 };
    else if (o === 'right') delete out[id];
  }
  return out;
}

/** Active seconds of a run: per answer, first paint to answer (`a`), each capped at 60 s. */
export function activeSecs(results) {
  return Math.round((results || []).reduce((s, r) => s + Math.min(60, Math.max(0, Number(r && r.a) || 0)), 0));
}

// ---- summary ------------------------------------------------------------------------------

/**
 * kind: 'lesson' | 'letters' | 'review'
 * lesson: the lesson object ({id, items, practice} or a letter lesson {id, letters}); null for review
 * nothingElse: the caller knows no lesson is open (S32 rule 9: then a short review that leaves nothing due
 *          still counts 1 towards the goal). `ids` (content.contentIds, optional): only these cards can be due.
 * Returns {kind, replay, right, graded, said, score, pct, weak, xp, secs, grades, apply: {id: rating}, revisit,
 *          progress, cards, streak} where progress/cards/streak are the new store values.
 */
export function summarize({ kind = 'lesson', lesson = null, exercises, results, secs = 0,
  progress, cards, streak, mistakes = null, now = new Date(), nothingElse = false, ids = null, started = null }) {
  const at = new Date(now);
  const dayAt = practiceDay(started, at);
  progress = structuredClone(progress || { lessons: {}, letters: {} });
  progress.lessons = progress.lessons || {};
  progress.letters = progress.letters || {};
  cards = structuredClone(cards || {});
  streak = structuredClone(streak || { days: [], xp: {} });
  streak.days = streak.days || [];
  streak.xp = streak.xp || {};

  const { right, graded, score: sc, said, aloud } = score(exercises, results);
  const pct = Math.round(sc * 100);
  const weak = graded >= WEAK_MIN && sc < WEAK_BELOW;
  const id = lesson && lesson.id;
  const before = id ? progress.lessons[id] : null;
  const replay = kind !== 'review' && !!(before && before.done);
  const xp = (replay || kind === 'review' ? 5 : 10) + right + said + aloud;
  secs = Math.max(0, Math.round(secs));

  // What the run says about each card (also used for "words to revisit").
  const all = gradesFor(exercises, results);
  const apply = {};
  const isFresh = ex => ex.isNew !== false;
  // S32 rule 3: an item of this lesson with no graded step gets a new card with no grade, due now
  const untested = [];
  if (kind === 'review') {
    for (const [cid, g] of Object.entries(all)) if (cards[cid]) apply[cid] = g;
  } else if (!replay && kind === 'lesson') {
    const fresh = gradesFor(exercises, results, { only: isFresh });
    const step4 = gradesFor(exercises, results, { only: ex => ex.isNew === false });
    for (const nid of [...(lesson.items || []), ...(lesson.practice || [])]) {
      if (fresh[nid]) apply[nid] = fresh[nid]; else untested.push(nid);
    }
    for (const [pid, g] of Object.entries(step4)) if (!(pid in apply) && !untested.includes(pid) && cards[pid]) apply[pid] = g;
  } else if (!replay && kind === 'letters') {
    const fresh = gradesFor(exercises, results, { only: isFresh });
    const knownG = gradesFor(exercises, results, { only: ex => ex.isNew === false });
    for (const lid of lesson.letters || []) {
      const cid = 'L:' + lid;
      if (fresh[cid]) apply[cid] = fresh[cid]; else untested.push(cid);
    }
    for (const [cid, g] of Object.entries(knownG)) if (!(cid in apply) && cards[cid]) apply[cid] = g;
  }

  // the steps that gave the grade are the ones that count as evidence (a new item's own steps)
  const seenAll = evidenceFor(exercises, results);
  for (const [cid, g] of Object.entries(apply)) {
    const base = cards[cid] || srs.newCard(cid, at);
    // S37 ENG-03: a card that cannot be graded starts again; it never costs the others their grade
    try { cards[cid] = srs.grade(base, g, at, seenAll[cid] || {}); }
    catch { cards[cid] = srs.grade(srs.newCard(cid, at), g, at, seenAll[cid] || {}); }
  }
  for (const cid of untested) if (!cards[cid]) cards[cid] = srs.newCard(cid, at);

  if (id && kind !== 'review') {
    const prev = before || {};
    progress.lessons[id] = {
      done: prev.done || at.toISOString(),
      best: Math.max(Number(prev.best) || 0, sc),
      runs: (Number(prev.runs) || 0) + 1,
      secs,
    };
    if (kind === 'letters') {
      for (const lid of lesson.letters || []) {
        if (!progress.letters[lid] || !progress.letters[lid].seen) progress.letters[lid] = { seen: at.toISOString() };
      }
    }
  }

  // S11 F3: day, xp, sessions and active seconds for the day
  const active = activeSecs(results);
  // S39: a lesson counts 1, a review 1 per 8 cards of the day, or from 5 cards when it leaves nothing due
  // (streaks.record). With no lesson open either (S32 rule 9), clearing the last few cards counts too.
  if (kind === 'review') {
    const day = streaks.localDate(dayAt);
    const was = Number(streak.count && streak.count[day]) || 0;
    const known = ids && ids.has ? ids : new Set(ids || Object.keys(cards));   // a plain list is fine too
    const clear = !dueCount(cards, known, at).total;                           // as Home and Review count it
    const reviewed = { xp, secs: active, count: 0, cards: Object.keys(apply).length, clear };
    const next = streaks.record(streak, dayAt, reviewed);
    streak = clear && nothingElse && (Number(next.count[day]) || 0) === was
      ? streaks.record(streak, dayAt, { ...reviewed, clear: false, count: 1 }) : next;
  } else {
    streak = streaks.record(streak, dayAt, { xp, secs: active });
  }

  // S11 F2: the mistakes list follows first-try answers (also on a replay)
  mistakes = applyMistakes(mistakes, mistakeOutcome(exercises, results), at);

  const revisit = Object.keys(all).filter(cid => all[cid] !== 'good');
  return { kind, replay, right, graded, said, score: sc, pct, weak, xp, secs, active, grades: all, apply, revisit,
    day: streaks.localDate(dayAt), progress, cards, streak, mistakes };
}

/** S37 ENG-13: a run that began before midnight and ends within two hours after it counts for the day it began. */
export function practiceDay(start, now = new Date()) {
  const at = new Date(now), from = start === null || start === undefined ? at : new Date(start);
  const midnight = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const before = new Date(midnight.getTime() - 1);
  return at - midnight <= LATE && from < midnight && streaks.localDate(from) === streaks.localDate(before) ? before : at;
}

/** summarize() and write it: cards, progress, streak and mistakes, all or none; then the run is no longer half done. */
export function finish(args) {
  const now = new Date(args.now || Date.now());
  const runId = args.kind === 'review' ? 'review' : args.lesson && args.lesson.id;
  const run = savedRun(runId);
  const before = store.get('progress'), mistakes = store.get('mistakes');
  const s = summarize({
    ...args,
    now,
    started: args.started ?? (run && run.started) ?? now.getTime() - (Number(args.secs) || 0) * 1000,
    progress: store.get('progress'),
    cards: store.get('cards'),
    streak: store.get('streak'),
    mistakes,
  });
  // S41 P7: the run ends in the same piece, so one that is saved later is not still half done (and graded twice);
  // first, because it makes room
  const write = run ? { resume: packRuns(runsOf(store.get('resume')).filter(r => r.lessonId !== runId)) } : {};
  write.cards = s.cards;
  if (args.kind !== 'review') write.progress = s.progress; // S11: a review writes nothing to progress
  write.streak = s.streak;
  if (JSON.stringify(mistakes) !== JSON.stringify(s.mistakes)) write.mistakes = s.mistakes;
  s.saved = store.setAll(write);
  if (s.saved) {
    clearResume(runId);
    store.keepCopy();
    const first = !Object.values(before.lessons || {}).some(l => l && l.done);
    if (first && args.kind !== 'review') store.askPersist();   // ENG-05: now there is something to lose
  }
  return s;
}

// ---- resume -------------------------------------------------------------------------------
// S37 ENG-07: up to 5 half-done runs, by id. The newest one is stored as before, the others under `more`.

const LATE = 2 * 3600e3;
const KEEP_RUN = 14 * 864e5;
let runNow = null;   // the run this page loaded or saved last

export function savedRuns(now = Date.now()) {
  return runsOf(store.get('resume')).filter(r => !r.at || now - Date.parse(r.at) < KEEP_RUN);
}

export function savedRun(id) {
  return savedRuns().find(r => r.lessonId === id) || null;
}

/** opts: the settings the exercises were built with ({typing, speak}); a resume made with others is dropped. */
export function saveResume(lessonId, seed, results, opts = null, extra = null) {
  const now = Date.now();
  const was = savedRun(lessonId);
  const r = { lessonId, seed, index: results.length, results, at: new Date(now).toISOString() };
  const t = results.length ? Number(results[results.length - 1].t) || 0 : 0;
  r.started = was && was.seed === seed && was.started ? was.started : new Date(now - t * 1000).toISOString();
  if (opts) r.opts = { typing: opts.typing, speak: !!opts.speak };
  if (opts && opts.gen) r.opts.gen = opts.gen;   // S26: the step order a word lesson was made with
  if (extra && extra.kind) { r.kind = extra.kind; r.ids = (extra.ids || []).slice(); r.gen = REVIEW_GEN; } // S11 review: kind + ids
  if (isLetterRun(lessonId)) r.gen = LETTER_GEN;
  if (extra && Number(extra.total) > 0) r.total = Math.max(Number(extra.total), results.length);   // S41 P4: steps with the ones to repeat, as the lesson's header counts
  if (extra && extra.quiet) r.quiet = true;   // S32: "Can't speak now" holds for the rest of the run
  if (extra && extra.sign) r.sign = extra.sign;   // S32: what the steps were, so a changed lesson starts over
  if (extra && extra.made) r.made = extra.made;   // S38: what they were made from, so a review in between changes nothing
  runNow = lessonId;
  const runs = [r, ...savedRuns().filter(x => x.lessonId !== lessonId)];
  // no room: the place in the lesson matters more than what its steps were made from
  if (!store.set('resume', packRuns(runs)) && runs.some(x => x.made)) store.set('resume', packRuns(runs.map(({ made, ...x }) => x)));
}

const SAY_MORE = '#say';   // not the id of any card
const MIX = '#mix';        // S46: more by ear in a lesson, fewer steps that only name a letter in a review; a run saved before has none

/** The part of the cards that the steps depend on, small enough to keep with a half-done run (about 6 KB for 180 cards):
 *  {id: [stability, lapses, last (ms, base 36), last kind of step, last read]}. kind: 'lesson' (words), 'letters' and 'review' (both). */
export function freezeCards(kind, cards, ids) {
  // S43 X3: made with one more step to say; a run saved before has no such mark (thawCards) and keeps the steps it had
  const out = { ...(kind === 'lesson' ? { [SAY_MORE]: [1] } : {}), [MIX]: [1] };
  for (const [id, c] of Object.entries(cards || {})) {
    // S41 P3: a letter lesson ends with a taught word to read, so it keeps the words too
    if (!c || !ids.has(id) || (kind === 'lesson' && id.startsWith('L:'))) continue;
    const row = [Number(c.fsrs && c.fsrs.stability) || 0, Number(c.lapses) || 0];
    const last = Date.parse(c.last);
    if (kind === 'lesson') row.push(last ? last.toString(36) : '');
    if (kind !== 'lesson') row.push('', c.lt || '');
    if (kind !== 'lesson' && readAt(c)) row.push(readAt(c).toString(36));
    // S42 T2, T6: a letter that is asked from memory, a word whose listening step may ask its meaning. A run saved
    // before has no such mark and keeps the steps it had.
    if (kind !== 'lesson' && (!id.startsWith('L:') || srs.recallReady(c))) row[5] = 1;
    if (srs.owed(c)) row[6] = 1;   // S46: asked from memory
    out[id] = row;
  }
  return out;
}

/** The cards again. `sayMore` (hidden, so it is no card) says which steps a lesson of these cards has, `mix` (S46) the same for any run. */
export function thawCards(frozen) {
  const { [SAY_MORE]: more, [MIX]: mix, ...rows } = frozen || {};
  const out = Object.fromEntries(Object.entries(rows).map(([id, [stability, lapses, last, lt, rd, ready, owed]]) => [id,
    { fsrs: { stability, ...(ready ? { state: 2 } : {}) }, lapses, last: last ? new Date(parseInt(last, 36)).toISOString() : null, lt: lt || null,
      ...(ready ? {} : { old: true }), ...(rd ? { rd: new Date(parseInt(rd, 36)).toISOString() } : {}), ...(owed ? { owed: true } : {}) }]));
  return Object.defineProperties(out, { sayMore: { value: !!more }, mix: { value: !!mix } });
}

export function loadResume(lessonId, opts = null) {
  runNow = lessonId;
  const r = savedRun(lessonId);
  if (!(r && Array.isArray(r.results))) return null;
  if (opts && r.opts && (r.opts.typing !== opts.typing || r.opts.speak !== !!opts.speak)) return null;
  // S32: a review saved before the steps followed the cards; the screen starts the same cards again
  if (r.kind && r.results.length && r.gen !== REVIEW_GEN) return null;
  // S38: a letter lesson saved before it had its extra steps; checked without `opts` too, for Home's "Continue"
  if (isLetterRun(lessonId) && r.results.length && r.gen !== LETTER_GEN) return null;
  // S26: a word-lesson run saved before the new step order (no `gen`) would map onto other steps
  if (opts && opts.gen && r.opts && r.results.length && (r.opts.gen || 0) !== opts.gen) return null;
  return r;
}

/** Forgets one run: `id`, or without it the one this page works on (else the newest). */
export function clearResume(id = null) {
  const runs = runsOf(store.get('resume'));
  if (!runs.length) { if (store.get('resume')) store.set('resume', null); return; }
  let gone = id ?? runNow;
  if (!id && !runs.some(r => r.lessonId === gone)) gone = runs[0].lessonId;
  store.set('resume', packRuns(runs.filter(r => r.lessonId !== gone)));
}
