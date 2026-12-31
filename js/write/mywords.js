// write/mywords.js: "My words" (SPECS S36 WRT-08): up to 10 Telugu words the learner types or pastes, mostly
// family names, each with an English label.
//
//   cleanWord(text) -> string              NFC, zero-width and direction marks out, spaces tidied
//   checkWord(text, {have}) -> {ok, te, units} | {ok: false, code, error}
//   checkLabel(text) -> {ok, en} | {ok: false, error}
//   addMyWord(te, en, now?) -> {ok, id} | {ok: false, field, error}
//   removeMyWord(id)
//   myWords() -> [{id, te, en, at}]        oldest first; a damaged record is left out
//   myEntries(ctx) -> [pool entry]         as write/words.js, plus {my: true, unmet: [syllable of the word with a letter not met yet]}
//       ctx {letters: letters.json letters, taught: Set}
//
// Kept inside the writing record: writing.items['W:my-<hash>'] = {...stage, due..., my: {te, en, at}}, so a word and
// its progress are in the backup file and in the merge import with no other change. Nothing here uses the network,
// and no Telugu is ever made from English letters.

import * as store from '../store.js';
import { split } from '../aksharas.js';
import { baseLetters } from './words.js';

export const MY_MAX = 10, MY_UNITS = 8, LABEL_MAX = 30;
const PRE = 'W:my-';
export const isMine = id => String(id).startsWith(PRE);

const VIRAMA = '\u0C4D', ZWNJ = '\u200C';
export const SAY = {
  empty: 'Type or paste a word first.',
  script: 'Type or paste it in Telugu script.',
  broken: 'A part of this word is missing. Paste the whole word again.',
  long: `That is too long for the writing box. Use up to ${MY_UNITS} syllables, for example only the first name.`,
  twice: 'You already have this word.',
  full: `You have ${MY_MAX} words. Remove one to add another.`,
  label: 'Write in English who or what it is.',
};

export function cleanWord(text) {
  let s = String(text == null ? '' : text).normalize('NFC');
  // what chat apps paste along: zero-width space / joiner, direction marks, byte order mark, soft hyphen
  s = s.replace(/[\u200B\u200D-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g, '');
  s = s.replace(/[\s\u00A0]+/g, ' ').trim();
  s = s.replace(/^[.,!?;:'"\u2018-\u201D()*_~-]+|[.,!?;:'"\u2018-\u201D()*_~-]+$/g, '').trim();
  // the zero-width non-joiner means something only after a virama inside a word (it keeps two letters apart)
  return [...s].filter((ch, i, a) => ch !== ZWNJ || (a[i - 1] === VIRAMA && a[i + 1] && a[i + 1] !== ' ' && a[i + 1] !== ZWNJ)).join('');
}

const LETTER = /^[\u0C05-\u0C14\u0C15-\u0C39\u0C58-\u0C5A\u0C5D\u0C60\u0C61]/;
const WHOLE = /^[\u0C00-\u0C63\u200C ]+$/;

export function checkWord(text, { have = [] } = {}) {
  const te = cleanWord(text);
  const no = code => ({ ok: false, code, error: SAY[code] });
  if (!te) return no('empty');
  if (!WHOLE.test(te)) return no('script');
  const units = te.split(' ').flatMap(w => split(w));
  if (units.some(u => !LETTER.test(u) || /[\u0C3E-\u0C4C]{2}/.test(u))) return no('broken');
  if (units.length > MY_UNITS) return no('long');
  if (have.includes(te)) return no('twice');
  return { ok: true, te, units };
}

export function checkLabel(text) {
  const en = String(text == null ? '' : text).replace(/[\u0000-\u001F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX).trim();
  return en ? { ok: true, en } : { ok: false, code: 'label', error: SAY.label };
}

function hash(te) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of te) { const c = ch.codePointAt(0); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const load = () => { const w = store.get('writing'); return w && typeof w === 'object' && w.items && typeof w.items === 'object' ? w : { items: {} }; };

export function myWords() {
  const out = [];
  for (const [id, r] of Object.entries(load().items)) {
    if (!isMine(id) || !r || !r.my) continue;
    const c = checkWord(r.my.te), l = checkLabel(r.my.en);   // an imported file is checked like typed text
    if (c.ok) out.push({ id, te: c.te, en: l.ok ? l.en : 'My word', at: String(r.my.at || ''), units: c.units });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

export function addMyWord(te, en, now = Date.now()) {
  const mine = myWords();
  const c = checkWord(te, { have: mine.map(w => w.te) });
  if (!c.ok) return { ...c, field: 'te' };
  if (mine.length >= MY_MAX) return { ok: false, code: 'full', field: 'te', error: SAY.full };
  const l = checkLabel(en);
  if (!l.ok) return { ...l, field: 'en' };
  const w = load();
  const id = PRE + hash(c.te);
  w.items[id] = { stage: 0, box: 0, due: null, last: null, passes: 0, fails: 0, skips: 0, best: 0,
    my: { te: c.te, en: l.en, at: new Date(now).toISOString() } };
  store.set('writing', w);
  return { ok: true, id };
}

export function removeMyWord(id) {
  const w = load();
  if (!isMine(id) || !w.items[id]) return false;
  delete w.items[id];
  store.set('writing', w);
  return true;
}

/** letters.json ids in a word, and the parts that letters.json does not have. */
export function lettersIn(te, letters = []) {
  const by = new Map();
  for (const l of letters) if (l.type !== 'cluster') { const g = String(l.glyph || '').replace(/[^\u0C00-\u0C7F]/g, ''); if (g && !by.has(g)) by.set(g, l.id); }
  const ids = [], unknown = [];
  const add = id => { if (id && !ids.includes(id)) ids.push(id); };
  for (const l of letters) if (l.type === 'cluster' && te.includes(l.glyph)) add(l.id);
  if (/\u0C4D(?![\u0C15-\u0C39\u0C58-\u0C5D])/.test(te)) add(by.get(VIRAMA));   // a consonant that ends with no vowel
  for (const ch of te) {
    if (ch === VIRAMA || ch === ZWNJ || ch === ' ') continue;
    const id = by.get(ch);
    if (id) add(id); else if (!unknown.includes(ch)) unknown.push(ch);
  }
  return { ids, unknown };
}

export function myEntries({ letters = [], taught = new Set() } = {}) {
  return myWords().map(w => {
    const { ids, unknown } = lettersIn(w.te, letters);
    const base = baseLetters(ids, letters);
    // S45: the word's own syllables, as they stand in it: a sign alone would be named by a syllable that the word does not have (ని for ి)
    const isNew = te => { const p = lettersIn(te, letters); return p.ids.some(id => !taught.has(id)) || p.unknown.some(ch => LETTER.test(ch)); };
    const unmet = [...new Set(split(w.te).filter(u => u.trim() && isNew(u)))];
    return { id: w.id, item: { id: w.id.slice(2), te: w.te, rom: '', en: w.en, audio: null }, units: w.units, base, needs: base, letters: ids,
      lesson: null, unit: 'my', also: [], source: 'my', my: true, lessonDone: true, need: [], unlocked: true, reason: null, unmet };
  });
}
