// ui/back.js: the link back to the tab a screen belongs to (S35 Practice). One look and one place, the
// first thing on every second-level screen, above its title:
//
//   el.prepend(backLink('#/practice', 'Practice'))    or    backLink('#/', 'Learn')
//
// Styles are in app.css (.back-link). It is a plain link: the browser's own back still works as before.
import { h } from '../ex/common.js';

export function backLink(to = '#/practice', label = 'Practice') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = '<path d="M14.5 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
  // the name starts with the word shown (S31), then says what the arrow says
  return h('a', { class: 'back-link', href: to, 'aria-label': `${label}, back` }, s, h('span', { text: label }));
}

// S39 S8: one "Not found" card for every address that names nothing here, or nothing that is open yet (the lesson's
// own look). The main navigation is shown with it, whatever layout the screen itself uses. Styles: app.css (.not-found).
//
//   el.replaceChildren(notFound({title: "We can't find that word", to: '#/write', label: 'Back to Writing', nav: 'practice'}))
export function notFound({ title, text = 'The link may be old or mistyped. Your progress is safe.', to = '#/', label = 'Back to Learn', nav = 'home' }) {
  const shell = document.querySelector('[data-layout]');
  if (shell) shell.dataset.layout = 'nav';
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const kolam = svg('svg', { viewBox: '0 0 120 120', class: 'muggu not-found-kolam', 'aria-hidden': 'true', focusable: 'false' }, figure());
  return h('section', { class: 'not-found', 'data-not-found': '', role: 'alert' }, kolam,
    h('h1', { class: 'screen-title', text: title }), h('p', { text }), h('a', { class: 'btn btn-main', href: to, text: label }));
}

// the kolam figure of the card above: one closed line round nine dots, and the small one inside it
const FIGURE = 'M15 60 C15 25 35 15 60 15 C85 15 105 25 105 60 C105 95 85 105 60 105 C35 105 15 95 15 60 Z'
  + ' M45 45 C55 33 65 33 75 45 C87 55 87 65 75 75 C65 87 55 87 45 75 C33 65 33 55 45 45 Z';
function svg(name, attrs, kids = []) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
const figure = () => [svg('path', { class: 'muggu-line', d: FIGURE }),
  ...[30, 60, 90].flatMap(y => [30, 60, 90].map(x => svg('circle', { cx: x, cy: y, r: 2.5, class: 'muggu-dot' })))];

let grounds = 0;
/** S39 S7: the same figure as a calm floor under a short page on a wide window (from 48em, and only where the page
    leaves 120 px free: app.css .kolam-ground). Decoration: it is the page's last child and takes only free room. */
export function kolamGround() {
  const id = `kolam-g-${++grounds}`;
  return h('div', { class: 'kolam-ground', 'aria-hidden': 'true' }, svg('svg', { class: 'muggu', focusable: 'false' }, [
    svg('defs', {}, [svg('pattern', { id, width: 120, height: 120, patternUnits: 'userSpaceOnUse' }, figure())]),
    svg('rect', { width: '100%', height: '100%', fill: `url(#${id})` })]));
}
