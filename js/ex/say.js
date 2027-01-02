// ex/say.js: say it from memory (SPECS S32 `say_recall`; S34 item 1 uses the same step in Conversations).
//
//   render(exercise, el, onAnswer, ctx) -> controller {root, showResult(result), destroy()}
//   sayStep(el, opts) -> the step itself, for a screen of its own (ui/talk.js)
//   headStep(el, {item, cx, onDone}) -> the same phrase without speaking (S46): the English, "Show answer", then the Telugu
//     with its sound. No microphone, no rating; the caller records it as skipped, never as said aloud.
//
// The learner sees the English, says it in Telugu (recording it when there is a microphone), taps
// "Show answer", hears the model once and rates the try. Nothing is graded by machine, so onAnswer
// gets the finished result and not an answer for grade.js:
//   Not yet {correct: false, close: false}   Nearly {correct: false, close: true}   Got it {correct: true}
//   "Can’t speak now" {skipped: true, quiet: true}: the caller shows the later speaking steps as headStep.
// All of them have self: true. The recording lives in memory until the step is left.
//
// For tests: root.dataset.part = ask | rate | done; .mic, .bytes and .played as in ex/speak.js.

import * as audio from '../audio.js';
import {
  h, icon, ensureStyles, makeCtx, teWords, audioButtons, soundOn, hasAudio, politenessChip, showVerdict, revealRom,
} from './common.js';
import { recorderPanel, showAboveBar, speakStyles, SELF_AGAIN } from './speak.js';

const RATES = [
  { id: 'again', text: 'Not yet', look: 'btn-secondary', result: { correct: false, close: false } },
  { id: 'nearly', text: 'Nearly', look: 'btn-secondary', result: { correct: false, close: true } },
  { id: 'good', text: 'Got it', look: 'btn-main', result: { correct: true, close: false } },
];

const hasBoth = it => !!(it && it.audio && it.audio.f && it.audio.m);
let altNext = 'f';

/** S46: in place of a speaking step while the learner can't speak. */
export function headStep(el, { item: it, cx, onDone }) {
  ensureStyles();
  speakStyles();
  const root = h('section', { class: 'ex ex-say ex-say-head', 'data-type': 'say_head', 'data-part': 'ask' });
  const pair = audioButtons(it, cx);
  const answer = h('div', { class: 'say-answer', role: 'group', 'aria-label': 'Answer', tabindex: '-1', 'aria-hidden': 'true', inert: '' },
    h('div', { class: 'stack' }, teWords(it, cx, String(it.te).trim().includes(' ') ? 'lg' : 'xl')), h('div', { class: 'stack-row say-sound' }, pair));
  answer.style.visibility = 'hidden';
  const wait = h('p', { class: 'say-wait', text: 'The answer shows here.' });
  const btn = h('button', { type: 'button', class: 'btn btn-main say-show', text: 'Show answer' });
  const bar = h('div', { class: 'ex-actions say-actions' }, btn);
  let shownAt = 0;
  btn.addEventListener('click', () => {
    if (root.dataset.part === 'done') return;
    if (root.dataset.part === 'rate') {
      if (performance.now() - shownAt < 400) return;   // a double tap on "Show answer"
      root.dataset.part = 'done'; audio.stop(); onDone(); return;
    }
    shownAt = performance.now();
    root.dataset.part = 'rate';
    wait.remove();
    answer.style.visibility = '';
    answer.removeAttribute('inert');
    answer.removeAttribute('aria-hidden');
    btn.textContent = 'Continue';
    btn.classList.replace('say-show', 'say-next');
    answer.focus({ preventScroll: true });
    showAboveBar(answer, bar, root);
    if (hasAudio(it) && soundOn(cx)) audio.play(it, { voice: cx.settings.voice || 'f', slow: !!cx.settings.slow }).then(() => pair.ok(), () => pair.fail());
  });
  root.append(h('h2', { class: 'ex-title', text: 'Say it in your head' }),
    h('div', { class: 'ex-prompt speak-prompt say-card', 'data-card': '' },
      h('div', { class: 'say-ask' }, politenessChip(it.register, { cx, answer: it.te, en: it.en }), h('p', { class: 'en en-prompt', text: it.en })),
      h('div', { class: 'say-slot' }, wait, answer)), bar);
  el.replaceChildren(root);
  return { root, showResult() {}, destroy() { audio.stop(); } };
}

/**
 * opts: item, cx (makeCtx), title (null: none), voice and slow (one speaker's line; without them the
 * learner's own voice setting and an "Other voice" button), skipText, onRate(result).
 * The answer keeps its place from the start (out of sight and out of the accessibility tree), so
 * showing it moves nothing.
 */
export function sayStep(el, opts) {
  ensureStyles();
  speakStyles();
  const { item: it, onRate } = opts;
  let voice = opts.voice || opts.cx.settings.voice || 'f';
  if (voice === 'alt') { voice = altNext; altNext = altNext === 'f' ? 'm' : 'f'; }
  const slow = !!(opts.slow || opts.cx.settings.slow);
  // the buttons, the first play and "Play both" all use the voice chosen here
  const cx = { ...opts.cx, settings: { ...opts.cx.settings, voice, slow } };
  const root = h('section', { class: 'ex ex-say', 'data-type': 'say_recall', 'data-part': 'ask', 'data-mic': 'checking', 'data-played': '' });
  let alive = true;
  let rated = false;

  // ---- the card: the English, and the place where the answer comes ----
  const size = String(it.te).trim().includes(' ') ? 'lg' : 'xl';
  const pair = audioButtons(it, cx);
  const other = !opts.voice && hasBoth(it)
    ? h('button', { type: 'button', class: 'btn btn-quiet say-other' }, icon('play'), h('span', { text: 'Other voice' }))
    : null;
  if (other) {
    other.addEventListener('click', () => {
      rec.stopMine();
      audio.play(it, { voice: voice === 'f' ? 'm' : 'f', slow }).then(() => pair.ok(), () => pair.fail());
    });
  }
  const answer = h('div', { class: 'say-answer', role: 'group', 'aria-label': 'Answer', tabindex: '-1', 'aria-hidden': 'true', inert: '' },
    h('div', { class: 'stack' }, teWords(it, cx, size)), h('div', { class: 'stack-row say-sound' }, pair, other));
  answer.style.visibility = 'hidden';   // inline: hidden before the style sheet has loaded, too
  const wait = h('p', { class: 'say-wait', text: 'Say it aloud first. The answer shows here.' });
  const card = h('div', { class: 'ex-prompt speak-prompt say-card', 'data-card': '' },
    h('div', { class: 'say-ask' }, politenessChip(it.register, { cx, answer: it.te, en: it.en }), h('p', { class: 'en en-prompt', text: it.en })),
    h('div', { class: 'say-slot' }, wait, answer));

  // ---- action bar: show the answer or leave it, then the three ratings in the same place ----
  const showBtn = h('button', { type: 'button', class: 'btn btn-main say-show', text: 'Show answer' });
  const skipBtn = h('button', { type: 'button', class: 'btn btn-quiet speak-skip', text: opts.skipText || "Can’t speak now" });
  const q = h('p', { class: 'say-rate-q', id: 'say-rate-q', text: 'How close were you?' });
  const rateBtns = RATES.map(r => {
    const b = h('button', { type: 'button', class: `btn ${r.look} say-rate-btn`, 'data-rate': r.id, text: r.text });
    b.addEventListener('click', () => rate({ skipped: false, ...r.result }, r.id));
    return b;
  });
  const rates = h('div', { class: 'say-rates', role: 'group', 'aria-labelledby': 'say-rate-q', hidden: true }, q,
    h('div', { class: 'say-rate-row' }, ...rateBtns));
  const bar = h('div', { class: 'ex-actions say-actions' }, showBtn, skipBtn, rates);
  const barCtl = { bar, btn: h('span', { hidden: true }) };

  const rec = recorderPanel({
    root, it, cx, pair, hold: true,
    model: { voice, slow },
    empty: 'Nothing was recorded. Try again, or just say it aloud.',
    done: 'Recorded. Now show the answer.',
  });

  root.append(...[opts.title ? h('h2', { class: 'ex-title', text: opts.title }) : null, card, rec.node, bar].filter(Boolean));
  el.replaceChildren(root);
  rec.begin();

  function uncover() {
    wait.remove();
    answer.style.visibility = '';
    answer.removeAttribute('inert');
    answer.removeAttribute('aria-hidden');
  }

  showBtn.addEventListener('click', () => {
    if (root.dataset.part !== 'ask') return;
    root.dataset.part = 'rate';
    audio.stop();
    uncover();
    rec.close(true);   // a recording still running is kept, and the microphone is off before the model plays
    rec.release();
    showBtn.hidden = true;
    skipBtn.hidden = true;
    rates.hidden = false;
    // the tapped button is gone: focus goes to the answer, and the ratings come after it
    answer.focus({ preventScroll: true });
    showAboveBar(answer, bar, root);
    if (hasAudio(it) && soundOn(cx)) {
      root.dataset.played = 'model';
      audio.play(it, { voice, slow }).then(() => pair.ok(), () => pair.fail());
    }
  });

  function rate(result, id) {
    if (rated) return;
    rated = true;
    root.dataset.answer = id;
    root.dataset.part = 'done';
    rec.close();
    rec.stopMine();
    audio.stop();
    for (const b of [showBtn, skipBtn, ...rateBtns]) b.disabled = true;
    onRate({ ...result, self: true });
  }
  skipBtn.addEventListener('click', () => rate({ correct: false, close: false, skipped: true, quiet: true }, 'skip'));

  return {
    root, bar: barCtl,
    /** Scrolls the record button clear of the action bar (a screen with more above the step). */
    settleIn() { showAboveBar(rec.node, bar, root); },
    /** After the rating, on a screen that keeps the step: the answer stays, the buttons go. */
    settle() {
      if (!alive) return;
      uncover();
      revealRom(root);
      rec.release();
      for (const b of [showBtn, skipBtn, rates]) b.hidden = true;
    },
    destroy() { alive = false; rec.destroy(); },
  };
}

export function render(exercise, el, onAnswer, ctx = {}) {
  const cx = makeCtx(ctx);
  const it = exercise.item || cx.item(exercise.itemIds && exercise.itemIds[0]);
  const step = sayStep(el, { item: it, cx, title: 'Say it in Telugu', onRate: onAnswer });
  return {
    root: step.root,
    showResult(result) {
      step.settle();
      // The learner's own rating, not the app's judgement: neutral words (as after the speak step).
      const own = !result || result.skipped ? {}
        : result.correct ? { word: 'Said aloud', icon: 'info', look: 'skipped' }
        : result.close ? { word: 'Nearly there' } : { word: SELF_AGAIN, icon: 'info', look: 'skipped' };
      showVerdict(step.root, step.bar, result, cx, [], own);
    },
    destroy() { step.destroy(); },
  };
}
