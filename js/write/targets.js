// write/targets.js: what an item is graded against besides its own shape (SPECS S17 "Grader", S19).
//
//   clusterParts(glyph, letters) -> {base, sub, ids: [baseId, subId]} | null   a conjunct's two letters
//   checkTargets(kind, text, {id, letters}) -> Promise<{rivals: [target], parts: [target]}>
//       letter    rivals: rivalIds look-alikes
//       syllable  rivals: syllableRivals (first letter or vowel sign swapped), as in a word's akshara
//       cluster   rivals: rivalIds (క్స / క్ష) + syllableRivals of the glyph (base letter swapped);
//                 parts: the base letter alone, drawn where it sits in the conjunct
// Shared by the ladder and checks/write/accuracy.html, so the measured grader is the one the app runs.

import { getTarget, targetFor } from './glyph.js';
import { rivalIds, syllableRivals } from './rivals.js';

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
export const CL = { subRivals: true, over: { missMax: 150, subFit: [60, 0.8, 1.15], diffK: 0.95 } };

const tgt = async (text, o) => { try { return await getTarget(text, o); } catch { return null; } };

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
        const g = (letters.find(x => x.id === r) || {}).glyph;
        if (g && [...g].length === 1 && g !== cp.sub) wrong.add(cp.base + VIRAMA + g);
      }
      for (const w of wrong) { const t = await tgt(w); if (t && !rivals.includes(t)) rivals.push(t); }
    }
  }
  // the "look-alike also passes and scores higher" check (SHAPE.rivalQ) is for single letters only: on syllables,
  // joined letters and word cells it cost more right answers than it caught (checks/write/accuracy.txt)
  return { rivals, parts, ...(kind === 'letter' ? {} : { rivalQ: null }), ...(kind === 'cluster' ? CL.over : {}) };
}
