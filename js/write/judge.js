// write/judge.js: how the ink of one item (or of one syllable of a word) is judged. The writing pad (ladder.js) and the
// measuring script (build/night/s46/D) call the same function, so what is measured is what the pad does (S46 D).
//
//   judgeInk(item, strokes, stage, {letters, rivals, strokesDoc, unit}) -> Promise<{r, t, cands}>
//       item     describe() of ladder.js;  stage  a key of SHAPE.stages
//       rivals   [describe()] a caller's own look-alikes;  strokesDoc  content/strokes.json (loaded when it is needed)
//       unit     the text of a word's syllable (then `letters` are the word's)
//       r        gradeShape's result;  t  the target;  cands  the look-alikes it was held against
//                a look-alike of any kind is looked for too (match.js): r.wrote  what the ink is instead, r.bare  only
//                the consonant is there, not its sign, r.ask  a close call between two that r.rival names
//   prepareInk(item, {letters, unit})          makes what judgeInk needs ahead, a few milliseconds at a time
//   itemLooks(item, letters) -> [{text, carrier}]   the look-alikes of a letter or a sign

import { gradeShape, strokesFit, diffInfo, SHAPE } from './shape.js';
import { whichLetter, readyMatch, WHICH } from './match.js';
import { syllableRivals, rivalIds } from './rivals.js';
import { checkTargets, cellTargets, letterTargets, pairTargets, wholeLetters, heldTexts, CL } from './targets.js';
import { getTarget, targetFor, frameRivals } from './glyph.js';
import { strokeEntryOk } from '../exgen.js';
import * as content from '../content.js';

const looksOf = (id, letters) => rivalIds(id, letters).map(x => letters.find(l => l.id === x)).filter(Boolean).map(l => targetFor(l, 'న'));
export const itemLooks = (item, letters = []) => (item.word || item.syllable || item.cluster ? [] : looksOf(item.id, item.letters || letters));

export async function judgeInk(item, strokes, stage, { letters = [], rivals: own = null, strokesDoc = null, unit = null } = {}) {
  const text = unit || item.text, L = (unit ? item.word && item.word.letters : item.letters) || letters;
  // S25 A6: a sign is graded as the whole syllable it makes (consonant and sign, both written)
  const t = await getTarget(text), list = own || itemLooks(item, letters);
  const alone = await letterOf(item, t, text, list, L, strokesDoc, unit);
  if (alone) return { r: await held(await gradeLetter(t, alone, strokes, stage), t, text, strokes, stage, L, alone.rivals), t, cands: alone.rivals };
  const rivals = [], add = r => { if (r && !rivals.includes(r)) rivals.push(r); };
  let over = {}, parts = [];
  if (unit) {
    // a word's akshara, one at a time: its look-alikes (first letter or a vowel sign swapped)
    for (const x of syllableRivals(text, L)) { try { add(await getTarget(x)); } catch { /* skip */ } }
    // S20: an akshara holding a joined letter: the part check and look-alike joined letters, as in a word cell
    const cc = await cellTargets(t, text, L), near = cc.near.filter(r => !rivals.includes(r) && !cc.rivals.includes(r));   // S38: the other joined letters of the course
    cc.rivals.forEach(add);
    near.forEach(add);
    parts = cc.parts;
    over = { rivalQ: null, subRivals: cc.rivals, near, nearK: CL.cellNearK, diffLSub: CL.over.diffL, diffKSub: CL.over.diffK };
  } else {
    for (const x of list) { try { add(await getTarget(x.text, { carrier: item.sign ? null : x.carrier })); } catch { /* skip */ } }
    // S19: a syllable item gets the same look-alikes; a joined letter its look-alikes and the base-alone check
    // S20: and the kind's measured settings (targets.js CL.over / SYL.over), as checks/write/accuracy.html runs them
    if (item.syllable || item.cluster) {
      const { rivals: xr, parts: xp, ...xo } = await checkTargets(item.cluster ? 'cluster' : 'syllable', text, { id: item.id, letters: L });
      xr.forEach(add);
      parts = xp; over = { ...xo, rivalQ: null };
    }
  }
  await frameRivals(t, rivals);   // S20: look-alikes in the target's frame for the difference-region check
  return { r: await held(gradeShape(t, strokes, stage, { ...over, rivals, parts, entry: null }), t, text, strokes, stage, L, rivals, parts[0]), t, cands: rivals };
}

// S44 A1: one letter with its stored strokes is checked the same way alone and as a syllable of a word
// -> {entry, L, rivals: [target]} | null (a syllable, a joined letter, a sign, a letter without strokes)
async function letterOf(item, t, text, list, L, doc, unit) {
  if (item.syllable || item.cluster || item.sign) return null;
  let entry = item.entry || null;
  if (unit) {
    const l = L.find(x => x && x.glyph === text && (x.type === 'vowel' || x.type === 'consonant'));
    if (!l) return null;
    const S = doc || await content.loadStrokes().catch(() => null), e = S && S.letters && S.letters[l.id];
    entry = e && strokeEntryOk(e) ? e : null;
    list = looksOf(l.id, L);
  }
  return entry && strokesFit(t, entry) ? { entry, L, rivals: await pairTargets(t, list) } : null;
}
async function gradeLetter(t, a, ink, k) {
  const o = { rivals: a.rivals, parts: [], entry: a.entry }, r = gradeShape(t, ink, k, o);
  // it passes but fits badly: held against every letter of the course before it counts
  return r.ok && r.cost > SHAPE.other.from ? gradeShape(t, ink, k, { ...o, others: await letterTargets(wholeLetters(a.L)) }) : r;
}

export async function prepareInk(item, { letters = [], unit = null } = {}) {
  const text = unit || item.text, L = (unit ? item.word && item.word.letters : item.letters) || letters;
  await getTarget(text);
  const all = await letterTargets(heldTexts(text, L, alikeOf(text, L)));
  for (let i = 0; i < all.length; i++) { readyMatch(all[i]); if (i % 8 === 7) await new Promise(ok => setTimeout(ok)); }
}
const alikeOf = (text, L) => { const l = [...text].length === 1 && L.find(x => x && x.glyph === text); return l ? rivalIds(l.id, L).map(id => (L.find(x => x.id === id) || {}).glyph).filter(g => g && [...g].length === 1) : []; };

// S46 D: the ink held against everything it may be instead, each laid on it with the same freedom (match.js).
// A consonant with its sign, or a joined letter: this decides, for a lean or a wide hand moves a sign away from where the
// stiff check of shape.js looks for it. A letter with stored strokes: the check of shape.js stands, and it must hold here too.
async function held(r, t, text, strokes, stage, L, cands, part = null) {
  const cps = [...text], one = cps.length === 1, free = SHAPE.stages[stage].norm;
  if (!r.why) r = { ...r, why: [] };
  const tiny = r.why.length === 1 && r.why[0] === 'small';   // "Right shape. Write it bigger.": only when it is the right one
  if (r.mirrored) return r;
  const texts = heldTexts(text, L, alikeOf(text, L));
  if (!texts.length) return r;
  const others = await letterTargets(one && !r.ok ? [...texts, ...wholeLetters(L)] : texts);
  // the look-alikes shape.js has held it against, side by side with the letter, already
  const real = c => one || L.some(l => l.type === 'consonant' && l.glyph === [...c.text][0]);   // a vowel never carries a sign
  const sure = one && !r.ok ? [] : cands.filter(c => c.text !== text && real(c) && !others.some(o => o.text === c.text));
  const w = whichLetter(t, [...others, ...sure], strokes, { sure, base: one ? null : others.find(o => o.text === cps[0]) || null });
  if (!w) return r;
  const out = { ...r, held: w.verdict, score: w.score };
  // too small to be sure of it: only another letter that it clearly is gets a word
  if (r.size < SHAPE.small) return w.verdict === 'no' && !w.bare && (!one || [...w.rival.text].length > 1) ? { ...out, why: ['rival'], small: false, close: false, rival: w.rival.text, wrote: w.rival.text, missingStroke: null, firstOff: null, hint: `That looks like ${w.rival.text}. Look at the model again.` } : tiny && w.verdict !== 'yes' ? { ...out, why: [...r.why, 'rival'], hint: 'Too small to check. Write it bigger.' } : r;
  // over the guide the place counts, and the stiff check has the last word, unless it took what is clearly another letter
  const other = r.ok && !one && w.verdict === 'no' && !w.bare && w.score < WHICH.sure;
  if (!free && !other) return r.ok ? r : w.verdict !== 'no' ? out : w.bare ? { ...out, bare: true } : { ...out, wrote: w.rival.text };
  const scrawl = { ok: false, stars: 0, why: [...new Set([...r.why, 'scribble'])], rival: null, diff: null, missing: [], extra: [], missingStroke: null, firstOff: null, place: null, part: false, close: false, unlike: true,
    hint: `That does not look like ${t.text} yet. Try again, or tap Show me.` };
  scrawl.plainHint = scrawl.hint;
  // as much ink as the letter has, and not like it: nothing is "missing"
  if (one && !r.ok && !r.close && w.verdict === 'none' && w.long > 1) return { ...out, ...scrawl };
  if (one && !r.ok) return w.verdict === 'no' && [...w.rival.text].length > 1 ? { ...out, close: false, wrote: w.rival.text } : out;
  // two letters that differ by one small mark weigh the same here: then the stiff check, which looks at that mark, decides
  if (w.verdict === 'yes' || (w.verdict === 'ask' && r.ok && !one && w.score > WHICH.even)) {
    return r.ok || sure.some(c => c.text === r.rival) ? out : { ...out, ok: true, q: Math.max(SHAPE.stars[1] - 1, Math.min(r.q, SHAPE.stars[0] - 1)), stars: 1, R: 1, P: 1, C: Math.min(r.C, SHAPE.closeC - 0.01), why: [], hint: null, plainHint: null,
      region: null, plainRegion: null, missing: [], extra: [], rival: null, diff: null, missingStroke: null, firstOff: null, place: null, part: false, close: false };
  }
  if (w.verdict === 'none') return { ...out, ...scrawl };
  await frameRivals(t, [w.rival]);
  // a letter the other check took: the two do not agree, so it is a question
  const ask = w.verdict === 'ask' || (one && sure.includes(w.rival)), name = w.rival.text, bare = w.bare && (!!r.part || cps.length === 2);
  if (bare && r.part) return { ...out, bare };   // a joined letter without its lower part: said as that
  const place = 'Look at the model again.';
  return { ...out, ok: false, stars: 0, why: ask ? ['rival'] : [...new Set([...r.why, 'rival'])], rival: name, diff: diffInfo(t, w.rival, SHAPE, part), close: ask, ask, wrote: ask ? null : name, bare,
    hint: ask ? `Is this ${t.text} or ${name}?` : `That looks like ${name}. ${place}`, plainHint: r.ok || ask ? `Not quite. ${place}` : r.plainHint, missingStroke: null, firstOff: null, part: false,
    ...(ask ? { missing: [], extra: [], place: null } : {}) };
}
