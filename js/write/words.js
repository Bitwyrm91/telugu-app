// write/words.js: the writing word pool (SPECS S22). Pure: no DOM, no store, no fetch.
//
//   NEW_WORDS                                   a practice run takes at most this many never-written words
//   baseLetters(ids, letters) -> [id]           consonants and vowels of a needs list (a joined letter -> its two consonants)
//   fromDoc(doc, ctx) -> [entry]                write-words.json words -> pool entries
//   fromList(list, ctx) -> [entry]              write/word.js wordList entries (no write-words.json) -> pool entries
//       ctx {letters: letters.json letters, done: Set of finished lesson ids, stageOf(id) -> 0..5,
//            lessonTitle(id) -> string | null, S25: taught: Set, letterLessons: [{id, num, letters, done, open}]}
//       entry {id, item: {id, te, rom, en, audio}, units, base, needs: base, lesson, unit, also, source,
//              lessonDone, need: [base ids below Copy], unlocked, reason: null | {kind: 'lesson', title} |
//              {kind: 'letters', glyphs: [glyph]}}
//   reasonText(reason) -> string                "Finish “Greetings” first" / "Write న and మ at Copy first" /
//                                               S25 G2 "Learn క and వ in Letters 3 first" (reason.href links the lesson when open)
//   unitGroups(entries, unitTitle) -> [{unit, n, title, lessons: [{lesson, title, words: [entry]}], open: 0..n}]
//   currentUnit(entries) -> unit id             the furthest unit with a finished lesson (else the first unit)
//   wordCounts(ids, items, now, isDue) -> {due, fresh, words, wordsReady, run}   S22 honest header counts
//
// A word opens when (a) one of its lessons is finished and (b) each of its base letters is at writing Copy (3).
// Signs are not asked for: the Copy stage shows the model.

export const NEW_WORDS = 2;
const VIRAMA = '్';

export function baseLetters(ids, letters = []) {
  const byId = new Map(letters.map(l => [l.id, l]));
  const byGlyph = new Map(letters.filter(l => l.type === 'consonant').map(l => [l.glyph, l.id]));
  const out = [];
  const add = id => { if (id && !out.includes(id)) out.push(id); };
  for (const id of ids || []) {
    const l = byId.get(id);
    if (!l) continue;
    if (l.type === 'consonant' || l.type === 'vowel') add(id);
    else if (l.type === 'cluster') {
      const cps = [...l.glyph];
      if (cps.length === 3 && cps[1] === VIRAMA) { add(byGlyph.get(cps[0])); add(byGlyph.get(cps[2])); }
    }
  }
  return out;
}

function finish(e, ctx, lessonDone = null) {
  const letters = ctx.letters || [];
  const stageOf = ctx.stageOf || (() => 0);
  const lessons = [e.lesson, ...(e.also || [])];
  const done = ctx.done || new Set();
  e.lessonDone = lessonDone ?? lessons.some(l => done.has(l));
  e.need = e.base.filter(id => stageOf(id) < 3);
  e.unlocked = e.lessonDone && !e.need.length;
  if (e.unlocked) e.reason = null;
  else if (!e.lessonDone) {
    const title = ctx.lessonTitle ? ctx.lessonTitle(e.lesson) : null;
    e.reason = { kind: 'lesson', title: title || null };
  } else {
    const g = new Map(letters.map(l => [l.id, l.glyph]));
    e.reason = { kind: 'letters', ids: e.need, glyphs: e.need.map(id => g.get(id) || id) };
    // S25 G2: a needed letter not taught yet -> "Learn క and వ in Letters 3 first" (+ link when that lesson is open)
    const taught = ctx.taught;
    const untaught = taught ? e.need.filter(id => !taught.has(id)) : [];
    if (untaught.length && ctx.letterLessons) {
      const ls = ctx.letterLessons.find(x => !x.done && x.letters.some(id => untaught.includes(id)));
      if (ls) {
        const ids = untaught.filter(id => ls.letters.includes(id));
        e.reason = { kind: 'learn', ids, glyphs: ids.map(id => g.get(id) || id), num: ls.num, lessonId: ls.id,
          href: ls.open ? '#/letters/' + encodeURIComponent(ls.id) : null };
      }
    }
  }
  return e;
}

export function fromDoc(doc, ctx = {}) {
  const out = [];
  const seen = new Set();
  for (const w of (doc && Array.isArray(doc.words) ? doc.words : [])) {
    if (!w || typeof w.id !== 'string' || !w.id.startsWith('W:') || seen.has(w.id) || !Array.isArray(w.units) || !w.units.length) continue;
    seen.add(w.id);
    const base = Array.isArray(w.base) ? w.base.slice() : [];
    out.push(finish({
      id: w.id, item: { id: w.item || w.id.slice(2), te: w.text, rom: w.rom || '', en: w.gloss || '', audio: w.audio || null },
      units: w.units.slice(), base, needs: base, letters: Array.isArray(w.letters) ? w.letters.slice() : base, lesson: w.lesson, unit: w.unit || String(w.lesson || '').split('.')[0],
      also: Array.isArray(w.also) ? w.also.slice() : [], source: w.source || 'item',
    }, ctx));
  }
  return out;
}

export function fromList(list, ctx = {}) {
  return (list || []).map(x => {
    const base = baseLetters(x.needs || [], ctx.letters || []);
    return finish({
      id: x.id, item: { id: x.item.id, te: x.item.te, rom: x.item.rom || '', en: x.item.en || '', audio: x.item.audio || null },
      units: x.units, base, needs: base, letters: (x.needs || []).slice(), lesson: x.lesson || null, unit: x.unit || String(x.item.id || '').split('.')[0],
      also: [], source: 'item',
    }, ctx, true);   // wordList only lists words of finished lessons
  });
}

export const listJoin = xs => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export function reasonText(r) {
  if (!r) return '';
  if (r.kind === 'lesson') return r.title ? `Finish “${r.title}” first` : 'Finish its lesson first';
  if (r.kind === 'learn') return `Learn ${listJoin(r.glyphs || [])} in Letters ${r.num} first`;
  return `Write ${listJoin(r.glyphs || [])} at Copy first`;
}

/** Words grouped by unit, then by lesson, in pool (course) order. */
export function unitGroups(entries) {
  const units = [];
  const byUnit = new Map();
  for (const e of entries) {
    let u = byUnit.get(e.unit);
    if (!u) { u = { unit: e.unit, n: 0, open: 0, lessons: [], byLesson: new Map() }; byUnit.set(e.unit, u); units.push(u); }
    let ls = u.byLesson.get(e.lesson);
    if (!ls) { ls = { lesson: e.lesson, words: [] }; u.byLesson.set(e.lesson, ls); u.lessons.push(ls); }
    ls.words.push(e);
    u.n += 1;
    if (e.unlocked) u.open += 1;
  }
  for (const u of units) delete u.byLesson;
  return units;
}

/** The furthest unit (in pool order) with a finished lesson; the first unit when none is finished. */
export function currentUnit(entries) {
  let cur = entries.length ? entries[0].unit : null;
  for (const e of entries) if (e.lessonDone) cur = e.unit;
  return cur;
}

/**
 * Header and Home counts (S22): due = at Recall or Listen with the date passed; fresh = being learnt (below
 * Recall) plus, when at most NEW_WORDS never-written words are open, those words; when more are open they are
 * not counted one by one: wordsReady says "new words ready". run = how long a practice run is.
 */
export function wordCounts(ids, items, now, isDue, session = 8) {
  let due = 0, learning = 0, words = 0;
  for (const id of ids) {
    const r = items[id];
    if (!r && id.startsWith('W:')) { words += 1; continue; }
    const st = r ? (r.stage | 0) : 0;
    if (st < 4) learning += 1;
    else if (isDue(r, now)) due += 1;
  }
  const wordsReady = words > NEW_WORDS;
  const fresh = learning + (wordsReady ? 0 : words);
  return { due, fresh, words, wordsReady, run: Math.min(session, due + learning + Math.min(NEW_WORDS, words)) };
}

/** S36 item 10: one known word made only of letters met, to read. `taught` ids met (array or Set), `fresh` the ids
 *  just learnt: a word with one of them comes first, then the shorter word. null when there is none. */
export function readThis(taught, words, fresh = []) {
  const met = new Set(taught || []), now = new Set(fresh || []);
  const own = w => (w.letters || []);
  const ok = (words || []).filter(w => w.lessonDone && w.units.length > 1 && own(w).length && own(w).every(id => met.has(id)));
  const rank = w => [own(w).some(id => now.has(id)) ? 0 : 1, w.units.length];
  return ok.map((w, i) => [rank(w), i, w]).sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || a[1] - b[1]).map(x => x[2])[0] || null;
}

/** S36 item 11: the word of a finished lesson to write now: open for writing, never written first, then the least
 *  practised. `state` {words: pool entries, items: writing records}. null when none is open. */
export function wordToWrite(lesson, { words = [], items = {} } = {}) {
  const st = w => (items[w.id] ? items[w.id].stage || 0 : -1);
  return words.filter(w => w.unlocked && (w.lesson === lesson || (w.also || []).includes(lesson)))
    .map((w, i) => [st(w), w.units.length, i, w]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).map(x => x[3])[0] || null;
}
