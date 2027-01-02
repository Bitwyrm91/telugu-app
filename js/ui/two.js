// ui/two.js: "Which of the two?" (S42 T5), from Practice. A run of 10: one letter is heard, two that sound alike to choose
// from; then which one it was, with both to play. The letters' own clips only. Nothing is saved: no card, count or streak.
//
//   pairsOf(letters, seen) -> [[a, b]]      two met letters the ear mixes up, both with a clip
//   runOf(pairs, rng) -> [{pair, target}]   10 questions, not the same pair twice running where there are two pairs

import * as store from '../store.js';
import * as content from '../content.js';
import { soundPartners } from '../exgen.js';
import { h, icon, ensureStyles, makeCtx, audioButtons, hasAudio, soundOn, autoplay, numberKeys } from '../ex/common.js';
import { teNode } from './te.js';
import { compareButton } from './compare-button.js';   // S46 A
import { kolamMargin } from './kolam.js';
import { endArt, endFacts } from './end-art.js';

export const RUN = 10;

function styles() {
  ensureStyles();
  for (const name of ['lesson', 'letters']) addSheet(new URL(`../../css/${name}.css`, import.meta.url).href);
}
function addSheet(href) {
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) return;
  document.head.append(h('link', { rel: 'stylesheet', href }));
}

/** Letters met: a finished letter lesson, or a card. */
export function metLetters(progress, cards) {
  const seen = Object.entries((progress && progress.letters) || {}).filter(([, v]) => v && v.seen).map(([k]) => k);
  return new Set([...seen, ...Object.keys(cards || {}).filter(k => k.startsWith('L:')).map(k => k.slice(2))]);
}

export function pairsOf(letters, seen) {
  const met = (letters || []).filter(l => seen.has(l.id) && hasAudio(l));
  return met.flatMap((a, i) => soundPartners(a, met.slice(i + 1)).map(b => [a, b]));
}

export function runOf(pairs, rng = Math.random, n = RUN) {
  const out = [];
  let bag = [], before = null;
  while (pairs.length && out.length < n) {
    if (!bag.length) bag = pairs.slice();
    let k = Math.floor(rng() * bag.length);
    if (bag[k] === before && pairs.length > 1) {
      if (bag.length === 1) bag = pairs.slice();
      k = bag.findIndex(p => p !== before);
    }
    const pair = before = bag.splice(k, 1)[0];
    out.push({ pair: rng() < 0.5 ? pair : [pair[1], pair[0]], target: pair[rng() < 0.5 ? 0 : 1] });
  }
  return out;
}

const shown = l => (['sign', 'mark', 'final'].includes(l.type) ? l.say : l.glyph);

export async function render(el) {
  styles();
  const page = h('section', { class: 'lesson two', 'data-two': '' });   // the lesson's own bar, panel and foot
  el.replaceChildren(page);
  const L = await content.loadLetters();
  const pairs = pairsOf(L.letters, metLetters(store.get('progress'), store.get('cards')));
  const cx = makeCtx({});
  const fill = h('span', { class: 'lp-fill' });
  const stepText = h('span', { class: 'visually-hidden' });
  const close = h('a', { class: 'icon-btn two-close', href: '#/practice', 'aria-label': 'Leave' }, icon('cross'));
  const body = h('div', { class: 'ex two-body' });
  const stage = h('div', { class: 'lesson-stage' }, body);
  page.append(h('h1', { class: 'visually-hidden', text: 'Which of the two?' }),
    h('header', { class: 'lesson-top' }, close, h('div', { class: 'lesson-progress' }, h('span', { class: 'lp-track', 'aria-hidden': 'true' }, fill), stepText)),
    stage, ...kolamMargin());

  let off = () => {};
  const focus = node => requestAnimationFrame(() => { if (node.isConnected) node.focus({ preventScroll: true }); });
  const bar = (n, of) => { fill.style.width = `${(100 * n) / of}%`; stepText.textContent = `${n} of ${of} done`; };

  if (!pairs.length) {
    body.append(h('p', { text: 'This opens when you have met two letters that sound alike.' }),
      h('a', { class: 'btn btn-main', href: '#/letters', text: 'Go to Letters' }));
    return () => {};
  }

  const both = (l, glyph = false) => h('div', { class: 'two-both', 'data-letter': l.id },
    audioButtons(l, cx, { one: true, label: `Play ${l.rom}` }), glyph ? teNode(shown(l), { class: 'te-md' }) : null, h('span', { class: 'rom', text: l.rom }));

  function begin() {
    const run = runOf(pairs);
    page.dataset.part = 'ask';
    stage.replaceChildren(body);
    let right = 0;
    const missed = new Map();   // the pairs to hear again at the end

    function ask(k) {
      off();
      bar(k, run.length);
      const { pair, target } = run[k];
      let done = false;
      const title = h('h2', { class: 'ex-title', tabindex: '-1', text: 'Which of the two?' });
      const name = h('p', { class: 'two-name', hidden: true }, 'Find ', h('span', { class: 'rom', text: target.rom }));   // no sound: by its name
      const sound = soundOn(cx) ? audioButtons(target, cx, { label: 'Play again', onState: s => { if (s === 'fail' && !done) name.hidden = false; } }) : null;
      if (!sound) name.hidden = false;
      const status = h('p', { class: 'two-said', role: 'status' });
      const tiles = pair.map((l, i) => {
        const b = h('button', { type: 'button', class: 'choice choice-te two-choice', 'data-letter': l.id },
          h('span', { class: 'choice-key', 'aria-hidden': 'true', text: String(i + 1) }),
          h('span', { class: 'choice-body lx-choice-te' }, teNode(shown(l), { class: 'te-xl' })),
          h('span', { class: 'choice-mark', 'aria-hidden': 'true' }));
        b.addEventListener('click', () => answer(i));
        return b;
      });
      const after = h('div', { class: 'two-after' });
      const next = h('button', { type: 'button', class: 'btn btn-main two-next', disabled: true, text: k + 1 < run.length ? 'Next' : 'See how it went' });
      next.addEventListener('click', () => (k + 1 < run.length ? ask(k + 1) : end()));

      function answer(i) {
        if (done || !pair[i]) return;
        done = true;
        const ok = pair[i] === target;
        if (ok) right++; else missed.set(pair.map(l => l.id).sort().join(' '), pair);
        tiles.forEach((t, j) => {
          t.disabled = true;
          const good = pair[j] === target;
          if (j === i) t.classList.add(ok ? 'is-right' : 'is-wrong'); else if (good) t.classList.add('is-answer');
          if (j === i || good) t.querySelector('.choice-mark').append(icon(good ? 'tick' : 'cross'));
        });
        name.hidden = true;
        status.replaceChildren(ok ? 'Yes, it was ' : 'Not this one. It was ', h('span', { class: 'rom', text: target.rom }), '.');
        after.replaceChildren(...pair.map(l => both(l)), ...[compareButton(...pair, cx)].filter(Boolean));   // S46 A: never before the answer
        bar(k + 1, run.length);
        next.disabled = false;
        focus(next);
      }

      body.replaceChildren(title, h('div', { class: 'ex-prompt ex-prompt-listen two-prompt', 'data-card': '' }, sound, name),
        h('div', { class: 'two-choices lx-grid', role: 'group', 'aria-label': 'Choices' }, tiles), status, after, h('div', { class: 'ex-actions' }, next));
      off = numberKeys(i => answer(i), page);
      focus(title);
      if (sound) autoplay(target, cx);
    }

    function end() {
      off();
      const clean = right === run.length, weak = right < run.length * 0.6;   // S46 B: what went right comes first
      const h2 = h('h2', { class: 'screen-title sum-title', tabindex: '-1',
        text: clean ? 'Nothing missed' : weak ? (right ? `${right} answer${right === 1 ? '' : 's'} right` : 'You heard them all') : 'This round is done' });
      const again = h('button', { type: 'button', class: 'btn btn-quiet two-again', text: 'Again' });
      again.addEventListener('click', begin);
      const list = [...missed.values()].slice(0, 3);
      page.dataset.part = 'end';
      stage.replaceChildren(h('div', { class: 'lesson-summary two-end' },
        h('header', { class: 'sum-head' }, h2, weak ? h('p', { class: 'sum-round', text: `${right ? 'The others are' : 'They are'} worth one more round.` }) : null, endArt({ share: { right, of: run.length, clean } })),
        endFacts([['sum-fraction', `${right} of ${run.length} right`]]),
        list.length ? h('div', { class: 'sum-hero two-missed', 'data-card': '' }, h('h3', { text: list.length > 1 ? 'Hear these pairs again' : 'Hear this pair again' }),
          list.map(p => h('div', { class: 'two-after' }, p.map(l => both(l, true))))) : null,
        h('p', { class: 'caption', text: 'Ear practice only. Your reviews stay as they are.' }),
        h('div', { class: 'sum-actions' }, h('a', { class: 'btn btn-main two-done', href: '#/practice', text: 'Done' }), again)));
      focus(h2);
    }

    ask(0);
  }

  begin();
  return () => { off(); };
}
