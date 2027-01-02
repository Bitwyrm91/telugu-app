// write/shape.js: the shape grader (SPECS S17 "Grader"). Pure: no DOM, no canvas.
//
//   SHAPE                                  every tuning number, by stage
//   thin(mask, w, h) -> Uint8Array         Zhang-Suen thinning (1 = centre-line cell)
//   edt(mask, w, h) -> Float32Array        exact distance (in cells) from each cell to the nearest set cell
//   prepareTarget({mask, w, h, carrier}) -> target   centre-line, distance fields, cached by glyph.js
//   gradeShape(target, strokes, stage, over) -> result
//     a pass may carry note: what to mind next time (S45 F: a loop open or closed that should not be; one star then)
//   skeletonPaths(target) -> [[x, y], ...][]   centre-line as polylines in box units (tests, demo ink)
//
// Box: 1000 x 1000 units; the masks are G x G cells over it. Strokes are arrays of [x, y] in box units.
// result: {ok, q, stars, R, P, L, C, s, missing: [[x,y]...][] (glyph space), extra: [[x,y]...][] (ink
// space), hint, region, why: [failed rule names], map(p) (ink -> glyph space)}

export const BOX = 1000;

export const SHAPE = {
  grid: 128,
  sample: 8,              // ink is sampled every 8 units
  spur: 2,                // centre-line end cells pruned (font stroke ends, noise)
  sMin: 0.55, sMax: 1.8,  // normalise: allowed uniform scale
  sSteps: [0.9, 1, 1.1], dSteps: [-40, 0, 40],
  lenMin: 0.45, lenMax: 2.4,
  missMax: 80, extraMax: 110,
  carrierPad: 40,
  minInk: 30,
  // S44 A1: before anything is judged the ink is sized to the model's box, width and height apart. stretch: how far the
  // width may move against the height (made for drawings 0.65 to 1.4 x the model's proportions; null: not sized at all);
  // sizeMin: the smallest ink that is still sized up; small: under this share of the model's size a right shape is
  // "Write it bigger"; alike: a written stroke this near to a stored one in shape is that stroke, wherever it sits;
  // again: the second look (gradeShape). odd: how far the ink's proportions may be from the model's, as a logarithm;
  // tie: a look-alike ahead by more than this ends it; strokesOff: a stored stroke farther than this from the printed
  // letter (its mean distance) belongs to another drawing
  stretch: [0.52, 1.8], sizeMin: 0.12, small: 0.4, alike: 0.12, strokesOff: 48, again: { odd: 0.15, tie: -0.42, margin: { at: 0.2, one: true }, why: ['rival', 'missing', 'extra', 'stroke', 'recall', 'precision'] },
  // S45 F: a letter refused as it stands gets one more look, turned by the angle (degrees) that fits best, when that fits
  // better by `gain`; dirCov: a stored stroke needs ink along it (within 45 degrees) for this share of its free part (one of
  // dirFree points at least);
  // mirrorK / mirrorM: the ink against the letter turned left for right (quick cost ratio, then the margin of marginOf);
  // loops: a closed loop of the letter (its size in cells), how near one must be, how much of its ring the other side has
  tilt: { deg: [-12, -8, -4, 4, 8, 12], gain: 0.93, others: 1 }, dirCov: 0.1, dirFree: 6, dirCos: 0.7, mirrorK: 1.6, mirrorM: -0.6,
  loops: { min: 200, max: 800, extra: 100, near: 100, twin: 0.8, curl: 0.58 },
  slants: [0, -6, 6, -12, 12], slantBias: 2, coarse: 4,   // S36: slants tried (degrees), what a slant must gain, points skipped in the first pass
  rivalK: 0.85, rivalD: 2,   // a look-alike wins when its fit cost < own cost x 0.85 - 2
  // look-alike difference regions (diffRegions): a part only the target has must be written (own share
  // reached >= diffOwn) and a part only the rival has must not (its share reached <= diffOther); regions
  // shorter than diffMin units are not judged; diffPad: how far from the other glyph's centre-line a cell
  // must be; a cell is written when the ink passes within diffNear x its distance to the other glyph
  diff: true, diffPad: 40, diffMin: 4, diffNear: 0.5, diffOwn: 0.35, diffOther: 0.65,
  // S20 difference-region check (diffLocal): window pad, local refit (max shift, scale range), written-cell
  // tolerance, and the verdict [k, d, minLen]: the look-alike wins when its local cost < the target's x k - d
  // and its region is at least minLen units (null: off)
  diffWin: 80, diffShift: 60, diffScale: [0.8, 1.2], diffTol: 40, diffL: { k: 0.7, hit: 0.5, small: 30 }, diffMark: 8, diffMarkMin: 16, diffSep: 24,
  partOwn: 0.5,              // S19: a conjunct's joined letter: at least half of its own cells written
  subFit: null,              // review r3: [max shift, min scale, max scale] of a conjunct's joined-letter refit (null: off)
  diffK: null,               // review r3: a look-alike region verdict also needs the look-alike's cost under diffK x the target's (null: off)
  partK: 0.8,                // review r3: ...or the base letter alone fits the ink at under partK x the conjunct's cost (null: off)
  rivalQ: 1,                 // S19: a look-alike that also passes, scoring at least this much above the target, wins (null: off)
  rivalQOwn: null,           // S19: only look-alikes whose own-only centre-line is under this many units (null: any)

  // S36, with the stored strokes (over.entry): a stroke is written when strokeCov of its free part (farther than
  // strokeSep from the other strokes, if that is at least strokeFree units) is reached by the ink: within strokeNear
  // of the way to the next stroke, at least and at most strokeTol units. flip*: see flipped()
  strokeCov: 0.8, strokeTol: [40, 70], strokeNear: 0.8, strokeSnap: 50, snapK: 0.85, strokeSep: 40, strokeFree: 60, dotLen: 50,
  flipK: 0.6, flipMax: 110, orderK: 1.25, orderD: 8, orderNear: 60,
  // S36 look-alikes of a letter with stored strokes: one score, below 0 = the ink reads as the look-alike:
  // 2 ln(whole-fit cost ratio) + ln(cost ratio where the two differ) + own part written - its part written - at.
  // A look-alike whose whole fit is over `far` x the target's is out; a refusal above -close is a close call
  margin: { at: 0.05, far: 1.35, close: 0.6, whole: 0.65 },
  // S38, over.near (targets.js nearTexts: joined letters, syllables): how many are judged, points skipped in the quick look that
  // picks them, and the verdict: one wins when its fit cost < own cost x nearK. The right letter in a careful or a
  // phone-sized hand never got a ratio under 1.1 for a joined letter, so this can be stricter than rivalK
  other: { from: 20, near: 4, k: 0.6 },
  nearMax: 5, nearBy: 4, nearK: 0.97,
  weights: [0.35, 0.35, 0.3],
  stars: [85, 70],
  closeC: 0.84,           // S41 P6: three stars only when the ink also stays near the centre-line (C: 1 = on it, 0 = tolR away)
  stages: {   // tolR: centre-line reached; tolP: ink near the glyph; tolM: tighter, for naming missing parts
    trace:  { tolR: 70, tolP: 55, tolM: 55, Rmin: 0.85, Pmin: 0.85, norm: false },
    fade:   { tolR: 70, tolP: 55, tolM: 55, Rmin: 0.85, Pmin: 0.85, norm: false },
    copy:   { tolR: 70, tolP: 60, tolM: 55, Rmin: 0.85, Pmin: 0.85, norm: true },
    recall: { tolR: 70, tolP: 60, tolM: 55, Rmin: 0.85, Pmin: 0.85, norm: true },
  },
};

// ---- thinning -------------------------------------------------------------------------------------

export function thin(mask, w, h) {
  const m = Uint8Array.from(mask, v => (v ? 1 : 0));
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  let changed = true;
  const del = [];
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      del.length = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!m[y * w + x]) continue;
        const p2 = at(x, y - 1), p3 = at(x + 1, y - 1), p4 = at(x + 1, y), p5 = at(x + 1, y + 1);
        const p6 = at(x, y + 1), p7 = at(x - 1, y + 1), p8 = at(x - 1, y), p9 = at(x - 1, y - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0;
        for (let i = 0; i < 8; i++) if (!seq[i] && seq[i + 1]) A++;
        if (A !== 1) continue;
        if (pass === 0 ? (p2 * p4 * p6 || p4 * p6 * p8) : (p2 * p4 * p8 || p2 * p6 * p8)) continue;
        del.push(y * w + x);
      }
      if (del.length) { changed = true; for (const i of del) m[i] = 0; }
    }
  }
  return m;
}

const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

function degree(m, w, h, x, y) {
  let d = 0;
  for (const [dx, dy] of N8) {
    const X = x + dx, Y = y + dy;
    if (X >= 0 && Y >= 0 && X < w && Y < h && m[Y * w + X]) d++;
  }
  return d;
}

function prune(m, w, h, n) {
  for (let k = 0; k < n; k++) {
    const ends = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
      if (m[y * w + x] && degree(m, w, h, x, y) === 1) ends.push(y * w + x);
    for (const i of ends) m[i] = 0;
  }
  return m;
}

// ---- exact distance transform (Felzenszwalb and Huttenlocher) ------------------------------------

const INF = 1e12;
function dt1(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

export function edt(mask, w, h) {
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = mask[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    dt1(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    dt1(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x];
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = g[i] >= INF / 2 ? 1e6 : Math.sqrt(g[i]);
  return out;
}

// ---- target -----------------------------------------------------------------------------------------

// A small separate part of the glyph (a dot, a short inner mark) thins to a few cells that pruning
// removes; those marks are what tell some look-alikes apart (ra / ttha, tha / dha), so every mask part
// left with no centre-line gets back its unpruned centre-line (or its middle cell).
function keepSmallParts(mask, th, sk, w, h) {
  const seen = new Uint8Array(w * h);
  for (let i0 = 0; i0 < w * h; i0++) {
    if (!mask[i0] || seen[i0]) continue;
    const comp = [i0], stack = [i0];
    seen[i0] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      for (const [dx, dy] of N8) {
        const X = x + dx, Y = y + dy, j = Y * w + X;
        if (X >= 0 && Y >= 0 && X < w && Y < h && mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); comp.push(j); }
      }
    }
    if (comp.length < 4 || comp.some(i => sk[i])) continue;
    const thinned = comp.filter(i => th[i]);
    if (thinned.length) { for (const i of thinned) sk[i] = 1; continue; }
    let sx = 0, sy = 0;
    for (const i of comp) { sx += i % w; sy += (i / w) | 0; }
    const cx = sx / comp.length, cy = sy / comp.length;
    let bi = comp[0], bd = Infinity;
    for (const i of comp) { const d = (i % w - cx) ** 2 + (((i / w) | 0) - cy) ** 2; if (d < bd) { bd = d; bi = i; } }
    sk[bi] = 1;
  }
}

export function prepareTarget({ mask, w, h, carrier = null }) {
  const cell = BOX / w;
  const th = thin(mask, w, h);
  const sk = prune(Uint8Array.from(th), w, h, SHAPE.spur);
  keepSmallParts(mask, th, sk, w, h);
  let dtM = null, dtK = null;   // S46 D: made when asked for; a letter held against the ink by match.js needs only its centre-line
  const dtC = carrier ? edt(carrier, w, h) : null;
  const skel = [];                 // graded centre-line cells
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!sk[i]) continue;
    if (dtC && dtC[i] * cell <= SHAPE.carrierPad) continue;
    skel.push(i);
    const X = (x + 0.5) * cell, Y = (y + 0.5) * cell;
    x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y);
  }
  // centre-line length: half the summed links between neighbouring graded cells
  const graded = new Uint8Array(w * h);
  for (const i of skel) graded[i] = 1;
  let len = 0;
  for (const i of skel) {
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of N8) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h && graded[Y * w + X]) len += Math.hypot(dx, dy) * cell / 2;
    }
  }
  len = Math.max(len, skel.length * cell * 0.9);
  const skelPts = skel.map(i => [((i % w) + 0.5) * cell, (((i / w) | 0) + 0.5) * cell]);
  return {
    w, h, cell, mask, sk, graded, skel, skelPts, len,
    get dtM() { return (dtM ||= edt(mask, w, h)); },
    get dtK() { return (dtK ||= edt(sk, w, h)); },
    bbox: skel.length ? [x0, y0, x1, y1] : [0, 0, BOX, BOX],
    hasCarrier: !!carrier,
  };
}

// ---- helpers ----------------------------------------------------------------------------------------

const look = (t, field, p) => {
  const x = Math.floor(p[0] / t.cell), y = Math.floor(p[1] / t.cell);
  const X = Math.max(0, Math.min(t.w - 1, x)), Y = Math.max(0, Math.min(t.h - 1, y));
  const out = Math.hypot(x - X, y - Y);   // beyond the grid: add the distance to it
  return (field[Y * t.w + X] + out) * t.cell;
};

export function sampleStrokes(strokes, step = SHAPE.sample) {
  const runs = [];
  let len = 0;
  for (const st of strokes) {
    if (!st || !st.length) continue;
    const run = [st[0]];
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1], b = st[i];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      len += d;
      const n = Math.floor(d / step);
      for (let k = 1; k <= n; k++) run.push([a[0] + (b[0] - a[0]) * k / (n + 1), a[1] + (b[1] - a[1]) * k / (n + 1)]);
      run.push(b);
    }
    runs.push(run);
  }
  return { runs, len };
}

function inkField(runs, w, h, cell) {
  const m = new Uint8Array(w * h);
  for (const r of runs) for (const p of r) {
    const x = Math.floor(p[0] / cell), y = Math.floor(p[1] / cell);
    if (x >= 0 && y >= 0 && x < w && y < h) m[y * w + x] = 1;
  }
  return edt(m, w, h);
}

const REGIONS = [['top left', 'top', 'top right'], ['left', 'middle', 'right'], ['bottom left', 'bottom', 'bottom right']];
export function regionName(p, bbox) {
  const [x0, y0, x1, y1] = bbox;
  const fx = (p[0] - x0) / Math.max(1, x1 - x0), fy = (p[1] - y0) / Math.max(1, y1 - y0);
  const c = fx < 1 / 3 ? 0 : fx > 2 / 3 ? 2 : 1, r = fy < 1 / 3 ? 0 : fy > 2 / 3 ? 2 : 1;
  return REGIONS[r][c];
}
// S25 D3: a place is always a phrase ("at the top right", "on the right"), never a bare word
const PHRASES = { 'top left': 'at the top left', top: 'at the top', 'top right': 'at the top right', left: 'on the left', middle: 'in the middle',
  right: 'on the right', 'bottom left': 'at the bottom left', bottom: 'at the bottom', 'bottom right': 'at the bottom right' };
export const placePhrase = region => PHRASES[region] || (region ? `at the ${region}` : 'there');

const sideOf = rg => (rg === 'left' || rg === 'right' ? `the ${rg} side` : `the ${rg}`);

const centroid = pts => pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length], [0, 0]);

// ---- alignment ------------------------------------------------------------------------------------
// Symmetric chamfer cost (centre-line to ink, ink to centre-line, each capped). Without normalising the
// transform is the identity; with it, a coarse grid around the bbox fit picks a start and a pattern search
// over shift and uniform scale refines it. Returns {c: {s, ci, cg, d}, cost}.
// S36: also over a few slants (S.slants, degrees): the ink is sheared upright about its own centre first. A cheap
// pass on every 4th point picks the slant and the start; an upright fit wins unless a slant is clearly better.
const CAP = 120;
export const fwdOf = c => { const k = c.k || 0; return p => [c.cg[0] + c.s * (p[0] + k * (p[1] - c.ci[1]) - c.ci[0]) + c.d[0], c.cg[1] + c.s * (p[1] - c.ci[1]) + c.d[1]]; };
export const invOf = c => { const k = c.k || 0; return q => { const y = (q[1] - c.cg[1] - c.d[1]) / c.s; return [c.ci[0] + (q[0] - c.cg[0] - c.d[0]) / c.s - k * y, c.ci[1] + y]; }; };
export function align(t, pts, dtI, norm, S = SHAPE, stop = Infinity) {
  const [gx0, gy0, gx1, gy1] = t.bbox, cg = [(gx0 + gx1) / 2, (gy0 + gy1) / 2];
  let y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const cy = (y0 + y1) / 2;
  const slants = S.slants && S.slants.length ? S.slants : [0];
  const cands = [];
  for (const a of slants) {
    const k = Math.tan(a * Math.PI / 180);
    let x0 = Infinity, x1 = -Infinity;
    for (const p of pts) { const x = p[0] + k * (p[1] - cy); if (x < x0) x0 = x; if (x > x1) x1 = x; }
    const ci = [(x0 + x1) / 2, cy];
    if (norm) {
      const s0 = Math.max(S.sMin, Math.min(S.sMax, ((gx1 - gx0) + (gy1 - gy0)) / Math.max(1, (x1 - x0) + (y1 - y0))));
      for (const m of S.sSteps) for (const dx of S.dSteps) for (const dy of S.dSteps)
        cands.push({ s: Math.max(S.sMin, Math.min(S.sMax, s0 * m)), ci, cg, d: [dx, dy], k, a });
    } else cands.push({ s: 1, ci, cg: ci, d: [0, 0], k, a });
  }
  const skelPts = t.skelPts;
  const cost = (c, by = 1) => {
    const { s, ci, cg: g, d, k } = c;
    let a = 0, b = 0, n = 0, m = 0;
    for (let i = 0; i < skelPts.length; i += by) {
      const q = skelPts[i], y = (q[1] - g[1] - d[1]) / s;
      a += Math.min(CAP, look(t, dtI, [ci[0] + (q[0] - g[0] - d[0]) / s - k * y, ci[1] + y]) * s); n++;
    }
    for (let i = 0; i < pts.length; i += 2 * by) {
      const p = pts[i], y = p[1] - ci[1];
      b += Math.min(CAP, look(t, t.dtK, [g[0] + s * (p[0] + k * y - ci[0]) + d[0], g[1] + s * y + d[1]])); m++;
    }
    return a / n + b / m;
  };
  let bc = cands[0], bcost = Infinity;
  if (S.quick) {   // S38: a first look only (nearestTo)
    for (const c of cands) { const v = cost(c, S.quick); if (v < bcost) { bc = c; bcost = v; } }
    return { c: bc, cost: bcost, rough: true };
  }
  if (slants.length > 1) {
    const by = S.coarse;
    for (const c of cands) { const v = cost(c, by) + (c.a ? S.slantBias : 0); if (v < bcost) { bc = c; bcost = v; } }
    if (bcost > stop) return { c: bc, cost: bcost, rough: true };   // far off: not worth the fine search
    bcost = cost(bc);
  } else for (const c of cands) { const v = cost(c); if (v < bcost) { bc = c; bcost = v; } }
  if (norm) {
    for (const [ds, ks] of [[24, 1.06], [12, 1.03], [6, 1.015]]) {
      let moved = true;
      while (moved) {
        moved = false;
        for (const [dx, dy, ks2] of [[ds, 0, 1], [-ds, 0, 1], [0, ds, 1], [0, -ds, 1], [0, 0, ks], [0, 0, 1 / ks]]) {
          const c = { ...bc, s: Math.max(S.sMin, Math.min(S.sMax, bc.s * ks2)), d: [bc.d[0] + dx, bc.d[1] + dy] };
          if (Math.abs(c.d[0]) > 150 || Math.abs(c.d[1]) > 150) continue;
          const k = cost(c);
          if (k < bcost - 1e-6) { bc = c; bcost = k; moved = true; }
        }
      }
    }
  }
  return { c: bc, cost: bcost };
}

// ---- S44 A1: the ink at the model's size ---------------------------------------------------------------
// frame: a linear map of the raw ink (a slant taken out, then width and height each to the model's), centred on the
// model's box: {A(p), back(p), runs, pts, len, dtI, size}. Every letter the ink is held against gets its own frame, so
// a small or narrow drawing is judged as the same letter written large.
function inkFrame(t, strokes, S, { k = 0, free = true } = {}) {
  const raw = strokes.flat(), b = bboxOf(raw), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  let x0 = Infinity, x1 = -Infinity;
  for (const p of raw) { const x = p[0] + k * (p[1] - cy); if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const [gx0, gy0, gx1, gy1] = t.bbox, gw = Math.max(40, gx1 - gx0), gh = Math.max(40, gy1 - gy0);
  const w = Math.max(1, x1 - x0), hh = Math.max(1, b[3] - b[1]), size = (w + hh) / (gw + gh);
  const s = Math.min(1 / S.sizeMin, 1 / size), q = free ? Math.max(S.stretch[0], Math.min(S.stretch[1], (gw / gh) / (w / hh))) : 1;
  // q: how much wider against its height the ink becomes; the size (width + height) stays the model's
  let ay = s * (w + hh) / (w * q + hh), ax = ay * q;
  const over = Math.max(ax * w, ay * hh) / 980;   // a long line stays on the grid
  if (over > 1) { ax /= over; ay /= over; }
  const ox = (gx0 + gx1) / 2, oy = (gy0 + gy1) / 2, mx = (x0 + x1) / 2;
  const A = p => [ox + ax * (p[0] + k * (p[1] - cy) - mx), oy + ay * (p[1] - cy)];
  const back = z => { const y = (z[1] - oy) / ay; return [mx + (z[0] - ox) / ax - k * y, cy + y]; };
  const { runs, len } = sampleStrokes(strokes.map(s1 => (s1 || []).map(A)), S.sample);
  return { A, back, ax, ay, k, q, size, odd: Math.abs(Math.log((gw / gh) / (w / hh))), runs, len, pts: runs.flat(), dtI: inkField(runs, t.w, t.h, t.cell) };
}
/** The best fit of the raw ink on a target: sized to its box, with the slant found taken out and the box measured again,
 *  or only sized (one scale). -> {f: frame, c, cost, rough?} */
export function fitInk(t, strokes, S = SHAPE, stop = Infinity) {
  const up = { ...S, slants: [0] }, fit = (f, o = up) => ({ f, ...align(t, f.pts, f.dtI, true, o, stop) });
  if (S.quick) return fit(inkFrame(t, strokes, S), S);
  // each slant with its own box (a slanted letter's box is wider than the letter): a quick look picks two
  const look1 = { ...up, sSteps: [1], quick: S.coarse };
  const few = (S.slants && S.slants.length ? S.slants : [0]).map(a => { const f = inkFrame(t, strokes, S, { k: Math.tan(a * Math.PI / 180) }); return [f, fit(f, look1).cost + (a ? S.slantBias : 0)]; })
    .sort((a, b) => a[1] - b[1]).slice(0, 2);
  if (few[0][1] > stop) return { f: few[0][0], c: { s: 1, ci: [0, 0], cg: [0, 0], d: [0, 0] }, cost: few[0][1], rough: true };
  let best = null;
  const keep = b => { if (!best || (best.rough && !b.rough) || (!b.rough && b.cost < best.cost)) best = b; };
  for (const [f] of few) keep(fit(f));
  const one = inkFrame(t, strokes, S, { k: best.f.k, free: false });   // one scale only: a stray stroke can make the box a wrong guide
  if (Math.abs(Math.log(best.f.q)) > 0.03) keep(fit(one));
  return best;
}

// ---- look-alike difference regions ------------------------------------------------------------------
// The rival is shifted onto the target (best chamfer fit of its centre-line on the target's, whole
// cells, no scaling). own: target centre-line cells farther than diffPad from the rival's centre-line;
// other: the rival's centre-line cells farther than diffPad from the target's, in target space. Centre-
// lines, not filled shapes: the marks that tell look-alikes apart sit inside the thick font strokes.
// Cached per pair.
const diffCache = new WeakMap();
export function diffRegions(t, r, S = SHAPE) {
  let m = diffCache.get(t);
  if (!m) { m = new WeakMap(); diffCache.set(t, m); }
  if (m.has(r)) return m.get(r);
  const cell = t.cell, R = Math.round(150 / cell);
  let best = null;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    let c = 0;
    for (const p of r.skelPts) c += Math.min(CAP, look(t, t.dtK, [p[0] + dx * cell, p[1] + dy * cell]));
    for (const p of t.skelPts) c += Math.min(CAP, look(r, r.dtK, [p[0] - dx * cell, p[1] - dy * cell]));
    if (!best || c < best.c) best = { c, dx, dy };
  }
  const own = [], other = [];
  t.skel.forEach((i, k) => {
    const p = t.skelPts[k];
    const d = look(r, r.dtK, [p[0] - best.dx * cell, p[1] - best.dy * cell]);
    if (d > S.diffPad) own.push({ p, d, k });
  });
  for (const p of r.skelPts) {
    const q = [p[0] + best.dx * cell, p[1] + best.dy * cell];
    const d = look(t, t.dtK, q);
    if (d > S.diffPad) other.push({ p: q, d });
  }
  const out = { own, other, shift: [best.dx * cell, best.dy * cell] };
  m.set(r, out);
  return out;
}

// ---- marks: where two look-alikes' filled shapes differ (S20) ------------------------------------------
// The rival is moved onto the target as in diffRegions. own: the target's glyph cells farther than diffMark
// units from the rival's glyph, thinned to a centre-line; other: the same for the rival's glyph against the
// target's. Filled shapes, not centre-lines: an aspirate's tick or a dot is a short, thick mark that the
// centre-line pruning and the diffPad margin would swallow. Parts under diffMarkMin units are dropped.
// Also the two hypotheses' centre-lines (the pruned centre-line plus its marks) and their distance fields.
const markCache = new WeakMap();
export function markRegions(t, r, S = SHAPE) {
  let m = markCache.get(t);
  if (!m) { m = new WeakMap(); markCache.set(t, m); }
  const key = r;
  if (m.has(key) && m.get(key).pad === S.diffMark && m.get(key).min === S.diffMarkMin && m.get(key).sep === S.diffSep) return m.get(key);
  // the look-alike drawn in the target's frame (glyph.js frameRivals) needs no shift; else the centre-line fit
  const rf = r.inFrame && r.inFrame.get(t);
  const d = rf ? { shift: [0, 0] } : diffRegions(t, r, S);
  if (rf) r = rf;
  const { w, cell } = t;
  // a framed look-alike may have rows under the box (glyph.js `below`): the marks are found on the taller grid
  const h = Math.max(t.h, r.h);
  const sx = Math.round(d.shift[0] / cell), sy = Math.round(d.shift[1] / cell);
  const rAt = (field, x, y) => {   // the rival's field at target cell (x, y)
    const X = x - sx, Y = y - sy;
    if (X < 0 || Y < 0 || X >= r.w || Y >= r.h) return null;
    return field[Y * r.w + X];
  };
  const tAt = (field, x, y, out) => (y < t.h ? field[y * w + x] : out(y));
  const pad = S.diffMark / cell;
  const ownM = new Uint8Array(w * h), othM = new Uint8Array(w * h), rSk = new Uint8Array(w * h), tSk = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const rm = rAt(r.mask, x, y), rd = rAt(r.dtM, x, y);
    const tm = tAt(t.mask, x, y, () => 0), td = tAt(t.dtM, x, y, Y => t.dtM[(t.h - 1) * w + x] + (Y - t.h + 1));
    if (tm && (rd == null || rd > pad)) ownM[i] = 1;
    if (rm && td > pad) othM[i] = 1;
    if (rAt(r.graded, x, y)) rSk[i] = 1;
    if (tAt(t.graded, x, y, () => 0)) tSk[i] = 1;
  }
  const minCells = Math.ceil(S.diffMarkMin / cell);
  const keep = M => {
    const th = thin(M, w, h), seen = new Uint8Array(w * h), out = [];
    for (let i0 = 0; i0 < w * h; i0++) {
      if (!th[i0] || seen[i0]) continue;
      const comp = [], st = [i0]; seen[i0] = 1;
      while (st.length) {
        const i = st.pop(); comp.push(i);
        const x = i % w, y = (i / w) | 0;
        for (const [dx, dy] of N8) {
          const X = x + dx, Y = y + dy, j = Y * w + X;
          if (X >= 0 && Y >= 0 && X < w && Y < h && th[j] && !seen[j]) { seen[j] = 1; st.push(j); }
        }
      }
      if (comp.length >= minCells) out.push(...comp);
    }
    return out;
  };
  // a mark cell that lies within diffSep of the other glyph's centre-line cannot tell the two apart (a stroke
  // drawn a little to one side): dropped, then the short pieces left are dropped
  const sep = S.diffSep / cell, dR = edt(rSk, w, h), dT = edt(tSk, w, h);
  for (let i = 0; i < w * h; i++) { if (dR[i] <= sep) ownM[i] = 0; if (dT[i] <= sep) othM[i] = 0; }
  const own = keep(ownM), other = keep(othM);
  const pt = i => [((i % w) + 0.5) * cell, (((i / w) | 0) + 0.5) * cell];
  const Th = tSk, Rh = rSk;
  for (const i of own) Th[i] = 1;
  for (const i of other) Rh[i] = 1;
  const cellsOf = M => { const o = []; for (let i = 0; i < w * h; i++) if (M[i]) o.push(pt(i)); return o; };
  // fields over the taller grid; a grid-shaped stand-in so look() clamps to it
  const grid = { w, h, cell };
  const out = { pad: S.diffMark, min: S.diffMarkMin, sep: S.diffSep, framed: !!rf, shift: d.shift, own: own.map(pt), other: other.map(pt),
    th: cellsOf(Th), rh: cellsOf(Rh), grid, dtTh: edt(Th, w, h), dtRh: edt(Rh, w, h) };
  m.set(key, out);
  return out;
}

// ---- the difference-region check (S20) ---------------------------------------------------------------
// Judges the ink only where the target and one look-alike differ (markRegions). Window: the box around both
// marks, padded by diffWin. Two hypotheses there: the target's centre-line with its marks, and the look-
// alike's (moved onto the target). Each is fitted to the ink in the window on its own (shift up to diffShift,
// scale in diffScale about the window centre: a hand moves and resizes a small mark). Then:
//   ownMiss   share of the target's own mark cells the ink does not reach (within diffTol), target fit
//   otherHit  share of the look-alike's mark cells reached (within diffTol) by ink the target's centre-line
//             does not explain (farther than diffTol from it), look-alike fit
//   costT, costR  the symmetric capped chamfer cost of each hypothesis in the window
// ink: ink samples in target space (the grader's fit); cellToInk(q): target-space point -> distance to the
// ink. -> features, or null when the two glyphs have no mark of at least diffMarkMin units.
const LCAP = 80;
export function diffLocal(t, r, ink, cellToInk, S = SHAPE) {
  const mr = markRegions(t, r, S);
  const reg = [...mr.own, ...mr.other];
  if (!reg.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of reg) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const W = S.diffWin;
  const inW = p => p[0] >= x0 - W && p[0] <= x1 + W && p[1] >= y0 - W && p[1] <= y1 + W;
  const c0 = [(x0 + x1) / 2, (y0 + y1) / 2];
  const tc = mr.th.filter(inW), rc = mr.rh.filter(inW);
  const q = ink.filter(inW);
  if (!tc.length || !rc.length) return null;
  const tDist = p => look(mr.grid, mr.dtTh, p), rDist = p => look(mr.grid, mr.dtRh, p);
  const fwOf = f => p => [c0[0] + (p[0] - c0[0]) * f.k + f.d[0], c0[1] + (p[1] - c0[1]) * f.k + f.d[1]];
  const bwOf = f => p => [c0[0] + (p[0] - f.d[0] - c0[0]) / f.k, c0[1] + (p[1] - f.d[1] - c0[1]) / f.k];
  const costOf = (cells, dist, f) => {
    const fw = fwOf(f), bw = bwOf(f);
    let a = 0, b = 0;
    for (const p of cells) a += Math.min(LCAP, cellToInk(fw(p)));
    for (const p of q) b += Math.min(LCAP, dist(bw(p)) * f.k);
    return a / cells.length + (q.length ? b / q.length : LCAP);
  };
  const fit = (cells, dist) => {
    let bf = { k: 1, d: [0, 0] }, bc = costOf(cells, dist, bf);
    const [K0, K1] = S.diffScale, D = S.diffShift;
    for (const [step, kk] of [[D / 3, 1.08], [D / 6, 1.04], [D / 12, 1.02]]) {
      let moved = true;
      while (moved) {
        moved = false;
        for (const [dx, dy, k2] of [[step, 0, 1], [-step, 0, 1], [0, step, 1], [0, -step, 1], [0, 0, kk], [0, 0, 1 / kk]]) {
          const f = { k: Math.max(K0, Math.min(K1, bf.k * k2)), d: [bf.d[0] + dx, bf.d[1] + dy] };
          if (Math.hypot(f.d[0], f.d[1]) > D) continue;
          const c = costOf(cells, dist, f);
          if (c < bc - 1e-6) { bf = f; bc = c; moved = true; }
        }
      }
    }
    return { f: bf, cost: bc };
  };
  const T = fit(tc, tDist), R = fit(rc, rDist);
  const tol = S.diffTol;
  const fwT = fwOf(T.f), fwR = fwOf(R.f), bwT = bwOf(T.f);
  const ownMiss = mr.own.length ? mr.own.filter(p => cellToInk(fwT(p)) > tol).length / mr.own.length : null;
  // ink the target does not explain, then the look-alike's mark cells it reaches
  const loose = q.filter(p => tDist(bwT(p)) * T.f.k > tol);
  const near = p => loose.some(u => Math.hypot(u[0] - p[0], u[1] - p[1]) <= tol);
  const otherHit = mr.other.length ? mr.other.filter(p => near(fwR(p))).length / mr.other.length : null;
  return { costT: T.cost, costR: R.cost, ownLen: mr.own.length * t.cell, otherLen: mr.other.length * t.cell,
    ownMiss, otherHit, n: q.length, region: [x0, y0, x1, y1], marks: mr };
}

/** The verdict on diffLocal features. L = { k, hit, small }: the ink reads as the look-alike when, in the
 *  window round the differing marks, the look-alike fits the ink clearly better (costR < k * costT), or
 *  when the look-alike has a small mark of its own (no longer than `small` units: an aspirate tick, an
 *  inner dot) and more than `hit` of it is written with ink the target does not explain. Measured on the
 *  human-like and neat ink sets (checks/write/accuracy.txt, S20); the share of the target's own mark left
 *  unwritten (ownMiss) is kept as a feature for the feedback but did not separate well enough to judge by. */
export function diffVerdict(f, L) {
  if (!f || !L) return false;
  if (f.costR < f.costT * L.k) return true;
  return f.otherHit != null && f.otherLen <= L.small && f.otherHit > L.hit;
}

/** S20 feedback: where a target and a look-alike differ, for "teach the difference" (ladder.js).
 *  -> { text, rival, own: [pts], other: [pts], box: [x0, y0, x1, y1] (both marks, target space; the
 *  look-alike drawn in the target's frame shares it), where: 'under'|'over'|'left'|'right'|'inside',
 *  has: 'target'|'rival'|'both', small, sentence } or null when no mark is found. */
export function diffInfo(t, r, S = SHAPE, base = null) {
  if (!t || !r || !t.bbox) return null;
  const mr = markRegions(t, r, S);
  const own = mr.own, other = mr.other;   // both in target space (markRegions moves the look-alike onto it)
  const all = [...own, ...other];
  if (!all.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of all) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const len = Math.max(own.length, other.length) * t.cell;
  const has = own.length * t.cell >= S.diffMarkMin && other.length * t.cell >= S.diffMarkMin ? 'both'
    : own.length >= other.length ? 'target' : 'rival';
  // where: the marks' centre against the target's own box (the body both share)
  const [bx0, by0, bx1, by1] = t.bbox, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const fx = (cx - bx0) / Math.max(1, bx1 - bx0), fy = (cy - by0) / Math.max(1, by1 - by0);
  // a joined letter's subscript sits in the lower half of its own box: a mark there is "the lower part"
  const sub = t.text.includes('్') && fy > 0.5;
  const where = fy > 0.8 || sub ? 'under' : fy < 0.2 ? 'over' : fx < 0.2 ? 'left' : fx > 0.8 ? 'right' : 'inside';
  const small = len <= 90;
  // what to show: both glyphs (the look-alike in the target's frame when there is one) and the marks
  const rf = r.inFrame && r.inFrame.get(t);
  const v = [bx0, by0, bx1, by1];
  for (const b of [rf && rf.bbox, [x0, y0, x1, y1]]) if (b) { v[0] = Math.min(v[0], b[0]); v[1] = Math.min(v[1], b[1]); v[2] = Math.max(v[2], b[2]); v[3] = Math.max(v[3], b[3]); }
  const P = 80, view = [v[0] - P, v[1] - P, v[2] + P, v[3] + P];
  // S21 item 3: a joined letter's difference in its subscript: ring the subscript's own bounds, not the marks' window
  const sb = subBox(t, base);
  const tight = !!sb && inShare(all, sb, 2 * t.cell) >= 0.7;
  const ring = tight ? sb : ringBox(t, all, [x0, y0, x1, y1]);
  const ringR = tight && rf ? subBox(rf, base) : null;   // the look-alike's own subscript, in the same frame
  return { text: t.text, rival: r.text, own, other, box: [x0, y0, x1, y1], ring, ringR, tight, view, framed: !!rf, where, has, small,
    sentence: diffSentence(t.text, r.text, has, where, small) };
}

/** S20 review: what to ring. The marks' box, unless it covers more than RING_MAX of the glyph's box (ringing the
 *  whole glyph teaches nothing): then a joined letter keeps only marks in the lower part of its box (the
 *  subscript), and the ring is the densest window of half the glyph's width and height. */
export const RING_MAX = 0.45;
const bboxOf = pts => pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
export function ringBox(t, pts, box) {
  const [gx0, gy0, gx1, gy1] = t.bbox, gw = Math.max(1, gx1 - gx0), gh = Math.max(1, gy1 - gy0);
  const share = b => (Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])) / (gw * gh);
  if (share(box) <= RING_MAX || pts.length < 2) return box;
  let P = pts;
  if (t.text.includes('్')) {
    const low = pts.filter(p => p[1] > gy0 + 0.55 * gh);
    if (low.length >= 2) P = low;
    if (P !== pts && share(bboxOf(P)) <= RING_MAX) return bboxOf(P);
  }
  const hw = gw / 4, hh = gh / 4;
  let best = null, bn = -1;
  for (const c of P) {
    const inW = P.filter(p => Math.abs(p[0] - c[0]) <= hw && Math.abs(p[1] - c[1]) <= hh);
    if (inW.length > bn) { bn = inW.length; best = inW; }
  }
  return bboxOf(best);
}

/** S21 item 3: the subscript's own bounds in a joined letter (target space): the glyph's ink cells that lie more
 *  than SUB_GAP cells from the base letter drawn alone in the same frame (targets.js parts[0]). Null when there is
 *  no base, or nothing (or almost nothing) is left. */
export const SUB_GAP = 1.5;
export function subBox(t, base) {
  if (!t || !base || !t.mask || !base.dtM || base.w !== t.w || !t.text || !t.text.includes('్')) return null;
  const { w, h, cell, mask } = t;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i] || (y < base.h && base.dtM[i] <= SUB_GAP)) continue;   // same width and frame: the same cells
    n++;
    x0 = Math.min(x0, x * cell); y0 = Math.min(y0, y * cell); x1 = Math.max(x1, (x + 1) * cell); y1 = Math.max(y1, (y + 1) * cell);
  }
  return n >= 6 ? [x0, y0, x1, y1] : null;
}
const inShare = (pts, b, pad) => pts.length
  ? pts.filter(p => p[0] >= b[0] - pad && p[0] <= b[2] + pad && p[1] >= b[1] - pad && p[1] <= b[3] + pad).length / pts.length : 0;

// the plain sentence, from where the marks lie; a pair that needs its own words is listed in DIFF_SAY
const PLACE = { under: 'under it', over: 'on top', left: 'on its left', right: 'on its right', inside: 'inside it' };
export const DIFF_SAY = {
  // a dot (ర్థ) against a short line (ర్ధ) at the same place: "has a mark / does not" would mislead
  'ర్థ|ర్ధ': 'ర్థ has a dot inside its lower part; ర్ధ has a short line there.',
  'ర్ధ|ర్థ': 'ర్ధ has a short line inside its lower part; ర్థ has a dot there.',
};
// S25 D6: hand-written sentences keyed by an unordered pair of letter ids
const PAIRS = [
  ['na', 'sa', 'న closes at the top: its right side runs up into the tick. స stays open: its right side ends in a free tip, with a gap under the tick.'],
  ['ma', 'ya', 'మ has a small loop low on the left. య is wider and has a big round ring there.'],
  ['ra', 'ttha', 'ఠ is ర with a dot in the middle. ర is empty inside.'],
  ['pa', 'va', 'వ is closed at the top: its right side runs up into the tick. ప is open at the top: its body stops short and does not meet the tick.'],
  ['pa', 'ssa', 'ష is ప with one extra stroke that crosses the lower right corner and hangs below with a hook.'],
  ['pa', 'pha', 'ఫ is ప with a small stroke underneath. ప has nothing under it.'],
  ['va', 'ssa', 'వ is closed at the top. ష is open at the top, and one extra stroke crosses its lower right corner and hangs below with a hook.'],
  ['ba', 'bha', 'భ is బ with a tick on top and a small stroke underneath. బ has neither.'],
  ['ba', 'ja', 'In జ the top-left curl runs on to the right and ends in a second hook at the top right. బ has only the small curl at the top left.'],
  ['tha', 'dha', 'Both have a small stroke underneath. థ is round with a dot in the middle. ధ has no dot: it is ద with the stroke added.'],
  ['cha', 'chha', 'ఛ is చ with a small stroke underneath. చ has nothing under it.'],
  ['da', 'dda', "ద's right side comes down and closes the body. In డ the top stroke ends in a free tip at the upper right, and the bottom right curls into a small closed loop."],
  ['dda', 'ddha', 'ఢ is డ with a small stroke underneath. డ has nothing under it.'],
  ['a', 'aa', 'ఆ is అ with the right side pinched in at the middle: the top-right curl closes into a ring with a short tail.'],
  ['u', 'uu', 'ఊ is ఉ with a second upright stroke on top and an extra curl on the right.'],
  ['e', 'ee', 'ఏ is ఎ with one extra stroke on top.'],
  ['o', 'oo', 'ఓ is ఒ with one extra stroke on top.'],
  ['va', 'na', 'వ starts with a small closed loop at the lower left. న starts with a small open hook there.'],
  ['ra', 'na', 'ర is a plain round bowl. న has a small open hook at the lower left before the bowl.'],
  ['ba', 'o', 'The right side of బ runs up to the top. In ఒ it stops halfway up.'],
  ['a', 'ma', 'మ has a tick over its left part. అ has no tick.'],
  ['sign-i', 'sign-ii', 'The long ī sign is the short i curl with a second small twist added.'],
  ['sign-u', 'sign-uu', 'Both add a hook on the right. The long ū sign also has a bar that runs on to the right and ends in a small hanging ring.'],
  ['sign-e', 'sign-ee', 'The long ē sign is the short e bar with an extra upward tail.'],
  ['sign-o', 'sign-oo', 'The long ō sign is the short o curl with an extra upward tail.'],
  ['cl-ksa', 'cl-ksha', 'క్ష is one special shape, learnt whole. క్స is a plain క with a smaller స hanging at the lower right.'],
];
export const DIFF_IDS = new Map(PAIRS.map(([a, b, s]) => [[a, b].sort().join('|'), s]));
/** The hand-written sentence for two letter ids (either order), or null. */
export const pairSentence = (a, b) => (a && b ? DIFF_IDS.get([a, b].sort().join('|')) || null : null);

export function diffSentence(a, b, has, where, small) {
  if (DIFF_SAY[`${a}|${b}`]) return DIFF_SAY[`${a}|${b}`];
  const mark = small ? 'a small stroke' : 'an extra stroke';
  const at = PLACE[where] || 'there';
  if (has === 'target') return `${a} has ${mark} ${at}; ${b} does not.`;
  if (has === 'rival') return `${b} has ${mark} ${at}; ${a} does not.`;
  const part = { under: 'lower part', over: 'top', left: 'left side', right: 'right side', inside: 'middle' }[where] || 'shape';
  return `${a} and ${b} differ in the ${part}: copy the ${part} of ${a}.`;
}

// ---- S41 P6: which other letter did they write? (read only: never used to pass or fail) --------------------
export const OTHER = { near: 6, abs: 32, margin: 0.85, keep: 28, left: 0.5, like: 1.8 };
/** The letter of `cands` that a refused ink really is: of the few nearest in a quick look, the best fit that is good
 *  (cost at most `abs`), clearly better than the asked one's (`margin`) and, for a letter with stored strokes
 *  (entryOf), one the grade itself would accept. -> { text, cost, own } | null
 *  `keep`: a letter with a stroke left out that already fits this well is told about the stroke, not renamed. */
export function otherLetter(t, cands, strokes, stage = 'copy', { entryOf = null, missingStroke = null, O = OTHER } = {}) {
  const S = SHAPE, st = S.stages[stage];
  const raw = strokes.filter(s => s && s.length);
  if (!t || !t.skel.length || !raw.length || !st.norm) return null;
  const quick = { ...S, slants: [0], sSteps: [1], quick: S.nearBy };
  const seen = new Set([t.text]);
  const few = (cands || []).filter(r => r && r.skel && r.skel.length && !seen.has(r.text) && seen.add(r.text))
    .map(r => [r, fitInk(r, raw, quick).cost]).sort((a, b) => a[1] - b[1]).slice(0, O.near).map(x => x[0]);
  const { own, list } = fitCosts(t, few, strokes, stage) || { own: 0, list: [] };
  if (missingStroke && own <= O.keep) return null;
  // S44 A2: with a stroke left out only a letter that is far nearer; and never one of two look-alikes the ink cannot tell apart
  const good = list.filter(x => x.cost <= O.abs && x.cost < own * (missingStroke ? O.left : O.margin));
  for (const x of good) {
    const r = few.find(y => y.text === x.text), entry = entryOf ? entryOf(x.text) : null;
    const near = entry ? good.filter(y => y !== x && y.cost < x.cost * O.like).map(y => few.find(z => z.text === y.text)) : [];
    if (!entryOf || gradeShape(r, strokes, stage, { entry, rivals: near, parts: [], rivalQ: null }).ok) return { text: x.text, cost: x.cost, own };
  }
  return null;
}

// ---- design 3 #1: fit costs for the fail message (read only: never used to pass or fail) ----------------
/** The align cost (0 = the ink lies on the glyph's centre-line, each term capped at 120) of the ink against the
 *  target and each candidate, on the same ink field the grade uses. Used only to decide whether the message may
 *  name a look-alike (LOOK_NAME); the verdict is gradeShape's alone. */
export function fitCosts(t, cands, strokes, stage = 'copy', over = {}) {
  const S = { ...SHAPE, ...over };
  const st = { ...SHAPE.stages[stage], ...(over.stage || {}) };
  const { runs, len } = sampleStrokes(strokes, S.sample);
  const pts = runs.flat();
  if (!t || !t.skel.length || !pts.length || (len < S.minInk && pts.length < 2)) return null;
  const dtI = inkField(runs, t.w, t.h, t.cell), raw = strokes.filter(s => s && s.length);
  // S36: the better of the slanted and the upright fit: a slant picked in the cheap pass can end in a worse one
  const costOf = x => Math.min(...[S, { ...S, slants: [0] }].map(o => (st.norm && S.stretch && !x.hasCarrier ? fitInk(x, raw, o) : align(x, pts, dtI, st.norm && !x.hasCarrier, o)).cost));
  const own = costOf(t);
  const list = [];
  for (const r of cands || []) {
    if (!r || !r.skel || !r.skel.length || r === t || r.text === t.text || list.some(x => x.text === r.text)) continue;
    list.push({ text: r.text, cost: costOf(r) });
  }
  list.sort((a, b) => a.cost - b.cost);
  return { own, list };
}
/** design 3 #1: a look-alike is named only when its fit is clearly good (cost at most `abs`) and clearly better
 *  than the next candidate, the target included (cost at most `margin` x the next one's). A region verdict
 *  (the grader found the look-alike by the part where the two differ) counts as the margin when the
 *  look-alike's fit is not worse than the target's. Values from the align cost scale; see SPECS S29 B. */
export const LOOK_NAME = { abs: 25, margin: 0.6 };
export function nameLookAlike(costs, rival, regionVerdict = false, L = LOOK_NAME) {
  if (!costs || !rival) return false;
  const me = costs.list.find(x => x.text === rival);
  if (!me || !(me.cost <= L.abs)) return false;
  const others = [costs.own, ...costs.list.filter(x => x !== me).map(x => x.cost)];
  const next = Math.min(...others);
  if (me.cost <= next * L.margin) return true;
  return !!regionVerdict && me.cost <= costs.own;
}

// ---- the stored strokes (S36): missing, mirrored, order ------------------------------------------------
/** Stroke data (its own frame) laid on the glyph: one scale from the two bounding boxes, centre to centre. */
export function fitStrokes(entry, t) {
  const pts = [...(entry && entry.strokes ? entry.strokes : []), ...(entry && Array.isArray(entry.ghost) ? entry.ghost : [])].flat();
  if (!pts.length || !t || !t.bbox) return null;
  const [x0, y0, x1, y1] = bboxOf(pts), [X0, Y0, X1, Y1] = t.bbox;
  const s = ((X1 - X0) + (Y1 - Y0)) / Math.max(1, (x1 - x0) + (y1 - y0));
  const ox = (X0 + X1) / 2 - s * (x0 + x1) / 2, oy = (Y0 + Y1) / 2 - s * (y0 + y1) / 2;
  return { s, ox, oy, map: p => [ox + s * p[0], oy + s * p[1]] };
}
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lenOf = p => p.reduce((a, q, i) => a + (i ? gap(q, p[i - 1]) : 0), 0);
function evenly(pts, n) {   // n points at even spacing along the line
  const L = lenOf(pts);
  if (pts.length < 2 || !L) return Array.from({ length: n }, () => pts[0]);
  const out = [pts[0]];
  let i = 1, acc = 0;
  for (let k = 1; k < n - 1; k++) {
    const want = L * k / (n - 1);
    while (i < pts.length - 1 && acc + gap(pts[i - 1], pts[i]) < want) { acc += gap(pts[i - 1], pts[i]); i++; }
    const f = Math.min(1, (want - acc) / (gap(pts[i - 1], pts[i]) || 1));
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const pairGap = (a, b) => a.reduce((s, p, i) => s + gap(p, b[i]), 0) / a.length;
const NP = 32;
const near = (pts, p) => pts.reduce((a, q) => Math.min(a, gap(p, q)), Infinity);
// Every stored stroke in writing order (the consonant under a sign first), in target space. own: its points
// that no other stroke passes (a tick that runs along the body's top is judged by its free part only).
const strokeCache = new WeakMap();
export function storedStrokes(t, entry, S = SHAPE) {
  let m = strokeCache.get(t);
  if (!m) { m = new WeakMap(); strokeCache.set(t, m); }
  if (m.has(entry)) return m.get(entry);
  const f = fitStrokes(entry, t), ghost = Array.isArray(entry.ghost) ? entry.ghost : [];
  const list = f ? [...ghost, ...entry.strokes].map((s, i) => ({ index: i - ghost.length, pts: s.map(f.map) })) : [];
  for (const s of list) {
    s.len = lenOf(s.pts); s.dot = s.len < S.dotLen; s.closed = !s.dot && gap(s.pts[0], s.pts[s.pts.length - 1]) <= 80;
    s.even = evenly(s.pts, Math.max(3, Math.round(s.len / 12)));
    s.n = evenly(s.pts, NP);
  }
  for (const s of list) {
    const o = list.filter(x => x !== s).flatMap(x => x.even);
    s.free = s.even.filter(p => !o.some(q => gap(p, q) <= S.strokeSep));
    if (s.free.length * 12 < S.strokeFree) s.free = s.even;
    // how near the ink must come: closer than the next stroke, or that one would count for this one
    const reach = p => Math.max(S.strokeTol[0], Math.min(S.strokeTol[1], S.strokeNear * near(o, p)));
    // the stored line runs a little beside the glyph's own centre-line in places: ink on the glyph counts too
    s.spots = s.free.map(p => {
      let b = null, d = S.strokeSnap;
      for (const q of t.skelPts) { const g = gap(p, q); if (g < d) { d = g; b = q; } }
      return b && near(o, b) >= near(o, p) * S.snapK ? [[p, reach(p)], [b, reach(b)]] : [[p, reach(p)]];
    });
  }
  m.set(entry, list);
  return list;
}
/** cost of the ink strokes (target space) against the stored ones: the best pairing of whole strokes in any order
 *  and direction (any), and as taught (same); null when the numbers of strokes differ (then: as one long line). */
function strokeOrder(list, ink) {
  const fw = ink.map(s => evenly(s, NP));
  if (ink.length !== list.length || ink.length > 7) {
    const A = evenly(ink.flat(), 96), B = evenly(list.flatMap(s => s.pts), 96);
    return { same: pairGap(A, B), any: Math.min(pairGap(A, B), pairGap([...A].reverse(), B)), pick: null };
  }
  const w = list.map(s => s.len), W = w.reduce((a, b) => a + b, 0);
  const cell = list.map((s, i) => fw.map(p => {
    const a = pairGap(p, s.n), b = pairGap([...p].reverse(), s.n);
    let f = a, r = b;
    // a closed ring may start anywhere on it
    if (s.closed) for (let k = 4; k < NP; k += 4) {
      const q = [...p.slice(k), ...p.slice(0, k)];
      f = Math.min(f, pairGap(q, s.n)); r = Math.min(r, pairGap([...q].reverse(), s.n));
    }
    if (s.dot) f = r = Math.min(f, r);
    return { f: f * w[i] / W, r: r * w[i] / W };
  }));
  let best = Infinity, pick = null;
  const go = (i, used, c, cur) => {
    if (c >= best) return;
    if (i === list.length) { best = c; pick = cur; return; }
    for (let j = 0; j < ink.length; j++) if (!(used >> j & 1)) go(i + 1, used | 1 << j, c + Math.min(cell[i][j].f, cell[i][j].r), [...cur, [j, cell[i][j].r < cell[i][j].f]]);
  };
  go(0, 0, 0, []);
  return { same: cell.reduce((a, r, i) => a + r[i].f, 0), any: best, pick };
}
/** Is the ink the letter turned round (left-right, or upside down)? The flipped ink then follows the stored strokes
 *  in the taught order and direction, clearly closer than the ink as it is follows them in any order. */
function flipped(t, list, ink, asIs, S) {
  const [x0, y0, x1, y1] = t.bbox;
  for (const [way, f] of [['mirror', p => [x0 + x1 - p[0], p[1]]], ['upside', p => [p[0], y0 + y1 - p[1]]]]) {
    const o = strokeOrder(list, ink.map(s => s.map(f)));
    if (o.same < S.flipMax && o.same < asIs.any * S.flipK) return way;
  }
  return null;
}
/** S44 A3: how far two lines are from the same shape, wherever they stand and whatever their size, drawn either way round
 *  (0 the same; 0.12 still alike) */
function lineGap(a, b) {
  const fit = s => {
    const p = evenly(s, NP), [x0, y0, x1, y1] = bboxOf(p), m = Math.max(1, x1 - x0, y1 - y0);
    return p.map(q => [(q[0] - (x0 + x1) / 2) / m, (q[1] - (y0 + y1) / 2) / m]);
  };
  const A = fit(a), B = fit(b), C = [...B].reverse(), far = X => A.reduce((s, p, i) => s + gap(p, X[i]), 0) / A.length;
  return Math.min(far(B), far(C));
}
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];

// ---- the grade ------------------------------------------------------------------------------------

/** S38: the look-alikes to judge for this ink: every one that is not in `near`, and the nearMax of `near` whose
 *  shape fits the ink best in a quick, upright, coarse fit (about 0.1 ms each). near: [target] | undefined. */
function nearestTo(rivals, near, fitOf, S) {
  if (!near || near.length <= S.nearMax) return rivals;
  const quick = { ...S, slants: [0], sSteps: [1], quick: S.nearBy };
  const cost = new Map(near.map(r => [r, r && r.skel.length ? fitOf(r, quick).cost : Infinity]));
  const out = new Set([...near].sort((a, b) => cost.get(a) - cost.get(b)).slice(S.nearMax));
  return rivals.filter(r => !out.has(r));
}

// S36 the margin of one look-alike, seen from one letter (a) against the other (b): the ink in a's size
function sideMargin(a, b, fit, S) {
  const { pts, dtI } = fit.f, c = fit.c, F = fwdOf(c), I = invOf(c), d = diffRegions(a, b, S);
  const near = o => look(a, dtI, I(o.p)) * c.s < o.d * S.diffNear;
  const share = cells => (cells.length * a.cell >= S.diffMin ? cells.filter(near).length / cells.length : null);
  const f = diffLocal(a, b, pts.map(F), q => look(a, dtI, I(q)) * c.s, S);
  const own = share(d.own), other = share(d.other);
  return (f ? Math.log(Math.max(1, f.costR) / Math.max(1, f.costT)) : 0) + (own ?? 1) - (other ?? 0);
}
// S45 F: the ink fits the letter turned left for right better, however its strokes were cut and in whatever order
function mirrorWins(t, mine, fitOf, S) {
  if (!S.mirrorK || !mine.f) return false;
  const m = mirrorOf(t), quick = { ...S, slants: [0], sSteps: [1], quick: S.coarse };
  if (fitOf(m, quick).cost > fitOf(t, quick).cost * S.mirrorK) return false;
  const his = fitOf(m);
  return !his.rough && marginOf(t, m, mine, his, null, { ...S, margin: { ...S.margin, one: false } }) < S.mirrorM;
}
// S44: seen from both letters. A look-alike with one part more, sized to the asked letter's box, loses its place there;
// sized to its own box it is plainly itself
function marginOf(t, r, mine, his, raw, S) {
  const W = 2 * Math.log(Math.max(1, his.cost) / Math.max(1, mine.cost));
  const a = sideMargin(t, r, mine.f ? mine : { ...mine, f: raw }, S), b = his.f ? sideMargin(r, t, his, S) : -a;
  if (S.margin.one) return W + a - S.margin.at;
  let m = W + (a - b) / 2 - S.margin.at;
  if (his.cost < mine.cost * S.margin.whole) m = Math.min(m, W);
  return m;
}

// ---- S45 F: which loops are closed, and on which side ---------------------------------------------------
/** The letter turned left for right, as a letter to hold the ink against (kept per letter). */
const mirrorCache = new WeakMap();
export function mirrorOf(t) {
  let m = mirrorCache.get(t);
  if (!m) {
    const { w, h, cell } = t, row = a => { const o = a.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = a[y * w + w - 1 - x]; return o; };
    const skel = t.skel.map(i => i - i % w + w - 1 - i % w);
    m = { text: t.text, w, h, cell, len: t.len, mask: row(t.mask), sk: row(t.sk), graded: row(t.graded), dtM: row(t.dtM), dtK: row(t.dtK), skel,
      skelPts: skel.map(i => [((i % w) + 0.5) * cell, (((i / w) | 0) + 0.5) * cell]), bbox: [BOX - t.bbox[2], t.bbox[1], BOX - t.bbox[0], t.bbox[3]], hasCarrier: false };
    mirrorCache.set(t, m);
  }
  return m;
}
/** The closed areas a line of points makes, drawn with a pen r cells round (r 4 closes a gap of about 70 units): [{n: cells, c: middle}] */
function closedAreas(pts, w, cell, r) {
  const m = new Uint8Array(w * w), pen = [], out = [], stack = new Int32Array(w * w);
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 0.5) pen.push([x, y]);
  for (const p of pts) {
    const X = (p[0] / cell) | 0, Y = (p[1] / cell) | 0;
    for (const [x, y] of pen) { const a = X + x, b = Y + y; if (a >= 0 && b >= 0 && a < w && b < w) m[b * w + a] = 1; }
  }
  for (let i = 0; i < w * w; i++) {
    if (m[i]) continue;
    let k = 0, n = 0, sx = 0, sy = 0, edge = false;
    stack[k++] = i; m[i] = 1;
    while (k) {
      const j = stack[--k], x = j % w, y = (j / w) | 0;
      n++; sx += x; sy += y;
      if (!x || !y || x === w - 1 || y === w - 1) edge = true;
      if (x && !m[j - 1]) { m[j - 1] = 1; stack[k++] = j - 1; }
      if (x < w - 1 && !m[j + 1]) { m[j + 1] = 1; stack[k++] = j + 1; }
      if (y && !m[j - w]) { m[j - w] = 1; stack[k++] = j - w; }
      if (y < w - 1 && !m[j + w]) { m[j + w] = 1; stack[k++] = j + w; }
    }
    if (!edge && n > 4) out.push({ n, c: [(sx / n + 0.5) * cell, (sy / n + 0.5) * cell] });
  }
  return out;
}
const areaAt = (list, c, d) => list.some(a => a.n < 1000 && gap(a.c, c) < d);
// The small closed loops of the printed letter (its big round body is none): where, and whether the letter has a loop
// much like it on the other side (twin), closed too (both) or open. spots: every place that may close
const loopCache = new WeakMap();
function loopsOf(t, list, S) {
  let m = loopCache.get(t);
  if (m) return m;
  const O = S.loops, thin = closedAreas(t.skelPts, t.w, t.cell, 0), wide = closedAreas(list.flatMap(s => s.even).flatMap((p, i, a) => (i && gap(p, a[i - 1]) < 30 ? [[(p[0] + a[i - 1][0]) / 2, (p[1] + a[i - 1][1]) / 2], p] : [p])), t.w, t.cell, 4);
  const [x0, , x1] = t.bbox, mid = (x0 + x1) / 2, all = thin.filter(a => a.n >= O.min && a.n < O.max);
  const spots = [...thin, ...closedAreas(t.skelPts, t.w, t.cell, 4), ...closedAreas(t.skelPts, t.w, t.cell, 6)];
  const eyes = all.filter(a => areaAt(wide, a.c, O.near)).map(a => {
    const twin = [x0 + x1 - a.c[0], a.c[1]], rad = Math.sqrt(a.n / Math.PI) * t.cell * 1.5 + 10;
    const ring = t.skelPts.filter(p => gap(p, a.c) < rad), like = ring.filter(p => look(t, t.dtK, [x0 + x1 - p[0], p[1]]) < 45).length / Math.max(1, ring.length);
    const both = all.some(b => b !== a && gap(b.c, twin) < 90), lone = !both && spots.some(b => b.n > 60 && gap(b.c, twin) < 90);   // lone: that side closes in the right letter too
    return { c: a.c, ring, side: a.c[0] < mid ? 'left' : 'right', other: a.c[0] < mid ? 'right' : 'left', twin: Math.abs(a.c[0] - mid) > 60 && like >= O.twin && !lone ? twin : null, both };
  });
  m = { any: all.length > 0, eyes, spots };
  loopCache.set(t, m);
  return m;
}
/** Ink (target space) whose loops are closed on the wrong side. -> {bad: a sentence that refuses it} | {note: what a pass says} | null */
function loopCheck(t, list, runs, S) {
  const L = loopsOf(t, list, S);
  if (!L.any) return null;
  const O = S.loops, pts = [], areas = {};
  for (const r of runs) r.forEach((p, i) => { if (i) pts.push([(p[0] + r[i - 1][0]) / 2, (p[1] + r[i - 1][1]) / 2]); pts.push(p); });
  const at = r => (areas[r] ||= closedAreas(pts, t.w, t.cell, r)), closed = c => areaAt(at(0), c, O.near) || areaAt(at(4), c, O.near);
  let note = null;
  for (const e of L.eyes) {
    if (!e.twin) continue;
    const here = closed(e.c), there = closed(e.twin);
    if (!e.both && there && !here) return { bad: `The closed loop goes on the ${e.side}.` };
    if (!e.both && there && areaAt(at(0), e.twin, O.near)) return { bad: `The loop on the ${e.other} stays open.` };
    if (!e.both && there) note ||= `leave the loop on the ${e.other} open`;
    if (!here && !areaAt(at(7), e.c, O.near)) {
      // a curl stands there, only open the wrong way (a loop merely off its place is no reason to refuse)
      if (e.both && there && e.ring.filter(q => pts.some(p => gap(p, q) < 40)).length > e.ring.length * O.curl) return { bad: `Close the loop on the ${e.side}.` };
      note ||= `close the loop on the ${e.side}`;
    }
  }
  const more = note ? null : at(0).find(a => a.n >= O.extra && a.n < O.max && !areaAt(L.spots, a.c, O.near + 10));
  if (more) note = `leave the curl ${placePhrase(regionName(more.c, t.bbox))} open`;
  return note ? { note } : null;
}
// S45 F: the share of a stored stroke's free part that has ink going its way: a short upright stroke whose tick stands
// where the bar should be does not write the bar
function alongShare(s, inkT, S) {
  const way = (a, i) => { const p = a[Math.max(0, i - 2)], q = a[Math.min(a.length - 1, i + 2)], l = gap(p, q) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
  const free = new Set(s.free);
  let n = 0, hit = 0;
  s.even.forEach((p, i) => {
    if (!free.has(p)) return;
    const d = way(s.even, i);
    n++;
    if (inkT.some(r => r.some((q, k) => { if (Math.abs(q[0] - p[0]) > S.strokeTol[1] || gap(q, p) > S.strokeTol[1]) return false; const e = way(r, k); return Math.abs(e[0] * d[0] + e[1] * d[1]) > S.dirCos; }))) hit++;
  });
  return n ? hit / n : 1;
}
// S45 F: ink turned about its own middle, and what a grade of it says in the ink as it was written
const turnBy = (deg, m) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return p => [m[0] + c * (p[0] - m[0]) - s * (p[1] - m[1]), m[1] + s * (p[0] - m[0]) + c * (p[1] - m[1])]; };
function tilted(t, strokes, stage, over, S) {
  const raw = strokes.filter(s => s && s.length), b = bboxOf(raw.flat()), m = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const quick = { ...S, slants: [0], sSteps: [1], quick: S.coarse }, cost = q => fitInk(t, q, quick).cost;
  const base = cost(raw);
  let best = null;
  for (const deg of S.tilt.deg) { const q = raw.map(s => s.map(turnBy(deg, m))), v = cost(q); if (!best || v < best.v) best = { deg, q, v }; }
  if (!best || best.v > base * S.tilt.gain) return null;
  const r = gradeOnce(t, best.q, stage, over);
  if (!r.ok) return null;
  // turning must not help the asked letter alone: no other letter may fit the ink as it stands as well as this one fits it turned
  const few = [...new Set([...(over.rivals || []), ...(over.others || [])])].filter(x => x && x !== t && x.skel.length && x.text !== t.text).map(x => [x, fitInk(x, raw, quick).cost]).sort((a, b) => a[1] - b[1]).slice(0, S.other.near);
  if (few.some(([x]) => fitInk(x, raw, S).cost < r.cost * S.tilt.others)) return null;
  const fwd = turnBy(best.deg, m), back = turnBy(-best.deg, m);
  return { ...r, tilt: best.deg, map: p => r.map(fwd(p)), inv: q => back(r.inv(q)), extra: r.extra.map(e => e.map(back)) };
}
// S44: the stored strokes lie on the printed letter, so they can say which stroke is missing
export function strokesFit(t, entry, S = SHAPE) {
  const list = storedStrokes(t, entry, S);
  return list.length > 0 && list.every(s => s.pts.reduce((a, p) => a + near(t.skelPts, p), 0) / s.pts.length <= S.strokesOff);
}
export function gradeShape(t, strokes, stage = 'copy', over = {}) {
  // a syllable with a sign, a sign, a joined letter: no stored strokes tell its neighbours apart (పి and వీ), so its
  // proportions count. It is checked as before S44; when that refuses small or large ink, once more at the model's size
  if (!over.entry && over.stretch === undefined && (over.stage || SHAPE.stages[stage]).norm !== false && !t.hasCarrier) {
    const a = gradeOnce(t, strokes, stage, { ...over, stretch: null });
    const p = strokes.flat(), B = p.length && t.skel.length ? bboxOf(p) : null;
    const k = B ? Math.max((B[2] - B[0]) / (t.bbox[2] - t.bbox[0]), (B[3] - B[1]) / (t.bbox[3] - t.bbox[1])) : 1;
    if (a.ok || a.why[0] === 'empty' || k > 0.7 && k < 1.3) return a;
    const b = gradeOnce(t, strokes, stage, { ...over, stretch: [1, 1] });
    return b.ok || b.small || k < SHAPE.sMin ? b : a;
  }
  const own = { ...SHAPE, ...over }, r = twoLooks(t, strokes, stage, over, own);
  if (r.ok || r.small || !own.again || !own.tilt || r.odd == null || r.why.some(w => !own.again.why.includes(w) && !(w === 'mirror' && r.turned === 'side')) || (r.rival && !(r.margin != null && r.margin > own.again.tie))) return r;
  const u = tilted(t, strokes, stage, over, own);
  return u || r;
}
function twoLooks(t, strokes, stage, over, own) {
  const r = gradeOnce(t, strokes, stage, over);
  // S44 A1: ink with about the letter's own proportions gets a second look as it is, sized by one scale only: stretching
  // a loosely drawn letter to the exact box can move a small part
  if (r.ok || r.small || !own.again || r.odd == null || r.odd > own.again.odd || r.why.some(w => !own.again.why.includes(w)) || (r.rival && !(r.margin != null && r.margin > own.again.tie))) return r;
  const u = gradeOnce(t, strokes, stage, { ...over, stretch: [1, 1], margin: { ...own.margin, ...own.again.margin, at: Math.max(own.margin.at, own.again.margin.at) } });
  return u.ok ? u : r;
}
function gradeOnce(t, strokes, stage, over) {
  // the stored strokes are the whole letter: no use for a sign graded alone beside a printed consonant
  const entry = over.entry && over.entry.strokes && over.entry.strokes.length && !t.hasCarrier ? over.entry : null;
  const S = { ...SHAPE, ...over };
  // a word's box holds a cut piece of the line: straightening each piece by itself let wrong letters through
  if (over.subRivals && !over.slants) S.slants = [0];
  const st = { ...SHAPE.stages[stage], ...(over.stage || {}) };
  let { runs, len } = sampleStrokes(strokes, S.sample);
  let pts = runs.flat();
  const fail = (hint, why) => ({ ok: false, q: 0, stars: 0, R: 0, P: 0, L: 0, C: 0, s: 1, missing: [], extra: [], hint, region: null, why, map: p => p, inv: p => p, close: false, missingStroke: null, mirrored: false, place: null, order: null, first: null });
  if (!t.skel.length) return fail('Nothing to grade.', ['target']);
  if (!pts.length || len < S.minInk && pts.length < 2) return fail('Write the letter in the box.', ['empty']);

  let dtI = inkField(runs, t.w, t.h, t.cell);
  const norm = st.norm && !t.hasCarrier;
  // S44 A1: from here on the ink is the ink at the model's size (A: raw ink -> it, back: the way back)
  const raw = strokes.filter(s => s && s.length), sized = !!(norm && S.stretch), rawPts = pts, rawDt = dtI;
  const fitOf = (r, o = S, stop = Infinity) => (sized && !r.hasCarrier ? fitInk(r, raw, o, stop) : align(r, rawPts, rawDt, st.norm && !r.hasCarrier, o, stop));
  const mine = fitOf(t), bc = mine.c, bcost = mine.cost;
  let ink = raw, A = p => p, back = p => p, size = 1;
  if (mine.f) { ({ runs, len, pts, dtI, A, back, size } = mine.f); ink = raw.map(s => s.map(A)); }
  const fwd = fwdOf, inv = invOf;
  const cellPt = i => [((i % t.w) + 0.5) * t.cell, (((i / t.w) | 0) + 0.5) * t.cell];
  const skelPts = t.skelPts;

  const measure = c => {
    const F = fwd(c), I = inv(c);
    const dq = skelPts.map(q => look(t, dtI, I(q)) * c.s);
    const hit = dq.map(d => d <= st.tolR);
    const inside = pts.map(p => look(t, t.dtM, F(p)) <= st.tolP);
    const R = hit.filter(Boolean).length / hit.length;
    const P = inside.filter(Boolean).length / inside.length;
    return { c, dq, hit, inside, R, P, F: R + P ? 2 * R * P / (R + P) : 0 };
  };
  // S38: of the many other letters it could be (over.near, targets.js) only the few nearest to this ink are judged
  const rivals = nearestTo(over.rivals || [], over.near, fitOf, S);
  // a look-alike letter that fits the ink clearly better than the target: the learner wrote that one
  let rival = null;
  const byMargin = !!(entry && S.margin && !over.probe);
  const held = new Map();   // ... and that fit (fitInk)
  const fits = new Map();   // look-alikes near enough to be judged by the margin -> whole-fit cost
  if (byMargin) for (const r of rivals) {
    if (!r || !r.skel.length || r === t) continue;
    const a = fitOf(r, S, bcost * S.margin.far * 1.4 + 6);
    if (!a.rough && a.cost <= bcost * S.margin.far) { fits.set(r, a.cost); held.set(r, a); }
  } else for (const r of rivals) {
    if (!r || !r.skel.length || r === t) continue;
    const rc = fitOf(r).cost;
    const wins = over.near && over.near.includes(r) ? rc < bcost * S.nearK : rc < bcost * S.rivalK - S.rivalD;
    if (wins && (!rival || rc < rival.cost)) rival = { t: r, cost: rc };
  }
  const best = measure(bc);
  const { c, P } = best;
  let { R } = best;
  const tolM = st.tolM ?? st.tolR;   // missing parts: a tighter tolerance than recall
  // review r3 #3: a conjunct's joined letter is graded as its own region: its centre-line cells (the cells
  // the base letter alone lacks) get a local refit (shift and scale about their centre, on top of the
  // shared fit), so a slightly moved or smaller joined letter is not "missing"; the base keeps the shared fit
  let sub = null;
  if (S.subFit && (over.parts || []).length) {
    const r0 = over.parts[0];
    const d0 = r0 && r0.skel.length ? diffRegions(t, r0, S) : null;
    if (d0 && d0.own.length * t.cell >= S.diffMin * 10) {
      const I = inv(c), cs = centroid(d0.own.map(o => o.p));
      const at = (o, f) => [cs[0] + (o.p[0] - cs[0]) * f.k + f.d[0], cs[1] + (o.p[1] - cs[1]) * f.k + f.d[1]];
      const cost = f => d0.own.reduce((a, o) => a + Math.min(CAP, look(t, dtI, I(at(o, f))) * c.s), 0) / d0.own.length;
      let bf = { k: 1, d: [0, 0] }, bfc = cost(bf);
      const [D, K0, K1] = S.subFit;
      for (const [step, kk] of [[D / 3, 1.08], [D / 6, 1.04], [D / 12, 1.02]]) {
        let moved = true;
        while (moved) {
          moved = false;
          for (const [dx, dy, k2] of [[step, 0, 1], [-step, 0, 1], [0, step, 1], [0, -step, 1], [0, 0, kk], [0, 0, 1 / kk]]) {
            const f = { k: Math.max(K0, Math.min(K1, bf.k * k2)), d: [bf.d[0] + dx, bf.d[1] + dy] };
            if (Math.hypot(f.d[0], f.d[1]) > D) continue;
            const fc = cost(f);
            if (fc < bfc - 1e-6) { bf = f; bfc = fc; moved = true; }
          }
        }
      }
      for (const o of d0.own) best.dq[o.k] = Math.min(best.dq[o.k], look(t, dtI, I(at(o, bf))) * c.s);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const o of d0.own) { x0 = Math.min(x0, o.p[0]); y0 = Math.min(y0, o.p[1]); x1 = Math.max(x1, o.p[0]); y1 = Math.max(y1, o.p[1]); }
      const pad = S.diffPad;
      // a target-space point in the joined letter's area maps through its refit
      const local = q => (q[0] >= x0 - pad && q[0] <= x1 + pad && q[1] >= y0 - pad && q[1] <= y1 + pad ? at({ p: q }, bf) : q);
      sub = { fit: bf, cells: d0.own.length, local };
    }
  }
  if (sub) R = best.dq.filter(d => d <= st.tolR).length / best.dq.length;
  const hit = best.dq.map(d => d <= tolM);
  const F = fwd(c);
  // look-alikes, by the regions where the two glyphs differ
  if (S.diff && (byMargin ? fits.size : !rival || over.probe)) {
    const I = inv(c);
    const cellToInk = q => look(t, dtI, I(q)) * c.s;
    let inkT = null;
    // a cell counts as written when the ink passes nearer to it than half its distance to the other glyph
    const near = o => look(t, dtI, I(sub ? sub.local(o.p) : o.p)) * c.s < o.d * S.diffNear;
    const regionShare = cells => (cells.length * t.cell >= S.diffMin ? cells.filter(near).length / cells.length : null);
    const isSub = r => !!(over.subRivals && over.subRivals.includes(r));
    for (const r of rivals) {
      if (!r || !r.skel.length || r === t) continue;
      if (byMargin && !fits.has(r)) continue;
      if (over.near && over.near.includes(r)) continue;   // S38: another letter altogether, judged on the whole fit above
      const d = diffRegions(t, r, S);
      if (byMargin) {
        const m = marginOf(t, r, mine, held.get(r), { runs, pts, dtI }, S);
        if (m < 0 && (!rival || m < rival.m)) rival = { t: r, cost: fits.get(r), m, d };
        continue;
      }
      if (over.probe || S.diffL) {
        inkT ||= pts.map(F);
        const f = diffLocal(t, r, inkT, cellToInk, S);
        if (over.probe) {
          const { marks, ...fx } = f || {};
          over.probe.push({ t: t.text, r: r.text, g: fitOf(r).cost / Math.max(1e-6, bcost), cost: bcost, ownS: regionShare(d.own), otherS: regionShare(d.other), ...fx });
        }
        // a word cell's look-alike joined letters (over.subRivals) take the joined-letter verdict (diffLSub)
        const L = isSub(r) && S.diffLSub ? S.diffLSub : S.diffL;
        if (f && L && !rival && diffVerdict(f, L)) { rival = { t: r, cost: null, local: f, d }; if (!over.probe) break; }
      }
      if (rival) continue;
      const ow = regionShare(d.own), ot = regionShare(d.other);
      const ownBad = ow != null && ow < S.diffOwn, otherBad = ot != null && ot > S.diffOther;
      // review r3 #3 (diffK, joined letters): a region verdict counts only when the look-alike also fits the
      // ink about as well as the target (its cost under diffK x the target's)
      // (a word cell's look-alike joined letters take the joined letters' guard: diffKSub)
      const dK = isSub(r) && S.diffKSub != null ? S.diffKSub : S.diffK;
      if ((ownBad || otherBad) && dK != null && fitOf(r).cost > bcost * dK) continue;
      if (ownBad || otherBad) { rival = { t: r, cost: null, own: ownBad, other: otherBad, d }; if (!over.probe) break; }
    }
  }
  // S19: a part of the target written alone (a conjunct's base letter without the joined letter): the
  // cells only the target has (diffRegions own) are mostly unwritten, or the part fits the ink better
  let part = null;
  for (const r of over.parts || []) {
    if (!r || !r.skel.length || r === t) continue;
    const d = diffRegions(t, r, S);
    if (d.own.length * t.cell < S.diffMin * 10) continue;
    const I = inv(c);
    const near = o => look(t, dtI, I(o.p)) * c.s < Math.max(o.d * S.diffNear, st.tolR);
    const share = d.own.filter(near).length / d.own.length;
    // review r3 #3: or the part alone fits the ink clearly better than the whole conjunct (a base letter
    // written alone is stretched over the whole conjunct when normalised, so its share can look written)
    const pc = S.partK != null ? fitOf(r).cost : Infinity;
    if (share < S.partOwn || pc < bcost * S.partK) {
      part = { t: r, share, region: regionName(centroid(d.own.map(o => o.p)), t.bbox) };
      break;
    }
  }

  // missing runs: 8-connected centre-line cells not reached
  const miss = new Uint8Array(t.w * t.h);
  t.skel.forEach((i, k) => { if (!hit[k]) miss[i] = 1; });
  const missing = [];
  const seen = new Uint8Array(t.w * t.h);
  for (const i0 of t.skel) {
    if (!miss[i0] || seen[i0]) continue;
    const comp = [], stack = [i0];
    seen[i0] = 1;
    while (stack.length) {
      const i = stack.pop(); comp.push(i);
      const x = i % t.w, y = (i / t.w) | 0;
      for (const [dx, dy] of N8) {
        const X = x + dx, Y = y + dy, j = Y * t.w + X;
        if (X >= 0 && Y >= 0 && X < t.w && Y < t.h && miss[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    missing.push(comp.map(cellPt));
  }
  missing.sort((a, b) => b.length - a.length);
  const missLen = missing.length ? missing[0].length * t.cell : 0;

  // extra runs: consecutive ink samples outside the glyph (+ tolP)
  const extra = [];
  let k = 0;
  for (const r of runs) {
    let cur = [];
    for (const p of r) {
      if (!best.inside[k++]) cur.push(p);
      else if (cur.length) { extra.push(cur); cur = []; }
    }
    if (cur.length) extra.push(cur);
  }
  extra.sort((a, b) => b.length - a.length);
  const extraLen = extra.length ? (extra[0].length - 1) * S.sample : 0;

  const L = len * c.s / t.len;
  let Cs = 0;
  for (const p of pts) Cs += Math.min(look(t, t.dtK, F(p)), st.tolR);
  const C = 1 - Cs / pts.length / st.tolR;
  const [wR, wP, wC] = S.weights;
  const q = Math.round(100 * Math.max(0, Math.min(1, wR * R + wP * P + wC * C)));

  const why = [];
  if (R < st.Rmin) why.push('recall');
  if (P < st.Pmin) why.push('precision');
  if (L < S.lenMin) why.push('short');
  if (L > S.lenMax) why.push('long');
  if (missLen > S.missMax) why.push('missing');
  if (extraLen > S.extraMax) why.push('extra');

  // S19 rival margin: a look-alike that passes on the same ink with a score at least rivalQ above the
  // target's own: the ink reads as that look-alike (null: off)
  // (only when the ink otherwise passes: a failed letter needs no look-alike name, and this keeps grading fast)
  if (!byMargin && !rival && S.rivalQ != null && !why.length && !part) {
    for (const r of rivals) {
      if (!r || !r.skel.length || r === t) continue;
      // only a look-alike that is the target plus a mark (its own-only centre-line under rivalQOwn units)
      if (S.rivalQOwn != null && diffRegions(t, r, S).own.length * t.cell > S.rivalQOwn) continue;
      const g = gradeShape(r, strokes, stage, { ...over, rivals: [], parts: [], rivalQ: null });
      if (g.ok && g.q - q >= S.rivalQ) { rival = { t: r, cost: null, q: g.q }; break; }
    }
  }

  // S44: any other letter of the course (over.others), when the ink fits the asked one badly: one that fits far better is
  // what was written (a right letter's cost against its best other letter never got under 0.7, a wrong one's never over 0.45)
  if (byMargin && !rival && !why.length && !part && bcost > S.other.from) {
    const quick = { ...S, slants: [0], sSteps: [1], quick: S.nearBy };
    const few = (over.others || []).filter(r => r && r !== t && r.skel.length && r.text !== t.text && !rivals.includes(r)).map(r => [r, fitOf(r, quick).cost]).sort((a, b) => a[1] - b[1]).slice(0, S.other.near);
    for (const [r] of few) { const v = fitOf(r).cost; if (v < bcost * S.other.k && (!rival || v < rival.cost)) rival = { t: r, cost: v, far: true }; }
  }

  // S36: every stored stroke written, the letter the right way round
  let gone = [], turned = null, so = null, list = null, away = null, loop = null;
  if (entry && S.strokeCov != null) {
    list = storedStrokes(t, entry, S);
    const I = inv(c), along = runs.map(r => r.map(F));
    gone = list.filter(s => s.spots.filter(z => z.some(([p, r]) => look(t, dtI, I(p)) * c.s <= r)).length / s.spots.length < S.strokeCov || (S.dirCov && !s.dot && s.free.length >= S.dirFree && alongShare(s, along, S) < S.dirCov));
    if (gone.length) why.push('stroke');
    const inkT = ink.map(s => s.map(F));
    // also when something else failed: "facing the other way" is what helps then, not "a part is missing"
    so = strokeOrder(list, inkT);
    if (S.flipK) turned = flipped(t, list, inkT, so, S);
    if (!turned && !why.length && !rival && !part && size >= S.small) {   // S45 F: the letter by every rule so far
      loop = loopCheck(t, list, along, S);
      if (loop && loop.bad) turned = 'loops';
      else if (mirrorWins(t, mine, fitOf, S)) turned = 'side';
    }
    if (turned) why.push('mirror');
    // S44 A3: the first stroke the ink does not follow; not when one of the written strokes has its shape (then the
    // letter may only sit badly, and the stroke is there)
    else away = gone.find(s => s.index >= 0 && !s.dot && !ink.some(i => lineGap(i, s.pts) < S.alike)) || null;
  }
  if (rival) why.push('rival');
  if (part) why.push('part');
  // S44 A2: the right letter, only very small: said as that, and no failure
  const small = size < S.small && !why.length;
  if (small) why.push('small');
  const ok = !why.length;
  // WRT-05: only a look-alike stands in the way, and it is near a tie
  const diff = rival && !ok && !rival.far ? diffInfo(t, rival.t, S, (over.parts || [])[0] || null) : null;
  const close = !!(diff && diff.ring) && why.length === 1 && rival.m != null && rival.m > -S.margin.close;
  // the letter is right but for strokes not written (nothing written where nothing belongs)
  let missingStroke = null;
  if (gone.length && gone.length < list.length && !turned && !why.some(w => w === 'short' || w === 'precision' || w === 'extra' || w === 'long')) {
    // S44: one stroke fewer than the letter has: the one whose absence explains the ink best must be this one, or the place is not said
    const inkT = ink.map(s => s.map(F)), without = s => strokeOrder(list.filter(x => x !== s), inkT).any;
    const shapes = s => list.reduce((a, x) => a + (x === s || x.dot ? 0 : Math.min(...ink.map(i => lineGap(i, x.pts)))), 0);
    const sure = gone.length > 1 ? gone.length === list.length - inkT.length : inkT.length !== list.length - 1 || inkT.length > 6 || list.every(s => s === gone[0] || without(gone[0]) <= without(s) && (gone[0].dot || shapes(gone[0]) <= Math.max(0.08, shapes(s))));
    const s = gone[0], region = sure ? regionName(centroid(s.free), t.bbox) : null;
    missingStroke = { index: sure ? Math.max(-1, s.index) : -1, kind: s.dot && sure ? 'dot' : 'stroke', count: gone.length, region, phrase: sure ? placePhrase(region) : null, pts: sure ? s.pts : null };
  }

  const show = ok || small ? null : missingStroke && missingStroke.index >= 0 ? missingStroke : missingStroke ? null : away;
  let hint = null, region = null, plainHint = null, plainRegion = null;
  if (!ok) {
    // S25 D3 / D4: marks named by their line style, places as phrases; a scribble is not "a part is missing"
    // design 3 #1: the same message without the look-alike (plainHint) for when the screen may not name it
    const hintFor = rv => {
      const scribble = !rv && !part && why.includes('precision') && (why.includes('long') || extraLen > 2 * S.extraMax);
      const w = rv ? why : why.filter(x => x !== 'rival');
      let hn, rg = null;
      if (part) { rg = part.region; hn = `The lower part is missing: the joined letter goes ${placePhrase(rg)}.`; }
      else if (w.length === 1 && rv) hn = `That looks like ${rv.t.text}. Look at the model again.`;
      else if (scribble) hn = `That does not look like ${t.text} yet. Try again, or tap Show me.`;
      else if (w.includes('long') && !w.includes('recall')) hn = 'Too much ink: write each line once.';
      else if ((w.includes('recall') || w.includes('missing') || w.includes('short')) && missing.length) {
        rg = regionName(centroid(missing[0]), t.bbox);
        // S44 A2: every stroke is there, so nothing is missing: a part of it is off its place
        hn = entry && strokes.length >= entry.strokes.length ? `Look at ${sideOf(rg)}. The dashed line shows the shape there.` : `A part is missing ${placePhrase(rg)}. The dashed line shows the missing part.`;
      } else if (extra.length) {
        rg = regionName(centroid(extra[0].map(F)), t.bbox);
        hn = `There is extra ink ${placePhrase(rg)}: the ring of short dashes shows it.`;
      } else hn = 'Not quite. Look at the model and try again.';
      return { hn, rg, scribble };
    };
    const a = hintFor(rival);
    hint = a.hn; region = a.rg;
    const b = rival ? hintFor(null) : a;
    plainHint = b.hn; plainRegion = b.rg;
    // S36: a missing stroke first, then a letter turned round, then a look-alike's place (WRT-17: no other name)
    if (missingStroke) {
      const m = missingStroke, dot = m.kind === 'dot';
      hint = plainHint = !m.phrase ? 'One stroke is missing.' : m.count > 1 ? `${m.count} strokes are missing. One goes ${m.phrase}.` : `${dot ? `The dot ${m.phrase} is missing` : `One stroke is missing ${m.phrase}`}.`;
      region = plainRegion = m.region;
    } else if (turned) {
      hint = plainHint = turned === 'loops' ? loop.bad : turned === 'upside' ? 'This letter is upside down. Look at the model again.' : 'This letter faces the other way. Look at the model again.';
    } else if (rival && diff && diff.ring && why.length === 1) {
      const rg = regionName([(diff.ring[0] + diff.ring[2]) / 2, (diff.ring[1] + diff.ring[3]) / 2], t.bbox);
      if (close) hint = `Is this ${t.text} or ${rival.t.text}? Look at the ring.`;
      plainHint = `Look at ${sideOf(rg)} of the model. Yours differs there.`;
      plainRegion = rg;
    }
    if (a.scribble) why.push('scribble');
    if (small) { hint = plainHint = 'Right shape. Write it bigger.'; region = plainRegion = null; }
  }
  // S36 WRT-07: the right shape in another order or direction passes, with a word about the usual one
  let order = null, first = null;
  if (ok && so && so.pick) {
    order = so.same <= so.any * S.orderK + S.orderD ? 'ok' : 'other';
    if (order === 'other') {
      const i = Math.max(0, so.pick.findIndex(([j, r], k) => j !== k || (r && !list[k].dot))), s = list[i];
      const at = s.pts[0], rg = regionName(at, t.bbox), ph = placePhrase(rg);
      first = { index: s.index, region: rg, phrase: ph, at, reversed: so.pick[i][1],
        text: i === 0 ? `Right shape. Usual order: start ${ph}.` : `Right shape. The ${NTH[i] || 'next'} stroke usually starts ${ph}.` };
    }
  } else if (ok && so) order = so.same < S.orderNear ? 'ok' : null;   // lifted or joined strokes: only a clear yes
  // the one spot to ring on the pad (target space)
  const placeOf = () => {
    const pts = missingStroke ? missingStroke.pts : turned || part || why.includes('scribble') ? null : rival && why.length === 1 ? null : missing.length ? missing[0] : extra.length ? extra[0].map(F) : null;
    const box = pts ? bboxOf(pts) : !missingStroke && !turned && rival && why.length === 1 && diff ? diff.ring : null;
    if (!box) return null;
    const rg = missingStroke ? missingStroke.region : regionName([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], t.bbox);
    return { region: rg, phrase: placePhrase(rg), box };
  };
  // the pad's map without the slant and the stretch: one scale and a shift, the model's middle on the ink's
  let one = c.s, plain = p => [c.cg[0] + c.s * (p[0] - c.ci[0]) + c.d[0], F(p)[1]];
  if (mine.f) {
    one = c.s * Math.sqrt(mine.f.ax * mine.f.ay);
    const m = [(t.bbox[0] + t.bbox[2]) / 2, (t.bbox[1] + t.bbox[3]) / 2], i = back(inv(c)(m));
    plain = p => [m[0] + one * (p[0] - i[0]), m[1] + one * (p[1] - i[1])];
  }
  const note = ok && loop && loop.note ? loop.note : null;   // S45 F: it counts, with the loop to mind next time
  const stars = ok ? Math.min(note ? 1 : 3, order === 'other' ? 2 : 3, q >= S.stars[0] && C >= S.closeC ? 3 : q >= S.stars[1] ? 2 : 1) : 0;
  return {
    ok, q, stars, R, P, L, C, s: one, size, odd: mine.f && entry ? mine.f.odd : null, cost: bcost, margin: rival && rival.m != null ? rival.m : null, small, why, note, hint, region, plainHint, plainRegion, rival: rival ? rival.t.text : null, part: !!part,
    diff, missingStroke, firstOff: show && { index: show.index, pts: show.pts, of: list.filter(s => s.index >= 0).length }, place: ok ? null : placeOf(),
    missing: missing.filter(m => m.length * t.cell >= 30),
    extra: extra.filter(e => (e.length - 1) * S.sample >= 30).map(e => e.map(back)),
    map: plain, inv: q => back(inv(c)(q)), slant: Math.atan((mine.f && mine.f.k) || c.k || 0) * 180 / Math.PI, order, first, mirrored: !!turned, turned, close,
  };
}

// ---- centre-line as polylines (synthetic ink for tests) ------------------------------------------

export function skeletonPaths(t) {
  const { w, h, cell } = t;
  const left = Uint8Array.from(t.graded);
  const nb = i => {
    const x = i % w, y = (i / w) | 0, out = [];
    for (const [dx, dy] of N8) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < w && Y < h && left[Y * w + X]) out.push(Y * w + X);
    }
    return out;
  };
  const paths = [];
  const order = [...t.skel].sort((a, b) => nb(a).length - nb(b).length);   // endpoints first
  for (const s of order) {
    if (!left[s]) continue;
    const path = [s];
    left[s] = 0;
    let cur = s, prev = null;
    for (;;) {
      const n = nb(cur);
      if (!n.length) break;
      // prefer straight on
      let next = n[0];
      if (prev !== null && n.length > 1) {
        const dx0 = (cur % w) - (prev % w), dy0 = ((cur / w) | 0) - ((prev / w) | 0);
        let bestDot = -Infinity;
        for (const j of n) {
          const dot = ((j % w) - (cur % w)) * dx0 + (((j / w) | 0) - ((cur / w) | 0)) * dy0;
          if (dot > bestDot) { bestDot = dot; next = j; }
        }
      }
      left[next] = 0; path.push(next); prev = cur; cur = next;
    }
    const pts = path.map(i => [((i % w) + 0.5) * cell, (((i / w) | 0) + 0.5) * cell]);
    if (pts.length >= 2) paths.push(pts);
    else paths.push([[pts[0][0] - 8, pts[0][1]], [pts[0][0] + 8, pts[0][1]]]);   // a dot: a short dab
  }
  return paths;
}
