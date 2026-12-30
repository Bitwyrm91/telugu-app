// write/pad.js: the ink pad (SPECS S17 "Feel", S18 "Pad").
//
//   mountPad(root, {text, carrier, modelAlpha, guides, label, layout, cellMarks, onPenDown, onPenUp}) -> pad
//     text        the target text (placement and the model layer)
//     carrier     the carrier glyph of a sign (drawn as grey pre-ink, always)
//     modelAlpha  model shown when > 0 (0 = none; S25: drawn opaque in --wl-trace or as a dotted outline);
//     modelStyle 'fill' | 'outline'; pad.setModel(a, style) changes them
//     layout      a word box (write/word.js wordLayout): {w, h, base, head, mid, cells: [{text, x, size, x0, x1}]}
//                 default: one letter in a 1000 x 1000 box at placement(text)
//   pad.strokes() -> [[x, y], ...][] in box units · pad.timed() -> [{pts, t, at}] (t: ms from the stroke's start;
//     at: the stroke's start on the event clock, null for test ink) · pad.pointer() · pad.size() -> {w, h, css} (S21)
//   pad.undo() · pad.clear() · pad.inkLength() · pad.count()
//   pad.mark(res) draws a failed grade (S25 D2): missing parts as a thick dashed line along the model, extra ink in
//     a ring of short dashes, the look-alike spot (res.spot) as a double ring, res.cell tinted. The ink is never
//     painted over or recoloured (D1). pad.unmark()
//   pad.compare(fits | null) draws the model as a hollow dotted outline UNDER the ink, aligned as graded
//   pad.setModel(alpha, style?) the model layer: 'fill' (Trace, Show me) or 'outline' (Fade); pad.model() -> style | null;
//     el[data-model] = fill | outline | none
//     fits: [{text, size, x, base, s, ox, oy}]: the text at its own placement, then p -> [ox + s x, oy + s y]
//   pad.setHint([x, y] | null) a start ring · pad.replay(model?, {only}) -> Promise (the learner's strokes, timed; only: the model's strokes alone)
//   pad.destroy()
//   Test hook on the element: el.__pad = {add(strokes), pl, layout, drawn()} draws strokes without a pointer.
//   S20 review: every compare model is kept inside the pad (fitInside); missing-part marks and the look-alike
//   spot (res.spot, pad box, drawn in the --close ring colours) follow it.
//
// Drawing: the guides, model and marks live on an offscreen layer that is rebuilt only when they change;
// committed ink is kept on a second offscreen layer; a pointer move appends only the new segments of the
// live stroke to that layer, and the screen is one copy of it plus the predicted tail.
// Pointers (S19): the first pointer down owns the stroke; a second pointer that comes down while a stroke is
// being written is ignored (a resting finger, a second hand); once a pen has been seen, touch pointers are
// ignored (palm), and so is any touch with a large contact (PALM_PX). A pen that hovers (no buttons down)
// never draws. Pointer capture keeps the stroke when the finger leaves the box: points outside are skipped
// and the stroke goes on where it comes back in. While a stroke is down the page gets the class
// is-writing (no selection, no pull-to-refresh: write.css).
// pad.settle() (S19): after a pass the ink turns the pass colour (--wl-pass-ink) (a short pulse unless reduced motion).

import { BOX } from './shape.js';
import { placement, FAMILY, inkBox } from './glyph.js';
import * as wsound from './sounds.js';

export const BASE_W = 44;
export const SPOT_TIGHT_PAD = 26;   // S21 item 3: pad units around a subscript's own bounds
/** S21 item 3: a rounded box path (no ctx.roundRect on older Safari). */
export function roundRect(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
const PALM_PX = 60;      // a touch contact wider or taller than this (CSS px) is a palm, not a finger
const OUT = 30;          // box units past the edge before a point counts as outside
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fontStr = size => `${size}px "${FAMILY}"`;

function cssVar(el, name, fb) {
  try { return getComputedStyle(el).getPropertyValue(name).trim() || fb; } catch { return fb; }
}
function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** S20 review: keeps a compare fit's model inside the pad. A fit draws its text (letter units) at pad point
 *  [ox + s x, oy + s y]; aligned to large or offset ink it can run past the pad. The model is never drawn
 *  larger than FIT_MAX times its guide (layout) size, and its box stays m inside the pad (room for the
 *  missing-part bands drawn along it; less where the guide itself is closer to the edge): scaled down
 *  about its centre (never up) and moved in.
 *  -> { fit, box0: the model's pad box as given, box: as drawn, T: pad point -> pad point (the same move, so
 *  marks on the model follow it) } */
export const FIT_MAX = 1;   // the guide's own size: a word cell's guide already fills the pad's height
export function fitInside(f, W, H, m = 56) {
  const b = inkBox({ x: f.x, base: f.base, size: f.size }, f.text);
  const mx = Math.max(0, Math.min(m, b[0], W - b[2])), my = Math.max(0, Math.min(m, b[1], H - b[3]));   // never tighter than the guide
  const box0 = [f.ox + f.s * b[0], f.oy + f.s * b[1], f.ox + f.s * b[2], f.oy + f.s * b[3]];
  const bw = Math.max(1, box0[2] - box0[0]), bh = Math.max(1, box0[3] - box0[1]);
  const a = Math.min(1, FIT_MAX / Math.max(1e-6, f.s), (W - 2 * mx) / bw, (H - 2 * my) / bh);
  const cx = (box0[0] + box0[2]) / 2, cy = (box0[1] + box0[3]) / 2;
  const hw = (a * bw) / 2, hh = (a * bh) / 2;
  const nx = clamp(cx, mx + hw, W - mx - hw), ny = clamp(cy, my + hh, H - my - hh);
  const T = p => [nx + a * (p[0] - cx), ny + a * (p[1] - cy)];
  const box = [nx - hw, ny - hh, nx + hw, ny + hh];
  if (a === 1 && Math.abs(nx - cx) < 1e-6 && Math.abs(ny - cy) < 1e-6) return { fit: f, box0, box, T: p => p };
  return { fit: { ...f, s: a * f.s, ox: nx + a * (f.ox - cx), oy: ny + a * (f.oy - cy) }, box0, box, T };
}

/** The default layout: one letter in the 1000 box. */
export function letterLayout(text) {
  const pl = placement(text || 'అ');
  return { w: BOX, h: BOX, base: pl.base, head: pl.head, mid: pl.mid, pl,
    cells: [{ text: pl.text, x: pl.x, size: pl.size, x0: 0, x1: BOX }] };
}

/** Draws one ink stroke (quadratic curves through midpoints, each piece its own width) from piece i0. */
function inkPieces(ctx, k, pts, ws, from = 1, to = pts.length - 1) {
  if (pts.length === 1) {
    ctx.beginPath(); ctx.arc(pts[0][0] * k, pts[0][1] * k, (ws[0] * k) / 2, 0, Math.PI * 2); ctx.fill();
    return;
  }
  for (let i = Math.max(1, from); i <= to; i++) {
    const prev = i === 1 ? pts[0] : [(pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2];
    const mid = i < pts.length - 1 ? [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2] : pts[i];
    ctx.beginPath();
    ctx.lineWidth = ws[i] * k;
    ctx.moveTo(prev[0] * k, prev[1] * k);
    ctx.quadraticCurveTo(pts[i][0] * k, pts[i][1] * k, mid[0] * k, mid[1] * k);
    ctx.stroke();
  }
}
function inkStyle(ctx, color) {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
}

export function mountPad(root, opts = {}) {
  const el = document.createElement('div');
  el.className = 'wpad';
  el.setAttribute('data-pad', '');
  const L = opts.layout || letterLayout(opts.text);
  const W = L.w, H = L.h;
  if (W !== H) { el.style.aspectRatio = `${W} / ${H}`; el.dataset.wide = ''; }
  const cv = document.createElement('canvas');
  cv.className = 'wpad-canvas';
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', opts.label || 'Writing box');
  cv.tabIndex = -1;   // S25 D6: focus can return to the pad (not a tab stop)
  el.append(cv);
  el.dataset.model = (opts.modelAlpha || 0) > 0 ? (opts.modelStyle || 'fill') : 'none';
  // test hooks (S25 A6): the model text and the carrier layer (none for a sign: the whole syllable is the model)
  if (opts.text) el.dataset.text = opts.text;
  if (opts.carrier) el.dataset.carrier = opts.carrier;
  root.append(el);
  const ctx = cv.getContext('2d');
  const bg = document.createElement('canvas'), bgx = bg.getContext('2d');      // guides, model, marks
  const ink = document.createElement('canvas'), inkx = ink.getContext('2d');   // bg + committed ink + live

  let modelAlpha = opts.modelAlpha || 0;
  let modelStyle = opts.modelStyle || 'fill';   // S25: 'fill' (Trace, Show me) | 'outline' (Fade)
  let strokes = [];        // [{pts: [[x,y]...], w: [..], t: [..]}]
  let live = null;         // the stroke being drawn {id, pts, w, t, owned, moved, drawn}
  let tail = [];           // predicted points (display only)
  let marks = null;        // {res}
  let fits = null;         // compare overlay
  let spotDrawn = null;    // the look-alike spot ring as last drawn (pad box)
  let hint = null;         // start ring [x, y]
  let penSeen = false, settled = false;
  let bgDirty = true, inkDirty = true, raf = 0, alive = true, replaying = null;
  let k = 1, dpr = 1, cssW = 0;
  let C = null;

  // S25 D2 / D5: writing-scoped colours (write.css, light and dark): guides, model and marks each 3:1 or more
  // against the pad, the marks and the model also against the ink
  function colors() {
    C = {
      ink: cssVar(el, '--ink', '#1F1A17'), line: cssVar(el, '--wl-guide', '#8C7F70'), border: cssVar(el, '--wl-base', '#574C44'),
      wrong: cssVar(el, '--wl-missing', '#D33A2C'), extra: cssVar(el, '--wl-extra', '#D33A2C'), wrongBg: cssVar(el, '--wrong-bg', 'rgba(168,35,28,0.08)'),
      primary: cssVar(el, '--primary', '#0B6B63'), carrier: cssVar(el, '--ink-2', '#574C44'), accent: cssVar(el, '--wl-pass-ink', '#1B6E36'),
      close: cssVar(el, '--wl-spot', '#A86B00'), closeBg: cssVar(el, '--surface', '#FFFFFF'),
      model: cssVar(el, '--wl-model', '#1A8278'), trace: cssVar(el, '--wl-trace', '#9A8F84'),
    };
  }

  function resize() {
    const r = cv.getBoundingClientRect();
    const s = Math.max(1, Math.round(r.width));
    dpr = Math.min(3, window.devicePixelRatio || 1);
    const pw = Math.round(s * dpr), ph = Math.round((s * H / W) * dpr);
    if (s === cssW && cv.width === pw && cv.height === ph) return;
    cssW = s;
    for (const c of [cv, bg, ink]) { c.width = pw; c.height = ph; }
    k = pw / W;
    bgDirty = true; inkDirty = true; schedule();
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(cv); else window.addEventListener('resize', resize);
  // the theme can change under an open pad: new colours on the next paint
  const mq = (() => { try { return window.matchMedia('(prefers-color-scheme: dark)'); } catch { return null; } })();
  const onScheme = () => { C = null; bgDirty = true; inkDirty = true; schedule(); };
  if (mq && mq.addEventListener) mq.addEventListener('change', onScheme);

  function schedule() { if (!raf && alive) raf = requestAnimationFrame(paint); }

  // the model: 'fill' (Trace, Show me: solid, 3:1 on the pad) or 'outline' (Fade, Compare: a hollow dotted outline)
  function drawModel(c, alpha, color, style = modelStyle) {
    c.save(); c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    for (const cell of L.cells) {
      c.font = fontStr(cell.size * k);
      if (style === 'outline') outlineText(c, cell.text, cell.x * k, L.base * k);
      // S25 D5: the fill is opaque in its own colour (3:1 on the pad, the ink 4:1 on it); alpha only switches it on
      else { c.fillStyle = color; c.fillText(cell.text, cell.x * k, L.base * k); }
    }
    c.restore();
  }
  function outlineText(c, text, x, y) {
    c.save();
    c.strokeStyle = C.model; c.lineWidth = Math.max(1.5, 7 * k); c.lineCap = 'round'; c.lineJoin = 'round';
    c.setLineDash([0.1, 15 * k]);
    c.strokeText(text, x, y);
    c.restore();
  }

  function paintBg() {
    const c = bgx;
    c.clearRect(0, 0, bg.width, bg.height);
    if (marks && marks.res && Number.isInteger(marks.res.cell) && L.cells[marks.res.cell]) {
      const cell = L.cells[marks.res.cell];
      c.save(); c.fillStyle = C.wrongBg; c.globalAlpha = 0.9;
      c.fillRect(cell.x0 * k, 0, (cell.x1 - cell.x0) * k, H * k); c.restore();
    }
    if (opts.guides !== false) {
      c.save();
      c.strokeStyle = C.line; c.lineWidth = Math.max(1.5, 4 * k);
      const ln = (y, dash) => { c.setLineDash(dash.map(d => d * k)); c.beginPath(); c.moveTo(40 * k, y * k); c.lineTo((W - 40) * k, y * k); c.stroke(); };
      ln(L.head, [24, 18]); ln(L.mid, [4, 22]);
      c.strokeStyle = C.border; ln(L.base, []);
      c.restore();
    }
    if (opts.cellMarks && L.cells.length > 1) {   // one faint marker per akshara: a dotted divider between cells
      c.save(); c.strokeStyle = C.line; c.lineWidth = Math.max(1, 3 * k); c.setLineDash([6 * k, 16 * k]);
      for (const cell of L.cells.slice(1)) {
        c.beginPath(); c.moveTo(cell.x0 * k, (L.head - 140) * k); c.lineTo(cell.x0 * k, (L.base + 140) * k); c.stroke();
      }
      c.restore();
    }
    if (opts.carrier) {
      c.save(); c.globalAlpha = 0.45; c.fillStyle = C.carrier; c.font = fontStr(L.cells[0].size * k);
      c.fillText(opts.carrier, L.cells[0].x * k, L.base * k); c.restore();
    }
    // S25 D1: the model (Compare, after a fail) is a hollow dotted outline under the ink, aligned as graded
    if (fits) {
      c.save(); c.textBaseline = 'alphabetic'; c.textAlign = 'left';
      for (const { fit: f } of fits) {
        c.setTransform(k * f.s, 0, 0, k * f.s, k * f.ox, k * f.oy);
        c.font = fontStr(f.size);
        c.strokeStyle = C.model; c.lineWidth = 7 / f.s; c.lineCap = 'round'; c.lineJoin = 'round';
        c.setLineDash([0.1, 15 / f.s]);
        c.strokeText(f.text, f.x, f.base);
      }
      c.restore();
    } else if (modelAlpha > 0) drawModel(c, modelAlpha, C.trace);
    if (hint && !marks) {
      c.save();
      c.strokeStyle = C.primary; c.fillStyle = C.primary; c.lineWidth = 8 * k;
      c.beginPath(); c.arc(hint[0] * k, hint[1] * k, 34 * k, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(hint[0] * k, hint[1] * k, 11 * k, 0, Math.PI * 2); c.fill();
      c.restore();
    }
    bgDirty = false;
  }

  // the marks of a failed check, over the ink (they never cover it: thin lines, no fills)
  function drawMarks(c) {
    if (!(marks && marks.res)) return;
    const path = run => {
      c.beginPath();
      run.forEach((p, i) => (i ? c.lineTo(p[0] * k, p[1] * k) : c.moveTo(p[0] * k, p[1] * k)));
      if (run.length === 1) c.lineTo(run[0][0] * k + 0.1, run[0][1] * k);
    };
    // S25 D2: a missing part is a thick dashed line along the model there
    const missing = (marks.res.missing || []).map(run => run.map(follow(run)));   // on the model as drawn (fitInside)
    c.save();
    c.strokeStyle = C.wrong; c.lineCap = 'butt'; c.lineJoin = 'round';
    c.lineWidth = 14 * k; c.setLineDash([28 * k, 16 * k]);
    for (const run of missing) { path(run); c.stroke(); }
    c.restore();
  }

  function overlays(c) {
    drawMarks(c);
    if (marks && marks.res) {
      // S25 D2: extra ink: a ring of short dashes
      c.save();
      c.strokeStyle = C.extra; c.lineWidth = 7 * k; c.setLineDash([8 * k, 9 * k]); c.lineCap = 'butt';
      // with a look-alike spot the spot names the difference: no second, red ring on the same cell
      for (const run of marks.res.spot ? [] : marks.res.extra || []) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of run) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const rx = Math.max(56, (x1 - x0) / 2 + 40), ry = Math.max(56, (y1 - y0) / 2 + 40);
        c.beginPath(); c.ellipse(cx * k, cy * k, rx * k, ry * k, 0, 0, Math.PI * 2); c.stroke();
      }
      c.restore();
      // S20 review: the place where the look-alike differs, ringed in the "How they differ" panel's colours
      const sp = marks.res.spot;
      if (sp) {
        const T = follow([[(sp[0] + sp[2]) / 2, (sp[1] + sp[3]) / 2]]);
        const a = T([sp[0], sp[1]]), b = T([sp[2], sp[3]]);
        const tight = !!marks.res.spotTight;   // S21 item 3: a subscript's own bounds, a small rounded box
        const R = tight ? SPOT_TIGHT_PAD : Math.max(60, 0.06 * Math.min(W, H) + 30);
        const E = 12;   // the ring stays inside the pad
        const rx = Math.min(Math.abs(b[0] - a[0]) / 2 + R, W / 2 - E), ry = Math.min(Math.abs(b[1] - a[1]) / 2 + R, H / 2 - E);
        const cx = clamp((a[0] + b[0]) / 2, rx + E, W - rx - E), cy = clamp((a[1] + b[1]) / 2, ry + E, H - ry - E);
        spotDrawn = [cx - rx, cy - ry, cx + rx, cy + ry];
        // S25 D2: the look-alike spot is a double ring (two solid lines, no fill: the ink under it stays as written)
        c.save();
        c.strokeStyle = C.close; c.lineWidth = 6 * k;
        for (const g of [0, 20]) {
          c.beginPath();
          if (tight) roundRect(c, (cx - rx + g) * k, (cy - ry + g) * k, (2 * rx - 2 * g) * k, (2 * ry - 2 * g) * k, Math.max(8, 40 - g) * k);
          else c.ellipse(cx * k, cy * k, Math.max(8, rx - g) * k, Math.max(8, ry - g) * k, 0, 0, Math.PI * 2);
          c.stroke();
        }
        c.restore();
      }
    }
  }

  // S44 A3: marks.demo = {pts, n}: one stroke of the letter drawn on the pad after a wrong try, with its number, over the
  // learner's ink; it stays until the marks go. Reduced motion: whole at once
  function drawDemo(c) {
    const d = marks && marks.demo;
    if (!d) return false;
    const m = d.at || (d.at = placeDemo(d.pts)), len = m.reduce((a, p, i) => a + (i ? dist(m[i - 1], p) : 0), 0);
    if (d.t0 === undefined) d.t0 = reducedMotion() ? -Infinity : performance.now() + 250;
    const upTo = (performance.now() - d.t0) * 0.6;
    let acc = 0, n = 0;
    while (n < m.length && (acc += n ? dist(m[n - 1], m[n]) : 0) <= upTo) n++;
    c.save();
    c.strokeStyle = C.closeBg; c.lineCap = c.lineJoin = 'round';
    if (n) {
      c.lineWidth = 34 * k; c.beginPath(); m.slice(0, n).forEach((p, i) => (i ? c.lineTo(p[0] * k, p[1] * k) : c.moveTo(p[0] * k, p[1] * k)));
      if (n === 1) c.lineTo(m[0][0] * k + 0.1, m[0][1] * k);
      c.stroke();
      c.strokeStyle = C.primary; c.lineWidth = 22 * k; c.stroke();
    }
    // the number, just before the start, in the size of the text around the pad
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, r = Math.min(24, 0.75 * rem) * W / cssW;
    const q = m[Math.min(m.length - 1, m.findIndex(p => dist(p, m[0]) > 24) + 1 || m.length - 1)], g = dist(q, m[0]) || 1;
    const x = clamp(m[0][0] - (q[0] - m[0][0]) / g * (r + 14), r + 8, W - r - 8), y = clamp(m[0][1] - (q[1] - m[0][1]) / g * (r + 14), r + 8, H - r - 8);
    c.beginPath(); c.arc(x * k, y * k, r * k, 0, Math.PI * 2); c.fillStyle = C.primary; c.fill();
    c.lineWidth = 5 * k; c.strokeStyle = C.closeBg; c.stroke();
    c.fillStyle = C.closeBg; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.font = `700 ${1.25 * r * k}px "Noto Sans", sans-serif`;
    c.fillText(String(d.n), x * k, (y + 0.45 * r) * k);
    c.restore();
    return n < m.length;
  }
  // it stands on the model as drawn, moved inside the pad when the ink lies at its edge
  function placeDemo(pts) {
    const m = pts.map(follow(pts)), xs = m.map(p => p[0]), ys = m.map(p => p[1]), E = 24;
    const by = (lo, hi, max) => (hi - lo > max - 2 * E ? 0 : Math.max(0, E - lo) - Math.max(0, hi - max + E));
    const dx = by(Math.min(...xs), Math.max(...xs), W), dy = by(Math.min(...ys), Math.max(...ys), H);
    return m.map(p => [p[0] + dx, p[1] + dy]);
  }

  // the move a model mark follows: the kept fit whose given box holds the run's centre (one fit: that one)
  function follow(run) {
    if (!fits || !run.length) return p => p;
    if (fits.length === 1) return fits[0].T;
    const x = run.reduce((s, p) => s + p[0], 0) / run.length, y = run.reduce((s, p) => s + p[1], 0) / run.length;
    let best = fits[0], bd = Infinity;
    for (const f of fits) {
      const b = f.box0;
      const d = Math.max(b[0] - x, 0, x - b[2]) + Math.max(b[1] - y, 0, y - b[3]);
      if (d < bd) { bd = d; best = f; }
    }
    return best.T;
  }

  // the committed layer: bg, every stroke, the overlays; then the live stroke so far
  function paintInk() {
    inkx.clearRect(0, 0, ink.width, ink.height);
    inkx.drawImage(bg, 0, 0);
    // S25 D1: the ink is never recoloured after a fail; after a pass it turns the pass colour (3:1 or more)
    inkStyle(inkx, settled ? C.accent : C.ink);
    for (const s of strokes) inkPieces(inkx, k, s.pts, s.w);
    overlays(inkx);
    if (live && live.owned) live.drawn = 0;
    inkDirty = false;
  }

  function paint() {
    raf = 0;
    if (!alive || replaying) return;
    if (!C) colors();
    if (bgDirty) { paintBg(); inkDirty = true; }
    if (inkDirty) paintInk();
    // the live stroke: only the pieces not yet on the ink layer (the last piece waits for the next point)
    if (live && live.owned && !cancelled) {
      inkStyle(inkx, C.ink);
      const n = live.pts.length;
      if (n === 1 && !live.drawn) { inkPieces(inkx, k, live.pts, live.w); live.drawn = 0; }
      else if (n - 2 > live.drawn) { inkPieces(inkx, k, live.pts, live.w, live.drawn + 1, n - 2); live.drawn = n - 2; }
    }
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(ink, 0, 0);
    if (drawDemo(ctx)) schedule();
    if (live && live.owned && !cancelled && live.pts.length > 1) {
      // the last piece and the predicted tail: screen only
      const n = live.pts.length;
      const from = [(live.pts[n - 2][0] + live.pts[n - 1][0]) / 2, (live.pts[n - 2][1] + live.pts[n - 1][1]) / 2];
      const lw = live.w[n - 1];
      inkStyle(ctx, C.ink);
      ctx.lineWidth = lw * k;
      ctx.beginPath(); ctx.moveTo(from[0] * k, from[1] * k); ctx.lineTo(live.pts[n - 1][0] * k, live.pts[n - 1][1] * k); ctx.stroke();
      if (tail.length) {
        ctx.save(); ctx.globalAlpha = 0.35;
        inkPieces(ctx, k, [live.pts[n - 1], ...tail], [lw, ...tail.map(() => lw)]);
        ctx.restore();
      }
    }
  }

  const rawBox = e => {
    const r = cv.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const toBox = e => { const q = rawBox(e); return [clamp(q[0], 0, W), clamp(q[1], 0, H)]; };
  const outside = q => q[0] < -OUT || q[1] < -OUT || q[0] > W + OUT || q[1] > H + OUT;
  // width: the reported pressure when there is one (pens, some touch screens); otherwise constant but for a
  // slight thinning at speed. Display only: the grader sees the points.
  function widthFor(e, p, q, dt) {
    if (e.pointerType !== 'mouse' && e.pressure > 0 && e.pressure !== 0.5 && e.pressure !== 1) return BASE_W * clamp(0.55 + 0.7 * e.pressure, 0.6, 1.15);
    const v = q ? dist(p, q) / Math.max(1, dt) : 0;   // units per ms
    return BASE_W * clamp(1.15 - 0.22 * v, 0.6, 1.15);
  }

  const REST_PX = 8, CANCEL_KEEP = 60;   // CSS px a resting finger may wobble; units of ink a cancelled stroke keeps from
  const travel = p => p.moved * cv.getBoundingClientRect().width / W;
  const ptrs = new Map();
  let lastPointer = '';   // S21: the pointer type of the last kept stroke (writing samples)
  let cancelled = false;
  function onDown(e) {
    if (replaying) return;
    if (opts.disabled && opts.disabled()) return;
    if (e.button !== undefined && e.button > 0) return;
    if (e.pointerType === 'pen') penSeen = true;
    if (penSeen && e.pointerType === 'touch') return;   // palm on the screen while a pen writes
    if (e.pointerType === 'touch' && (e.width > PALM_PX || e.height > PALM_PX)) return;   // a large contact: palm
    // S36 item 7 (WRT-10): a second touch while a stroke is down waits; it gets the pad only if it moves and the first
    // one has been resting. A stroke that is being drawn goes on.
    const second = !!live;
    if (second && travel(live) >= REST_PX) return;
    e.preventDefault();
    wsound.unlock();
    if (settled) { settled = false; el.removeAttribute('data-settled'); inkDirty = true; }
    document.documentElement.classList.add('is-writing');
    try { cv.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    cancelled = false;
    const p = toBox(e);
    ptrs.set(e.pointerId, { id: e.pointerId, pts: [p], w: [widthFor(e, p, null, 0)], t: [0], t0: e.timeStamp, tl: e.timeStamp,
      moved: 0, owned: false, drawn: 0, waits: second });
    if (second) return;
    if (typeof opts.onPenDown === 'function') opts.onPenDown();
    if (!live && ptrs.size === 1) { live = ptrs.get(e.pointerId); live.owned = true; live.drawn = 0; schedule(); }
  }
  function onMove(e) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;   // hover (pen or mouse with nothing down) never draws
    if (e.pointerType === 'pen' && e.buttons === 0) return;
    e.preventDefault();
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of (evs.length ? evs : [e])) {
      const raw = rawBox(ev);
      if (outside(raw)) { p.out = true; continue; }   // off the box: skipped; the stroke goes on when it is back
      const q = [clamp(raw[0], 0, W), clamp(raw[1], 0, H)];
      p.out = false;
      const last = p.pts[p.pts.length - 1];
      const d = dist(last, q);
      if (d < 1.5) continue;
      p.moved += d;
      const wRaw = widthFor(ev, q, last, ev.timeStamp - p.tl);
      p.tl = ev.timeStamp;
      p.w.push(p.w[p.w.length - 1] * 0.7 + wRaw * 0.3);
      p.pts.push(q);
      p.t.push(Math.max(0, ev.timeStamp - p.t0));
    }
    if (p.waits) {
      if (!live) { ptrs.delete(e.pointerId); return; }           // the first finger wrote and left: this one was the resting one
      if (travel(live) >= REST_PX) { ptrs.delete(e.pointerId); return; }
      if (travel(p) < REST_PX) return;
      ptrs.delete(live.id);   // its ink (a blot) goes
      live = p; p.waits = false; p.owned = true; inkDirty = true;
      if (typeof opts.onResting === 'function') opts.onResting();
    }
    if (cancelled) { schedule(); return; }
    const pr = typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents() : [];
    tail = live && live.id === e.pointerId && !p.out ? pr.slice(0, 3).map(toBox) : [];
    schedule();
  }
  function onUp(e) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    ptrs.delete(e.pointerId);
    if (!ptrs.size) document.documentElement.classList.remove('is-writing');
    if (!live || live.id !== e.pointerId) return;
    const d = live;
    live = null; tail = [];
    // a stroke the phone cut short (a notification, a gesture) is still ink the learner made: only a blot goes
    if (cancelled || (e.type === 'pointercancel' && d.moved < CANCEL_KEEP)) { inkDirty = true; schedule(); return; }
    strokes.push({ pts: d.pts, w: d.w, t: d.t, at: d.t0 });
    lastPointer = e.pointerType || lastPointer;
    // finish the stroke on the ink layer: its last piece (or all of it if the layer was rebuilt meanwhile)
    if (!inkDirty && !bgDirty && C) { inkStyle(inkx, C.ink); inkPieces(inkx, k, d.pts, d.w, d.drawn + 1); }
    else inkDirty = true;
    schedule();
    if (typeof opts.onPenUp === 'function') opts.onPenUp();
  }
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  const noTouch = e => e.preventDefault();
  cv.addEventListener('touchstart', noTouch, { passive: false });

  const redrawAll = () => { bgDirty = true; schedule(); };
  const unsettle = () => { if (settled) { settled = false; el.removeAttribute('data-settled'); } };
  // S20 review: each fit kept inside the pad (fitInside); marks on the model follow the same move
  const setFits = f => { fits = f && f.length ? f.map(x => fitInside(x, W, H)) : null; el.toggleAttribute('data-compare', !!fits); };

  // ---- replay: the learner's own strokes, at their speed, over the model's demo when given ----
  // (only: S25 G5 "Show me": the model's strokes alone, drawn solid one after another, no learner ink)
  function replay(model = null, { only = false } = {}) {
    if ((!strokes.length && !only) || replaying || (only && !(model && model.length))) return Promise.resolve(false);
    if (!C) colors();
    if (bgDirty) paintBg();
    const reduce = reducedMotion();
    const GAP = 600, PEN = 0.6;   // ms cap between strokes; model demo speed in units per ms
    // a timeline: [{pts, w, t: [abs ms], color, alpha}]
    const tl = [];
    let at = 0;
    for (const s of only ? [] : strokes) {
      const ts = s.t && s.t.length === s.pts.length ? s.t : s.pts.map((p, i) => (i ? null : 0));
      if (ts.includes(null)) {   // test ink: no times; a steady hand speed
        let acc = 0;
        for (let i = 0; i < s.pts.length; i++) { if (i) acc += dist(s.pts[i - 1], s.pts[i]) / PEN; ts[i] = acc; }
      }
      const dur = reduce ? 0 : ts[ts.length - 1];
      tl.push({ pts: s.pts, w: s.w, t: ts.map(x => at + (reduce ? 0 : x)), color: C.ink, alpha: 1 });
      at += dur + (reduce ? 400 : Math.min(GAP, 250));
    }
    const mine = at;
    if (model && model.length) {
      let mt = 0;
      for (const pts of model) {
        let acc = 0;
        const ts = pts.map((p, i) => { if (i) acc += dist(pts[i - 1], p) / PEN; return mt + (reduce ? 0 : acc); });
        tl.push({ pts, w: pts.map(() => BASE_W * (only ? 1.2 : 0.9)), t: ts, color: C.primary, alpha: only ? 1 : 0.4, model: true });
        mt += (reduce ? 400 : acc + 250);
      }
      at = Math.max(mine, mt);
    }
    el.dataset.replay = 'on';
    return new Promise(resolve => {
      const t0 = performance.now();
      replaying = { resolve };
      const step = now => {
        if (!alive || !replaying) { resolve(false); return; }
        const tt = now - t0;
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(bg, 0, 0);
        for (const s of tl) {
          let n = 0;
          while (n < s.pts.length && s.t[n] <= tt) n++;
          if (!n) continue;
          ctx.save(); ctx.globalAlpha = s.alpha; inkStyle(ctx, s.color);
          inkPieces(ctx, k, s.pts.slice(0, n), s.w.slice(0, n));
          ctx.restore();
        }
        if (tt < at + 200) requestAnimationFrame(step);
        else { replaying = null; delete el.dataset.replay; inkDirty = true; bgDirty = bgDirty || only; schedule(); resolve(true); }
      };
      requestAnimationFrame(step);
    });
  }

  const pad = {
    el,
    layout: L,
    strokes: () => strokes.map(s => s.pts.map(p => [p[0], p[1]])),
    timed: () => strokes.map(s => ({ pts: s.pts.map(p => [p[0], p[1]]), t: (s.t || []).slice(), at: s.at ?? null })),
    pointer: () => lastPointer,
    size: () => ({ w: W, h: H, css: Math.round(cssW) }),
    inkLength: () => strokes.reduce((a, s) => a + s.pts.reduce((b, p, i) => b + (i ? dist(s.pts[i - 1], p) : 0), 0), 0),
    count: () => strokes.length,
    undo() { strokes.pop(); marks = null; unsettle(); setFits(null); redrawAll(); },
    clear() {
      if (replaying) { replaying = null; delete el.dataset.replay; bgDirty = true; }   // "My turn" stops a demo
      strokes = []; marks = null; unsettle(); setFits(null); redrawAll();
    },
    settle() {
      settled = true; marks = null; setFits(null);
      el.setAttribute('data-settled', reducedMotion() ? 'still' : 'pulse');
      redrawAll();
    },
    settled: () => settled,
    setModel(a, style = null) { const st = style || modelStyle; if (a !== modelAlpha || st !== modelStyle) { modelAlpha = a; modelStyle = st; el.dataset.model = a > 0 ? st : 'none'; redrawAll(); } },
    model: () => (modelAlpha > 0 ? modelStyle : null),
    setHint(p) { const same = JSON.stringify(p || null) === JSON.stringify(hint); if (!same) { hint = p || null; el.toggleAttribute('data-hint', !!hint); redrawAll(); } },
    mark(res, demo = null) { marks = { res, demo }; redrawAll(); },
    unmark() { if (marks || fits) { marks = null; setFits(null); redrawAll(); } },
    marked: () => !!marks,
    demo: () => (marks && marks.demo ? { n: marks.demo.n, pts: marks.demo.at || marks.demo.pts } : null),
    compare(f) { setFits(f); redrawAll(); },
    comparing: () => !!fits,
    replay,
    stopReplay() { if (replaying) { const r = replaying; replaying = null; delete el.dataset.replay; inkDirty = true; schedule(); r.resolve(false); } },
    redraw() { C = null; redrawAll(); },
    destroy() {
      alive = false; cancelAnimationFrame(raf); replaying = null;
      if (live || ptrs.size) document.documentElement.classList.remove('is-writing');
      if (ro) ro.disconnect(); else window.removeEventListener('resize', resize);
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onScheme);
    },
  };
  el.__pad = {
    add(list) {
      for (const pts of list) {
        if (opts.disabled && opts.disabled()) return;
        if (typeof opts.onPenDown === 'function') opts.onPenDown();
        const P = pts.map(p => [clamp(p[0], 0, W), clamp(p[1], 0, H)]);
        strokes.push({ pts: P, w: P.map(() => BASE_W), t: null });
        inkDirty = true; schedule();
        if (typeof opts.onPenUp === 'function') opts.onPenUp();
      }
    },
    pl: L.pl || null,
    layout: L,
    // S20 review: the compare models' pad boxes as drawn, and the pad size (tests: they stay inside)
    drawn: () => ({ W, H, fits: fits ? fits.map(f => f.box) : [], spot: marks && marks.res && marks.res.spot ? spotDrawn : null,
      tight: !!(marks && marks.res && marks.res.spotTight) }),
    // measurement hook: how long the pointer handlers take (S18 performance check)
    handlers: { onDown, onMove, onUp },
  };
  requestAnimationFrame(resize);
  resize();
  return pad;
}
