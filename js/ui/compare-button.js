// ui/compare-button.js: the "Compare" button (S46 A). Two letters that are easy to mix up, side by side (ui/compare.js).
// Only the button is loaded with a screen; the drawings, their marks and the sentences come when it is tapped.
//
//   comparable(a, b)              the pair has a checked sentence (PAIRS in write/shape.js; tests/s46a holds the two lists together)
//   partnerOf(id, taught)         the first letter it can be compared with that is taught too, or null
//   compareButton(a, b, cx)       the button for two letters (letters.json entries), or null

import { h } from '../ex/common.js';

const PAIRS = ('na|sa ma|ya ra|ttha pa|va pa|ssa pa|pha va|ssa ba|bha ba|ja tha|dha cha|chha da|dda dda|ddha a|aa u|uu e|ee o|oo '
  + 'va|na ra|na ba|o a|ma sign-i|sign-ii sign-u|sign-uu sign-e|sign-ee sign-o|sign-oo cl-ksa|cl-ksha').split(' ').map(p => p.split('|'));

export const comparePairs = () => PAIRS.map(p => p.slice());
export const comparable = (a, b) => PAIRS.some(p => a !== b && p.includes(a) && p.includes(b));
export const partnerOf = (id, taught) => PAIRS.filter(p => p.includes(id)).map(p => (p[0] === id ? p[1] : p[0])).find(o => taught.has(o)) || null;

export function compareButton(a, b, cx) {
  if (!a || !b || !comparable(a.id, b.id)) return null;
  const btn = h('button', { type: 'button', class: 'btn btn-secondary cmp-open', 'data-compare': `${a.id} ${b.id}`, 'aria-haspopup': 'dialog',
    'aria-label': `Compare ${a.rom} and ${b.rom}`, text: 'Compare' });
  let busy = false;
  btn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      const m = await import('./compare.js');
      await m.openCompare(a, b, cx, btn);
      btn.textContent = 'Compare';
      btn.setAttribute('aria-label', `Compare ${a.rom} and ${b.rom}`);
    } catch {   // the files did not arrive: the button says so and can be tapped again
      btn.textContent = 'Could not load. Try again';
      btn.removeAttribute('aria-label');
    } finally { busy = false; }
  });
  return btn;
}
