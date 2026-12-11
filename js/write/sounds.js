// write/sounds.js: the writing trainer's own sounds and buzz (SPECS S19 "Writing sounds").
//
//   on() -> bool               settings.writeSounds (default true); the game's "Sound effects" is separate
//   unlock()                   called from a user gesture (the pad's first pen-down): the audio context may start
//   pass(stars) / fail()       a short rising chime / a soft low "try again" tone, plus navigator.vibrate
// Synthesised with Web Audio (no files). Nothing plays before a user gesture has unlocked the context.
// Reduced motion: no vibration (the sound stays; it is not motion). Every call fails quietly.

import * as store from '../store.js';

let ctx = null, unlocked = false;
export const log = [];   // test hook: what would have played ([{kind, at}])

export function on() {
  try { return (store.get('settings') || {}).writeSounds !== false; } catch { return true; }
}
function reduced() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export function unlock() {
  unlocked = true;
  if (!on()) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch { ctx = null; }
}

function tone(freq, t0, dur, gain, type = 'sine', slideTo = null) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function vibrate(p) {
  if (reduced()) return;
  try { if (navigator.vibrate) navigator.vibrate(p); } catch { /* ignore */ }
}

export function pass(stars = 1) {
  if (!on()) return false;
  log.push({ kind: 'pass', at: Date.now() });
  vibrate(stars >= 3 ? [12, 40, 18] : 15);
  if (!unlocked || !ctx) return true;
  try {
    const t = ctx.currentTime + 0.01;
    // C6 E6 G6, one note per star (a single note for one star)
    const notes = [1047, 1319, 1568].slice(0, Math.max(1, Math.min(3, stars)));
    notes.forEach((f, i) => tone(f, t + i * 0.09, 0.22, 0.12, 'triangle'));
  } catch { /* ignore */ }
  return true;
}

export function fail() {
  if (!on()) return false;
  log.push({ kind: 'fail', at: Date.now() });
  vibrate(8);
  if (!unlocked || !ctx) return true;
  try { tone(330, ctx.currentTime + 0.01, 0.28, 0.07, 'sine', 247); } catch { /* ignore */ }
  return true;
}
