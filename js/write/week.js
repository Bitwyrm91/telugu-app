// write/week.js: the learner's own words of this week, for the picture to share (SPECS S36 item 12).
//
//   keepInk(item, units, now?)   a word was written: its ink, one stroke list per syllable (pad units), replaces
//                                the word's older ink; the newest KEEP words stay
//   weekWords(now?) -> [{id, te, en, at, ink}]   written in the last 7 days, newest first, at most SHOW
//   weekTitle(n) -> "Five words this week"
//   drawWeek(words, {title, colors}) -> canvas   1080 x 1350 px: each word in the learner's hand, its English under it
//
// On this device only ('telugu.writeInk'): not in the backup, never sent. The picture leaves the phone only when the
// learner presses Share.

import * as store from '../store.js';
import { compactInk } from './diag.js';

export const KEY = 'writeInk', KEEP = 8, SHOW = 5, FROM = 3;
const WEEK = 7 * 86400000;
const NUM = ['', 'One', 'Two', 'Three', 'Four', 'Five'];

function all() {
  let v = null;
  try { v = store.get(KEY); } catch { v = null; }
  return v && Array.isArray(v.words) ? v.words.filter(x => x && x.id && Array.isArray(x.ink)) : [];
}

export function keepInk(item, units, now = Date.now()) {
  if (!item || !item.word || !Array.isArray(units) || !units.length) return;
  const ink = units.map(u => compactInk(u));
  if (ink.some(u => !u.length)) return;
  const words = [{ id: item.id, te: item.text, en: item.en || '', at: now, ink }, ...all().filter(x => x.id !== item.id)].slice(0, KEEP);
  try { store.set(KEY, { words }); } catch { /* storage banner shows */ }
}

/** `ids`: only these words (a removed family name must not come back in the picture). */
export function weekWords(now = Date.now(), ids = null) {
  return all().filter(x => now - x.at < WEEK && (!ids || ids.has(x.id))).sort((a, b) => b.at - a.at).slice(0, SHOW);
}
export function dropInk(id) {
  try { store.set(KEY, { words: all().filter(x => x.id !== id) }); } catch { /* storage banner shows */ }
}
export const weekTitle = n => `${NUM[Math.min(5, n)] || n} word${n === 1 ? '' : 's'} this week`;

export function drawWeek(words, { title = weekTitle(words.length), colors = {} } = {}) {
  const W = 1080, H = 1350, M = 80;
  const C = { paper: '#FBF6EE', ink: '#1F1A17', soft: '#574C44', line: '#D9CDBE', ...colors };
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = C.paper; g.fillRect(0, 0, W, H);
  g.fillStyle = C.ink; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = '700 60px "Noto Sans", system-ui, sans-serif';
  g.fillText(title, W / 2, 130);
  const top = 180, foot = 90, row = (H - top - foot) / words.length;
  g.lineCap = 'round'; g.lineJoin = 'round';
  words.forEach((w, i) => {
    const y = top + i * row, box = { h: row - 76, w: W - 2 * M };
    // every syllable keeps the size it was written at on the pad's lines; they stand side by side
    const units = w.ink.map(u => {
      const p = u.flat(), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
      return { u, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const gap = 70;
    const wide = units.reduce((s, q) => s + (q.x1 - q.x0), 0) + gap * (units.length - 1);
    const y0 = Math.min(...units.map(q => q.y0)), y1 = Math.max(...units.map(q => q.y1));
    const k = Math.min(box.h / Math.max(60, y1 - y0), box.w / Math.max(60, wide), 0.34);
    let x = (W - wide * k) / 2;
    const oy = y + (box.h - (y1 - y0) * k) / 2 + 10;
    g.strokeStyle = C.ink; g.lineWidth = Math.max(5, 34 * k);
    for (const q of units) {
      for (const s of q.u) {
        g.beginPath();
        s.forEach((p, j) => { const X = x + (p[0] - q.x0) * k, Y = oy + (p[1] - y0) * k; if (j) g.lineTo(X, Y); else g.moveTo(X, Y); });
        if (s.length === 1) g.lineTo(x + (s[0][0] - q.x0) * k + 0.5, oy + (s[0][1] - y0) * k);
        g.stroke();
      }
      x += (q.x1 - q.x0 + gap) * k;
    }
    g.fillStyle = C.soft; g.font = '500 36px "Noto Sans", system-ui, sans-serif';
    g.fillText(w.en, W / 2, y + row - 34, W - 2 * M);
    if (i) { g.strokeStyle = C.line; g.lineWidth = 2; g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke(); }
  });
  g.fillStyle = C.soft; g.font = '400 30px "Noto Sans", system-ui, sans-serif';
  g.fillText('Written by hand, learning Telugu', W / 2, H - 40);
  return c;
}
