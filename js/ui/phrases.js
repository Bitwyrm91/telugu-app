// ui/phrases.js: the phrasebook (SPECS S24 part 1). Route #/phrases (no entry point yet).
//
//   render(el, route) -> cleanup
// Read-only over the compiled content: find a line fast and hear it. Writes nothing to the store
// except progress.stars ({id: {on, at}}).
// Layout: title; a sticky bar (search field, the three view chips, the count line); the list, one
// <section> per unit with one <ul> per lesson; each row = the row button (opens it, aria-expanded)
// + its play button; an open row's panel is built when it opens (one open at a time) and comes
// right after the row's buttons. "Show large" is a modal <dialog> (Escape, Close and browser Back
// close it; focus goes back to the button that opened it).
// Filtering only toggles `hidden` on rows built once; the time of the last filter is written to
// the screen's data-filter-ms (tests).
// Test hooks: [data-phrases] (data-view, data-filter-ms), [data-pb-count], [data-view-chip=learnt|all|starred],
// [data-pb-empty] (data-kind none-learnt | none-starred | no-match), li[data-item] (data-learnt),
// [data-pb-panel], [data-act=play|slower|other|star|large|close|clear], dialog[data-pb-large].
// Telugu goes in only through teNode (directly or via ex/common.js teWords).

import * as content from '../content.js';
import * as store from '../store.js';
import * as audio from '../audio.js';
import { teNode, fitTe } from './te.js';
import { h, ensureStyles, makeCtx, romMode, revealRom, teWords, hasAudio, audioMsg, confidenceLabel, icon, romWithEnd } from '../ex/common.js';
import { buildList, parseQuery, filter, countText, isStarred, registerWords } from '../phrases.js';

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

const VIEWS = [['learnt', 'Learnt'], ['all', 'All'], ['starred', 'Starred']];

function unitNumber(id, fallback) {
  const m = /^u0*(\d+)$/.exec(String(id));
  return m ? Number(m[1]) : fallback;
}

const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// ---- the screen --------------------------------------------------------------------------------

export async function render(el, route) {
  const cssReady = phraseStyles();
  let index = null;
  try { index = await content.loadIndex(); } catch { index = null; }
  const metas = (index && Array.isArray(index.units)) ? index.units : [];
  const units = await Promise.all(metas.map(m => content.loadUnit(m.id).catch(() => null)));
  await cssReady;

  const progress = store.get('progress') || {};
  let stars = { ...((progress && progress.stars) || {}) };
  const { groups, entries } = buildList(index, units, progress.lessons || {});
  const cx = makeCtx({});
  const anyLearnt = entries.some(e => e.learnt);
  const firstLesson = groups.length && groups[0].lessons.length ? groups[0].lessons[0] : null;

  let view = 'learnt';
  const query = route && route.query && typeof route.query.q === 'string' ? route.query.q : '';

  // ---- top: title, sticky bar ----
  const input = h('input', { id: 'pb-q', class: 'pb-input', type: 'search', placeholder: 'English or Telugu',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-describedby': 'pb-count' });
  input.value = query;
  const chips = VIEWS.map(([v, label]) => h('button', { type: 'button', class: 'pb-chip', 'data-view-chip': v,
    'aria-pressed': String(v === view) }, h('span', { class: 'pb-chip-dot', 'aria-hidden': 'true' }), h('span', { text: label })));
  const count = h('p', { id: 'pb-count', class: 'pb-count', 'data-pb-count': '', 'aria-live': 'polite' });
  const bar = h('div', { class: 'pb-bar', 'data-pb-bar': '' },
    h('label', { class: 'pb-label', for: 'pb-q', text: 'Search phrases' }),
    h('div', { class: 'pb-search' }, ic('search', 'pb-search-icon'), input),
    h('div', { class: 'pb-chips', role: 'group', 'aria-label': 'Show' }, chips),
    count);
  const empty = h('div', { class: 'pb-empty state-empty', 'data-pb-empty': '', hidden: true });
  const list = h('div', { class: 'pb-list', 'data-pb-list': '' });
  const page = h('section', { class: 'ex pb', 'data-phrases': '', 'data-view': view },
    h('h1', { class: 'screen-title pb-title', text: 'Phrasebook' }), bar, empty, list);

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
    for (const b of document.querySelectorAll('.audio-btn[data-playing], .pb-act[data-playing]')) b.removeAttribute('data-playing');
    btn.setAttribute('data-playing', '');
    lastVoice.set(r.e.id, voice);
    const slow = opts.slow ?? !!cx.settings.slow;
    return audio.play(it, { voice, slow })
      .then(v => { if (r.msg) r.msg.ok(); if (large && large.row === r) large.msg.ok(); return v; })
      .catch(() => {
        if (large && large.row === r && large.dlg.open) { large.msg.fail(); return; }
        if (open !== r) openRow(r, { focus: false });
        // the live region is in the page before its text is set, so it is announced
        setTimeout(() => { if (r.msg && open === r) r.msg.fail(); }, 60);
      })
      .finally(() => btn.removeAttribute('data-playing'));
  }

  function rowEl(e) {
    const it = e.item;
    const id = `pb-r${++seq}`;
    const r = { e, id, panel: null, msg: null };
    const stack = h('span', { class: 'pb-stack' },
      teWords(it, cx, 'md', { tapReveal: false }),
      h('span', { class: 'en pb-en', text: it.en }),
      e.learnt ? null : h('span', { class: 'pb-not', text: 'Not learnt yet' }));
    const main = h('button', { type: 'button', class: 'pb-main', id: `${id}-b`, 'data-card': '',
      'aria-expanded': 'false', 'aria-controls': `${id}-p` }, stack, ic('chevron', 'pb-chev'));
    main.addEventListener('click', () => (open === r ? closeRow() : openRow(r, { focus: false })));
    let play;
    if (hasAudio(it)) {
      play = h('button', { type: 'button', class: 'audio-btn pb-play', 'data-act': 'play', 'aria-label': `Play ${it.en}` },
        icon('play', 'i-play'), icon('bars', 'i-bars'));
      play.addEventListener('click', () => playRow(r, play));
    } else {
      play = h('button', { type: 'button', class: 'audio-btn pb-play', disabled: true, 'aria-label': `No audio yet for ${it.en}` }, icon('noaudio'));
    }
    const li = h('li', { class: 'pb-row', 'data-item': e.id, 'data-learnt': e.learnt ? '' : null },
      h('div', { class: 'pb-head' }, main, play));
    Object.assign(r, { li, main, play });
    return r;
  }

  for (const g of groups) {
    const n = unitNumber(g.id, g.n);
    const hid = `pb-u-${g.id}`;
    const sec = h('section', { class: 'pb-unit', 'data-pb-unit': g.id, 'aria-labelledby': hid },
      h('h2', { class: 'pb-unit-title', id: hid, text: g.title ? `Unit ${n} · ${g.title}` : `Unit ${n}` }));
    g.el = sec;
    for (const lg of g.lessons) {
      const lid = `pb-l-${lg.id.replace(/[^\w-]/g, '_')}`;
      const ul = h('ul', { class: 'pb-rows', 'aria-labelledby': lid });
      for (const e of lg.entries) {
        const r = rowEl(e);
        rows.set(e.id, r);
        ul.append(r.li);
      }
      lg.el = h('div', { class: 'pb-lesson', 'data-pb-lesson': lg.id },
        h('h3', { class: 'pb-lesson-title', id: lid, text: lg.title }), ul);
      sec.append(lg.el);
    }
    list.append(sec);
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
    const reg = registerWords(it.register);
    const regChip = reg ? h('span', { class: 'chip pb-reg', 'data-register': it.register },
      icon(it.register === 'polite' ? 'polite' : 'familiar'), h('span', { text: reg })) : null;
    const note = it.note ? h('p', { class: 'pb-note', text: it.note }) : null;
    const conf = confidenceLabel(it.confidence, it.source);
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
    revealRom(r.main);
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
      play = h('button', { type: 'button', class: 'audio-btn pb-large-play', 'data-act': 'play', 'aria-label': `Play ${it.en}` },
        icon('play', 'i-play'), icon('bars', 'i-bars'));
      play.addEventListener('click', () => playRow(r, play));
    }
    const close = h('button', { type: 'button', class: 'btn btn-secondary pb-large-close', 'data-act': 'close' },
      ic('close'), h('span', { text: 'Close' }));
    close.addEventListener('click', () => requestClose());
    dlg.setAttribute('aria-label', `${it.en}, shown large`);
    dlg.replaceChildren(h('div', { class: 'pb-large-in' },
      box,
      mode === 'none' ? null : h('p', { class: 'rom pb-large-rom', text: romWithEnd(it.te, it.rom) }),
      h('p', { class: 'en pb-large-en', text: it.en }),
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
    const kids = [h('p', { text })];
    if (kind === 'none-learnt' && firstLesson) {
      kids.push(h('a', { class: 'btn btn-secondary', href: `#/lesson/${encodeURIComponent(firstLesson.id)}` },
        h('span', { text: firstLesson.title ? `Start “${firstLesson.title}”` : 'Start the first lesson' })));
    } else if (kind === 'no-match') {
      const clear = h('button', { type: 'button', class: 'btn btn-secondary', 'data-act': 'clear', text: 'Clear search' });
      clear.addEventListener('click', () => { input.value = ''; apply(); input.focus(); });
      kids.push(clear);
    } else if (kind === 'none-starred') {
      const all = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Show all phrases' });
      all.addEventListener('click', () => { setView('all'); });
      kids.push(all);
    }
    empty.replaceChildren(...kids);
  }

  function apply() {
    const t0 = performance.now();
    const text = input.value;
    const q = parseQuery(text);
    const res = filter(entries, view, q, stars);
    const show = new Set();
    for (const e of res.shown) show.add(e.id);
    for (const g of groups) {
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
        if (any) gAny = true;
      }
      if (g.el.hidden === gAny) g.el.hidden = !gAny;
    }
    if (open && open.li.hidden) closeRow();
    count.textContent = countText(res.shown.length, res.inView.length);
    if (view === 'learnt' && !anyLearnt) setEmpty('none-learnt', 'Finish your first lesson and its phrases appear here.');
    else if (view === 'starred' && !res.inView.length) setEmpty('none-starred', 'Star a phrase to keep it here.');
    else if (!res.shown.length && q.length) setEmpty('no-match', `No phrase matches “${text.trim()}”.`);
    else setEmpty(null);
    page.dataset.view = view;
    page.dataset.filterMs = (performance.now() - t0).toFixed(2);
  }

  function setView(v) {
    view = v;
    for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.viewChip === v));
    apply();
  }

  for (const c of chips) c.addEventListener('click', () => setView(c.dataset.viewChip));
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
