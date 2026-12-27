// ex/letter.js: the letter exercises (task E11; SPECS S4, S10 "Look-alike card"; DESIGN 7
// "Letter card", "Look-alike card").
//
//   render(exercise, el, onAnswer, ctx) -> {showResult(result), destroy()}
//     letter_intro  {letter}: the letter card (+ the look-alike card when a member of the letter's
//                   look-alike group is already taught). Not graded: Continue -> onAnswer({seen:true}).
//     letter_sound  {audio: letterId, choices: [say], answer, confusable}: hear it, pick the letter.
//     letter_name   {say, choices: [rom], answer}: see it, pick its romanization.
//     letter_build  {prompt: {audio: te}, consonants, forms, answer, syllable}: two taps, a consonant
//                   then one of its forms -> onAnswer({consonant, syllable}). Romanization of the
//                   syllable is shown only after the answer, with the syllable's confidence label.
//   letterCard(letter, cx, opts) / lookalikeCard(newLetter, other, cx) / letterGlyph(letter, size)
//     are also used by the Letters screen (ui/letters.js).
// ctx (besides common.js): letters [all letters], letter(id) -> letter, carrier (optional).
// A sign, mark or final is never drawn bare: it is always shown on its carrier (its `say`).

import { teNode } from '../ui/te.js';
import * as audio from '../audio.js';
import * as content from '../content.js';
import {
  h, ensureStyles, makeCtx, audioButtons, autoplay, confidenceMark, title, actionBar, moreBelow, showVerdict,
  numberKeys, radioKeys, showOrder, icon, shortcutOk, hasAudio, NO_AUDIO_HINT, builtClip,
} from './common.js';

const ON_CARRIER = new Set(['sign', 'mark', 'final']);

let styled = false;
function letterStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const href = new URL('../../css/letters.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

/** The letter as it may be shown: a sign/mark on its carrier (its `say`), else its glyph. */
export function shownGlyph(l) {
  if (!l) return '';
  return ON_CARRIER.has(l.type) ? (l.say || '') : (l.glyph || l.say || '');
}

/** A note that may name letters inside English: each Telugu run goes in through teNode. */
// S39 L10: a built or typed syllable in its parts: the first letter, what is joined to it, the vowel, the closing sign
const partsOf = te => {
  const [, first = '', joined = '', vowel = '', close = ''] = String(te || '').normalize('NFC')
    .match(/^([\u0c05-\u0c39\u0c58-\u0c5a])((?:\u0c4d[\u0c15-\u0c39])*)([\u0c3e-\u0c4c\u0c62\u0c63\u0c4d]?[\u0c55\u0c56]?)([\u0c00-\u0c03]*)/) || [];
  return { first, joined, vowel, close };
};
const CLOSE = { '\u0c02': 'the closing m sound', '\u0c03': 'the closing h sound' };

/** Why a built syllable is not the one that was asked, from the parts that really differ (never a part that is the same).
 *  Returns one sentence ("The letter is right; the closing m sound is missing."), or '' when nothing differs. */
export function buildWhy(want, built) {
  const w = partsOf(want), b = partsOf(built), off = [];
  const part = (key, name, extra) => {
    if (w[key] === b[key]) return;
    off.push(!b[key] ? `${name(w[key])} is missing` : !w[key] ? extra : null);
  };
  part('joined', () => 'the joined letter', 'no letter is joined to it');
  if (off.includes(null)) off.splice(0, 1, 'what joins it is different');
  // no sign is the built-in "a": a sound of its own, so it is another vowel and not a missing one
  if (w.vowel !== b.vowel) off.push(w.vowel === '\u0c4d' ? 'no vowel sound comes after it' : b.vowel === '\u0c4d' ? 'the vowel sound is missing' : 'the vowel sound is different');
  if (w.close !== b.close) {
    off.push(!b.close ? `${CLOSE[w.close] || 'the closing sound'} is missing`
      : !w.close ? `${(CLOSE[b.close] || 'the closing sound').replace('the', 'there is no')}` : 'the closing sound is different');
  }
  const list = off.length > 1 ? `${off.slice(0, -1).join(', ')} and ${off[off.length - 1]}` : off[0];
  if (w.first !== b.first) return `The first sound is a different letter${list ? `, and ${list}` : ''}.`;
  return list ? `The ${w.joined || b.joined ? 'first ' : ''}letter is right; ${list}.` : '';
}

export function noteNode(tag, cls, text) {
  const n = h(tag, { class: cls });
  for (const part of String(text || '').split(/([ఀ-౿‌‍]+)/)) {
    if (!part) continue;
    if (/[ఀ-౿]/.test(part)) n.append(teNode(part, { class: 'te-note' }));
    else n.append(document.createTextNode(part));
  }
  return n;
}

function carrierOf(l, fallback) {
  const say = String(l.say || '');
  const c = say.replace(String(l.glyph || ''), '');
  return c || fallback || '';
}

/** Glyph for a well: a sign shows the plain carrier (ink-2), an arrow, then the full syllable. */
export function letterGlyph(l, size = 'hero', carrier = '') {
  if (!l) return h('span');
  if (ON_CARRIER.has(l.type) && l.say) {
    const c = carrierOf(l, carrier);
    return h('span', { class: 'lw-glyph lw-on-carrier' },
      c ? teNode(c, { class: `te-${size} lw-carrier` }) : null,
      c ? h('span', { class: 'lw-arrow', 'aria-hidden': 'true', text: '→' }) : null,
      teNode(l.say, { class: `te-${size} lw-full` }));
  }
  return h('span', { class: 'lw-glyph' }, teNode(shownGlyph(l), { class: `te-${size}` }));
}

function well(l, cx, extra = '') {
  return h('div', { class: `lc-well ${extra}`.trim() },
    h('span', { class: 'lc-guide lc-guide-head', 'aria-hidden': 'true' }),
    h('span', { class: 'lc-guide lc-guide-base', 'aria-hidden': 'true' }),
    letterGlyph(l, 'hero', cx.carrier));
}

/** The letter card (DESIGN 7). opts.example false leaves the example out. */
export function letterCard(l, cx, opts = {}) {
  const ex = opts.example === false ? null : l.example;
  const exBlock = ex && ex.te
    ? h('div', { class: 'lc-example', 'data-example': '' },
        h('p', { class: 'caption', text: 'Example' }),
        h('div', { class: 'stack-row' },
          audioButtons(ex, cx, { label: 'Play the example', one: true }),
          h('div', { class: 'stack' },
            teNode(ex.te, { class: 'te-lg' }),
            ex.rom ? h('span', { class: 'rom rom-lg', text: ex.rom }) : null,
            ex.en ? h('p', { class: 'en', text: ex.en }) : null),
          confidenceMark(ex.confidence)))
    : null;
  return h('div', { class: 'letter-card', 'data-card': '', 'data-letter': l.id, 'data-type': l.type },
    well(l, cx),
    h('p', { class: 'lc-rom', text: l.rom || '' }),
    h('div', { class: 'lc-row' },
      audioButtons(l, cx, { label: 'Play the letter' }),
      opts.mark === false ? null : confidenceMark(l.confidence)),
    l.shape_note ? noteNode('p', 'lc-note', l.shape_note) : null,
    exBlock);
}

/** Another member of l's look-alike group that is already taught, or null. */
export function lookalikeOf(l, letters, taught) {
  if (!l || !l.confusable) return null;
  return (letters || []).find(o => o && o.id !== l.id && o.confusable === l.confusable && taught.has(o.id)) || null;
}

/**
 * The look-alike card (DESIGN 7): the taught letter, "≠", the new letter; its shape note under. S35 (UX-01): each
 * side is the finished syllable alone, no carrier or arrow, so two signs fit the narrowest phone.
 */
export function lookalikeCard(l, other, cx) {
  const side = (x, isNew) => h('div', { class: `la-side${isNew ? ' is-new' : ''}`, 'data-letter': x.id },
    isNew ? h('span', { class: 'la-tag', text: 'new' }) : null,
    h('div', { class: 'lc-well la-well' }, teNode(shownGlyph(x), { class: 'te-xl la-glyph' })),
    h('p', { class: 'lc-rom', text: x.rom || '' }),
    audioButtons(x, cx, { label: `Play ${x.rom || 'letter'}`, one: true }));
  return h('div', { class: 'lookalike', 'data-card': '', 'data-group': l.confusable },
    h('h3', { class: 'la-title', text: 'Easy to mix up' }),
    h('div', { class: 'la-wells' },
      side(other, false),
      h('span', { class: 'la-ne', 'aria-hidden': 'true', text: '≠' }),
      side(l, true)));   // the letter's note stands in its card just above: not said twice
}

function letterCtx(ctx) {
  const cx = makeCtx(ctx);
  const letters = Array.isArray(ctx.letters) ? ctx.letters : [];
  const byId = new Map(letters.map(l => [l.id, l]));
  cx.letterOf = id => (typeof ctx.letter === 'function' && ctx.letter(id)) || byId.get(id) || null;
  cx.allLetters = letters;
  cx.taughtLetters = cx.settings.reads ? new Set(letters.map(l => l.id)) : cx.taught;
  return cx;
}

// ---- letter_intro ---------------------------------------------------------------------------

function renderIntro(ex, el, onAnswer, cx) {
  const l = ex.letter || cx.letterOf(String((ex.itemIds || [])[0] || '').slice(2));
  const root = h('section', { class: 'ex ex-letter ex-letter-intro', 'data-type': 'letter_intro' });
  if (!l) { el.replaceChildren(root); return { showResult() {}, destroy() {} }; }
  const other = lookalikeOf(l, cx.allLetters, cx.taughtLetters);
  const cont = h('button', { type: 'button', class: 'btn btn-main ex-check ex-continue', text: 'Continue' });
  let done = false;
  cont.addEventListener('click', () => {
    if (done) return;
    done = true;
    onAnswer({ seen: true });
    if (typeof cx.onContinue === 'function') cx.onContinue({ seen: true });
  });
  // design 3 (round-2 #23): a vowel sign or a mark is not called a letter
  const head = ex.tricky ? 'A tricky one. Look again' : l.type === 'sign' ? 'New vowel sign' : l.type === 'mark' ? 'New mark' : 'New letter';
  // S38 V9: the mark about the letter stands in the title row, as on the new-word card
  root.append(h('div', { class: 'ex-head' }, title(head), confidenceMark(l.confidence)), letterCard(l, cx, { mark: false }));
  if (other) root.append(lookalikeCard(l, other, cx)); // S1: never append null (DOM writes "null")
  const bar = h('div', { class: 'ex-actions' }, cont);
  root.append(bar);
  el.replaceChildren(root);
  const endMore = other ? moreBelow(bar, root.querySelector('.lookalike')) : () => {};
  autoplay(l, cx);
  // Q3e minor 1: Enter anywhere outside a button continues (a focused Play button still plays).
  const onKey = e => {
    if (e.key === 'Enter' && !done && shortcutOk(e, root)) { e.preventDefault(); cont.click(); }
  };
  document.addEventListener('keydown', onKey);
  return { root, showResult() {}, destroy() { endMore(); document.removeEventListener('keydown', onKey); } };
}

// ---- letter_sound / letter_name --------------------------------------------------------------

function renderChoice(ex, el, onAnswer, cx) {
  const sound = ex.type === 'letter_sound';
  const target = cx.letterOf(sound ? ex.audio : String((ex.itemIds || [])[0] || '').slice(2));
  const root = h('section', { class: 'ex ex-letter ex-letter-choice', 'data-type': ex.type });
  if (ex.confusable) root.setAttribute('data-confusable', '');

  let chosen = -1, done = false;
  let prompt, pair = null;
  if (sound) {
    const hint = hasAudio(target) ? h('p', { class: 'en listen-hint', text: 'Listen' }) : null;
    pair = audioButtons(target, cx, { label: 'Play again', noneText: NO_AUDIO_HINT,
      onState: s => { if (hint) hint.hidden = s === 'fail'; },
      onSkip: () => { if (done) return; done = true; onAnswer({ skip: true }); } });
    prompt = h('div', { class: 'ex-prompt ex-prompt-listen lx-listen', 'data-card': '' }, pair, hint);
  } else {
    prompt = h('div', { class: 'ex-prompt lx-say', 'data-card': '' },
      h('div', { class: 'lc-well' }, teNode(ex.say || '', { class: 'te-hero' })));
  }

  const { bar, btn } = actionBar();
  const order = showOrder((ex.choices || []).length, ex.id, cx.retry, ex.answer);   // S32 rule 25
  const tiles = (ex.choices || []).map((c, i) => {
    const body = sound
      ? h('span', { class: 'choice-body lx-choice-te' }, teNode(String(c), { class: 'te-xl' }))
      : h('span', { class: 'choice-body en lx-choice-rom', text: String(c) });
    const t = h('button', { type: 'button', class: `choice ${sound ? 'choice-te' : 'choice-en'}`,
      role: 'radio', 'aria-checked': 'false', 'data-index': String(i) },
      h('span', { class: 'choice-key', 'aria-hidden': 'true', text: String(order.indexOf(i) + 1) }),
      body,
      h('span', { class: 'choice-mark', 'aria-hidden': 'true' }));
    t.addEventListener('click', () => select(i));
    return t;
  });
  const list = h('div', { class: `choices${sound ? ' lx-grid' : ''}`, role: 'radiogroup', 'aria-label': 'Choices' }, order.map(i => tiles[i]));

  function select(i) {
    if (done || i < 0 || i >= tiles.length) return;
    chosen = i;
    tiles.forEach((t, k) => { t.classList.toggle('is-selected', k === i); t.setAttribute('aria-checked', String(k === i)); });
    mark(order.indexOf(i));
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

  const heading = sound
    ? (ex.confusable ? 'These look alike. Which one did you hear?' : 'Which letter did you hear?')
    : 'How is this said?';
  root.append(title(heading), prompt, list, bar);
  el.replaceChildren(root);
  if (sound) autoplay(target, cx);

  return {
    root,
    showResult(result) {
      done = true;
      if (pair) { pair.noSkip = true; for (const b of (pair.msg || pair).querySelectorAll('.audio-skip')) b.remove(); }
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
      const extra = target ? [h('div', { class: 'lx-answer' }, letterGlyph(target, 'xl', cx.carrier),
        h('span', { class: 'rom rom-xl', text: target.rom || '' }),
        confidenceMark(target.confidence))] : [];
      showVerdict(root, { bar, btn }, result, cx, extra);
    },
    destroy() { offKeys(); document.removeEventListener('keydown', onEnter); },
  };
}

// ---- letter_build ------------------------------------------------------------------------------

/** The audio of a built answer, from letters.json; no letters file: no audio. */
async function syllableAudio(te) {
  try { return builtClip(await content.loadLetters(), te); } catch { return null; }
}

function renderBuild(ex, el, onAnswer, cx) {
  const root = h('section', { class: 'ex ex-letter ex-letter-build', 'data-type': 'letter_build' });
  const syl = ex.syllable || { te: ex.answer, rom: '', confidence: null };
  const holder = h('span', { class: 'lb-audio' }, audioButtons(null, cx));
  const hint = h('p', { class: 'en listen-hint', text: 'Listen, then build it: a letter, then its form' });
  const prompt = h('div', { class: 'ex-prompt ex-prompt-listen lb-prompt', 'data-card': '' }, holder, hint);
  let alive = true;
  let cons = null, done = false, picked = null, pair = null;
  // Q3c S1: the prompt is audio only (no text to read), so a clip that won't play offers Skip.
  const audioOnly = !(ex.prompt && (ex.prompt.te || ex.prompt.text));
  const onSkip = audioOnly ? () => { if (done) return; done = true; onAnswer({ skip: true }); } : undefined;
  syllableAudio((ex.prompt && ex.prompt.audio) || ex.answer).then(src => {
    if (!alive) return;
    // Q3e minor 2 / Q3f minor 3: no clip: one line, "No audio for this one yet", and no hint
    if (!src || !hasAudio(src)) hint.hidden = true;
    if (!src) {
      // Q3d m7: no clip at all ("No audio yet"): the same Skip as a clip that fails.
      if (done) return;
      pair = audioButtons(null, cx, { onSkip, noneText: NO_AUDIO_HINT });
      holder.replaceChildren(pair);
      return;
    }
    pair = audioButtons(src, cx, { label: 'Play again', onSkip, noneText: NO_AUDIO_HINT,
      onState: s => { hint.hidden = s === 'fail' || !hasAudio(src); } });
    if (done) pair.noSkip = true;
    holder.replaceChildren(pair);
    autoplay(src, cx);
  });

  const formsBox = h('div', { class: 'lb-forms', role: 'group', 'aria-label': 'Forms' });
  const consOrder = showOrder((ex.consonants || []).length, ex.id, cx.retry);   // S32 rule 25: new order on a retry
  const consBtns = consOrder.map(i => ex.consonants[i]).map(g => {
    const b = h('button', { type: 'button', class: 'tile lb-cons', 'data-glyph': g, 'aria-pressed': 'false' },
      teNode(g, { class: 'te-xl' }));
    b.addEventListener('click', () => pickCons(g));
    return b;
  });
  const consRow = h('div', { class: 'lb-row lb-cons-row', role: 'group', 'aria-label': 'Letters' }, consBtns);
  let formBtns = [];

  function pickCons(g) {
    if (done) return;
    cons = g;
    consBtns.forEach(b => { const on = b.dataset.glyph === g; b.classList.toggle('is-selected', on); b.setAttribute('aria-pressed', String(on)); });
    formBtns = ((ex.forms || {})[g] || []).map((f, i) => {
      const b = h('button', { type: 'button', class: 'tile lb-form', 'data-te': f.te, 'data-index': String(i) },
        teNode(f.te, { class: 'te-xl' }));
      b.addEventListener('click', () => pickForm(f, b));
      return b;
    });
    formsBox.replaceChildren(h('p', { class: 'caption', text: 'Now pick its form' }), h('div', { class: 'lb-row' },
      showOrder(formBtns.length, `${ex.id}:${g}`, cx.retry).map(i => formBtns[i])));
  }
  function pickForm(f, b) {
    if (done || cons === null) return;
    done = true;
    picked = b;
    b.classList.add('is-selected');
    onAnswer({ consonant: cons, syllable: f.te });
  }

  root.append(title('Build what you hear'), prompt,
    h('div', { class: 'board lb-board' }, h('p', { class: 'caption', text: 'Pick the letter' }), consRow, formsBox));
  el.replaceChildren(root);
  const bar = { bar: h('div', { class: 'ex-actions' }), btn: h('button', { type: 'button', hidden: true }) };
  root.append(bar.bar);

  return {
    root,
    showResult(result) {
      done = true;
      if (pair) { pair.noSkip = true; for (const b of (pair.msg || pair).querySelectorAll('.audio-skip')) b.remove(); }
      for (const b of [...consBtns, ...formBtns]) b.disabled = true;
      // S41 M3: both rows say what was picked and what is right, with the badge the choices have
      const want = String(ex.answer || '').normalize('NFC');
      const say = (b, state) => {
        b.classList.remove('is-selected');
        b.classList.add(state);
        b.append(h('span', { class: 'tile-mark', 'aria-hidden': 'true' }, icon(state === 'is-wrong' ? 'cross' : 'tick')));
      };
      const wantCons = String((ex.consonants || []).find(g => ((ex.forms || {})[g] || []).some(f => String(f.te).normalize('NFC') === want)) || '');
      if (picked) say(picked, result.correct ? 'is-right' : 'is-wrong');
      for (const b of consBtns) {
        const g = b.dataset.glyph;
        if (picked && g === cons) say(b, result.correct || g === wantCons ? 'is-right' : 'is-wrong');
        else if (!result.correct && g === wantCons) say(b, 'is-answer');
      }
      if (!result.correct) {
        for (const b of formBtns) if (b !== picked && String(b.dataset.te).normalize('NFC') === want) say(b, 'is-answer');
      }
      if (cx.verdict === false) { showVerdict(root, bar, result, cx); return; }   // S39 L3: the sheet gives the answer, once
      const box = h('div', { class: 'lb-result', 'data-card': '' },
        h('p', { class: 'caption', text: 'The syllable' }),
        h('div', { class: 'stack' }, teNode(syl.te || ex.answer || '', { class: 'te-xl' }),
          syl.rom ? h('span', { class: 'rom rom-xl lb-rom', text: syl.rom }) : null),
        confidenceMark(syl.confidence));
      root.insertBefore(box, bar.bar);
      showVerdict(root, bar, result, cx);
    },
    destroy() { alive = false; audio.stop(); },
  };
}

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  letterStyles();
  const cx = letterCtx(ctx);
  if (exercise.type === 'letter_intro') return renderIntro(exercise, el, onAnswer, cx);
  if (exercise.type === 'letter_build') return renderBuild(exercise, el, onAnswer, cx);
  return renderChoice(exercise, el, onAnswer, cx);
}

export { letterStyles };
