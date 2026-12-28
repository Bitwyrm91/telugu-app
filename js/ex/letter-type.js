// ex/letter-type.js (S42 T6): a letter alone, its sound typed in English letters. Nothing to choose from.
// The exercise is a letter_name with `recall: true` {say, rom, sign}; grade.js (checkRecall) reads the answer.

import { h, ensureStyles, makeCtx, title, actionBar, showVerdict, infoRow } from './common.js';
import { teNode } from '../ui/te.js';

const TELUGU = /[\u0c00-\u0c7f]/;

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  const cx = makeCtx(ctx);
  const ex = exercise;
  const root = h('section', { class: 'ex ex-letter ex-letter-type', 'data-type': ex.type, 'data-recall': '' });
  let done = false;
  const id = 'lt-' + Math.random().toString(36).slice(2, 8);
  const input = h('input', { type: 'text', id, class: 'type-input', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off',
    spellcheck: 'false', lang: 'te-Latn', inputmode: 'text', enterkeyhint: 'done', 'aria-describedby': id + '-hint' });
  const hint = h('p', { class: 'en lt-hint', id: id + '-hint', role: 'status', text: 'In English letters' });
  const { bar, btn } = actionBar();
  const ready = () => !!input.value.trim() && !TELUGU.test(input.value);
  input.addEventListener('input', () => {
    btn.disabled = done || !ready();
    const text = TELUGU.test(input.value) ? 'Use English letters, not Telugu' : 'In English letters';
    if (hint.textContent !== text) hint.textContent = text;
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
  });
  function submit() {
    if (done || !ready()) return;
    done = true;
    btn.disabled = true;
    onAnswer(input.value.trim());
  }
  btn.addEventListener('click', submit);

  root.append(title('How is this said?'),
    h('div', { class: 'ex-prompt lx-say', 'data-card': '' }, h('div', { class: 'lc-well' }, teNode(ex.say || '', { class: 'te-hero' }))),
    h('div', { class: 'type-field' }, h('label', { class: 'type-label', for: id, text: 'Type its sound' }), input, hint), bar);
  el.replaceChildren(root);
  // on a touch phone the keyboard rises when the field is tapped, not before the letter is read (typein.js)
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (!coarse) { try { input.focus({ preventScroll: true }); } catch { /* ignore */ } }

  return {
    root,
    showResult(result) {
      done = true;
      const st = result.skipped ? '' : result.close ? 'close' : result.correct ? 'right' : 'wrong';
      input.readOnly = true;
      input.dataset.state = st;
      hint.hidden = true;
      showVerdict(root, { bar, btn }, result, cx, st === 'right' ? [] : [infoRow(`It is ${ex.rom}`)]);
    },
    destroy() {},
  };
}
