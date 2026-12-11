// write/review.js: the stroke-order review by a native writer (SPECS S21 item 1). Local only (key
// 'strokeReview', not in the backup export); it leaves the device only through the page's Share / Download /
// Copy buttons. Never read by grading, lesson scores or review scheduling.
//
//   KEY · VERDICTS ('right' | 'wrong' | 'unsure')
//   load() -> {v: 1, pos, items: {id: {verdict, note, strokes, at}}}
//   setVerdict(id, verdict, {note, strokes, frame}) · clearVerdict(id) · setPos(i)
//     strokes: the reviewer's drawing; frame 'strokes' = strokes.json's own box units (the usual), 'pad' = the pad's
//   isChecked(id) -> bool   "Looks right" was given on this device
//   exportJson(ids?) -> {app, version, build, at, total, items: [{id, verdict, note, strokes, frame?}]}

import * as store from '../store.js';
import { APP_BUILD, resample } from './share.js';

export const KEY = 'strokeReview';
export const VERDICTS = ['right', 'wrong', 'unsure'];
export const MAX_POINTS = 48;
export const NOTE_MAX = 500;

const blank = () => ({ v: 1, pos: 0, items: {} });

export function load() {
  let v = null;
  try { v = store.get(KEY); } catch { v = null; }
  if (!v || typeof v !== 'object' || typeof v.items !== 'object' || !v.items) return blank();
  return { v: 1, pos: Number.isInteger(v.pos) && v.pos >= 0 ? v.pos : 0, items: v.items };
}

const save = r => { try { store.set(KEY, r); } catch { /* storage full: the banner says so */ } };

export function setPos(i) {
  const r = load();
  if (r.pos !== i) { r.pos = i; save(r); }
}

/** Strokes in box units -> at most MAX_POINTS points each, integers; empty strokes dropped. */
export function compact(strokes) {
  return (strokes || []).map(s => resample(s, MAX_POINTS)).filter(s => s.length);
}

export function setVerdict(id, verdict, { note = '', strokes = null, frame = 'strokes' } = {}) {
  if (!VERDICTS.includes(verdict)) return;
  const r = load();
  const old = r.items[id] || {};
  const item = { verdict, at: new Date().toISOString() };
  if (verdict === 'wrong') {
    const n = String(note ?? old.note ?? '').slice(0, NOTE_MAX).trim();
    if (n) item.note = n;
    const st = strokes ? compact(strokes) : old.strokes || [];
    if (st.length) { item.strokes = st; item.frame = strokes ? (frame === 'pad' ? 'pad' : 'strokes') : old.frame || 'strokes'; }
  }
  r.items[id] = item;
  save(r);
}

export function clearVerdict(id) {
  const r = load();
  if (r.items[id]) { delete r.items[id]; save(r); }
}

export const verdictOf = id => (load().items[id] || {}).verdict || null;
export const isChecked = id => { try { return verdictOf(id) === 'right'; } catch { return false; } };

export function exportJson(ids = null) {
  const r = load();
  const order = ids || Object.keys(r.items);
  const items = order.filter(id => r.items[id]).map(id => {
    const x = r.items[id];
    const o = { id, verdict: x.verdict, note: x.note || '', strokes: x.strokes || [] };
    if (o.strokes.length) o.frame = x.frame || 'strokes';
    return o;
  });
  return { app: 'telugu-stroke-review', version: 1, build: APP_BUILD, at: new Date().toISOString(),
    total: ids ? ids.length : items.length, items };
}
