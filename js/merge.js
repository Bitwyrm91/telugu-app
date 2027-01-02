// merge.js: how two versions of the saved data become one (SPECS S3 import rules, S37 ENG-01). Pure: no storage.
//
//   mergeMap, mergeLesson, mergeCard, ...     two devices (an import): nothing is ever removed
//   merge3(key, base, mine, disk) -> value    two open pages: base = what mine started from, disk = what the
//                                             other page saved. A change on one side only is taken as it is,
//                                             a removal too; changed on both sides: the import rules, and counts
//                                             (XP, sessions, seconds, runs) add up what each side added.
//   runsOf(resume) -> [run], packRuns(runs)   ENG-07: `resume` = the newest half-done run, the others in `more`

import { mergeTalkMap } from './talk.js';   // S23: progress.talk (pure, no imports)
import { mergeStars } from './phrases.js';   // S24: progress.stars (pure, no imports)
import { builtTimes } from './srs.js';

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const time = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

export function earlier(a, b) {
  const ta = time(a), tb = time(b);
  if (tb === null) return a ?? null;
  if (ta === null) return b;
  return tb < ta ? b : a;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export function higher(a, b) {
  const na = num(a), nb = num(b);
  if (nb === null) return a;
  if (na === null) return b;
  return nb > na ? b : a;
}

export function mergeLesson(a, b) {
  if (!isObj(a)) return clone(b);
  if (!isObj(b)) return a;
  const out = { ...a };
  out.done = earlier(a.done, b.done);
  out.best = higher(a.best, b.best);
  out.runs = higher(a.runs, b.runs);
  if ((num(b.runs) ?? -1) > (num(a.runs) ?? -1)) out.secs = b.secs;
  for (const k of ['done', 'best', 'runs', 'secs']) if (out[k] === undefined) delete out[k];
  return out;
}

export function mergeLetter(a, b) {
  if (!isObj(a)) return clone(b);
  if (!isObj(b)) return a;
  return { ...a, seen: earlier(a.seen, b.seen) };
}

export function mergeMap(a, b, fn) {
  const out = isObj(a) ? { ...a } : {};
  if (!isObj(b)) return out;
  for (const [id, v] of Object.entries(b)) {
    out[id] = Object.prototype.hasOwnProperty.call(out, id) ? fn(out[id], v) : clone(v);
  }
  return out;
}

export function mergeCard(a, b) {
  if (!isObj(a)) return clone(b);
  if (!isObj(b)) return a;
  const ta = time(a.last), tb = time(b.last);
  const out = tb !== null && (ta === null || tb > ta) ? clone(b) : { ...a };
  // S32: a success from memory on either device counts, whichever card is the newer one
  const pa = time(a.prod), pb = time(b.prod);
  if (pa === null && pb === null) delete out.prod;
  else out.prod = pb === null || (pa !== null && pa >= pb) ? a.prod : b.prod;
  // S43: the same for a word built right from tiles (`bt`); a copy from an older version may have lost it
  const built = Math.max(builtTimes(a), builtTimes(b));
  if (built) out.bt = built; else delete out.bt;
  return out;
}

export function mergeStreak(a, b) {
  const out = { days: Array.isArray(a?.days) ? [...a.days] : [], xp: isObj(a?.xp) ? { ...a.xp } : {} };
  if (Array.isArray(b?.days)) out.days = [...new Set([...out.days, ...b.days])].sort();
  if (isObj(b?.xp)) {
    for (const [d, n] of Object.entries(b.xp)) out.xp[d] = higher(out.xp[d], n);
  }
  // S11 F3: sessions and active seconds per date, S32: reviewed cards; higher per date (only when either side has them)
  for (const k of ['count', 'secs', 'cards']) {
    if (!isObj(a?.[k]) && !isObj(b?.[k])) continue;
    out[k] = isObj(a?.[k]) ? { ...a[k] } : {};
    if (isObj(b?.[k])) for (const [d, n] of Object.entries(b[k])) out[k][d] = higher(out[k][d], n);
  }
  return out;
}

// S11 F2 mistakes: union by id; the entry with the later `at` wins.
export function mergeMistakes(a, b) {
  const out = isObj(a) ? clone(a) : {};
  if (!isObj(b)) return out;
  for (const [id, v] of Object.entries(b)) {
    if (!isObj(v)) continue;
    const mine = out[id];
    const tm = isObj(mine) ? time(mine.at) : null, tv = time(v.at);
    if (!isObj(mine) || (tv !== null && (tm === null || tv > tm))) out[id] = clone(v);
  }
  return out;
}

/**
 * S40: a file cannot say that a mistake was put right, only that the list does not have it. A mistake that only
 * one side lists is dropped when the other side has answered that card since: there it is settled.
 */
export function settledMistakes(merged, a, aCards, b, bCards) {
  const out = { ...merged };
  for (const [id, v] of Object.entries(out)) {
    const inA = isObj(a) && isObj(a[id]), inB = isObj(b) && isObj(b[id]);
    if (inA === inB) continue;
    const other = inA ? bCards : aCards;
    const seen = isObj(other) && isObj(other[id]) ? time(other[id].last) : null, at = time(v.at);
    if (seen !== null && at !== null && seen > at) delete out[id];
  }
  return out;
}

export function mergeReports(a, b) {
  const out = Array.isArray(a) ? a.map((r) => ({ ...r })) : [];
  if (!Array.isArray(b)) return out;
  const byId = new Map(out.map((r) => [r.id, r]));
  for (const r of b) {
    if (!isObj(r) || r.id == null) continue;
    const mine = byId.get(r.id);
    if (!mine) { const c = clone(r); out.push(c); byId.set(c.id, c); continue; }
    mine.sent = !!(mine.sent || r.sent);
    mine.failed = !!((mine.failed || r.failed) && !mine.sent);
  }
  return out;
}

// Game: the higher best score and run count per mode; this device keeps its own mute switch.
export function mergeGame(a, b) {
  const out = isObj(a) ? clone(a) : { best: {}, runs: {}, mute: false };
  if (!isObj(out.best)) out.best = {};
  if (!isObj(out.runs)) out.runs = {};
  if (!isObj(b)) return out;
  for (const k of ['best', 'runs']) {
    if (!isObj(b[k])) continue;
    for (const [mode, n] of Object.entries(b[k])) {
      const v = higher(out[k][mode], n);
      if (v !== undefined && v !== null) out[k][mode] = v;
    }
  }
  return out;
}

// S17 writing: per item, the record with the later last.at wins.
export function mergeWriting(a, b) {
  const out = isObj(a) && isObj(a.items) ? clone(a) : { items: {} };
  if (!isObj(b) || !isObj(b.items)) return out;
  for (const [id, v] of Object.entries(b.items)) {
    if (!isObj(v)) continue;
    const mine = out.items[id];
    const tm = isObj(mine) && isObj(mine.last) ? time(mine.last.at) : null;
    const tv = isObj(v.last) ? time(v.last.at) : null;
    if (!isObj(mine) || (tv !== null && (tm === null || tv > tm))) out.items[id] = clone(v);
  }
  return out;
}

// ---- two open pages (S37 ENG-01) ------------------------------------------------------

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

function pick3(b, m, d, both) {
  if (same(m, d) || same(d, b)) return m;
  if (same(m, b)) return d;
  if (m === undefined) return d;   // removed here, changed there: the change stays
  if (d === undefined) return m;
  return both(b, m, d);
}

function map3(b, m, d, both) {
  const B = isObj(b) ? b : {}, M = isObj(m) ? m : {}, D = isObj(d) ? d : {};
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const out = {};
  for (const k of new Set([...Object.keys(D), ...Object.keys(M)])) {
    const v = pick3(own(B, k), own(M, k), own(D, k), (x, y, z) => both(x, y, z, k));
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const deep = (b, m, d) => (isObj(m) && isObj(d) ? map3(b, m, d, deep) : m);

function add3(b, m, d) {
  const B = num(b) ?? 0, M = num(m), D = num(d);
  return M !== null && D !== null && M >= B && D >= B ? D + M - B : higher(m, d);
}

const counts3 = (b, m, d) => map3(b, m, d, add3);
const lesson3 = (b, m, d) => {
  const out = mergeLesson(m, d);
  if (isObj(out) && isObj(m) && isObj(d)) out.runs = add3(isObj(b) ? b.runs : 0, m.runs, d.runs);
  return out;
};
const one = (fn) => (b, m, d) => fn({ x: m }, { x: d }).x;   // a map rule, for one entry
const writingItem = (b, m, d) => mergeWriting({ items: { x: m } }, { items: { x: d } }).items.x;
const table = (rules) => (b, m, d) => map3(b, m, d, (x, y, z, k) => (rules[k] || deep)(x, y, z));

function days3(b, m, d) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const B = new Set(list(b)), M = new Set(list(m)), D = new Set(list(d));
  return [...new Set([...M, ...D])].filter((x) => (M.has(x) && D.has(x)) || !B.has(x)).sort();
}

const byId = (list) => Object.fromEntries((Array.isArray(list) ? list : []).filter((r) => isObj(r) && r.id != null).map((r) => [r.id, r]));

// S44 B1: the plan of the day is never mixed: of one date the one decided first stays, else the newer date.
// Nothing changed on the disk since it was read (a clock that was put back, for one): then mine is the first.
const day3 = (b, m, d) => (JSON.stringify(b) !== JSON.stringify(d) && isObj(d) && typeof d.date === 'string' && (!isObj(m) || !(m.date > d.date)) ? d : m);

// S46 "Say it tonight": progress.tonight = {id, day, a}, the last answer: the phrase, its day, and 'later' ("Not yet"),
// 'closed' or 'yes'. The newer answer holds; of one day the later one in this list. Never mixed.
const TONIGHT = ['later', 'closed', 'yes'];
export const validTonight = (v) => isObj(v) && typeof v.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.day) && TONIGHT.includes(v.a);
export function mergeTonight(a, b) {
  if (!validTonight(a) || !validTonight(b)) return validTonight(b) ? b : validTonight(a) ? a : null;
  return b.day > a.day || (b.day === a.day && TONIGHT.indexOf(b.a) > TONIGHT.indexOf(a.a)) ? b : a;
}

const RULES = {
  day: day3,
  progress: table({
    lessons: (b, m, d) => map3(b, m, d, lesson3),
    letters: (b, m, d) => map3(b, m, d, (x, y, z) => mergeLetter(y, z)),
    talk: (b, m, d) => map3(b, m, d, one(mergeTalkMap)),
    stars: (b, m, d) => map3(b, m, d, one(mergeStars)),
    tonight: (b, m, d) => mergeTonight(m, d) || undefined,
  }),
  cards: (b, m, d) => map3(b, m, d, (x, y, z) => mergeCard(y, z)),
  streak: table({ days: days3, xp: counts3, count: counts3, secs: counts3, cards: counts3 }),
  mistakes: (b, m, d) => map3(b, m, d, one(mergeMistakes)),
  writing: table({ items: (b, m, d) => map3(b, m, d, writingItem) }),
  game: table({ best: (b, m, d) => map3(b, m, d, (x, y, z) => higher(y, z)), runs: counts3 }),
  reports: (b, m, d) => Object.values(map3(byId(b), byId(m), byId(d), (x, y, z) => mergeReports([y], [z])[0])),
  resume: (b, m, d) => {
    const map = (v) => Object.fromEntries(runsOf(v).map((r) => [r.lessonId, r]));
    return packRuns(Object.values(map3(map(b), map(m), map(d), (x, y, z) => ((time(z.at) ?? 0) > (time(y.at) ?? 0) ? z : y)))
      .sort((x, y) => (time(y.at) ?? 0) - (time(x.at) ?? 0)));
  },
};

export function merge3(key, base, mine, disk) {
  return (RULES[key] || deep)(base, mine, disk);
}

/** What `mine` has that `base` had not: all that stays when another page wiped the data in between. */
export function onlyNew(key, base, mine) {
  if (!isObj(mine) || !isObj(base)) return mine;
  const deepOnes = ['progress', 'streak', 'game', 'writing'].includes(key);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = {};
  for (const [k, v] of Object.entries(mine)) {
    const was = base[k];
    if (key === 'progress' && k === 'tonight') { if (!same(v, was)) out[k] = v; continue; }   // one answer, never a part of it
    if (deepOnes && isObj(v)) {
      out[k] = {};
      for (const [id, x] of Object.entries(v)) {
        const y = isObj(was) ? was[id] : undefined;
        if (!same(x, y)) out[k][id] = key === 'streak' && num(x) !== null && num(y) !== null ? Math.max(0, x - y) : x;
      }
    } else if (deepOnes && Array.isArray(v)) out[k] = v.filter((x) => !(Array.isArray(was) && was.includes(x)));
    else if (!same(v, was)) out[k] = v;
  }
  return out;
}

// ---- half-done runs (S37 ENG-07) ----------------------------------------------------------

export const RUNS_MAX = 5;

/** Every saved run, newest first. The single value of older versions is a list of one. */
export function runsOf(resume) {
  if (!isObj(resume)) return [];
  const { more, ...top } = resume;
  return [top, ...(Array.isArray(more) ? more : [])].filter((r) => isObj(r) && typeof r.lessonId === 'string');
}

/** The stored value for runs in this order: the first (newest) run, as older versions wrote it, and the others under `more`. */
export function packRuns(runs) {
  const list = runs.slice(0, RUNS_MAX);
  if (!list.length) return null;
  const [top, ...more] = list;
  return more.length ? { ...top, more } : top;
}
