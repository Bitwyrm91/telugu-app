// ui/back.js: the link back to the tab a screen belongs to (S35 Practice). One look and one place, the
// first thing on every second-level screen, above its title:
//
//   el.prepend(backLink('#/practice', 'Practice'))    or    backLink('#/', 'Learn')
//
// Styles are in app.css (.back-link). It is a plain link: the browser's own back still works as before.
import { h } from '../ex/common.js';
import { svg, figure } from './kolam.js';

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

// S43 V3: a sub-page whose address belongs to a run (Writing > Words, the samples, the stroke check, the game's start)
// stands in the tabs' own shell from 768 px, so its left edge and width are theirs. On a phone it keeps the whole window.
const WIDE = '(min-width: 768px) and (min-height: 600px)';
export function tabShell(page, tab = '') {
  const shell = document.getElementById('shell');
  if (!shell || typeof matchMedia !== 'function') return;
  const m = matchMedia(WIDE);
  // the stroke check and the samples open from Settings, so that tab is the marked one
  if (tab) {
    for (const a of document.querySelectorAll('[data-nav]')) {
      if (a.dataset.nav === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  }
  const set = () => {
    if (page.isConnected) shell.dataset.layout = m.matches ? 'nav' : 'focus';
    else m.removeEventListener('change', set);   // the learner has gone on
  };
  m.addEventListener('change', set);
  set();
}

let grounds = 0;
/** S39 S7: the same figure as a calm floor under a short page on a wide window (from 48em, and only where the page
    leaves 120 px free: app.css .kolam-ground). Decoration: it is the page's last child and takes only free room. */
export function kolamGround() {
  const id = `kolam-g-${++grounds}`;
  return h('div', { class: 'kolam-ground', 'aria-hidden': 'true' }, svg('svg', { class: 'muggu', focusable: 'false' }, [
    svg('defs', {}, [svg('pattern', { id, width: 120, height: 120, patternUnits: 'userSpaceOnUse' }, figure())]),
    svg('rect', { width: '100%', height: '100%', fill: `url(#${id})` })]));
}
