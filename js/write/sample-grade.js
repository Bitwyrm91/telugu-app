// write/sample-grade.js: what the writing-samples page needs to show and silently grade a target (SPECS S21 item 2);
// also used by checks/write/real.html (run_accuracy.py --real) to re-grade shared samples with the current grader.
//
//   resolve(entry, L, S) -> {kind, id, text, carrier, display, rom, units?} | null   a plan entry (write/samples.js plan)
//   rivalOf(entry, item, L, S) -> Promise<{text, carrier, display} | null>          the look-alike for the "on purpose" step
//   gradeSilently(item, strokes, layout, L) -> Promise<{ok, why, q, rival}>          as a Copy stage grades it; never shown
//     why: the failed rule names joined with ',' (a word: 'cell<i>:<names>'); rival: the look-alike's text
//
// Reads content only; writes nothing.

import { getTarget, frameRivals } from './glyph.js';
import { gradeShape, strokesFit, SHAPE } from './shape.js';
import { checkTargets, pairTargets, letterTargets, wholeLetters } from './targets.js';
import { rivalIds, syllableRivals } from './rivals.js';
import { describe } from './ladder.js';
import { wordUnits, gradeWord } from './word.js';

function romOfSyllable(L, text) {
  for (const signs of Object.values((L && L.built) || {})) for (const b of Object.values(signs || {})) if (b && b.te === text) return b.rom || '';
  return '';
}

/** A plan entry -> what the pad and the grader need: {kind, id, text, carrier, display, rom, units?} or null. */
export function resolve(e, L, S) {
  if (!e) return null;
  if (e.kind === 'letter' || e.kind === 'joined') {
    const d = describe(e.id, L, S);
    return d ? { kind: e.kind, id: e.id, text: d.text, carrier: d.carrier, display: d.display, rom: d.rom || '', entry: d.entry || null } : null;
  }
  if (e.kind === 'syllable') return { kind: 'syllable', id: e.id, text: e.text, carrier: null, display: e.text, rom: romOfSyllable(L, e.text) };
  if (e.kind === 'word') {
    const units = wordUnits(e.text);
    return units.length ? { kind: 'word', id: e.id, text: e.text, carrier: null, display: e.text, rom: '', units } : null;
  }
  return null;
}

/** The look-alike to write on purpose: {text, carrier, display} or null. */
export async function rivalOf(e, it, L, S) {
  const letters = (L && L.letters) || [];
  try {
    if (e.kind === 'letter') {
      const id = e.rival || rivalIds(e.id, letters)[0];
      const d = id ? describe(id, L, S) : null;
      return d ? { text: d.text, carrier: d.carrier, display: d.display, rom: d.rom || '' } : null;
    }
    if (e.kind === 'syllable') {
      const x = e.rival || syllableRivals(e.text, letters)[0];
      return x ? { text: x, carrier: null, display: x } : null;
    }
    if (e.kind === 'joined') {
      let x = e.rival;
      if (!x) { const c = await checkTargets('cluster', it.text, { id: e.id, letters }); x = c.rivals[0] && c.rivals[0].text; }
      return x ? { text: x, carrier: null, display: x } : null;
    }
    if (e.kind === 'word' && e.rival) return { text: e.rival, carrier: null, display: e.rival };
  } catch { /* no look-alike: the step is left out */ }
  return null;
}

/** The current checker's verdict on the ink, as the writing pages would grade a Copy (never shown). */
// the grader's failed rule names, one string ('rival,missing')
const whyOf = w => (Array.isArray(w) ? w.join(',') || null : w ? String(w) : null);

export async function gradeSilently(it, strokes, layout, L) {
  const letters = (L && L.letters) || [];
  try {
    if (layout) {
      const r = await gradeWord(layout, strokes, 'copy', { letters });
      const c = Number.isInteger(r.bad) && r.cells ? r.cells[r.bad] : null;
      return { ok: !!r.ok, why: r.ok ? null : whyOf(r.why) || `cell${r.bad ?? '?'}:${whyOf(c && c.why) || '?'}`, q: r.q, rival: null };
    }
    const t = await getTarget(it.text, { carrier: it.carrier });
    let rivals = [], parts = [], over = {};
    if (it.kind === 'letter' && it.entry && !it.carrier && strokesFit(t, it.entry)) {   // S44 A1: as ladder.js gradeLetter
      const list = rivalIds(it.id, letters).map(id => describe(id, L, null)).filter(d => d && !d.carrier);
      const o = { entry: it.entry, parts, rivals: await pairTargets(t, list) };
      let r = gradeShape(t, strokes, 'copy', o);
      if (r.ok && r.cost > SHAPE.other.from) r = gradeShape(t, strokes, 'copy', { ...o, others: await letterTargets(wholeLetters(letters)) });
      return { ok: !!r.ok, why: r.ok ? null : whyOf(r.why), q: r.q, rival: r.rival || null };
    }
    if (it.kind === 'letter') {
      for (const id of rivalIds(it.id, letters)) {
        const d = describe(id, L, null);
        if (d) { try { rivals.push(await getTarget(d.text, { carrier: d.carrier })); } catch { /* skip */ } }
      }
    } else {
      const { rivals: xr, parts: xp, ...xo } = await checkTargets(it.kind === 'joined' ? 'cluster' : 'syllable', it.text, { id: it.id, letters });
      rivals = xr; parts = xp; over = { ...xo, rivalQ: null };
    }
    await frameRivals(t, rivals);
    const r = gradeShape(t, strokes, 'copy', { entry: it.kind === 'letter' ? it.entry || null : null, ...over, rivals, parts });
    const rv = typeof r.rival === 'string' ? r.rival : r.rival ? (r.rival.t && r.rival.t.text) || r.rival.text || null : null;
    return { ok: !!r.ok, why: r.ok ? null : whyOf(r.why), q: r.q, rival: rv };
  } catch {
    return { ok: false, why: 'error', q: null, rival: null };
  }
}
