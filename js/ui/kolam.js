// ui/kolam.js: the app's own small line drawings (DESIGN 8 "Motif"), made like a kolam: one thin line that runs round
// a few dots. No imports, so the screen that says "a file did not arrive" can draw them too. Styles: app.css (.muggu).
//
//   figure() -> [node]        the bare house figure, 120 x 120 (back.js: the "Not found" card and the floor under short pages)
//   emptyKolam(kind) -> <svg> S40, S41 N4: the drawing at the head of an empty or failed screen, one for each kind of screen:
//                             'review' star, 'rest' lamp (nothing waits), 'write' pen and its line, 'words' three linked
//                             rings, 'search' ring with a handle, 'steps' Progress, 'talk' two bubbles, 'letters' a letter,
//                             'away' a line that broke off (not loaded); none of these: the house figure.
//                             Decorative, the words say it.
//   kolamMargin() -> [<svg>]  S42 R4: the quiet braid left and right of a lesson's card on a wide window (lesson.css .kolam-margin)

const FIGURE = 'M15 60 C15 25 35 15 60 15 C85 15 105 25 105 60 C105 95 85 105 60 105 C35 105 15 95 15 60 Z'
  + ' M45 45 C55 33 65 33 75 45 C87 55 87 65 75 75 C65 87 55 87 45 75 C33 65 33 55 45 45 Z';

export function svg(name, attrs, kids = []) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

export const figure = () => [svg('path', { class: 'muggu-line', d: FIGURE }),
  ...[30, 60, 90].flatMap(y => [30, 60, 90].map(x => svg('circle', { cx: x, cy: y, r: 2.5, class: 'muggu-dot' })))];

// A smooth line through points that a rule gives for t from 0 to 1 (closed, or open for a pen line).
function through(rule, n, closed = true) {
  const p = Array.from({ length: closed ? n : n + 1 }, (_, i) => rule(i / n)), r = v => Math.round(v * 10) / 10;
  const mid = (a, b) => `${r((a[0] + b[0]) / 2)} ${r((a[1] + b[1]) / 2)}`;
  if (!closed) {
    return `M${r(p[0][0])} ${r(p[0][1])}` + p.slice(1, -1).map((q, i) => `Q${r(q[0])} ${r(q[1])} ${i === n - 2 ? p[n].map(r).join(' ') : mid(q, p[i + 2])}`).join('');
  }
  return `M${mid(p[n - 1], p[0])}` + p.map((q, i) => `Q${r(q[0])} ${r(q[1])} ${mid(q, p[(i + 1) % n])}`).join('') + 'Z';
}
// a flower round (60, 60): `turn` says where its first petal points
const flower = (petals, size, deep, turn = 0) => through(k => {
  const a = k * 2 * Math.PI, s = size + deep * Math.cos(petals * (a - turn));
  return [60 + s * Math.sin(a), 60 - s * Math.cos(a)];
}, petals * 12);
const ring = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;
const round = (n, r, turn = 0) => Array.from({ length: n }, (_, i) => [60 + r * Math.sin(turn + i * 2 * Math.PI / n), 60 - r * Math.cos(turn + i * 2 * Math.PI / n)]);

const DRAWINGS = {
  // two four-petal lines laid across each other: a star of eight points
  review: () => [[flower(4, 31, 13), flower(4, 31, 13, Math.PI / 4), ring(60, 60, 8)], [[60, 60], ...round(8, 34)]],
  // a lamp: the bowl, its foot, and a flame round one dot
  rest: () => [['M20 66C30 74 45 70 60 70C75 70 90 74 100 66C96 88 80 96 60 96C40 96 24 88 20 66Z', 'M44 96C46 103 74 103 76 96',
    'M60 64C46 56 50 42 60 24C70 42 74 56 60 64Z'], [[60, 49], [42, 82], [60, 83], [78, 82], [32, 42], [88, 42], [42, 24], [78, 24]]],
  // the line weaves round five dots and ends under the pen
  write: () => [[through(k => [16 + 62 * k, 84 - 12 * Math.sin(k * 4 * Math.PI + Math.PI)], 24, false), through(k => [16 + 62 * k, 84 + 12 * Math.sin(k * 4 * Math.PI + Math.PI)], 24, false),
    'M78 84L82 66L100 30C104 24 114 30 111 36L93 72Z', 'M82 66L93 72M96 38L107 44'], [[23.8, 84], [39.3, 84], [54.8, 84], [70.2, 84], [30, 54], [48, 54], [66, 54], [48, 32], [66, 32]]],
  // three rings that hold on to each other
  words: () => [[ring(38, 74, 27), ring(82, 74, 27), ring(60, 38, 27)], [[60, 27], [28, 80], [92, 80], [60, 74], [49, 56], [71, 56], [48, 33], [72, 33], [38, 91], [82, 91]]],
  // a ring to look through, with a small flower in it
  search: () => [[ring(52, 50, 32), through(k => { const a = k * 2 * Math.PI, s = 14 + 6 * Math.cos(4 * a); return [52 + s * Math.sin(a), 50 - s * Math.cos(a)]; }, 48),
    'M74.6 72.6L79 77M77 81C75 77 79 73 83 75L101 93C105 97 99 103 95 99Z'], [[52, 50], [52, 36], [52, 64], [38, 50], [66, 50]]],
  // a stair of one line, a dot on each step
  steps: () => [['M14 100V88C14 82 18 80 23 80H32C38 80 40 77 40 72V68C40 62 44 60 49 60H58C64 60 66 57 66 52V48C66 42 70 40 75 40H84C90 40 92 37 92 32V30C92 22 106 22 106 32V100Z'],
    [[27, 68], [53, 48], [79, 28], [27, 90], [53, 90], [79, 90], [53, 75], [79, 75], [79, 58], [99, 90], [99, 75], [99, 58], [99, 40]]],
  // two bubbles that cross
  talk: () => [['M44 22C64 22 76 32 76 47C76 62 64 72 44 72C41 72 38 72 35 71L20 80L24 66C16 62 12 55 12 47C12 32 24 22 44 22Z',
    'M78 46C98 46 109 55 109 69C109 77 105 83 98 87L101 100L87 92C84 93 81 93 78 93C58 93 47 84 47 69C47 55 58 46 78 46Z'], [[28, 47], [44, 47], [61, 59], [78, 70], [94, 70]]],
  // a letter's ring and tick, with the dots it is measured by
  letters: () => [['M56 102C34 102 20 90 20 73C20 56 34 45 56 45C78 45 92 56 92 73C92 90 78 102 56 102Z', 'M34 26L52 45C60 30 74 20 96 16'],
    [[56, 73], [36, 73], [76, 73], [46, 58], [66, 58], [46, 88], [66, 88]]],
  // the house line, broken off, one dot out of reach
  away: () => [['M88 30C80 19 70 15 58 15C34 15 15 25 15 60C15 95 35 105 60 105C80 105 96 98 102 80', 'M45 45C55 33 65 33 75 45M75 75C65 87 55 87 45 75C33 65 33 55 45 45'],
    [[30, 30], [60, 30], [30, 60], [60, 60], [30, 90], [60, 90], [90, 90], [84, 60], [104, 50]]],
};

export function emptyKolam(kind = '') {
  const draw = DRAWINGS[kind];
  const kids = draw ? (([lines, dots]) => [svg('path', { class: 'muggu-line', d: lines.join(' ') }),
    ...dots.map(([x, y]) => svg('circle', { cx: Math.round(x * 10) / 10, cy: Math.round(y * 10) / 10, r: 2.5, class: 'muggu-dot' }))])(draw()) : figure();
  return svg('svg', { viewBox: '10 10 104 100', class: 'muggu empty-kolam', 'aria-hidden': 'true', focusable: 'false', 'data-kolam': kind || 'house' }, kids);
}

// Two lines cross and part around a row of dots, and join in a loop at both ends: one closed line.
export function kolamMargin(rings = 6) {
  const L = 72, y = i => 24 + i * L, end = y(rings);
  const side = (i, s) => `C${36 + s * 40} ${y(i) + 22} ${36 + s * 40} ${y(i) + L - 22} 36 ${y(i + 1)}`;
  const back = (i, s) => `C${36 + s * 40} ${y(i) + L - 22} ${36 + s * 40} ${y(i) + 22} 36 ${y(i)}`;
  const steps = Array.from({ length: rings }, (_, i) => i), turn = i => (i % 2 ? -1 : 1);
  const d = `M36 ${y(0)} ${steps.map(i => side(i, turn(i))).join(' ')} C${36 + turn(rings) * 22} ${end + 16} 44 ${end + 22} 36 ${end + 22}`
    + ` C28 ${end + 22} ${36 - turn(rings) * 22} ${end + 16} 36 ${end} ${steps.reverse().map(i => back(i, -turn(i))).join(' ')}`
    + ` C14 16 28 2 36 2 C44 2 58 16 36 ${y(0)} Z`;
  return ['start', 'end'].map(at => svg('svg', { viewBox: `0 0 72 ${end + 24}`, width: 72, height: end + 24, class: 'muggu kolam-margin', 'data-at': at, 'aria-hidden': 'true', focusable: 'false' },
    [svg('path', { class: 'muggu-line', d }), ...Array.from({ length: rings }, (_, i) => svg('circle', { cx: 36, cy: y(i) + L / 2, r: 3, class: 'muggu-dot' }))]));
}
