// ui/kolam.js: the app's one small kolam figure (DESIGN 8 "Motif"): a closed line round nine dots and the small one
// inside it. No imports, so the screen that says "a file did not arrive" can draw it too. Styles: app.css (.muggu).
//
//   figure() -> [node]        the bare figure, 120 x 120 (back.js: the "Not found" card and the floor under short pages)
//   emptyKolam() -> <svg>     S40: the drawing at the head of an empty or failed screen; decorative, the words say it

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

export const emptyKolam = () => svg('svg', { viewBox: '10 10 100 100', class: 'muggu empty-kolam', 'aria-hidden': 'true', focusable: 'false' }, figure());
