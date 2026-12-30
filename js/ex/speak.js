// ex/speak.js: the speak exercise (task E9; SPECS S4 `speak`, S6 S1-S3; DESIGN 7).
//
//   render(exercise, el, onAnswer, ctx) -> controller {root, showResult(result), destroy()}
//
// The learner hears the item and records themselves (recorder.js). Then their recording and the model
// play one after the other, twice, with one thing to listen for (listenFor), and they rate that (WRT-11):
//   onAnswer('good')   "Yes"
//   onAnswer('again')  "Not yet", and "Can’t tell" (hearing it again is what helps there)
//   onAnswer('skip')   "Can’t speak now" (always offered)
// Without a microphone "I said it aloud" plays the model and asks the same question (WRT-12).
// Nothing is graded by machine and nothing is stored or sent: the recording lives in memory
// until the exercise is left.
//
// For tests: root.dataset.mic = checking | ready | recording | recorded | none | denied | inuse;
// root.dataset.bytes = size of the last recording; root.dataset.played = a comma list of what
// has played ("model", "mine") in order; root.dataset.answer = good | again | unsure | skip.
//
// recorderPanel() is the record / play-back part on its own; ex/say.js uses it too.

import * as audio from '../audio.js';
import * as recorder from '../recorder.js';
import {
  h, ensureStyles, makeCtx, teWords, audioButtons, cardMain, autoplay, soundOn, politenessChip, showVerdict, revealRom,
} from './common.js';

let styled = false;
export function speakStyles() {
  ensureStyles();
  if (styled || typeof document === 'undefined') return;
  styled = true;
  for (const rel of ['../../css/speak.css']) {
    const href = new URL(rel, import.meta.url).href;
    if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(l => l.href === href)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
}

const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const ICONS = {
  mic: `<rect x="9" y="3" width="6" height="11" rx="3" ${S}/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" ${S}/>`,
  nomic: `<rect x="9" y="3" width="6" height="11" rx="3" ${S}/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7M4 4l16 16" ${S}/>`,
  stop: `<rect x="7" y="7" width="10" height="10" rx="2" ${S}/>`,
  play: `<path d="M8 5.5v13l10.5-6.5z" ${S}/>`,
  both: `<path d="M4 6.5v11l7-5.5zM13 6.5v11l7-5.5z" ${S}/>`,
};
function sicon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  s.innerHTML = ICONS[name] || '';
  return s;
}

function hasModel(it) {
  const a = it && it.audio;
  return !!(a && ((typeof a.f === 'string' && a.f) || (typeof a.m === 'string' && a.m)));
}

/** The states without a record button. */
export const isOff = state => state === 'none' || state === 'denied' || state === 'inuse';

export const SELF_AGAIN = 'You will practise this one again';

const installed = () => typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;

/** Why nothing can be recorded, and what to do (WRT-12). */
const NO_MIC = {
  none: () => 'No microphone found. You can still say it aloud.',
  inuse: () => 'The microphone is busy. Close the call or recorder and try again.',
  denied: () => (installed()
    ? 'The microphone is blocked. Hold the app icon, open App info, then Permissions, and allow it.'
    : 'The microphone is blocked. Tap the icon left of the address and allow it.'),
};

/**
 * One thing to listen for, read off the sound spelling (WRT-11): a doubled letter, a dotted letter or a
 * long vowel. -> {tip, ask}. With the sound spelling switched off its letters are not shown.
 */
export function listenFor(it, rom = 'on') {
  const words = String((it && it.rom) || '').toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean);
  const kinds = [
    [/([bcdgjklmnpstvyṭḍṇḷśṣ])\1/, x => [`stay on the ${x}`, `Did you stay on the ${x}`], 'double letter'],
    [/[ṭḍṇḷ]/, x => [`tongue curled back for the ${x}`, `Was your tongue curled back for the ${x}`], 'curled letter'],
    [/[āēīōū]/, x => [`hold the ${x}`, `Did you hold the ${x}`], 'long vowel'],
  ];
  for (const [re, say, plain] of kinds) {
    const w = words.find(x => re.test(x));
    if (!w) continue;
    const [tip, ask] = say(rom === 'off' ? plain : re.exec(w)[0]);
    return { tip: `Listen for one thing: ${tip}.`, ask: `${ask}?` };
  }
  return { tip: 'Listen: yours, then the model.', ask: 'Did yours sound like the model?' };
}

// design 3 E1: the play buttons that appear are scrolled fully clear of the action bar and its fade
export function showAboveBar(node, bar, root) {
  if (!node || !node.isConnected || node.hidden) return;
  const r = node.getBoundingClientRect();
  const limit = bar.getBoundingClientRect().top - 20;   // the bar's 16 px fade, and a little air
  if (r.bottom > limit) window.scrollBy({ top: r.bottom - limit, behavior: 'instant' });
  // design 3 #2: nothing left half under the sticky header: a block it cuts goes fully out of sight
  const head = document.querySelector('.lesson-top');
  if (!head) return;
  const hb = head.getBoundingClientRect().bottom;
  const blocks = [...root.querySelectorAll('.ex-title, .speak-prompt, .speak-rec-row, .speak-status, .speak-plays')]
    .filter(b => b.offsetParent !== null && b.getBoundingClientRect().height > 0);
  for (const b of blocks) {
    const br = b.getBoundingClientRect();
    if (br.top < hb - 0.5 && br.bottom > hb + 0.5) {
      const d = br.bottom - hb;
      if (node.getBoundingClientRect().top - d >= hb) {
        // room to scroll that far: space above the sticky bar (inside the step, so the bar stays put)
        const lack = window.scrollY + d - (document.scrollingElement.scrollHeight - window.innerHeight);
        if (lack > 0) bar.style.marginTop = `${(parseFloat(getComputedStyle(bar).marginTop) || 0) + Math.ceil(lack)}px`;
        window.scrollBy({ top: d, behavior: 'instant' });
      }
      break;
    }
  }
}

/**
 * S43 X4: as showAboveBar, but the word being said stays in view with `node` (the play buttons).
 * False when the two do not fit one screen together (very large text): nothing is moved then.
 */
function showWithWord(node, word, bar, root) {
  const box = e => e.getBoundingClientRect();
  if (!node || !word || !node.isConnected || node.hidden) return false;
  bar.style.marginTop = '';
  const head = document.querySelector('.lesson-top'), hb = (head ? box(head).bottom : 0) + 8;
  const limit = box(bar).top - 20, most = box(word).top - hb;   // the farthest the page may go up
  if (box(node).bottom - limit > most) return false;
  let d = Math.max(0, box(node).bottom - limit);
  // nothing half under the header: the title goes out whole; if the card would be cut, the word comes right under it
  const title = root.querySelector('.ex-title'), card = word.closest('.speak-prompt');
  if (title && box(title).top - d < hb - 8.5) d = Math.max(d, Math.min(most, box(title).bottom - hb + 8));
  if (d > most || (card && box(card).top - d < hb - 8.5)) d = most;
  const lack = window.scrollY + d - (document.scrollingElement.scrollHeight - window.innerHeight);
  if (lack > 0) bar.style.marginTop = `${(parseFloat(getComputedStyle(bar).marginTop) || 0) + Math.ceil(lack)}px`;
  if (d) window.scrollBy({ top: d, behavior: 'instant' });
  return true;
}

/**
 * The record / play-back part, shared by the speak step and ex/say.js. It keeps root.dataset.mic, .bytes
 * and .played (see the top of this file).
 *   o.root      the step                       o.it, o.cx   the item and the exercise context
 *   o.pair      its audioButtons, where a model clip that fails to play is said (optional)
 *   o.model     audio.play options for the model in "Play both"
 *   o.auto      true: a good recording plays at once (mine, model, mine, model)
 *   o.empty, o.done   the status after an empty and after a good recording
 *   o.hold      true: the play buttons wait for release()
 *   o.onState(state)  after every change of state;  o.onTake()  after a good recording
 *   o.onHeard()  when that recording can be judged: both played once, or the learner took over
 */
export function recorderPanel(o) {
  const { root, it, cx, pair } = o;
  const model = o.model || { voice: cx.settings.voice || 'f', slow: !!cx.settings.slow };
  let alive = true;
  let closed = false;   // no more recording (rated, or the answer is showing)
  let held = !!o.hold;
  let blob = null;
  let url = null;
  let mine = null;      // <audio> for the learner's recording
  let playRun = 0;      // bumps to cancel a "play both" in progress
  let starting = false; // the mic is starting (button stays focusable)
  let permit = null;    // the browser's microphone permission, watched while it is refused

  const status = h('p', { class: 'speak-status', role: 'status', 'aria-live': 'polite' });
  const recBtn = h('button', { type: 'button', class: 'speak-rec', 'aria-label': 'Record yourself' },
    sicon('mic', 'i-mic'), sicon('stop', 'i-stop'));
  const recLabel = h('span', { class: 'speak-rec-label', text: 'Record' });
  const mineBtn = h('button', { type: 'button', class: 'btn btn-secondary speak-mine', hidden: true },
    sicon('play'), h('span', { text: 'Play mine' }));
  const bothBtn = h('button', { type: 'button', class: 'btn btn-secondary speak-both', hidden: true },
    sicon('both'), h('span', { text: 'Play both' }));
  const noMicText = h('span');
  const retryBtn = h('button', { type: 'button', class: 'btn btn-secondary speak-retry', text: 'Try again' });
  const noMic = h('div', { class: 'speak-nomic', hidden: true },
    h('p', { class: 'ex-info speak-nomic-row' }, sicon('nomic'), noMicText), retryBtn);
  const recRow = h('div', { class: 'speak-rec-row' }, recBtn, recLabel);
  const plays = h('div', { class: 'speak-plays' }, mineBtn, bothBtn);
  const node = h('div', { class: 'speak-panel' }, recRow, status, plays, noMic);

  function showPlays() {
    const done = !!blob && !held;
    mineBtn.hidden = !done;
    bothBtn.hidden = !done || !hasModel(it);
  }

  function setMic(state) {
    root.dataset.mic = state;
    const off = isOff(state);
    const swapped = !!o.hold && !held;   // release(): the play buttons have taken this place
    recRow.hidden = off || swapped;
    noMic.hidden = !off || swapped;
    if (off) {
      noMicText.textContent = NO_MIC[state]();
      retryBtn.hidden = !recorder.supported();
      status.textContent = '';
    }
    // a11y phase 4: the name changes (Record yourself / Stop recording), so no aria-pressed as well
    recBtn.setAttribute('aria-label', state === 'recording' ? 'Stop recording' : 'Record yourself');
    recLabel.textContent = state === 'recording' ? 'Stop' : state === 'recorded' ? 'Record again' : 'Record';
    showPlays();
    recBtn.disabled = closed;
    if (o.onState) o.onState(state);
  }

  function stopMine() {
    playRun += 1;
    if (mine) { try { mine.pause(); } catch { /* ignore */ } }
    for (const b of [mineBtn, bothBtn]) b.removeAttribute('data-playing');
  }

  function played(what) {
    root.dataset.played = root.dataset.played ? `${root.dataset.played},${what}` : what;
  }

  function playMine() {
    return new Promise(resolve => {
      if (!url) { resolve(false); return; }
      if (!mine) mine = h('audio', { class: 'speak-audio', hidden: true });
      if (!mine.isConnected) root.append(mine);
      const end = ok => { mine.removeEventListener('ended', onEnd); mine.removeEventListener('error', onErr); resolve(ok); };
      const onEnd = () => end(true);
      const onErr = () => end(false);
      mine.addEventListener('ended', onEnd);
      mine.addEventListener('error', onErr);
      mine.src = url;
      played('mine');
      const p = mine.play();
      if (p && typeof p.catch === 'function') p.catch(() => end(false));
    });
  }

  async function onRecord() {
    if (closed) return;
    if (starting) return;
    const again = isOff(root.dataset.mic);   // "Try again" from the no-microphone row
    if (recorder.recording()) { finish(await recorder.stop()); return; }
    stopMine();
    audio.stop();
    // Not disabled while the mic starts: disabling drops keyboard focus to BODY (Q3d m1).
    starting = true;
    recBtn.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try {
      await recorder.start({ maxMs: 15000, onLimit: b => finish(b) });
    } catch (e) {
      starting = false;
      recBtn.removeAttribute('aria-busy');
      if (!alive || closed) return;
      const why = e && e.reason;
      if (why === 'busy') return;
      setMic(why === 'denied' || why === 'inuse' ? why : 'none');
      // said aloud too: the row may look the same as before the tap
      status.textContent = again ? 'Still no microphone.' : '';
      if (!again && !retryBtn.hidden) retryBtn.focus({ preventScroll: true });   // the record button has gone
      if (why === 'denied') watchPermission();
      return;
    }
    starting = false;
    recBtn.removeAttribute('aria-busy');
    if (!alive || closed) { recorder.cancel(); return; }  // left, or the answer shown, while the mic was starting
    setMic('recording');
    if (again) recBtn.focus({ preventScroll: true });
    status.textContent = 'Recording. Tap stop when you have finished.';
  }

  // allowed in the browser's own settings meanwhile: the record button comes back by itself
  async function watchPermission() {
    if (permit) return;
    try { permit = await navigator.permissions.query({ name: 'microphone' }); } catch { return; }
    permit.onchange = () => {
      if (!alive || closed || root.dataset.mic !== 'denied' || permit.state === 'denied') return;
      const had = document.activeElement === retryBtn;
      setMic('ready');
      status.textContent = '';
      if (had) recBtn.focus({ preventScroll: true });
    };
  }

  function finish(b) {
    if (!alive) return;
    if (url) URL.revokeObjectURL(url);
    blob = b && b.size ? b : null;
    url = blob ? URL.createObjectURL(blob) : null;
    root.dataset.bytes = String(blob ? blob.size : 0);
    if (!blob) {
      setMic('ready');
      status.textContent = closed ? '' : o.empty || 'Nothing was recorded. Try again, or skip this one.';
      return;
    }
    setMic('recorded');
    status.textContent = closed ? '' : o.done || 'Recorded.';
    if (o.onTake) o.onTake();
    if (!o.auto || closed) return;
    if (soundOn(cx)) playPairs(2); else heard();
  }

  function heard() {
    if (alive && !closed && blob && o.onHeard) o.onHeard();
  }

  recBtn.addEventListener('click', onRecord);
  retryBtn.addEventListener('click', onRecord);
  // the model's own buttons beside the word: never over the learner's recording
  if (pair) pair.addEventListener('click', () => { stopMine(); heard(); });
  recLabel.addEventListener('click', () => recBtn.click());

  mineBtn.addEventListener('click', async () => {
    heard();
    stopMine();
    audio.stop();
    const run = playRun;
    mineBtn.setAttribute('data-playing', '');
    const ok = await playMine();
    if (run === playRun) mineBtn.removeAttribute('data-playing');
    if (!ok && url && alive) status.textContent = 'Your recording could not play. Tap to try again.';
  });

  const gap = ms => new Promise(res => setTimeout(res, ms));

  /** Mine, then the model, `times` times. A tap on another button ends it (playRun). */
  async function playPairs(times) {
    stopMine();
    audio.stop();
    const run = playRun;
    const off = () => run !== playRun || !alive;
    const model2 = hasModel(it);
    (model2 ? bothBtn : mineBtn).setAttribute('data-playing', '');
    let ok = true;
    for (let i = 0; i < times && ok; i++) {
      ok = await playMine();
      if (off()) return;
      if (model2) {
        await gap(250);
        if (off()) return;
        played('model');
        try {
          await audio.play(it, model);
          if (pair && pair.ok) pair.ok();
        } catch {
          if (pair && pair.fail) pair.fail(); // Q3c S2: the model clip's failure is said under the prompt
          times = 1;
        }
        if (off()) return;
      } else times = 1;
      heard();
      if (i + 1 < times) await gap(500);
      if (off()) return;
    }
    for (const b of [mineBtn, bothBtn]) b.removeAttribute('data-playing');
    if (!ok && url) status.textContent = 'Your recording could not play. Tap to try again.';
  }
  bothBtn.addEventListener('click', () => { heard(); playPairs(1); });

  // after the listeners: o.onState may use what the caller made from this panel
  function begin() {
    if (!recorder.supported()) { setMic('none'); return; }
    setMic('ready');
    recorder.hasMic().then(ok => { if (alive && !ok && root.dataset.mic === 'ready') setMic('none'); });
  }

  return {
    node, status, plays, begin, stopMine,
    /** No more recording. A recording in progress is kept with keep, thrown away without it. */
    close(keep = false) {
      if (closed) return;
      closed = true;
      if (recorder.recording()) { if (keep) recorder.stop().then(finish); else recorder.cancel(); }
      stopMine();
      recBtn.disabled = true;
    },
    /** The play buttons that were held back show now, in place of the record button. */
    release() {
      // the place keeps its height: a page that gets shorter would scroll the answer away from the eye
      node.style.minHeight = `${Math.ceil(node.getBoundingClientRect().height)}px`;
      held = false;
      status.textContent = '';
      setMic(root.dataset.mic === 'recording' ? 'ready' : root.dataset.mic);
    },
    lockPlays(off) { mineBtn.disabled = off; bothBtn.disabled = off; },
    destroy() {
      alive = false;
      if (permit) permit.onchange = null;
      recorder.cancel();
      stopMine();
      if (mine) { mine.removeAttribute('src'); mine.remove(); }
      if (url) URL.revokeObjectURL(url);
      url = null;
    },
  };
}

export function render(exercise, el, onAnswer, ctx = {}) {
  speakStyles();
  const cx = makeCtx(ctx);
  const it = exercise.item || cx.item(exercise.itemIds && exercise.itemIds[0]);
  const root = h('section', { class: 'ex ex-speak', 'data-type': 'speak', 'data-mic': 'checking', 'data-played': '' });
  let answered = false;

  // ---- prompt ----
  const size = it && String(it.te).trim().includes(' ') ? 'lg' : 'xl';
  const main = it ? cardMain(it, cx, size) : null;   // S38 V9: the same axis as the new-word card
  const pair = main && main.pair;
  const prompt = it
    ? h('div', { class: 'ex-prompt speak-prompt', 'data-card': '' },
        politenessChip(it.register, { cx, answer: it.te, en: it.en }),   // S26 rules 1, 6
        main.node)
    : null;

  // ---- action bar: skip, then the self-rating ----
  const skipBtn = h('button', { type: 'button', class: 'btn btn-quiet speak-skip', text: "Can’t speak now" });
  const saidBtn = h('button', { type: 'button', class: 'btn btn-main speak-said', hidden: true, text: 'I said it aloud' });
  const againBtn = h('button', { type: 'button', class: 'btn btn-secondary speak-again', hidden: true, text: 'Not yet' });
  const goodBtn = h('button', { type: 'button', class: 'btn btn-main speak-good', hidden: true, text: 'Yes' });
  const unsureBtn = h('button', { type: 'button', class: 'btn btn-secondary speak-unsure', hidden: true, text: "Can’t tell" });
  // design 4 #3: the question sits right above its answers, with the word beside it only when the card cannot
  // stay on the screen (S43 X4); the model's buttons stay on the card and in "Play both" only
  const listen = listenFor(it, cx.settings.rom);
  const rateWord = it ? h('div', { class: 'speak-rate-word' }, teWords(it, cx, 'sm')) : null;
  const rate = h('div', { class: 'speak-rate', hidden: true },
    h('p', { class: 'speak-rate-q', id: 'speak-rate-q', text: listen.ask }),
    rateWord);
  for (const b of [goodBtn, againBtn, unsureBtn]) b.setAttribute('aria-describedby', 'speak-rate-q');
  const bar = h('div', { class: 'ex-actions speak-actions' }, rate, saidBtn, skipBtn, againBtn, unsureBtn, goodBtn);
  // showVerdict hides bar.btn and appends Continue to bar.bar.
  const barCtl = { bar, btn: h('span', { hidden: true }) };
  let said = false;

  function ask(on) {
    for (const b of [againBtn, unsureBtn, goodBtn, rate]) b.hidden = !on;
  }

  function settle(node) {
    if (rateWord) rateWord.hidden = true;
    if (showWithWord(node, prompt && prompt.querySelector('.stack'), bar, root)) return;
    if (rateWord) rateWord.hidden = false;
    showAboveBar(node, bar, root);
  }

  const rec = recorderPanel({
    root, it, cx, pair, auto: true, done: listen.tip,
    onState(state) {
      saidBtn.hidden = !isOff(state) || said;
      ask(said && isOff(state));   // after a recording: when it has been heard (onHeard)
    },
    onTake: () => settle(rec.plays),
    onHeard() {
      if (!rate.hidden || answered) return;
      ask(true);
      if (rec.status.textContent === listen.tip) rec.status.textContent = '';   // the question says it now
      settle(rec.plays);
    },
  });

  // no microphone: the learner said it; now the model, and the same question (WRT-12)
  saidBtn.addEventListener('click', () => {
    said = true;
    rec.close();
    rec.node.querySelector('.speak-nomic').hidden = true;
    rec.status.textContent = listen.tip;
    saidBtn.hidden = true;
    ask(true);
    goodBtn.focus({ preventScroll: true });
    settle(rec.status);
    if (hasModel(it) && soundOn(cx)) {
      root.dataset.played = 'model';
      audio.play(it, { voice: cx.settings.voice || 'f', slow: !!cx.settings.slow }).then(() => pair.ok(), () => pair.fail());
    }
  });

  root.append(h('h2', { class: 'ex-title', text: 'Say it aloud' }), prompt, rec.node, bar);
  el.replaceChildren(root);
  autoplay(it, cx);
  rec.begin();

  function answer(value, id = value) {
    if (answered) return;
    answered = true;
    rec.close();
    rec.lockPlays(true);
    for (const b of [saidBtn, skipBtn, againBtn, unsureBtn, goodBtn]) b.disabled = true;
    root.dataset.answer = id;
    onAnswer(value);
  }
  skipBtn.addEventListener('click', () => answer('skip'));
  againBtn.addEventListener('click', () => answer('again'));
  unsureBtn.addEventListener('click', () => answer('again', 'unsure'));
  goodBtn.addEventListener('click', () => answer('good'));

  return {
    root,
    showResult(result) {
      revealRom(root);
      for (const b of [saidBtn, skipBtn, againBtn, unsureBtn, goodBtn, rate]) b.hidden = true;
      // Recordings can still be played back after rating.
      rec.lockPlays(false);
      // Q3d m4: "Not yet" is the learner's own rating, not the app's judgement: neutral wording.
      const self = result && !result.correct && !result.skipped && !result.close;
      showVerdict(root, barCtl, result, cx, [],
        self ? { word: SELF_AGAIN, icon: 'info', look: 'skipped' } : {});
    },
    destroy() { rec.destroy(); },
  };
}
