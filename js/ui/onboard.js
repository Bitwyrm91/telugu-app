// ui/onboard.js: the first open, two screens (task E10; SPECS S10 "Onboarding", S35 UX-13; S3 `settings`).
//
//   render(el, route) -> cleanup
// 1. Why: "Learn to talk with your partner's family.", and one phrase to play.
// 2. "Can you already read Telugu?"  yes -> reads = true, rom = 'off'; no -> reads = false, rom = 'auto'.
//    "Start learning" sets settings.onboarded = true and opens lesson 1 (or the address first asked for).
// The daily goal keeps its default (Settings changes it); the sound marks are on the Letters screen.
// Each answer is stored the moment it is given. main.js sends a first run here while
// settings.onboarded is false; someone who has already been through it goes to Learn instead.
// The step and the answer are kept in sessionStorage, so a reload returns to the same step.
// Telugu goes in only through teNode; romanization only from the compiled content.

import * as store from '../store.js';
import * as content from '../content.js';
import * as audio from '../audio.js';
import * as router from '../router.js';
import { teNode, brandMark } from './te.js';
import { h, ensureStyles, icon, audioMsg } from '../ex/common.js';
import { wholeCx, tapPlay, playIcons, sheetReady } from './one-play.js';
import { welcomeOffer } from './data-views.js';

// Drawn only once its stylesheets have loaded, so no control is ever shown or measured unstyled.
function styles() {
  ensureStyles();
  return Promise.all([sheetReady('ex.css'), sheetReady('onboard.css')]);
}

const STEPS = 2;
const HELLO = 'u01.namaskaram';      // the first phrase of the course
const FIRST = '#/lesson/u01.l1';

function save(patch) {
  store.set('settings', { ...store.get('settings'), ...patch });
}

function choice({ value, label, sub, selected, onPick }) {
  const btn = h('button', { type: 'button', class: 'ob-choice', 'data-value': String(value),
    'aria-pressed': selected ? 'true' : 'false' },
  h('span', { class: 'ob-radio', 'aria-hidden': 'true' }),
  h('span', { class: 'ob-choice-text' },
    h('span', { class: 'ob-choice-label', text: label }),
    sub ? h('span', { class: 'ob-choice-sub', text: sub }) : null),
  icon('tick', 'ob-choice-tick'));
  btn.addEventListener('click', () => onPick(value, btn));
  return btn;
}

function markChoices(list, btn) {
  for (const b of list.querySelectorAll('.ob-choice')) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
}

const KEEP = 'telugu.onboard';
function kept() {
  try { const v = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
function keep(v) {
  try { if (v) sessionStorage.setItem(KEEP, JSON.stringify(v)); else sessionStorage.removeItem(KEEP); } catch { /* storage blocked */ }
}

export async function render(el) {
  // finished lessons with no `onboarded` mark (an old or imported store) count as been through it too
  const did = Object.values((store.get('progress') || {}).lessons || {}).some(l => l && l.done);
  if (did) save({ onboarded: true });
  if (did || (store.get('settings') || {}).onboarded) { router.go('#/'); return undefined; }
  await styles();
  let step = 1;
  const was = kept();
  const root = h('section', { class: 'ob', 'aria-labelledby': 'ob-title' });
  el.replaceChildren(root);
  el.__onboard = { step: () => step };

  // the one phrase; no unit yet (offline, first open): the screen is drawn without it
  let hello = null;
  try { hello = ((await content.loadUnit(HELLO.split('.')[0])).items || []).find(it => it.id === HELLO) || null; } catch { hello = null; }

  function frame(title, body, actions) {
    const dots = h('div', { class: 'ob-dots', 'aria-hidden': 'true' },
      ...Array.from({ length: STEPS }, (_, i) => h('span', { class: 'ob-dot', 'data-on': i < step ? 'true' : 'false' })));
    const top = h('div', { class: 'ob-top' },
      step > 1
        ? h('button', { type: 'button', class: 'ob-back', 'aria-label': 'Back', onclick: () => show(step - 1) }, icon('back'))
        : h('span', { class: 'ob-back-space' }),
      dots,
      h('span', { class: 'ob-count', text: `${step} of ${STEPS}` }));
    root.replaceChildren(...[top,
      h('h1', { class: 'screen-title ob-title', id: 'ob-title', tabindex: '-1', text: title }),
      body,
      h('div', { class: 'ob-actions' }, ...actions)].filter(Boolean));
    root.dataset.step = String(step);
    // After a step change, focus the new title so a screen reader starts there.
    // Q3d m5: step 1 too (on arrival focus was left on BODY); the screen may not be attached yet.
    const t = root.querySelector('.ob-title');
    const focusTitle = () => { try { t.focus({ preventScroll: true }); } catch { /* old browser */ } };
    if (moved) focusTitle();
    else setTimeout(() => {
      const a = document.activeElement;
      if (t.isConnected && (!a || a === document.body)) focusTitle();
    }, 0);
    window.scrollTo(0, 0);
  }

  function next() {
    const b = h('button', { type: 'button', class: 'btn btn-main ob-next', text: 'Continue' });
    b.addEventListener('click', () => show(step + 1));
    return b;
  }

  // ---- 1: why, and one phrase to hear ----
  function screen1() {
    const body = h('div', { class: 'ob-body' });
    if (hello) {
      const cx = wholeCx();
      const msg = audioMsg();
      const b = h('button', { type: 'button', class: 'ob-hear', 'data-card': '', 'data-item': hello.id },
        h('span', { class: 'ob-hear-icon', 'aria-hidden': 'true' }, ...playIcons()),
        h('span', { class: 'ob-stack' },
          teNode(hello.te, { class: 'ob-te' }),
          h('span', { class: 'rom ob-rom', text: hello.rom }),
          h('span', { class: 'ob-en', text: hello.en })),
        h('span', { class: 'visually-hidden', text: '. Tap to hear it' }));
      b.addEventListener('click', () => tapPlay(b, hello, cx, { onOk: msg.ok, onFail: () => msg.fail() }));
      body.append(h('p', { class: 'ob-p', text: 'Start with hello. Tap to hear it.' }), b, msg);
    }
    frame('Learn to talk with your partner’s family.', body, [next()]);
    root.querySelector('.ob-title').before(brandMark('ob-brand'));   // design 3 #10
    // S37: an empty phone that still holds a copy of earlier progress offers it; null otherwise
    welcomeOffer().then(x => { if (x && body.isConnected) body.append(x); }).catch(() => {});
  }

  // ---- 2: can you read? ----
  function screen2() {
    const s = store.get('settings');
    const answered = step2Answered;
    const list = h('div', { class: 'ob-choices', role: 'group', 'aria-labelledby': 'ob-title' });
    const go = h('button', { type: 'button', class: 'btn btn-main ob-finish', text: 'Start learning' });
    go.disabled = !answered;
    go.addEventListener('click', () => {
      save({ onboarded: true });
      keep(null);
      // A deep link opened on a first run (main.js) goes on to where it pointed; otherwise lesson 1.
      let after = null;
      try { after = sessionStorage.getItem('telugu.after-onboard'); sessionStorage.removeItem('telugu.after-onboard'); } catch { /* storage blocked */ }
      const at = after ? router.parse(after) : null;
      router.go(at && !['home', 'onboard'].includes(at.name) ? after : FIRST);
    });
    const pick = (yes, btn) => {
      step2Answered = true;
      keep({ step, a2: true });
      save(yes ? { reads: true, rom: 'off' } : { reads: false, rom: 'auto' });
      markChoices(list, btn);
      go.disabled = false;
    };
    list.append(
      choice({ value: 'yes', label: 'Yes, I can read it', sub: 'Lessons show Telugu script only. Some notes still spell a word in Latin letters.',
        selected: answered && s.reads, onPick: () => pick(true, list.children[0]) }),
      choice({ value: 'no', label: 'No, not yet', sub: 'You learn the letters as you go.',
        selected: answered && !s.reads, onPick: () => pick(false, list.children[1]) }));
    frame('Can you already read Telugu?', h('div', { class: 'ob-body' }, list), [go]);
  }
  let step2Answered = false;

  let moved = false;
  function show(n) {
    moved = n !== step || moved;
    audio.stop();
    step = Math.max(1, Math.min(STEPS, n));
    keep({ step, a2: step2Answered });
    [screen1, screen2][step - 1]();
  }

  // A reload returns to its step with the answer given (an older app kept steps 3 and 4: both are step 2 now).
  if (was) {
    step2Answered = !!was.a2;
    const n = Number(was.step);
    step = Number.isInteger(n) ? Math.max(1, Math.min(STEPS, n)) : 1;
  }
  show(step);
  return () => { audio.stop(); delete el.__onboard; };
}
