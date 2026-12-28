// ex/choice.js: choice_te_en, choice_en_te, listen_choice (S4; DESIGN 7 "Choice tile").
// Tap a tile to select it (number keys 1-4 too), then Check. The answer is the chosen index.

import {
  h, ensureStyles, makeCtx, teWords, revealRom, tePrompt, enPrompt, listenPrompt, title,
  actionBar, showVerdict, correctAnswer, numberKeys, radioKeys, icon, autoplay, shortcutOk,
  hasAudio, audioButtons, NO_AUDIO_HINT, audioMsg, playWithMsg, soundOn, romGroup, showOrder,
} from './common.js';

// S41 P3: "Read this word" (a choice_te_en with `read`): Telugu alone, nothing that says it before the answer;
// then the same line with its romanization and its sound. That line keeps its place, unseen, from the start, so the
// choices do not move under the finger.
function readPrompt(t, cx) {
  const full = tePrompt(t, cx);
  revealRom(full);
  full.style.cssText = 'grid-area: 1 / 1; visibility: hidden';
  full.inert = true;
  const box = h('div', { class: 'ex-read' }, full,
    h('div', { class: 'ex-prompt ex-prompt-te', 'data-card': '' }, h('div', { class: 'stack' }, teWords(t, cx, 'xl', { mode: 'none' }))));
  box.style.display = 'grid';
  box.lastChild.style.gridArea = '1 / 1';
  box.reveal = () => {
    full.inert = false;
    full.style.cssText = '';
    box.style.display = '';
    box.replaceChildren(full);
    if (soundOn(cx)) autoplay(cx.item(t.itemId), cx);
  };
  return box;
}

// S42 T2 "What did they mean?": the sound alone. With no clip, no sound or a clip that fails the Telugu text shows;
// else it comes with the answer.
function meantPrompt(ex, cx) {
  const it = cx.item(ex.audio);
  const can = hasAudio(it) && soundOn(cx);
  const text = h('div', { class: 'listen-text listen-meant', hidden: can }, it ? teWords(it, cx, String(it.te).trim().includes(' ') ? 'lg' : 'xl') : null);
  const pair = audioButtons(it, cx, { label: 'Play again', noneText: NO_AUDIO_HINT, onState: s => {
    if (s !== 'fail') return;
    text.hidden = false;
  } });
  const box = h('div', { class: 'ex-prompt ex-prompt-listen', 'data-card': '' }, pair, text);
  box.reveal = () => {
    if (cx.verdict === false) return;   // in a lesson the sheet gives the answer, once (S39 L3)
    text.hidden = false;
  };
  return box;
}

const TITLES = {
  choice_te_en: 'What does this mean?',
  choice_en_te: 'Pick the Telugu',
  listen_choice: 'What did you hear?',
};

/** own: {title, prompt} of a step that asks its own question (situation.js, pattern.js). */
export function render(exercise, el, onAnswer, ctx = {}, own = {}) {
  ensureStyles();
  const cx = makeCtx(ctx);
  const ex = exercise;
  const root = h('section', { class: 'ex ex-choice', 'data-type': ex.type });

  let prompt = own.prompt || null;
  if (ex.type === 'choice_te_en') prompt = ex.read ? readPrompt(ex.prompt, cx) : tePrompt(ex.prompt, cx);
  else if (ex.type === 'choice_en_te') prompt = enPrompt(ex.prompt, { cx,   // S26 rules 1, 6
    answer: ((ex.choices || [])[ex.answer] || {}).te });

  let chosen = -1;
  let done = false;
  const skip = () => { if (done) return; done = true; onAnswer({ skip: true }); };
  if (ex.type === 'listen_choice') prompt = ex.meaning ? meantPrompt(ex, cx) : listenPrompt(ex.audio, cx, { onSkip: skip });
  const { bar, btn } = actionBar();
  // S35 (UX-02): the romanization shows under every Telugu choice or under none
  const rom = romGroup((ex.choices || []).filter(c => c && typeof c === 'object').map(c => [c]), cx);
  // S32 rule 25: a retry shows the choices in a new order; a tile keeps its index in ex.choices (what is graded)
  const order = showOrder((ex.choices || []).length, ex.id, cx.retry, ex.answer);
  const tiles = (ex.choices || []).map((c, i) => {
    const telugu = c && typeof c === 'object';
    const body = telugu
      ? h('span', { class: 'choice-body', 'data-card': '' }, teWords(c, cx, 'md', { tapReveal: false, mode: rom }))
      : h('span', { class: 'choice-body en', text: String(c) });
    const t = h('button', { type: 'button', class: `choice ${telugu ? 'choice-te' : 'choice-en'}`,
      role: 'radio', 'aria-checked': 'false', 'data-index': String(i) },
      h('span', { class: 'choice-key', 'aria-hidden': 'true', text: String(order.indexOf(i) + 1) }),
      body,
      h('span', { class: 'choice-mark', 'aria-hidden': 'true' }));
    t.addEventListener('click', () => { const was = chosen; select(i); if (!done && was !== i) sayChoice(i); });
    return t;
  });
  const list = h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Choices' }, order.map(i => tiles[i]));
  // S26 rule 4 (S5): a Telugu choice that is a whole item with a clip says itself when tapped
  // (not on a listening step, where hearing the choices would answer it).
  const tapMsg = audioMsg();
  function sayChoice(i) {
    if (ex.type === 'listen_choice' || !soundOn(cx)) return;
    const c = ex.choices[i];
    if (!c || typeof c !== 'object' || !c.itemId) return;
    const it = cx.item(c.itemId);
    if (!it || !hasAudio(it) || String(it.te).normalize('NFC').trim() !== String(c.te).normalize('NFC').trim()) return;
    playWithMsg(it, cx, tapMsg);
  }

  function select(i) {
    if (done || i < 0 || i >= tiles.length) return;
    chosen = i;
    tiles.forEach((t, k) => {
      t.classList.toggle('is-selected', k === i);
      t.setAttribute('aria-checked', String(k === i));
    });
    mark(order.indexOf(i));
    revealRom(tiles[i]);
    btn.disabled = false;
  }
  function submit() {
    if (done || chosen < 0) return;
    done = true;
    btn.disabled = true;
    onAnswer(chosen);
  }
  const mark = radioKeys(order.map(i => tiles[i]), k => select(order[k]), submit, () => done);
  btn.addEventListener('click', submit);
  const offKeys = numberKeys(i => {
    if (i >= tiles.length) return;
    select(order[i]);
    if (list.contains(document.activeElement)) tiles[order[i]].focus();
  }, root);
  const onEnter = e => {
    if (e.key === 'Enter' && !done && chosen >= 0 && shortcutOk(e, root)) { e.preventDefault(); submit(); }
  };
  document.addEventListener('keydown', onEnter);

  root.append(title(own.title || (ex.read && 'Read this word') || (ex.type === 'listen_choice' && ex.meaning && 'What did they mean?') || TITLES[ex.type] || 'Choose'), prompt, list, tapMsg, bar);
  el.replaceChildren(root);
  if (ex.type === 'listen_choice') autoplay(cx.item(ex.audio), cx);

  return {
    root,
    showResult(result) {
      done = true;
      const ans = typeof result.expected === 'number' ? result.expected : ex.answer;
      tiles.forEach((t, k) => {
        t.disabled = true;
        t.classList.remove('is-selected');
        if (k === chosen) {
          t.classList.add(result.correct ? 'is-right' : 'is-wrong');
          t.querySelector('.choice-mark').append(icon(result.correct ? 'tick' : 'cross'));
        } else if (k === ans && !result.correct) {
          t.classList.add('is-answer');
          t.querySelector('.choice-mark').append(icon('tick'));
        }
      });
      revealRom(list);
      if (prompt && prompt.reveal) prompt.reveal();
      const id = ex.itemIds && ex.itemIds[0];
      const extra = result.correct ? [] : [correctAnswer(cx.item(id), cx)];
      showVerdict(root, { bar, btn }, result, cx, extra);
    },
    destroy() { offKeys(); document.removeEventListener('keydown', onEnter); },
  };
}
