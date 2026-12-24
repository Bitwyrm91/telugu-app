// ex/situation.js: who you are speaking to decides the word (SPECS S32 "Situation step", LRN-13).
//   {type: 'situation', itemIds: [answer], who, ask, choices: [{te, rom, itemId}], answer: index, meaning?: true}
// The screen is the choice screen with its own question: "You are speaking to your partner's mother." /
// "Say yes." The caller grades it (picked index === answer) and words the reason with situationWhy.

import * as choice from './choice.js';
import { h, icon } from './common.js';

const sentence = s => {
  const t = String(s || '').trim();
  return t ? t[0].toUpperCase() + t.slice(1) + (/[.?!]$/.test(t) ? '' : '.') : '';
};

let shown = null;    // the step on the screen

export function render(exercise, el, onAnswer, ctx = {}) {
  shown = exercise;
  const prompt = h('div', { class: 'ex-prompt sit-prompt', 'data-card': '' },
    h('p', { class: 'sit-who' }, icon('polite'), h('span', { text: `You are speaking to ${exercise.who}.` })),
    h('p', { class: 'en en-prompt sit-ask', text: sentence(exercise.ask) }));
  return choice.render(exercise, el, onAnswer, ctx, { title: 'What do you say?', prompt });
}

// What a phrase means, without the note in brackets ("thank you (formal)" -> "thank you")
const bare = en => String(en || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}', ]/gu, ' ').replace(/\s+/g, ' ').trim();
const meanings = x => [x.en, ...(x.en_alt || [])].map(bare).filter(Boolean);
/** S39 L9: the picked phrase says what the right one says, or its first part ("okay" for "okay, good"). */
export function sameMeaning(picked, right) {
  const mine = new Set(meanings(picked));
  return meanings(right).some(en => mine.has(en) || mine.has(en.split(',')[0].trim()));
}

/**
 * Why a pick was wrong: the politeness, but only when both phrases mean the same and that is what differs.
 * picked, right: items ({register, en, en_alt}); returns 'polite' (too casual) | 'plain' (too formal) | null (it means
 * something else: the caller says what). A step marked `meaning` (its choices say different things) is always null.
 */
export function situationWhy(picked, right, exercise = shown) {
  if (exercise && exercise.meaning) return null;
  const formal = x => !!x && x.register === 'polite';
  if (!picked || !right || formal(picked) === formal(right) || !sameMeaning(picked, right)) return null;
  return formal(right) ? 'polite' : 'plain';
}
