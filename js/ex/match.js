// ex/match.js: match (S4; DESIGN 7 "Match"). Two columns, Telugu and English. Tap one of each:
// a pair locks in (surface-2 with a tick); a mismatch shows the wrong state (red, a cross, a short shake) for 900 ms and counts a
// miss against both items involved. When every pair is matched the board becomes a small list, one true pair in a row
// (S41 M1), and the answer {misses} is sent.

import { h, ensureStyles, makeCtx, teWords, revealRom, title, actionBar, showVerdict, icon, seededShuffle,
  audioMsg, playWithMsg, romGroup, hasAudio } from './common.js';

export const MISS_MS = 900;   // design 2 E2
const SLIDE_MS = 260;

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  const cx = makeCtx(ctx);
  const ex = exercise;
  const pairs = (ex.pairs || []).map((p, i) => ({ ...p, k: i, id: (p.t && p.t.itemId) || `pair${i}` }));
  const misses = {};
  const rom = romGroup(pairs.filter(p => p.t).map(p => [p.t]), cx);   // S35: under every card or under none
  let sel = { te: null, en: null };
  let matched = 0;
  let busy = false;
  let done = false;
  const msg = audioMsg(); // Q3c S2: a tile's clip that won't play says so, under the board

  function card(p, side) {
    const telugu = side === 'te';
    const c = h('button', { type: 'button', class: `match-card match-${side}`, 'data-pair': String(p.k),
      'data-item': p.id, 'aria-pressed': 'false', ...(telugu ? { 'data-card': '' } : {}) },
      telugu ? teWords(p.t, cx, 'md', { tapReveal: false, mode: rom }) : h('span', { class: 'en', text: p.en }),
      h('span', { class: 'match-mark', 'aria-hidden': 'true' }));
    c.addEventListener('click', () => pick(side, p, c));
    return c;
  }
  // design 1 #10: both columns share one grid (.match-col is display: contents), row n facing row n
  const at = (c, col, row) => { c.style.gridColumn = String(col); c.style.gridRow = String(row); return c; };
  const left = pairs.map((p, i) => at(card(p, 'te'), 1, i + 1));
  const rightOrder = seededShuffle(pairs, (ex.id || pairs.map(p => p.id).join('|')) + (cx.retry ? `:retry:${cx.retry}` : ''));
  const right = rightOrder.map((p, i) => at(card(p, 'en'), 2, i + 1));
  const cardOf = (side, p) => (side === 'te' ? left[p.k] : right[rightOrder.indexOf(p)]);

  function pick(side, p, c) {
    if (busy || done || c.classList.contains('is-matched')) return;
    if (side === 'te') {
      revealRom(c);
      const it = cx.item(p.id);
      if (it && it.audio) playWithMsg(it, cx, msg);   // S26 rule 4: the slow setting, as every play
    }
    const prev = sel[side];
    if (prev) { prev.c.classList.remove('is-selected'); prev.c.setAttribute('aria-pressed', 'false'); }
    if (prev && prev.p === p) { sel[side] = null; return; }
    sel[side] = { p, c };
    c.classList.add('is-selected');
    c.setAttribute('aria-pressed', 'true');
    if (sel.te && sel.en) settle();
  }

  function settle() {
    const a = sel.te, b = sel.en;
    sel = { te: null, en: null };
    for (const x of [a, b]) { x.c.classList.remove('is-selected'); x.c.setAttribute('aria-pressed', 'false'); }
    if (a.p === b.p) {
      for (const x of [a, b]) {
        x.c.classList.add('is-matched');
        x.c.disabled = true;
        x.c.querySelector('.match-mark').append(icon('tick'));
      }
      matched += 1;
      if (matched === pairs.length) finish();
      return;
    }
    for (const id of new Set([a.p.id, b.p.id])) misses[id] = (misses[id] || 0) + 1;
    busy = true;
    // design 2 E2: a wrong pair is not shown by colour alone: each card gets a cross
    for (const x of [a, b]) { x.c.classList.add('is-wrong'); x.c.querySelector('.match-mark').replaceChildren(icon('cross')); }
    setTimeout(() => {
      for (const x of [a, b]) { x.c.classList.remove('is-wrong'); x.c.querySelector('.match-mark').replaceChildren(); }
      busy = false;
    }, MISS_MS);
  }

  const { bar, btn } = actionBar();
  btn.hidden = true;

  // S41 M1: two columns as long as every word stands whole in its card: first smaller words, then one column
  const grid = h('div', { class: 'match-grid' },
    h('div', { class: 'match-col match-col-te', role: 'group', 'aria-label': 'Telugu' }, left),
    h('div', { class: 'match-col match-col-en', role: 'group', 'aria-label': 'English' }, right));
  function fitGrid() {
    if (!grid.isConnected) return;
    grid.classList.remove('is-one', 'is-small');
    const cut = () => [...left, ...right].some(c => {
      const b = c.getBoundingClientRect();
      return b.width > 0 && [...c.querySelectorAll('.te, .rom, .en')].some(e => {
        const r = document.createRange();
        r.selectNodeContents(e);
        const w = r.getBoundingClientRect();
        return w.width > 0 && (w.left < b.left + 4 || w.right > b.right - 4);
      });
    });
    if (cut()) grid.classList.add('is-small');
    if (cut()) grid.classList.replace('is-small', 'is-one');
  }
  let width = 0;
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    if (grid.isConnected && grid.clientWidth !== width) { width = grid.clientWidth; fitGrid(); }
  }) : null;

  // S39 S3, S41 M1: when the last pair is made the board becomes a list, a true pair in each row. The rows come from
  // where their Telugu cards stood (not with reduced motion). A row says its words again when tapped.
  function doneList() {
    const top = root.firstElementChild;
    top.style.marginTop = getComputedStyle(top).marginTop;   // the title keeps its place while the board gets lower
    const from = left.map(c => c.getBoundingClientRect().top);
    const focused = pairs.find(p => [cardOf('te', p), cardOf('en', p)].includes(document.activeElement));
    const rows = pairs.map(p => {
      const it = cx.item(p.id), tries = (misses[p.id] || 0) + 1;
      const kids = [h('span', { class: 'match-row-play' }, hasAudio(it) ? icon('play') : null),
        teWords(p.t, cx, 'sm', { tapReveal: false, mode: cx.settings.rom === 'off' ? 'none' : 'show' }),
        h('span', { class: 'match-row-en' }, h('span', { class: 'en', text: p.en }),
          tries > 1 ? h('span', { class: 'match-tries', text: `${tries} tries` }) : null)];
      const at = { class: 'match-row', 'data-pair': String(p.k), 'data-item': p.id };
      if (!hasAudio(it)) return h('div', at, kids);
      const b = h('button', { type: 'button', ...at }, kids);
      b.addEventListener('click', () => playWithMsg(it, cx, msg));
      return b;
    });
    grid.replaceWith(h('ul', { class: 'match-done', 'data-card': '' }, rows.map(r => h('li', {}, r))));
    if (sizes) sizes.disconnect();
    if (focused) rows[focused.k].focus({ preventScroll: true });
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    rows.forEach((r, i) => {
      const dy = from[i] - r.getBoundingClientRect().top;
      if (r.animate) r.animate([{ transform: `translateY(${dy}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: SLIDE_MS, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    });
  }

  function finish() {
    done = true;
    doneList();
    onAnswer({ misses: { ...misses } });
  }

  const root = h('section', { class: 'ex ex-match', 'data-type': 'match' },
    title('Tap the pairs'),
    grid, msg, bar);
  el.replaceChildren(root);
  fitGrid();
  if (sizes) sizes.observe(grid);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitGrid);

  return {
    root,
    misses: () => ({ ...misses }),
    showResult(result) {
      done = true;
      showVerdict(root, { bar, btn }, result, cx, []);
    },
    destroy() { if (sizes) sizes.disconnect(); },
  };
}
