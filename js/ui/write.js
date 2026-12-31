// ui/write.js: the writing trainer screens (SPECS S17 "Screens", S18 "Words", "Daily use").
//
//   #/write           S36 item 2: one line, one Start, "I can write: N words", "Practise words", "My words", the
//                     week's picture, then the letters and joined letters met (syllables folded)
//   #/write/<id>      one item's ladder from its stored stage to the last one (W:<item id> for a word)
//   #/write/practice  a practice run (the Home row opens it, straight to the pad; ?n=5: of 5, S44); #/write/free the scratchpad
//   #/write/words     the words open for writing, written ones first; #/write/my the learner's own words
//   #/write/week      the week's words as a picture to share
//   #/write/meet      S20: the run from a lesson's "Write the letters you just met" card (ids in sessionStorage
//                     'telugu.write-meet', at most 8); it ends with "Back to Home" ([data-session][data-meet])
//   reviewTail(slot, {onDone})   S18 "Writing in reviews": up to 2 items from memory, not scored
//   readRun(el, items)   S44 B5: "Read your own words", drawn by ui/review.js; nothing is scored or stored
//   readThisCard(taught, {fresh, read}) / writeThisLink(lessonId)   S36 items 10 and 11: blocks for the end of a lesson
// Test hooks: [data-write-screen], [data-write-cell][data-item][data-stage][data-due], .ww-intro[data-write-*],
// [data-session] (data-at, data-total), [data-summary] with [data-sum-item][data-stars][data-moved],
// [data-free] (the scratchpad), [data-review-tail], [data-first-day], [data-flash], [data-can-write],
// [data-my-form], [data-my-word], [data-week], [data-read-this], [data-write-this].

import * as store from '../store.js';
import { h, icon, ensureStyles } from '../ex/common.js';
import { teNode } from './te.js';
import { describe, mountLadder, STAGE_NAMES, firstStage, topStage, starsNode, soundOf, playItem, newSession } from '../write/ladder.js';
import { rivalIds } from '../write/rivals.js';
import { SESSION, loadPool, writeItems as poolItems, writeCounts, pickRun, pickWords, runCounts, canWrite } from '../write/pool.js';
import { readThis, wordToWrite, listJoin } from '../write/words.js';
import { ownWords } from '../reading.js';   // S44 B5
import { loadIndex, loadUnit } from '../content.js';
import { addMyWord, removeMyWord, isMine, MY_MAX, LABEL_MAX } from '../write/mywords.js';
import { weekWords, weekTitle, drawWeek, dropInk, FROM as WEEK_FROM } from '../write/week.js';
import { backLink, kolamGround, notFound, tabShell } from './back.js';
import { emptyKolam } from './kolam.js';
import { mountPad, letterLayout } from '../write/pad.js';
import { fontReady } from '../write/glyph.js';
import * as prog from '../write/progress.js';

export const writeItems = poolItems;

// Returns a promise that settles when write.css has loaded (or failed, or after 3 s), so a screen is never
// laid out unstyled for a moment (cells measured before the sheet arrived were 22 px tall).
let styled = null;
export function writeStyles() {
  ensureStyles();
  if (styled) return styled;
  if (typeof document === 'undefined') return (styled = Promise.resolve());
  const href = new URL('../../css/write.css', import.meta.url).href;
  const old = [...document.querySelectorAll('link[rel="stylesheet"]')].find(l => l.href === href);
  if (old && old.sheet) return (styled = Promise.resolve());
  const link = old || document.createElement('link');
  styled = new Promise((resolve) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', resolve, { once: true });
    setTimeout(resolve, 3000);
  });
  if (!old) { link.rel = 'stylesheet'; link.href = href; document.head.append(link); }
  return styled;
}

// S38 W: with large text the pad and its buttons can start under the edge of the window, and a finger on the pad draws
// instead of scrolling. So a new step opens with them in view, the instruction just above; at normal text they fit anyway.
export function padInView(lad) {
  if (!lad) return;
  const show = () => setTimeout(() => {
    if (!lad.isConnected || parseFloat(getComputedStyle(document.documentElement).fontSize) < 19) return;
    const pad = lad.querySelector('.wl-box, .draw-box');
    const last = [...lad.querySelectorAll('.wl-actions .btn, .draw-actions .btn')].filter(b => b.offsetParent).pop() || pad;
    if (!pad) return;
    // S40 #14: "Copy the letter shown above": that letter stays in view, above the pad
    // (S41 N9) with how it is said and what it means on one line under it: other things get smaller, never that line
    const model = lad.dataset.stage === 'copy' ? lad.querySelector('.wl-target-te') : null;
    const topOf = () => model.getBoundingClientRect().top - 8;
    const fits = () => last.getBoundingClientRect().bottom + 8 - innerHeight <= topOf();
    lad.classList.remove('is-tight', 'is-tightest');
    for (const c of ['is-tight', 'is-tightest']) if (model && !fits()) lad.classList.add(c);
    if (model && lad.classList.contains('is-tight')) {
      model.style.removeProperty('--wl-tight');
      const kids = [...model.children], px = parseFloat(getComputedStyle(kids[0] || model).fontSize);
      const wide = kids.reduce((n, k) => n + k.getBoundingClientRect().width + 2, 0), room = model.parentElement.clientWidth - 62;
      const now = lad.classList.contains('is-tightest') ? .78 : 1;
      if (wide > room && px > 20) model.style.setProperty('--wl-tight', String(Math.max(20 / px, room / wide - .02) * now));
    }
    const whole = () => fits() || pad.getBoundingClientRect().bottom + 8 - innerHeight <= topOf();   // a very low window: the buttons are a scroll away, the word is not
    const by = Math.min(model && whole() ? topOf() : Infinity, last.getBoundingClientRect().bottom + 8 - innerHeight, pad.getBoundingClientRect().top - 8);
    if (by <= 0) return;
    // S41 N6: the window never starts in the middle of a line: it opens at the letter if that is enough, else at what
    // comes next, and the page is made long enough to get there
    const edges = ['.wl-target', '.wl-slot'].map(q => lad.querySelector(q)).filter(e => e && e.offsetHeight)
      .map(e => e.getBoundingClientRect().top + parseFloat(getComputedStyle(e).paddingTop) - 8);   // S43 V2: air above a word is not part of it
    const to = Math.min(edges.find(y => y >= by - 4) ?? Infinity, pad.getBoundingClientRect().top - 8);
    lad.style.minHeight = `${Math.ceil(to + innerHeight - lad.getBoundingClientRect().top)}px`;
    scrollBy({ top: to, behavior: 'auto' });
  }, 80);   // after the ladder has measured itself
  show();
  new MutationObserver(show).observe(lad, { attributes: true, attributeFilter: ['data-stage'] });
}

// S36 item 3 (WRT-02): the one way a pad opens on these screens, so every pad knows the letters it can be mistaken
// for (the ladder finds the ones of a syllable, a joined letter and a word itself)
function openPad(slot, item, P, opts = {}) {
  const single = item && !item.syllable && !item.word && !item.cluster;
  const rivals = single ? rivalIds(item.id, P.L.letters || []).map(id => describe(id, P.L, null)).filter(Boolean) : undefined;
  const m = mountLadder(slot, item, { strokes: P.S, letters: P.L.letters, ...(rivals ? { rivals } : {}), ...opts });
  padInView(slot.querySelector('[data-ladder]'));
  return m;
}

function stageDots(stage, from, top = 4) {
  return h('span', { class: 'ww-dots', 'aria-hidden': 'true' },
    STAGE_NAMES.slice(from, top + 1).map((_, i) => h('span', { class: `ww-dot${i + from < stage ? ' is-past' : ''}${i + from === stage ? ' is-on' : ''}` })));
}

function applyHand(el) {
  const s = store.get('settings') || {};
  el.toggleAttribute('data-left', !!s.leftHanded);
}

const nameOf = it => (it.word ? it.en : it.rom);

// S25 F1: a cell's stage in words (stage names stay plain: "New", "Trace", "Copy", "From memory")
const stageWord = (r, stage) => (!r ? 'New' : stage >= 5 ? 'From sound' : stage === 4 ? 'From memory' : STAGE_NAMES[stage]);
// S25 F4: what the learner does next time, in plain words
const NEXT_TIME = ['Next time: watch it being written', 'Next time: trace over it', 'Next time: with a faint guide',
  'Next time: copy it from a model', 'Next time: from memory', 'Next time: from its sound'];
export const nextTimeText = stage => NEXT_TIME[Math.max(0, Math.min(5, stage | 0))];
// S25 B1: the screen heading (visually hidden); never the Telugu at Recall / Listen
export function headingFor(item, stage) {
  const memory = stage === 'recall' || stage === 'listen';
  if (item.word) return stage === 'listen' ? 'Listen and write' : memory ? `Write the word for “${item.en}”` : `Write ${item.display}, “${item.en}”`;
  return memory ? `Write ${item.rom}` : `Write ${item.display}, ${item.rom}`;
}
const SKIPPED = 'Skipped for now. It comes back in your next practice.';
let flash = null;   // S25 G6: the note the hub shows once after a skipped single item

export async function render(el, route) {
  const sheet = writeStyles();
  const page = h('section', { class: 'ww', 'data-write-screen': '' });
  applyHand(page);
  el.replaceChildren(page);
  let [P] = await Promise.all([loadPool(), sheet]);
  let { L, S } = P;
  if (!L) throw Object.assign(new Error('letters'), { load: 'letters.json' });   // S37: main.js shows the shared "Could not load this"
  const live = h('p', { class: 'ww-live', role: 'status' });
  let current = null;
  const stop = () => { if (current) { current.destroy(); current = null; } };
  const desc = id => describe(id, L, S, P.wordMap);

  if (route && route.name === 'writeItem') {
    const id = route.params.id;
    if (['words', 'my', 'week', 'review-strokes', 'samples'].includes(id)) tabShell(page, ['review-strokes', 'samples'].includes(id) ? 'settings' : '');
    if (id === 'free') { free(); return stop; }
    if (id === 'words') { wordsList(); return stop; }
    if (id === 'my') { mine(); return stop; }
    if (id === 'week') { await week(); return stop; }
    S = await P.strokes();   // from here on something is drawn
    // S44 B2: the number Home said is the number that opens
    if (id === 'practice') { const n = Number(route.query && route.query.n); session(n >= 1 && n <= SESSION ? pickRun(P, Math.floor(n)) : pickRun(P), true); return stop; }
    // S21: the stroke review for a native writer and the optional handwriting samples (own modules, local data)
    if (id === 'review-strokes') return (await import('./write-review.js')).mountReview(page, P);
    if (id === 'samples') return (await import('./write-samples.js')).mountSamples(page, P);
    // S20: the run started from a lesson's "Write the letters you just met" card (ids kept by ui/lesson.js)
    if (id === 'meet') {
      let ids = [];
      try { ids = JSON.parse(sessionStorage.getItem('telugu.write-meet') || '[]'); } catch { ids = []; }
      session((Array.isArray(ids) ? ids : []).filter(x => typeof x === 'string' && desc(x)).slice(0, 8), true, true);
      return stop;
    }
    one(id);
    return stop;
  }
  grid();
  return stop;

  // ---- one item ----
  function one(id) {
    const item = desc(id);
    if (!item) {
      const word = id.startsWith('W:');
      page.replaceChildren(notFound({ title: word ? 'That word is not open yet' : "We can’t find that letter", to: '#/write', label: 'Back to Writing', nav: 'practice',
        ...(word ? { text: 'It opens when you have finished its lesson and can copy its letters.' } : {}) }));
      return;
    }
    // S25 B1/B2: the heading is for screen readers (the target head shows the item); the close button sits in
    // the ladder's header row; the "unverified" line is the ladder's own (said once, B6)
    const title = h('h1', { class: 'visually-hidden ww-title', tabindex: '-1' });
    const close = h('a', { class: 'btn btn-quiet ww-close', href: '#/write', 'aria-label': 'Close: back to all writing' }, icon('cross'));
    const slot = h('div', { class: 'ww-slot' });
    page.replaceChildren(title, slot, kolamGround());
    page.classList.add('has-ground');
    newSession();
    current = openPad(slot, item, P, {
      lastLabel: 'Back to all writing', close,
      onFinish: () => { location.hash = '#/write'; },
      // S25 G6: Skip leaves the stage as it is and goes back to the hub with a note
      onSkip: () => { flash = SKIPPED; if (location.hash !== '#/write') location.hash = '#/write'; else grid(); },
    });
    const lad = slot.querySelector('[data-ladder]');
    const sync = () => { const t = headingFor(item, lad ? lad.dataset.stage : ''); if (title.textContent !== t) title.textContent = t; };
    sync();
    if (lad) new MutationObserver(sync).observe(lad, { attributes: true, attributeFilter: ['data-stage'] });
    try { title.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  // a play button beside a row; without a clip the row says so, as audioButtons() in ex/common.js does (S42)
  function playBtn(it) {
    if (!soundOf(it, L.letters)) {
      return h('span', { class: 'audio-pair', 'data-noaudio': '' },
        h('span', { class: 'audio-none', text: 'no audio yet' }),
        h('button', { type: 'button', class: 'ww-play', disabled: true, 'aria-label': 'No audio yet' }, icon('noaudio')));
    }
    const b = h('button', { type: 'button', class: 'ww-play', 'aria-label': `Play ${nameOf(it)}` }, icon('play'));
    b.addEventListener('click', () => {
      live.textContent = '';
      playItem(it, L.letters).then(r => { if (r === false) live.textContent = 'Audio could not play. Tap to try again.'; });
    });
    return b;
  }

  // the shell's layout: 'focus' hides the main navigation (main.js SCREENS); the router sets it again on every address
  function layoutOf(kind) {
    const shell = document.getElementById('shell');
    if (shell) shell.dataset.layout = kind;
  }

  // ---- the hub ----
  function grid() {
    stop();
    layoutOf('nav');
    const t0 = performance.now();
    const { letters, syllables, words, clusters } = P;
    const now = Date.now();
    const items = prog.allItems();
    const head = h('h1', { class: 'screen-title', text: 'Writing', tabindex: '-1' });
    const back = backLink('#/practice', 'Practice');
    const freeBtn = h('a', { class: 'btn btn-quiet ww-free-btn', href: '#/write/free', text: 'Free writing' });
    const note = flash ? h('p', { class: 'ww-flash', 'data-flash': '', text: flash }) : null;
    flash = null;
    live.textContent = '';
    if (!letters.length) {
      page.replaceChildren(back, head, note || '', h('div', { class: 'state-empty ww-first', 'data-first-day': '' }, emptyKolam('write'),
        h('p', { class: 'ww-first-lead', text: 'Writing opens once you meet a letter in a lesson. You trace it, copy it, then write it from memory.' }),
        h('a', { class: 'btn btn-main', href: '#/' }, 'Go to Learn')), row('My words', '#/write/my', { 'data-row-my': '' }), freeBtn, kolamGround());
      page.classList.add('has-ground');
      return;
    }
    const run = pickRun(P);
    const cnt = writeCounts(P.ids, now), k = runCounts(run);
    const n = (c, one) => (c ? `${c} ${one}${c === 1 ? '' : 's'}` : null);
    const what = listJoin([n(k.letters, 'letter'), k.joined ? `${k.joined} joined letter${k.joined === 1 ? '' : 's'}` : null, n(k.words, 'word')].filter(Boolean));
    const intro = h('p', { class: 'ww-intro', 'data-write-due': String(cnt.due), 'data-write-new': String(cnt.fresh),
      'data-write-words': String(cnt.words), 'data-write-left': String(cnt.left),
      text: !run.length ? 'Nothing to write today.' : cnt.left ? `${what}, about ${k.minutes} minute${k.minutes === 1 ? '' : 's'}` : 'Done for today. You can write more if you like.' });
    const go = h('button', { type: 'button', class: 'btn btn-main ww-go', text: 'Start', disabled: !run.length });
    go.addEventListener('click', () => startRun(go, pickRun(P)));
    const can = canWrite(P).length;
    const open = [...P.my, ...words.filter(w => w.unlocked)];
    const wk = weekWords(now, new Set(P.wordMap.keys()));
    const rows = h('div', { class: 'ww-rows' },
      open.length ? row(`I can write: ${can} word${can === 1 ? '' : 's'}`, '#/write/words', { 'data-can-write': String(can) }) : null,
      open.length ? row('Practise words', e => startRun(e.currentTarget, pickWords(P)), { 'data-row-practise': '' }) : null,
      row('My words', '#/write/my', { 'data-row-my': '' }),
      wk.length >= WEEK_FROM ? row(weekTitle(wk.length), '#/write/week', { 'data-row-week': '' }) : null);

    const cell = id => {
      const it = desc(id);
      if (!it) return null;
      const rec = items[id] ? prog.getItem(id) : null;
      const from = firstStage(it), top = topStage(it), stage = Math.max(from, rec ? rec.stage : 0);
      const due = !!(rec && rec.stage >= 4 && prog.isDue(rec, now));
      const word = stageWord(rec, stage);
      return h('div', { class: 'ww-item' }, h('a', { class: 'ww-cell', 'data-write-cell': '', 'data-item': id, 'data-stage': String(stage), 'data-due': String(due),
        'aria-label': `${nameOf(it)}: ${stage >= 4 ? 'writing from memory' : `next step ${word}`}`, href: '#/write/' + encodeURIComponent(id) },
      teNode(it.display, { class: 'ww-glyph' }), h('span', { class: 'ww-rom', text: it.rom }), stageDots(stage, from, top)));
    };
    const tiles = ids => h('div', { class: 'ww-grid' }, ids.map(cell));
    const met = clusters.filter(c => c.unlocked).map(c => c.id);
    const fold = (title, ids, attrs) => {   // built when opened: a long course has hundreds of syllables
      const d = h('details', { class: 'ww-more', ...attrs }, h('summary', { text: `${title} (${ids.length})` }));
      d.addEventListener('toggle', () => { if (d.open && !d.querySelector('.ww-grid')) d.append(tiles(ids)); });
      return d;
    };
    page.replaceChildren(...[back, head, note, h('div', { class: 'ww-start' }, intro, go), live, rows,
      h('section', { class: 'ww-group', id: 'ww-sec-letters' }, h('h2', { class: 'ww-h2', text: 'Letters' }), tiles(letters)),
      met.length ? h('section', { class: 'ww-group', id: 'ww-sec-joined', 'data-clusters': '' }, h('h2', { class: 'ww-h2', text: 'Joined letters' }), tiles(met)) : null,
      syllables.length ? fold('Syllables', syllables, { id: 'ww-sec-syllables' }) : null,
      freeBtn, kolamGround()].filter(Boolean));
    page.classList.add('has-ground');
    page.dataset.renderMs = String(Math.round(performance.now() - t0));
  }

  // one row of the hub's list: a link, or a button when it starts something here
  function row(text, to, attrs = {}) {
    const kids = [h('span', { class: 'ww-row-text', text })];
    if (typeof to === 'string') return h('a', { class: 'ww-row', href: to, ...attrs }, kids);
    const b = h('button', { type: 'button', class: 'ww-row', ...attrs }, kids);
    b.addEventListener('click', to);
    return b;
  }
  function top(title) { return [backLink('#/write', 'Writing'), h('h1', { class: 'screen-title ww-title', tabindex: '-1', text: title })]; }
  // S40: an empty list says what fills it and leads there
  function nothing(text, href, label) {
    return h('div', { class: 'state-empty', 'data-nothing': '' }, emptyKolam('words'), h('p', { text }), h('a', { class: 'btn btn-main', href, text: label }));
  }
  function focusTitle() { try { page.querySelector('.ww-title, .screen-title').focus({ preventScroll: true }); } catch { /* ignore */ } }

  // a word as a list row: open it, hear it
  function wordRow(w, extra = null) {
    const it = desc(w.id);
    const rec = prog.allItems()[w.id];
    const stage = Math.max(firstStage(it), rec ? rec.stage || 0 : 0);
    const word = stageWord(rec, stage);
    return h('li', { class: 'ww-wrow' },
      h('a', { class: 'ww-wlink', 'data-write-cell': '', 'data-item': w.id, 'data-stage': String(stage), href: '#/write/' + encodeURIComponent(w.id), 'aria-label': `${it.en}: ${word}` },
        teNode(it.display, { class: 'ww-wte' }), h('span', { class: 'ww-wen', text: it.en }), h('span', { class: 'ww-stage', 'data-stage-word': word, text: word })),
      playBtn(it), extra);
  }

  // ---- S36 item 2: the words that can be written ----
  function wordsList() {
    stop();
    const can = new Set(canWrite(P));
    const all = [...P.my, ...P.words.filter(w => w.unlocked)];
    const yes = all.filter(w => can.has(w.id)), rest = all.filter(w => !can.has(w.id));
    live.textContent = '';
    const list = (title, ws) => (ws.length ? h('section', { class: 'ww-group' }, h('h2', { class: 'ww-h2', text: title }), h('ul', { class: 'ww-wlist' }, ws.map(w => wordRow(w)))) : null);
    page.replaceChildren(...[...top('Words'), live,
      list(`I can write: ${yes.length} word${yes.length === 1 ? '' : 's'}`, yes),
      list(yes.length ? 'Not from memory yet' : 'Ready to write', rest),
      all.length ? null : nothing('A word opens when you have finished its lesson and can copy its letters.', '#/', 'Go to Learn')].filter(Boolean));
    focusTitle();
  }

  // ---- S36 item 5: My words ----
  function mine(said = '') {
    stop();
    const te = h('input', { class: 'ww-input te', id: 'my-te', lang: 'te', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'my-te-err my-note' });
    const en = h('input', { class: 'ww-input', id: 'my-en', type: 'text', maxlength: String(LABEL_MAX), autocomplete: 'off', 'aria-describedby': 'my-en-err' });
    const err = { te: h('p', { class: 'ww-err', id: 'my-te-err', role: 'alert' }), en: h('p', { class: 'ww-err', id: 'my-en-err', role: 'alert' }) };
    const form = h('form', { class: 'ww-form', 'data-my-form': '', novalidate: '' },
      h('label', { class: 'ww-label', for: 'my-te', text: 'Word in Telugu' }), te, err.te,
      h('label', { class: 'ww-label', for: 'my-en', text: 'In English' }), en, err.en,
      h('button', { type: 'submit', class: 'btn btn-main', text: 'Add' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const r = addMyWord(te.value, en.value);
      for (const k of ['te', 'en']) {
        const bad = !r.ok && r.field === k;
        err[k].textContent = bad ? r.error : '';
        (k === 'te' ? te : en).setAttribute('aria-invalid', String(bad));
      }
      status.hidden = true;
      if (!r.ok) { (r.field === 'en' ? en : te).focus(); return; }
      const label = en.value.trim();
      await reload();
      mine(`${label} added.`);
      page.querySelector(`[data-my-word="${CSS.escape(r.id)}"] a`)?.focus();
    });
    const status = h('p', { class: 'ww-flash', role: 'status', text: said, hidden: !said });
    const full = P.my.length >= MY_MAX;
    const list = P.my.length ? h('ul', { class: 'ww-wlist', 'aria-label': 'My words' }, P.my.map(w => {
      const del = h('button', { type: 'button', class: 'btn btn-quiet ww-del', 'aria-label': `Remove ${w.item.en}`, text: 'Remove' });
      const li = wordRow(w, del);
      li.dataset.myWord = w.id;
      if (w.unmet.length) li.append(h('p', { class: 'ww-unmet' }, 'Not met yet: ', w.unmet.flatMap((g, i) => [i ? ', ' : '', teNode(g)])));
      // removing also removes what was practised: asked once
      del.addEventListener('click', () => {
        const yes = h('button', { type: 'button', class: 'btn btn-secondary ww-del-yes', text: 'Remove' });
        const no = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Keep' });
        const ask = h('div', { class: 'ww-ask', role: 'group', 'aria-label': `Remove ${w.item.en}?` }, h('span', { text: `Remove ${w.item.en} and its practice?` }), yes, no);
        no.addEventListener('click', () => { ask.remove(); del.hidden = false; del.focus(); });
        yes.addEventListener('click', async () => { removeMyWord(w.id); dropInk(w.id); await reload(); mine(`${w.item.en} removed.`); focusTitle(); });
        del.hidden = true;
        li.append(ask);
        no.focus();
      });
      return li;
    })) : h('div', { class: 'state-empty', 'data-nothing': '' }, emptyKolam('words'), h('p', { text: 'No words here yet. The ones you add stand here, ready to write.' }));   // the form's own Add is its button
    page.replaceChildren(...[...top('My words'),
      h('p', { class: 'ww-intro', id: 'my-note', text: 'Your family’s names, to write by hand. Ask someone who writes Telugu for the spelling. Kept only on this device and in your backup.' }),
      status, live, full ? h('p', { class: 'ww-intro', text: `You have ${MY_MAX} words. Remove one to add another.` }) : form, list].filter(Boolean));
    if (!said) focusTitle();
  }
  async function reload() { P = await loadPool(); ({ L, S } = P); }

  // ---- S36 item 12: the week's words as a picture ----
  async function week() {
    stop();
    const ws = weekWords(Date.now(), new Set(P.wordMap.keys()));
    if (!ws.length) { page.replaceChildren(...top('Words this week'), nothing('Write a word first. It shows here in your own hand.', '#/write/words', 'Choose a word')); focusTitle(); return; }
    const { pictureBlock } = await import('./write-share.js');
    const canvas = drawWeek(ws);
    canvas.className = 'ww-week';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${weekTitle(ws.length)}, in your handwriting: ${ws.map(w => w.en).join(', ')}`);
    page.replaceChildren(...top(weekTitle(ws.length)), h('div', { class: 'ww-weekbox', 'data-week': '' }, canvas, pictureBlock(canvas, 'my-telugu-words.png')));
    focusTitle();
  }

  // ---- a practice run ----
  /** A run from the hub: the stroke data first (fetched once), unless the learner has gone elsewhere meanwhile. */
  async function startRun(button, list) {
    button.disabled = true;
    S = await P.strokes();
    if (button.isConnected) session(list);
  }

  function session(list, fromHome = false, meet = false) {
    stop();
    if (!list.length && meet) { location.hash = '#/'; return; }   // nothing left to write: back to Home
    if (!list.length) {
      page.replaceChildren(backLink('#/write', 'Writing'), h('h1', { class: 'screen-title', text: 'Writing' }),
        nothing('Nothing to write yet. Meet a letter in a lesson first.', '#/', 'Go to Learn'));
      return;
    }
    // S40: a run has the whole window, as #/write/<id> has (DESIGN 5): the tab bar comes back at its end
    layoutOf('focus');
    newSession();   // S25 D6: the difference sheet opens by itself again once per pair
    let at = 0, passed = 0, skipped = 0;
    const rows = [];   // {id, before, after, stars}
    const box = h('div', { class: 'ww-session', 'data-session': '', 'data-total': String(list.length), ...(meet ? { 'data-meet': '' } : {}) });
    const title = h('h1', { class: 'visually-hidden ww-title', tabindex: '-1', text: 'Writing practice' });
    const count = h('p', { class: 'ww-count' });
    const bar = h('div', { class: 'ww-bar', role: 'progressbar', 'aria-label': 'Practice', 'aria-valuemin': '0', 'aria-valuemax': String(list.length) },
      h('span', { class: 'ww-bar-fill' }));
    const quit = h('button', { type: 'button', class: 'btn btn-quiet ww-quit', text: 'End practice' });
    quit.addEventListener('click', () => (rows.some(r => r.done) ? done() : fromHome ? (location.hash = '#/') : (grid(), focusTitle())));
    const slot = h('div', { class: 'ww-slot' });
    const headRow = h('div', { class: 'ww-session-head' }, count, quit);
    box.append(title, headRow, bar, slot);
    page.replaceChildren(box);
    page.classList.remove('has-ground');
    window.scrollTo(0, 0);   // the row that starts it can be far down the hub
    const nextItem = () => {
      stop();
      if (at >= list.length) { done(); return; }
      box.dataset.at = String(at);
      count.textContent = `${at + 1} of ${list.length}`;
      bar.setAttribute('aria-valuenow', String(at));
      bar.firstChild.style.width = `${(100 * at) / list.length}%`;
      const item = desc(list[at]);
      if (!item) { at += 1; nextItem(); return; }
      const r = prog.getItem(item.id);
      const from = Math.max(firstStage(item), r.stage);
      const to = from >= 4 ? from : from + 1;   // S22: at Listen (5) the review is Listen
      const row = { id: item.id, item, before: from, after: from, stars: 0, done: false };
      rows.push(row);
      current = openPad(slot, item, P, {
        from, to,
        lastLabel: at + 1 < list.length ? (list.length - at > 1 ? 'Next item' : 'Finish') : 'Finish',
        onStage: (_, outcome, res) => {
          if (outcome === 'pass') { passed += 1; row.stars = Math.max(row.stars, (res && res.stars) || 1); } else if (outcome === 'skip') skipped += 1;
          row.after = Math.max(firstStage(item), prog.getItem(item.id).stage);
          row.done = true;
        },
        onFinish: () => { at += 1; nextItem(); },
        // S25 G6: Skip ends this item's turn (no stage change) and goes on to the next item
        onSkip: () => { at += 1; nextItem(); },
      });
      // the button just pressed (Start, Next item) went with the old page
      if (!document.activeElement || document.activeElement === document.body) { try { title.focus({ preventScroll: true }); } catch { /* ignore */ } }
    };
    const done = () => {
      stop();
      bar.firstChild.style.width = '100%';
      const list2 = rows.filter(r => r.done);
      const moved = list2.filter(r => r.after > r.before);
      // S25 F4: plain words: what the learner does next time (stage names stay on the ladder)
      const sum = h('ul', { class: 'ww-sum', 'aria-label': 'What you wrote' }, list2.map(r => h('li', { class: 'ww-sum-row', 'data-sum-item': r.id,
        'data-stars': String(r.stars), 'data-moved': String(r.after > r.before) },
      // after a practice the target can be shown: it has been written
      teNode(r.item.display, { class: 'ww-sum-te' }),
      h('span', { class: 'ww-sum-name', text: nameOf(r.item) }),
      r.stars ? starsNode(r.stars) : h('span', { class: 'ww-sum-skip', text: 'Skipped' }),
      h('span', { class: 'ww-sum-move', text: nextTimeText(r.after) }))));
      const msg = h('div', { class: 'ww-done', tabindex: '-1', 'data-summary': '' },
        h('h2', { class: 'ww-h2', text: 'Practice done' }),
        h('p', { text: `${passed} step${passed === 1 ? '' : 's'} passed${skipped ? `, ${skipped} skipped` : ''}. ${moved.length ? `${moved.length} moved up a step: a little less help next time.` : ''}`.trim() }),
        sum,
        meet ? h('a', { class: 'btn btn-main', href: '#/', text: 'Back to Home' }) : h('a', { class: 'btn btn-main', href: '#/write', text: 'Back to writing' }));
      if (meet) { try { sessionStorage.removeItem('telugu.write-meet'); } catch { /* storage blocked */ } }
      else msg.querySelector('a.btn-main').addEventListener('click', e => { e.preventDefault(); if (location.hash !== '#/write') location.hash = '#/write'; else { grid(); focusTitle(); } });
      slot.replaceChildren(msg);
      // S25 F6: the finished run has no "Done" / "End practice" in its header
      count.textContent = '';
      headRow.hidden = true;
      bar.hidden = true;
      try { msg.focus({ preventScroll: true }); } catch { /* ignore */ }
    };
    nextItem();
  }

  // ---- free writing ----
  // S36 item 8: the box fills the height; the letter to copy is picked from a grid of the letters met
  function free() {
    stop();
    let text = '';
    const pick = h('button', { type: 'button', class: 'btn btn-secondary ww-pick', 'aria-expanded': 'false', 'aria-controls': 'ww-copy', text: 'Letter to copy' });
    const slot = h('div', { class: 'ww-free-box' });
    const undo = h('button', { type: 'button', class: 'btn btn-secondary wl-undo', text: 'Undo' });
    const clear = h('button', { type: 'button', class: 'btn btn-secondary wl-clear', text: 'Clear' });
    const acts = h('div', { class: 'wl-actions', role: 'group', 'aria-label': 'Writing box' }, undo, clear);
    const said = h('p', { class: 'visually-hidden', role: 'status' });
    const met = [...P.letters, ...P.clusters.filter(c => c.unlocked).map(c => c.id)].map(id => L.letters.find(l => l.id === id)).filter(l => l && !['sign', 'mark', 'final'].includes(l.type));
    const choice = (label, te, value) => {
      const b = h('button', { type: 'button', class: 'ww-copy-cell', 'data-copy': value, 'aria-pressed': String(value === ''), 'aria-label': te ? label : null }, te ? teNode(te) : label);
      b.addEventListener('click', () => {
        text = value;
        for (const x of copy.children) x.setAttribute('aria-pressed', String(x === b));
        toggle(false); pick.focus();
        if (pad) pad.clear();
        mount();
      });
      return b;
    };
    const copy = h('div', { class: 'ww-copy', id: 'ww-copy', role: 'group', 'aria-label': 'Letter to copy', hidden: true },
      choice('None', null, ''), met.map(l => choice(l.rom || l.id, l.glyph, l.glyph)));
    const box = h('div', { class: 'ww-free', 'data-free': '' }, slot, acts);
    const toggle = on => { copy.hidden = !on; box.hidden = on; pick.setAttribute('aria-expanded', String(on)); if (on) copy.querySelector('[aria-pressed="true"]').focus(); else if (!pad) mount(); };
    pick.addEventListener('click', () => toggle(copy.hidden));
    copy.addEventListener('keydown', e => { if (e.key === 'Escape') { toggle(false); pick.focus(); } });
    const [back, title] = top('Free writing');
    page.replaceChildren(back, h('div', { class: 'ww-free-head' }, title, met.length ? pick : null), said, copy, box);
    let pad = null, dead = false, sized = '';
    const setBtns = () => { const n = !pad || !pad.count(); undo.disabled = n; clear.disabled = n; };
    const size = () => {
      const w = slot.clientWidth, nav = [...document.querySelectorAll('.nav')].find(x => { const q = x.getBoundingClientRect(); return q.height && q.width > innerWidth / 2 && q.bottom > innerHeight - 4; });
      const hh = innerHeight - (slot.getBoundingClientRect().top + scrollY) - acts.offsetHeight - 24 - (nav ? nav.offsetHeight : 0);
      return [w, Math.max(200, Math.floor(hh))];
    };
    const mount = async () => {
      await fontReady();
      if (dead || box.hidden) return;
      const prev = pad ? pad.timed() : [];
      if (pad) pad.destroy();
      slot.replaceChildren();
      const [w, hh] = size();
      sized = `${w}x${hh}`;
      // the usual 1000-unit letter box in the middle, the paper going on around it
      const b = letterLayout(text || 'అ'), k = 1000 / Math.min(w, hh), W = Math.round(w * k), H = Math.round(hh * k);
      const dx = (W - 1000) / 2, dy = (H - 1000) / 2;
      const layout = { ...b, w: W, h: H, base: b.base + dy, head: b.head + dy, mid: b.mid + dy,
        cells: text ? (b.cells || []).map(c => ({ ...c, x: c.x + dx, x0: c.x0 + dx, x1: c.x1 + dx })) : [] };
      pad = mountPad(slot, { text: text || 'అ', layout, modelAlpha: text ? 0.18 : 0, cellMarks: false,
        label: text ? 'Free writing box with a faint letter to copy' : 'Free writing box', onPenUp: setBtns,
        onResting: () => { said.textContent = 'Another finger is resting on the pad.'; } });
      if (prev.length && pad.el.__pad) pad.el.__pad.add(prev.map(q => q.pts || q));
      setBtns();
    };
    // turned phone, browser bar: a new box only when nothing is on it
    const onResize = () => { if (pad && !pad.count() && size().join('x') !== sized) mount(); };
    window.addEventListener('resize', onResize);
    undo.addEventListener('click', () => { if (pad) { pad.undo(); setBtns(); } });
    clear.addEventListener('click', () => { if (pad) { pad.clear(); setBtns(); } });
    mount();
    current = { destroy() { dead = true; window.removeEventListener('resize', onResize); if (pad) pad.destroy(); pad = null; } };
    try { title.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}

/**
 * S36 item 10: "Read this", for the end of a letter lesson: one known word made only of letters met. The sound and
 * the meaning stay hidden until tapped. Nothing is asked, scored or stored.
 *   readThisCard(taught, {fresh, read}) -> Promise<element | null>
 *     taught  letter ids met (array or Set); fresh  the ids of this lesson (words with one of them come first)
 *     read    the lesson itself had words to read: only the way to the short run is given
 * S44 B5: with two words or more to read, a link opens the short run "Read your own words" (#/review?read=1).
 */
export async function readThisCard(taught, { fresh = [], read = false } = {}) {
  const [P, units] = await Promise.all([loadPool(), courseUnits(), writeStyles()]);
  const w = P.L ? readThis(taught, P.words, fresh) : null;
  // counted as the run itself picks them: every word of the course, not only those of the writing list
  const n = ownWords(units.flatMap(u => u.items || []), { cards: store.get('cards') || {}, letters: (store.get('progress') || {}).letters || {},
    reads: !!(store.get('settings') || {}).reads }).length;
  const link = n > 1 ? h('a', { class: 'btn btn-secondary ww-read-own', href: `#/review?read=1${fresh.length ? `&new=${fresh.join(',')}` : ''}` }, `Read ${n} of your own words`) : null;
  if (read || !w) return link;
  const card = readCard(w.id, P, { 'data-read-this': w.id, 'aria-label': 'Read this' }, h('h2', { class: 'ww-h2', text: 'Read this' }));
  if (link) card.append(link);
  return card;
}

/** The course's units; none when one of them does not load (a count would be too low). */
const courseUnits = () => loadIndex().then(x => Promise.all(x.units.map(u => loadUnit(u.id)))).catch(() => []);

/** One word in Telugu; Check shows the sound and the meaning. Nothing is asked, scored or stored. */
function readCard(id, P, attrs, head, onShow = null, map = P.wordMap) {
  const it = describe(id, P.L, P.S, map);
  const ans = h('p', { class: 'ww-read-ans', tabindex: '-1', hidden: true }, h('b', { text: it.rom || '' }), ` “${it.en}”`);
  const show = h('button', { type: 'button', class: 'btn btn-secondary', text: 'Check' });
  const play = soundOf(it, P.L.letters) ? h('button', { type: 'button', class: 'ww-play', 'aria-label': `Play ${it.rom || it.en}`, hidden: true }, icon('play')) : null;
  if (play) play.addEventListener('click', () => { playItem(it, P.L.letters); });
  show.addEventListener('click', () => {
    ans.hidden = false; show.hidden = true;
    if (play) { play.hidden = false; play.focus(); playItem(it, P.L.letters); } else ans.focus();
    if (onShow) onShow();
  });
  return h('section', { class: 'ww-read', ...attrs }, head, teNode(it.display, { class: 'ww-read-te' }), h('div', { class: 'ww-read-row' }, play, ans, show));
}

/**
 * S44 B5: "Read your own words": words the learner already says, in Telugu only, the sound and the meaning after.
 *   readRun(el, items) -> Promise<boolean>   false: none of them can be shown. No score, no card, nothing is stored.
 */
export async function readRun(el, items) {
  const [P] = await Promise.all([loadPool(), writeStyles()]);
  const map = new Map((P.L ? items : []).map(item => ['W:' + item.id, { item }])), list = [...map.keys()];
  if (!list.length) return false;
  const slot = h('div', { class: 'ww-slot ww-session' }), title = h('h1', { class: 'screen-title', text: 'Read your own words' });
  el.replaceChildren(h('section', { class: 'ww ww-own', 'data-own-words': String(list.length) }, title,
    h('p', { class: 'ww-note', text: 'You say these already. Read each one, then check. Nothing is scored.' }), slot));
  const show = at => {
    const last = at + 1 >= list.length;
    const head = h('h2', { class: 'ww-h2', tabindex: '-1', text: `${at + 1} of ${list.length}` });
    const next = last ? h('a', { class: 'btn btn-main', href: '#/', text: 'Done' }) : h('button', { type: 'button', class: 'btn btn-main', text: 'Next' });
    if (!last) next.addEventListener('click', () => show(at + 1));
    const go = h('div', { class: 'ww-actions' });   // Next comes with the answer
    slot.replaceChildren(readCard(list[at], P, { 'data-read-own': list[at], 'aria-label': `Word ${at + 1} of ${list.length}` }, head, () => { go.append(next); }, map), go);
    if (at) head.focus();
  };
  show(0);
  return true;
}

/**
 * S36 item 11: the link to one word of the lesson just finished.
 *   writeThisLink(lessonId, {cls}) -> Promise<element | null>   null when none of its words is open for writing
 */
export async function writeThisLink(lessonId, { cls = 'btn btn-secondary' } = {}) {
  const [P] = await Promise.all([loadPool(), writeStyles()]);
  const w = P.L ? wordToWrite(lessonId, { words: P.words, items: prog.allItems() }) : null;
  if (!w) return null;
  return h('a', { class: `${cls} ww-write-this`, 'data-write-this': w.id, href: '#/write/' + encodeURIComponent(w.id) }, 'Write a word: ', teNode(w.item.te));
}

/**
 * S18 "Writing in reviews": up to 2 Recall items (letters due for writing), written at the end of a review.
 * Not scored: the writing record is still kept, lesson and recognition scores are never touched.
 * Resolves to false when there is nothing to write (the caller then goes straight on).
 */
export async function reviewTail(slot, { onDone } = {}) {
  writeStyles();
  const P = await loadPool();
  await P.strokes();
  if (!P.L) return false;
  const now = Date.now();
  const ids = P.letters.filter(id => { const r = prog.getItem(id); return r.stage >= 4 && prog.isDue(r, now); }).slice(0, 2);
  if (!ids.length) return false;
  let at = 0, cur = null;
  const box = h('section', { class: 'ww-tail', 'data-review-tail': '', 'aria-label': 'Writing' });
  const head = h('h2', { class: 'ww-h2', tabindex: '-1', text: 'Write from memory' });
  const note = h('p', { class: 'ww-note', text: 'Not scored. Your review is already saved.' });
  const inner = h('div', { class: 'ww-slot' });
  const skip = h('button', { type: 'button', class: 'btn btn-quiet ww-quit', text: 'Skip writing' });
  box.append(head, note, inner, h('div', { class: 'ww-actions' }, skip));
  slot.replaceChildren(box);
  const end = () => {
    if (cur) cur.destroy();
    cur = null;
    box.dataset.done = '';
    box.replaceChildren(h('p', { class: 'ww-note', role: 'status', text: at ? 'Writing done. Nothing here changed your score.' : 'Writing skipped.' }));
    if (typeof onDone === 'function') onDone();
  };
  skip.addEventListener('click', end);
  const next = () => {
    if (cur) cur.destroy();
    if (at >= ids.length) { end(); return; }
    const item = describe(ids[at], P.L, P.S, P.wordMap);
    box.dataset.at = String(at);
    cur = openPad(inner, item, P, { from: 4, to: 4, lastLabel: at + 1 < ids.length ? 'Next' : 'Done',
      onFinish: () => { at += 1; next(); } });
  };
  next();
  try { head.focus({ preventScroll: true }); } catch { /* ignore */ }
  return true;
}
