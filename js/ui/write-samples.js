// ui/write-samples.js: #/write/samples, "Help tune the handwriting checker" (SPECS S21 item 2). Optional.
//
// A calm session, one target at a time: the weakest letters first, then syllables, joined letters and words
// (content/write-samples.json, made by tools/make_write_samples.py), then the other letters. The learner copies
// each target once: Next / Skip / Redo. No marking, no stars, nothing goes to writing progress, lesson scores or
// review scheduling. The current checker's verdict is worked out silently and kept with the sample so the
// maker can compare it with the real writing. Every NEG_EVERY-th item adds an optional "now write the
// look-alike instead" step (a sample of a wrong letter on purpose). Sets of SET_SIZE, stop any time; at most
// CAP samples (the oldest set goes, with a warning on the start screen first). Share / Download / Copy and
// "Delete my samples" (with a confirm). Stored by write/samples.js.
//
// Test hook: el.__samples = {current(), step(), view(), plan, last(), pad()}.

import { h, icon } from '../ex/common.js';
import { teNode } from './te.js';
import { mountPad } from '../write/pad.js';
import { wordLayout, fitsWide, MAX_CELL_PX } from '../write/word.js';
import { resolve, rivalOf, gradeSilently } from '../write/sample-grade.js';
import * as content from '../content.js';
import * as sm from '../write/samples.js';
import { stamp } from '../write/share.js';
import { shareBlock } from './write-share.js';

const KIND_NAME = { letter: 'Letter', syllable: 'Syllable', joined: 'Joined letter', word: 'Word' };

export async function mountSamples(page, P) {
  const L = P.L, S = P.S;
  let data = null;
  try { data = await content.loadWriteSamples(); } catch { data = null; }
  const letterIds = new Set(((L && L.letters) || []).map(l => l.id));
  const plan = sm.plan(data || { items: [], more: ((L && L.letters) || []).filter(l => l.type !== 'cluster').map(l => l.id) }, letterIds);

  let alive = true, pad = null, view = 'start', cur = null, last = null, busy = false;
  const head = h('div', { class: 'sm-top' },
    h('a', { class: 'btn btn-quiet sm-back', href: '#/settings' }, icon('back'), h('span', { text: 'Settings' })),
    h('h1', { class: 'screen-title sm-title', text: 'Help tune the checker' }));
  const body = h('div', { class: 'sm-body' });
  const root = h('div', { class: 'sm', 'data-samples': '' }, head, body);
  page.append(root);

  const drop = () => { if (pad) { pad.destroy(); pad = null; } };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const show = v => { view = v; root.dataset.view = v; };

  function share(main = true) {
    return shareBlock({ label: 'Share samples', cls: 'sm-share', main, file: () => `telugu-writing-samples-${stamp()}.json`,
      build: () => sm.exportJson(), empty: () => !sm.load().samples.length });
  }

  function deleteRow() {
    const slot = h('div', { class: 'sm-del-slot' });
    const del = h('button', { type: 'button', class: 'btn btn-quiet sm-danger sm-delete' }, icon('cross'), h('span', { text: 'Delete my samples' }));
    del.addEventListener('click', () => {
      const n = sm.load().samples.length;
      const yes = h('button', { type: 'button', class: 'btn btn-secondary sm-confirm-yes', text: 'Delete all' });
      const no = h('button', { type: 'button', class: 'btn btn-main sm-confirm-no', text: 'Keep them' });
      const box = h('div', { class: 'sm-confirm', role: 'alertdialog', 'aria-label': 'Delete samples' },
        h('p', { class: 'sm-say', text: `Delete all ${plural(n, 'sample')} from this device? This cannot be undone.` }),
        h('div', { class: 'sm-confirm-row' }, no, yes));
      no.addEventListener('click', () => { slot.replaceChildren(); del.hidden = false; del.focus(); });
      yes.addEventListener('click', () => { sm.clearAll(); startView('Your samples are deleted.'); });
      del.hidden = true;
      slot.replaceChildren(box);
      no.focus();
    });
    if (!sm.load().samples.length) del.disabled = true;
    return h('div', { class: 'sm-del' }, del, slot);
  }

  // ---- start ----
  function startView(note = '') {
    drop(); show('start');
    const r = sm.load();
    const resume = r.inSet > 0 && !sm.setDone(r);
    const setNo = sm.setDone(r) ? r.set + 1 : r.set;
    const left = sm.SET_SIZE - (resume ? r.inSet : 0);
    const warn = sm.wouldDrop(left, r);
    const start = h('button', { type: 'button', class: 'btn btn-main sm-start' }, icon('pen'),
      h('span', { text: resume ? `Go on with set ${r.set} (${r.inSet} of ${sm.SET_SIZE} done)` : `Start set ${setNo} (${sm.SET_SIZE} to write)` }));
    start.addEventListener('click', () => { if (sm.setDone(sm.load())) sm.startSet(); next(); });
    body.replaceChildren(h('div', { class: 'sm-start-box' },
      note ? h('p', { class: 'sm-say sm-note', role: 'status', text: note }) : null,
      h('p', { class: 'sm-intro', text: 'Optional. You copy letters and words once each, the way you usually write. Nothing is marked and nothing counts towards your writing practice.' }),
      h('p', { class: 'sm-intro', text: 'Your writing stays on this device. It only leaves when you press Share samples and send the file to the app’s maker, who uses it to make the checker fairer.' }),
      h('p', { class: 'sm-say sm-count', text: r.samples.length ? `${plural(r.samples.length, 'sample')} saved (the phone keeps up to ${sm.CAP}).` : 'No samples saved yet.' }),
      warn ? h('p', { class: 'sm-warn', role: 'note' }, icon('info'),
        h('span', { text: ` This set will remove your oldest samples (set ${warn.set}, ${plural(warn.count, 'sample')}) to make room. Share them first if you have not.` })) : null,
      start,
      plan.length ? null : h('p', { class: 'sm-say', text: 'The list of things to write could not be loaded.' }),
      share(false), deleteRow()));
    if (!plan.length) start.disabled = true;
  }

  // ---- one item (and the look-alike step) ----
  async function next() {
    drop();
    let r = sm.load();
    if (sm.setDone(r)) return doneView(true);
    for (let tries = 0; tries < plan.length; tries++) {
      const e = plan[r.pos % plan.length];
      const it = resolve(e, L, S);
      if (it && (it.kind !== 'word' || wordFits(it))) return itemView(e, it, null);
      r = sm.passOver();   // cannot be written here (no font data, a word too wide for this screen): not counted
    }
    return doneView(false);
  }

  function wordFits(it) {
    const avail = body.clientWidth || root.clientWidth || 300;
    return fitsWide(it.units.length, Math.min(avail, it.units.length * MAX_CELL_PX));
  }

  function itemView(e, it, neg) {
    drop(); show(neg ? 'neg' : 'item');
    const r = sm.load();
    cur = { e, it, neg };
    const n = Math.min(r.inSet + (neg ? 0 : 1), sm.SET_SIZE);
    const stop = h('button', { type: 'button', class: 'btn btn-quiet sm-stop', 'aria-label': 'Stop for now' }, h('span', { text: 'Stop' }));
    stop.addEventListener('click', () => doneView(false));
    const bar = h('span', { style: `width:${Math.round((100 * (n - (neg ? 0 : 1))) / sm.SET_SIZE)}%` });
    const progress = h('div', { class: 'sm-progress' },
      h('span', { class: 'sm-pos', text: neg ? `Set ${r.set} · extra step` : `Set ${r.set} · ${n} of ${sm.SET_SIZE}` }),
      h('div', { class: 'sm-bar', role: 'progressbar', 'aria-label': 'This set', 'aria-valuemin': '0', 'aria-valuemax': String(sm.SET_SIZE), 'aria-valuenow': String(n - (neg ? 0 : 1)) }, bar),
      stop);
    const tgt = neg
      ? h('div', { class: 'sm-neg', 'data-neg': '' },
        teNode(neg.display, { class: 'sm-neg-glyph' }),
        // S25 D6 (issue 16): name the letter and say what it is a look-alike of
        h('p', { class: 'sm-say', 'data-neg-say': '' }, 'One extra, on purpose: write ', teNode(neg.display, { class: 'sm-inline-te' }),
          neg.rom ? ` (${neg.rom})` : '', ', a look-alike of ', teNode(it.display || it.text, { class: 'sm-inline-te' }),
          it.rom ? ` (${it.rom})` : '', '.'),
        h('p', { class: 'sm-say', text: 'It shows the checker what a wrong letter looks like. Skip it if you like.' }))
      : h('div', { class: 'sm-target', 'data-kind': it.kind },
        teNode(it.display, { class: 'sm-glyph' }),
        h('span', { class: 'sm-kind', text: `${KIND_NAME[it.kind]}${it.rom ? ` \u00b7 ${it.rom}` : ''}` }),
        h('span', { class: 'sm-rom', text: 'Copy it once, the way you usually write.' }));
    const padSlot = h('div', { class: 'sm-pad' });
    const layout = it.kind === 'word' ? wordLayout(it.units) : null;
    if (layout) { padSlot.dataset.wide = ''; padSlot.style.maxWidth = `${it.units.length * MAX_CELL_PX}px`; }
    const redo = h('button', { type: 'button', class: 'btn btn-secondary sm-redo', text: 'Redo' });
    const skip = h('button', { type: 'button', class: 'btn btn-secondary sm-skip', text: 'Skip' });
    const go = h('button', { type: 'button', class: 'btn btn-main sm-next', text: neg ? 'Save' : 'Next' });
    const tools = () => { const none = !pad || !pad.count(); go.disabled = none || busy; redo.disabled = none; };
    body.replaceChildren(progress, tgt, padSlot, h('div', { class: 'sm-nav' }, redo, skip, go));
    pad = mountPad(padSlot, { text: it.text, carrier: it.carrier, modelAlpha: 0, layout: layout || undefined, cellMarks: !!layout,
      label: neg ? `Writing box: write ${neg.display} on purpose` : `Writing box: copy ${it.rom || it.display}`,
      disabled: () => busy, onPenUp: tools });
    tools();
    redo.addEventListener('click', () => { if (pad) pad.clear(); tools(); });
    skip.addEventListener('click', () => { if (busy) return; if (neg) return next(); sm.advance(); next(); });
    go.addEventListener('click', async () => {
      if (busy || !pad || !pad.count()) return;
      busy = true; tools();
      const strokes = pad.strokes();
      const timed = pad.timed(), size = pad.size(), pointer = pad.pointer();
      const grader = await gradeSilently(it, strokes, layout, L);
      const set = sm.load().set;
      const s = sm.sampleOf({ kind: it.kind, id: it.id, text: it.text, rival: neg && neg.text }, timed,
        { pad: size, pointer, grader, negative: !!neg, wrote: neg ? neg.text : null, set });
      sm.addSample(s);
      last = s;
      busy = false;
      if (!alive) return;
      if (neg) return next();
      const after = sm.advance();
      if (after.inSet % sm.NEG_EVERY === 0) {
        const rv = await rivalOf(e, it, L, S);
        if (!alive) return;
        if (rv) return itemView(e, it, rv);
      }
      next();
    });
    try { (neg ? tgt : tgt.querySelector('.sm-glyph') || tgt).scrollIntoView({ block: 'nearest' }); } catch { /* ignore */ }
  }

  // ---- stopped or a set finished ----
  function doneView(full) {
    drop(); show('done');
    const r = sm.load();
    const mine = r.samples.filter(s => s.set === r.set).length;
    const again = h('button', { type: 'button', class: 'btn btn-main sm-again' }, icon('pen'),
      h('span', { text: full ? 'Write another set' : `Go on with set ${r.set}` }));
    again.addEventListener('click', () => startView());
    body.replaceChildren(h('div', { class: 'sm-done', 'data-full': full ? 'true' : 'false' },
      h('h2', { class: 'sm-done-title', text: full ? `Set ${r.set} done. Thank you.` : 'Stopped. Thank you.' }),
      h('p', { class: 'sm-say', text: `${plural(mine, 'sample')} in this set, ${r.samples.length} saved in all. They stay on this device until you share them.` }),
      again,
      share(false),
      h('a', { class: 'btn btn-quiet sm-settings', href: '#/settings', text: 'Back to Settings' })));
  }

  root.__samples = {
    plan,
    current: () => (cur ? { kind: cur.it.kind, id: cur.it.id, text: cur.it.text, carrier: cur.it.carrier, neg: cur.neg ? cur.neg.text : null } : null),
    step: () => sm.load().inSet,
    view: () => view,
    last: () => last,
    pad: () => pad,
  };
  startView();
  return () => { alive = false; drop(); };
}
