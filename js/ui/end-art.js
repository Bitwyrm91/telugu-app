// ui/end-art.js: the unit's kolam (S38 C6; DESIGN 8 "Motif"). A ring of loops drawn round dots, one loop for each
// finished lesson of the unit; the loop of today's lesson is drawn in. Our own line drawing, made here from numbers.
//
//   endArt({done, total, weak, size, fresh}) -> <svg>
//     done, total  finished lessons of the unit and how many it has (no total: the whole figure)
//     weak         a run worth another round: nothing is lit up or drawn in
//     size         'small' for a header (nothing moves), else the big one of a lesson's end
//     fresh        false when the lesson was already finished before: nothing is drawn in
//     share        {right, of, clean}: S42 R2, the end of a run: as full as what was right in it; `clean` (nothing missed)
//                  closes the ring and draws the last loop in. Takes the place of done and total.
//   endFacts, endMark: the plain facts under it, one shape for a lesson, a review and a conversation
//
// Decorative (aria-hidden): the page says the same in words. It brings its own size and colours (tokens), so a
// screen needs no stylesheet for it; class `end-art` is there for one that wants its own size.

import { current, practised } from '../streak.js';

const NS = 'http://www.w3.org/2000/svg';
const DRAW_MS = 800;      // today's loop
const FINISH_MS = 300;    // then its dot, and the outer line when the unit is done: all within 1.2 s
const MAX_PARTS = 14;     // more loops than this would close up into a grey ring

const node = (tag, attrs) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const f = n => Number(n.toFixed(1));
const polar = (r, a) => [f(100 + r * Math.sin(a)), f(100 - r * Math.cos(a))];

function stillWanted() {
  try { return !window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** One loop: out from the middle, round its dot and back, wide enough to cross the loops beside it. */
function loop(parts, a) {
  const w = Math.min(68, 108 * Math.tan(Math.PI / parts));
  const at = (x, y) => polar(Math.hypot(x, y), a + Math.atan2(x, y)).join(' ');
  return `M${at(0, 20)} C${at(w * 0.9, 38)} ${at(w * 1.05, 84)} ${at(0, 84)} C${at(-w * 1.05, 84)} ${at(-w * 0.9, 38)} ${at(0, 20)} Z`;
}

/** The outer line of a finished unit: one shallow wave over each loop. */
function rim(parts) {
  const step = (2 * Math.PI) / parts;
  let d = `M${polar(86, -step / 2).join(' ')}`;
  for (let i = 0; i < parts; i++) d += ` Q${polar(86 + 20 * Math.min(1, 8 / parts), i * step).join(' ')} ${polar(86, (i + 0.5) * step).join(' ')}`;
  return `${d} Z`;
}

/** S42 R2: a long run of days, on the end screen of the session that reached it: practised that day for the first time. */
const LONG_RUN = [7, 14, 30, 50, 100];   // then every 100, as in home-notices.js
export function endMark(before, after, today) {
  const run = current(after, today);
  if (practised(after, today) <= practised(before, today) || !(LONG_RUN.includes(run) || (run > 100 && run % 100 === 0))) return null;
  return `You reached a ${run}-day streak`;
}

/** At most three plain facts, [[class, text], ...]; the empty ones left out. A number stands out, the words follow it. */
export function endFacts(facts) {
  const p = document.createElement('p');
  p.className = 'sum-line';
  for (const [cls, text] of facts.filter(f => f && f[1]).slice(0, 3)) {
    const s = document.createElement('span'), n = String(text).match(/^\d+( of \d+|(?=-day))?/);
    s.className = cls;
    if (n) { const b = document.createElement('strong'); b.textContent = n[0]; s.append(b); }
    s.append(String(text).slice(n ? n[0].length : 0));
    p.append(s, ' ');
  }
  return p;
}

export function endArt({ done, total, weak = false, size = '', fresh = true, share = null } = {}) {
  if (share) { done = share.right; total = share.of; }
  const small = size === 'small';
  const lessons = Math.max(0, Math.round(Number(total) || 0));
  const all = lessons || 8;
  const parts = share ? 8 : Math.max(4, Math.min(MAX_PARTS, all));
  const count = Math.max(0, Math.min(all, lessons ? Math.round(Number(done) || 0) : all));
  const whole = share ? !!share.clean : count >= all;
  // a unit with other than 4 to 14 lessons: the loops share them out, and only all of them close the ring
  const lit = whole ? parts : share ? (count >= all ? parts : Math.min(parts - 1, Math.round((count / all) * parts))) : Math.min(parts - 1, count ? Math.max(1, Math.round((count / all) * parts)) : 0);
  const today = !weak && fresh && lessons && !small && lit && (!share || whole) ? lit - 1 : -1;
  const line = small ? 7 : 3.4;

  const svg = node('svg', { viewBox: '0 0 200 200', class: `end-art${small ? ' end-art-small' : ''}`, 'aria-hidden': 'true', focusable: 'false',
    width: small ? '44' : '148', height: small ? '44' : '148', 'data-done': String(count), 'data-total': String(all), 'data-lit': String(lit), 'data-parts': String(parts) });
  if (whole) svg.setAttribute('data-whole', '');
  const step = (2 * Math.PI) / parts;
  const open = node('g', { fill: 'none', stroke: 'var(--line)', 'stroke-width': small ? 5 : 2.2, 'stroke-linejoin': 'round' });
  const fills = node('g', { stroke: 'none' });
  const lines = node('g', { fill: 'none', stroke: 'var(--primary)', 'stroke-width': line, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  const dots = node('g', { stroke: 'none' });
  const drawn = { line: null, soft: [] };

  for (let i = 0; i < parts; i++) {
    const d = loop(parts, i * step);
    const [x, y] = polar(60, i * step);
    if (i < lit) {
      const wash = node('path', { d, fill: i === today && !share ? 'var(--accent)' : 'var(--primary-bg)', 'fill-opacity': i === today && !share ? '.38' : '.8' });
      const stroke = node('path', { d, class: 'end-art-loop', 'data-i': i });
      fills.append(wash);
      lines.append(stroke);
      if (i === today) { stroke.setAttribute('data-today', ''); drawn.line = stroke; drawn.soft.push(wash); }
    } else {
      open.append(node('path', { d, class: 'end-art-open' }));
    }
    if (!small || i < lit) {
      const dot = node('circle', { cx: x, cy: y, r: small ? 6 : 4.2, fill: i < lit ? 'var(--accent)' : 'var(--line)' });
      dots.append(dot);
      if (i === today) drawn.soft.push(dot);
    }
  }
  if (whole) {
    const edge = node('path', { d: rim(parts), class: 'end-art-rim' });
    lines.append(edge);
    if (today >= 0) drawn.soft.push(edge);
  }
  dots.append(node('circle', { cx: 100, cy: 100, r: small ? 12 : 8, fill: count ? 'var(--accent)' : 'var(--line)' }));
  svg.append(open, fills, lines, dots);

  if (drawn.line && stillWanted() && typeof svg.animate === 'function') drawIn(svg, drawn);
  return svg;
}

/** Draws today's loop once the picture is on the page. Whatever goes wrong, the finished picture stands. */
function drawIn(svg, { line, soft }) {
  let len = 0;
  const hide = on => {
    line.style.strokeDasharray = on ? `0 1000` : '';
    for (const s of soft) s.style.opacity = on ? '0' : '';
  };
  hide(true);
  let tries = 0;
  const go = () => {
    if (!svg.isConnected) { if (++tries < 60) requestAnimationFrame(go); else hide(false); return; }
    hide(false);
    try {
      len = line.getTotalLength();
      line.animate([{ strokeDasharray: `0 ${len}` }, { strokeDasharray: `${len} 0` }], { duration: DRAW_MS, easing: 'cubic-bezier(.45,.05,.3,1)' });
      for (const s of soft) s.animate([{ opacity: 0 }, { opacity: 0, offset: DRAW_MS / (DRAW_MS + FINISH_MS) }, { opacity: 1 }], { duration: DRAW_MS + FINISH_MS });
    } catch { /* the finished picture is there */ }
  };
  requestAnimationFrame(go);
}
