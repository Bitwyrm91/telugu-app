// ui/draw.js: letter drawing (task D3; SPECS S16 "D3", "Stroke check").
//
//   mountDraw(root, letterId, {onDone, onTraced, data, letter, inLesson, waitVisible}) -> {ready, destroy()}
//     waitVisible  the watch starts only once the box is 60 % on screen (Letters card, R5)
//     root      the element the panel goes in (its children are replaced)
//     onDone    "Done" was pressed (on the Letters card it closes the panel; in a lesson it continues)
//     onTraced  stage 2 (trace) is complete: every stroke passed once
//     data      the parsed strokes.json (else it is loaded through content.js)
//     letter    the letter object (else found in letters.json)
//     inLesson  true in the `letter_draw` step: no in-panel "Done" (the step has Continue / "Can't draw now")
//     ladder    S17: the writing ladder runs Watch + Trace here; no "Without the guide" after the trace
//     onStage   S17: called with the new stage name whenever it changes
//     onFail    S17: called after each failed stroke
//     ready     Promise<boolean>: false when the letter has no stroke data (nothing is shown)
//
// Three stages: watch (pen dot draws each stroke), trace (outline + dashed guide, every stroke
// checked), free (no outline or guide; a failed stroke shows its guide until it passes), then done.
// Test hooks on [data-draw]: data-stage = watch | trace | free | done, data-stroke = index of the
// current stroke, data-fails = fails on the current stroke, data-traced when stage 2 is complete,
// data-replays = pen-dot replays (after every second fail), data-busy while the pen dot is drawing,
// data-watched once the watch has played through, data-waiting until the box is seen (waitVisible);
// class is-drawable while a stroke can be drawn, is-finished when a stage's last stroke passed.
//
// The pure check (checkStroke, R1: start, tracking, coverage, hint choice) is exported for unit tests.

import * as content from '../content.js';
import { h, ensureStyles, confidenceMark } from '../ex/common.js';
import * as prog from '../write/progress.js';
import { isChecked } from '../write/review.js';
import { teNode } from './te.js';
import { strokeEntryOk } from '../exgen.js';

// ---- the stroke check (pure): moved to write/stroke.js (SPECS S17), re-exported here ----------

import { BOX, pathLength, distToPolyline, checkStroke, isRelaxed, HINTS } from '../write/stroke.js';
import * as strokeRules from '../write/stroke.js';
import { strokeTarget, getTarget, strokeFit, targetFor, placement, FAMILY } from '../write/glyph.js';
import { gradeShape } from '../write/shape.js';
export { BOX, N_POINTS, MIN_LEN, HINTS, pathLength, resample, distToSegment, distToPolyline, decimate, TUNING, checkStroke, isRelaxed } from '../write/stroke.js';
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- styles and small SVG helpers -----------------------------------------------------------------

let styled = false;
export function drawStyles() {
  ensureStyles();
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/draw.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, String(v));
  return n;
}
const ptsAttr = pts => pts.map(p => `${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`).join(' ');

export const DEFAULT_WIDTH = 56;
export const CHEVRON_STEP = 150;   // R6: one chevron about every 150 units of a finished stroke
export const BADGE = { hw: 26, hh: 34 };   // half size of a number badge (64-unit digit with its halo)

/** The first `frac` of a polyline (by arc length). */
export function cutAt(pts, frac) {
  const L = pathLength(pts) * frac;
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (acc + d >= L) {
      const t = d ? (L - acc) / d : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      return out;
    }
    acc += d; out.push(pts[i]);
  }
  return out;
}

/** R6: where the guide's arrowhead goes; a stroke that ends within 80 units of its start gets it at 88 %. */
export function arrowPath(pts) {
  return dist(pts[0], pts[pts.length - 1]) <= 80 ? cutAt(pts, 0.88) : pts;
}

function arrowHead(pts, size = 56) {
  const n = pts.length;
  const tip = pts[n - 1];
  let j = n - 2;
  while (j > 0 && dist(pts[j], tip) < size * 0.6) j--;
  const from = pts[Math.max(0, j)];
  const L = dist(from, tip) || 1;
  const ux = (tip[0] - from[0]) / L, uy = (tip[1] - from[1]) / L;
  const bx = tip[0] - ux * size, by = tip[1] - uy * size;
  const w = size * 0.55;
  return s('polygon', { class: 'draw-arrow',
    points: ptsAttr([[tip[0] + ux * size * 0.35, tip[1] + uy * size * 0.35], [bx - uy * w, by + ux * w], [bx + uy * w, by - ux * w]]) });
}

/** R6: positions along a stroke for chevrons, every CHEVRON_STEP units, clear of both ends. */
export function chevronSpots(pts, step = CHEVRON_STEP) {
  const L = pathLength(pts);
  const out = [];
  let acc = 0, i = 1;
  for (let want = step; want < L - 90; want += step) {
    while (i < pts.length && acc + dist(pts[i - 1], pts[i]) < want) { acc += dist(pts[i - 1], pts[i]); i++; }
    if (i >= pts.length) break;
    const a = pts[i - 1], b = pts[i], d = dist(a, b) || 1, t = (want - acc) / d;
    out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u: [(b[0] - a[0]) / d, (b[1] - a[1]) / d] });
  }
  return out;
}

function chevrons(pts, W) {
  const g = s('g', { class: 'draw-chevs' });
  const a = Math.max(12, W * 0.28);
  for (const { p, u } of chevronSpots(pts)) {
    const nx = -u[1], ny = u[0];
    const back = [p[0] - u[0] * a, p[1] - u[1] * a];
    g.append(s('polyline', { class: 'draw-chev',
      points: ptsAttr([[back[0] + nx * a, back[1] + ny * a], [p[0] + u[0] * a * 0.4, p[1] + u[1] * a * 0.4], [back[0] - nx * a, back[1] - ny * a]]) }));
  }
  return g;
}

/**
 * R6: number badges outside the glyph. For each stroke, the first position (radius outward, then
 * 8 directions starting behind the stroke's start) whose badge box is inside the box, touches no
 * glyph (`inside(x, y)` is true on the glyph) and no other badge or start dot.
 * -> [{x, y, hair}] (hair: the gap to the dot is over 60 units, so a hairline joins them).
 */
export function placeBadges(strokes, inside, { hw = BADGE.hw, hh = BADGE.hh, dotR = 30 } = {}) {
  const dots = strokes.map(p => p[0]);
  const placed = [];
  const hitsGlyph = (x, y) => {
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if (inside(x - hw + (2 * hw * i) / 4, y - hh + (2 * hh * j) / 4)) return true;
    }
    return false;
  };
  const rectDot = (x, y, d) => Math.hypot(Math.max(0, Math.abs(d[0] - x) - hw), Math.max(0, Math.abs(d[1] - y) - hh));
  return strokes.map((pts, k) => {
    const p = pts[0];
    const q = pts[Math.min(pts.length - 1, 3)];
    const back = Math.atan2(p[1] - q[1], p[0] - q[0]);
    const dirs = [0, 1, -1, 2, -2, 3, -3, 4].map(i => back + (i * Math.PI) / 4);
    let found = null;
    for (let r = 60; r <= 320 && !found; r += 10) {
      for (const a of dirs) {
        const x = p[0] + Math.cos(a) * r, y = p[1] + Math.sin(a) * r;
        if (x - hw < 8 || x + hw > BOX - 8 || y - hh < 8 || y + hh > BOX - 8) continue;
        if (dots.some(d => rectDot(x, y, d) < dotR + 6)) continue;
        if (placed.some(b => Math.abs(b.x - x) < 2 * hw + 6 && Math.abs(b.y - y) < 2 * hh + 6)) continue;
        if (hitsGlyph(x, y)) continue;
        found = { x, y };
        break;
      }
    }
    if (!found) {
      const x = Math.max(8 + hw, Math.min(BOX - 8 - hw, p[0] + Math.cos(back) * 70));
      const y = Math.max(8 + hh, Math.min(BOX - 8 - hh, p[1] + Math.sin(back) * 70));
      found = { x, y };
    }
    found.hair = rectDot(found.x, found.y, p) - dotR > 60;
    found.k = k;
    placed.push(found);
    return found;
  });
}

/** The glyph test for placeBadges: inside the outline path, or within reach of any stroke's ink. */
function glyphTest(entry, W) {
  const lines = [...entry.strokes, ...(Array.isArray(entry.ghost) ? entry.ghost : [])];
  const near = (x, y) => lines.some(l => distToPolyline([x, y], l) <= W / 2 + 4);
  let path = null, ctx = null;
  try {
    if (entry.outline && typeof Path2D !== 'undefined') {
      path = new Path2D(entry.outline);
      ctx = document.createElement('canvas').getContext('2d');
    }
  } catch { path = null; }
  return (x, y) => near(x, y) || !!(path && ctx && ctx.isPointInPath(path, x, y, 'nonzero'));
}

function startDot(p, cls = '', r = 30) {
  return s('circle', { class: `draw-start ${cls}`.trim(), cx: p[0], cy: p[1], r });
}

function badge(b, p, num, K = 1) {
  const g = s('g', { class: 'draw-badge' });
  if (b.hair) {
    const L = dist([b.x, b.y], p) || 1;
    const ux = (b.x - p[0]) / L, uy = (b.y - p[1]) / L;
    const m = Math.min(BADGE.hw, BADGE.hh) * K;
    g.append(s('line', { class: 'draw-hair', x1: p[0] + ux * 34 * K, y1: p[1] + uy * 34 * K, x2: b.x - ux * m, y2: b.y - uy * m }));
  }
  // S25 A5: the digit's size in the data frame follows the fit, so it is one size on screen
  const t = s('text', { class: 'draw-num', x: b.x, y: b.y, 'text-anchor': 'middle', 'dominant-baseline': 'central',
    ...(K !== 1 ? { style: `font-size:${Math.round(64 * K)}px;stroke-width:${Math.round(10 * K)}px` } : {}) });
  t.textContent = String(num);
  g.append(t);
  return g;
}

function inked(pts, cls) {
  const g = s('g', { class: cls });
  g.append(s('polyline', { class: 'draw-edge', points: ptsAttr(pts) }), s('polyline', { class: 'draw-fill', points: ptsAttr(pts) }));
  return g;
}

function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

const DIALOG = '.rp-backdrop, dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
/** R5: the animation pauses while the page is hidden or a dialog is open. */
function shouldPause() {
  if (typeof document === 'undefined') return false;
  if (document.hidden) return true;
  return [...document.querySelectorAll(DIALOG)].some(d => !d.hidden && d.getClientRects().length > 0);
}

/** R2/R3: the stroke width and the confidence label from an entry. */
export function entryWidth(entry) {
  const w = entry && Number(entry.width);
  return Number.isFinite(w) && w >= 20 && w <= 200 ? Math.round(w) : DEFAULT_WIDTH;
}
/** 'native' (partner-confirmed data), 'reviewed' (S21: the data says reviewed, or a native writer said "Looks
 *  right" on this device's review page, when the letter id is given) or 'low'. */
export function confidenceKind(entry, id = null) {
  if (entry && entry.confidence === 'partner') return 'native';
  if (entry && (entry.confidence === 'reviewed' || (id && isChecked(id)))) return 'reviewed';
  return 'low';
}

const STAGES = ['watch', 'trace', 'free'];
const PEN_SPEED = 600;   // box units per second
const PAUSE_MS = 350;
const STEP_MS = 600;     // reduced motion: one whole stroke per 600 ms
const FADE_MS = 300;
const OWN_MOVE = 30;     // R4: a pointer owns the stroke once it has travelled this far

let uid = 0;

/** R7: the instruction lines (one row at 360 px). */
export function lines(n, part = false) {
  const strokesWord = `${n} stroke${n === 1 ? '' : 's'}`;
  return {
    watch: part ? `Watch the new part: ${strokesWord}. The grey part is already there.` : `Watch: ${strokesWord}${n === 1 ? '' : ', in this order'}.`,
    trace: i => `Trace stroke ${i + 1} of ${n}. Start at the dot.`,
    free: i => `Now without the guide: stroke ${i + 1} of ${n}.`,
    traced: "That’s it.",
    replay: 'Watch this stroke again.',
    goOn: 'Good so far. Go on from the dot.',
  };
}

// ---- the component ---------------------------------------------------------------------------------

/** S18: the panel shows the letter where the writing pad puts it. Stroke data keeps its own frame;
 *  at render time one transform (glyph.strokeFit) places it on the glyph as placement() draws it, and the
 *  pad's head, middle and base lines are drawn in the box frame. null: the panel keeps the data's frame. */
// S25 A5: the scale a plain letter's stroke data gets on the pad (about 0.78): numbers, start dots and their
// halos are drawn at the size they have there, whatever the fit of this entry (--draw-k)
export const REF_FIT = 0.78;
/** S25 B6: the one "unverified" sentence. */
export const CONF_LOW = 'Stroke order not yet confirmed by a native writer. Only the shape is checked.';
export async function panelFit(entry, letter, carrier = 'న') {
  const tg = letter && (letter.glyph || letter.say) ? targetFor(letter, carrier || 'న') : null;
  if (!tg || !tg.text) return null;
  const pl = placement(tg.text);
  // S25 A5: a sign's data holds the sign's strokes and a partial carrier (ghost) in a frame of its own. The
  // sign's strokes are fitted onto the sign as the font draws it in the syllable (the target with the
  // carrier taken out), and the grey base is the whole syllable from the font (syl), never the ghost.
  const sign = !!(tg.carrier && Array.isArray(entry.ghost) && entry.ghost.length);
  const t = await getTarget(tg.text, { carrier: tg.carrier });
  const f = strokeFit(sign ? { strokes: entry.strokes } : entry, t);
  if (!f || !(f.s > 0.4 && f.s < 2.5)) return null;
  return { s: f.s, ox: f.ox, oy: f.oy, head: pl.head, mid: pl.mid, base: pl.base,
    ...(sign ? { syl: { text: tg.text, x: pl.x, base: pl.base, size: pl.size } } : {}) };
}

/** S25 A5: start dots that would sit on another stroke's start or end move a little way along their own
 *  stroke (the number and arrowhead then never share a place). Returns one point per stroke. */
export function startSpots(strokes, r = 30) {
  const ends = [];
  return strokes.map(pts => {
    let p = pts[0];
    const clash = q => ends.some(e => dist(e, q) < 2 * r + 6);
    if (clash(p)) {
      for (const f of [0.12, 0.2, 0.3, 0.4]) {
        const c = cutAt(pts, f);
        const q = c[c.length - 1];
        if (!clash(q)) { p = q; break; }
      }
    }
    ends.push(pts[0], pts[pts.length - 1], p);
    return p;
  });
}

export function mountDraw(root, letterId, opts = {}) {
  drawStyles();
  let alive = true;
  let cleanup = () => {};
  const ready = (async () => {
    let data = opts.data;
    if (!data) { try { data = await content.loadStrokes(); } catch { data = null; } }
    const entry = data && data.letters && data.letters[letterId];
    if (!alive || !strokeEntryOk(entry)) return false;
    let letter = opts.letter;
    if (!letter) {
      try { letter = ((await content.loadLetters()).letters || []).find(l => l.id === letterId); } catch { letter = null; }
    }
    if (!alive) return false;
    let fit = null;
    try { fit = await panelFit(entry, letter, opts.carrier); } catch { fit = null; }
    if (!alive) return false;
    cleanup = build(root, letterId, entry, letter || { id: letterId }, { ...opts, fit });
    return true;
  })();
  return {
    ready,
    destroy() { alive = false; cleanup(); },
  };
}

function build(root, letterId, entry, letter, opts) {
  const strokes = entry.strokes.map(l => l.map(p => [+p[0], +p[1]]));
  const ghost = Array.isArray(entry.ghost) ? entry.ghost.map(l => l.map(p => [+p[0], +p[1]])) : [];
  const n = strokes.length;
  const W = entryWidth(entry);
  const rom = letter.rom || letterId;
  const isSign = ['sign', 'mark', 'final'].includes(letter.type);
  const part = ghost.length > 0;
  const glyph = isSign ? (letter.say || '') : (letter.glyph || letter.say || '');
  const TXT = lines(n, part);
  let alive = true;
  let stage = 'watch';
  let cur = 0, fails = 0, replays = 0, traced = false, guideOn = false;
  let inks = [], relaxedUsed = false, shapeT = null;   // S17: learner ink per stroke; a relaxed stroke was let through
  let run = 0;          // bumps to cancel an animation
  let raf = 0;
  let seen = !opts.waitVisible;   // R5: the watch starts once the box is 60 % visible
  const timers = new Set();
  const frame = () => new Promise(res => { raf = requestAnimationFrame(res); });
  // R5: waits and the pen both stop the clock while paused (hidden page, open dialog, not yet seen)
  const paused = () => !seen || shouldPause();
  async function wait(ms, myRun) {
    let left = ms, t = performance.now();
    while (left > 0) {
      await frame();
      if (!alive || myRun !== run) return false;
      const now = performance.now();
      if (!paused()) left -= now - t;
      t = now;
    }
    return true;
  }
  ++uid;

  // ---- DOM ----
  const panel = h('div', { class: 'draw', 'data-draw': '', 'data-letter': letterId, 'data-stage': 'watch',
    'data-stroke': '0', 'data-fails': '0', 'data-replays': '0' });
  panel.style.setProperty('--draw-w', `${W}px`);
  const dots = h('ol', { class: 'draw-dots', 'aria-hidden': 'true' }, STAGES.map(st => h('li', { 'data-for': st })));
  const line = h('p', { class: 'draw-line', tabindex: '-1' });
  const live = h('p', { class: 'visually-hidden draw-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const label = isSign && part ? `How to add this sign: ${n} stroke${n === 1 ? '' : 's'}`
    : `How to write ${rom}: ${n} stroke${n === 1 ? '' : 's'}`;
  const svg = s('svg', { class: 'draw-svg', viewBox: `0 0 ${BOX} ${BOX}`, role: 'img', 'aria-label': label, focusable: 'false' });
  const fit = opts.fit || null;
  const gBase = s('g', { class: 'draw-base' });
  if (fit) {
    // the pad's guides: head line, middle line, base line
    gBase.append(s('line', { class: 'draw-headline', x1: 40, x2: BOX - 40, y1: fit.head, y2: fit.head }),
      s('line', { class: 'draw-midline', x1: 40, x2: BOX - 40, y1: fit.mid, y2: fit.mid }),
      s('line', { class: 'draw-baseline', x1: 40, x2: BOX - 40, y1: fit.base, y2: fit.base }));
  } else {
    gBase.append(s('line', { class: 'draw-baseline', x1: 80, x2: BOX - 80, y1: 880, y2: 880 }));
  }
  if (fit && fit.syl) {
    // S25 A5 / A6: a sign's grey base is the whole syllable as the font shapes it, on the ruled lines; the
    // sign's strokes lie on its sign (no data outline, no ghost carrier: one picture, no second outline)
    // the app's Telugu marking (.te, lang te); size and face inline, so the shared .te type scale does not
    // resize the SVG text
    const t = s('text', { class: 'draw-syl te', x: fit.syl.x, y: fit.syl.base, lang: 'te',
      style: `font-size: ${fit.syl.size}px; font-family: "${FAMILY}", sans-serif; padding: 0; line-height: normal` });
    t.textContent = fit.syl.text;
    gBase.append(t);
    panel.dataset.syl = '';
  }
  const outline = s('path', { class: 'draw-outline', d: entry.outline || '', 'fill-rule': 'nonzero' });
  const gGhost = s('g', { class: 'draw-ghost' });
  for (const g of ghost) gGhost.append(inked(g, 'draw-ghost-stroke'));
  const gDone = s('g', { class: 'draw-done' });
  const gGuide = s('g', { class: 'draw-guide' });
  const gAnim = s('g', { class: 'draw-anim' });
  const gInk = s('g', { class: 'draw-ink' });
  // stroke data in its own frame, placed on the pad's glyph by one transform
  const gFit = s('g', { class: 'draw-fit' });
  gFit.append(outline, gGhost, gDone, gGuide, gAnim, gInk);
  if (fit) {
    gFit.setAttribute('transform', `matrix(${fit.s} 0 0 ${fit.s} ${fit.ox} ${fit.oy})`);
    svg.dataset.fit = `${fit.s},${fit.ox},${fit.oy}`;
    panel.dataset.placed = '';
  }
  svg.append(gBase, gFit);
  const box = h('div', { class: 'draw-box' }, svg);
  const actions = h('div', { class: 'draw-actions' });
  // R3/R5: one compact block; "partner" -> the app's partner-checked label, anything else Unverified
  // S25 B6: one line per screen: in the writing ladder the ladder says it once (opts.ladder: no block here)
  const kind = confidenceKind(entry, letterId);
  // S35: a small mark; a tap says it. Nothing when a person checked it
  const mark = opts.ladder ? null : confidenceMark(kind);
  const conf = mark ? h('div', { class: 'draw-conf', 'data-confidence': kind }, mark) : null;
  panel.dataset.confidence = kind;
  // the ladder has one place for the instruction and the message, above every pad
  if (opts.lineHost) opts.lineHost.append(line);
  panel.append(...[opts.lineHost ? null : h('div', { class: 'draw-head' }, dots, line), box, actions, conf, live].filter(Boolean));
  root.replaceChildren(panel);

  const K = fit ? REF_FIT / fit.s : 1;   // S25 A5: dots and numbers at one size on screen
  const spots = startSpots(strokes, 30 * K);
  const badges = placeBadges(strokes, glyphTest({ ...entry, strokes, ghost }, W), { hw: BADGE.hw * K, hh: BADGE.hh * K, dotR: 30 * K });

  // R5: start the watch only when the box is at least 60 % on screen
  let io = null;
  if (!seen) {
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(es => {
        if (es.some(e => e.intersectionRatio >= 0.6)) { seen = true; panel.removeAttribute('data-waiting'); io.disconnect(); io = null; }
      }, { threshold: [0, 0.6, 1] });
      io.observe(box);
      panel.setAttribute('data-waiting', '');
    } else seen = true;
  }

  // ---- state shown ----
  const canDraw = () => (stage === 'trace' && !traced) || stage === 'free';
  let lastStage = null;
  function setAttrs() {
    if (stage !== lastStage) { lastStage = stage; if (typeof opts.onStage === 'function') { try { opts.onStage(stage); } catch { /* ignore */ } } }
    panel.dataset.stage = stage;
    panel.dataset.stroke = String(cur);
    panel.dataset.fails = String(fails);
    panel.dataset.replays = String(replays);
    panel.toggleAttribute('data-traced', traced);
    panel.classList.toggle('is-drawable', canDraw());
    const at = stage === 'done' ? 3 : STAGES.indexOf(stage);
    [...dots.children].forEach((d, i) => {
      d.toggleAttribute('data-on', i === at);
      d.toggleAttribute('data-past', i < at);
    });
  }
  // R7: the live region speaks exactly the visible line
  function say(text, hint = false) {
    // one inline run (the line is a flex box: loose children would each become a block)
    line.replaceChildren(h('span', {}, ...(Array.isArray(text) ? text : [text])));
    line.toggleAttribute('data-hint', hint);
    // a copy, not its bare text: the Telugu in it keeps its language, so a screen reader says it in Telugu
    const spoken = line.firstChild.cloneNode(true);
    live.replaceChildren();
    const t = setTimeout(() => { timers.delete(t); if (alive) live.replaceChildren(spoken); }, 30);
    timers.add(t);
  }
  function btn(text, cls, onclick) {
    const b = h('button', { type: 'button', class: `btn ${cls}`, text });
    b.addEventListener('click', onclick);
    return b;
  }
  function focusLine() { try { line.focus({ preventScroll: true }); } catch { /* ignore */ } }
  function setButtons(list) {
    list = list.filter(Boolean);
    const inPanel = panel.contains(document.activeElement);
    const quiet = !opts.inLesson && !opts.ladder && !list.some(b => b.classList.contains('draw-done-btn'))
      ? btn('Done', 'btn-quiet draw-close', () => done()) : null;
    actions.replaceChildren(...list, ...(quiet ? [quiet] : []));
    // a focused button that went away: focus stays in the panel, on the line
    if (inPanel && (!document.activeElement || !panel.contains(document.activeElement))) focusLine();
  }
  function done() {
    if (typeof opts.onDone === 'function') opts.onDone();
  }
  function busy(on) { panel.toggleAttribute('data-busy', on); }
  function finished(on) { panel.classList.toggle('is-finished', on); }

  // ---- animation ----
  async function penStroke(pts, myRun, g) {
    const poly = s('polyline', { class: 'draw-pen-line', points: ptsAttr(pts.slice(0, 1)) });
    const pen = s('circle', { class: 'draw-pen', cx: pts[0][0], cy: pts[0][1], r: 26 });
    g.append(poly, pen);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    const total = cum[cum.length - 1];
    let elapsed = 0, t = performance.now();
    for (;;) {
      await frame();
      if (!alive || myRun !== run) return false;
      const now = performance.now();
      if (!paused()) elapsed += now - t;
      t = now;
      const d = Math.min(total, (elapsed / 1000) * PEN_SPEED);
      let k = 1;
      while (k < pts.length && cum[k] <= d) k++;
      const shown = pts.slice(0, k);
      if (k < pts.length) {
        const seg = cum[k] - cum[k - 1] || 1, f = (d - cum[k - 1]) / seg;
        shown.push([pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f]);
      }
      poly.setAttribute('points', ptsAttr(shown));
      const head = shown[shown.length - 1];
      pen.setAttribute('cx', head[0]); pen.setAttribute('cy', head[1]);
      if (d >= total) break;
    }
    pen.remove();
    return true;
  }

  // a whole stroke as the still picture shows it: line, chevrons, arrowhead, start dot on top
  function stillStroke(g, pts) {
    g.append(s('polyline', { class: 'draw-pen-line', points: ptsAttr(pts) }), chevrons(pts, W), arrowHead(arrowPath(pts), Math.max(56, W)));
  }

  async function watch() {
    const myRun = ++run;
    gAnim.replaceChildren();
    panel.removeAttribute('data-watched');
    busy(true);
    const reduce = reducedMotion();
    while (paused()) { await frame(); if (!alive || myRun !== run) return; }
    for (let i = 0; i < n; i++) {
      if (!alive || myRun !== run) return;
      const g = s('g', { class: 'draw-anim-stroke', 'data-i': i });
      gAnim.append(g);
      if (reduce) {
        stillStroke(g, strokes[i]);
        g.append(startDot(spots[i], '', 30 * K), badge(badges[i], strokes[i][0], i + 1, K));
        if (!(await wait(STEP_MS, myRun))) return;
      } else {
        g.append(badge(badges[i], strokes[i][0], i + 1, K));
        if (!(await penStroke(strokes[i], myRun, g))) return;
        g.replaceChildren();
        stillStroke(g, strokes[i]);
        g.append(startDot(spots[i], '', 30 * K), badge(badges[i], strokes[i][0], i + 1, K));
        if (i < n - 1 && !(await wait(PAUSE_MS, myRun))) return;
      }
    }
    if (alive && myRun === run) { busy(false); panel.setAttribute('data-watched', ''); }
  }

  async function replay(i, then) {
    const myRun = ++run;
    busy(true);
    gAnim.replaceChildren();
    const g = s('g', { class: 'draw-anim-stroke draw-replay' });
    gAnim.append(g);
    if (reducedMotion()) {
      stillStroke(g, strokes[i]);
      if (!(await wait(STEP_MS, myRun))) return;
    } else if (!(await penStroke(strokes[i], myRun, g))) return;
    if (!(await wait(250, myRun))) return;
    gAnim.replaceChildren();
    busy(false);
    if (then) then();
  }

  function stopAnim() {
    run++;
    cancelAnimationFrame(raf);
    gAnim.replaceChildren();
    busy(false);
  }

  // ---- stages ----
  function showGuide() {
    gGuide.replaceChildren();
    if (cur >= n) return;
    const showIt = stage === 'trace' || guideOn;
    if (!showIt) return;
    const pts = strokes[cur];
    gGuide.append(s('polyline', { class: 'draw-guide-line', points: ptsAttr(pts) }), arrowHead(arrowPath(pts), Math.max(56, W * 0.8)),
      startDot(spots[cur], 'draw-pulse', 30 * K));
  }

  function toWatch(fromFree = false) {   // fromFree: the learner has already traced the letter
    part1 = null;
    stage = 'watch'; cur = 0; fails = 0; traced = fromFree;
    gDone.replaceChildren(); gGuide.replaceChildren(); gInk.replaceChildren();
    panel.classList.remove('is-free');
    finished(false);
    setAttrs();
    say(TXT.watch);
    // S17: in the ladder, after the trace the next step is the ladder's own button (no "Without the guide")
    setButtons([btn('Watch again', 'btn-secondary draw-again-watch', () => { if (stage === 'watch') watch(); }),
      fromFree && opts.ladder ? null : fromFree ? btn('Without the guide', 'btn-main draw-free', () => { toFree(); focusLine(); })   // back where the learner came from
        : btn('My turn', 'btn-main draw-myturn', () => { toTrace(); focusLine(); })]);
    watch();
  }

  // critic 2, finding 10: the animation can be asked for again while drawing
  const rewatch = () => btn('Watch again', 'btn-quiet draw-rewatch', () => { toWatch(traced); focusLine(); });

  function toTrace() {
    stopAnim();
    part1 = null;
    stage = 'trace'; cur = 0; fails = 0; traced = false; inks = []; relaxedUsed = false;
    gDone.replaceChildren(); gInk.replaceChildren();
    panel.classList.remove('is-free');
    finished(false);
    setAttrs();
    say(TXT.trace(cur));
    showGuide();
    setButtons([rewatch()]);
  }

  function toFree() {
    stopAnim();
    part1 = null;
    stage = 'free'; cur = 0; fails = 0; guideOn = false; inks = []; relaxedUsed = false;
    gDone.replaceChildren(); gInk.replaceChildren(); gGuide.replaceChildren();
    panel.classList.add('is-free');
    finished(false);
    setAttrs();
    say(TXT.free(cur));
    setButtons([rewatch()]);
  }

  function traceComplete() {
    traced = true;
    if (!opts.ladder) prog.atCopy(letterId);   // S36 item 9: traced on the Letters screen: writing goes on at Copy
    gGuide.replaceChildren();
    finished(true);
    setAttrs();
    say(TXT.traced);
    // R8: in a lesson the step's Continue is the one primary; no in-panel Done
    // in the ladder its own Next is the main button; the strokes can still be watched again (S16 revision 4)
    setButtons(opts.ladder ? [rewatch()] : opts.inLesson
      ? [btn('Without the guide', 'btn-secondary draw-free', () => { toFree(); focusLine(); }), rewatch()]
      : [btn('Without the guide', 'btn-main draw-free', () => { toFree(); focusLine(); }),
        btn('Done', 'btn-secondary draw-done-btn', () => done())]);
    if (typeof opts.onTraced === 'function') opts.onTraced();
  }

  function freeComplete() {
    stage = 'done';
    if (!opts.ladder) prog.atCopy(letterId);
    gGuide.replaceChildren();
    finished(true);
    setAttrs();
    // finding 14: a sign is added to the grey carrier, not written as a whole syllable
    say(isSign && part ? ['You added the sign: ', teNode(glyph, { class: 'te-md draw-glyph' }), '.']
      : ['You wrote ', teNode(glyph, { class: 'te-md draw-glyph' }), '.']);
    const again = btn('Again', 'btn-secondary draw-again', () => { toFree(); focusLine(); });
    setButtons(opts.inLesson ? [again, rewatch()] : [again, btn('Done', 'btn-main draw-done-btn', () => done())]);
  }

  // ---- drawing (R4: pointers) ----
  // every pointer down on the box is tracked; the first to travel OWN_MOVE owns the stroke; a
  // second one that travels as far cancels the attempt (no fail); still pointers are ignored.
  const ptrs = new Map();   // id -> {pts, moved}
  let owner = null;         // {id, pts, poly}
  let cancelled = false;
  const toBox = e => {
    const r = svg.getBoundingClientRect();
    const x = clampN(((e.clientX - r.left) / r.width) * BOX, 0, BOX), y = clampN(((e.clientY - r.top) / r.height) * BOX, 0, BOX);
    return fit ? [(x - fit.ox) / fit.s, (y - fit.oy) / fit.s] : [x, y];   // the pointer in the stroke data's frame
  };

  function onDown(e) {
    if (!canDraw() || (e.button !== undefined && e.button > 0)) return;
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!ptrs.size) cancelled = false;
    ptrs.set(e.pointerId, { pts: [toBox(e)], moved: 0 });
  }
  function startOwn(id, p) {
    if (panel.hasAttribute('data-busy')) stopAnim();
    gInk.querySelectorAll('.draw-fade').forEach(x => x.remove());
    const poly = s('polyline', { class: 'draw-ink-line', points: ptsAttr(p.pts) });
    gInk.append(poly);
    owner = { id, pts: p.pts, poly };
  }
  function onMove(e) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    const evs = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of (evs.length ? evs : [e])) {
      const q = toBox(ev);
      p.moved += dist(p.pts[p.pts.length - 1], q);
      p.pts.push(q);
    }
    if (cancelled || p.moved <= OWN_MOVE) { if (owner && owner.id === e.pointerId) owner.poly.setAttribute('points', ptsAttr(p.pts)); return; }
    if (!owner && canDraw()) startOwn(e.pointerId, p);
    else if (owner && owner.id !== e.pointerId) {
      // two pointers drawing: not a try
      cancelled = true;
      owner.poly.remove();
      owner = null;
      return;
    }
    if (owner) owner.poly.setAttribute('points', ptsAttr(p.pts));
  }
  function onUp(e) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    ptrs.delete(e.pointerId);
    // S36: a dot is a tap: it never travels far enough to own a stroke
    if (!owner && !cancelled && e.type === 'pointerup' && !ptrs.size && dotNext() && canDraw()) { startOwn(e.pointerId, p); }
    if (!owner || owner.id !== e.pointerId) return;
    const d = owner;
    owner = null;
    // S36 item 7: a stroke the phone cut short keeps its ink when it is more than a blot
    if (cancelled || (e.type === 'pointercancel' && pathLength(d.pts) < 60)) { d.poly.remove(); return; }
    judge(d);
  }

  // S17: a relaxed stroke's own check only guides; the whole letter is then graded by shape
  function stageComplete() {
    if (relaxedUsed) {
      let res = null;
      try { shapeT = shapeT || strokeTarget(entry, W); res = gradeShape(shapeT, inks, 'trace'); } catch { res = null; }
      if (res && !res.ok) {
        const again = stage;
        say(`${res.hint} Try the whole letter again.`, true);
        const t = setTimeout(() => { timers.delete(t); if (!alive || stage !== again) return; if (again === 'trace') toTrace(); else toFree(); say(`${res.hint} Try the whole letter again.`, true); }, 900);
        timers.add(t);
        cur = n; setAttrs();
        return;
      }
    }
    if (stage === 'trace') traceComplete(); else freeComplete();
  }

  const dotNext = () => cur < n && typeof strokeRules.isDot === 'function' && strokeRules.isDot(strokes[cur]);

  // S36 item 7 (WRT-15), Trace only: a finger lifted on the way has not failed. The good part stays, a dot shows where it
  // stopped, and the next stroke that starts near it is joined on and judged as one.
  let part1 = null;   // {pts, poly, cur}
  const JOIN = 130;
  function dropPart(redraw = true) { if (!part1) return; part1.poly.remove(); part1 = null; if (redraw) showGuide(); }
  function joinPart(d) {
    if (!part1) return;
    if (stage === 'trace' && part1.cur === cur && dist(part1.pts[part1.pts.length - 1], d.pts[0]) <= JOIN) d.pts = part1.pts.concat(d.pts);
    dropPart();
  }
  function goodSoFar(d) {
    if (stage !== 'trace' || dotNext()) return false;
    for (let f = 0.9; f > 0.15; f -= 0.1) {
      const head = cutAt(strokes[cur], f);
      if (pathLength(head) < 60) return false;
      const r = checkStroke(head, d.pts, 'trace');
      if (r.ok) return true;
    }
    return false;
  }

  function judge(d) {
    if (!canDraw() || cur >= n) { d.poly.remove(); return; }
    joinPart(d);
    const res = checkStroke(strokes[cur], d.pts, stage);
    if (res.ignored) { d.poly.remove(); return; }
    if (!res.ok && goodSoFar(d)) {
      d.poly.setAttribute('points', ptsAttr(d.pts));
      const dot = startDot(d.pts[d.pts.length - 1], 'draw-pulse draw-goon', 30 * K);
      gGuide.querySelectorAll('.draw-pulse').forEach(x => x.remove());   // one dot to go to
      gGuide.append(dot);
      part1 = { pts: d.pts, poly: d.poly, cur };
      say(TXT.goOn);
      return;
    }
    const guided = !res.ok && isRelaxed(letterId, cur) && res.hint !== HINTS.other;
    if (res.ok || guided) {
      d.poly.remove();
      inks[cur] = d.pts;
      if (guided) { relaxedUsed = true; gDone.append(inked(d.pts, 'draw-done-stroke draw-own')); }
      else gDone.append(inked(strokes[cur], 'draw-done-stroke'));
      cur += 1; fails = 0; guideOn = false;
      setAttrs();
      if (cur >= n) { stageComplete(); return; }
      if (guided) say(`${res.hint} ${stage === 'trace' ? TXT.trace(cur) : TXT.free(cur)}`, true);
      else say(stage === 'trace' ? TXT.trace(cur) : TXT.free(cur));
      showGuide();
      return;
    }
    // fail: the ink fades, one hint
    fails += 1;
    if (typeof opts.onFail === 'function') { try { opts.onFail(fails); } catch { /* ignore */ } }
    setAttrs();
    if (reducedMotion()) d.poly.remove();
    else {
      d.poly.classList.add('draw-fade');
      const t = setTimeout(() => { timers.delete(t); d.poly.remove(); }, FADE_MS);
      timers.add(t);
    }
    if (stage === 'free') { guideOn = true; showGuide(); }
    // R7: after every second fail, in both stages, the pen shows the stroke again (announced)
    if (fails % 2 === 0) {
      replays += 1; setAttrs();
      say(`${res.hint} ${TXT.replay}`, true);
      replay(cur);
    } else say(res.hint, true);
  }

  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onUp);
  // no page scroll or long-press menu while drawing (touch-action: none only while drawable, R4)
  const noTouch = e => { if (canDraw()) e.preventDefault(); };
  svg.addEventListener('touchstart', noTouch, { passive: false });
  svg.addEventListener('contextmenu', e => { if (canDraw()) e.preventDefault(); });

  // test hook: draw a stroke from box points without a pointer
  panel.__draw = {
    judge: pts => { if (canDraw()) judge({ pts: pts.map(p => [clampN(p[0], 0, BOX), clampN(p[1], 0, BOX)]), poly: s('polyline') }); },
    badges,
  };

  toWatch();

  return () => {
    alive = false;
    run++;
    cancelAnimationFrame(raf);
    if (io) { io.disconnect(); io = null; }
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}

// ---- S21: the stroke review page's two pictures (ui/write-review.js) --------------------------------------

/** The still picture: outline, every stroke inked, chevrons and an arrowhead for direction, a start dot and a
 *  number badge per stroke. -> <svg> */
export function strokeFigure(entry, { label = 'Stroke order' } = {}) {
  const strokes = entry.strokes.map(l => l.map(p => [+p[0], +p[1]]));
  const ghost = Array.isArray(entry.ghost) ? entry.ghost.map(l => l.map(p => [+p[0], +p[1]])) : [];
  const W = entryWidth(entry);
  const svg = s('svg', { class: 'draw-svg sr-still-svg', viewBox: `0 0 ${BOX} ${BOX}`, role: 'img', 'aria-label': label, focusable: 'false' });
  svg.style.setProperty('--draw-w', `${W}px`);
  svg.append(s('path', { class: 'draw-outline', d: entry.outline || '', 'fill-rule': 'nonzero' }));
  for (const g of ghost) svg.append(inked(g, 'draw-ghost-stroke'));
  for (const pts of strokes) {
    const g = inked(pts, 'draw-done-stroke');
    g.append(chevrons(pts, W), arrowHead(arrowPath(pts)));
    svg.append(g);
  }
  const badges = placeBadges(strokes, glyphTest({ ...entry, strokes, ghost }, W));
  strokes.forEach((pts, k) => svg.append(startDot(pts[0]), badge(badges[k], pts[0], k + 1)));
  return svg;
}

/** The moving picture: the strokes written one after another at the pen speed (reduced motion: one whole
 *  stroke per step). -> {svg, play() -> Promise<bool>, stop()} */
export function strokePlayer(entry, { label = 'Stroke order, animated' } = {}) {
  const strokes = entry.strokes.map(l => l.map(p => [+p[0], +p[1]]));
  const ghost = Array.isArray(entry.ghost) ? entry.ghost.map(l => l.map(p => [+p[0], +p[1]])) : [];
  const W = entryWidth(entry);
  const svg = s('svg', { class: 'draw-svg sr-play-svg', viewBox: `0 0 ${BOX} ${BOX}`, role: 'img', 'aria-label': label, focusable: 'false' });
  svg.style.setProperty('--draw-w', `${W}px`);
  const gDone = s('g', { class: 'draw-done' });
  svg.append(s('path', { class: 'draw-outline', d: entry.outline || '', 'fill-rule': 'nonzero' }));
  for (const g of ghost) svg.append(inked(g, 'draw-ghost-stroke'));
  svg.append(gDone);
  let run = 0, raf = 0;
  const frame = () => new Promise(r => { raf = requestAnimationFrame(r); });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const lengths = strokes.map(p => pathLength(p));
  function upTo(pts, d) {
    const out = [pts[0]];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const L = dist(pts[i - 1], pts[i]);
      if (acc + L >= d) { const t = L ? (d - acc) / L : 0; out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]); return out; }
      acc += L; out.push(pts[i]);
    }
    return out;
  }
  async function play() {
    const me = ++run;
    gDone.replaceChildren();
    svg.dataset.playing = 'on';
    const reduce = reducedMotion();
    for (let k = 0; k < strokes.length; k++) {
      const g = inked([strokes[k][0], strokes[k][0]], 'draw-done-stroke');
      const dot = startDot(strokes[k][0]);
      gDone.append(g, dot);
      if (reduce) {
        await sleep(STEP_MS);
        if (me !== run) return false;
        for (const pl of g.querySelectorAll('polyline')) pl.setAttribute('points', ptsAttr(strokes[k]));
      } else {
        const t0 = performance.now();
        for (;;) {
          await frame();
          if (me !== run) return false;
          const d = Math.min(lengths[k], ((performance.now() - t0) / 1000) * PEN_SPEED);
          for (const pl of g.querySelectorAll('polyline')) pl.setAttribute('points', ptsAttr(upTo(strokes[k], d)));
          if (d >= lengths[k]) break;
        }
      }
      dot.remove();
      g.append(arrowHead(arrowPath(strokes[k])));
      await sleep(PAUSE_MS);
      if (me !== run) return false;
    }
    delete svg.dataset.playing;
    svg.dataset.played = String((+svg.dataset.played || 0) + 1);
    return true;
  }
  return { svg, play, stop() { run++; cancelAnimationFrame(raf); delete svg.dataset.playing; } };
}
