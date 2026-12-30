// ex/board.js: the tile board shared by the word banks and tile typing (DESIGN 7 "Word tile").
// Tap a bank tile to put it on the answer line (it leaves a ghost behind); tap a placed tile to
// send it back. A `reuse` tile (the space tile) never runs out. Backspace takes the last one back.
// S43 X1: a Telugu tile with a clip says itself when it is put on the line, as a tapped choice does.
// S43 X2: a word built right twice has its tiles without the sound in Latin letters; a tap shows it (S35).

import { h, teWords, revealRom, icon, shortcutOk, romGroup, showOrder, soundOn, hasAudio, audioMsg, playWithMsg } from './common.js';
import { preload } from '../audio.js';
import { builtTimes, BUILT_ENOUGH } from '../srs.js';

/** Built right twice, no lapse since, and not missed a moment ago: the tiles stand without Latin letters. */
function knowsTiles(id, cx) {
  const c = id && cx.cards ? cx.cards[id] : null;
  return builtTimes(c) >= BUILT_ENOUGH && !!c.fsrs && c.fsrs.state === 2 && !cx.retry;
}

/**
 * tiles: [{kind: 'te'|'en'|'space', w (W, for te), text (for en), value}]
 * opts: {cx, onChange(values), label, id (the exercise's item), key (its id, for the order on a retry),
 *        clip(w) -> the item with the sound of a Telugu tile, or null (or a promise of it),
 *        hush: true on a listening step: the tiles are silent until the answer is checked, then the placed ones speak}
 * The caller puts `msg` (a clip that would not play) under the board.
 */
export function tileBoard(tiles, opts) {
  const { cx } = opts;
  const placed = []; // {i, node}
  let locked = false;

  const line = h('div', { class: 'answer-line', 'aria-label': opts.label || 'Your answer', role: 'group' });
  const bank = h('div', { class: 'bank', role: 'group', 'aria-label': 'Tiles' });

  // design 2 #10, S35: romanization on every tile or on none, so a bare tile never looks like a mistake.
  const shared = romGroup(tiles.filter(t => t.kind === 'te' && t.w).map(t => [t.w, opts.id]), cx);
  const rom = shared === 'show' && cx.settings.rom !== 'on' && knowsTiles(opts.id, cx) ? 'tap' : shared;

  const msg = audioMsg();
  const clips = tiles.map(() => null);
  if (typeof opts.clip === 'function' && soundOn(cx)) {
    const voice = cx.settings.voice === 'm' ? 'm' : 'f';
    tiles.forEach(async (t, i) => {
      if (t.kind !== 'te' || !t.w) return;
      try {
        const it = await opts.clip(t.w);
        if (!hasAudio(it)) return;
        clips[i] = it;
        preload([{ audio: { f: it.audio[voice] || it.audio.f || it.audio.m } }]);   // fast taps do not wait for the network
        if (locked) wake();
      } catch { /* a silent tile */ }
    });
  }
  const say = i => { if (clips[i]) playWithMsg(clips[i], cx, msg); };
  /** After Check on a listening step: the placed tiles can be heard. */
  function wake() {
    if (opts.hush) for (const p of placed) if (clips[p.i]) p.node.disabled = false;
  }

  function face(t, isPlaced) {
    if (t.kind === 'space') {
      return h('span', { class: 'tile-space-face' }, icon('space-bar', 'i-space'),
        h('span', { class: 'en', text: 'space' }));
    }
    if (t.kind === 'te') {
      const words = teWords(t.w, cx, 'md', { tapReveal: false, mode: rom });
      if (isPlaced) revealRom(words);
      return words;
    }
    return h('span', { class: 'en', text: t.text });
  }

  // design 3 #15: an invisible zero-width placed tile (the tallest kind on this board) holds the
  // empty line at one tile row, so the first tile placed moves nothing below it
  const probeTile = tiles.find(t => t.kind === 'te') || tiles[0];
  if (probeTile) line.append(h('span', { class: 'tile-probe', 'aria-hidden': 'true' }, face(probeTile, true)));

  const bankBtns = tiles.map((t, i) => {
    const b = h('button', { type: 'button', class: `tile tile-${t.kind}`, 'data-index': String(i),
      'data-value': t.kind === 'space' ? ' ' : String(t.value), ...(t.kind === 'te' ? { 'data-card': '' } : {}) },
      face(t, false));
    b.addEventListener('click', e => { if (place(i, e.detail === 0) && !opts.hush) say(i); }); // detail 0: Enter / Space, not a pointer
    noRepeat(b);
    return b;
  });
  bank.append(...showOrder(tiles.length, opts.key, cx.retry).map(i => bankBtns[i]));   // S32 rule 25

  // Q3g minor 1: a held Enter / Space on a tile acts once (no auto-repeat clicks)
  function noRepeat(btn) {
    btn.addEventListener('keydown', e => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
    });
  }

  function focusBox() {
    const box = line.parentElement || line;
    box.tabIndex = -1;
    try { box.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function changed() {
    line.classList.toggle('is-empty', placed.length === 0);
    opts.onChange(placed.map(p => tiles[p.i].value));
  }

  function place(i, byKey = true) {
    if (locked) return false;
    const t = tiles[i];
    const b = bankBtns[i];
    if (!t.reuse && b.classList.contains('is-ghost')) return false;
    const node = h('button', { type: 'button', class: `tile tile-${t.kind} tile-placed`,
      'data-value': t.kind === 'space' ? ' ' : String(t.value), ...(t.kind === 'te' ? { 'data-card': '' } : {}) },
      face(t, true));
    const rec = { i, node };
    node.addEventListener('click', e => { if (locked) say(i); else unplace(rec, e.detail === 0); });
    noRepeat(node);
    placed.push(rec);
    line.append(node);
    revealRom(b);
    if (!t.reuse) {
      if (document.activeElement === b) { // keep focus off a hidden tile
        // Q3f S1: by keyboard, on to the next tile; after a pointer click, the board itself, so
        // Enter reaches the page shortcut and checks instead of adding another tile.
        const nx = bankBtns.find(x => x !== b && !x.classList.contains('is-ghost'));
        if (!byKey) focusBox();
        else try { (nx || node).focus({ preventScroll: true }); } catch { /* ignore */ }
      }
      b.classList.add('is-ghost');
      b.setAttribute('aria-disabled', 'true');
      b.setAttribute('aria-hidden', 'true'); // Q3b minor 5: a used tile is out of the reading order
      b.tabIndex = -1;
    }
    changed();
    return true;
  }

  function unplace(rec, byKey = true) {
    if (locked) return;
    const k = placed.indexOf(rec);
    if (k < 0) return;
    const had = document.activeElement === rec.node;
    placed.splice(k, 1);
    rec.node.remove();
    const b = bankBtns[rec.i];
    if (!placed.some(p => p.i === rec.i)) {
      b.classList.remove('is-ghost');
      b.removeAttribute('aria-disabled');
      b.removeAttribute('aria-hidden');
      b.tabIndex = 0;
    }
    // Q3g S1: focus never drops to the page. By keyboard: the neighbouring placed tile (next, else
    // previous), else the tile just put back in the bank; after a pointer click: the board.
    if (had) {
      if (!byKey) focusBox();
      else {
        const nb = (placed[k] || placed[k - 1] || {}).node || b;
        try { nb.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    }
    changed();
  }

  const onKey = e => {
    if (locked || e.key !== 'Backspace') return;
    if (!shortcutOk(e, line.closest('.ex') || line, 'key')) return;
    if (placed.length) { e.preventDefault(); unplace(placed[placed.length - 1]); }
  };
  document.addEventListener('keydown', onKey);
  line.classList.add('is-empty');

  return {
    line,
    bank,
    msg,
    values: () => placed.map(p => tiles[p.i].value),
    offered: tiles.map(t => t.value),
    // S26 rule 2, S38 V11: marks[i] false leaves placed tile i neutral; only an off tile is red, with a cross
    // gap: S42 R3: the index where a word is left out; a small dashed place stands there
    lock(state, marks = null, gap = -1) {
      locked = true;
      for (const b of bankBtns) b.disabled = true;
      // design 4 #6: once graded, the used tiles' ghosts leave the pool (an empty pool goes too)
      for (const b of bankBtns) if (b.classList.contains('is-ghost')) b.style.display = 'none';
      if (bankBtns.every(b => b.style.display === 'none')) bank.style.display = 'none';
      placed.forEach((p, i) => {
        p.node.disabled = true;
        if (!state || (marks && !marks[i])) return;
        p.node.classList.add(`is-${state}`);
        if (state === 'wrong') p.node.append(h('span', { class: 'tile-mark', 'aria-hidden': 'true' }, icon('cross')));
      });
      if (gap >= 0) {
        const tall = line.offsetHeight, hole = h('span', { class: 'tile-gap', 'aria-hidden': 'true' });
        line.insertBefore(hole, placed[gap] ? placed[gap].node : null);
        if (line.offsetHeight > tall) hole.remove();   // no new row for it: the sheet says it in words
      }
      line.dataset.state = state || '';
      wake();
    },
    destroy() { document.removeEventListener('keydown', onKey); },
  };
}
