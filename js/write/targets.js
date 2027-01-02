// write/targets.js: what an item is graded against besides its own shape (SPECS S17 "Grader", S19).
//
//   clusterParts(glyph, letters) -> {base, sub, ids: [baseId, subId]} | null   a conjunct's two letters
//   checkTargets(kind, text, {id, letters}) -> Promise<{rivals: [target], parts: [target]}>
//       letter    rivals: rivalIds look-alikes
//       syllable  rivals: syllableRivals (first letter or vowel sign swapped), as in a word's akshara
//       cluster   rivals: rivalIds (క్స / క్ష) + syllableRivals of the glyph (base letter swapped);
//                 + every other joined letter of the course (also in `near`, S38);
//                 parts: the base letter alone, drawn where it sits in the conjunct
// Shared by the ladder and checks/write/accuracy.html, so the measured grader is the one the app runs.

import { getTarget, targetFor, frameRivals } from './glyph.js';
import { handIds, rivalIds, syllableRivals, NEAR_SYLLABLE } from './rivals.js';
import { gradeShape } from './shape.js';

const VIRAMA = '్';

export function clusterParts(glyph, letters = []) {
  const cps = [...String(glyph || '')];
  if (cps.length !== 3 || cps[1] !== VIRAMA) return null;
  const byGlyph = new Map(letters.filter(l => l.type === 'consonant').map(l => [l.glyph, l.id]));
  return { base: cps[0], sub: cps[2], ids: [byGlyph.get(cps[0]) || null, byGlyph.get(cps[2]) || null] };
}

// review r3 #3: joined-letter grading settings (checks/write/accuracy.txt): wrong-joined-letter rivals,
// a longer allowed missing run (a conjunct's base is drawn smaller, so its top mark is a larger share), and
// the joined letter's own refit (SHAPE.subFit)
// S20: the difference-region verdict (shape.js diffVerdict) per kind, tuned on the ink sets: joined letters
// need a clearer local win (k) and a surer hit on the small mark; syllables take marks up to 60 units
// S38 cellNearK: nearK for a word's syllable on its own pad (word.js WORD.over has its own for the wide pad): with 0.97 it
// refused more right words, with 0.85 other joined letters passed
export const CL = { subRivals: true, cellNearK: 0.9, over: { missMax: 150, subFit: [60, 0.8, 1.15], diffK: 0.95, diffL: { k: 0.65, hit: 0.9, small: 30 } } };
// S38 nearK: 0.97 refused 4 points more right syllables of the human-like hand, 0.9 under 1 point, and lets as little through
export const SYL = { over: { diffL: { k: 0.6, hit: 0.5, small: 60 }, nearK: 0.9 } };

const tgt = async (text, o) => { try { return await getTarget(text, o); } catch { return null; } };

/** S20 (word cells): an akshara that holds a joined letter (C + virama + C, then any signs) ->
 *  { part: the akshara without its joined letter (base + signs), drawn in the akshara's frame,
 *    rivals: [the same akshara with a look-alike joined letter, or another course conjunct on that base] }
 *  or null. Two joined letters (స్త్ర) are left to the word's own checks. */
export function cellConjunct(text, letters = []) {
  const cps = [...String(text || '')];
  if (cps.length < 3 || cps[1] !== VIRAMA || cps[3] === VIRAMA) return null;
  const cp = clusterParts(cps.slice(0, 3).join(''), letters);
  if (!cp) return null;
  const rest = cps.slice(3).join('');
  const wrong = new Set();
  for (const l of letters) {
    if (l.type === 'cluster' && [...l.glyph].length === 3 && l.glyph[0] === cp.base && l.glyph !== cp.base + VIRAMA + cp.sub) wrong.add(l.glyph + rest);
  }
  if (cp.ids[1]) for (const r of handIds(cp.ids[1], letters)) {
    const l = letters.find(x => x.id === r), g = l && l.type === 'consonant' ? l.glyph : null;   // only a consonant can be a joined letter
    if (g && [...g].length === 1 && g !== cp.sub) wrong.add(cp.base + VIRAMA + g + rest);
  }
  return { part: cp.base + rest, rivals: [...wrong] };
}

/** S20: the part and joined-letter look-alike targets of a word cell (cellConjunct), the look-alikes
 *  drawn in the cell's frame. -> { parts: [target], rivals: [target] } */
export async function cellTargets(t, text, letters = []) {
  const cc = cellConjunct(text, letters);
  if (!cc) return { parts: [], rivals: [], near: [] };
  const part = await tgt(cc.part, { frame: text });
  const rivals = [];
  for (const w of cc.rivals) { const r = await tgt(w); if (r) rivals.push(r); }
  await frameRivals(t, rivals);
  // S38: and every other joined letter of the course with the same sign (gradeShape over.near)
  const near = (await nearTargets('cell', text, letters, t)).filter(r => !rivals.includes(r));
  return { parts: part ? [part] : [], rivals, near };
}

/** S38: what else the learner may have written, whatever a hand list says -> [text]
 *    a joined letter: every other joined letter of the course
 *    a syllable (consonant + sign): the same sign on every other consonant, and the same consonant with every other sign,
 *      and the measured ones where both differ (rivals.js NEAR_SYLLABLE) */
export function nearTexts(kind, text, letters = []) {
  const cps = [...String(text || '')], out = new Set();
  if (kind === 'cluster') for (const l of letters) { if (l.type === 'cluster') out.add(l.glyph); }
  if (kind === 'cell') { const rest = cps.slice(3).join(''); for (const l of letters) if (l.type === 'cluster' && [...l.glyph].length === 3) out.add(l.glyph + rest); }
  if (kind === 'syllable' && cps.length === 2) {
    const one = type => letters.filter(l => type.includes(l.type)).map(l => l.glyph.replace('◌', '')).filter(g => [...g].length === 1);
    const cons = one(['consonant']), signs = one(['sign', 'mark']);
    if (cons.includes(cps[0]) && signs.includes(cps[1])) {
      for (const g of cons) out.add(g + cps[1]);
      for (const g of signs) out.add(cps[0] + g);
      for (const x of (NEAR_SYLLABLE[text] || '').split(' ')) if (x) out.add(x);
    }
  }
  out.delete(text);
  return [...out];
}
/** S46 D: every other thing the ink of one item may be, for whichLetter (match.js) -> [text]
 *    a letter: itself and each of its look-alikes with every sign, and every consonant with the mark that `mark` names (ం)
 *    a consonant with a sign: the same sign on every consonant, the same consonant with every sign and bare, every letter
 *    a joined letter: every other joined letter, and each of its two letters alone */
export function heldTexts(text, letters = [], alike = []) {
  const cps = [...String(text || '')], one = (...type) => letters.filter(l => l && type.includes(l.type) && l.glyph).map(l => l.glyph.replace('◌', '')).filter(g => [...g].length === 1);
  const cons = one('consonant'), signs = one('sign', 'mark', 'final'), out = new Set();
  if (cps.length === 1) {
    for (const c of [text, ...alike]) if (cons.includes(c)) for (const g of signs) out.add(c + g);
    for (const c of cons) out.add(c + 'ం');
  } else if (cps.length === 2 && cons.includes(cps[0])) {
    for (const g of cons) out.add(g + cps[1]);
    for (const g of signs) out.add(cps[0] + g);
    for (const x of [...nearTexts('syllable', text, letters), cps[0], ...wholeLetters(letters)]) out.add(x);
  } else if (cps.length === 3 && cps[1] === VIRAMA) {
    for (const x of [...nearTexts('cluster', text, letters), cps[0], cps[2]]) out.add(x);
  }
  out.delete(text);
  return [...out];
}
/** The targets of nearTexts, made once (getTarget keeps them), a few milliseconds at a time: the screen can draw and
 *  take a touch in between. t: the asked item's target; a near look-alike is not drawn again in its frame. */
const pause = () => new Promise(ok => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
export async function nearTargets(kind, text, letters = [], t = null) {
  const out = [];
  let t0 = performance.now();
  for (const x of nearTexts(kind, text, letters)) {
    const r = await tgt(x);
    if (r) {
      out.push(r);
      r.inFrame ||= new Map();
      if (t && !r.inFrame.has(t)) r.inFrame.set(t, null);
    }
    if (performance.now() - t0 > 8) { await pause(); t0 = performance.now(); }
  }
  return out;
}

/** S44: what a whole letter is held against, in Letters and as a syllable of a word: its look-alikes, each drawn in the
 *  letter's frame and the letter in theirs (gradeShape judges the pair from both sides), a few milliseconds at a time.
 *  list: [{text, carrier}] -> [target] */
export async function pairTargets(t, list) {
  const out = [];
  let t0 = performance.now();
  for (const x of list) {
    const r = await tgt(x.text, { carrier: x.carrier || null });
    if (!r || r === t || out.includes(r)) continue;
    await frameRivals(t, [r]);
    await frameRivals(r, [t]);
    out.push(r);
    if (performance.now() - t0 > 8) { await pause(); t0 = performance.now(); }
  }
  return out;
}
/** S44 A2: the letter otherLetter() named, once it stands against its own look-alikes on the same ink: that name, the
 *  look-alike's when the ink is that one, or null when it is neither for sure. entryOf(text) -> stored strokes */
export async function sureName(name, ink, stage, { asked, letters, entryOf }) {
  for (let i = 0, text = name; i < 2 && text; i++) {
    const l = letters.find(x => x.glyph === text), entry = entryOf(text), t = l && entry ? await tgt(text) : null;
    if (!t) return i ? null : name;
    const list = rivalIds(l.id, letters).map(id => letters.find(x => x.id === id)).filter(x => x && (x.type === 'vowel' || x.type === 'consonant')).map(x => ({ text: x.glyph }));
    const g = gradeShape(t, ink, stage, { entry, rivals: await pairTargets(t, list), parts: [] });
    if (g.ok || g.small) return text;
    text = g.rival && g.rival !== asked ? g.rival : null;
  }
  return null;
}
/** Every letter of the course that is written whole. */
export const wholeLetters = letters => letters.filter(l => l && (l.type === 'vowel' || l.type === 'consonant') && l.glyph).map(l => l.glyph);

/** S41 P6: the targets of a list of letters, made the same way (the other letters of the course, for a fail's message). */
export async function letterTargets(texts) {
  const out = [];
  let t0 = performance.now();
  for (const x of new Set(texts)) {
    const r = await tgt(x);
    if (r) out.push(r);
    if (performance.now() - t0 > 8) { await pause(); t0 = performance.now(); }
  }
  return out;
}

export async function checkTargets(kind, text, { id = null, letters = [], carrier = null } = {}) {
  const rivals = [], parts = [];
  if (kind === 'letter' || kind === 'cluster') {
    for (const r of rivalIds(id, letters)) {
      const l = letters.find(x => x.id === r);
      if (!l) continue;
      const tf = targetFor(l, carrier || 'న');
      const t = await tgt(tf.text, { carrier: tf.carrier });
      if (t) rivals.push(t);
    }
  }
  if (kind === 'syllable' || kind === 'cluster') {
    for (const x of syllableRivals(text, letters)) { const t = await tgt(x); if (t && !rivals.includes(t)) rivals.push(t); }
  }
  if (kind === 'cluster') {
    const cp = clusterParts(text, letters);
    if (cp) { const t = await tgt(cp.base, { frame: text }); if (t) parts.push(t); }
    // review r3 #3: a wrong joined letter on the same base: another conjunct of the course on this base,
    // or the base with a look-alike of the joined letter
    if (cp && CL.subRivals) {
      const wrong = new Set(letters.filter(l => l.type === 'cluster' && l.glyph !== text && [...l.glyph][0] === cp.base).map(l => l.glyph));
      if (cp.ids[1]) for (const r of rivalIds(cp.ids[1], letters)) {
        const l = letters.find(x => x.id === r), g = l && l.type === 'consonant' ? l.glyph : null;   // S20: not a vowel (మ్అ)
        if (g && [...g].length === 1 && g !== cp.sub) wrong.add(cp.base + VIRAMA + g);
      }
      for (const w of wrong) { const t = await tgt(w); if (t && !rivals.includes(t)) rivals.push(t); }
    }
  }
  // S20: every look-alike also drawn in the target's frame, for the difference-region check
  let self = null;
  if (kind === 'letter') {
    const l = letters.find(x => x.id === id);
    const tf = l ? targetFor(l, carrier || 'న') : { text, carrier: null };
    self = await tgt(tf.text, { carrier: tf.carrier });
  } else self = await tgt(text);
  if (self) await frameRivals(self, rivals);
  // S38: and everything else near it; the grader judges the few nearest to the ink (shape.js nearestTo)
  const near = kind === 'letter' ? [] : (await nearTargets(kind, text, letters, self)).filter(t => !rivals.includes(t));
  rivals.push(...near);
  // the "look-alike also passes and scores higher" check (SHAPE.rivalQ) is for single letters only: on syllables,
  // joined letters and word cells it cost more right answers than it caught (checks/write/accuracy.txt)
  return { rivals, parts, ...(near.length ? { near } : {}), ...(kind === 'letter' ? {} : { rivalQ: null }), ...(kind === 'cluster' ? CL.over : {}),
    ...(kind === 'syllable' ? SYL.over : {}) };
}
