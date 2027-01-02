// Grading (SPECS S6). Pure: no DOM, no storage.
// check(exercise, answer, settings) -> {correct, close, skipped, expected, diff, perItem, message, typed}
// orders(item) -> accepted token lists for a Telugu bank (S6 "Word order").

import { diff as unitDiff } from './aksharas.js';

const TELUGU = /[ఀ-౿]/;
const ZWNJ = '‌';

function base() {
  return { correct: false, close: false, skipped: false, expected: null, diff: null,
           perItem: null, message: null, typed: null };
}

// ---- English ----------------------------------------------------------------

const CONTRACTIONS = {
  "i'm": 'i am', "you're": 'you are', "he's": 'he is', "she's": 'she is', "it's": 'it is',
  "we're": 'we are', "they're": 'they are', "don't": 'do not', "doesn't": 'does not',
  "didn't": 'did not', "isn't": 'is not', "aren't": 'are not', "can't": 'can not',
  'cannot': 'can not', "won't": 'will not', "what's": 'what is', "that's": 'that is',
  "there's": 'there is', "i'll": 'i will',
};
const ARTICLES = new Set(['a', 'an', 'the']);

export function normEnglish(s) {
  let t = String(s).toLowerCase().replace(/[‘’]/g, "'");
  t = t.replace(/\([^)]*\)/g, ' ');
  t = t.replace(/[.,!?"“”]/g, '').replace(/-/g, ' ');   // S42: the content has typographic quotes, a keyboard may not
  const toks = [];
  for (const w of t.split(/\s+/).filter(Boolean)) {
    for (const x of (CONTRACTIONS[w] || w).split(' ')) toks.push(x);
  }
  return toks.map(w => w.replace(/'/g, '')).filter(w => w && !ARTICLES.has(w)).join(' ');
}

function checkEnglish(accept, text) {
  const r = base();
  const given = normEnglish(text);
  r.expected = accept[0] ?? null;
  r.correct = accept.some(a => normEnglish(a) === given);
  return r;
}

// ---- Telugu script ----------------------------------------------------------

export function treatTelugu(s) {
  return String(s).normalize('NFC')
    .split(ZWNJ).join('')
    .replace(/[.,?!\-]/g, '')
    .replace(/\s+/g, ' ').trim()
    .split('ళ్ల').join('ళ్ళ')
    .split('ఱ').join('ర')
    .replace(/ండీ(?= |$)/g, 'ండి');
}

function diffCost(d) {
  let total = 0, gaps = 0;
  for (const x of d) {
    if (x.status !== 'ok') total++;
    if (x.status === 'missing' || x.status === 'extra') gaps++;
  }
  return [total, gaps];
}

// accept: [{te, value}] where value is what `expected` reports.
function checkTelugu(accept, text) {
  const r = base();
  const given = treatTelugu(text);
  if (accept.some(a => treatTelugu(a.te) === given)) {
    r.correct = true;
    r.expected = accept[0].value;
    return r;
  }
  // Wrong: the learner is shown the item's main form, and the diff is against it (never an alternate).
  if (accept.length) { r.expected = accept[0].value; r.diff = unitDiff(treatTelugu(accept[0].te), given); }
  return r;
}

// ---- Latin input ------------------------------------------------------------

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);
const LONG = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' };
const CAPS = { T: 'ṭ', D: 'ḍ', N: 'ṇ', L: 'ḷ', S: 'ṣ', R: 'ṛ', M: 'ṁ', H: 'ḥ' };
const STOP_NASAL = { k: 'ṅ', g: 'ṅ', c: 'ñ', j: 'ñ', 'ṭ': 'ṇ', 'ḍ': 'ṇ', t: 'n', d: 'n', p: 'm', b: 'm' };
const NASALS = new Set(['ṅ', 'ñ', 'ṇ', 'n', 'm', 'ṁ']);

// Step 0 (without names and loans).
function clean(s) {
  return String(s).normalize('NFC').replace(/[.,?!\-'"]/g, '').replace(/\s+/g, ' ').trim();
}

// Step 1: one word. `habit` = the English-habit reading of step 5.
function readWord(w, habit) {
  const ch = Array.from(w);
  let out = '';
  for (let i = 0; i < ch.length;) {
    const c = ch[i], nx = ch[i + 1];
    if (c === 'ṃ') { out += 'ṁ'; i++; }
    else if (LONG[c] && nx === c) {
      out += habit && c === 'e' ? 'ī' : habit && c === 'o' ? 'ū' : LONG[c];
      i += 2;
    }
    else if ((c === 'T' || c === 'D') && nx === 'h') { out += CAPS[c] + 'h'; i += 2; }
    else if (c === 's' && nx === 'h') { out += 'ś'; i += 2; }
    else if (c === 'j' && nx === 'n') { out += 'jñ'; i += 2; }
    else if (CAPS[c]) { out += CAPS[c]; i++; }
    else if (c === 'w') { out += 'v'; i++; }
    else if (c === 'f') { out += 'ph'; i++; }
    else if (c === 'z') { out += 'j'; i++; }
    else if (c === 'c' && nx !== 'h') { out += 'ch'; i++; }
    else if (c === 'h' && VOWELS.has(ch[i - 1]) && (nx === 'k' || nx === 'p')) { out += 'ḥ'; i++; }
    else { out += c.toLowerCase(); i++; }
  }
  return out;
}

// words: [{text, rom: bool}]; substituted names and loans are already romanization.
function read(words, habit) {
  return words.map(w => (w.rom ? w.text : readWord(w.text, habit))).join(' ');
}

// Step 2.
export function canonical(s) {
  const a = Array.from(s.replace(/ṣ/g, 'ś').replace(/ṟ/g, 'r'));
  for (let i = 0; i < a.length - 1; i++) {
    if (NASALS.has(a[i]) && STOP_NASAL[a[i + 1]]) a[i] = STOP_NASAL[a[i + 1]];
  }
  return a.join('').replace(/ṁ/g, 'm');
}

export function fold(s) {
  return s.replace(/[āīūēō]/g, m => ({ ā: 'a', ī: 'i', ū: 'u', ē: 'e', ō: 'o' })[m])
    .replace(/ṭ/g, 't').replace(/ḍ/g, 'd').replace(/ḷ/g, 'l')
    .replace(/[ṇñṅ]/g, 'n').replace(/ś/g, 's').replace(/ḥ/g, '')
    .replace(/chh/g, 'ch')
    .replace(/([kgjtdpb])h/g, '$1')
    .replace(/m(?=[kgcjtdpb])/g, 'n');
}

// ṛ may also be ri or ru; jñ may also be gn or gy (step 4).
function variants(s) {
  let out = [s];
  const swap = (from, tos) => {
    const next = [];
    for (const v of out) {
      const parts = v.split(from);
      let acc = [parts[0]];
      for (let k = 1; k < parts.length; k++) {
        const grown = [];
        for (const pre of acc) for (const to of tos) grown.push(pre + to + parts[k]);
        acc = grown;
      }
      next.push(...acc);
    }
    out = next;
  };
  swap('ṛ', ['ṛ', 'ri', 'ru']);
  swap('jñ', ['jñ', 'gn', 'gy']);
  return out;
}

const nospace = s => s.replace(/ /g, '');

// S40 point 9: common ways to type a word, on top of the fold: a doubled consonant written once, a final -am or
// -amu left out. Both sides are cut down the same way. Always "close", never "correct".
export function loose(s) {
  return s.split(' ').map(w => fold(w).replace(/^(.{3,})amu?$/, '$1').replace(/(ch|[^aeiou])\1+/g, '$1')).join('');
}

// ee is ī in one word and ē in the next (meeru, peeru), oo the same: every mix of the two readings.
const MIX_MAX = 6;
function looseReadings(words) {
  let out = [[]];
  const n = words.reduce((k, w) => k + (w.rom ? 0 : (w.text.match(/ee|oo/g) || []).length), 0);
  for (const w of words) {
    let ways = [''];
    for (const part of w.rom || n > MIX_MAX ? [w.text] : w.text.split(/(ee|oo)/)) {
      const as = part === 'ee' && !w.rom ? ['ee', 'ii'] : part === 'oo' && !w.rom ? ['oo', 'uu'] : [part];
      ways = ways.flatMap(x => as.map(y => x + y));
    }
    out = out.flatMap(o => ways.map(text => [...o, { text, rom: w.rom }]));
  }
  return out.map(ws => loose(canonical(read(ws, false))));
}

// S46: more ways people write a word, all "close": y before a first e (yevaru), sh for kṣ, and one vowel left out or put
// in inside a word. A word's first and last letter stay: there a vowel makes another word or another form.
const noY = s => s.replace(/(^| )y(?=[eē])/g, '$1');
const kshAsSh = s => s.replace(/kś/g, 'ś');
const softWords = s => s.split(' ').map(fold);
function vowelApart(a, b) {   // the same but for one vowel inside the longer one
  const [x, y] = a.length > b.length ? [a, b] : [b, a];
  if (x.length !== y.length + 1 || x.length < 5) return false;
  for (let i = 1; i < x.length - 1; i++) if (VOWELS.has(x[i]) && x.slice(0, i) + x.slice(i + 1) === y) return true;
  return false;
}
function softMatch(readings, acc) {
  const mine = [acc.can, kshAsSh(acc.can)].map(softWords), want = new Set([...mine.map(w => w.join('')), ...variants(kshAsSh(acc.can)).map(v => fold(nospace(v)))]);
  const early = /(^| )[eē]/.test(acc.can);
  return readings.flatMap(x => { const c = canonical(x); return early ? [c, noY(c)] : [c]; }).some(c => {
    if (want.has(fold(nospace(c)))) return true;
    const got = softWords(c);
    return mine.some(w => w.length === got.length && w.filter((x, i) => x !== got[i]).length === 1
      && w.every((x, i) => x === got[i] || vowelApart(x, got[i])));
  });
}

// Step 3-5 for one reading against one accepted answer: 2 correct, 1 close, 0 wrong.
function gradeReading(reading, habitReading, acc, looser) {
  const inCan = canonical(reading);
  if (inCan === acc.can) return { grade: 2, message: null };
  if (nospace(inCan) === nospace(acc.can)) return { grade: 1, message: 'spaces' };
  if (acc.folds.has(fold(nospace(inCan)))) return { grade: 1, message: null };
  const hCan = nospace(canonical(habitReading));
  if (hCan === nospace(acc.can) || acc.folds.has(fold(hCan))) return { grade: 1, message: null };
  if (looser().some(x => acc.loose.has(x))) return { grade: 1, message: null, loose: true };
  if (softMatch([reading, habitReading], acc)) return { grade: 1, message: null, loose: true, soft: true };
  return { grade: 0, message: null };
}

const isSpaceOrPunct = te => /^[\s.,?!\-‌]*$/.test(te);
const nasalToN = s => {
  const a = Array.from(s);
  for (let i = 0; i < a.length - 1; i++) if (NASALS.has(a[i]) && STOP_NASAL[a[i + 1]]) a[i] = 'n';
  return a;
};

// Character alignment by the S2 method; returns ops [{op, i, j}].
function align(E, G) {
  const m = E.length, n = G.length;
  const cost = Array.from({ length: m + 1 }, () => new Array(n + 1));
  const add = (c, t, g) => [c[0] + t, c[1] + g];
  const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  for (let i = m; i >= 0; i--) {
    for (let j = n; j >= 0; j--) {
      if (i === m && j === n) { cost[i][j] = [0, 0]; continue; }
      let best = null;
      const take = c => { if (best === null || less(c, best)) best = c; };
      if (i < m && j < n) take(add(cost[i + 1][j + 1], E[i] === G[j] ? 0 : 1, 0));
      if (i < m) take(add(cost[i + 1][j], 1, 1));
      if (j < n) take(add(cost[i][j + 1], 1, 1));
      cost[i][j] = best;
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < m || j < n) {
    const here = cost[i][j];
    if (i < m && j < n && same(add(cost[i + 1][j + 1], E[i] === G[j] ? 0 : 1, 0), here)) {
      ops.push({ op: E[i] === G[j] ? 'ok' : 'wrong', i, j }); i++; j++;
    } else if (i < m && same(add(cost[i + 1][j], 1, 1), here)) {
      ops.push({ op: 'missing', i, j }); i++;
    } else {
      ops.push({ op: 'extra', i, j }); j++;
    }
  }
  return { ops, cost: cost[0][0] };
}

// Step 8.
function latinDiff(acc, reading) {
  const units = (acc.units || []).filter(u => !isSpaceOrPunct(u.te));
  const owner = [];
  let joined = '';
  units.forEach((u, k) => {
    const r = Array.from(String(u.rom).normalize('NFC'));
    for (let c = 0; c < r.length; c++) owner.push(k);
    joined += r.join('');
  });
  const E = nasalToN(canonical(joined));
  const G = nasalToN(nospace(canonical(reading)));
  const { ops, cost } = align(E, G);
  const marked = units.map(() => false);
  for (const o of ops) {
    if (o.op === 'ok') continue;
    if (!units.length) break;
    const k = o.op === 'extra' ? (o.i < E.length ? owner[o.i] : units.length - 1) : owner[o.i];
    marked[k] = true;
  }
  return { diff: units.map((u, k) => ({ unit: u, marked: marked[k] })), cost,
           marks: marked.filter(Boolean).length };
}

/**
 * S40 point 9: the romanizations of other taught items that a loose reading could take for this answer (sarē "okay"
 * for sārī "sorry", typed saree). exgen puts them in a typed step as `rivals`; typed exactly, they are the other word.
 */
export function rivals(accept, items) {
  const bones = rom => fold(kshAsSh(noY(canonical(clean(rom))))).replace(/[aeiou ]/g, '').replace(/(ch|.)\1+/g, '$1');
  const own = new Set(accept.map(a => canonical(clean(a.rom)))), keys = new Set(accept.map(a => bones(a.rom)));
  const out = new Set();
  for (const it of items) {
    if (it.kind === 'sentence') continue;
    for (const x of [it, ...(it.alts || [])]) if (x.rom && keys.has(bones(x.rom)) && !own.has(canonical(clean(x.rom)))) out.add(x.rom);
  }
  // an ending the answer is accepted with anyway (-aṇḍī for -aṇḍi) is no other word
  return [...out].filter(rom => !accept.some(a => nospace(canonical(clean(a.rom))) === nospace(canonical(clean(rom)).replace(/ṇḍī$/, 'ṇḍi'))));
}

function checkLatin(ex, text, settings) {
  const r = base();
  const accept = (ex.accept || []).map(a => {
    const can = canonical(clean(a.rom));
    const folds = new Set(variants(nospace(can)).map(fold));
    return { a, can, folds, loose: new Set(variants(can).map(loose)), units: a.units };
  });
  const names = lowerKeys(ex.names), loan = lowerKeys(ex.loan);
  const cleaned = clean(text);

  // Step 6 versions of the cleaned input.
  const words = cleaned ? cleaned.split(' ') : [];
  const lowFirst = w => (w ? w[0].toLowerCase() + w.slice(1) : w);
  const versions = [
    words,
    words.map(lowFirst),
    words.map((w, k) => (k === 0 ? lowFirst(w) : w)),
  ];
  if (!/\p{Ll}/u.test(cleaned)) versions.push(words.map(w => w.toLowerCase()));

  let loanUsed = false;
  const substitute = ws => ws.map(w => {
    const key = w.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(names, key)) return { text: String(names[key]).normalize('NFC'), rom: true };
    if (Object.prototype.hasOwnProperty.call(loan, key)) { loanUsed = true; return { text: String(loan[key]).normalize('NFC'), rom: true }; }
    return { text: w, rom: false };
  });

  let best = null;
  versions.forEach((v, vi) => {
    const ws = substitute(v);
    const reading = read(ws, false), habit = read(ws, true);
    let made = null;
    const looser = () => (made = made || looseReadings(ws));
    accept.forEach((acc, ai) => {
      const g = gradeReading(reading, habit, acc, looser);
      const cand = { g, acc, ai, vi, reading };
      if (g.grade < 2) Object.assign(cand, latinDiff(acc, reading));
      else Object.assign(cand, { marks: 0, cost: [0, 0] });
      if (!best || better(cand, best)) best = cand;
    });
  });
  if (!best) return r;

  // S40: exactly another taught word: that word was meant
  if (best.g.grade === 1 && (ex.rivals || []).length) {
    const other = new Set(ex.rivals.map(r => canonical(clean(r))));
    if (versions.some(v => other.has(canonical(read(v.map(w => ({ text: w, rom: false })), false))))) best.g = { grade: 0, message: null };
    // S46: as near to another taught word as these ways of writing go: not this one
    const near = new Set(ex.rivals.flatMap(r => [fold(nospace(canonical(clean(r)))), loose(canonical(clean(r)))]));
    if (best.g.soft && versions.some(v => [false, true].some(h => { const c = canonical(read(v.map(w => ({ text: w, rom: false })), h)); return near.has(fold(nospace(c))) || near.has(loose(c)); }))) best.g = { grade: 0, message: null };
  }

  let grade = best.g.grade;
  let message = best.g.message;
  let d = best.diff || null;
  if (grade === 2 && loanUsed) {
    grade = 1; message = 'respell';
    d = latinDiff(best.acc, best.reading).diff.map(x => ({ unit: x.unit, marked: false }));
  }
  // Q3c minor 4: Strict turns a near miss wrong and says why; the diff is against the main form,
  // read from what was typed (a loan word is not swapped for its romanization here).
  let strictMiss = false;
  if (grade === 1 && settings && settings.strict) {
    grade = 0; strictMiss = true; message = 'strict';
    if (loanUsed) best = { ...best, ai: -1, reading: read(versions[best.vi].map(w => ({ text: w, rom: false })), false) };
  }
  const unmarked = message === 'spaces' || message === 'respell';
  if (unmarked) d = d && d.map(x => ({ unit: x.unit, marked: false }));
  if (grade === 0 && message === 'spaces') message = null;
  if (strictMiss) best.ai = -1; // always diff against accept[0] below

  r.correct = grade >= 1;
  r.close = grade === 1;
  r.message = message;
  if (grade === 2) { r.expected = ex.accept[0]; r.diff = null; }
  else if (grade === 1) { r.expected = best.acc.a; r.diff = d; } // close: the nearest accepted form
  else {
    // Wrong: the item's main form, with the diff against it (never the nearest alternate).
    r.expected = ex.accept[0];
    if (best.ai !== 0) d = latinDiff(accept[0], best.reading).diff;
    r.diff = d;
  }
  return r;
}

function better(a, b) {
  if (a.g.grade !== b.g.grade) return a.g.grade > b.g.grade;
  // S40: a form that is nearer than the loose reading is the one meant
  if (!a.g.loose !== !b.g.loose) return !a.g.loose;
  // Close: when the main form (accept[0]) is itself close, it is the one shown (Q3b S4).
  if (a.g.grade === 1 && (a.ai === 0) !== (b.ai === 0)) return a.ai === 0;
  if (a.marks !== b.marks) return a.marks < b.marks;
  if (a.cost[0] !== b.cost[0]) return a.cost[0] < b.cost[0];
  if (a.cost[1] !== b.cost[1]) return a.cost[1] < b.cost[1];
  return false; // ties: the earlier version, then the earlier accepted answer
}

function lowerKeys(map) {
  const out = {};
  for (const [k, v] of Object.entries(map || {})) out[k.toLowerCase()] = v;
  return out;
}

// ---- S26 rule 3: what a near miss got wrong, in words ---------------------------

const ASCII = { ā: 'aa', ī: 'ii', ū: 'uu', ē: 'ee', ō: 'oo', ṭ: 'T', ḍ: 'D', ṇ: 'N', ḷ: 'L', ṣ: 'S', ṛ: 'R',
  ṁ: 'M', ṃ: 'M', ḥ: 'H', ś: 'sh', ñ: 'n', ṅ: 'n', ṟ: 'r' };

/** How a romanization is typed with the S6 scheme: kādu -> kaadu, ṭ -> T (punctuation dropped). */
export function typeKeys(rom) {
  return Array.from(String(rom ?? '').normalize('NFC').replace(/[.,?!"]/g, '').trim())
    .map(c => ASCII[c] ?? c).join('');
}

const LONG_OF = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' };
const SHORT_OF = { ā: 'a', ī: 'i', ū: 'u', ē: 'e', ō: 'o' };
const RETRO = { ṭ: 't', ḍ: 'd', ṇ: 'n', ḷ: 'l' };
const ASPIRABLE = new Set(['k', 'g', 'c', 'j', 'ṭ', 'ḍ', 't', 'd', 'p', 'b']);
const VOWEL = /[aiueoāīūēōṛ]/;

/**
 * The differences of a near miss, from the same reading and alignment the grader uses.
 * expRom: the expected romanization; text: what was typed (Latin letters).
 * -> [{kind: 'long'|'short'|'retroflex'|'sh'|'aspirate'|'noaspirate'|'visarga'|'double'|'single', exp, key}] (one per kind + letter)
 * S44: `exp` is always a letter of the expected word as it is written there (ṣ stays ṣ, although it is graded like ś).
 */
export function nearMiss(expRom, text) {
  if (!expRom || !text || TELUGU.test(text)) return [];
  const W = Array.from(nospace(clean(expRom)));              // the word's own letters, one for one with E
  const E = Array.from(nospace(canonical(clean(expRom))));
  const held = (e, i) => !VOWEL.test(e) && e !== 'h' && W[i] === e && (W[i - 1] === e || W[i + 1] === e);   // S45: either of the two can be the one left out
  const words = clean(text).split(' ').filter(Boolean).map(w => ({ text: w, rom: false }));
  const G = Array.from(nospace(canonical(read(words, false))));
  const { ops } = align(E, G);
  // S45: of two readings that cost the same, the one that sets a vowel beside a vowel (nnā typed na: the n is missing, the ā short)
  ops.forEach((o, k) => {
    const p = ops[k + 1], v = x => VOWEL.test(x);
    if (o.op === 'wrong' && p && p.op === 'missing' && v(E[o.i]) !== v(G[o.j]) && v(E[p.i]) === v(G[o.j])) {
      p.op = E[p.i] === G[o.j] ? 'ok' : 'wrong'; p.j = o.j; o.op = 'missing';
    }
  });
  const out = [], seen = new Set();
  const add = (kind, exp, key) => { const k = kind + exp; if (!seen.has(k)) { seen.add(k); out.push({ kind, exp, key }); } };
  for (const o of ops) {
    const e = E[o.i], g = G[o.j];
    if (o.op === 'wrong') {
      if ((e === 'ī' && g === 'ē') || (e === 'ū' && g === 'ō')) add('habit', e, ASCII[e]);
      else if (SHORT_OF[e] && (g === SHORT_OF[e] || SHORT_OF[g])) add('long', e, ASCII[e]);
      else if (SHORT_OF[g] && LONG_OF[e] === g) add('short', e, e);
      else if (RETRO[e] && g === RETRO[e] && W[o.i] === e) add('retroflex', e, ASCII[e]);
      else if (e === 'ś' && g === 's') add('sh', W[o.i], typeKeys(W[o.i]));
    } else if (o.op === 'missing') {
      if (e === 'h' && ASPIRABLE.has(E[o.i - 1])) add('aspirate', E[o.i - 1] + 'h', typeKeys(E[o.i - 1] + 'h'));
      else if (e === 'ḥ') add('visarga', e, 'H');
      else if (held(e, o.i)) add('double', e, typeKeys(e + e));
    } else if (o.op === 'extra') {
      const b = W[o.i - 1];
      if (g === 'h' && ASPIRABLE.has(b) && ASPIRABLE.has(G[o.j - 1])) add('noaspirate', b, typeKeys(b));
      else if (g === G[o.j - 1] && g === b && !VOWEL.test(g) && g !== 'h' && W[o.i - 2] !== g) add('single', g, typeKeys(g));
    }
  }
  return out;
}

const list = xs => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * One or two sentences that teach a near miss (S26 rule 3).
 * strict false: "The ā is long: type aa (kaadu)."  strict true: "Strict is on. The long ā is typed aa: kaadu."
 * Returns '' when nothing is known (the caller keeps its plain line).
 */
export function nearMissText(expRom, text, strict = false) {
  const notes = nearMiss(expRom, text);
  const word = typeKeys(expRom);
  if (!notes.length) return strict ? `Strict is on. Type it exactly: ${word}.` : '';
  const groups = new Map();
  for (const n of notes) { if (!groups.has(n.kind)) groups.set(n.kind, []); groups.get(n.kind).push(n); }
  const lines = [];
  for (const [kind, ns] of groups) {
    const exps = list(ns.map(n => n.exp)), keys = list(ns.map(n => n.key)), many = ns.length > 1;
    const plain = {
      long: `The ${exps} ${many ? 'are' : 'is'} long: type ${keys}`,
      short: `The ${exps} ${many ? 'are' : 'is'} short: type ${keys}`,
      retroflex: `The ${exps} ${many ? 'are' : 'is'} said with the tongue curled back: type ${keys}`,
      sh: `The ${exps} ${many ? 'are' : 'is'} said sh, not s: type ${keys}`,
      aspirate: `The ${exps} ${many ? 'have' : 'has'} a breath of h: type ${keys}`,
      noaspirate: `There is no h after ${exps}: type ${keys}`,
      visarga: `The ${exps} is a short breath: type ${keys}`,
      double: `The ${exps} ${many ? 'are' : 'is'} held: type ${keys}`,
      single: `The ${exps} ${many ? 'are' : 'is'} not held: type ${keys}`,
      habit: `The ${exps} ${many ? 'are' : 'is'} typed ${keys}, not ${list(ns.map(n => (n.exp === 'ī' ? 'ee' : 'oo')))}`,
    }[kind];
    const st = {
      long: `The long ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      short: `The short ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      retroflex: `The curled ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      sh: `The ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      aspirate: `The breathy ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      noaspirate: `There is no h after ${exps}: it is typed ${keys}`,
      visarga: `The ${exps} is typed ${keys}`,
      double: `The held ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
      single: `The ${exps} ${many ? 'are' : 'is'} typed once: ${keys}`,
      habit: `The ${exps} ${many ? 'are' : 'is'} typed ${keys}`,
    }[kind];
    lines.push(strict ? st : plain);
  }
  if (strict) return `Strict is on. ${lines.join('. ')}: ${word}.`;
  return `${lines.join('. ')} (${word}).`;
}

// ---- S26 rule 2: a word bank's wrong answer, tile by tile -------------------------

/**
 * placed: the placed tile values; accept: accepted orders (token lists or strings); english: compare
 * English words. -> {why: 'order'|'extra'|'missing'|null, marks: [bool] (true = this tile is off), extra: [values]}
 */
export function bankWhy(placed, accept, english = false) {
  const norm = english ? (w => normEnglish(w)) : (w => treatTelugu(w));
  const toks = a => (Array.isArray(a) ? a : english ? String(a).split(/\s+/) : tokens(a)).map(norm).filter(Boolean);
  const all = (placed || []).map(v => norm(String(v)));
  // positions among the tiles that count (an English article tile counts as nothing)
  const pos = [];
  all.forEach((g, i) => { if (g) pos.push(i); });
  const got = pos.map(i => all[i]);
  const orders = (accept || []).map(toks).filter(o => o.length);
  if (!orders.length) return { why: null, marks: all.map(() => false), extra: [] };
  const key = xs => xs.slice().sort().join('\u0001');
  const gotKey = key(got);
  // the accepted order closest to the placed tiles (most tiles in place)
  const score = o => got.reduce((s, g, i) => s + (o[i] === g ? 1 : 0), 0);
  const best = orders.reduce((b, o) => (score(o) > score(b) ? o : b), orders[0]);
  const left = new Map();
  for (const w of best) left.set(w, (left.get(w) || 0) + 1);
  const extra = [];
  got.forEach((g, k) => {
    if (left.get(g)) left.set(g, left.get(g) - 1);
    else extra.push(placed[pos[k]]);
  });
  const marks = all.map(() => false);
  got.forEach((g, k) => { if (best[k] !== g) marks[pos[k]] = true; });
  if (orders.some(o => key(o) === gotKey)) return { why: 'order', marks, extra: [] };
  if (extra.length) {
    const ex = new Set(extra.map(v => norm(String(v))));
    return { why: 'extra', marks: all.map((g, i) => marks[i] || (!!g && ex.has(g))), extra };
  }
  return { why: 'missing', marks, extra: [] };
}

/**
 * S42 R3: where an answer leaves the accepted order it follows longest, and what stands at that place.
 * placed: tile values; accept: accepted orders (token lists or strings), the one the sheet shows first; tiles: what the
 * bank holds (an order that cannot be built from it is not proposed). -> null, or {at: index among the placed tiles,
 * after: the word before the place ('' at the start), next: the wanted word, got: the word placed there or null,
 * sure: this holds for every accepted order, skipped: the rest is right, only something is left out}
 */
export function nextWanted(placed, accept, { english = false, tiles = null } = {}) {
  const norm = w => (/^\s+$/.test(w) ? (english ? '' : ' ') : english ? normEnglish(w) : treatTelugu(w));
  // an English article counts as nothing: it is said together with the word it stands before
  const read = a => {
    const out = [];
    let lead = '';
    for (const w of Array.isArray(a) ? a : english ? String(a).trim().split(/\s+/) : tokens(a)) {
      const show = english ? String(w).replace(/[.,?!]+$/, '') : String(w), k = norm(String(w));
      if (!k) { if (english) lead += show.trim() ? `${show} ` : ''; continue; }
      out.push({ k, show: lead + show, last: show });
      lead = '';
    }
    return out;
  };
  const all = (placed || []).map(v => norm(String(v))), pos = [];
  all.forEach((k, i) => { if (k) pos.push(i); });
  const got = pos.map(i => all[i]);
  const orders = (accept || []).map(read).filter(o => o.length);
  if (!orders.length || !got.length) return null;
  const have = (tiles || []).map(v => norm(String(v)));
  const buildable = o => {
    const left = have.slice();
    return o.every(w => { const i = left.indexOf(w.k); if (i < 0) return false; if (w.k !== ' ') left.splice(i, 1); return true; });
  };
  const usable = tiles && orders.some(buildable) ? orders.filter(buildable) : orders;
  const same = o => { let n = 0; while (n < got.length && n < o.length && o[n].k === got[n]) n += 1; return n; };
  const best = usable.filter(o => same(o) < o.length).reduce((b, o) => (!b || same(o) > same(b) ? o : b), null);
  if (!best) return null;
  const n = same(best), prev = n ? best[n - 1] : null, want = best[n];
  let i = n;
  for (let j = n; j < best.length && i < got.length; j += 1) if (best[j].k === got[i]) i += 1;
  const holds = o => (!n ? o[0].k === want.k
    : (same(o) >= n && !!o[n] && o[n].k === want.k) || o.every((w, j) => w.k !== prev.k || (!!o[j + 1] && o[j + 1].k === want.k)));
  return { at: n < pos.length ? pos[n] : all.length, after: prev ? prev.last : '', next: want.show,
    got: n < pos.length ? String(placed[pos[n]]) : null, twice: !!prev && prev.k === want.k, sure: orders.every(holds), skipped: i === got.length };
}

// ---- Word order (banks) -------------------------------------------------------

export function tokens(te) {
  return String(te).normalize('NFC').replace(/[.,?!]/g, '').split(/\s+/).filter(Boolean);
}

function permutations(list) {
  if (list.length <= 1) return [list.slice()];
  const out = [];
  list.forEach((x, k) => {
    for (const rest of permutations(list.filter((_, q) => q !== k))) out.push([x, ...rest]);
  });
  return out;
}

// Accepted orders of a bank item, as token lists: te, each te_alt, and (unless
// order is 'fixed') every order of the chunks keeping the last chunk last, minus order_deny.
export function orders(item) {
  const seen = new Set();
  const out = [];
  const push = te => {
    const t = tokens(te);
    const key = t.join(' ');
    if (!t.length || seen.has(key)) return;
    seen.add(key); out.push(t);
  };
  push(item.te);
  for (const alt of item.te_alt || []) push(alt);
  const chunks = item.chunks || [];
  if (item.order !== 'fixed' && chunks.length >= 2) {
    const deny = new Set((item.order_deny || []).map(d => tokens(d).join(' ')));
    const last = chunks[chunks.length - 1];
    for (const p of permutations(chunks.slice(0, -1))) {
      const te = [...p, last].join(' ');
      if (!deny.has(tokens(te).join(' '))) push(te);
    }
  }
  return out;
}

// ---- check ------------------------------------------------------------------------

const CHOICE = new Set(['choice_te_en', 'choice_en_te', 'listen_choice', 'letter_sound', 'letter_name', 'situation', 'pattern_ask']);

function isSkip(ex, answer) {
  if (answer && typeof answer === 'object' && answer.skip === true) return true;
  return ex.type === 'speak' && answer === 'skip';
}

function asText(answer) {
  return Array.isArray(answer) ? answer.join(' ') : String(answer ?? '');
}

/**
 * S42 T6: a letter's sound typed in English letters. Right: its sound, with or without the last "a" (ka, k); for a sign
 * also without the n that carries it (nā, ā). A near miss (ta for ṭa, a for ā) counts and is told, also with Strict on.
 */
function checkRecall(ex, text) {
  const rom = String(ex.rom || '').normalize('NFC');
  const forms = [rom];
  if (/[^aāiīuūeēoōṛ]a$/.test(rom)) forms.push(rom.slice(0, -1));
  if (ex.sign && /^n./.test(rom)) forms.push(rom.slice(1));
  const r = checkLatin({ accept: forms.map(x => ({ te: ex.say, rom: x })) }, text, {});
  r.typed = text.trim();
  r.expected = { te: ex.say, rom };
  if (r.close) r.message = 'respell';
  r.diff = null;
  return r;
}

export function check(exercise, answer, settings = {}) {
  const ex = exercise || {};
  if (isSkip(ex, answer)) { const r = base(); r.skipped = true; return r; }
  const type = ex.type;

  if (ex.recall) return checkRecall(ex, String(answer ?? ''));
  if (CHOICE.has(type)) {
    const r = base();
    r.expected = ex.answer;
    r.correct = answer === ex.answer;
    return r;
  }
  if (type === 'letter_build') {
    const r = base();
    r.expected = ex.answer;
    const syl = answer && answer.syllable;
    r.correct = typeof syl === 'string' && syl.normalize('NFC') === String(ex.answer).normalize('NFC');
    return r;
  }
  if (type === 'match') {
    const r = base();
    const misses = (answer && answer.misses) || {};
    const missed = new Set(Object.keys(misses).filter(k => misses[k] > 0));
    r.correct = missed.size === 0;
    r.perItem = {};
    for (const p of ex.pairs || []) {
      const id = p.t && p.t.itemId;
      if (id) r.perItem[id] = missed.has(id) ? 'wrong' : 'correct';
    }
    for (const id of missed) r.perItem[id] = 'wrong';
    return r;
  }
  if (type === 'speak') {
    const r = base();
    r.correct = answer === 'good';
    return r;
  }
  if (type === 'bank_te_en') return checkEnglish(ex.accept || [], asText(answer));
  if (type === 'bank_en_te' || type === 'listen_bank') {
    const accept = (ex.accept || []).map(t => ({ te: Array.isArray(t) ? t.join(' ') : String(t), value: t }));
    return checkTelugu(accept, asText(answer));
  }
  if (type === 'typein' || type === 'listen_type') {
    const text = String(answer ?? '');
    const r = TELUGU.test(text)
      ? checkTelugu((ex.accept || []).map(a => ({ te: a.te, value: a })), text)
      : checkLatin(ex, text, settings);
    r.typed = text.trim();
    return r;
  }
  // intro, letter_intro: not graded.
  const r = base();
  r.correct = true;
  return r;
}
