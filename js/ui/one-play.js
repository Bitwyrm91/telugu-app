// ui/one-play.js: small pieces the Phrasebook, Unit notes and Letters screens share (S35).
//
//   wholeCx()                      the settings for a screen that always shows the sound spelling: the
//                                  whole line, for words the learner can read too ('off' stays off)
//   tapPlay(btn, it, cx, opts)    one tap on a play button: a second tap within 3 seconds plays slowly
//     opts.voice() -> 'f' | 'm' (asked at each tap) · opts.onOk / opts.onFail  after it played / would not play
//   slowTap(prev, now)             pure: is this tap the slow one? prev = {at, slow} of the last tap
//   fold({title, note, level, open, id, cls, onOpen}, ...content)   a row that opens: a heading with a
//                                  button in it (aria-expanded); .setOpen(on) on the element
//                                  returned; .filled = what onOpen gave back (a promise)
//   sheetReady(name)               a css file is in the page and loaded (no control is drawn unstyled)

import * as store from '../store.js';
import * as audio from '../audio.js';
import { h, icon, makeCtx } from '../ex/common.js';

export const AGAIN_MS = 3000;

export function wholeCx(extra = {}) {
  const s = store.get('settings') || {};
  return makeCtx({ ...extra, settings: { rom: s.rom === 'off' ? 'off' : 'on' } });
}

/** Normal, slow, normal...: a tap soon after a normal one is slow, a tap soon after a slow one is normal. */
export function slowTap(prev, now) {
  return !!prev && !prev.slow && now - prev.at <= AGAIN_MS;
}

export const playIcons = () => [icon('play', 'i-play'), icon('slow', 'i-again'), icon('bars', 'i-bars')];

/** One tap on `btn`: plays, and for 3 seconds shows (data-again) that the next tap is slow. */
export function tapPlay(btn, it, cx, opts = {}) {
  const now = performance.now();
  const always = !!cx.settings.slow;   // "Play slowly" is on: both taps are slow
  const second = slowTap(btn._last, now);
  btn._last = { at: now, slow: second };
  clearTimeout(btn._againT);
  btn.toggleAttribute('data-again', !second);
  if (!second) btn._againT = setTimeout(() => btn.removeAttribute('data-again'), AGAIN_MS);
  for (const b of document.querySelectorAll('[data-playing]')) b.removeAttribute('data-playing');
  btn.setAttribute('data-playing', second || always ? 'slow' : '');
  const mine = btn._run = (btn._run || 0) + 1;
  const voice = opts.voice ? opts.voice() : cx.settings.voice || 'f';
  return audio.play(it, { voice, slow: second || always })
    .then((v) => { if (opts.onOk) opts.onOk(); return v; })
    .catch(() => { if (opts.onFail) opts.onFail(); })
    // a newer tap on the same button has its own "playing" mark: this one's end must not remove it
    .finally(() => { if (btn._run === mine) btn.removeAttribute('data-playing'); });
}

export function sheetReady(name) {
  const href = new URL('../../css/' + name, import.meta.url).href;
  let link = [...document.querySelectorAll('link[rel="stylesheet"]')].find(l => l.href === href);
  if (!link) {
    link = h('link', { rel: 'stylesheet', href });
    document.head.append(link);
  }
  if (link.sheet) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(resolve, 5000);   // a file that never answers must not block the screen
    const done = () => { clearTimeout(t); resolve(); };
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
  });
}

let foldN = 0;
export function fold(o, ...content) {
  const id = o.id || `fold-${++foldN}`;
  const btn = h('button', { type: 'button', class: 'fold-btn', 'aria-expanded': 'false', 'aria-controls': id },
    h('span', { class: 'fold-title' }, ...(Array.isArray(o.title) ? o.title : [o.title])),
    o.note ? h('span', { class: 'fold-note', text: o.note }) : null);
  const body = h('div', { class: 'fold-body', id, hidden: true }, ...content);
  const el = h('div', { class: `fold ${o.cls || ''}`.trim() }, h(o.level || 'h2', { class: 'fold-h' }, btn), body);
  let opened = false;
  el.setOpen = on => {
    btn.setAttribute('aria-expanded', String(on));
    body.hidden = !on;
    if (on && !opened) { opened = true; el.filled = o.onOpen ? o.onOpen(body) : null; }
  };
  el.button = btn;
  btn.addEventListener('click', () => el.setOpen(btn.getAttribute('aria-expanded') !== 'true'));
  if (o.open) el.setOpen(true);
  return el;
}
