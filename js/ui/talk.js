// ui/talk.js: conversations (SPECS S23). #/talk lists them by unit; #/talk/<id> runs one:
// 1 Listen, 2 Your turn, 3 Swap roles, 4 Summary. No resume (leaving starts over).
// The only thing written to the store is progress.talk[<id>] (talk.js record), on the summary.

import * as store from '../store.js';
import * as audio from '../audio.js';
import * as router from '../router.js';
import { loadIndex, loadUnit } from '../content.js';
import { h, icon, ensureStyles, makeCtx, teWords, revealRom, audioMsg, hasAudio, confidenceLabel } from '../ex/common.js';
import { rowState, choiceOrder, picksPerRun, record } from '../talk.js';
import { brandMark } from './te.js';

const CSS = ['../../css/lesson.css', '../../css/talk.css'];
function styles() {
  ensureStyles();
  if (typeof document === 'undefined') return;
  for (const rel of CSS) {
    const href = new URL(rel, import.meta.url).href;
    if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const LOW_NOTE = 'Built from lines you have learnt. A native speaker has not checked the exchange yet.';

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const MORE = {
  lock: `<rect x="5" y="11" width="14" height="9" rx="2" ${S}/><path d="M8 11V8a4 4 0 0 1 8 0v3" ${S}/>`,
  close: `<path d="M6 6l12 12M18 6L6 18" ${S}/>`,
  chevron: `<path d="M9 5l7 7-7 7" ${S}/>`,
  swap: `<path d="M7 7h11l-3-3M17 17H6l3 3" ${S}/>`,
};
function icon2(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = MORE[name] || '';
  return s;
}

export async function render(el, route) {
  styles();
  if (route && route.name === 'talkRun') return runScreen(el, route.params.id);
  return listScreen(el);
}

// ---------------------------------------------------------------- #/talk
async function listScreen(el) {
  const page = h('section', { class: 'talk-list', 'data-talk-list': '' });
  el.replaceChildren(page);
  let index;
  try { index = await loadIndex(); } catch { index = null; }
  const title = h('h1', { class: 'screen-title', text: 'Talk' });
  if (!index) {
    // a11y phase 4: announced, with a way out (as Review and Stats)
    page.append(title, h('div', { class: 'state-error', role: 'alert' }, h('p', { text: 'The conversations could not load. Check your connection and try again.' }),
      h('a', { class: 'btn btn-quiet', href: '#/', text: 'Go to Learn' })));
    return () => {};
  }
  const units = (index.units || []).filter(u => Array.isArray(u.dialogues) && u.dialogues.length);
  page.append(title, h('p', { class: 'talk-intro', text: 'Short conversations built from lines you have learnt. Listen first, then take a part.' }));
  if (!units.length) {
    page.append(h('div', { class: 'state-empty' }, h('p', { text: 'No conversations yet. They open as you finish lessons.' })));
    return () => {};
  }
  const progress = store.get('progress') || {};
  for (const u of units) {
    let full = null;
    try { full = await loadUnit(u.id); } catch { full = null; }
    const setting = id => ((full && full.dialogues) || []).find(d => d.id === id)?.setting || '';
    const lessonTitle = id => (u.lessons || []).find(l => l.id === id)?.title || '';
    const list = h('ul', { class: 'talk-rows', role: 'list' });
    for (const d of u.dialogues) {
      const st = rowState(d, progress, lessonTitle(d.after));
      const text = h('span', { class: 'talk-row-text' },
        h('span', { class: 'talk-row-title', text: d.title }),
        setting(d.id) ? h('span', { class: 'talk-row-setting', text: setting(d.id) }) : null,
        h('span', { class: 'talk-row-state', 'data-state': st.locked ? 'locked' : st.rec && st.rec.done ? 'done' : 'new', text: st.text }));
      const row = st.locked
        ? h('div', { class: 'talk-row', 'data-locked': '', 'data-talk-row': d.id }, h('span', { class: 'talk-row-icon is-locked' }, icon2('lock')), text)
        : h('a', { class: 'talk-row', href: `#/talk/${encodeURIComponent(d.id)}`, 'data-talk-row': d.id },
          h('span', { class: 'talk-row-icon' }, icon('bubbles')), text, h('span', { class: 'talk-row-go' }, icon2('chevron')));
      list.append(h('li', {}, row));
    }
    page.append(h('section', { class: 'talk-unit', 'aria-label': u.title },
      h('h2', { class: 'talk-unit-title', text: u.title }), list));
  }
  return () => {};
}

// ---------------------------------------------------------------- #/talk/<id>
async function runScreen(el, id) {
  let gen = 0;               // bumped on leave/restart: a pending async step stops
  const page = h('section', { class: 'talk-run', 'data-talk-run': id });
  el.replaceChildren(page);
  const fail = msg => {
    page.replaceChildren(h('a', { class: 'btn btn-quiet', href: '#/talk', text: 'All conversations' }),
      h('h1', { class: 'screen-title', text: 'Conversation' }), h('div', { class: 'state-empty' }, h('p', { text: msg })));
  };
  let index, unit, d;
  try {
    index = await loadIndex();
    const u = (index.units || []).find(x => (x.dialogues || []).some(y => y.id === id));
    unit = u ? await loadUnit(u.id) : null;
    d = unit ? (unit.dialogues || []).find(x => x.id === id) : null;
  } catch { d = null; }
  if (!d) { fail('That conversation is not in the app.'); return () => {}; }
  const urow = index.units.find(x => x.id === unit.id);
  const lessonTitle = (urow.lessons || []).find(l => l.id === d.after)?.title || '';
  const st = rowState(d, store.get('progress') || {}, lessonTitle);
  if (st.locked) { fail(st.reason + '.'); return () => {}; }

  // S23 rule 3: lines may be items of an earlier unit, so resolve ids from every unit up to this one (index order)
  const items = new Map();
  for (const u of index.units.slice(0, index.units.indexOf(urow))) {
    let earlier = null;
    try { earlier = await loadUnit(u.id); } catch { earlier = null; }
    for (const it of (earlier && earlier.items) || []) items.set(it.id, it);
  }
  for (const it of unit.items || []) items.set(it.id, it);
  if (!d.lines.every(ln => items.has(ln.item) && (ln.wrong || []).every(w => items.has(w)))) {
    fail('This conversation could not load. Check your connection and try again.');
    return () => {};
  }
  const cx = makeCtx({ item: x => items.get(x) || null });
  const item = x => items.get(x);
  const name = who => d.speakers[who].name;
  // design 2 #10: in "Your turn" and "Swap roles" the learner's own lines say "You" and the other side keeps
  // its name; a side whose name is "You" but is not the learner's now is "Partner"
  let curMe = null;
  const label = who => (!curMe ? name(who) : who === curMe ? 'You' : /^you$/i.test(String(name(who)).trim()) ? 'Partner' : name(who));
  const other = d.you === 'a' ? 'b' : 'a';
  const of = picksPerRun(d);

  // top bar
  const fill = h('span', { class: 'lp-fill' });
  const stepText = h('span', { class: 'visually-hidden lp-text' });
  const closeBtn = h('button', { type: 'button', class: 'icon-btn talk-close', 'aria-label': 'Leave conversation' }, icon2('close'));
  closeBtn.addEventListener('click', () => router.go('#/talk'));
  const top = h('header', { class: 'lesson-top talk-top' }, closeBtn,
    h('div', { class: 'lesson-progress' }, h('span', { class: 'lp-track', 'aria-hidden': 'true' }, fill), stepText));
  const body = h('div', { class: 'talk-body' });
  page.replaceChildren(h('h1', { class: 'visually-hidden', text: d.title }), top, body);

  let picked = 0, right = 0, runs = 0;
  const total = 1 + of;
  const progress = done => {
    const n = Math.min(done, total);
    fill.style.width = `${Math.round((n / total) * 100)}%`;
    stepText.textContent = `${n} of ${total}`;
  };

  const scrollTo = node => {
    try { node.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); } catch { /* old browser */ }
  };

  // One chat bubble. opts.en: 'show' | 'hide' (behind "Show meaning").
  function bubble(line, opts = {}) {
    const it = item(line.item);
    const side = line.who === 'a' ? 'left' : 'right';
    const msg = audioMsg();
    const replay = h('button', { type: 'button', class: 'audio-btn talk-replay', 'aria-label': `Play again: ${label(line.who)}` }, icon('play'));
    const en = h('p', { class: 'en talk-en', text: it.en });
    let meaning = null;
    if (opts.en === 'hide') {
      en.hidden = true;
      meaning = h('button', { type: 'button', class: 'btn btn-quiet talk-meaning', text: 'Show meaning' });
      meaning.addEventListener('click', () => { en.hidden = false; meaning.remove(); en.setAttribute('tabindex', '-1'); en.focus({ preventScroll: true }); });
    }
    const words = teWords(it, cx, 'md');
    const box = h('div', { class: 'talk-bubble', 'data-card': '' },
      h('p', { class: 'talk-name', text: label(line.who) }),
      h('div', { class: 'talk-te' }, words),
      en, meaning, replay);
    const li = h('li', { class: 'talk-line', 'data-side': side, 'data-who': line.who, 'data-item': line.item }, box, msg);
    const playIt = () => playLine(line, li, msg);
    replay.addEventListener('click', () => { playIt(); });
    li.play = playIt;
    return li;
  }

  // Plays a line's clip in its speaker's voice. Resolves 'ok' | 'fail' | 'stopped'.
  async function playLine(line, li, msg) {
    const it = item(line.item);
    const btn = li.querySelector('.talk-replay');
    if (!hasAudio(it)) { msg.fail(); li.dataset.audio = 'failed'; return 'fail'; }
    btn.setAttribute('data-playing', '');
    try {
      const v = await audio.play(it, { voice: d.speakers[line.who].voice, slow: !!line.slow });
      btn.removeAttribute('data-playing');
      if (v === true) { msg.ok(); li.dataset.audio = 'played'; return 'ok'; }
      return 'stopped';
    } catch {
      btn.removeAttribute('data-playing');
      msg.fail();
      li.dataset.audio = 'failed';
      return 'fail';
    }
  }

  function heading(text, sub) {
    const h2 = h('h2', { class: 'talk-part', tabindex: '-1', text });
    return [h2, sub ? h('p', { class: 'talk-sub', text: sub }) : null];
  }

  // ---- part 1: listen
  function listen() {
    curMe = null;
    gen++;
    audio.stop();
    picked = 0; right = 0;
    progress(0);
    const conf = d.confidence === 'low'
      ? h('div', { class: 'talk-conf' }, confidenceLabel('low', null, { help: LOW_NOTE }))   // design 2 #6
      : null;
    const people = h('p', { class: 'talk-people' },
      h('span', { class: 'talk-who', 'data-side': 'left', text: name('a') }), ' and ',
      h('span', { class: 'talk-who', 'data-side': 'right', text: name('b') }));
    const log = h('ol', { class: 'talk-log', 'aria-label': 'Conversation' });
    const play = h('button', { type: 'button', class: 'btn btn-main talk-play' }, icon('play'), h('span', { text: 'Play conversation' }));
    const next = h('button', { type: 'button', class: 'btn btn-main talk-next', disabled: true, text: 'Your turn' });
    const skip = h('button', { type: 'button', class: 'btn btn-quiet talk-skip', text: 'Skip listening' });
    const [h2] = heading('Listen', null);
    body.replaceChildren(h('div', { class: 'talk-head' },
      h('p', { class: 'talk-title', text: d.title }), h2, h('p', { class: 'talk-setting', text: d.setting }), people, conf),
    play, log, h('div', { class: 'talk-actions' }, next, skip));
    const heard = new Set();
    play.addEventListener('click', async () => {
      gen++;
      const me = gen;
      play.disabled = true;
      log.replaceChildren();
      for (let i = 0; i < d.lines.length; i++) {
        if (me !== gen) return;
        const li = bubble(d.lines[i], { en: 'show' });
        log.append(li);
        scrollTo(li);
        await li.play();          // 'ok', 'fail' or 'stopped' (by a replay tap): each counts as played once
        if (me !== gen) return;
        heard.add(i);
      }
      if (heard.size >= d.lines.length) next.disabled = false;
      play.disabled = false;
      play.querySelector('span').textContent = 'Play again';
      page.dataset.listened = 'true';
      // S31 #3: the play button lost focus when it was disabled; give it to "Your turn" (or back to play)
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && play.isConnected) (next.disabled ? play : next).focus();
    });
    next.addEventListener('click', () => turn(d.you, false));
    skip.addEventListener('click', () => turn(d.you, false));
    focusSoon(h2);
  }

  // ---- parts 2 and 3: the learner plays `me`; swap hides the cue behind "Show hint"
  function turn(me, swap) {
    gen++;
    curMe = me;
    audio.stop();
    const my = gen;
    progress(1 + (swap ? countLines(d.you) : 0));
    const log = h('ol', { class: 'talk-log', 'aria-label': 'Conversation' });
    const stage = h('div', { class: 'talk-stage' });
    const [h2, sub] = heading(swap ? 'Swap roles' : 'Your turn', asWho(me) + (swap ? ' Ask for a hint if you need the English.' : ''));
    body.replaceChildren(h('div', { class: 'talk-head' }, h2, sub), log, stage);
    page.dataset.part = swap ? 'swap' : 'turn';
    focusSoon(h2);
    let i = 0;
    const step = async () => {
      if (my !== gen) return;
      if (i >= d.lines.length) { stage.replaceChildren(); return swap ? summary() : between(); }
      const line = d.lines[i];
      if (line.who !== me) {
        const li = bubble(line, { en: 'hide' });
        log.append(li);
        scrollTo(li);
        const r = await li.play();
        if (my !== gen) return;
        i++;
        if (r === 'fail') return continueBtn(stage, step);
        return step();
      }
      ask(line, stage, log, swap, i, async (li) => {
        if (my !== gen) return;
        const r = await li.play();
        if (my !== gen) return;
        i++;
        if (r === 'fail') return continueBtn(stage, step);
        return step();
      });
    };
    step();
  }

  // "You speak as Relative." / "Pick your lines." (when that speaker is called "You")
  const asWho = who => (/^you$/i.test(name(who).trim()) ? 'Pick your lines.' : `You speak as ${name(who)}. Pick their lines.`);

  const countLines = who => d.lines.filter(l => l.who === who).length;

  function continueBtn(stage, then) {
    const b = h('button', { type: 'button', class: 'btn btn-main talk-continue', text: 'Continue' });
    b.addEventListener('click', () => { stage.replaceChildren(); then(); });
    stage.replaceChildren(h('div', { class: 'talk-actions' }, b));
    focusSoon(b);
  }

  // One learner line: cue and three choices. A right pick adds the bubble and plays it (onRight).
  function ask(line, stage, log, swap, i, onRight) {
    const it = item(line.item);
    const cue = h('p', { class: 'talk-cue', tabindex: '-1' }, `Say: “${it.en}”`);
    let hint = null;
    if (swap) {
      cue.hidden = true;
      hint = h('button', { type: 'button', class: 'btn btn-secondary talk-hint', text: 'Show hint' });
      hint.addEventListener('click', () => { cue.hidden = false; hint.remove(); cue.focus({ preventScroll: true }); });
    }
    const prompt = h('p', { class: 'talk-ask', id: `talk-ask-${i}`, text: 'What do you say?' });
    const list = h('div', { class: 'choices talk-choices', role: 'group', 'aria-labelledby': `talk-ask-${i}` });
    const status = h('p', { class: 'visually-hidden talk-status', role: 'status' });
    let first = true;
    const order = choiceOrder(line, `${d.id}:${swap ? 's' : 't'}:${i}:${runs}`);
    for (const cid of order) {
      const c = item(cid);
      const mark = h('span', { class: 'choice-mark', 'aria-hidden': 'true' });
      const note = h('span', { class: 'talk-why' });
      const b = h('button', { type: 'button', class: 'choice talk-choice', 'data-choice': cid },
        h('span', { class: 'choice-body' }, teWords(c, cx, 'md', { tapReveal: false }), note), mark);
      b.addEventListener('click', () => {
        if (b.disabled) return;
        revealRom(b);
        if (cid === line.item) {
          picked++;
          if (first) right++;
          progress(1 + picked);
          b.classList.add('is-right');
          mark.append(icon('tick'));
          b.setAttribute('aria-label', 'Right');
          for (const x of list.querySelectorAll('button')) x.disabled = true;
          const li = bubble(line, { en: 'show' });
          li.dataset.first = String(first);
          log.append(li);
          stage.replaceChildren();
          scrollTo(li);
          onRight(li);
          return;
        }
        first = false;
        b.classList.add('is-wrong');
        mark.append(icon('cross'));
        note.textContent = `Not this one. That means: ${c.en}`;
        status.textContent = note.textContent; // S31 #7: announced from outside the disabled button
        b.disabled = true;
        const nextOpen = [...list.querySelectorAll('button:not(:disabled)')][0];
        if (nextOpen) nextOpen.focus();
      });
      list.append(b);
    }
    stage.replaceChildren(h('div', { class: 'talk-ask-box', 'data-line': String(i) }, prompt, hint, cue, list, status));
    scrollTo(stage);
    focusSoon(swap ? hint : cue);
  }

  function between() {
    const [h2, sub] = heading('Now swap roles', `${asWho(other)} The English cue stays hidden unless you ask for a hint.`);
    const go = h('button', { type: 'button', class: 'btn btn-main talk-swap' }, icon2('swap'), h('span', { text: 'Swap roles' }));
    go.addEventListener('click', () => turn(other, true));
    body.replaceChildren(h('div', { class: 'talk-head' }, h2, sub), h('div', { class: 'talk-actions' }, go));
    page.dataset.part = 'between';
    focusSoon(h2);
  }

  function summary() {
    gen++;
    progress(total);
    const now = new Date().toISOString();
    const p = store.get('progress') || {};
    const talk = { ...(p.talk || {}) };
    talk[d.id] = record(talk[d.id], right, of, now);
    store.set('progress', { ...p, talk });
    runs++;
    const h2 = h('h2', { class: 'talk-part talk-score', tabindex: '-1', text: `${right} of ${of} right first time` });
    const again = h('button', { type: 'button', class: 'btn btn-secondary talk-again', text: 'Again' });
    const done = h('a', { class: 'btn btn-main talk-done', href: '#/talk', text: 'Done' });
    again.addEventListener('click', () => listen());
    body.replaceChildren(h('div', { class: 'talk-summary' },
      brandMark('talk'),   // design 3 #10
      h('p', { class: 'talk-title', text: d.title }), h2,
      h('p', { class: 'talk-sub', text: right === of ? 'Every line right the first time.' : 'Play it again any time to practise.' }),
      h('div', { class: 'talk-actions talk-end' }, done, again)));
    page.dataset.part = 'summary';
    focusSoon(h2);
  }

  function focusSoon(node) {
    if (!node) return;
    requestAnimationFrame(() => { if (node.isConnected) node.focus({ preventScroll: true }); });
  }

  listen();
  return () => { gen++; audio.stop(); };
}
