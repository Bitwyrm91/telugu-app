// write/samples.js: real handwriting samples for tuning the checker (SPECS S21 item 2). Local only (key
// 'writeSamples', not in the backup export); it leaves the device only through the page's Share / Download /
// Copy buttons. Never read by grading, lesson scores, writing progress or review scheduling: the grader's
// verdict is stored with each sample and never shown.
//
//   KEY · CAP (samples kept) · SET_SIZE · MAX_POINTS (per stroke) · NEG_EVERY (every n-th item: the look-alike step)
//   load() -> {v: 1, pos, set, inSet, samples: [sample]}
//     pos: the next entry of the plan · set: the set being written (1, 2, ...) · inSet: items done in it
//   plan(data, letterIds) -> [{kind, id, text, rival?}]   the session order: write-samples.json items, then its
//     'more' letters (only ids in letterIds)
//   sampleOf(target, timed, {pad, pointer, grader, negative, wrote}) -> sample
//     strokes: each stroke resampled to MAX_POINTS as [x, y, t], t in ms from the sample's first touch
//   wouldDrop(n = SET_SIZE) -> {set, count} | null   the oldest set that n more samples would push out
//   addSample(s) -> {dropped: count}   keeps at most CAP samples: past it the oldest whole set goes
//   advance() · passOver() (an entry this screen cannot show, not counted) · startSet() · setDone(r) · clearAll() (keeps the place in the plan)
//   exportJson() -> {app: 'telugu-writing-samples', version: 1, build, at, total, cap, samples}
//   sample: {id, kind, text, negative?, wrote?, strokes, pad: {w, h, css}, pointer, grader: {ok, why, q, rival}, at, set}

import * as store from '../store.js';
import { APP_BUILD, resample } from './share.js';

export const KEY = 'writeSamples';
export const CAP = 400;
export const SET_SIZE = 20;
export const MAX_POINTS = 64;
export const NEG_EVERY = 5;
export const KINDS = ['letter', 'syllable', 'joined', 'word'];

const blank = () => ({ v: 1, pos: 0, set: 1, inSet: 0, samples: [] });
const nat = (x, d) => (Number.isInteger(x) && x >= 0 ? x : d);

export function load() {
  let v = null;
  try { v = store.get(KEY); } catch { v = null; }
  if (!v || typeof v !== 'object' || !Array.isArray(v.samples)) return blank();
  return { v: 1, pos: nat(v.pos, 0), set: Math.max(1, nat(v.set, 1)), inSet: nat(v.inSet, 0), samples: v.samples };
}

const save = r => { try { store.set(KEY, r); return true; } catch { return false; } };

export function plan(data, letterIds = null) {
  const ok = id => !letterIds || letterIds.has(id);
  const out = [];
  const seen = new Set();
  for (const it of (data && data.items) || []) {
    if (!it || !KINDS.includes(it.kind) || !it.id || seen.has(`${it.kind}:${it.id}`)) continue;
    if ((it.kind === 'letter' || it.kind === 'joined') && !ok(it.id)) continue;
    seen.add(`${it.kind}:${it.id}`);
    out.push({ kind: it.kind, id: String(it.id), text: String(it.text || it.id), ...(it.rival ? { rival: String(it.rival) } : {}) });
  }
  for (const id of (data && data.more) || []) {
    if (!ok(id) || seen.has(`letter:${id}`)) continue;
    seen.add(`letter:${id}`);
    out.push({ kind: 'letter', id, text: id });
  }
  return out;
}

/** One sample record. timed: pad.timed() [{pts, t, at}]; times relative to the first stroke's start. */
export function sampleOf(target, timed, { pad = null, pointer = '', grader = null, negative = false, wrote = null, set = 1 } = {}) {
  const T = (timed || []).filter(s => s && s.pts && s.pts.length);
  const at0 = T.length && Number.isFinite(T[0].at) ? T[0].at : null;
  const strokes = T.map(s => {
    const off = at0 != null && Number.isFinite(s.at) ? s.at - at0 : 0;
    const ts = s.t && s.t.length === s.pts.length ? s.t.map(x => off + x) : s.pts.map(() => off);
    return resample(s.pts, MAX_POINTS, ts);
  }).filter(s => s.length);
  const g = grader || {};
  const rv = g.rival && typeof g.rival === 'object' ? g.rival.text || null : g.rival || null;
  return {
    id: target.id, kind: target.kind, text: target.text,
    ...(negative ? { negative: true, wrote: wrote || target.rival || null } : {}),
    strokes,
    pad: pad ? { w: Math.round(pad.w), h: Math.round(pad.h), css: Math.round(pad.css || 0) } : null,
    pointer: String(pointer || ''),
    grader: { ok: !!g.ok, why: Array.isArray(g.why) ? g.why.join(',') || null : g.why || null, q: Number.isFinite(g.q) ? Math.round(g.q) : null, rival: rv },
    at: new Date().toISOString(), set,
  };
}

export function wouldDrop(n = SET_SIZE, r = load()) {
  if (r.samples.length + n <= CAP || !r.samples.length) return null;
  const set = Math.min(...r.samples.map(s => s.set || 1));
  return { set, count: r.samples.filter(s => (s.set || 1) === set).length };
}

export function addSample(s) {
  const r = load();
  r.samples.push(s);
  let dropped = 0;
  while (r.samples.length > CAP) {
    const set = Math.min(...r.samples.map(x => x.set || 1));
    const keep = r.samples.filter(x => (x.set || 1) !== set);
    if (!keep.length) { dropped += r.samples.length - CAP; r.samples = r.samples.slice(-CAP); break; }
    dropped += r.samples.length - keep.length;
    r.samples = keep;
  }
  save(r);
  return { dropped };
}

/** One plan item done (written or skipped). */
export function advance() {
  const r = load();
  r.pos += 1; r.inSet += 1;
  save(r);
  return r;
}

/** A plan entry that cannot be written on this screen: passed over, not counted in the set. */
export function passOver() {
  const r = load();
  r.pos += 1;
  save(r);
  return r;
}

/** A fresh set (after the last one was finished or stopped). */
export function startSet() {
  const r = load();
  if (r.inSet > 0) { r.set += 1; r.inSet = 0; save(r); }
  return r;
}

export const setDone = r => r.inSet >= SET_SIZE;

export function clearAll() {
  const r = load();
  save({ ...blank(), pos: r.pos, set: r.set + (r.inSet ? 1 : 0) });
}

export function exportJson() {
  const r = load();
  return { app: 'telugu-writing-samples', version: 1, build: APP_BUILD, at: new Date().toISOString(),
    total: r.samples.length, cap: CAP, samples: r.samples };
}
