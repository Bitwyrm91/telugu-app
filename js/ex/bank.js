// ex/bank.js: bank_te_en, bank_en_te, listen_bank (S4). Build the answer from word tiles;
// the answer is the list of placed words (English words, or Telugu token texts).

import {
  h, ensureStyles, makeCtx, tePrompt, enPrompt, listenPrompt, title, actionBar, showVerdict,
  correctAnswer, infoRow, autoplay, shortcutOk,
} from './common.js';
import { bankWhy, nextWanted } from '../grade.js';
import { tileBoard } from './board.js';
import { loadWriteWords, tileSound } from '../content.js';

const TITLES = {
  bank_te_en: 'Build this in English',
  bank_en_te: 'Build this in Telugu',
  listen_bank: 'Build what you hear',
};

/** S43 X1: the clip of a word tile: the item's, else the one the writing words have for a word only sentences say, or a name's. */
async function wordClip(te, ctx) {
  const it = typeof ctx.byTe === 'function' ? ctx.byTe(te) : null;
  if (it && it.audio) return it;
  const bare = x => String(x || '').normalize('NFC').replace(/[\s.,!?]+$/, ''), key = bare(te);
  const doc = await loadWriteWords().catch(() => null);
  const w = ((doc && doc.words) || []).find(x => x.audio && bare(x.text) === key);
  return w ? { id: w.id, te: w.text, audio: w.audio } : (await tileSound(key)) || it;
}

export function render(exercise, el, onAnswer, ctx = {}) {
  ensureStyles();
  const cx = makeCtx(ctx);
  const ex = exercise;
  const root = h('section', { class: 'ex ex-bank', 'data-type': ex.type });

  let prompt;
  if (ex.type === 'bank_te_en') prompt = tePrompt(ex.prompt, cx);
  else if (ex.type === 'bank_en_te') prompt = enPrompt(ex.prompt, { cx,   // S26 rules 1, 6
    answer: (ex.accept || []).map(o => (Array.isArray(o) ? o.map(t => (t && t.te) ?? t).join(' ') : String(o))) });

  const english = ex.type === 'bank_te_en';
  // design 2 (round-1 S11): a word capitalised only because it starts the sentence shows in lower case on its
  // tile, so the capital does not give the first word away. Display only: the tile's value (graded) is unchanged.
  // Kept as written: "I" and "I'm"..., and a word that is capitalised anywhere but first (a name).
  const accEn = (ex.accept || []).map(a => String(Array.isArray(a) ? a.join(' ') : a).replace(/\(.*?\)/g, ' ').split(/\s+/).filter(Boolean).map(w => w.replace(/[.,!?]+$/, '')));
  const firstOnly = w => /^[A-Z][a-z'’]+$/.test(w) && !/^I(?:['’]|$)/.test(w)
    && accEn.some(ws => ws[0] === w) && !accEn.some(ws => ws.slice(1).includes(w));
  const shown = w => (firstOnly(w) ? w[0].toLowerCase() + w.slice(1) : w);
  const tiles = (ex.bank || []).map(b => english
    ? { kind: 'en', text: shown(String(b)), value: String(b) }
    : { kind: 'te', w: b, value: b.te });

  let done = false;
  if (ex.type === 'listen_bank') prompt = listenPrompt(ex.audio, cx, { onSkip: () => { if (done) return; done = true; onAnswer({ skip: true }); } });
  const { bar, btn } = actionBar();
  const board = tileBoard(tiles, { cx, id: (ex.itemIds || [])[0], key: ex.id, hush: ex.type === 'listen_bank',
    clip: english ? null : w => wordClip(w.te, ctx), onChange: vals => { btn.disabled = done || vals.length === 0; } });

  function submit() {
    if (done) return;
    const vals = board.values();
    if (!vals.length) return;
    done = true;
    btn.disabled = true;
    onAnswer(vals);
  }
  btn.addEventListener('click', submit);
  const onEnter = e => {
    if (e.key === 'Enter' && !done && board.values().length && shortcutOk(e, root)) { e.preventDefault(); submit(); }
  };
  document.addEventListener('keydown', onEnter);

  root.append(title(TITLES[ex.type] || 'Build the answer'), prompt,
    h('div', { class: 'board' }, board.line, board.bank), board.msg, bar);
  el.replaceChildren(root);
  if (ex.type === 'listen_bank') autoplay(cx.item(ex.audio), cx);

  return {
    root,
    showResult(result) {
      done = true;
      const st = result.skipped ? '' : result.close ? 'close' : result.correct ? 'right' : 'wrong';
      // S26 rule 2: a wrong order marks only the tiles that are out of place or not in the sentence
      // S42 R3: nothing off but a word left out: no tile is marked, the place is
      const vals = board.values(), next = st === 'wrong' ? nextWanted(vals, ex.accept || [], { english, tiles: board.offered }) : null;
      board.lock(st, st !== 'wrong' ? null : next && next.skipped ? vals.map(() => false) : bankWhy(vals, ex.accept || [], english).marks,
        next && next.skipped ? next.at : -1);
      if (prompt.reveal) prompt.reveal();
      const it = cx.item(ex.itemIds && ex.itemIds[0]);
      const extra = [];
      if (!result.correct || result.close) {
        if (english) {
          extra.push(h('div', { class: 'ex-answer' }, h('p', { class: 'caption', text: 'Correct answer' }),
            h('p', { class: 'en en-lg', text: String(result.expected || (ex.accept || [])[0] || '') })));
        } else {
          extra.push(correctAnswer(it, cx)); // S2: the item's own sentence, never a te_alt
        }
      }
      if (result.message === 'spaces') extra.push(infoRow('Check the spaces'));
      showVerdict(root, { bar, btn }, result, cx, extra);
    },
    destroy() { board.destroy(); document.removeEventListener('keydown', onEnter); },
  };
}
