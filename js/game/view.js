// game/view.js: the "Sky Shield" screens (route #/game; GAME-PLAN.md sections 11 and 14). It only renders
// and forwards input: the rules live in game/core.js (Classic) and game/arcade.js (Arcade, whose run
// screen is game/arcade-view.js).
//
//   render(el, route) -> cleanup
//
// Screens: start (one Play button; every mode under "Change mode") -> run (canvas sky + DOM target labels + launcher buttons) -> end screen.
// Telugu goes in only through teNode (DESIGN 3). Tests drive a run through el.__game.

import * as store from '../store.js';
import * as content from '../content.js';
import * as audio from '../audio.js';
import { teNode } from '../ui/te.js';
import { h, icon, confidenceMark, ensureStyles } from '../ex/common.js';
import { applyMistakes } from '../session.js';
import * as srs from '../srs.js';
import { backLink, kolamGround, tabShell } from '../ui/back.js';
import { fold, sheetReady } from '../ui/one-play.js';
import { meaning } from '../ui/meaning.js';
import * as core from './core.js';
import * as arcade from './arcade.js';
import * as sfx from './sfx.js';
import * as music from './music.js';
import { gameStyles, gicon, gameStore, saveGame, scoreKey, leanPool, readColors, drawSky, drawCity, drawVignette, RunBase, reducedMotion } from './shared.js';
import { ArcadeRun, bigText, rootPx, sizeKey, stepDown } from './arcade-view.js';
import * as sprites from './sprites.js';
import { Fx, TEXT, endScene } from './fx.js';

const pan = x => Math.max(-0.8, Math.min(0.8, (x - 0.5) * 1.5));

// The two ways to play (GAME-PLAN section 14): Arcade first and the default.
const TYPES = [
  { id: 'arcade', title: 'Arcade', how: 'Tap the sky to fire. Answer to reload.' },
  { id: 'classic', title: 'Classic', how: 'Tap the matching answer. Tap a letter to hear it and aim at it.' },
];

// true for both ways to play
const MODE_TEXT = {
  l2s: 'See a letter, pick its sound.',
  s2l: 'Hear a sound, pick its letter.',
  w2m: 'See a word, pick its meaning.',
  m2w: 'See a meaning, pick the Telugu word.',
  lw: 'Hear a word, pick it from three.',
};
// what "Play" starts the first time: words as soon as there are enough of them, letters until then
const FIRST = ['w2m', 'l2s', 's2l'];

// S41 N4: one drawing per mode: what is shown, a small arrow, what is picked (32 x 24). A letter is a ring with its
// tick, a word is two rings, a sound is three arcs, a meaning is a filled speech bubble, hearing is an ear.
const RING = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/><path d="M${x - r * 0.75} ${y - r - 1.6}l${r * 0.6} 1.4 ${r * 1.1}-3.2"/>`;
const LETTER = x => RING(x, 13.5, 4.6);
const WORD = x => `<circle cx="${x - 2.9}" cy="13.8" r="3"/><circle cx="${x + 3.1}" cy="13.8" r="3"/><path d="M${x - 5.4} 8.8l2.2 1 3.4-3.2"/>`;
const SOUND = x => `<path d="M${x - 4} 11v4M${x - 0.6} 8.4a7 7 0 0 1 0 9.2M${x + 2.8} 5.8a11 11 0 0 1 0 14.4"/>`;
const MEANING = x => `<path d="M${x - 5.6} 7h11.2v9.4h-6.4l-3 3v-3h-1.8zM${x - 2.6} 10.3h5.2M${x - 2.6} 13.2h3.2"/>`;
const EAR = x => `<path d="M${x - 4.6} 10.6a4.8 4.8 0 0 1 9.6 0c0 3.4-3.2 3.8-3.6 6.6-.4 2.6-3.8 2.8-4.6.4M${x - 1.6} 10.8a1.9 1.9 0 0 1 3.6-.6c.4 1.4-1.4 1.8-1.4 3.2"/>`;
const TO = '<path d="M17.6 11l2.4 2.4-2.4 2.4"/>';
const MODE_ART = {
  l2s: LETTER(8) + TO + SOUND(29), s2l: SOUND(8) + TO + LETTER(29.5),
  w2m: WORD(8) + TO + MEANING(29.5), m2w: MEANING(8) + TO + WORD(29.5),
  lw: EAR(8) + TO + '<g class="game-art-dots"><circle cx="27" cy="7" r="1.7"/><circle cx="27" cy="13.4" r="1.7"/><circle cx="27" cy="19.8" r="1.7"/></g><path d="M31.4 7h3.6M31.4 13.4h3.6M31.4 19.8h3.6"/>',
};
function modeArt(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 37 26', class: 'game-art', 'aria-hidden': 'true', focusable: 'false' })) s.setAttribute(k, v);
  s.innerHTML = MODE_ART[name];
  return s;
}

/** Fewer than 6 letters of one's own yet. S41 N1: `met` counts plain letters only, so the line says how many and why. A
 *  sign is never drawn bare, so it stands on its carrier. */
function fallbackLine({ met, letters }) {
  const min = core.RULES.minMet, till = ` Until then you play with the first ${letters.length}.`;
  if (!met) return h('span', { text: `Learn ${min} letters to play with your own.${till}` });
  return h('span', {}, `You have ${met} of the ${min} letters you need to play with your own. Signs, like the one in `,
    teNode('కా', { class: 'game-note-te' }), `, don’t count here.${till}`);
}

/** One full-width button with the room of the end screen's button row. */
function wideRow(btn) {
  const row = h('div', { class: 'game-end-actions' }, btn);
  row.style.gridTemplateColumns = '1fr';
  return row;
}

// ---- the screen ---------------------------------------------------------------------------------

export async function render(el) {
  gameStyles();
  ensureStyles();
  const folds = sheetReady('fold.css');
  let lost = null;
  const [letters, index] = await Promise.all([
    content.loadLetters().catch(e => { lost = e; return null; }),
    content.loadIndex().catch(() => null),
  ]);
  if (!letters && !index && lost && lost.load) throw lost;   // S43 V4: nothing to play with: main.js shows "Could not load this"
  const units = index ? await Promise.all((index.units || []).map(u => content.loadUnit(u.id).catch(() => null))) : [];
  const progress = store.get('progress');
  const pools = { ...core.letterPool(letters, progress), ...core.wordPool(units, progress) };

  await folds;

  sfx.setMuted(!!gameStore().mute);
  const undoDuck = sfx.attach(audio.element());
  music.setOn(gameStore().music !== false);
  const undoMusicDuck = music.attach(audio.element());

  let run = null; // the live run (see startRun)
  const isArcade = () => !!(run && run.state && run.state.game === 'arcade');
  const api = {
    pools,
    get state() { return run && run.state; },
    get screen() { return el.querySelector('[data-game-screen]')?.dataset.gameScreen || null; },
    /** opts: seed, manual, relaxed, game ('classic' by default here; 'arcade'). */
    start: (mode, opts = {}) => startRun(mode, opts),
    tap: i => run && !isArcade() && run.press(i),
    right: () => (run ? (isArcade() ? run.state.card?.right ?? -1 : core.rightLauncher(run.state)) : -1),
    fire: (x, y) => (isArcade() ? run.fireAt(x, y) : []),
    answer: i => (isArcade() ? run.pick(i) : []),
    rightAnswer: () => (isArcade() && run.state.card ? run.state.card.right : -1),
    advance: secs => run && run.advance(secs),
    manual: on => { if (run) run.manual = !!on; },
    pause: () => run && run.setPaused(true),
    resume: () => run && run.setPaused(false),
    sfx,
  };
  el.__game = api;

  function stopRun() {
    if (run) { run.stop(); run = null; }
  }

  // S39 S7: a window with room for two columns (game.css has the same line)
  const roomy = () => { try { return matchMedia('(min-width: 48em) and (min-height: 600px)').matches; } catch { return false; } };
  // S39 S8: a switch with the look of the ones in Settings: the words, then the track
  const option = (input, title, note) => {
    input.setAttribute('role', 'switch');
    input.setAttribute('aria-describedby', `${input.id}-n`);
    return h('label', { class: 'game-option', for: input.id },
      h('span', { class: 'game-option-text' }, h('span', { class: 'game-option-title', text: title }),
        h('span', { class: 'game-option-note', id: `${input.id}-n`, text: note })),
      input, h('span', { class: 'game-track', 'aria-hidden': 'true' }, h('span', { class: 'game-thumb' })));
  };

  function showModes() {
    stopRun();
    const g = gameStore();
    let type = g.last && g.last.type === 'classic' ? 'classic' : 'arcade';
    const can = m => !!core.MODES[m] && core.modeStatus(m, pools).ok;
    const pick = g.last && can(g.last.mode) ? g.last.mode : FIRST.find(can);
    const relaxed = h('input', { type: 'checkbox', id: 'game-relaxed', class: 'game-check' });
    relaxed.checked = !!(g.last && g.last.relaxed);
    const sound = h('input', { type: 'checkbox', id: 'game-sound', class: 'game-check' });
    sound.checked = !g.mute;
    sound.addEventListener('change', () => {
      saveGame(x => { x.mute = !sound.checked; });
      sfx.setMuted(!sound.checked);
    });
    const tune = h('input', { type: 'checkbox', id: 'game-music', class: 'game-check' });
    tune.checked = music.isOn();
    tune.addEventListener('change', () => {
      saveGame(x => { x.music = tune.checked; });
      music.setOn(tune.checked);
    });

    const types = TYPES.map(t => {
      const input = h('input', { type: 'radio', name: 'game-type', value: t.id, id: `game-type-${t.id}`, class: 'game-radio', 'data-type': t.id });
      input.checked = t.id === type;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        type = t.id;
        saveGame(x => { x.last = { ...(x.last || {}), type }; });
        refresh();
      });
      return h('label', { class: 'game-type', for: `game-type-${t.id}` }, input,
        h('span', { class: 'game-type-text' },
          h('span', { class: 'game-type-title' }, icon('tick', 'game-type-tick'), t.title),   // S41 N4: chosen is not colour alone
          h('span', { class: 'game-type-how', 'data-how': t.id, text: t.how }),
          // a11y phase 4: the keys, read with the row and shown in place of the tap line while keyboard focus is here
          t.id === 'arcade' ? h('span', { class: 'game-type-keys', 'data-keys': '', text: 'Space fires. Keys 1 to 3 answer.' }) : null));
    });

    const cards = [];
    const card = mode => {
      const st = core.modeStatus(mode, pools);
      const desc = h('span', { class: 'game-mode-desc' });
      const meta = h('span', { class: 'game-mode-meta' });
      const btn = h('button', {
        type: 'button', class: 'game-mode', 'data-mode': mode, 'data-locked': st.ok ? null : 'true',
        'aria-disabled': st.ok ? null : 'true', 'aria-current': mode === pick ? 'true' : null,   // S41 N4: the one Play starts
      },
      h('span', { class: 'game-mode-icon' }, modeArt(mode)),
      h('span', { class: 'game-mode-text' },
        h('span', { class: 'game-mode-title', text: core.MODES[mode].title }), desc, meta),
      st.ok ? (mode === pick ? h('span', { class: 'game-mode-on', 'data-on': '' }, icon('tick')) : null) : gicon('lock', 'game-mode-lock'));
      btn.addEventListener('click', () => {
        if (!st.ok) return;
        startRun(mode, { relaxed: relaxed.checked, game: type });
      });
      cards.push({ mode, st, desc, meta });
      return h('li', {}, btn);
    };
    function refresh() {
      const now = gameStore();
      const played = cards.some(c => now.runs[scoreKey(type, c.mode)]);   // S41 N4: five times "Not played yet" says nothing
      for (const { mode, st, desc, meta } of cards) {
        const k = scoreKey(type, mode);
        const best = now.best[k], runs = now.runs[k];
        desc.textContent = MODE_TEXT[mode];
        meta.textContent = st.ok
          ? (runs ? `Best ${best || 0} · ${runs} ${runs === 1 ? 'run' : 'runs'}` : played ? 'Not played yet' : '')
          : st.reason;
      }
      if (!pick) return;
      const best = now.best[scoreKey(type, pick)];
      chosen.replaceChildren(
        h('strong', { text: core.MODES[pick].title }), ` · ${TYPES.find(t => t.id === type).title}`,
        ...(best ? [` · Best ${best}`] : []), h('br'), MODE_TEXT[pick]);
    }
    const chosen = h('p', { class: 'game-chosen', id: 'game-chosen', 'data-pick': pick || null });
    const playBtn = h('button', { type: 'button', class: 'btn btn-main game-go', 'data-play-now': '', 'aria-describedby': 'game-chosen',
      text: 'Play', onclick: () => startRun(pick, { relaxed: relaxed.checked, game: type }) });

    // UX-19: one button; the ways to play, the modes and the switches wait in the fold
    const more = fold({ title: 'Change mode', id: 'game-more', cls: 'game-more', open: !pick || roomy() },
      h('fieldset', { class: 'game-types' },
        h('legend', { class: 'game-group', text: 'Way to play' }),
        h('div', { class: 'game-type-list' }, ...types)),
      h('h3', { class: 'game-group', text: 'Letters' }),
      pools.fallback ? h('p', { class: 'game-note', 'data-fallback': '' }, icon('info'),
        fallbackLine(pools)) : null,
      h('ul', { class: 'game-mode-list' }, card('l2s'), card('s2l')),
      h('h3', { class: 'game-group', text: 'Words' }),
      h('ul', { class: 'game-mode-list' }, card('w2m'), card('m2w'), card('lw')),
      h('div', { class: 'game-options' },
        option(relaxed, 'Relaxed', 'Towns take no damage'),
        option(sound, 'Sound effects', 'Speech always plays'),
        option(tune, 'Music', 'Quieter while a letter is spoken')));
    // S39 S7: from 48em the modes stand open beside the start, and a kolam floor takes what is left of the window
    const screen = h('section', { class: 'game-modes has-ground', 'data-game-screen': 'modes' },
      backLink('#/practice', 'Practice'),
      h('div', { class: 'game-cols' },
        h('div', { class: 'game-lead' },
          h('h1', { class: 'screen-title', text: 'Sky Shield' }),
          h('p', { class: 'game-intro', text: 'Meteors fall toward the towns. Stop them with what you know.' }),
          ...(pick ? [chosen, wideRow(playBtn)] : []), kolamGround()),
        more));
    refresh();
    el.replaceChildren(screen);
    tabShell(screen);   // S43 V3
    const head = screen.querySelector('h1');
    head.setAttribute('tabindex', '-1');
    try { head.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function startRun(mode, opts = {}) {
    stopRun();
    const shell = document.getElementById('shell');
    if (shell) shell.dataset.layout = 'focus';   // the whole window, whatever the start screen stood in
    const type = opts.game === 'arcade' ? 'arcade' : 'classic';
    const seed = (opts.seed ?? globalThis.__gameSeed ?? Date.now()) >>> 0;
    const relaxed = !!opts.relaxed;
    saveGame(x => { x.last = { mode, relaxed, type }; });
    const hooks = {
      onEnd: () => { if (run && run.state === state) showEnd(mode, state, type); },
      onQuit: () => showModes(),
    };
    const words = leanPool(pools.words, { mode, mistakes: store.get('mistakes'),
      due: srs.due(store.get('cards'), new Date()), rand: core.makeRng(seed ^ 0x5eed) });
    let state;
    if (type === 'arcade') {
      state = arcade.createArcade({ letters: pools.letters, words, mode, seed, relaxed });
      run = new ArcadeRun(el, state, hooks);
    } else {
      state = core.createRun({
        letters: pools.letters, words, sentences: pools.sentences, mode, seed, relaxed,
      });
      run = new Run(el, state, hooks);
    }
    if (opts.manual) run.manual = true;
    audio.preload(state.set);
    run.begin();
    if (!opts.manual) music.start(1);
    return state;
  }

  function showEnd(mode, state, type = 'classic') {
    music.stop();
    const key = scoreKey(type, mode);
    const prev = gameStore().best[key] || 0;
    const g = saveGame(x => {
      x.runs[key] = (x.runs[key] || 0) + 1;
      x.best[key] = Math.max(x.best[key] || 0, state.score);
    });
    const r = run;
    if (r) r.stop(false);
    run = null;
    const waves = type === 'arcade' ? state.R.waves : core.RULES.waves;
    const won = state.wavesCleared >= waves;
    const entryOf = type === 'arcade' ? arcade.entryOf : core.entryOf;
    const missed = state.missed.map(id => entryOf(state, id)).filter(Boolean);
    const list = h('ul', { class: 'game-missed' });
    for (const e of missed) {
      const play = h('button', { type: 'button', class: 'btn btn-quiet game-play', 'data-play': e.id },
        icon('play'), h('span', { class: 'visually-hidden', text: 'Play' }));
      play.addEventListener('click', () => { audio.play(e).catch(err => { play.dataset.failed = 'true'; play.title = 'The sound could not play'; return err; }); });
      if (!e.audio) play.disabled = true;
      const conf = e.confidence === 'low' ? confidenceMark('low', e.source) : null;
      list.append(h('li', { class: 'game-missed-row', 'data-id': e.id },
        h('span', { class: 'game-missed-text', 'data-card': '' },
          teNode(e.te, { class: e.kind === 'letter' ? 'game-missed-te is-letter' : 'game-missed-te' }),
          e.rom ? h('span', { class: 'rom', text: e.rom }) : null,
          e.en ? h('span', { class: 'game-missed-en', text: meaning(e) }) : null,
          conf),
        play));
    }
    const stat = (k, v, attr) => h('div', { class: 'game-end-stat', [attr]: String(v) },
      h('span', { class: 'game-end-v', text: String(v) }), h('span', { class: 'game-end-k', text: k }));
    const isBest = state.score > prev && state.score > 0;
    // the words join the mistakes list when the learner asks for them, once per run
    let sent = false;
    const practise = missed.length ? h('a', { class: 'btn btn-secondary game-practise', href: '#/review?go=mistakes', 'data-practise': '' },
      'Practise these in Review') : null;
    if (practise) {
      practise.addEventListener('click', () => {
        if (sent) return;
        sent = true;
        store.set('mistakes', applyMistakes(store.get('mistakes'), Object.fromEntries(missed.map(e => [e.id, 'wrong']))));
      });
    }
    const missedTitle = type === 'arcade' ? 'Answered wrong' : 'Missed';
    const typeTitle = TYPES.find(t => t.id === type).title;
    // S40: a run with no answer in it, right or wrong, gets no praise and no fireworks: it says so and offers Relaxed
    const idle = !(type === 'arcade' ? state.rights : state.hits) && !state.wrong;
    const calm = idle && won;   // a relaxed run ends with every town standing, whatever was done
    const again = relaxed => () => startRun(mode, { relaxed, game: type });
    const none = !idle ? (type === 'arcade' ? 'No wrong answers. Well played.' : 'Nothing missed. Well played.')
      : state.relaxed ? 'You did not answer anything in this run. Play again when you have a few minutes.'
        : 'You did not answer anything in this run. In a Relaxed run the towns take no damage, so there is time to answer.';
    const screen = h('section', { class: 'game-end', 'data-game-screen': 'end', 'data-won': String(won), 'data-idle': String(idle), 'data-game': type },
      h('h1', { class: 'screen-title', text: calm ? 'The run is over' : won ? 'All waves cleared' : 'The towns have fallen' }),
      h('p', { class: 'game-end-mode', text: `${typeTitle} · ${core.MODES[mode].title}${state.relaxed ? ' · Relaxed' : ''}` }),
      // the tiles wrap at 200 % text on a small phone instead of running off the side
      h('div', { class: 'game-end-stats', style: 'grid-template-columns: repeat(auto-fit, minmax(min(100%, 5.5rem), 1fr))' },
        stat('Score', state.score, 'data-score'),
        stat('Best streak', state.bestStreak, 'data-best-streak'),
        stat('Waves cleared', `${state.wavesCleared} of ${waves}`, 'data-waves')),
      h('p', { class: 'game-end-best', 'data-best': String(g.best[key]) },
        isBest && !idle ? h('strong', { text: 'New best score. ' }) : null, `Best for this mode: ${g.best[key]}`),
      idle ? h('h2', { class: 'game-group', text: 'Nothing answered this time' }) : null,
      idle ? h('p', { class: 'game-none', text: none }) : null,
      idle && !missed.length ? null : h('h2', { class: 'game-group', text: missed.length ? `${missedTitle} (${missed.length})` : missedTitle }),
      missed.length ? list : idle ? null : h('p', { class: 'game-none', text: none }),
      practise ? wideRow(practise) : null,
      h('div', { class: 'game-end-actions' },
        h('button', { type: 'button', class: 'btn btn-main', 'data-again': '', onclick: again(state.relaxed) }, 'Play again'),
        idle && !state.relaxed ? h('button', { type: 'button', class: 'btn btn-secondary', 'data-relaxed-run': '', onclick: again(true) }, 'Play Relaxed') : null,
        h('a', { class: `btn ${idle && !state.relaxed ? 'btn-quiet' : 'btn-secondary'}`, href: '#/practice', 'data-done': '' }, 'Done')));
    // a strip of night sky over the result: fireworks after a win, embers drifting down after a loss
    const sky = h('canvas', { class: 'game-end-sky', 'aria-hidden': 'true', 'data-end-sky': '' });
    if (!calm) screen.prepend(sky);
    el.replaceChildren(screen);
    try {
      // a win shows the towns standing under fireworks; a loss, every town burning under a red sky
      const towns = state.towns.map(() => (won ? 2 : 0));
      const relaxed = false;
      const flash = [0, 0, 0, 0];
      const rm = reducedMotion();
      let col = null;
      endScene(sky, {
        won, reduced: rm,
        draw: (c, W, H, anim, fx) => {
          if (!col) col = readColors(sky);
          const ground = Math.round(H * 0.66);
          drawSky(c, W, H, col);
          if (!won) {
            const g = c.createLinearGradient(0, H * 0.3, 0, H);
            g.addColorStop(0, 'rgba(226,61,61,0)');
            g.addColorStop(0.7, 'rgba(226,90,40,0.28)');
            g.addColorStop(1, 'rgba(255,138,31,0.4)');
            c.fillStyle = g;
            c.fillRect(0, H * 0.3, W, H * 0.7);
          }
          drawCity(c, { W, H, ground, col, anim, reduced: rm, towns, relaxed, flash, townX: core.TOWN_X, light: fx });
        },
      });
    } catch { /* decoration only */ }
    const head = screen.querySelector('h1');
    head.setAttribute('tabindex', '-1');
    try { head.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  showModes();

  return () => {
    stopRun();
    audio.stop();
    undoDuck();
    undoMusicDuck();
    sfx.close();
    music.close();
    delete el.__game;
  };
}

// ---- a run (Classic) -----------------------------------------------------------------------------

class Run extends RunBase {
  constructor(root, state, hooks) {
    super(root, state, hooks);
    this.rockets = [];      // {x0,y0,x1,y1,t,dur,wide}
    this.blasts = [];       // {x,y,t,big}
    this.sparks = [];       // flying bits (sprites.js)
    this.shake = 0;
    this.flash = [0, 0, 0, 0];
    this.chips = new Map(); // tid -> element
    this.labels = [];
    this.fx = new Fx(this.reduced);   // particles, rings, lights, pixel texts (fx.js)
    this.trailAcc = 0;
    this.alarmed = false;
    this.build();
  }

  build() {
    const s = this.state;
    const words = core.MODES[s.mode].kind === 'words';
    this.wideBadge = h('span', { class: 'game-wide', hidden: true, text: 'Wide shot ready' });
    const hud = this.makeHud();
    this.canvas = h('canvas', { class: 'game-canvas', 'aria-hidden': 'true' });
    this.layer = h('div', { class: 'game-targets' });
    this.overlay = h('div', { class: 'game-overlay', hidden: true });
    this.field = h('div', { class: 'game-field' }, this.canvas, this.layer, this.wideBadge, this.overlay);
    this.pad = h('div', { class: `game-launchers${words ? ' is-words' : ''}` });
    this.live = h('div', { class: 'visually-hidden', 'aria-live': 'polite', 'data-live': '' });
    this.screen = h('section', { class: 'game-run', 'data-game-screen': 'run', 'data-game': 'classic', 'data-mode': s.mode, 'data-phase': s.phase },
      h('h1', { class: 'visually-hidden', text: `Sky Shield: ${core.MODES[s.mode].title}` }), hud, this.field, this.pad, this.live);
    this.root.replaceChildren(this.screen);
    this.listen();
  }

  key(e) {
    if (/^[1-4]$/.test(e.key)) {
      e.preventDefault();
      this.press(Number(e.key) - 1);
    }
  }

  stepRules(d) { return core.step(this.state, d); }
  entry(id) { return core.entryOf(this.state, id); }
  keepOverlay(kind) {
    if (kind === 'reveal') return this.state.phase === 'freeze';
    return super.keepOverlay(kind);
  }

  begin() {
    this.resize();
    this.syncLaunchers();
    this.syncHud();
    this.say(`Wave 1 of ${core.RULES.waves}.`);
    if (this.W) this.fx.title('WAVE 1', this.W, this.H);
    this.loop();
  }

  // -- input --
  press(i) {
    if (this.ended || this.paused) return;
    const btn = this.pad.children[i];
    const from = btn ? this.launcherPoint(btn) : { x: 0.5, y: 1 };
    const right = core.rightLauncher(this.state), said = this.state.launchers.slice();
    const evs = core.tap(this.state, i);
    // S41 N7: only this one turns red. S44 D2: it says "Wrong", and the right one "Answer", as in Arcade
    if (evs.some(e => e.type === 'miss' || e.type === 'bossWrong')) {
      this.marks = { wrong: i, right, said };
      if (said[right] != null) this.say(`Wrong. The answer is launcher ${right + 1}.`);
    } else if (evs.length) this.marks = null;
    if (evs.length) sfx.play('launch');
    for (const e of evs) {
      if (e.type === 'hit' || e.type === 'crack') {
        this.rocket(from, e, e.type === 'hit' && e.wide && e.wide.length > 0);
      }
    }
    this.handle(evs);
    this.sync();
    this.draw();
  }

  // -- events from core --
  handle(events) {
    const s = this.state;
    const m = core.MODES[s.mode];
    const fx = this.fx, on = !!this.W;
    const g = on ? this.geom() : null;
    for (const e of events) {
      switch (e.type) {
        case 'spawn': {
          this.addChip(e);
          if (e.boss) this.speak(e.id);
          sfx.play(e.boss ? 'boss' : 'entry', { pan: pan(e.x) });
          if (on) {
            const q = this.px(e.x, 0);
            fx.entry(q.x, q.y + 6);
            if (e.boss) {
              fx.warn(Math.max(30, Math.min(g.W - 30, q.x)), q.y + 40, '!');
              fx.text('BOSS', g.W / 2, g.ground * 0.3, { cols: TEXT.pink, scale: 4, life: 1.3, rise: 0 });
            }
          }
          break;
        }
        case 'hit': {
          this.dropChip(e.tid);
          sfx.play('hit');
          for (const o of e.wide || []) {
            this.dropChip(o.tid);
            this.blasts.push({ x: o.x, y: o.y, t: 0, big: true });
            if (on) { const q = this.px(o.x, o.y); fx.explode(q.x, q.y, 60, 'big'); fx.shatter(q.x, q.y, 30); }
          }
          if (on && (e.wide || []).length) fx.text('WIDE SHOT', g.W / 2, g.ground * 0.42, { cols: TEXT.cool, scale: 3, life: 1, rise: -10 });
          if (m.show !== 'audio' && !e.boss) this.speak(e.id);
          if (e.boss) { this.speak(e.id); this.say('The sentence is complete.'); }
          break;
        }
        case 'crack': {
          sfx.play('hit');
          const chip = this.chips.get(e.tid);
          if (chip) this.fillBoss(chip);
          if (on) {
            const t = s.targets.find(q => q.tid === e.tid);
            const q = t && t._px ? t._px : this.px(e.x, e.y);
            fx.debris(q.x, q.y, 6, { speed: 130, cols: ['#A85C7E', '#7A3E5A', '#4E2439'] });
            fx.sparks(q.x, q.y, 8, 140, { col: 'pink' });
          }
          break;
        }
        case 'wide': this.say('Wide shot.'); break;
        case 'wideReady': {
          sfx.play('ready');
          if (on) fx.text('WIDE SHOT READY', g.W / 2, g.ground - 30, { cols: TEXT.cool, scale: 2, life: 1.4, rise: -12 });
          this.say('Wide shot ready.');
          break;
        }
        case 'miss':
        case 'bossWrong': {
          sfx.play('wrong');
          const chip = this.chips.get(e.tid);
          if (chip) chip.classList.add('is-hot');
          if (chip && !this.reduced) { chip.classList.remove('is-shake'); void chip.offsetWidth; chip.classList.add('is-shake'); }
          break;
        }
        case 'land': {
          this.dropChip(e.tid);
          sfx.play('land', { pan: pan(e.x) });
          this.flash[e.town] = 0.6;
          if (!this.reduced) this.shake = 0.35;
          this.blasts.push({ x: e.x, y: 1, t: 0, big: true, land: true });
          if (on) fx.impact(e.x * g.W, g.ground, { size: 52 });
          if (!s.relaxed && e.hp === 0) {
            sfx.play('crumble', { pan: pan(e.x) });
            if (on) fx.collapse(core.TOWN_X[e.town] * g.W, g.H, Math.min(g.W * 0.22, 140));
          }
          if (!s.relaxed && !this.alarmed && s.towns.filter(t => t > 0).length === 1) {
            this.alarmed = true;
            sfx.play('alarm');
            if (on) fx.text('LAST TOWN', g.W / 2, g.ground * 0.55, { cols: TEXT.red, scale: 3, life: 1.6, rise: 0 });
          }
          this.reveal(e.id, e.boss);
          break;
        }
        case 'waveClear': {
          sfx.play('wave');
          if (e.repaired != null) {
            sfx.play('repair');
            if (on) fx.repair(core.TOWN_X[e.repaired] * g.W, g.ground, Math.min(g.W * 0.22, 140));
          }
          const fix = e.repaired != null ? ' A town was repaired.' : '';
          this.showOverlay('banner', h('div', { class: 'game-banner', 'data-banner': String(e.wave) },
            h('span', { class: 'game-banner-title', text: `Wave ${e.wave} cleared` }),
            h('span', { class: 'game-banner-note', text: `+${core.RULES.waveBonus} points.${fix}` })));
          this.say(`Wave ${e.wave} cleared. Score ${s.score}.${fix}`);
          break;
        }
        case 'waveStart': {
          this.hideOverlay('banner');
          music.setWave(e.wave);
          if (e.wave > 1) this.say(`Wave ${e.wave} of ${core.RULES.waves}.`);
          if (e.wave > 1) {
            sfx.play('start');
            const last = e.wave >= core.RULES.waves;
            if (on) fx.title(last ? 'FINAL WAVE' : `WAVE ${e.wave}`, g.W, g.H, { cols: last ? TEXT.hot : TEXT.gold });
          }
          break;
        }
        case 'end': {
          this.ended = true;
          sfx.play(e.wavesCleared >= core.RULES.waves ? 'win' : 'over');
          this.say(`Run over. Score ${e.score}.`);
          // let the live region speak before the screen changes
          const go = () => this.hooks.onEnd();
          if (this.manual) go(); else setTimeout(go, 600);
          break;
        }
        default: break;
      }
    }
    if (s.phase === 'play' && this.overlayKind === 'reveal') this.hideOverlay('reveal');
  }

  reveal(id, boss) {
    const e = core.entryOf(this.state, id);
    if (!e) return;
    const kids = [h('span', { class: 'game-card-kicker', text: boss ? 'The sentence was' : 'The answer was' }),
      teNode(e.te, { class: e.kind === 'letter' ? 'game-reveal-te is-letter' : 'game-reveal-te' })];
    if (e.rom) kids.push(h('span', { class: 'rom game-reveal-rom', text: e.rom }));
    if (e.en && e.kind !== 'letter') kids.push(h('span', { class: 'game-reveal-en', text: meaning(e) }));
    const card = h('div', { class: 'game-card game-reveal', 'data-reveal': id, 'data-card': '' }, ...kids);
    this.showOverlay('reveal', card);
    // S42 S3: smaller until each word is whole on its line and the card stays inside the sky, off the launchers
    const room = this.field.clientHeight - 16;
    const fit = () => { if (room > 0 && card.isConnected) stepDown(card, '--fs-r', [], () => card.offsetHeight <= room && kids.every(k => k.scrollWidth <= k.clientWidth)); };
    fit();
    document.fonts.ready.then(fit);
    this.speak(id);
    const said = e.kind === 'letter' ? `“${e.rom}”` : (e.rom ? `“${e.en}”, said ${e.rom}` : `“${e.en}”`);
    this.say(`A meteor hit a town. The answer was ${said}.`);
  }

  // -- DOM sync --
  sync() {
    this.syncChips();
    this.syncLaunchers();
    this.syncHud();
    this.screen.dataset.phase = this.state.phase;
  }

  syncHud() {
    const s = this.state;
    this.writeHud(core.RULES.waves, core.RULES.towns * core.RULES.townHp);
    this.wideBadge.hidden = !s.wideReady;
    this.pad.classList.toggle('is-wide', !!s.wideReady);
  }

  launcherLabel(text) {
    const m = core.MODES[this.state.mode];
    const kind = this.state.bossTarget ? 'te' : m.ans;
    if (kind === 'te') return teNode(text, { class: m.kind === 'letters' ? 'game-lab-te is-letter' : 'game-lab-te' });
    return h('span', { class: kind === 'rom' ? 'game-lab-rom' : 'game-lab-en', text });
  }

  // The marks stay until the next pick, as long as they are still true of what falls now.
  markOf(i) {
    const m = this.marks, s = this.state;
    if (!m || (i !== m.wrong && i !== m.right)) return '';
    const held = s.phase === 'freeze' || s.jam[m.wrong] > 0;
    if (!held && core.rightLauncher(s) !== m.right) { this.marks = null; return ''; }
    if (s.launchers[i] !== m.said[i]) return '';
    return i === m.wrong ? 'wrong' : 'answer';
  }

  syncLaunchers() {
    const s = this.state;
    const want = s.launchers;
    const n = core.launcherCount(s.wave);
    if (this.pad.children.length !== n) {
      this.pad.replaceChildren();
      for (let i = 0; i < n; i++) {
        const b = h('button', { type: 'button', class: 'game-launcher', 'data-launcher': String(i) },
          h('span', { class: 'game-key', 'aria-hidden': 'true', text: String(i + 1) }),
          h('span', { class: 'visually-hidden', text: `Launcher ${i + 1}: ` }),
          h('span', { class: 'game-lab' }),
          h('span', { class: 'game-mark' }),
          h('span', { class: 'game-jam', 'aria-hidden': 'true' }));
        b.addEventListener('click', () => this.press(i));
        this.pad.append(b);
      }
      this.labels = [];
    }
    [...this.pad.children].forEach((b, i) => {
      const text = want[i] ?? null;
      if (this.labels[i] !== text) {
        const lab = b.querySelector('.game-lab');
        lab.replaceChildren(text == null ? '' : this.launcherLabel(text));
        b.dataset.answer = text == null ? '' : 'set';
      }
      const jam = s.jam[i] || 0;
      const jammed = jam > 0;
      b.classList.toggle('is-jammed', jammed);
      const mark = this.markOf(i);
      if ((b.dataset.mark || '') !== mark) {
        b.dataset.mark = mark;
        b.classList.toggle('is-wrong', mark === 'wrong');
        b.classList.toggle('is-answer', mark === 'answer');
        b.querySelector('.game-mark').replaceChildren(...(mark ? [icon(mark === 'wrong' ? 'cross' : 'tick'), h('span', { text: mark === 'wrong' ? 'Wrong' : 'Answer' })] : []));
      }
      const still = s.phase === 'freeze';   // S42 S3: while the answer is shown a tap does nothing, and it looks so
      if (jammed || still || text == null) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
      b.style.setProperty('--jam', String(jam / core.RULES.jam));
    });
    const changed = want.some((t, i) => this.labels[i] !== t) || this.labels.length !== want.length;
    this.labels = want.slice();
    if (changed) this.fit();
  }

  // S38 V5: the words on the launchers are as large as they fit; with large text half of the run stays sky
  fit() {
    if (!this.field.clientHeight) return;
    this.fitKey = sizeKey();
    const big = bigText();
    this.screen.classList.toggle('is-large', big);
    stepDown(this.pad, '--fs-a', [...this.pad.querySelectorAll('.game-lab')],
      () => !big || this.field.clientHeight >= this.screen.clientHeight * 0.5);
  }

  addChip(e) {
    const s = this.state;
    const ent = core.entryOf(s, e.id);
    const m = core.MODES[s.mode];
    let chip;
    if (e.boss) {
      chip = h('div', { class: 'game-chip is-boss', 'data-tid': String(e.tid), 'data-id': e.id },
        h('span', { class: 'game-chip-en', text: ent.en }),
        h('span', { class: 'game-boss-built' }),
        h('span', { class: 'game-boss-left' }));
      this.fillBoss(chip);
    } else if (ent.show.kind === 'audio') {
      chip = h('button', { type: 'button', class: 'game-chip is-tap is-audio', 'data-tid': String(e.tid), 'data-id': e.id, 'aria-label': 'Aim here and play the sound' },
        gicon('speaker'));
      chip.addEventListener('click', () => this.aim(e.tid));
    } else if (ent.show.kind === 'te') {
      chip = h('button', { type: 'button', class: 'game-chip is-tap', 'data-tid': String(e.tid), 'data-id': e.id },
        teNode(ent.show.text, { class: m.kind === 'letters' ? 'game-chip-te is-letter' : 'game-chip-te' }),
        h('span', { class: 'visually-hidden', text: ': aim here and play the sound' }));
      chip.addEventListener('click', () => this.aim(e.tid));
    } else {
      chip = h('div', { class: 'game-chip', 'data-tid': String(e.tid), 'data-id': e.id },
        h('span', { class: 'game-chip-en', text: ent.show.text }));
    }
    this.layer.append(chip);
    this.chips.set(e.tid, chip);
    this.place(chip, s.targets.find(t => t.tid === e.tid));
    if (bigText()) this.parted();
  }

  // Large words must not lie over each other in the sky: they give way together, down to about the normal size.
  parted() {
    const all = [...this.chips].map(([tid, c]) => [c, this.state.targets.find(t => t.tid === tid)]);
    const apart = () => {
      for (const [c, t] of all) this.place(c, t);
      const at = all.map(([c]) => c.getBoundingClientRect());
      return at.every((a, i) => at.slice(i + 1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
    };
    stepDown(this.layer, '--fs-c', [], apart, 1, 14 / rootPx());
  }

  fillBoss(chip) {
    const t = this.state.bossTarget;
    if (!t) return;
    const built = chip.querySelector('.game-boss-built');
    const done = t.words.slice(0, t.next);
    built.replaceChildren(done.length ? teNode(done.join(' '), { class: 'game-boss-te' }) : '');
    chip.querySelector('.game-boss-left').textContent = `${t.words.length - t.next} of ${t.words.length} words left`;
    chip.style.setProperty('--crack', String(t.next / t.words.length));
  }

  dropChip(tid) {
    const c = this.chips.get(tid);
    if (c) { c.remove(); this.chips.delete(tid); }
  }

  // Tap a target: aim the launchers at it and hear it.
  aim(tid) {
    if (this.ended || this.paused || this.state.phase !== 'play') return;
    const t = this.state.targets.find(x => x.tid === tid);
    if (!t || !core.aimAt(this.state, tid)) return;
    this.spoken = tid;
    this.speak(t.id);
    this.sync();
  }

  syncChips() {
    const live = new Set();
    const at = this.state.bossTarget ? null : core.aimed(this.state);
    for (const t of this.state.targets) {
      live.add(t.tid);
      const c = this.chips.get(t.tid);
      if (c) { this.place(c, t); c.classList.toggle('is-aim', t === at); }
    }
    // Sound modes: the aimed target speaks when the aim moves to it (one voice at a time).
    if (at && this.state.phase === 'play' && this.spoken !== at.tid && core.MODES[this.state.mode].show === 'audio') {
      this.spoken = at.tid;
      this.speak(at.id);
    }
    for (const tid of [...this.chips.keys()]) if (!live.has(tid)) this.dropChip(tid);
  }

  geom() {
    const W = this.W || this.field.clientWidth || 1, H = this.H || this.field.clientHeight || 1;
    const ground = H - Math.min(96, H * 0.16);
    return { W, H, top: 40, ground };
  }

  // field units -> pixels (chip centre)
  px(x, y) {
    const g = this.geom();
    return { x: x * g.W, y: g.top + y * (g.ground - g.top) };
  }

  place(chip, t) {
    if (!t) return;
    const g = this.geom();
    const p = this.px(t.x, t.y);
    const w = chip.offsetWidth || 60;
    const hh = chip.offsetHeight || 60;
    const x = Math.max(w / 2 + 4, Math.min(g.W - w / 2 - 4, p.x));
    const sh = this.shake > 0 && !this.reduced ? (Math.sin(this.anim * 90) * 4 * this.shake / 0.35) : 0;
    chip.style.transform = `translate(${(x - w / 2 + sh).toFixed(1)}px, ${(p.y - hh / 2).toFixed(1)}px)`;
    t._px = { x, y: p.y };
  }

  launcherPoint(btn) {
    const fr = this.field.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    return { px: br.left + br.width / 2 - fr.left, py: fr.height };
  }

  rocket(from, e, wide) {
    const to = this.px(e.x, e.y);
    const g = this.geom();
    const x1 = Math.max(20, Math.min(g.W - 20, to.x));
    this.rockets.push({ x0: from.px ?? g.W / 2, y0: from.py ?? g.H, x1, y1: to.y, t: 0, dur: 0.22, wide, ex: e.x, ey: e.y });
  }

  tickFx(d) {
    for (const r of this.rockets) {
      r.t += d;
      if (r.t >= r.dur && !r.done) {
        r.done = true;
        this.blasts.push({ px: r.x1, py: r.y1, t: 0, big: r.wide });
        this.fx.explode(r.x1, r.y1, r.wide ? 60 : 38, r.wide ? 'big' : 'shot');
        if (this.W) sfx.play(r.wide ? 'bigboom' : 'boom', { pan: pan(r.x1 / this.W) });
      }
    }
    this.fx.step(d);
    this.trailAcc += d;
    if (this.trailAcc >= 1 / 60) {
      this.trailAcc = 0;
      for (const r of this.rockets) {
        if (r.done) continue;
        const k = Math.min(1, r.t / r.dur);
        const dx = r.x1 - r.x0, dy = r.y1 - r.y0, len = Math.hypot(dx, dy) || 1;
        this.fx.trail(r.x0 + dx * k, r.y0 + dy * k, dx / len, dy / len, r.wide);
      }
    }
    this.sparks = sprites.stepSparks(this.sparks, d);
    this.rockets = this.rockets.filter(r => r.t < r.dur + 0.25);
    for (const b of this.blasts) b.t += d;
    this.blasts = this.blasts.filter(b => b.t < 0.6);
    this.shake = Math.max(0, this.shake - d);
    this.flash = this.flash.map(f => Math.max(0, f - d));
  }

  resize() {
    if (this.fitKey !== sizeKey()) this.fit();
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const W = this.field.clientWidth, H = this.field.clientHeight;
    if (!W || !H) return;
    this.W = W; this.H = H;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.dpr = dpr;
    this.col = readColors(this.field);
    this.syncChips();
    this.draw();
  }

  draw() {
    const c = this.canvas.getContext && this.canvas.getContext('2d');
    if (!c || !this.W) return;
    const { W, H, ground } = this.geom();
    const col = this.col;
    const R = this.reduced;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const sh = this.shake > 0 && !R ? Math.sin(this.anim * 90) * 4 * this.shake / 0.35 : 0;
    drawSky(c, W, H, col);
    c.save();
    c.translate(sh, 0);
    drawCity(c, { W, H, ground, col, anim: this.anim, reduced: R, towns: this.state.towns, relaxed: this.state.relaxed, flash: this.flash, townX: core.TOWN_X, light: this.fx });
    this.fx.draw(c, 'back');
    // meteors (the label is a DOM chip on top; here the rock and its flame tail)
    for (const t of this.state.targets) {
      const p = t._px || this.px(t.x, t.y);
      const vx = (t.x1 - t.x0) * W, vy = ground;
      const len = Math.hypot(vx, vy) || 1;
      sprites.drawMeteor(c, p.x, p.y, t.boss ? 38 : 26, -vx / len, -vy / len,
        { anim: this.anim, reduced: R, kind: t.boss ? 'boss' : 'rock', seed: (t.tid | 0) + 1, col });
    }
    // rockets
    for (const r of this.rockets) {
      if (r.done) continue;
      const k = Math.min(1, r.t / r.dur);
      sprites.drawRocket(c, r.x0, r.y0, r.x0 + (r.x1 - r.x0) * k, r.y0 + (r.y1 - r.y0) * k, { anim: this.anim, reduced: R, big: r.wide, trail: false });
    }
    // blasts and flying bits
    for (const b of this.blasts) {
      const p = b.px != null ? { x: b.px, y: b.py } : this.px(b.x, b.y);
      const k = Math.min(1, b.t / 0.6);
      if (b.land) sprites.drawGroundBlast(c, p.x, ground, k, { reduced: R, size: 52 });
      else sprites.drawBurst(c, p.x, Math.min(p.y, H - 4), b.big ? 60 : 38, k, { kind: b.big ? 'big' : 'shot', reduced: R });
    }
    sprites.drawSparks(c, this.sparks);
    this.fx.draw(c, 'front');
    c.restore();
    const s = this.state;
    if (!s.relaxed && s.phase !== 'end' && s.towns.filter(t => t > 0).length === 1) {
      drawVignette(c, W, H, R ? 0.22 : 0.2 + 0.1 * Math.sin(this.anim * 3), col.hurt || '#E23D3D');
    }
  }
}
