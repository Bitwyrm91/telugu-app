// ui/phrases.js: the phrasebook (SPECS S24 part 1, S33 item 6, S35). Route #/phrases.
//
//   render(el, route) -> cleanup
//   #/phrases             every phrase: finished lessons first, the rest under "Still to come"
//   #/phrases?view=house  "At their house": five very large phrases, one tap each
// Read-only over the compiled content: find a line fast and hear it. Writes nothing to the store
// except progress.stars ({id: {on, at}}).
// Layout: back link, title, the "At their house" link; a sticky bar (search, count, "Starred" switch);
// the list, one <section> per unit with one <ul> per lesson; each row = the row button (opens it,
// aria-expanded) + its play button (a second tap within 3 seconds plays slowly); an open row's panel is
// built when it opens (one open at a time). "Show large" is a modal <dialog> (Escape, Close and browser
// Back close it; focus goes back to the button that opened it).
// The sound spelling is always shown here, for words the learner can read too (S35, UX-02).
// Filtering only toggles `hidden` on rows built once; the time of the last filter is written to
// the screen's data-filter-ms (tests).
// Test hooks: [data-phrases] (data-view, data-filter-ms), [data-pb-count], [data-pb-starred], [data-pb-part=learnt|rest],
// [data-pb-empty] (data-kind none-starred | no-match), li[data-item] (data-learnt), [data-pb-panel],
// [data-act=play|slower|other|star|large|close|clear], dialog[data-pb-large], [data-house], [data-house-item].
// Telugu goes in only through teNode (directly or via ex/common.js teWords).

import * as content from '../content.js';
import * as store from '../store.js';
import * as audio from '../audio.js';
import { teNode, fitTe } from './te.js';
import { noteWords } from './note-words.js';
import { h, ensureStyles, romMode, teWords, hasAudio, audioMsg, icon, romWithEnd } from '../ex/common.js';
import { checkLine } from './check-line.js';
import { buildList, parts, parseQuery, filter, viewOf, countText, isStarred, registerWords, HOUSE, houseItems } from '../phrases.js';
import { wholeCx, tapPlay, playIcons } from './one-play.js';
import { backLink } from './back.js';
import { emptyKolam } from './kolam.js';
import { partMissing, retryPart } from './load-failed.js';
import { keepClips } from './download.js';
import { meaning } from './meaning.js';

// ---- styles ------------------------------------------------------------------------------------

function phraseStyles() {
  ensureStyles();
  const href = new URL('../../css/phrases.css', import.meta.url).href;
  const have = [...document.querySelectorAll('link[rel="stylesheet"]')].find(l => l.href === href);
  if (have) return have.__ready || Promise.resolve();
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.__ready = new Promise(res => { link.onload = res; link.onerror = res; setTimeout(res, 3000); });
  document.head.append(link);
  return link.__ready;
}

// ---- icons this screen adds (24 px grid, 2 px round strokes; DESIGN 6) --------------------------

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const MORE = {
  search: `<circle cx="10.5" cy="10.5" r="6" ${S}/><path d="M15 15l5 5" ${S}/>`,
  star: `<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" ${S}/>`,
  starOn: `<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
  chevron: `<path d="M6 9l6 6 6-6" ${S}/>`,
  large: `<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" ${S}/>`,
  close: `<path d="M6 6l12 12M18 6L6 18" ${S}/>`,
  home: `<path d="M4 11l8-7 8 7v8.5h-5.5v-5h-5v5H4z" ${S}/>`,
  next: `<path d="M9 5l7 7-7 7" ${S}/>`,
  voice: `<circle cx="8" cy="8" r="3" ${S}/><path d="M3 19c0-3 2.2-5 5-5s5 2 5 5" ${S}/><path d="M16 7.5c1.2.9 1.2 3.1 0 4M18.5 5.5c2.4 2 2.4 6 0 8" ${S}/>`,
};
function ic(name, cls = '') {
  if (!MORE[name]) return icon(name, cls);
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = MORE[name];
  return s;
}

function unitNumber(id, fallback) {
  const m = /^u0*(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : fallback;
}

const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// ---- "At their house" (S33 item 6) ----------------------------------------------------------------

const voiceFile = (it, v) => { const a = it.audio || {}; return a[v] || a.f || a.m; };

async function renderHouse(el) {
  const cssReady = phraseStyles();
  // Only the units these five come from are loaded, so it opens fast at the door.
  const ids = [...new Set(HOUSE.map(id => id.split('.')[0]))];
  const units = await Promise.all(ids.map(id => content.loadUnit(id)));   // S38: a failed load is main.js's shared view with "Try again"
  await cssReady;
  const cx = wholeCx();
  const items = houseItems(units);
  const page = h('section', { class: 'ex pb pb-house', 'data-phrases': '', 'data-house': '', 'data-view': 'house' },
    backLink('#/phrases', 'Phrasebook'),
    h('h1', { class: 'screen-title pb-title', text: 'At their house' }));
  if (!items.length) {
    page.append(h('div', { class: 'pb-empty state-empty' }, emptyKolam('search'), h('p', { text: 'These phrases are not in the app yet.' }),
      h('a', { class: 'btn btn-main', href: '#/phrases', text: 'Open the Phrasebook' })));
    el.append(page);
    return undefined;
  }
  const msg = audioMsg();
  page.append(h('p', { class: 'pb-house-how', text: 'Tap to play. Tap again for slow.' }), msg);
  const list = h('ul', { class: 'pb-house-list' });
  for (const it of items) {
    const mode = romMode(it, cx);
    const b = h('button', { type: 'button', class: 'pb-house-card', 'data-house-item': it.id, 'data-card': '', disabled: !hasAudio(it) },
      h('span', { class: 'pb-house-text' },
        teNode(it.te, { class: 'pb-house-te' }),
        mode === 'none' ? null : h('span', { class: 'rom pb-house-rom', text: romWithEnd(it.te, it.rom) }),
        h('span', { class: 'en pb-house-en', text: meaning(it, it.en.replace(/\s*\([^)]*\)\s*$/, '')) })),
      h('span', { class: 'visually-hidden', text: hasAudio(it) ? '. Tap again to hear it slowly' : '. No audio yet' }),
      h('span', { class: 'pb-house-icon', 'aria-hidden': 'true' }, ...(hasAudio(it) ? playIcons() : [icon('noaudio')])));
    b.addEventListener('click', () => tapPlay(b, it, cx, { onOk: msg.ok, onFail: () => msg.fail() }));
    list.append(h('li', {}, b));
  }
  page.append(list);
  el.append(page);
  const v = cx.settings.voice === 'm' ? 'm' : 'f';
  audio.preload(items.map(it => ({ audio: { f: voiceFile(it, v) } })));
  // the five clips are kept on the device (small), so the screen works without a signal next time
  keepClips(items.flatMap(it => (cx.settings.voice === 'alt' ? ['f', 'm'] : [v]).map(x => voiceFile(it, x))).filter(Boolean).map(f => content.audioUrl(f)));
  return () => audio.stop();
}

// ---- the screen --------------------------------------------------------------------------------

export async function render(el, route) {
  const asked = viewOf(route && route.query && route.query.view);
  if (asked === 'house') return renderHouse(el);
  let leave = null;
  const draw = async () => {
    if (leave) leave();
    el.replaceChildren();
    leave = await renderBook(el, route, asked, draw);
  };
  await draw();
  return () => { if (leave) leave(); };
}

/** S38: "Polite" is not said twice: a meaning that ends in "(polite)", "(respectful)" or "(formal)" needs no chip. */
const saysRegister = it => (it.register === 'polite' ? /\([^)]*\b(polite|respectful|formal)\b[^)]*\)/i : /\([^)]*\b(everyday|familiar|casual)\b[^)]*\)/i).test(it.en || '');

async function renderBook(el, route, asked, redraw) {
  const cssReady = phraseStyles();
  const index = await content.loadIndex();   // S37: a failed load is main.js's shared view with "Try again"
  const metas = (index && Array.isArray(index.units)) ? index.units : [];
  let failed = null;
  const units = await Promise.all(metas.map(m => content.loadUnit(m.id).catch(e => { failed = e; return null; })));
  if (failed && !units.some(Boolean)) throw failed;   // S38: nothing arrived: the same shared view, never "0 phrases"
  const pm = failed && partMissing(retryPart(() => Promise.all(metas.map(m => content.loadUnit(m.id))), redraw));
  await cssReady;

  const progress = store.get('progress') || {};
  let stars = { ...((progress && progress.stars) || {}) };
  const { groups, entries } = buildList(index, units, progress.lessons || {});
  const cx = wholeCx();
  const shownParts = parts(groups);

  let view = asked;
  const query = route && route.query && typeof route.query.q === 'string' ? route.query.q : '';

  // ---- top: title, sticky bar ----
  const input = h('input', { id: 'pb-q', class: 'pb-input', type: 'search', placeholder: 'English or Telugu',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-describedby': 'pb-count' });
  input.value = query;
  // S38: our own clear button; the browser's blue one is hidden in the stylesheet
  const wipe = h('button', { type: 'button', class: 'pb-wipe', 'aria-label': 'Clear search', 'data-act': 'wipe', hidden: true }, ic('close'));
  wipe.addEventListener('click', () => { input.value = ''; apply(); input.focus(); });
  const starred = h('input', { type: 'checkbox', role: 'switch', id: 'pb-starred', class: 'pb-switch-input', 'data-pb-starred': '' });
  starred.checked = view === 'starred';
  const count = h('p', { id: 'pb-count', class: 'pb-count', 'data-pb-count': '', 'aria-live': 'polite' });
  const bar = h('div', { class: 'pb-bar', 'data-pb-bar': '' },
    h('label', { class: 'visually-hidden', for: 'pb-q', text: 'Search phrases' }),
    h('div', { class: 'pb-search' }, ic('search', 'pb-search-icon'), input, wipe),
    h('div', { class: 'pb-under' }, count,
      h('label', { class: 'pb-switch', for: 'pb-starred' }, h('span', { text: 'Starred' }), starred,
        h('span', { class: 'pb-track', 'aria-hidden': 'true' }, h('span', { class: 'pb-thumb' })))));
  const empty = h('div', { class: 'pb-empty state-empty', 'data-pb-empty': '', hidden: true });
  const list = h('div', { class: 'pb-list', 'data-pb-list': '' });
  const page = h('section', { class: 'ex pb', 'data-phrases': '', 'data-view': view },
    backLink('#/practice', 'Practice'),
    h('h1', { class: 'screen-title pb-title', text: 'Phrasebook' }),
    h('a', { class: 'pb-house-link', href: '#/phrases?view=house' }, ic('home'),
      h('span', { class: 'pb-house-link-text' }, h('span', { class: 'pb-house-link-title', text: 'At their house' }),
        h('span', { class: 'pb-house-link-sub', text: 'Five phrases in large print' })), ic('next', 'pb-house-link-go')),
    pm || null, bar, empty, list);

  // ---- rows (built once) ----
  const rows = new Map();     // id -> {e, li, main, play, panel}
  let seq = 0;
  let open = null;            // the row whose panel is open
  let altNext = 'f';
  const lastVoice = new Map();

  const voiceOf = () => {
    const v = cx.settings.voice;
    if (v === 'm') return 'm';
    if (v === 'alt') { const x = altNext; altNext = x === 'f' ? 'm' : 'f'; return x; }
    return 'f';
  };

  function playRow(r, btn, opts = {}) {
    const it = r.e.item;
    const voice = opts.voice || voiceOf();
    for (const b of document.querySelectorAll('[data-playing]')) b.removeAttribute('data-playing');
    btn.setAttribute('data-playing', '');
    lastVoice.set(r.e.id, voice);
    const slow = opts.slow ?? !!cx.settings.slow;
    return audio.play(it, { voice, slow }).then(v => { playedOk(r); return v; }).catch(() => playFailed(r))
      .finally(() => btn.removeAttribute('data-playing'));
  }
  function playedOk(r) { if (r.msg) r.msg.ok(); if (large && large.row === r) large.msg.ok(); }
  function playFailed(r) {
    if (large && large.row === r && large.dlg.open) { large.msg.fail(); return; }
    if (open !== r) openRow(r, { focus: false });
    // the live region is in the page before its text is set, so it is announced
    setTimeout(() => { if (r.msg && open === r) r.msg.fail(); }, 60);
  }
  /** The row's one play button (and the large card's): a second tap within 3 seconds is slow, in the same voice. */
  function rowTap(r, btn) {
    const again = btn.hasAttribute('data-again') && lastVoice.get(r.e.id);
    return tapPlay(btn, r.e.item, cx, {
      voice: () => { const v = again || voiceOf(); lastVoice.set(r.e.id, v); return v; },
      onOk: () => playedOk(r), onFail: () => playFailed(r),
    });
  }

  function rowEl(e) {
    const it = e.item;
    const id = `pb-r${++seq}`;
    const r = { e, id, panel: null, msg: null };
    const stack = h('span', { class: 'pb-stack' },
      teWords(it, cx, 'md'),
      h('span', { class: 'en pb-en', text: meaning(it) }),
      e.learnt ? null : h('span', { class: 'visually-hidden', text: ', still to come' }));
    const main = h('button', { type: 'button', class: 'pb-main', id: `${id}-b`, 'data-card': '',
      'aria-expanded': 'false', 'aria-controls': `${id}-p` }, stack, ic('chevron', 'pb-chev'));
    main.addEventListener('click', () => (open === r ? closeRow() : openRow(r, { focus: false })));
    let play;
    if (hasAudio(it)) {
      play = h('button', { type: 'button', class: 'audio-btn pb-play', 'data-act': 'play', 'aria-label': `Play ${it.en}. Tap again to hear it slowly` },
        ...playIcons());
      play.addEventListener('click', () => rowTap(r, play));
    } else {
      play = h('button', { type: 'button', class: 'audio-btn pb-play', disabled: true, 'aria-label': `No audio yet for ${it.en}` }, icon('noaudio'));
    }
    const li = h('li', { class: 'pb-row', 'data-item': e.id, 'data-learnt': e.learnt ? '' : null },
      h('div', { class: 'pb-head' }, play, main));   // S39 S8: the sound on the left, as in the unit notes
    Object.assign(r, { li, main, play });
    return r;
  }

  // S33 item 6: what the learner knows comes first; the part's heading marks the rest
  const both = shownParts.length > 1;
  for (const part of shownParts) {
    const key = part.learnt ? 'learnt' : 'rest';
    const named = both || !part.learnt;      // everything learnt: a heading would say nothing
    const [unitTag, lessonTag] = named ? ['h3', 'h4'] : ['h2', 'h3'];
    part.el = h('div', { class: 'pb-part', 'data-pb-part': key },
      named ? h('h2', { class: 'pb-part-title', text: part.learnt ? 'From your lessons' : 'Still to come' }) : null);
    for (const g of part.groups) {
      const n = unitNumber(g.id, g.n);
      const hid = `pb-u-${key}-${g.id}`;
      g.el = h('section', { class: 'pb-unit', 'data-pb-unit': g.id, 'aria-labelledby': hid },
        h(unitTag, { class: 'pb-unit-title', id: hid, text: g.title ? `Unit ${n} · ${g.title}` : `Unit ${n}` }));
      for (const lg of g.lessons) {
        const lid = `pb-l-${lg.id.replace(/[^\w-]/g, '_')}`;
        const ul = h('ul', { class: 'pb-rows', 'aria-labelledby': lid });
        for (const e of lg.entries) {
          const r = rowEl(e);
          rows.set(e.id, r);
          ul.append(r.li);
        }
        lg.ul = ul;
        lg.el = h('div', { class: 'pb-lesson', 'data-pb-lesson': lg.id },
          h(lessonTag, { class: 'pb-lesson-title', id: lid, text: lg.title }), ul);
        g.el.append(lg.el);
      }
      part.el.append(g.el);
    }
    list.append(part.el);
  }

  // ---- the open row ----
  function closeRow() {
    if (!open) return;
    const r = open;
    open = null;
    r.main.setAttribute('aria-expanded', 'false');
    r.li.removeAttribute('data-open');
    if (r.panel) r.panel.remove();
    r.panel = null;
    r.msg = null;
  }

  function starButton(r) {
    const on = () => isStarred(stars, r.e.id);
    const b = h('button', { type: 'button', class: 'btn btn-secondary pb-act pb-star', 'data-act': 'star' });
    const paint = () => {
      b.setAttribute('aria-pressed', String(on()));
      b.replaceChildren(ic(on() ? 'starOn' : 'star'), h('span', { text: on() ? 'Starred' : 'Star' }));
    };
    paint();
    b.addEventListener('click', () => {
      const next = !on();
      stars = { ...stars, [r.e.id]: { on: next, at: new Date().toISOString() } };
      const p = store.get('progress') || {};
      store.set('progress', { ...p, stars: { ...((p && p.stars) || {}), [r.e.id]: stars[r.e.id] } });
      r.li.toggleAttribute('data-starred', next);
      paint();
    });
    return b;
  }

  function openRow(r, { focus } = {}) {
    closeRow();
    const it = r.e.item;
    const acts = h('div', { class: 'pb-acts' });
    if (hasAudio(it)) {
      const slower = h('button', { type: 'button', class: 'btn btn-secondary pb-act', 'data-act': 'slower' },
        icon('slow'), h('span', { text: 'Slower' }));
      slower.addEventListener('click', () => playRow(r, slower, { slow: true, voice: lastVoice.get(r.e.id) || undefined }));
      acts.append(slower);
      const a = it.audio || {};
      if (typeof a.f === 'string' && a.f && typeof a.m === 'string' && a.m) {
        const other = h('button', { type: 'button', class: 'btn btn-secondary pb-act', 'data-act': 'other' },
          ic('voice'), h('span', { text: 'Other voice' }));
        other.addEventListener('click', () => {
          const was = lastVoice.get(r.e.id) || (cx.settings.voice === 'm' ? 'm' : 'f');
          playRow(r, other, { voice: was === 'f' ? 'm' : 'f' });
        });
        acts.append(other);
      }
    } else {
      acts.append(h('span', { class: 'audio-none pb-noaudio', text: 'No audio for this one yet' }));
    }
    const msg = audioMsg();
    const toks = Array.isArray(it.tokens) ? it.tokens : [];
    const words = toks.length > 1 && toks.some(t => t && t.hint)
      ? h('ul', { class: 'pb-words', 'aria-label': 'Word by word' }, toks.map(t =>
        h('li', { class: 'pb-word' }, teNode(t.te, { class: 'te-sm' }), h('span', { class: 'en pb-hint', text: t.hint || '' }))))
      : null;
    const reg = saysRegister(it) ? null : registerWords(it.register);
    const regChip = reg ? h('span', { class: 'chip pb-reg', 'data-register': it.register },
      icon(it.register === 'polite' ? 'polite' : 'familiar'), h('span', { text: reg })) : null;
    // S40 #10: the Telugu words the note spells in Latin letters, in script
    const note = it.note ? [h('p', { class: 'pb-note', text: it.note }), noteWords(it.note_forms, cx)] : null;
    const conf = checkLine(it.confidence, it.source);
    const largeBtn = h('button', { type: 'button', class: 'btn btn-secondary pb-act', 'data-act': 'large' },
      ic('large'), h('span', { text: 'Show large' }));
    largeBtn.addEventListener('click', () => openLarge(r, largeBtn));
    const panel = h('div', { class: 'pb-panel', id: `${r.id}-p`, 'data-pb-panel': '', role: 'region', 'aria-labelledby': `${r.id}-b` },
      acts, msg, words,
      (regChip || conf) ? h('div', { class: 'pb-tags' }, regChip, conf) : null,
      note,
      h('div', { class: 'pb-acts' }, starButton(r), largeBtn));
    r.li.append(panel);
    r.panel = panel;
    r.msg = msg;
    open = r;
    r.main.setAttribute('aria-expanded', 'true');
    r.li.setAttribute('data-open', '');
    if (focus) r.main.focus();
  }

  // ---- "Show large" ----
  let large = null;           // {dlg, row, from, msg, te}
  const dlg = h('dialog', { class: 'pb-large', 'data-pb-large': '' });
  let pushed = false;

  function fitLarge() {
    if (!large || !dlg.open) return;
    const box = large.box, te = large.te;
    const minPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.375; // --te-md
    const room = () => te.scrollWidth <= te.clientWidth + 0.5 && te.offsetHeight <= box.clientHeight + 0.5;
    let lo = minPx, hi = Math.max(minPx, Math.min(220, box.clientWidth * 0.6));
    te.style.fontSize = `${hi}px`;
    if (!room()) {
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        te.style.fontSize = `${mid}px`;
        if (room()) lo = mid; else hi = mid;
      }
      te.style.fontSize = `${Math.floor(lo)}px`;
    }
    dlg.toggleAttribute('data-tight', !room());   // still too tall at the smallest size: the card scrolls
    fitTe(te);
  }

  function openLarge(r, from) {
    const it = r.e.item;
    const te = teNode(it.te, { class: 'pb-large-te', tag: 'p' });
    const box = h('div', { class: 'pb-large-box', 'data-card': '' }, te);
    const msg = audioMsg();
    const mode = romMode(it, cx);
    let play;
    if (hasAudio(it)) {
      play = h('button', { type: 'button', class: 'audio-btn pb-large-play', 'data-act': 'play', 'aria-label': `Play ${it.en}. Tap again to hear it slowly` },
        ...playIcons());
      play.addEventListener('click', () => rowTap(r, play));
    }
    const close = h('button', { type: 'button', class: 'btn btn-secondary pb-large-close', 'data-act': 'close' },
      ic('close'), h('span', { text: 'Close' }));
    close.addEventListener('click', () => requestClose());
    dlg.setAttribute('aria-label', `${it.en}, shown large`);
    dlg.replaceChildren(h('div', { class: 'pb-large-in' },
      box,
      mode === 'none' ? null : h('p', { class: 'rom pb-large-rom', text: romWithEnd(it.te, it.rom) }),
      h('p', { class: 'en pb-large-en', text: meaning(it) }),
      h('div', { class: 'pb-large-acts' }, play || null, close),
      msg));
    large = { dlg, row: r, from, msg, te, box };
    dlg.showModal();
    try { history.pushState({ ...(history.state || {}), pbLarge: true }, ''); pushed = true; } catch { pushed = false; }
    close.focus();
    fitLarge();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => requestAnimationFrame(fitLarge));
  }

  function shutLarge() {
    if (!large) return;
    const from = large.from;
    if (dlg.open) dlg.close();
    large = null;
    audio.stop();
    if (from && from.isConnected) from.focus();
  }

  function requestClose() {
    if (!large) return;
    if (pushed && history.state && history.state.pbLarge) { history.back(); return; }   // popstate shuts it
    shutLarge();
  }

  dlg.addEventListener('cancel', ev => { ev.preventDefault(); requestClose(); });
  dlg.addEventListener('close', () => { if (large) shutLarge(); });
  const onPop = () => { pushed = false; if (large) shutLarge(); };
  window.addEventListener('popstate', onPop);
  let resizeT = 0;
  const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(fitLarge, 80); };
  window.addEventListener('resize', onResize);

  // ---- filtering ----
  function setEmpty(kind, text) {
    if (!kind) { empty.hidden = true; empty.removeAttribute('data-kind'); empty.replaceChildren(); return; }
    empty.hidden = false;
    empty.dataset.kind = kind;
    const kids = [emptyKolam(kind === 'no-match' ? 'search' : 'review'), h('p', { text })];
    if (kind === 'no-match') {
      const clear = h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'clear', text: 'Clear search' });
      clear.addEventListener('click', () => { input.value = ''; apply(); input.focus(); });
      kids.push(clear);
    } else {   // S40: the way to what fills it: every phrase, each with its star
      const all = h('button', { type: 'button', class: 'btn btn-main', 'data-act': 'all', text: 'Show all phrases' });
      all.addEventListener('click', () => { starred.checked = false; view = 'all'; apply(); starred.focus(); });
      kids.push(all);
    }
    empty.replaceChildren(...kids);
  }

  // S40 #12: on a wide screen a group's shown rows go down the first column, then the second (phrases.css)
  function halve(lg) {
    const lis = lg.entries.map(e => rows.get(e.id).li).filter(li => !li.hidden);
    const half = Math.ceil(lis.length / 2);
    lg.ul.style.setProperty('--pb-half', half);
    lis.forEach((li, i) => {
      li.toggleAttribute('data-col-top', i === 0 || i === half);
      li.toggleAttribute('data-col-two', i >= half);
      li.toggleAttribute('data-only', lis.length === 1);
    });
  }

  function apply() {
    const t0 = performance.now();
    const text = input.value;
    const q = parseQuery(text);
    const res = filter(entries, view, q, stars);
    const show = new Set();
    for (const e of res.shown) show.add(e.id);
    for (const part of shownParts) {
      let pAny = false;
      for (const g of part.groups) {
        let gAny = false;
        for (const lg of g.lessons) {
          let any = false;
          for (const e of lg.entries) {
            const vis = show.has(e.id);
            const r = rows.get(e.id);
            if (r.li.hidden === vis) r.li.hidden = !vis;
            if (vis) any = true;
          }
          if (lg.el.hidden === any) lg.el.hidden = !any;
          if (any) halve(lg);
          if (any) gAny = true;
        }
        if (g.el.hidden === gAny) g.el.hidden = !gAny;
        if (gAny) pAny = true;
      }
      if (part.el.hidden === pAny) part.el.hidden = !pAny;
    }
    if (open && open.li.hidden) closeRow();
    wipe.hidden = !text;
    count.textContent = countText(res.shown.length, res.inView.length) + (failed ? ' loaded' : '');
    if (view === 'starred' && !res.inView.length) setEmpty('none-starred', 'Star a phrase to keep it here.');
    else if (!res.shown.length && q.length) setEmpty('no-match', `No phrase matches “${text.trim()}”.`);
    else setEmpty(null);
    page.dataset.view = view;
    page.dataset.filterMs = (performance.now() - t0).toFixed(2);
  }

  starred.addEventListener('change', () => { view = starred.checked ? 'starred' : 'all'; apply(); });
  input.addEventListener('input', apply);
  input.addEventListener('keydown', ev => { if (ev.key === 'Escape' && input.value) { ev.preventDefault(); input.value = ''; apply(); } });

  apply();
  page.append(dlg);
  el.append(page);

  // The sticky bar never covers a focused row: the page keeps that much room at the top when
  // scrolling something into view (and room for the bottom bar on phones).
  const html = document.documentElement;
  const pad = () => {
    const sticky = getComputedStyle(bar).position === 'sticky';
    html.style.scrollPaddingTop = sticky ? `${Math.ceil(bar.getBoundingClientRect().height) + 12}px` : '';
    const nav = document.getElementById('nav');
    const navFixed = nav && getComputedStyle(nav).position === 'fixed' && getComputedStyle(nav).display !== 'none';
    html.style.scrollPaddingBottom = navFixed ? `${Math.ceil(nav.getBoundingClientRect().height) + 12}px` : '';
  };
  pad();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(pad) : null;
  if (ro) ro.observe(bar);
  window.addEventListener('resize', pad);
  if (reduced()) page.setAttribute('data-reduced', '');

  return () => {
    if (ro) ro.disconnect();
    window.removeEventListener('resize', pad);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('popstate', onPop);
    html.style.scrollPaddingTop = '';
    html.style.scrollPaddingBottom = '';
    if (dlg.open) dlg.close();
    large = null;
    closeRow();
  };
}
