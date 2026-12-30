// ui/talk.js: conversations (SPECS S23). #/talk lists them by unit; #/talk/<id> runs one:
// 1 Listen, 2 Your turn (pick the line), 3 From memory (S39 S9: the learner's own lines again, said aloud from the
// English and self-rated with ex/say.js, or picked by a learner who cannot speak now; a line rated "Not yet" comes
// once more), 4 Summary, with the other part as an extra (it stores its mistakes and its time, never a second "done").
// S42 T3: from the second time on the other side's words are behind "Show text"; after a run with every line right the
// next one opens at part 3 ("Listen first" goes back to part 1).
// No resume (leaving starts over). The summary writes progress.talk[<id>] (talk.js record), the mistakes list
// and the day's streak and goal count; nothing is written before it.

import * as store from '../store.js';
import * as audio from '../audio.js';
import * as router from '../router.js';
import { loadIndex, loadUnit } from '../content.js';
import { h, icon, ensureStyles, makeCtx, teWords, revealRom, audioMsg, hasAudio, soundOn, endAtRest } from '../ex/common.js';
import { checkLine } from './check-line.js';
import { sayStep } from '../ex/say.js';
import { speakStyles } from '../ex/speak.js';
import { backLink, notFound } from './back.js';
import { partMissing, retryPart } from './load-failed.js';
import { rowState, choiceOrder, record, addMark, countFor, knowsIt, askLines, meaningChoices } from '../talk.js';
import { applyMistakes } from '../session.js';
import * as streaks from '../streak.js';
import { endArt, endFacts, endMark } from './end-art.js';
import { emptyKolam } from './kolam.js';
import { meaning as written } from './meaning.js';

const CSS = ['../../css/lesson.css', '../../css/talk.css'];
function styles() {
  ensureStyles();
  speakStyles();   // now, so the first line said from memory is measured with its styles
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
  const index = await loadIndex();   // S37: a failed load is main.js's shared view with "Try again"
  const title = h('h1', { class: 'screen-title', text: 'Conversations' });
  const units = (index.units || []).filter(u => Array.isArray(u.dialogues) && u.dialogues.length);
  page.append(backLink('#/practice', 'Practice'), title, h('p', { class: 'talk-intro', text: 'Short conversations built from lines you have learnt. Listen first, then take a part.' }));
  if (!units.length) {
    page.append(h('div', { class: 'state-empty' }, emptyKolam('talk'), h('p', { text: 'No conversations yet. They open as you finish lessons.' }),
      h('a', { class: 'btn btn-main', href: '#/', text: 'Go to Learn' })));
    return () => {};
  }
  const progress = store.get('progress') || {};
  const loaded = await Promise.all(units.map(u => loadUnit(u.id).catch(() => null)));
  const pm = loaded.every(Boolean) ? null
    : partMissing(retryPart(() => Promise.all(units.map(u => loadUnit(u.id))), () => listScreen(el)));   // S38: said, with "Try again"
  if (pm) page.append(pm);
  for (const [i, u] of units.entries()) {
    const full = loaded[i];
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
  const fail = (title, text) => page.replaceChildren(notFound({ title, text, to: '#/talk', label: 'All conversations', nav: 'practice' }));
  let index, unit, d;
  try {
    index = await loadIndex();
    const u = (index.units || []).find(x => (x.dialogues || []).some(y => y.id === id));
    unit = u ? await loadUnit(u.id) : null;
    d = unit ? (unit.dialogues || []).find(x => x.id === id) : null;
  } catch (e) { if (e && e.load) throw e; d = null; }
  if (!d) { fail("We can’t find that conversation"); return () => {}; }
  const urow = index.units.find(x => x.id === unit.id);
  const lessonTitle = (urow.lessons || []).find(l => l.id === d.after)?.title || '';
  const st = rowState(d, store.get('progress') || {}, lessonTitle);
  if (st.locked) { fail('This conversation is not open yet', st.reason + '.'); return () => {}; }

  // S23 rule 3: lines may be items of an earlier unit, so resolve ids from every unit up to this one (index order)
  const items = new Map();
  for (const u of index.units.slice(0, index.units.indexOf(urow))) {
    const earlier = await loadUnit(u.id);   // S38: a failed load is main.js's shared view with "Try again"
    for (const it of earlier.items || []) items.set(it.id, it);
  }
  for (const it of unit.items || []) items.set(it.id, it);
  if (!d.lines.every(ln => items.has(ln.item) && (ln.wrong || []).every(w => items.has(w)))) {
    fail("This conversation can’t open", 'A line of it is missing in this version of the app. Pick another one.');
    return () => {};
  }
  const cx = makeCtx({ item: x => items.get(x) || null });
  const item = x => items.get(x);
  const name = who => d.speakers[who].name;
  // design 2 #10: in "Your turn" and "From memory" the learner's own lines say "You" and the other side keeps
  // its name; a side whose name is "You" but is not the learner's now is called by its part in the scene (S39 S4:
  // d.guest, "Guest"), never "Partner", who is somebody else to this learner
  let curMe = null;
  const label = who => (!curMe ? name(who) : who === curMe ? 'You' : /^you$/i.test(String(name(who)).trim()) ? d.guest || 'Guest' : name(who));
  const other = d.you === 'a' ? 'b' : 'a';
  const of = 2 * d.lines.filter(l => l.who === d.you).length;   // the learner's lines, picked and then from memory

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
  let said = 0;              // lines said from memory and rated Nearly or Got it
  let marks = {};            // {itemId: 'wrong' | 'right'} of this run, for the mistakes list
  const asks = askLines(d, item);   // S43 V7: the lines of the other side a run asks about
  let quiz = [];             // ... of this run
  let listened = false;      // every line was heard with its meaning
  let misheard = new Set();  // items whose meaning was picked wrong: this conversation's own result, nothing else
  let understood = 0;
  // not in the very first conversation before its lines were heard with their meaning
  const canAsk = () => listened || runs > 0 || Object.values((store.get('progress') || {}).talk || {}).some(r => r && r.done > 0);
  let short = false;         // S42 T3: this run began at "From memory", so it has half the picks
  const rec = () => ((store.get('progress') || {}).talk || {})[d.id] || null;
  const heardBefore = () => runs > 0 || !!(rec() && rec().done > 0);
  let choosing = false;      // From memory by picking: "Can't speak now" was tapped
  let atRest = () => {};     // the end screen's own watch on its bottom edge
  let live = null;           // the say step on screen (its microphone is let go when it leaves)
  const endStep = () => { if (live) live.destroy(); live = null; };
  // Time spent for the day's total: gaps between taps, a long one counted as a minute at most.
  let secs = 0, lastTap = Date.now();
  const tick = () => { const t = Date.now(); secs += Math.min(60, (t - lastTap) / 1000); lastTap = t; };
  page.addEventListener('click', tick, true);
  let total = 1 + of;
  const progress = done => {
    const n = Math.min(done, total);
    fill.style.width = `${Math.round((n / total) * 100)}%`;
    stepText.textContent = `${n} of ${total}`;
  };

  // S43 V6: a new step opens with its question in view: the whole block where it fits, else its top edge under the bar.
  function openStep(block, end = block, floor = window.innerHeight - 16) {
    const lo = top.getBoundingClientRect().bottom + 8, a = block.getBoundingClientRect().top, z = end.getBoundingClientRect().bottom;
    const by = a < lo || z - a > floor - lo ? a - lo : z > floor ? z - floor : 0;
    if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: reduced() ? 'auto' : 'smooth' });
  }

  // S43 V1: after a wrong pick the reason is on the screen, with as much around it as there is room for: the tile picked and
  // the choice that has the focus now, or at least the near end of that one. The page moves only when it has to.
  function showWhy(note, tile, next) {
    const lo = top.getBoundingClientRect().bottom + 8, hi = window.innerHeight - 16;
    const [n, t, x] = [note, tile, next || tile].map(e => { const r = e.getBoundingClientRect(); return [r.top, r.bottom]; });
    const near = x[0] > t[0] ? [x[0], Math.min(x[1], x[0] + 72)] : [Math.max(x[0], x[1] - 72), x[1]];
    const [a, z] = [[t, x], [t, near], [n, near], [t], [n]].map(p => [Math.min(...p.map(r => r[0])), Math.max(...p.map(r => r[1]))])
      .find(([s, e]) => e - s <= hi - lo) || n;
    const by = a < lo || z - a > hi - lo ? a - lo : z > hi ? z - hi : 0;
    if (Math.abs(by) >= 1) window.scrollBy({ top: by, behavior: reduced() ? 'auto' : 'smooth' });
  }

  // One chat bubble. opts.en: 'show' | 'hide' (behind "Show meaning"); opts.quiz: its meaning is asked, so nothing gives it away.
  function bubble(line, opts = {}) {
    const it = item(line.item);
    const side = line.who === 'a' ? 'left' : 'right';
    const msg = audioMsg();
    const replay = h('button', { type: 'button', class: 'audio-btn talk-replay', 'aria-label': `Play again: ${label(line.who)}` }, icon('play'));
    const en = h('p', { class: 'en talk-en', text: written(it) });
    let meaning = null;
    if (opts.en === 'hide') {
      en.hidden = true;
      meaning = h('button', { type: 'button', class: 'btn btn-quiet talk-meaning', text: 'Show meaning' });
      meaning.addEventListener('click', () => { en.hidden = false; meaning.remove(); en.setAttribute('tabindex', '-1'); en.focus({ preventScroll: true }); });
    }
    const words = teWords(it, cx, 'md');
    // S42 T3: a line of the other side, heard before: by ear first. No clip, no sound or a clip that fails: the words show.
    let text = null;
    const secret = opts.ear && (opts.quiz || heardBefore()) && hasAudio(it) && soundOn(cx);
    if (secret) {
      const hid = [words, ...(meaning ? [] : [en])];
      for (const x of hid) x.hidden = true;
      text = h('button', { type: 'button', class: 'btn btn-quiet talk-meaning talk-text', text: 'Show text' });
      const show = focus => {
        if (!text.isConnected && focus) return;
        for (const x of hid) x.hidden = false;
        const had = document.activeElement === text;
        text.remove();
        if (focus || had) { words.setAttribute('tabindex', '-1'); words.focus({ preventScroll: true }); }
      };
      text.addEventListener('click', () => show(true));
      text.show = () => show(false);
    }
    const box = h('div', { class: 'talk-bubble', 'data-card': '' },
      h('p', { class: 'talk-name', text: label(line.who) }),
      h('div', { class: 'talk-te' }, words),
      en, text, meaning, replay);
    const li = h('li', { class: 'talk-line', 'data-side': side, 'data-who': line.who, 'data-item': line.item }, box, msg);
    const playIt = async () => {
      const r = await playLine(line, li, msg);
      if (r === 'fail' && text && text.isConnected) text.show();
      return r;
    };
    replay.addEventListener('click', () => { playIt(); });
    li.play = playIt;
    if (opts.quiz && meaning) meaning.hidden = true;
    li.reveal = () => { if (text && text.isConnected) text.show(); if (meaning) meaning.remove(); en.hidden = false; };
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

  // a run starts from nothing
  function fresh() { picked = 0; right = 0; said = 0; marks = {}; secs = 0; lastTap = Date.now(); quiz = []; misheard = new Set(); understood = 0; }

  // ---- part 1: listen
  function listen() {
    curMe = null;
    gen++;
    endStep();
    audio.stop();
    short = false;
    fresh();
    total = 1 + of + asks.length;
    progress(0);
    const conf = d.confidence === 'low'
      ? h('div', { class: 'talk-conf' }, checkLine('low', null, LOW_NOTE))
      : null;
    const people = h('p', { class: 'talk-people' },
      h('span', { class: 'talk-who', 'data-side': 'left', text: name('a') }), ' and ',
      h('span', { class: 'talk-who', 'data-side': 'right', text: name('b') }));
    const log = h('ol', { class: 'talk-log', 'aria-label': 'Conversation' });
    const play = h('button', { type: 'button', class: 'btn btn-main talk-play' }, icon('play'), h('span', { text: 'Play conversation' }));
    const next = h('button', { type: 'button', class: 'btn btn-main talk-next', disabled: true, text: 'Your turn' });
    const skip = h('button', { type: 'button', class: 'btn btn-quiet talk-skip', text: 'Skip listening' });
    const [h2] = heading('Listen', null);
    body.replaceChildren(h('div', { class: 'talk-open' }, h('div', { class: 'talk-open-main' }, h('div', { class: 'talk-head' },
      h('p', { class: 'talk-title', text: d.title }), h2, h('p', { class: 'talk-setting', text: d.setting }), people, conf),
    play, log, h('div', { class: 'talk-actions' }, next, skip)), phrases()));
    const heard = new Set();
    play.addEventListener('click', async () => {
      gen++;
      const me = gen;
      play.disabled = true;
      log.replaceChildren();
      for (let i = 0; i < d.lines.length; i++) {
        if (me !== gen) return;
        const li = bubble(d.lines[i], { en: 'show', ear: d.lines[i].who !== d.you });
        log.append(li);
        openStep(li);
        await li.play();          // 'ok', 'fail' or 'stopped' (by a replay tap): each counts as played once
        if (me !== gen) return;
        heard.add(i);
      }
      if (heard.size >= d.lines.length) {
        next.disabled = false;
        listened = true;
        if (skip === document.activeElement) next.focus();
        skip.hidden = true;   // S41 N7: nothing is left to skip
      }
      play.disabled = false;
      play.querySelector('span').textContent = 'Play again';
      page.dataset.listened = 'true';
      // S31 #3: the play button lost focus when it was disabled; give it to "Your turn" (or back to play)
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && play.isConnected) (next.disabled ? play : next).focus();
    });
    next.addEventListener('click', () => turn(d.you, false));
    skip.addEventListener('click', () => turn(d.you, false));
    openAtTop(h2);
  }

  // S39 S7: on a wide screen the lines that come up stand beside the talk, each with its play button (talk.css)
  function phrases() {
    const seen = new Set();
    const lines = d.lines.filter(l => !seen.has(l.item) && seen.add(l.item));
    return h('section', { class: 'talk-phrases', 'aria-labelledby': 'talk-phrases-h' },
      h('h2', { class: 'talk-retry-h', id: 'talk-phrases-h', text: 'Phrases that come up' }),
      h('ul', { class: 'talk-retry-list', role: 'list' }, lines.map(retryRow)));
  }

  // ---- parts 2 and 3: the learner plays `me`; memory: they say the line before they see it; extra: the other part, after the end
  function turn(me, memory, extra = false) {
    gen++;
    endStep();
    curMe = me;
    audio.stop();
    const my = gen;
    if (extra) fresh();
    else if (!memory || short) quiz = canAsk() ? asks : [];
    total = 1 + (extra ? countLines(me) : (short ? of / 2 : of) + quiz.length);
    progress(1 + picked);
    const log = h('ol', { class: 'talk-log', 'aria-label': 'Conversation' });
    const stage = h('div', { class: 'talk-stage' });
    const [h2, sub] = heading(memory ? 'From memory' : 'Your turn', asWho(me, memory && !choosing));
    body.replaceChildren(h('div', { class: 'talk-head' }, h2, sub), log, stage);
    page.dataset.part = memory ? 'memory' : 'turn';
    openAtTop(h2);
    let i = 0;
    const missed = [];   // lines said from memory and rated "Not yet"
    const step = async () => {
      if (my !== gen) return;
      if (i >= d.lines.length) {
        stage.replaceChildren();
        if (missed.length) return onceMore(missed.shift());
        return memory ? summary(extra) : between();
      }
      const line = d.lines[i];
      if (line.who !== me) {
        // once a run: in "Your turn", or in "From memory" when the run opened there
        const q = quiz.includes(i) && (!memory || short) && !extra;
        const li = bubble(line, { en: 'hide', ear: true, quiz: q });
        log.append(li);
        openStep(li);
        const r = await li.play();
        if (my !== gen) return;
        if (q) {
          return understand(line, li, stage, i, () => {
            if (my !== gen) return;
            i++;
            step();
          });
        }
        i++;
        if (r === 'fail') return continueBtn(stage, step);
        return step();
      }
      const pick = () => ask(line, stage, log, memory, i, async (li) => {
        if (my !== gen) return;
        const r = await li.play();
        if (my !== gen) return;
        i++;
        if (r === 'fail') return continueBtn(stage, step);
        return step();
      });
      if (!memory || choosing) return pick();
      say(line, stage, log, i, { hide: short && !extra, after: i ? d.lines[i - 1].who : null }, (spoke, ok) => {
        if (my !== gen) return;
        if (spoke && !ok) missed.push(i);
        if (!spoke) {   // the whole round goes on by picking, from this line
          choosing = true;
          sub.textContent = asWho(me, false);
          return pick();
        }
        i++;
        return step();   // the line was heard when the answer showed: straight on
      });
    };
    // A missed line again, after the line it answers. The log starts afresh: it had the answer. This try is not counted.
    const onceMore = async k => {
      sub.textContent = 'Once more: a line you missed.';
      log.replaceChildren();
      const before = d.lines[k - 1];
      if (before && before.who !== me) {
        const li = bubble(before, { en: 'hide', ear: true });
        log.append(li);
        await li.play();
        if (my !== gen) return;
      }
      say(d.lines[k], stage, log, k, { again: true }, () => { if (my === gen) step(); });
    };
    step();
  }

  // "You play the relative. Pick their lines." / "Pick your lines." (when that speaker is called "You")
  const asWho = (who, aloud = false) => {
    const you = /^you$/i.test(name(who).trim());
    const todo = aloud ? `Say ${you ? 'your' : 'their'} lines in Telugu, then check yourself.` : `Pick ${you ? 'your' : 'their'} lines.`;
    return you ? todo : `You play ${part(who)}. ${todo}`;
  };
  const part = who => d.play || `the ${name(who).toLowerCase()}`;

  const countLines = who => d.lines.filter(l => l.who === who).length;

  function continueBtn(stage, then) {
    const b = h('button', { type: 'button', class: 'btn btn-main talk-continue', text: 'Continue' });
    b.addEventListener('click', () => { holdFocus(page.querySelector('.talk-log > :last-child')); stage.replaceChildren(); then(); });
    stage.replaceChildren(h('div', { class: 'talk-actions' }, b));
    openStep(stage);
    focusSoon(b);
  }

  // The buttons with the focus are about to go: the newest line holds it until the next question (S31 #3).
  function holdFocus(li) {
    if (!li) return;
    li.setAttribute('tabindex', '-1');
    li.focus({ preventScroll: true });
  }

  // S43 V7: "What did the aunt say?" (d.play: a voice does not tell who somebody is): three meanings, by ear; one try, and the meaning shows after it either way.
  function understand(line, li, stage, i, then) {
    const who = d.play || label(line.who);
    const list = meaningChoices(d, line, item, `${d.id}:q:${i}:${runs}:${(rec() || {}).done || 0}`);
    const cue = h('p', { class: 'talk-cue', id: `talk-mean-${i}`, tabindex: '-1', text: `What did ${who} say?` });
    const again = h('button', { type: 'button', class: 'btn btn-secondary talk-hear' }, icon('play'), h('span', { text: 'Play again' }));
    again.addEventListener('click', () => { li.play(); });
    const box = h('div', { class: 'talk-ask-box talk-mean-box', 'data-line': String(i) }, cue, again,
      h('div', { class: 'choices talk-choices', role: 'group', 'aria-labelledby': `talk-mean-${i}` }, list.map(c => {
        const b = h('button', { type: 'button', class: 'choice talk-mean', 'data-mean': c.id }, h('span', { class: 'choice-body' }, h('span', { class: 'en', text: written(item(c.id) || {}, c.text) })));
        b.addEventListener('click', () => answered(c));
        return b;
      })));
    let open = true;
    const answered = c => {
      if (!open) return;
      open = false;
      const ok = c.id === line.item;
      picked++;
      if (ok) { right++; understood++; } else misheard.add(line.item);
      progress(1 + picked);
      li.reveal();
      li.dataset.understood = String(ok);
      if (ok) {
        li.querySelector('.talk-name').after(h('p', { class: 'talk-got' }, icon('tick'), h('span', { text: 'Right' })));
        holdFocus(li);
        stage.replaceChildren();
        openStep(li);
        setTimeout(then, 700);   // time to see it before the next line comes
        return;
      }
      const said = list.find(x => x.id === line.item).text;
      const why = h('p', { class: 'talk-cue', tabindex: '-1', text: `Not this one. ${who.charAt(0).toUpperCase() + who.slice(1)} said: “${said}”` });
      const go = h('button', { type: 'button', class: 'btn btn-main talk-continue', text: 'Continue' });
      go.addEventListener('click', () => { holdFocus(li); stage.replaceChildren(); then(); });
      holdFocus(li);
      stage.replaceChildren(h('div', { class: 'talk-ask-box talk-mean-why' }, why, h('p', { class: 'talk-sub', text: `You picked: “${c.text}”` }),
        h('div', { class: 'talk-actions' }, go)));
      openStep(stage);
      focusSoon(why);
    };
    stage.replaceChildren(box);
    openStep(stage);
    focusSoon(cue);
  }

  // One learner line from memory (ex/say.js). onDone(true, said it) after a rating, onDone(false) for "can't speak now".
  // how: again = a missed line once more; hide = its English waits behind "Help me" (S43 V7); after = who spoke before it
  function say(line, stage, log, i, how, onDone) {
    const again = !!how.again;
    const host = h('div', { class: 'talk-say', 'data-line': String(i) });
    stage.replaceChildren(host);   // S41 N7: the card says what to say, and to say it aloud
    live = sayStep(host, {
      item: item(line.item), cx, voice: d.speakers[line.who].voice, slow: !!line.slow,
      skipText: "Can’t speak now, choose instead",
      onRate(result) {
        endStep();
        if (result.skipped) { stage.replaceChildren(); onDone(false); return; }
        const ok = result.correct || result.close;
        if (!again) {
          addMark(marks, line.item, ok);
          picked++;
          if (ok) { right++; said++; }
          progress(1 + picked);
        }
        const li = bubble(line, { en: 'show' });
        li.dataset.said = result.correct ? 'good' : result.close ? 'nearly' : 'again';
        log.append(li);
        holdFocus(li);
        stage.replaceChildren();
        openStep(li);
        onDone(true, ok);
      },
    });
    // S39 S9: two answers are enough here: said, or not yet
    const nearly = host.querySelector('[data-rate="nearly"]'), good = host.querySelector('[data-rate="good"]'), q = host.querySelector('.say-rate-q');
    if (nearly && good && q) { nearly.remove(); good.textContent = 'Said it'; q.textContent = 'Did you say it?'; }
    const en = host.querySelector('.en-prompt'), card = host.querySelector('.say-card'), answer = host.querySelector('.say-answer'), show = host.querySelector('.say-show');
    en.setAttribute('tabindex', '-1');
    let cue = en;
    if (how.hide) {
      const ask = host.querySelector('.say-ask');
      ask.classList.add('talk-said-en');
      cue = h('p', { class: 'en en-prompt', tabindex: '-1', text: `${how.after === null ? 'You start.' : how.after === line.who ? 'You go on.' : 'Your turn.'} What do you say?` });
      const help = h('button', { type: 'button', class: 'btn btn-quiet talk-help', text: 'Help me', 'aria-label': 'Help me: show the English' });
      const own = h('div', { class: 'say-ask talk-own' }, cue, help);
      const open = () => { own.remove(); ask.hidden = false; };
      ask.hidden = true;
      ask.before(own);
      help.addEventListener('click', () => { open(); openStep(card, answer, floor() - 20); en.focus({ preventScroll: true }); });
      show.addEventListener('click', open);   // to compare with
    }
    const step = live;
    // S44 D4: where the buttons stand once the step is on the screen; a step still below it has them lower down
    const floor = () => { const r = host.querySelector('.say-actions').getBoundingClientRect(); return Math.min(r.top, window.innerHeight - r.height); };
    // S43 V6: the question first; with it as much of the step as there is room for above the buttons
    const mic = host.querySelector('.speak-panel');
    const settle = () => { if (live === step && step.root.dataset.part === 'ask') openStep(card, mic && mic.offsetHeight ? mic : card, floor() - 20); };
    requestAnimationFrame(settle);
    // "no microphone" comes a moment later and has another height
    const seen = new MutationObserver(() => { seen.disconnect(); if (step.root.dataset.mic === 'none') settle(); });
    seen.observe(step.root, { attributes: true, attributeFilter: ['data-mic'] });
    show.addEventListener('click', () => openStep(answer.getBoundingClientRect().bottom - card.getBoundingClientRect().top > floor() - 28 - top.getBoundingClientRect().bottom ? answer : card, answer, floor() - 20));
    focusSoon(cue);
  }

  // One learner line: cue and three choices. A right pick adds the bubble and plays it (onRight).
  function ask(line, stage, log, memory, i, onRight) {
    const it = item(line.item);
    const cue = h('p', { class: 'talk-cue', id: `talk-ask-${i}`, tabindex: '-1' }, `Say: ${it.en}`);   // no quotes: a note may stand after the words, "hello (polite)"
    const list = h('div', { class: 'choices talk-choices', role: 'group', 'aria-labelledby': `talk-ask-${i}` });
    const status = h('p', { class: 'visually-hidden talk-status', role: 'status' });
    let first = true;
    const order = choiceOrder(line, `${d.id}:${memory ? 's' : 't'}:${i}:${runs}`);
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
          addMark(marks, line.item, first);
          progress(1 + picked);
          b.classList.add('is-right');
          mark.append(icon('tick'));
          b.setAttribute('aria-label', 'Right');
          for (const x of list.querySelectorAll('button')) x.disabled = true;
          const li = bubble(line, { en: 'show' });
          li.dataset.first = String(first);
          log.append(li);
          holdFocus(li);
          stage.replaceChildren();
          openStep(li);
          onRight(li);
          return;
        }
        first = false;
        b.classList.add('is-wrong');
        mark.append(icon('cross'));
        note.textContent = `Not this one. That means: ${c.en}`;
        status.textContent = note.textContent; // S31 #7: announced from outside the disabled button
        b.disabled = true;
        const all = [...list.children], at = all.indexOf(b);
        const nextOpen = [...all.slice(at + 1), ...all.slice(0, at).reverse()].find(x => !x.disabled);   // the nearest one still open
        if (nextOpen) nextOpen.focus({ preventScroll: true });
        showWhy(note, b, nextOpen);
      });
      list.append(b);
    }
    stage.replaceChildren(h('div', { class: 'talk-ask-box', 'data-line': String(i) }, cue, list, status));
    openStep(stage);
    focusSoon(cue);
  }

  // S42 T3: a run opens at Listen, or at From memory when the last one had every line right
  const start = () => (knowsIt(rec()) ? between(true) : listen());

  function between(first = false) {
    if (first) {
      curMe = null;
      gen++;
      endStep();
      audio.stop();
      short = true;
      fresh();
      total = 1 + of / 2 + asks.length;
      progress(0);
    }
    const [h2, sub] = heading(first ? 'From memory' : 'Now from memory', first ? 'You had every line right. Hear the other side, say your lines in Telugu, then check yourself. “Help me” shows the English.'
      : 'The same lines, with nothing to choose from. Hear the other side, say yours in Telugu, then check yourself. You see only the English.');
    const go = h('button', { type: 'button', class: 'btn btn-main talk-swap', text: 'Say the lines' });
    const pick = h('button', { type: 'button', class: 'btn btn-quiet talk-choose', text: "Can’t speak now, choose instead" });
    go.addEventListener('click', () => { choosing = false; turn(d.you, true); });
    pick.addEventListener('click', () => { choosing = true; turn(d.you, true); });
    const back = first ? h('button', { type: 'button', class: 'btn btn-quiet talk-listen-first', text: 'Listen first' }) : null;
    if (back) back.addEventListener('click', () => listen());
    body.replaceChildren(h('div', { class: 'talk-head' }, first ? h('p', { class: 'talk-title', text: d.title }) : null, h2,
      first ? h('p', { class: 'talk-setting', text: d.setting }) : null, sub), h('div', { class: 'talk-actions' }, go, pick, back));
    page.dataset.part = 'between';
    openAtTop(h2);
  }

  function summary(extra = false) {
    gen++;
    endStep();
    tick();
    progress(total);
    const at = new Date();
    const p = store.get('progress') || {};
    const talk = { ...(p.talk || {}) };
    const count = extra ? 0 : countFor(talk[d.id], at);   // S32 item 9: one a day for each conversation
    if (!extra) {
      // a best from when a run had another number of lines is kept as its share of today's
      let prev = talk[d.id];
      const all = of + quiz.length;   // S43 V7: the lines understood count here, and nowhere else
      if (prev && prev.of > 0 && prev.of !== all) prev = { ...prev, best: Math.min(all, Math.round((prev.best / prev.of) * all)) };
      talk[d.id] = record(prev, short ? 2 * (right - understood) + understood : right, all, at.toISOString());   // S42 T3: a short run has half the picks
      store.set('progress', { ...p, talk });
    }
    store.set('mistakes', applyMistakes(store.get('mistakes'), marks, at));
    const daysBefore = structuredClone(store.get('streak') || {});
    store.set('streak', streaks.record(store.get('streak'), at, { xp: 0, secs: Math.round(secs), count }));
    const mark = endMark(daysBefore, store.get('streak'), streaks.localDate(at));
    runs++;
    const seen = new Set();
    const missed = d.lines.filter(l => (marks[l.item] === 'wrong' || misheard.has(l.item)) && !seen.has(l.item) && seen.add(l.item));
    const own = missed.filter(l => marks[l.item] === 'wrong').length;   // these went to the mistakes list
    const h2 = h('h2', { class: 'screen-title sum-title talk-score', tabindex: '-1', text: 'Conversation complete' });
    // S42 R2: the end screen of a lesson, a review and a conversation is one: how much was right, one filled button and
    // one link, the other ways on as links under them
    const clean = total > 1 && right === total - 1 && !missed.length;
    if (clean) h2.textContent = 'Nothing missed';
    const art = endArt({ share: { right, of: Math.max(1, total - 1), clean }, fresh: !extra && !((p.talk || {})[d.id] || {}).done });
    const numbers = endFacts([['sum-fraction', `${right} of ${total - 1} right first time`], ['sum-said', !(mark && count) && said && `${said} said from memory`]]);
    const again = h('button', { type: 'button', class: 'btn btn-quiet talk-again', text: 'Again' });
    const done = h('a', { class: `btn ${own ? 'btn-quiet' : 'btn-main'} talk-done`, href: '#/talk', text: 'Done' });
    const review = own
      ? h('a', { class: 'btn btn-main talk-review', href: '#/review?go=mistakes', text: own === 1 ? 'Practise this in Review' : 'Practise these in Review' }) : null;
    again.addEventListener('click', () => start());
    // S39 S9: the other part, for who wants more
    const swap = extra ? null : h('button', { type: 'button', class: 'talk-extra', 'data-card': '' },
      h('span', { class: 'talk-row-icon' }, icon('bubbles')),
      h('span', { class: 'talk-row-text' }, h('span', { class: 'talk-row-title', text: `Swap parts: you play ${part(other)}` }),
        h('span', { class: 'talk-row-setting', text: 'An extra round, from memory' })),
      h('span', { class: 'talk-row-go' }, icon2('chevron')));
    if (swap) swap.addEventListener('click', () => turn(other, true, true));
    const bar = h('div', { class: 'sum-actions talk-end' }, review, done, review ? null : again);
    const ways = h('div', { class: 'sum-ways' }, review ? again : null, swap);
    const box = h('div', { class: 'lesson-summary talk-summary' },
      h('header', { class: 'sum-head' }, h2, art),
      mark ? h('p', { class: 'sum-mark' }, icon('tick', 'sum-goal-tick'), h('span', { text: mark })) : null,
      numbers,
      h('div', { class: 'sum-hero', 'data-card': '' }, h('p', { class: 'sum-can' },
        h('span', { class: 'sum-can-label', text: extra ? 'You took both parts in' : 'You took your part in' }), ' ', h('span', { class: 'sum-can-what', text: d.title }))),
      count ? h('p', { class: 'sum-goal' }, icon('tick', 'sum-goal-tick'), h('span', { class: 'sum-goal-text', text: 'This counts for your daily goal' })) : null,
      missed.length ? h('section', { class: 'talk-retry', 'aria-labelledby': 'talk-retry-h' },
        h('h3', { class: 'talk-retry-h', id: 'talk-retry-h', text: missed.length === 1 ? 'Try this again' : 'Try these again' }),
        h('ul', { class: 'talk-retry-list', role: 'list' }, ...missed.map(retryRow))) : null, bar, ways);
    body.replaceChildren(box);
    page.dataset.part = 'summary';
    window.scrollTo(0, 0);   // before the page is fitted to the window: it is measured at rest
    atRest();
    atRest = endAtRest(box, bar);
    openAtTop(h2);
  }

  // A line to try again, or of the list beside the talk: the words, the meaning, and the speaker's own voice.
  function retryRow(line) {
    const it = item(line.item);
    const msg = audioMsg();
    const play = h('button', { type: 'button', class: 'audio-btn talk-replay', 'aria-label': `Play: ${it.en}` }, icon('play'));
    const li = h('li', { class: 'talk-retry-row', 'data-item': line.item },
      play,   // S39 S8: on the left, as in the notes, the Phrasebook and the answer sheet
      h('div', { class: 'talk-retry-text' }, h('div', { class: 'talk-te' }, teWords(it, cx, 'md')), h('p', { class: 'en talk-en', text: written(it) }), msg));
    play.addEventListener('click', () => { playLine(line, li, msg); });
    return li;
  }

  // S40: a new part opens at the top of the page (the last lines had scrolled it down), its heading in focus and in view
  function openAtTop(h2) {
    window.scrollTo(0, 0);
    focusSoon(h2);
  }

  function focusSoon(node) {
    if (!node) return;
    requestAnimationFrame(() => { if (node.isConnected) node.focus({ preventScroll: true }); });
  }

  start();
  return () => { gen++; endStep(); audio.stop(); atRest(); };
}
