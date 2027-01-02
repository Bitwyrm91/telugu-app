// ex/common.js: pieces shared by the exercise screens (task E6; SPECS S4, S10; DESIGN 7).
//
// Every exercise module exports
//   render(exercise, el, onAnswer, ctx) -> controller {showResult(result), destroy()}
// `onAnswer(answer)` gets the learner's answer in the shape grade.check takes (S4/S6);
// the caller (session, E7) grades it and hands the result back through showResult, which
// marks the exercise's own controls (tiles, cards) and shows a state row.
// ctx (all optional):
//   item(id) -> compiled item or null   (audio, listen prompts, answers after a miss)
//   settings                            (default: store settings)
//   taught: Set | array of letter ids   (default: progress.letters with `seen`; all with reads)
//   onContinue()                        shows a "Continue" button after the result
//   verdict: false                      leaves out the state row (when the caller shows a sheet)
//
// Telugu goes into the page only through teNode (DESIGN 3).

import { teNode } from '../ui/te.js';
import * as store from '../store.js';
import * as audio from '../audio.js';
import { mulberry32 } from '../exgen.js';

// ---- styles (one stylesheet for the exercise screens, loaded once) ---------------------------

let styled = false;
/** A stylesheet added once; the promise ends when it is in (or after 3 s), so a screen is never drawn bare. */
export function addStyles(url) {
  const { href } = url;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return Promise.resolve();
  return new Promise(res => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.addEventListener('load', res, { once: true });
    link.addEventListener('error', res, { once: true });
    setTimeout(res, 3000);
    document.head.append(link);
  });
}

export function ensureStyles() {
  if (typeof document === 'undefined') return null;
  return (styled = styled || addStyles(new URL('../../css/ex.css', import.meta.url)));
}

// ---- DOM -----------------------------------------------------------------------------------

export function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
  return n;
}

// ---- icons (24 px grid, 2 px round strokes, currentColor; DESIGN 6) ----------------------------

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const ICONS = {
  play: `<path d="M8 5.5v13l10.5-6.5z" ${S}/>`,
  slow: `<path d="M4 6.5v11l8.5-5.5z" ${S}/><path d="M15 17.5c0-2.5 1.6-4 3.5-4s2.5 1.2 2.5 2.5-1 2-2.5 2H14.5M17 13.5l-.5-2.5" ${S}/>`,
  noaudio: `<path d="M8 5.5v13l10.5-6.5z" ${S}/><path d="M4 4l16 16" ${S}/>`,
  bars: `<path class="bar b1" d="M7 9v6" ${S}/><path class="bar b2" d="M12 6v12" ${S}/><path class="bar b3" d="M17 9v6" ${S}/>`,
  tick: `<path d="M5 12.5l4.5 4.5L19 7.5" ${S}/>`,
  cross: `<path d="M6 6l12 12M18 6L6 18" ${S}/>`,
  almost: `<circle cx="12" cy="12" r="9" ${S}/><path d="M8 10.5c1.3-1.2 2.7-1.2 4 0s2.7 1.2 4 0M8 14.5c1.3-1.2 2.7-1.2 4 0s2.7 1.2 4 0" ${S}/>`,
  info: `<circle cx="12" cy="12" r="9" ${S}/><path d="M12 11v6M12 7.5v.5" ${S}/>`,
  keyboard: `<rect x="3" y="6" width="18" height="12" rx="2" ${S}/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" ${S}/>`,
  shield: `<path d="M12 3l7 3v5.5c0 4.2-3 7.7-7 9-4-1.3-7-4.8-7-9V6z" ${S}/><path d="M8.8 12.2l2.3 2.3 4.3-4.6" ${S}/>`,
  book: `<path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5v13c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z" ${S}/><path d="M12 6v13" ${S}/>`,
  bubbles: `<path d="M4 5h11v8H9l-3 3v-3H4z" ${S}/><path d="M17 9h3v8h-2v3l-3-3h-4v-2" ${S}/>`,
  cpu: `<rect x="6" y="6" width="12" height="12" rx="2" ${S}/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" ${S}/><path d="M9.5 12l1.8 1.8 3.2-3.4" ${S}/>`,
  question: `<path d="M12 3.5L21.5 20h-19z" ${S}/><path d="M10 10.5a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2v.5M12 16.8v.2" ${S}/>`,
  ask: `<circle cx="12" cy="12" r="8.5" ${S}/><path d="M10 10a2 2 0 1 1 2.8 1.8c-.5.3-.8.7-.8 1.2v.4M12 16v.2" ${S}/>`,   // the "not checked yet" mark
  polite: `<circle cx="8" cy="8" r="2.5" ${S}/><circle cx="16" cy="8" r="2.5" ${S}/><path d="M3.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5M11.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5" ${S}/>`,
  familiar: `<circle cx="12" cy="8" r="3" ${S}/><path d="M6 20c0-3.5 2.7-6 6-6s6 2.5 6 6" ${S}/>`,
  down: `<path d="M6 9.5l6 6 6-6" ${S}/>`,
  back: `<path d="M15 5l-7 7 7 7" ${S}/>`,
  pen: `<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z" ${S}/><path d="M13.5 7l3 3" ${S}/>`,
  'space-bar': `<path d="M4 10v4h16v-4" ${S}/>`,
};

export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = ICONS[name] || '';
  return s;
}

// ---- context ------------------------------------------------------------------------------

export function makeCtx(ctx = {}) {
  const settings = { ...store.get('settings'), ...(ctx.settings || {}) };
  let taught = ctx.taught;
  if (!taught) {
    const prog = store.get('progress') || {};
    taught = Object.entries(prog.letters || {}).filter(([, v]) => v && v.seen).map(([k]) => k);
  }
  taught = taught instanceof Set ? taught : new Set(taught);
  const item = typeof ctx.item === 'function' ? ctx.item : () => null;
  return { ...ctx, settings, taught, item, cards: ctx.cards || store.get('cards') || {} };
}

// ---- romanization (S10 "Romanization") -------------------------------------------------------

export function readable(w, cx) {
  if (cx.settings.reads) return true;
  const needs = (w && w.needs) || [];
  return needs.every(id => id !== '?' && cx.taught.has(id));
}

/**
 * S35 (UX-02): has the learner got this item right in two different runs, with no lapse since? A lapsed card
 * leaves the Review state (2) until it is right again.
 */
export function knownTwice(id, cx) {
  const c = id && cx.cards ? cx.cards[id] : null;
  const f = c && c.fsrs;
  return !!f && (Number(f.reps) || 0) >= 2 && f.state === 2;
}

/**
 * S35 (UX-02), the one romanization rule: 'show' | 'tap' | 'none' for a whole line, never half of it.
 * words: one W or a list. `auto` shows it always, except on a question (opts.question): there it waits for a tap
 * when every word is readable and the item (opts.id) is known. "I can already read Telugu" keeps it behind a tap.
 */
export function romLine(words, cx, opts = {}) {
  const list = (Array.isArray(words) ? words : [words]).filter(w => w && w.rom && String(w.rom).trim());
  const r = cx.settings.rom || 'auto';
  if (!list.length || r === 'off') return 'none';
  if (r === 'on') return 'show';
  if (cx.settings.reads) return 'tap';
  if (!opts.question) return 'show';
  return knownTwice(opts.id, cx) && list.every(w => readable(w, cx)) ? 'tap' : 'show';
}

/** One decision for a group of lines (the choices, the tiles, the match cards): when one has to show it, all do. */
export function romGroup(lines, cx) {
  const m = lines.map(([src, id]) => romLine(Array.isArray(src.tokens) && src.tokens.length ? src.tokens : src, cx,
    { question: true, id: id || src.itemId || src.id }));
  return m.includes('show') ? 'show' : m.includes('tap') ? 'tap' : 'none';
}

/** The same rule for one W. */
export const romMode = (w, cx, opts = {}) => romLine(w, cx, opts);

function romEl(w, mode, size, text = w.rom) {
  if (mode === 'none') return null;
  const r = h('span', { class: `rom rom-${size}`, text });
  if (mode === 'tap') r.hidden = true;
  return r;
}

/** Reveal hidden romanization inside `root` (the "on tap" half of the rule). */
export function revealRom(root) {
  for (const r of root.querySelectorAll('.rom[hidden]')) r.hidden = false;
  root.removeAttribute('data-rom');
}

const TRAIL = /[.,?!]+$/;

/** design 2 #9: romanization with the Telugu line's closing mark when the romanization lacks it. */
export function romWithEnd(te, rom) {
  const end = String(te || '').trim().match(TRAIL);
  return end && rom && !TRAIL.test(String(rom).trim()) ? `${rom}${end[0]}` : rom;
}

/** The words of a line as one word-like piece: the text with plain spaces, the romanization in the same order. */
function oneLine(words) {
  const roms = words.filter(w => w.rom && String(w.rom).trim()).map(w => romWithEnd(w.show, w.rom));
  return { show: words.map(w => w.show).join(' '), rom: roms.join(' ') };
}

/**
 * A Telugu line with its romanization; romLine decides for the whole line. S38 V14: the words keep normal word
 * spaces and the romanization is one line under them. Only a line that waits for a tap ('tap') has a column per
 * word, so that the help stands under its own word.
 * src: T {te, tokens} | W {te, rom, needs} | item. size: xl | lg | md | sm.
 * opts.question: the line is part of a question (opts.id: its item, else src.itemId or src.id).
 * opts.mode: the caller has decided for a whole group of lines (the choices, the tiles).
 * A hidden romanization shows when the line is tapped (opts.tapReveal false: the caller reveals it).
 */
export function teWords(src, cx, size = 'md', opts = {}) {
  const text = String(src.te ?? '');
  let words = Array.isArray(src.tokens) && src.tokens.length ? src.tokens : [{ te: text, rom: src.rom, needs: src.needs }];
  const shown = text.trim().split(/\s+/).filter(Boolean);
  const box = h('span', { class: `tew tew-${size}` });
  if (words.length === shown.length) {
    words = words.map((w, i) => ({ ...w, show: shown[i] }));
  } else if (words.length && TRAIL.test(text.trim())) {
    const p = text.trim().match(TRAIL)[0];
    words = words.map((w, i) => ({ ...w, show: i === words.length - 1 && !TRAIL.test(String(w.te)) ? w.te + p : w.te }));
  } else {
    words = words.map(w => ({ ...w, show: w.te }));
  }
  const line = opts.mode || romLine(words, cx, { question: opts.question, id: opts.id || src.itemId || src.id });
  const tap = line === 'tap';
  if (!tap && words.length > 1) words = [oneLine(words)];
  for (const w of words) {
    const mode = w.rom && String(w.rom).trim() ? line : 'none';
    // design 2 #9: the romanization keeps the word's closing mark ("bāgunnārā?" under "బాగున్నారా?")
    const end = String(w.show || '').match(TRAIL);
    const romText = end && w.rom && !TRAIL.test(String(w.rom)) ? `${w.rom}${end[0]}` : w.rom;
    // design 4 #4: a word whose romanization waits for a tap carries a small dotted cue in its place
    box.append(h('span', { class: mode === 'tap' ? 'tew-word tew-hid' : 'tew-word' }, teNode(w.show, { class: `te-${size}` }), romEl(w, mode, size, romText)));
  }
  if (tap) {
    box.setAttribute('data-rom', 'tap');
    if (opts.tapReveal !== false) {
      box.addEventListener('click', () => revealRom(box));
      box.title = 'Tap to show how it is said';
      box.setAttribute('data-rom-cue', '');
    }
  }
  return box;
}

// ---- audio buttons (DESIGN 7 "Audio button") ---------------------------------------------------

export const NO_AUDIO_HINT = 'No audio for this one yet';
export function hasAudio(it) {
  const a = it && it.audio;
  return !!(a && ((typeof a.f === 'string' && a.f) || (typeof a.m === 'string' && a.m)));
}

/**
 * The audio-failure line (SPECS S12 "Audio failure"): an empty polite live region that is put in
 * the page with the screen and only has its text set when a clip fails (never moved then, so
 * screen readers announce it). msg.fail(onSkip?) shows the message (and "Skip this one");
 * msg.ok() empties it.
 */
export function audioMsg() {
  const msg = h('span', { class: 'audio-msg', 'aria-live': 'polite' });
  msg.fail = onSkip => {
    // The download line only where the download feature exists (a service worker controls the page).
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      && !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    const kids = [h('span', { class: 'audio-msg-text', text: 'Audio could not play. Tap to try again.'
      + (offline ? " Download this unit’s audio to use it offline." : '') })];
    if (typeof onSkip === 'function') {
      const skip = h('button', { type: 'button', class: 'btn btn-secondary audio-skip', text: 'Skip this one' });
      skip.addEventListener('click', e => { e.stopPropagation(); onSkip(); });
      kids.push(skip);
    }
    msg.replaceChildren(...kids);
  };
  msg.ok = () => msg.replaceChildren();
  return msg;
}

/**
 * S26 rule 4: is sound wanted? The app has no sound-off setting yet; a `sound` setting of false or
 * 'off' (should one come) turns the extra plays off.
 */
export function soundOn(cx) {
  const s = (cx && cx.settings) || {};
  return s.sound !== false && s.sound !== 'off';
}

/** Play an item's clip; a failure shows on `msg` (an audioMsg), a success clears it. */
export function playWithMsg(it, cx, msg, opts = {}) {
  return audio.play(it, { voice: cx.settings.voice || 'f', slow: !!(opts.slow ?? cx.settings.slow) })
    .then(v => { msg.ok(); return v; })
    .catch(() => { msg.fail(); });
}

const ROW = '.ex-prompt-te, .stack-row, .card-main';

const AGAIN_MS = 3000;

/**
 * The sound of an item (or anything with `audio`). On a card about one item: play, and a second button "Slow".
 * opts.one (S35, UX-23), for a row in a list or a sheet: one button; a second tap within 3 seconds plays slowly.
 */
export function audioButtons(it, cx, opts = {}) {
  const wrap = h('span', { class: 'audio-pair' });
  if (!hasAudio(it)) {
    wrap.append(h('button', { type: 'button', class: 'audio-btn', disabled: true, 'aria-label': 'No audio yet' }, icon('noaudio')),
      h('span', { class: 'audio-none', text: opts.noneText || 'no audio yet' }));
    // Q3d m7: a listening step whose clip does not exist offers the same "Skip this one" as one
    // whose clip fails to play (no grade).
    if (typeof opts.onSkip === 'function') {
      const skip = h('button', { type: 'button', class: 'btn btn-secondary audio-skip', text: 'Skip this one' });
      skip.addEventListener('click', e => { e.stopPropagation(); if (!wrap.noSkip) opts.onSkip(); });
      wrap.setAttribute('data-noaudio', '');
      wrap.append(skip);
    }
    return wrap;
  }
  // B2: a failed play is shown in words (polite live region); a listen exercise also offers
  // "Skip this one" there (opts.onSkip), which advances without a grade.
  const msg = audioMsg();
  wrap.msg = msg;
  // Q3b B1 / Q3c minor 7: in a row (a Telugu prompt, a word with its buttons) the line sits on
  // its own full width under that row, so it never pushes the Telugu off a narrow screen. It is
  // put there as soon as the buttons are in their row (empty), not when a clip fails.
  let tries = 0;
  const place = () => {
    const row = wrap.closest(ROW);
    if (row) { if (msg.previousElementSibling !== row) row.after(msg); return; }
    if (!wrap.isConnected && ++tries < 30) requestAnimationFrame(place);
  };
  queueMicrotask(place);
  wrap.fail = () => {
    wrap.setAttribute('data-error', '');
    msg.fail(typeof opts.onSkip === 'function' && !wrap.noSkip ? opts.onSkip : undefined);
    if (typeof opts.onState === 'function') opts.onState('fail');
  };
  wrap.ok = () => {
    wrap.removeAttribute('data-error');
    for (const b of wrap.querySelectorAll('.audio-btn[data-error]')) b.removeAttribute('data-error');
    msg.ok();
    if (typeof opts.onState === 'function') opts.onState('ok');
  };
  const play = (slow, btn) => {
    for (const b of document.querySelectorAll('.audio-btn[data-playing]')) b.removeAttribute('data-playing');
    btn.setAttribute('data-playing', '');
    return audio.play(it, { voice: cx.settings.voice || 'f', slow })
      .then(v => { wrap.ok(); return v; })
      .catch(() => { btn.setAttribute('data-error', ''); wrap.fail(); })
      .finally(() => btn.removeAttribute('data-playing'));
  };
  const name = opts.label || 'Play';
  const main = h('button', { type: 'button', class: 'audio-btn', 'aria-label': opts.one ? `${name}. Tap again to hear it slowly` : name },
    icon('play', 'i-play'), icon('bars', 'i-bars'));
  let last = -Infinity;
  main.addEventListener('click', e => {
    e.stopPropagation();
    const now = performance.now();
    const again = !!opts.one && now - last < AGAIN_MS;
    last = again ? -Infinity : now;   // a third tap is normal speed again
    play(again || !!cx.settings.slow, main);
  });
  let timer = 0;
  main.addEventListener('pointerdown', () => { timer = setTimeout(() => { timer = -1; play(true, main); }, 550); });
  const clear = () => { if (timer > 0) clearTimeout(timer); };
  main.addEventListener('pointerup', clear);
  main.addEventListener('pointerleave', clear);
  const slow = opts.one ? null : h('button', { type: 'button', class: 'audio-btn audio-slow', 'aria-label': 'Slow: play slowly' },
    h('span', { class: 'i-play', text: 'Slow' }), icon('bars', 'i-bars'));
  if (slow) slow.addEventListener('click', e => { e.stopPropagation(); play(true, slow); });
  if (opts.one) wrap.classList.add('audio-one');
  wrap.append(main);
  if (slow) wrap.append(slow);
  wrap.append(msg);
  wrap.playNow = () => play(!!cx.settings.slow, main);
  wrap.__item = it;
  return wrap;
}

/** Autoplay on show; when it fails, the item's audio buttons on screen say so (B2). */
export function autoplay(it, cx) {
  if (!hasAudio(it)) return;
  const pairs = () => [...document.querySelectorAll('.audio-pair')].filter(p => p.__item === it && p.fail);
  audio.play(it, { voice: cx.settings.voice || 'f', slow: !!cx.settings.slow })
    .then(v => { for (const p of pairs()) p.ok(); return v; })
    .catch(() => { const p = pairs()[0]; if (p) p.fail(); });
}

// ---- chips and labels -------------------------------------------------------------------------

const CHIP_WORD = {
  polite: { te: 'మీరు', rom: 'mīru', needs: ['ma', 'sign-ii', 'ra', 'sign-u'] },
  familiar: { te: 'నువ్వు', rom: 'nuvvu', needs: ['na', 'sign-u', 'va'] },
};

/**
 * Politeness chip (DESIGN 7): nothing for neutral.
 * opts.answer: given on a question step; the chip then says only "Polite" / "Familiar" (S26 rule 1, design 3
 * round-2 #12: its Telugu is neither a giveaway nor a hint to the wrong word).
 * opts.cx: with it, the chip's word carries its romanization when the setting shows it (rule 6).
 * opts.en: the English beside it; when that already says "(polite)" or the like, there is no chip (S43 U8).
 */
const SAID = { polite: /\([^)]*\b(polite|respectful|formal)\b[^)]*\)/i, familiar: /\([^)]*\b(everyday|familiar|casual|informal)\b[^)]*\)/i };
export function politenessChip(register, opts = {}) {
  if (register !== 'polite' && register !== 'familiar') return null;
  if (opts.en && SAID[register].test(opts.en)) return null;
  const polite = register === 'polite';
  const w = CHIP_WORD[register];
  const label = polite ? 'Polite' : 'Familiar';
  // design 3 (round-2 #12): on a question step (it has an answer) the chip is "Polite" / "Familiar" alone: the
  // Telugu was a giveaway when it is in the answer and a hint to the wrong word when it is not. The intro card,
  // which teaches the word, keeps "Polite (మీరు mīru)".
  const hide = opts.answer != null;
  if (hide) {
    return h('span', { class: `chip chip-${register}`, 'data-register': register, 'data-chip-te': 'hidden' },
      icon(polite ? 'polite' : 'familiar'), h('span', { class: 'chip-text', text: label }));
  }
  const mode = opts.cx ? romMode(w, opts.cx) : 'none';
  const rom = mode === 'show' ? h('span', { class: 'rom rom-sm chip-rom', text: w.rom }) : null;
  return h('span', { class: `chip chip-${register}`, 'data-register': register },
    icon(polite ? 'polite' : 'familiar'),
    // design 1 #17: one run of text, so the chip's gap does not put spaces inside the brackets
    h('span', { class: 'chip-text' }, `${label} (`,
      teNode(w.te, { class: 'te-sm' }), rom ? ' ' : null, rom, ')'));
}

const CONF = {
  native: ['shield', 'Checked by a native speaker'],
  attested: ['book', 'From textbook'],
  checked: ['cpu', 'Checked by AI only'],   // S41: plain words, the same as ui/check-line.js
  low: ['question', 'Not checked by a native speaker yet'],   // design 2 #6: one quiet chip; the why is behind it
  reviewed: ['shield', 'Checked'],   // S21: stroke order a native writer marked "Looks right"
};
const CONF_HELP = {
  native: 'A native speaker in the family has checked this.',
  attested: 'This Telugu is a whole line from a published source; its English was checked by AI only.',
  checked: 'A native speaker has not seen it yet.',
  low: 'It may contain mistakes.',
  reviewed: 'A native writer looked at this stroke order and said it looks right.',
};

/** Confidence label (DESIGN 7); `source` picks "From a sentence collection" for an attested Tatoeba line
 *  (design 3 #23: the site's name meant nothing to a learner; the help line names it). */
let confSeq = 0;
export function confidenceLabel(conf, source = null, opts = {}) {
  if (!CONF[conf]) return null;
  let [ic, words] = CONF[conf];
  let helpText = opts.help || CONF_HELP[conf];
  if (conf === 'attested' && source && source.kind === 'tatoeba') {
    ic = 'bubbles'; words = 'From a sentence collection';
    if (!opts.help) helpText = 'This Telugu is a whole line from Tatoeba, a public collection of sentences; its English was checked by AI only.';
  }
  const short = opts.short && conf === 'native';
  const btn = h('button', { type: 'button', class: `conf conf-${conf}`, 'data-confidence': conf,
    'aria-label': words, 'aria-expanded': 'false' }, icon(ic), short ? null : h('span', { text: words }));
  const help = h('span', { class: 'conf-help', hidden: true, text: helpText, id: `conf-help-${++confSeq}` });
  // design 3: the button names what it opens, and Escape closes it (focus stays on the button)
  btn.setAttribute('aria-controls', help.id);
  btn.addEventListener('click', e => {
    e.stopPropagation();
    help.hidden = !help.hidden;
    btn.setAttribute('aria-expanded', String(!help.hidden));
  });
  btn.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || help.hidden) return;
    e.preventDefault(); e.stopPropagation();
    help.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  });
  return h('span', { class: 'conf-wrap' }, btn, help);
}

/** S35 (UX-15): what the small mark says when tapped, and the sheet's "More"; '' for a confirmed one. */
export function confidenceText(conf, source = null) {
  if (!CONF[conf] || conf === 'native' || conf === 'reviewed') return '';
  const from = conf === 'attested'
    ? (source && source.kind === 'tatoeba' ? 'It comes from Tatoeba, a public collection of sentences.' : 'It comes from a textbook.')
    : conf === 'low' ? 'It may contain mistakes.' : 'AI tools have checked it.';
  return `Not checked by a native speaker yet. ${from}`;
}

/**
 * S35 (UX-15): the one small mark on cards, sheets and drawing steps for Telugu that no native speaker has
 * confirmed. Nothing when one has. A tap says so and names the source; the full label stays in Notes and the
 * Phrasebook. The two parts are laid out by the row they sit in (.conf-mark-wrap is display: contents).
 */
export function confidenceMark(conf, source = null) {
  if (!CONF[conf] || conf === 'native' || conf === 'reviewed') return null;
  const help = h('span', { class: 'conf-help conf-mark-help', hidden: true, id: `conf-help-${++confSeq}`,
    text: confidenceText(conf, source) });
  const btn = h('button', { type: 'button', class: 'conf-mark', 'data-confidence': conf,
    'aria-label': 'Not checked by a native speaker yet', 'aria-expanded': 'false', 'aria-controls': help.id }, icon('ask'));
  const set = open => { help.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', e => { e.stopPropagation(); set(help.hidden); });
  btn.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || help.hidden) return;
    e.preventDefault(); e.stopPropagation(); set(false);
  });
  return h('span', { class: 'conf-mark-wrap' }, btn, help);
}

// ---- prompts ----------------------------------------------------------------------------------

/** English prompt with its politeness chip above it. */
export function enPrompt(p, opts = {}) {
  return h('div', { class: 'ex-prompt ex-prompt-en' },
    politenessChip(p.register, { ...opts, en: p.en }),
    h('p', { class: 'en en-prompt', text: p.en }));
}

/** A Telugu prompt (T) with audio buttons. */
export function tePrompt(t, cx, opts = {}) {
  const it = cx.item(t.itemId);
  const size = opts.size || (String(t.te).trim().includes(' ') ? 'lg' : 'xl');
  return h('div', { class: 'ex-prompt ex-prompt-te', 'data-card': '' },
    h('div', { class: 'stack' }, teWords(t, cx, size, { question: true })), audioButtons(it, cx));
}

/** S38 V9: the middle of a card about one item: Telugu, romanization, English, then its buttons, on one axis. */
export function cardMain(it, cx, size, cls = '') {
  const pair = audioButtons(it, cx);
  return { pair, node: h('div', { class: `card-main${cls ? ` ${cls}` : ''}` },
    h('div', { class: 'stack' }, teWords(it, cx, size), h('p', { class: 'en en-lg', text: it.en })), pair) };
}

/**
 * S38 V7: a step that goes on under the action bar says so: "More below" in the bar while `target` is out of sight.
 * It scrolls to `target`; it takes its own row in the bar, so it covers nothing. Returns a function that ends it.
 */
export function moreBelow(bar, target) {
  const btn = h('button', { type: 'button', class: 'btn btn-quiet more-below', hidden: true },
    h('span', { text: 'More below' }), icon('down'));
  bar.prepend(btn);
  btn.addEventListener('click', () => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.style.scrollMarginBottom = `${bar.offsetHeight + 12}px`;   // clear of the bar
    target.scrollIntoView({ block: 'end', behavior: calm ? 'instant' : 'smooth' });
    const next = target.querySelector('button');   // the pill goes away: focus moves on to what it showed
    (next || bar.lastElementChild).focus({ preventScroll: true });
  });
  // judged by a fixed line (the bar without the pill), so showing the pill cannot switch it off again
  const look = () => {
    if (!target.isConnected) return;
    const edge = bar.getBoundingClientRect().bottom - bar.lastElementChild.offsetHeight - 24;
    btn.hidden = target.getBoundingClientRect().top + 72 < edge;
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(look) : null;
  if (ro) ro.observe(target.parentElement);
  requestAnimationFrame(look);
  addEventListener('scroll', look, { passive: true });
  addEventListener('resize', look);
  return () => { if (ro) ro.disconnect(); removeEventListener('scroll', look); removeEventListener('resize', look); };
}

/** S39 L7: an end page at rest (nothing scrolled yet). Its button bar is sticky, so on a small screen it stands over the
 *  page. Nothing may be cut by it: the drawing gets smaller first, then the gaps share what is left, until the bar's edge
 *  falls between two blocks (or two rows of a list); "More below" says that the page goes on.
 *  box: the page, its blocks as children; bar: its sticky button bar. Returns the cleanup. */
export function endAtRest(box, bar) {
  const pill = h('button', { type: 'button', class: 'btn btn-quiet more-below end-more' }, h('span', { text: 'More below' }), icon('down'));
  let touched = false, queued = 0;
  const left = () => document.documentElement.scrollHeight - innerHeight - scrollY;
  const cue = () => {
    // the page is longer by the pill's own row while it shows: counted, so it cannot switch itself on and off
    // the next card already looks out under the buttons: nothing to point at
    const peeks = innerHeight - bar.getBoundingClientRect().bottom > 40;
    const on = !peeks && (pill.isConnected ? left() > pill.offsetHeight + 28 : left() > 32);
    if (on) {
      pill.style.bottom = `${bar.offsetHeight}px`;   // stands on the bar, which keeps its own first button
      if (bar.previousElementSibling !== pill) bar.before(pill);
      return;
    }
    const had = document.activeElement === pill;
    pill.remove();
    if (had) bar.querySelector('button, a').focus({ preventScroll: true });
  };
  const blocks = () => [...box.children].filter(c => c !== bar && c !== pill && c.getBoundingClientRect().height > 0);
  // the smallest pieces the edge may not cut: a card whole, unless it is taller than most of the room; a list by its rows
  const pieces = (el, room, share) => {
    const r = el.getBoundingClientRect(), kids = [...el.children].filter(k => k.getBoundingClientRect().height > 0);
    if (r.height <= room * share || el.closest('button, svg')) return [r];
    if (kids.length) return kids.flatMap(k => pieces(k, room, share));
    const lines = document.createRange();
    lines.selectNodeContents(el);
    return [...lines.getClientRects()];
  };
  const fit = () => {
    queued = 0;
    if (!box.isConnected) return;
    // S42 R2: with large text the bar is not sticky: the buttons come after the page, so nothing is covered or fitted
    if (getComputedStyle(bar).position !== 'sticky') { pill.remove(); delete box.dataset.rest; blocks().forEach(b => { b.style.marginTop = ''; }); return; }
    if (scrollY > 2) touched = true;   // on the move: nothing shifts under the reader any more
    if (touched) { cue(); return; }
    let best = null;
    // S46 B: the first card (or list) of the page stands clear above the buttons when it can: the drawing gives way first
    const first = [...box.children].find(c => c.matches('[data-card], .sum-revisit, .talk-retry'));
    const set = (step, push) => {
      box.dataset.rest = String(step);
      blocks().forEach((b, i) => { b.style.marginTop = push && i && i <= push.n ? `${push.px}px` : ''; });
      cue();
    };
    // last try: a card may go on under the bar, its rows still whole, rather than wide holes above it
    for (const [step, share] of [[0, 0.75], [1, 0.75], [2, 0.75], [3, 0.75], [0, 0], [2, 0]]) {
      if (!share && best.px <= 36) break;
      let px = 0, n = 0;
      // what is pushed down can bring the piece above it to the edge: measured again until the edge is clear
      for (let go = 0; go < 4; go++) {
        set(step, px ? { px, n } : null);
        const edge = (pill.isConnected ? pill : bar).getBoundingClientRect().top, room = edge - box.getBoundingClientRect().top;
        let cut = null;
        blocks().forEach((b, i) => pieces(b, room, share).forEach(r => {
          if (r.top < edge - 0.5 && r.bottom > edge - 7.5 && (!cut || r.top < cut.top)) cut = { top: r.top, i };
        }));
        if (!cut || !cut.i) break;
        n = cut.i;
        px += Math.ceil((edge - cut.top) / n);
      }
      const hidden = !!first && first.getBoundingClientRect().bottom > (pill.isConnected ? pill : bar).getBoundingClientRect().top + 0.5;
      if (!best || (best.hidden && !hidden) || (best.hidden === hidden && px < best.px)) best = { step, px, n, hidden };
      if (px <= 12 && !hidden) break;
    }
    set(best.step, best.px ? best : null);
  };
  const ask = () => { if (!queued) queued = requestAnimationFrame(fit); };
  pill.addEventListener('click', () => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollBy({ top: Math.max(120, bar.getBoundingClientRect().top - 72), behavior: calm ? 'instant' : 'smooth' });
  });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(ask) : null;   // cards that load later
  if (ro) ro.observe(box);
  ask();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ask);
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  return () => { cancelAnimationFrame(queued); if (ro) ro.disconnect(); removeEventListener('scroll', ask); removeEventListener('resize', ask); };
}

/** The "listen" prompt: a big play button; the text stays hidden until answered. */
export function listenPrompt(itemId, cx, opts = {}) {
  const it = cx.item(itemId);
  const hidden = h('div', { class: 'listen-text', hidden: true });
  // Q3f minors 2-3: one message only: no clip, or a clip that fails, is said beside the button. S42 R5: no "Listen"
  // caption under it, the title and the button say that already.
  const pair = audioButtons(it, cx, { label: 'Play again', onSkip: opts.onSkip, noneText: NO_AUDIO_HINT });
  const box = h('div', { class: 'ex-prompt ex-prompt-listen', 'data-card': '' }, pair, hidden);
  box.reveal = () => {
    pair.noSkip = true; // answered: nothing left to skip
    for (const b of (pair.msg || pair).querySelectorAll('.audio-skip')) b.remove();
    // S39 L3: in a lesson the sheet gives the answer, once; the question card stays as it was
    if (!it || cx.verdict === false) return;
    hidden.replaceChildren(teWords(it, cx, String(it.te).trim().includes(' ') ? 'lg' : 'xl', { tapReveal: true }),
      h('p', { class: 'en', text: it.en }));
    hidden.hidden = false;
  };
  return box;
}

export function title(text) {
  return h('h2', { class: 'ex-title', text });
}

// ---- action bar and verdict ----------------------------------------------------------------------

/** The exercise's own action bar with a Check button (disabled while empty, S4). */
export function actionBar(label = 'Check') {
  const btn = h('button', { type: 'button', class: 'btn btn-main ex-check', disabled: true, text: label });
  const bar = h('div', { class: 'ex-actions' }, btn);
  return { bar, btn };
}

export function stateOf(result) {
  if (!result || result.skipped) return 'skipped';
  if (result.close) return 'close';
  return result.correct ? 'right' : 'wrong';
}

const WORD = { right: ['tick', 'Correct'], close: ['almost', 'Almost'], wrong: ['cross', 'Not quite'], skipped: ['info', 'Skipped'] };

/** State row + the bits under it; puts Continue in the bar when ctx.onContinue is given. */
export function showVerdict(root, bar, result, cx, extra = [], opts = {}) {
  const st = stateOf(result);
  root.dataset.state = st;
  bar.btn.hidden = true;
  if (cx.verdict !== false) {
    const [ic, word] = opts.word ? [opts.icon || 'info', opts.word] : WORD[st];
    const look = opts.look || st;
    const row = h('div', { class: `ex-verdict verdict-${look}`, role: 'status', tabindex: '-1' },
      icon(ic, 'verdict-icon'), h('span', { class: 'verdict-word', text: word }));
    const box = h('div', { class: 'ex-result', 'data-card': '' }, row, ...extra.filter(Boolean));
    root.insertBefore(box, bar.bar);
    try { row.focus({ preventScroll: true }); } catch { /* old browser */ }
  }
  if (typeof cx.onContinue === 'function') {
    const c = h('button', { type: 'button', class: `btn btn-main ex-continue cont-${opts.look || st}`, text: 'Continue' });
    c.addEventListener('click', () => cx.onContinue(result));
    bar.bar.append(c);
    c.focus({ preventScroll: true });
  }
}

/** The clip of a built letter or syllable in letters.json ({te, rom, audio, confidence}), or null: the letter lessons'
 *  syllables, the built forms, then the letters' own clips (S38 F2: a consonant by itself, a joined letter). */
export function builtClip(L, te) {
  const nfc = x => String(x || '').normalize('NFC'), want = nfc(te);
  if (!L || !want) return null;
  const own = (L.letters || []).filter(l => l && (l.type === 'consonant' || l.type === 'cluster'))
    .map(l => ({ te: l.type === 'cluster' ? l.glyph : l.say || l.glyph, rom: l.rom, audio: l.audio, confidence: l.confidence }));
  const all = [...(L.lessons || []).flatMap(ls => ls.syllables || []), ...Object.values(L.built || {}).flatMap(c => Object.values(c || {})), ...own];
  return all.find(s => s && s.audio && nfc(s.te) === want) || null;
}

/** "Correct answer" caption + an item as a te-stack (for close and wrong). */
export function correctAnswer(it, cx, expected = null) {
  let src = it;
  if (expected !== null && expected !== undefined) {
    const te = Array.isArray(expected) ? expected.join(' ') : typeof expected === 'object' ? expected.te : String(expected);
    if (te && (!it || te.normalize('NFC') !== String(it.te).normalize('NFC'))) {
      src = typeof expected === 'object' && !Array.isArray(expected) && expected.rom
        ? { te, rom: expected.rom, needs: (expected.units || []).flatMap(u => u.needs || []) }
        : { te, rom: '', needs: [] };
    }
  }
  if (!src) return null;
  return h('div', { class: 'ex-answer' },
    h('p', { class: 'caption', text: 'Correct answer' }),
    h('div', { class: 'stack-row' }, audioButtons(it, cx, { one: true }),
      h('div', { class: 'stack' }, teWords(src, cx, 'lg', { tapReveal: true }), it ? h('p', { class: 'en', text: it.en }) : null)));
}

export function infoRow(text) {
  return h('p', { class: 'ex-info' }, icon('info'), h('span', { text }));
}

// ---- keys and random ------------------------------------------------------------------------

const DIALOG = '.rp-backdrop, dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
const CONTROL = 'button, a[href], input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="button"], [role="link"]';
const TEXT = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * Q3e S1: the one guard for every page-level exercise shortcut (Enter, digits, Backspace) that
 * listens on `document`. It is false when the event was already handled, a modifier or IME is in
 * use, any dialog is open, or the key comes from a control that does its own job: for Enter any
 * button / link / text field (top-bar X and flag included); for other keys a text field anywhere,
 * or any control outside this exercise (`root`).
 */
export function shortcutOk(e, root, kind = 'enter') {
  // Q3f minor 1: a held key (auto-repeat) never acts again: one press, one action
  if (!e || e.repeat || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (typeof document !== 'undefined' && document.querySelector(DIALOG)) return false;
  if (root && !root.isConnected) return false;
  const t = e.target && e.target.nodeType === 1 ? e.target : null;
  if (!t || t === document.body || t === document.documentElement) return true;
  if (t.closest(DIALOG)) return false;
  // Q3g minor 2: an inert control (aria-disabled="true", e.g. the sent report flag) does nothing on
  // Enter, so it does not block the page shortcuts either.
  const ctl = t.closest(CONTROL);
  const live = ctl && ctl.getAttribute('aria-disabled') !== 'true' ? ctl : null;
  if (kind === 'enter') return !live;
  if (t.closest(TEXT)) return false;
  if (live && !(root && root.contains(t))) return false;
  return true;
}

/** Number keys 1-4 (DESIGN 7 choice tile); returns a remover. */
export function numberKeys(handler, root = null) {
  const fn = e => {
    if (!/^[1-9]$/.test(e.key)) return;
    if (!shortcutOk(e, root, 'digit')) return;
    handler(Number(e.key) - 1, e);
  };
  document.addEventListener('keydown', fn);
  return () => document.removeEventListener('keydown', fn);
}

/**
 * ARIA radio-group keys for choice tiles: one tile in the Tab order (roving tabindex), arrow
 * keys move focus and select, Home/End go to the ends, and Enter on a tile checks once a choice
 * is made (it never re-selects the focused tile). Returns mark(i) to call from select(i).
 */
export function radioKeys(tiles, select, submit, isDone) {
  const mark = i => tiles.forEach((t, k) => { t.tabIndex = k === (i < 0 ? 0 : i) ? 0 : -1; });
  mark(-1);
  tiles.forEach((t, i) => t.addEventListener('keydown', e => {
    if (isDone()) return;
    const n = tiles.length;
    let j = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') j = (i + 1) % n;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') j = (i - 1 + n) % n;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = n - 1;
    else if (e.key === 'Enter') {
      if (e.repeat) { e.preventDefault(); return; } // Q3f minor 1: held Enter does nothing more
      if (t.getAttribute('aria-checked') === 'true' || tiles.some(x => x.getAttribute('aria-checked') === 'true')) {
        e.preventDefault();
        submit();
      }
      return;
    }
    if (j < 0) return;
    e.preventDefault();
    select(j);
    tiles[j].focus();
  }));
  return mark;
}

/** Same exercise -> same order (seeded by its id). */
export function seededShuffle(list, key) {
  let s = 0;
  for (const ch of String(key ?? '')) s = (Math.imul(s, 31) + ch.codePointAt(0)) | 0;
  const rng = mulberry32(s);
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * S32 rule 25 (LRN-22): the order to show n choices or tiles in. As given at first; on the nth retry of a step
 * shuffled again, never as before, and `keep` (the answer) never in its old place. Values and indexes stay as they are.
 */
export function showOrder(n, key, retry = 0, keep = -1) {
  const base = Array.from({ length: n }, (_, i) => i);
  if (!retry || n < 2) return base;
  const prev = showOrder(n, key, retry - 1, keep);
  const o = seededShuffle(base, `${key ?? ''}:retry:${retry}`);
  const same = () => (keep >= 0 ? o.indexOf(keep) === prev.indexOf(keep) : o.every((v, i) => v === prev[i]));
  for (let k = 0; k < n && same(); k++) o.push(o.shift());
  return o;
}

export const hasTelugu = s => /[ఀ-౿]/.test(String(s ?? ''));
