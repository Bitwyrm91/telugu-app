// ex/pattern.js: how sentences are built (SPECS S32 "Pattern", LRN-17). Two screens:
//   {type: 'pattern', pattern: id, itemIds: [], title, text, pairs: [{te, rom, en, audio}]}
//       the card, once, when its sentences have been met; not graded, onAnswer({seen: true})
//   {type: 'pattern_ask', pattern: id, itemIds: [], from: {te, rom, en, audio}, en, choices: [the same], answer: index}
//       change a sentence: "This is my phone" -> "Say: That is my phone". The caller grades it (index === answer).

import * as choice from './choice.js';
import { noteNode } from './letter.js';
import { noteWords } from '../ui/note-words.js';
import {
  h, ensureStyles, makeCtx, teWords, audioButtons, hasAudio, title, shortcutOk, romLine, audioMsg, playWithMsg, soundOn,
} from './common.js';

// S38 A1: every sentence can be heard. The build writes its clip beside it; content saved before that has clips only
// for the sentences that are items of the course.
const source = (p, ctx) => {
  if (hasAudio(p)) return p;
  const it = typeof ctx.byTe === 'function' ? ctx.byTe(p.te) : null;
  return it && hasAudio(it) ? it : null;
};
const clipOf = (p, cx, ctx) => {
  const it = source(p, ctx);
  return it ? audioButtons(it, cx, { one: true, label: `Play ${p.en}` }) : null;
};

function card(exercise, el, onAnswer, ctx) {
  const cx = makeCtx(ctx);
  const root = h('section', { class: 'ex ex-pattern', 'data-type': 'pattern' });
  const rows = (exercise.pairs || []).map(p => h('li', { class: 'pat-row' },
    h('div', { class: 'stack' }, teWords(p, cx, 'md', { mode: romLine([p], cx) }), h('p', { class: 'en', text: p.en })), clipOf(p, cx, ctx)));
  const next = h('button', { type: 'button', class: 'btn btn-main ex-check ex-continue', text: 'Continue' });
  next.addEventListener('click', () => { if (onward()) return; next.disabled = true; onAnswer({ seen: true }); });
  root.append(h('p', { class: 'ex-title-small', tabindex: '-1', text: 'How it works' }),
    h('div', { class: 'intro-card pat-card', 'data-card': '' },
      h('h2', { class: 'pat-title', text: exercise.title || '' }),
      noteNode('p', 'pat-text', exercise.text),
      h('ul', { class: 'pat-list' }, rows),
      noteWords(exercise.note_forms, cx)),
    h('div', { class: 'ex-actions' }, next));
  el.replaceChildren(root);
  const onKey = e => { if (e.key === 'Enter' && !next.disabled && shortcutOk(e, root)) { e.preventDefault(); next.click(); } };
  document.addEventListener('keydown', onKey);
  // S44 C5: a card longer than the window: the button moves the page on, and is "Continue" once the end has been in sight
  let ended = false;
  const box = root.querySelector('.pat-card'), bar = next.parentElement;
  const look = () => {
    if (ended || !root.isConnected) return;
    ended = box.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top + 4;
    const word = ended ? 'Continue' : 'More below';
    if (next.textContent !== word) next.textContent = word;
  };
  look();
  window.addEventListener('scroll', look, { passive: true });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(look) : null;
  if (ro) ro.observe(box);
  function onward() {
    if (ended) return false;
    const free = bar.getBoundingClientRect().top - (root.querySelector('.ex-title-small').getBoundingClientRect().bottom > 0 ? 120 : 80);
    const left = box.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 8;
    window.scrollBy({ top: Math.max(48, Math.min(left, free * .85)), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    return true;
  }
  return { root, showResult() {}, destroy() { document.removeEventListener('keydown', onKey); window.removeEventListener('scroll', look); if (ro) ro.disconnect(); } };
}

function ask(exercise, el, onAnswer, ctx) {
  const cx = makeCtx(ctx);
  const f = exercise.from || {};
  const prompt = h('div', { class: 'ex-prompt pat-ask', 'data-card': '' },
    h('div', { class: 'stack-row' }, clipOf(f, cx, ctx),
      h('div', { class: 'stack' }, teWords(f, cx, 'md', { mode: romLine([f], cx) }), h('p', { class: 'en', text: f.en || '' }))),
    h('p', { class: 'pat-goal' }, h('span', { class: 'en en-prompt', text: `Now say: ${exercise.en || ''}` })));
  let done = false;
  const view = choice.render(exercise, el, a => { done = true; onAnswer(a); }, ctx, { title: 'Change the sentence', prompt });
  // a tapped choice says itself, as in the other choice steps (S26 rule 4): all of them, or none if one has no clip
  const clips = (exercise.choices || []).map(c => source(c, ctx));
  const list = view.root.querySelector('.choices');
  if (list && clips.every(Boolean) && soundOn(cx)) {
    const msg = audioMsg();
    list.after(msg);
    let last = -1;
    list.addEventListener('click', e => {
      const t = e.target.closest('.choice[data-index]');
      const i = t ? Number(t.dataset.index) : -1;
      if (done || i < 0 || i === last) return;
      last = i;
      playWithMsg(clips[i], cx, msg);
    });
  }
  return view;
}

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  return (exercise.type === 'pattern_ask' ? ask : card)(exercise, el, onAnswer, ctx);
}
