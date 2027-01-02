// write/match.js: which letter is this ink? (S46 D). Pure: no DOM, no canvas.
//
//   matchInk(strokes) -> ink | null            the ink ready to be held against letters (kept by the caller for one check)
//   matchFit(target, ink) -> fit        how well a letter's centre-line can be laid on the ink: {cost, mean, spot, ...}
//   nearest(targets, ink, n) -> [target]       the n letters that come nearest in a quick look
//   compareFits(a, b) -> {total, ink, part, ...}   above 0: the ink is a rather than b, by the places where the two differ
//   whichLetter(t, others, strokes) -> {verdict, score, rival, wrote, bare} | null   is the ink t, or one of the others?
//
// The letter's centre-line is moved onto the ink: one common turn, size and shape (affine), and a slight smooth bend, so a
// leaning, wide or quick letter, or a sign a little off its place, still fits, and every letter gets the same freedom.
// A point only counts as met by a line that runs its way there: ink that crosses it (a scribble) does not.
// Costs are in thousandths of the ink's size; about 20 to 40 for a letter written by hand, 80 and more for another one.

export const MATCH = {
  n: 110, few: 48,          // points on each side, for a careful fit and for the quick look
  turn: 55, cap: 110,       // what running the other way costs (units); no point costs more than cap
  steps: 9, quickSteps: 4, leans: [0, -9, 9],
  bend: [0.02, 0.5],        // how hard it is to change the shape (affine part, bent part)
  aspect: [0.3, 60], maxLean: 17,   // free change of proportions (logarithm), and what more costs
  span: 9,                  // the worst place: the mean over this many points in a row
};
const hyp = Math.hypot;

// n points at even spacing over all strokes (each stroke at least 2), with the way the line runs there
function spread(strokes, n) {
  const L = strokes.map(s => s.reduce((a, p, i) => a + (i ? hyp(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0)), W = L.reduce((a, b) => a + b, 0) || 1, out = [];
  strokes.forEach((s, si) => {
    const k = Math.max(2, Math.round(n * L[si] / W)), run = [];
    let i = 1, acc = 0;
    for (let j = 0; j < k; j++) {
      const want = L[si] * j / (k - 1);
      while (i < s.length - 1 && acc + hyp(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) < want) { acc += hyp(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); i++; }
      if (s.length < 2) { run.push([s[0][0], s[0][1]]); continue; }
      const d = hyp(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) || 1, f = Math.max(0, Math.min(1, (want - acc) / d));
      run.push([s[i - 1][0] + (s[i][0] - s[i - 1][0]) * f, s[i - 1][1] + (s[i][1] - s[i - 1][1]) * f]);
    }
    const dot = L[si] < 12;
    run.forEach((p, j) => {
      const a = run[Math.max(0, j - 1)], b = run[Math.min(run.length - 1, j + 1)], d = hyp(b[0] - a[0], b[1] - a[1]);
      out.push([p[0], p[1], d ? (b[0] - a[0]) / d : 0, d ? (b[1] - a[1]) / d : 0, dot || !d ? 0 : 1, si]);
    });
  });
  return out;
}
const pack = pts => { const f = new Float64Array(pts.length * 5); pts.forEach((p, i) => { for (let k = 0; k < 5; k++) f[i * 5 + k] = p[k]; }); return f; };

export function matchInk(strokes) {
  const raw = strokes.filter(s => s && s.length);
  if (!raw.length) return null;
  const P = raw.flat();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const w = x1 - x0, hh = y1 - y0, k = 1000 / Math.max(20, w + hh), c = [(x0 + x1) / 2, (y0 + y1) / 2];
  // the ink's own frame: width + height is 1000
  const S = raw.map(s => s.map(p => [(p[0] - c[0]) * k, (p[1] - c[1]) * k]));
  const full = spread(S, MATCH.n), few = spread(S, MATCH.few);
  const len = S.reduce((a, s) => a + s.reduce((b, p, i) => b + (i ? hyp(p[0] - s[i - 1][0], p[1] - s[i - 1][1]) : 0), 0), 0);
  return { k, c, len, w: w * k, h: hh * k, full: pack(full), few: pack(few), runs: full.map(p => p[5]) };
}

// a letter's centre-line as points: every one a cell of the thinned glyph, with the way the line runs there
const cache = new WeakMap();
function modelOf(t) {
  let m = cache.get(t);
  if (m) return m;
  const P = t.skelPts, R = t.cell * 4.2, [x0, y0, x1, y1] = t.bbox, k = 1000 / Math.max(20, x1 - x0 + y1 - y0), c = [(x0 + x1) / 2, (y0 + y1) / 2];
  const all = P.map(p => {
    let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (const q of P) { const dx = q[0] - p[0], dy = q[1] - p[1]; if (dx > R || dx < -R || dy > R || dy < -R || dx * dx + dy * dy > R * R) continue; n++; sx += dx; sy += dy; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
    xx -= sx * sx / n; yy -= sy * sy / n; xy -= sx * sy / n;
    const a = Math.atan2(2 * xy, xx - yy) / 2, T = xx + yy, D = hyp(xx - yy, 2 * xy);
    return [(p[0] - c[0]) * k, (p[1] - c[1]) * k, Math.cos(a), Math.sin(a), n < 4 || !T ? 0 : Math.max(0, Math.min(1, (D / T - 0.35) / 0.5))];
  });
  // evenly thinned out: a cell is kept when it is farther than `gap` from every kept one
  const pick = n => {
    let gap = t.len * k / n, out = [];
    for (let i = 0; i < 4; i++) {
      out = [];
      for (const p of all) if (!out.some(q => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < gap * gap)) out.push(p);
      if (out.length >= n * 0.85) break;
      gap *= Math.max(0.6, out.length / n);
    }
    return pack(out);
  };
  m = { k, len: t.len * k, w: (x1 - x0) * k, h: (y1 - y0) * k, full: pick(MATCH.n), few: pick(MATCH.few) };
  cache.set(t, m);
  return m;
}

/** Makes ahead what a letter needs to be held against ink. */
export const readyMatch = t => { modelOf(t); };

const NB = 9;   // 1, x, y | x2, xy, y2, x3, y3, x2y-xy2: the bend
const basis = (x, y, o) => { const X = x / 300, Y = y / 300; o[0] = 1; o[1] = X; o[2] = Y; o[3] = X * X; o[4] = X * Y; o[5] = Y * Y; o[6] = X * X * X; o[7] = Y * Y * Y; o[8] = X * X * Y - X * Y * Y; };
// (A + ridge) c = b for two right sides, in place
function solve(A, bx, by, n) {
  for (let i = 0; i < n; i++) {
    const d = A[i * n + i] || 1e-9;
    for (let r = i + 1; r < n; r++) {
      const f = A[r * n + i] / d;
      if (!f) continue;
      for (let c = i; c < n; c++) A[r * n + c] -= f * A[i * n + c];
      bx[r] -= f * bx[i]; by[r] -= f * by[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) { bx[i] -= A[i * n + c] * bx[c]; by[i] -= A[i * n + c] * by[c]; }
    const d = A[i * n + i] || 1e-9;
    bx[i] /= d; by[i] /= d;
  }
}
const o9 = new Float64Array(NB);

function fitOne(M, I, start, steps, bend) {
  const n = M.length / 5, m = I.length / 5, T2 = MATCH.turn * MATCH.turn, C2 = MATCH.cap * MATCH.cap, nb = bend ? NB : 3;
  const cx = new Float64Array(NB), cy = new Float64Array(NB);
  cx[1] = start[0] * 300; cx[2] = start[1] * 300; cy[1] = start[2] * 300; cy[2] = start[3] * 300;
  const Q = new Float64Array(n * 4), dM = new Float64Array(n), dI = new Float64Array(m), iM = new Int32Array(n), iI = new Int32Array(m);
  const place = () => {
    for (let i = 0; i < n; i++) {
      const x = M[i * 5], y = M[i * 5 + 1];
      basis(x, y, o9);
      let X = 0, Y = 0;
      for (let b = 0; b < nb; b++) { X += cx[b] * o9[b]; Y += cy[b] * o9[b]; }
      const u = M[i * 5 + 2], v = M[i * 5 + 3], a = cx[1] * u + cx[2] * v, b = cy[1] * u + cy[2] * v, d = hyp(a, b) || 1;
      Q[i * 4] = X; Q[i * 4 + 1] = Y; Q[i * 4 + 2] = a / d; Q[i * 4 + 3] = b / d;
    }
    dM.fill(Infinity); dI.fill(Infinity);
    for (let j = 0; j < m; j++) {
      const x = I[j * 5], y = I[j * 5 + 1], u = I[j * 5 + 2], v = I[j * 5 + 3], w = I[j * 5 + 4] * T2;
      let best = Infinity, at = 0;
      for (let i = 0, q = 0; i < n; i++, q += 4) {
        const dx = Q[q] - x, dy = Q[q + 1] - y, s = Q[q + 2] * v - Q[q + 3] * u, d = dx * dx + dy * dy + w * M[i * 5 + 4] * s * s;
        if (d < best) { best = d; at = i; }
        if (d < dM[i]) { dM[i] = d; iM[i] = j; }
      }
      dI[j] = best; iI[j] = at;
    }
  };
  place();
  const A = new Float64Array(nb * nb);
  for (let it = 0; it < steps; it++) {
    A.fill(0);
    const bx = new Float64Array(nb), by = new Float64Array(nb);
    const add = (i, j, d, w0) => {
      if (d > C2 * 2.2) return;
      const w = w0 / (1 + d / 1600);   // a far pair pulls less
      basis(M[i * 5], M[i * 5 + 1], o9);
      for (let a = 0; a < nb; a++) { const wa = w * o9[a]; bx[a] += wa * I[j * 5]; by[a] += wa * I[j * 5 + 1]; for (let b = 0; b < nb; b++) A[a * nb + b] += wa * o9[b]; }
    };
    for (let i = 0; i < n; i++) add(i, iM[i], dM[i], 1 / n);
    for (let j = 0; j < m; j++) add(iI[j], j, dI[j], 1 / m);
    // held near the start's shape (affine) and near no bend at all
    const h0 = MATCH.bend[0], h1 = MATCH.bend[1] * (it < 2 ? 4 : 1);
    A[nb + 1] += h0; A[2 * nb + 2] += h0;
    bx[1] += h0 * start[0] * 300; bx[2] += h0 * start[1] * 300; by[1] += h0 * start[2] * 300; by[2] += h0 * start[3] * 300;
    for (let b = 3; b < nb; b++) A[b * nb + b] += h1;
    solve(A, bx, by, nb);
    cx.fill(0); cy.fill(0);
    for (let b = 0; b < nb; b++) { cx[b] = bx[b]; cy[b] = by[b]; }
    place();
  }
  const cap = MATCH.cap, eM = Float64Array.from(dM, d => Math.min(cap, Math.sqrt(d))), eI = Float64Array.from(dI, d => Math.min(cap, Math.sqrt(d)));
  let a = 0, b = 0;
  for (const v of eM) a += v;
  for (const v of eI) b += v;
  // what the shape had to change: proportions and turn
  const sx = hyp(cx[1], cy[1]) / 300, sy = hyp(cx[2], cy[2]) / 300, lean = Math.atan2(cy[1], cx[1]) * 180 / Math.PI, skew = Math.atan2(-cx[2], cy[2]) * 180 / Math.PI;
  const odd = Math.max(0, Math.abs(Math.log(sx / Math.max(1e-6, sy))) - MATCH.aspect[0]) * MATCH.aspect[1] + Math.max(0, Math.abs(lean) - MATCH.maxLean, Math.abs(skew) - MATCH.maxLean - 6) * 1.5;
  return { mean: (a / n + b / m) / 2, odd, eM, eI, Q, sx, sy, lean, skew, cx, cy };
}

// the start: the letter's box on the ink's box, turned by `deg`
function startOf(M, ink, deg) {
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), c = Math.abs(ca), s = Math.abs(sa);
  // the upright box that, turned, would give the ink's box
  const D = c * c - s * s, w = Math.max(40, (c * ink.w - s * ink.h) / D), h = Math.max(40, (c * ink.h - s * ink.w) / D);
  const q = Math.max(0.6, Math.min(1.67, (w / Math.max(40, M.w)) / (h / Math.max(40, M.h)))), g = Math.sqrt((w / Math.max(40, M.w)) * (h / Math.max(40, M.h)));
  const g2 = Math.max(0.5, Math.min(2, g)), sx = g2 * Math.sqrt(q), sy = g2 / Math.sqrt(q);
  return [ca * sx, -sa * sy, sa * sx, ca * sy];
}
function worst(e, run, span) {   // the highest mean over `span` neighbours in one stroke
  let best = 0;
  for (let i = 0; i + span <= e.length; i++) {
    if (run && run[i] !== run[i + span - 1]) continue;
    let s = 0;
    for (let k = 0; k < span; k++) s += e[i + k];
    if (s > best) best = s;
  }
  return best / span;
}
// the highest mean around one point of the letter: its span nearest points
function worstAt(M, e, span) {
  const n = e.length;
  let best = 0;
  const d = new Float64Array(n), idx = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n; i++) {
    if (e[i] < best) continue;
    for (let j = 0; j < n; j++) d[j] = (M[j * 5] - M[i * 5]) ** 2 + (M[j * 5 + 1] - M[i * 5 + 1]) ** 2;
    const near = idx.slice().sort((a, b) => d[a] - d[b]).slice(0, span);
    const v = near.reduce((a, j) => a + e[j], 0) / span;
    if (v > best) best = v;
  }
  return best;
}

export function matchFit(t, ink) {
  const m = modelOf(t);
  let best = null;
  for (const g of MATCH.leans) { const s = startOf(m, ink, g), f = fitOne(m.few, ink.few, s, MATCH.quickSteps, true), v = f.mean + f.odd; if (!best || v < best.v) best = { v, s, g }; }
  const f = fitOne(m.full, ink.full, best.s, MATCH.steps, true);
  f.t = t; f.spotI = worst(f.eI, ink.runs, MATCH.span); f.spotM = worstAt(m.full, f.eM, MATCH.span);
  f.spot = Math.max(f.spotI, f.spotM);
  f.cost = f.mean + f.odd;
  f.long = ink.len / Math.max(1, m.len * Math.sqrt(f.sx * f.sy));
  return f;
}
export function nearest(list, ink, n) {
  const by = (a, b) => a[1] - b[1], look = (t, leans) => Math.min(...leans.map(g => { const m = modelOf(t), f = fitOne(m.few, ink.few, startOf(m, ink, g), MATCH.quickSteps, false); return f.mean + f.odd; }));
  // all of them upright; then the better ones leaning too
  const [up, ...lean] = MATCH.leans, all = list.map(t => [t, look(t, [up])]).sort(by);
  return all.slice(0, n * 4).map(([t, c]) => [t, Math.min(c, look(t, lean))]).sort(by).slice(0, n).map(x => x[0]);
}
// only the places where one of the two letters is met and the other is not
export function compareFits(a, b) {
  const D = 14, Qa = a.Q, Qb = b.Q, far = (Q, q, R) => { let d = Infinity; for (let i = 0; i < R.length; i += 4) { const dx = R[i] - Q[q], dy = R[i + 1] - Q[q + 1], s = R[i + 2] * Q[q + 3] - R[i + 3] * Q[q + 2], v = dx * dx + dy * dy + 3025 * s * s; if (v < d) d = v; } return Math.min(MATCH.cap, Math.sqrt(d)); };
  let s = 0, n = 0;
  for (let j = 0; j < a.eI.length; j++) { const v = b.eI[j] - a.eI[j]; if (Math.abs(v) > D) { s += v; n++; } }
  // a part only one of them has: written or not
  let u = 0, k = 0;
  for (let i = 0; i < a.eM.length; i++) { const f = far(Qa, i * 4, Qb); if (f > 35) { u += f / 2 - a.eM[i]; k++; } }
  for (let i = 0; i < b.eM.length; i++) { const f = far(Qb, i * 4, Qa); if (f > 35) { u -= f / 2 - b.eM[i]; k++; } }
  return { ink: s / 10, part: u / 10, n, k, total: (s + u) / 10 };
}

// How sure: the four signs that the ink is t and not the other letter, weighed (fitted on the simulated hands of
// build/night/s46/D: 1,122 right and 15,392 wrong inks). Under `no` it is the other one, under `ask` it is a close call.
// poor, gap: nothing like the letter (a scribble): the fit as a whole, and one part of it nowhere near.
export const WHICH = { near: 6, ink: 0.098, part: 0.123, cost: 0.024, spot: 0.105, top: 60, no: -1, ask: 0.3, even: -0.3, sure: -3, poor: 50, gap: 95, bare: 45 };
const badness = f => f.cost + f.spot / 4 + Math.max(0, f.long - 0.95) * 40;
export const poorFit = f => badness(f) > WHICH.poor || f.spot > WHICH.gap;

/** verdict 'yes' | 'ask' | 'no' (rival: the letter it is instead) | 'none' (it is not like t, nor like the others).
 *  sure: [letter] the caller's other check tells these from t as well, so only a clear no (WHICH.sure) counts here.
 *  bare: the ink is `base` and nothing else (a sign that was not written). */
export function whichLetter(t, others, strokes, { base = null, sure = [] } = {}) {
  const ink = matchInk(strokes);
  if (!ink || !t || !t.skelPts.length) return null;
  const W = WHICH, mine = matchFit(t, ink), cl = v => Math.max(-W.top, Math.min(W.top, v));
  const few = nearest(others.filter(o => o && o !== t && o.text !== t.text && o.skelPts.length), ink, W.near);
  if (base && !few.includes(base)) few.push(base);
  const than = (a, b) => { const c = compareFits(a, b); return W.ink * cl(c.ink) + W.part * cl(c.part) + W.cost * cl(b.cost - a.cost) + W.spot * cl(b.spot - a.spot); };
  const all = few.map(o => { const f = matchFit(o, ink); return { t: o, f, score: than(mine, f) }; }).filter(x => !sure.includes(x.t) || x.score < W.sure).sort((a, b) => a.f.cost - b.f.cost);
  const score = all.reduce((a, x) => Math.min(a, x.score), Infinity), poor = poorFit(mine);
  // which one it is: the one that stands best against the others that could be it
  const can = all.filter(x => x.score < W.no && !poorFit(x.f)).slice(0, 4), low = x => can.reduce((a, y) => (y === x ? a : Math.min(a, than(x.f, y.f))), Infinity);
  const over = can.length > 1 ? can.map(x => [x, low(x)]).sort((a, b) => b[1] - a[1])[0][0] : can[0], near = all.find(x => x.score === score) || null;
  const verdict = score < W.no ? (over ? 'no' : 'none') : poor ? 'none' : score < W.ask ? 'ask' : 'yes';
  const rival = verdict === 'no' ? over.t : verdict === 'ask' ? near.t : null;
  return { verdict, score, rival, poor, cost: mine.cost, spot: mine.spot, long: mine.long, bare: !!(base && rival === base && verdict === 'no' && over.f.spotI < W.bare) };
}
