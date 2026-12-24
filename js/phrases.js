// phrases.js: the phrasebook's pure part (SPECS S24 part 1, S35). No DOM, no store, no imports.
//
//   buildList(index, units, lessonsDone) -> {groups, entries}
//       every word / phrase / sentence of every unit in index.json, by unit, then by lesson in course
//       order (a lesson's own items, then its practice sentences). An item listed twice is kept once,
//       where it first appears. Letters are not listed. `units[i]` is the loaded unit of index.units[i]
//       (null when it could not be loaded: that unit is left out). lessonsDone: {lessonId: {done}}.
//   foldEn(s), foldRom(s)           search folding (S24 "Search")
//   latinFor(item, loan)            the item's latin_alt spellings (compiled into unit.loan: spelling -> rom)
//   parseQuery(text) -> [word]      one entry per search word (empty when nothing to search)
//   matches(entry, query) -> bool   every search word matches English, romanization or Telugu
//   filter(entries, view, query, stars) -> {inView, shown}   view: 'all' | 'starred' (anything else = 'all')
//   viewOf(name)                    'house' | 'starred' | 'all' (an old or unknown name = 'all')
//   parts(groups)                   [{learnt, groups}]: finished lessons first, then the rest (S33 item 6)
//   houseItems(units)               the five phrases of "At their house", in order (those that are there)
//   shortEn(en)                     "goodbye (“I'll go…”)" -> "Goodbye" for the large cards
//   countText(shown, total)         "12 phrases" / "3 of 12 phrases"
//   isStarred(stars, id), mergeStars(a, b)  progress.stars = {id: {on, at}}; per id the later `at` wins
//   registerWords(register)         "Polite" / "Everyday" / null (neutral)

const KINDS = new Set(['word', 'phrase', 'sentence']);
const MARKS = /\p{M}+/gu;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nfc = (s) => String(s ?? '').normalize('NFC');
const TELUGU = /[ఀ-౿]/;

/** English: case-folded, accents and punctuation gone (apostrophes join: "I'm" -> "im"), single spaces. */
export function foldEn(s) {
  return String(s ?? '').normalize('NFD').replace(MARKS, '').toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Romanization: diacritics and doubled vowels folded (kādu, kadu, kaadu -> kadu), punctuation gone. */
export function foldRom(s) {
  return String(s ?? '').normalize('NFD').replace(MARKS, '').toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/([aeiou])\1+/g, '$1')
    .trim();
}

/** The latin_alt spellings that belong to this item: a loan's romanization equals one of its words'. */
export function latinFor(item, loan) {
  if (!isObj(loan) || !item) return [];
  const words = new Set();
  for (const t of Array.isArray(item.tokens) ? item.tokens : []) if (t && t.rom) words.add(foldRom(t.rom));
  for (const w of foldRom(item.rom).split(' ')) if (w) words.add(w);
  const out = [];
  for (const [spelling, rom] of Object.entries(loan)) {
    if (words.has(foldRom(rom))) out.push(String(spelling));
  }
  return out;
}

function entryFor(item, unit, lesson, pos) {
  const en = [item.en, ...(Array.isArray(item.en_alt) ? item.en_alt : [])];
  const enWords = new Set();
  for (const s of en) for (const w of foldEn(s).split(' ')) if (w) enWords.add(w);
  const latin = latinFor(item, unit.loan);
  // the sound spelling of every other accepted answer finds the phrase too
  const alts = (Array.isArray(item.alts) ? item.alts : []).map((a) => a && a.rom);
  const rom = [...new Set([item.rom, ...latin, ...alts].map(foldRom))].filter(Boolean);
  const te = [item.te, ...(Array.isArray(item.te_alt) ? item.te_alt : [])].map(nfc).filter(Boolean);
  return {
    id: item.id, item, unitId: unit.id, lessonId: lesson.id, pos,
    learnt: false, latin,
    enKey: ' ' + [...enWords].join(' '),   // a word-prefix test is `enKey.includes(' ' + word)`
    romKey: rom.join('|'),
    teKey: te.join('|'),
  };
}

export function buildList(index, units, lessonsDone = {}) {
  const groups = [];
  const entries = [];
  const seen = new Set();
  const done = isObj(lessonsDone) ? lessonsDone : {};
  const listed = (isObj(index) && Array.isArray(index.units)) ? index.units : [];
  listed.forEach((meta, ui) => {
    const unit = Array.isArray(units) ? units[ui] : null;
    if (!isObj(unit) || !Array.isArray(unit.items)) return;
    const byId = new Map(unit.items.map((it) => [it && it.id, it]));
    const titles = new Map(((meta && meta.lessons) || []).map((l) => [l.id, l.title]));
    const g = { id: unit.id || (meta && meta.id), title: unit.title || (meta && meta.title) || '', n: ui + 1, lessons: [] };
    for (const lesson of Array.isArray(unit.lessons) ? unit.lessons : []) {
      if (!lesson || !lesson.id) continue;
      const lg = { id: lesson.id, title: lesson.title || titles.get(lesson.id) || '', done: !!(isObj(done[lesson.id]) && done[lesson.id].done), entries: [] };
      for (const id of [...(lesson.items || []), ...(lesson.practice || [])]) {
        const it = byId.get(id);
        if (!it || !KINDS.has(it.kind) || seen.has(id)) continue;
        seen.add(id);
        const e = entryFor(it, unit, lesson, entries.length);
        e.learnt = lg.done;
        lg.entries.push(e);
        entries.push(e);
      }
      if (lg.entries.length) g.lessons.push(lg);
    }
    if (g.lessons.length) groups.push(g);
  });
  return { groups, entries };
}

/** Search words: [{en: [tokens], rom, te}] ('' / [] where that kind has nothing to match). */
export function parseQuery(text) {
  const out = [];
  for (const raw of String(text ?? '').trim().split(/\s+/)) {
    if (!raw) continue;
    const te = TELUGU.test(raw) ? nfc(raw).replace(/[.,?!;:"'“”‘’()]/g, '') : '';
    const en = foldEn(raw).split(' ').filter(Boolean);
    const rom = foldRom(raw);
    if (!te && !en.length && !rom) continue;
    out.push({ en, rom, te });
  }
  return out;
}

export function matches(entry, query) {
  for (const w of query) {
    if (w.te && entry.teKey.includes(w.te)) continue;
    if (w.en.length && w.en.every((t) => entry.enKey.includes(' ' + t))) continue;
    if (w.rom && entry.romKey.includes(w.rom)) continue;
    return false;
  }
  return true;
}

export function isStarred(stars, id) {
  return !!(isObj(stars) && isObj(stars[id]) && stars[id].on === true);
}

export function viewOf(name) {
  return name === 'house' || name === 'starred' ? name : 'all';
}

export function inView(entry, view, stars) {
  return view === 'starred' ? isStarred(stars, entry.id) : true;
}

/** Finished lessons first, then the rest; each part keeps the course order. A part with nothing is left out. */
export function parts(groups) {
  return [true, false].map((learnt) => ({
    learnt,
    groups: groups.map((g) => ({ ...g, lessons: g.lessons.filter((l) => l.done === learnt) })).filter((g) => g.lessons.length),
  })).filter((p) => p.groups.length);
}

// S33 item 6: what a guest needs when the talk is too fast, and the two words nobody should lack.
export const HOUSE = ['u01.artham-kaledu', 'u01.malli-cheppandi', 'u01.mellaga', 'u01.dhanyavadalu', 'u01.vellostanu'];

export function houseItems(units) {
  const byId = new Map();
  for (const u of Array.isArray(units) ? units : [units]) for (const it of (u && u.items) || []) if (it) byId.set(it.id, it);
  return HOUSE.map((id) => byId.get(id)).filter(Boolean);
}

export function shortEn(en) {
  const s = String(en ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** The entries in the view, and those of them the search keeps. */
export function filter(entries, view, query, stars) {
  const inV = [];
  const shown = [];
  for (const e of entries) {
    if (!inView(e, view, stars)) continue;
    inV.push(e);
    if (!query.length || matches(e, query)) shown.push(e);
  }
  return { inView: inV, shown };
}

export function countText(shown, total) {
  const word = (n) => (n === 1 ? 'phrase' : 'phrases');
  return shown === total ? `${total} ${word(total)}` : `${shown} of ${total} ${word(total)}`;
}

const time = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };

/** progress.stars merge (S24 "Stored"): union by id; the entry with the later `at` wins. */
export function mergeStars(a, b) {
  const out = isObj(a) ? JSON.parse(JSON.stringify(a)) : {};
  if (!isObj(b)) return out;
  for (const [id, v] of Object.entries(b)) {
    if (!isObj(v) || typeof v.on !== 'boolean') continue;
    const mine = out[id];
    const tm = isObj(mine) ? time(mine.at) : null, tv = time(v.at);
    if (!isObj(mine) || (tv !== null && (tm === null || tv > tm))) out[id] = { ...v };
  }
  return out;
}

export function registerWords(register) {
  if (register === 'polite') return 'Polite';
  if (register === 'familiar') return 'Everyday';
  return null;
}
