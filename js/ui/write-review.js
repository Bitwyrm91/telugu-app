// ui/write-review.js: #/write/review-strokes, the stroke-order check for a native writer (SPECS S21 item 1).
//
// One letter per screen: the strokes written one after another (Replay), the still picture with numbered start
// dots and direction arrows, the letter's name; "Looks right" / "Wrong" / "Not sure". "Wrong" opens an optional
// note and a pad to draw the letter the way the reviewer writes it (the correction). "12 of 62", Back / Next,
// resume where they left off, a list with status chips to jump around, Share results. Stored locally
// (write/review.js); never read by grading, lesson scores or review scheduling.
//
// Test hook: el.__review = {ids, index(), go(i), list(), pad()}.

import { h, icon } from '../ex/common.js';
import { teNode } from './te.js';
import { backLink } from './back.js';
import { emptyKolam } from './kolam.js';
import { strokeFigure, strokePlayer, drawStyles } from './draw.js';
import { strokeEntryOk } from '../exgen.js';
import { mountPad, letterLayout } from '../write/pad.js';
import { getTarget, strokeFit, targetFor, fontReady } from '../write/glyph.js';
import * as rv from '../write/review.js';
import { stamp } from '../write/share.js';
import { shareBlock } from './write-share.js';

const CHIP = { right: ['tick', 'Looks right'], wrong: ['cross', 'Wrong'], unsure: ['question', 'Not sure'] };

export function chip(verdict) {
  if (!verdict) return h('span', { class: 'sr-chip sr-chip-none', 'data-chip': 'none', text: 'Not yet' });
  const [ic, words] = CHIP[verdict];
  return h('span', { class: `sr-chip sr-chip-${verdict}`, 'data-chip': verdict }, icon(ic), h('span', { text: words }));
}

/** The letters with stroke data, in the letter chart's order. */
export function reviewLetters(L, S) {
  const E = (S && S.letters) || {};
  return ((L && L.letters) || []).filter(l => strokeEntryOk(E[l.id])).map(l => ({ letter: l, entry: E[l.id] }));
}

export function mountReview(page, P) {
  drawStyles();
  const carrier = (P.L && P.L.carrier) || 'న';
  const list = reviewLetters(P.L, P.S);
  const ids = list.map(x => x.letter.id);
  let alive = true, cleanup = [], pad = null, view = 'letter';
  let i = Math.min(rv.load().pos, Math.max(0, ids.length - 1));

  const head = h('div', { class: 'sr-top' },
    backLink('#/settings', 'Settings'),   // S43 V3
    h('h1', { class: 'screen-title sr-title', text: 'Check stroke order' }));
  const body = h('div', { class: 'sr-body' });
  const root = h('div', { class: 'rv', 'data-review': '' }, head, body);
  page.append(root);

  if (!ids.length) {
    body.append(h('div', { class: 'state-empty' }, emptyKolam('write'), h('p', { text: 'The stroke pictures are not in the app yet.' })));
    return () => {};
  }

  const stopAll = () => { for (const f of cleanup) { try { f(); } catch { /* ignore */ } } cleanup = []; if (pad) { pad.destroy(); pad = null; } };
  const nameOf = l => l.rom || l.id;
  const showOf = l => { const tf = targetFor(l, carrier); return tf ? tf.display : l.glyph; };

  function go(n) {
    i = Math.max(0, Math.min(ids.length - 1, n));
    rv.setPos(i);
    letterView();
  }

  function counts() {
    const items = rv.load().items;
    const c = { right: 0, wrong: 0, unsure: 0 };
    for (const id of ids) if (items[id] && c[items[id].verdict] !== undefined) c[items[id].verdict] += 1;
    return { ...c, done: c.right + c.wrong + c.unsure };
  }

  // ---- one letter ----
  function letterView(focusTitle = true) {
    stopAll();
    view = 'letter';
    const { letter, entry } = list[i];
    const id = letter.id;
    root.dataset.view = 'letter';
    root.dataset.letter = id;
    const verdict = rv.verdictOf(id);
    const n = entry.strokes.length;
    const name = h('div', { class: 'sr-name' },
      teNode(showOf(letter), { class: 'sr-glyph' }),
      h('span', { class: 'sr-rom', text: nameOf(letter) }),
      h('span', { class: 'sr-count', text: `${n} stroke${n === 1 ? '' : 's'}` }));
    const progress = h('div', { class: 'sr-progress' },
      h('span', { class: 'sr-pos', 'data-pos': '', text: `${i + 1} of ${ids.length}` }),
      chip(verdict),
      h('button', { type: 'button', class: 'btn btn-quiet sr-list-go', text: 'All letters' }));
    progress.querySelector('.sr-list-go').addEventListener('click', listView);

    const player = strokePlayer(entry, { label: `How the app writes ${nameOf(letter)}, stroke by stroke` });
    const replay = h('button', { type: 'button', class: 'btn btn-secondary sr-replay' }, icon('play'), h('span', { text: 'Replay' }));
    replay.addEventListener('click', () => player.play());
    cleanup.push(() => player.stop());
    const figs = h('div', { class: 'sr-figs' },
      h('figure', { class: 'sr-fig sr-fig-play' }, h('div', { class: 'sr-box' }, player.svg), h('figcaption', {}, replay)),
      h('figure', { class: 'sr-fig sr-fig-still' },
        h('div', { class: 'sr-box' }, strokeFigure(entry, { label: `${nameOf(letter)}: ${n} numbered strokes with their direction` })),
        h('figcaption', { class: 'sr-cap', text: 'Numbers: the order. Arrows: the direction.' })));

    const vb = (v, ic, words) => {
      const b = h('button', { type: 'button', class: `btn sr-v sr-v-${v}${verdict === v ? ' is-on' : ''}`, 'data-v': v,
        'aria-pressed': String(verdict === v) }, icon(ic), h('span', { text: words }));
      return b;
    };
    const verdicts = h('div', { class: 'sr-verdicts', role: 'group', 'aria-label': 'Is this how you write it?' },
      vb('right', 'tick', 'Looks right'), vb('wrong', 'cross', 'Wrong'), vb('unsure', 'question', 'Not sure'));
    const wrongSlot = h('div', { class: 'sr-wrong-slot' });
    verdicts.addEventListener('click', e => {
      const b = e.target.closest('.sr-v');
      if (!b) return;
      const v = b.dataset.v;
      if (v === 'wrong') { wrongPanel(wrongSlot, letter, entry); return; }
      rv.setVerdict(id, v);
      if (i < ids.length - 1) go(i + 1); else listView(true);
    });
    const prev = h('button', { type: 'button', class: 'btn btn-secondary sr-prev', disabled: i === 0 }, icon('back'), h('span', { text: 'Back' }));
    const next = h('button', { type: 'button', class: 'btn btn-secondary sr-next', text: i === ids.length - 1 ? 'Finish' : 'Next' });
    prev.addEventListener('click', () => go(i - 1));
    next.addEventListener('click', () => (i < ids.length - 1 ? go(i + 1) : listView(true)));
    const intro = i === 0 && !counts().done
      ? h('p', { class: 'sr-intro', text: 'For someone who writes Telugu. Watch how the app writes each letter, then say if that is the order and direction you use.' })
      : null;
    body.replaceChildren(...[intro].filter(Boolean), progress, name, figs,
      h('p', { class: 'sr-ask', text: 'Is this how you write it?' }), verdicts, wrongSlot,
      h('div', { class: 'sr-nav' }, prev, next));
    if (verdict === 'wrong') wrongPanel(wrongSlot, letter, entry, true);
    player.play();
    if (focusTitle) { try { name.setAttribute('tabindex', '-1'); name.focus({ preventScroll: true }); } catch { /* ignore */ } }
  }

  // ---- "Wrong": a note and the reviewer's own drawing ----
  function wrongPanel(slot, letter, entry, reopen = false) {
    if (pad) { pad.destroy(); pad = null; }
    const id = letter.id;
    const old = rv.load().items[id] || {};
    const tf = targetFor(letter, carrier);
    const note = h('textarea', { class: 'sr-note', rows: '2', maxlength: String(rv.NOTE_MAX),
      'aria-label': 'What is different? (optional)', placeholder: 'What is different? (optional)' });
    note.value = old.note || '';
    const padSlot = h('div', { class: 'sr-pad' });
    const undo = h('button', { type: 'button', class: 'btn btn-secondary sr-undo', text: 'Undo' });
    const clear = h('button', { type: 'button', class: 'btn btn-secondary sr-clear', text: 'Clear' });
    const save = h('button', { type: 'button', class: 'btn btn-main sr-save', text: 'Save' });
    const cancel = h('button', { type: 'button', class: 'btn btn-quiet sr-cancel', text: 'Cancel' });
    const had = old.verdict === 'wrong' && old.strokes && old.strokes.length;
    const panel = h('div', { class: 'sr-wrong', 'data-wrong': '' },
      h('label', { class: 'sr-label', text: 'What is different? (optional)' }), note,
      h('p', { class: 'sr-label', text: 'Draw it the way you write it (optional): one stroke at a time, in your order.' }),
      had ? h('p', { class: 'sr-had', text: `Your earlier drawing (${old.strokes.length} stroke${old.strokes.length === 1 ? '' : 's'}) is kept unless you draw again.` }) : null,
      padSlot,
      h('div', { class: 'sr-pad-tools' }, undo, clear),
      h('div', { class: 'sr-save-row' }, cancel, save));
    note.id = `sr-note-${id}`;
    panel.querySelector('label').setAttribute('for', note.id);
    slot.replaceChildren(panel);
    for (const b of document.querySelectorAll('.sr-v')) { const on = b.dataset.v === 'wrong'; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
    pad = mountPad(padSlot, { text: tf.text, carrier: tf.carrier, layout: letterLayout(tf.text), modelAlpha: 0.16,
      cellMarks: false, label: `Draw ${letter.rom || id} the way you write it` });
    undo.addEventListener('click', () => pad && pad.undo());
    clear.addEventListener('click', () => pad && pad.clear());
    cancel.addEventListener('click', () => { if (pad) { pad.destroy(); pad = null; } slot.replaceChildren(); letterView(false); });
    save.addEventListener('click', async () => {
      const drawn = pad ? pad.strokes() : [];
      let strokes = null, frame = 'strokes';
      if (drawn.length) {
        // into the stroke data's own frame (strokes.json), so a proposal lines up with the current strokes
        let f = null;
        try { await fontReady(); f = strokeFit(entry, await getTarget(tf.text, { carrier: tf.carrier })); } catch { f = null; }
        if (f && f.s > 0) strokes = drawn.map(s => s.map(p => [(p[0] - f.ox) / f.s, (p[1] - f.oy) / f.s]));
        else { strokes = drawn; frame = 'pad'; }
      }
      rv.setVerdict(id, 'wrong', { note: note.value, strokes, frame });
      if (!alive) return;
      if (i < ids.length - 1) go(i + 1); else listView(true);
    });
    if (!reopen) { try { note.focus({ preventScroll: true }); panel.scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ } }
  }

  // ---- the list ----
  function listView(finished = false) {
    stopAll();
    view = 'list';
    root.dataset.view = 'list';
    delete root.dataset.letter;
    const items = rv.load().items;
    const c = counts();
    const grid = h('ul', { class: 'sr-list', 'aria-label': 'Letters' });
    list.forEach(({ letter }, k) => {
      const v = (items[letter.id] || {}).verdict || null;
      const b = h('button', { type: 'button', class: `sr-item${k === i ? ' is-here' : ''}`, 'data-id': letter.id,
        'aria-label': `${letter.rom || letter.id}: ${v ? CHIP[v][1] : 'not checked yet'}` },
        teNode(showOf(letter), { class: 'sr-item-glyph' }), h('span', { class: 'sr-item-rom', 'aria-hidden': 'true', text: letter.rom || letter.id }), chip(v));
      b.addEventListener('click', () => go(k));
      grid.append(h('li', {}, b));
    });
    // S25 H1: grammar by count ("1 looks right")
    const sum = h('p', { class: 'sr-sum', 'data-sum': '',
      text: `${c.done} of ${ids.length} checked: ${c.right} ${c.right === 1 ? 'looks' : 'look'} right, ${c.wrong} wrong, ${c.unsure} not sure.` });
    const share = shareBlock({ label: 'Share results', file: () => `telugu-stroke-review-${stamp()}.json`,
      build: () => rv.exportJson(ids), empty: () => !counts().done, cls: 'sr-share' });
    const back = h('button', { type: 'button', class: 'btn btn-secondary sr-resume', text: `Back to ${list[i].letter.rom || ids[i]}` });
    back.addEventListener('click', () => letterView());
    body.replaceChildren(
      // S25 H1: the closing message is true to the count
      ...(finished ? [h('p', { class: 'sr-finished', text: c.done >= ids.length
        ? `All ${ids.length} checked. Thank you! Share the results when you are ready.`
        : `${c.done} of ${ids.length} checked. Share now or keep going.` })] : []),
      sum, share, back, grid);
    try { body.querySelector('.sr-sum').setAttribute('tabindex', '-1'); body.querySelector('.sr-sum').focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  root.__review = { ids, index: () => i, go, list: () => listView(), view: () => view, pad: () => pad };
  letterView(false);
  return () => { alive = false; stopAll(); };
}
