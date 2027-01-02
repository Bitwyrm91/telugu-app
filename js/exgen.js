// Exercise generation (SPECS S5; payloads in S4). Pure: no DOM, no storage.
// Every random choice comes from mulberry32(opts.seed), drawn in a fixed order,
// so the same input and seed always give the same exercises.
//
// forLesson(unit, lessonId, prior, opts)   opts = {seed, speak, typing, pool: [items], replay?, bank_avoid?, cards?,
//                                                  now?, recall?, situations?}
// forReview(items, pool, opts)             opts = {seed, typing, letters?, names?, loan?, bank_avoid?, cards?, now?,
//                                                  speak?, recall?, situations?}
//   S32: cards = the store's cards (none: every card counts as new). recall: true = the caller can show
//   `say_recall` steps; situations = the units' situation lists in one array (or true in a lesson: the unit's
//   own) = the caller can show `situation` steps. Without them neither type is ever made.
//   patterns: true = a lesson named by one of unit.patterns ends with that `pattern` card (ungraded) and its `pattern_ask` steps.
//   A review given `built` and `lessons` (letters.json) also asks known vowel signs as `letter_build`.
// forLetters(lesson, known, opts)          opts = {seed, built, letters?, draw?}  (S17: letter_draw for every new letter)
//
// Items are compiled items (PLAN 4.3). `prior` may hold item objects or ids
// (ids are looked up in the unit and the pool). Letters may be letter objects
// (letters.json `letters`) or ids, with or without the 'L:' prefix; ids are
// looked up in opts.letters (the letters.json list, in teaching order).

import { rivals } from './grade.js';
import { readableWords, readAt } from './reading.js';
import { recallReady, owed } from './srs.js';

const CHOICE_ROT = ['choice_te_en', 'choice_en_te', 'listen_choice'];
const BANK_ROT = ['bank_te_en', 'bank_en_te', 'listen_bank'];
const ARTICLES = new Set(['a', 'an', 'the']);
const SPACE_OR_PUNCT = /^[\s.,?!\-‌]*$/;

// ---- random -------------------------------------------------------------------

export function mulberry32(seed) {
  let a = Number(seed) | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---- small helpers ----------------------------------------------------------------

const nfc = s => String(s).normalize('NFC');
const low = s => nfc(s).trim().toLowerCase();

function enSet(it) {
  return new Set([it.en, ...(it.en_alt || [])].filter(x => x != null).map(low));
}
export function sharesEn(a, b) {
  const A = enSet(a);
  for (const x of enSet(b)) if (A.has(x)) return true;
  return false;
}
export function isSimilar(a, b) {
  return (a.similar || []).includes(b.id) || (b.similar || []).includes(a.id);
}
const tooClose = (a, b) => isSimilar(a, b) || sharesEn(a, b);

const W = t => ({ te: t.te, rom: t.rom, needs: (t.needs || []).slice() });

function tokensOf(it) {
  if (Array.isArray(it.tokens) && it.tokens.length) return it.tokens.map(W);
  return nfc(it.te).replace(/[.,?!]/g, '').split(/\s+/).filter(Boolean)
    .map(te => ({ te, rom: '', needs: [] }));
}
const T = it => ({ te: it.te, itemId: it.id, tokens: tokensOf(it) });
const tokenTexts = it => tokensOf(it).map(t => nfc(t.te));
const unitCount = it => (it.units || []).filter(u => !SPACE_OR_PUNCT.test(u.te)).length;

// English bank tiles: parentheses removed, `. , ! ?` stripped, split on spaces.
export function enTiles(en) {
  return String(en ?? '').replace(/\([^)]*\)/g, ' ').replace(/[.,!?]/g, '')
    .split(/\s+/).filter(Boolean);
}

function acceptOf(it) {
  return [{ te: it.te, rom: it.rom, units: (it.units || []).map(W) },
          ...(it.alts || []).map(a => ({ te: a.te, rom: a.rom, units: (a.units || []).map(W) }))];
}

function ordersOf(it) {
  return Array.isArray(it.orders) && it.orders.length
    ? it.orders.map(o => o.slice()) : [tokenTexts(it)];
}

// Typing is checked against te and alts. A right answer that is only in `orders` (another word order) would
// be marked wrong, so those items are built from word tiles instead.
function typeable(it) {
  const plain = s => nfc(s).replace(/[.,!?]/g, ' ').trim().replace(/\s+/g, ' ');
  const ok = new Set([it.te, ...(it.alts || []).map(a => a.te)].map(plain));
  return ordersOf(it).every(o => ok.has(plain(o.join(' '))));
}

// ---- match board (S5 "Match board"; tested against tests/fixtures/boards.json) -----

// block: new items in lesson order; prior: weakest first.
// -> {board: [{id, fill}] | null, skipped: [ids], items: [{item, fill}]}
export function boardFor(block, prior = []) {
  const on = [];
  const fits = it => !on.some(o => o.item.id === it.id || tooClose(o.item, it));
  for (const it of block) if (fits(it)) on.push({ item: it, fill: false });
  for (const p of prior) {
    if (on.length >= 3) break;
    if (p.kind === 'sentence') continue;
    if (fits(p)) on.push({ item: p, fill: true });
  }
  if (on.length < 3) return { board: null, skipped: block.map(i => i.id), items: [] };
  const ids = new Set(on.map(o => o.item.id));
  return { board: on.map(o => ({ id: o.item.id, fill: o.fill })),
           skipped: block.filter(i => !ids.has(i.id)).map(i => i.id), items: on };
}

// Blocks: ceil(n / 5), sizes as even as possible, earlier blocks larger.
export function blocksOf(items) {
  const n = items.length;
  if (!n) return [];
  const b = Math.ceil(n / 5), base = Math.floor(n / b), extra = n % b;
  const out = [];
  let k = 0;
  for (let i = 0; i < b; i++) {
    const size = base + (i < extra ? 1 : 0);
    out.push(items.slice(k, k + size));
    k += size;
  }
  return out;
}

// ---- the kind of thing a word means (S40 point 3) --------------------------------------
// `group` of an item (content-src; tools/build_content.py GROUPS is the same list). After it, the nearest others,
// nearest first: a wrong choice comes from the word's own group, then from these, then from anywhere.
export const GROUPS = {
  people: ['things', 'persons', 'places', 'owners', 'pointing'],
  persons: ['owners', 'people', 'pointing'],
  owners: ['persons', 'pointing', 'people'],
  pointing: ['owners', 'persons', 'things'],
  things: ['people', 'places', 'pointing', 'owners'],
  places: ['things', 'people', 'times'],
  times: ['amounts', 'places'],
  amounts: ['times', 'describing', 'answers', 'pointing'],
  questions: ['answers', 'greetings', 'pointing'],
  greetings: ['thanks', 'requests', 'questions', 'answers'],
  thanks: ['greetings', 'answers', 'requests'],
  answers: ['describing', 'thanks', 'questions', 'greetings'],
  describing: ['answers', 'amounts', 'things'],
  requests: ['actions', 'greetings', 'thanks'],
  actions: ['requests', 'describing'],
};
const FAR = 99;
/** 0 = the same group, then 1, 2, ... by nearness; FAR when either has no group or they are not near. */
function groupGap(a, b) {
  if (!a || !b) return FAR;
  return a === b ? 0 : ((GROUPS[a] || []).indexOf(b) + 1) || FAR;
}
// Nearest first; the shuffled order stays among equals (sort is stable), so the seed still decides.
const byGap = (list, gap) => list.map(x => [gap(x), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);

// "this (thing)" and "this (before a noun)" read the same without the note
const bareEn = s => low(String(s ?? '').replace(/\([^)]*\)/g, ' ')).replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim();

// S46: a word whose wait was cut because it was only picked is asked from memory (srs.owed; a kept run has the mark itself)
const owes = c => !!c && (c.owed === true || owed(c));

// ---- item exercises ------------------------------------------------------------------

// ctx: {rng, mode, cands(): introduced candidate items, tileItems(): items for extra tiles,
//       names, loan, bankAvoid, known(): items for the bank synonym rule,
//       met(id): the item when the learner knows it already, used: steps made so far,
//       recall: the caller can show `say_recall`, say: it may stand in for a one-tile build (realTypes)}

const MIN_WRONG = 2;   // S32 rule 16: a choice has at least 3 options
const MEMORY = new Set(['typein', 'listen_type', 'bank_en_te', 'say_recall']);   // from memory (as in session.js)

// contrast (S32 rule 23): one wrong option is an item the learner mixes this one up with (`item.contrast`),
// even when it is listed as similar. Never one with the same English: it would be right.
function pickDistractors(ctx, target, telugu, contrast = false) {
  const isSent = target.kind === 'sentence';
  const teBad = new Set([target.te, ...(target.te_alt || [])].map(s => nfc(s).trim()));
  const ok = ctx.cands().filter(c => c.id !== target.id
    && (isSent ? c.kind === 'sentence' : c.kind !== 'sentence')
    && !tooClose(target, c)
    && (!telugu || !teBad.has(nfc(c.te).trim())));
  const same = ok.filter(c => c.kind === target.kind), other = ok.filter(c => c.kind !== target.kind);
  const right = new Set([target.en, ...(target.en_alt || [])].map(bareEn));
  const order = byGap([...shuffle(same, ctx.rng), ...shuffle(other, ctx.rng)], c => groupGap(target.group, c.group))
    .filter(c => !right.has(bareEn(c.en)));
  if (contrast && Array.isArray(target.contrast)) {
    const twins = target.contrast.map(c => ctx.met(c && c.id)).filter(c => c && c.id !== target.id
      && isSent === (c.kind === 'sentence') && !sharesEn(target, c) && !teBad.has(nfc(c.te).trim()));
    if (twins.length) order.unshift(twins[Math.floor(ctx.rng() * twins.length)]);
  }
  const out = [], keys = new Set();
  for (const c of order) {
    if (out.length >= 3) break;
    const key = telugu ? nfc(c.te).trim() : low(c.en);
    if (keys.has(key)) continue;
    keys.add(key); out.push(c);
  }
  return out;
}

// null when there are too few options for a real question.
function choiceEx(ctx, it, type, teChoices, isNew, contrast = false) {
  const telugu = type === 'choice_en_te' || (type === 'listen_choice' && teChoices);
  const ds = pickDistractors(ctx, it, telugu, contrast);
  if (ds.length < MIN_WRONG) return null;
  const all = shuffle([it, ...ds], ctx.rng);
  const ex = { type, itemIds: [it.id], isNew };
  if (type === 'choice_te_en') ex.prompt = T(it);
  else if (type === 'choice_en_te') ex.prompt = { en: it.en, register: it.register || 'neutral' };
  else ex.audio = it.id;
  ex.choices = telugu ? all.map(T) : all.map(c => c.en);
  if (!telugu) ex.choiceIds = all.map(c => c.id);   // S38 V1: whose English each choice is, for the reason line
  ex.answer = all.indexOf(it);
  return ex;
}

function tilesFor(ctx, it, accept) {
  const answer = (accept[0].units || []).filter(u => !SPACE_OR_PUNCT.test(u.te)).map(W);
  const tiles = answer.slice();
  if (/\s/.test(nfc(accept[0].te).trim())) tiles.push({ te: ' ', rom: ' ', needs: [] });
  const used = new Set(accept.flatMap(a => (a.units || []).map(u => nfc(u.te))));
  const extra = [];
  for (const o of ctx.tileItems()) {
    if (o.id === it.id) continue;
    for (const u of o.units || []) {
      const k = nfc(u.te);
      if (SPACE_OR_PUNCT.test(u.te) || used.has(k)) continue;
      used.add(k); extra.push(W(u));
    }
  }
  // S45: a tile is a wrong answer somebody could give. A joined letter only where the answer has one (else it gives itself
  // away), and first a tile that begins with a letter of the answer, or has a vowel sign of it
  const joined = t => /\u0C4D[\u0C15-\u0C39]/.test(t), mine = answer.map(u => nfc(u.te)), some = mine.some(joined);
  const near = t => mine.some(m => m[0] === t[0] || (t.length > 1 && m.slice(1) === t.slice(1)));
  const mixed = shuffle(extra, ctx.rng), plain = mixed.filter(u => some || !joined(nfc(u.te)));
  const first = plain.filter(u => near(nfc(u.te))).slice(0, 2);
  const picked = [...first, ...plain.filter(u => !first.includes(u)), ...mixed.filter(u => !plain.includes(u))].slice(0, 3);
  return shuffle([...tiles, ...picked], ctx.rng);
}

function typeEx(ctx, it, type, mode, isNew) {
  let accept = acceptOf(it);
  if (type === 'listen_type') accept = accept.slice(0, 1);
  const ex = { type, itemIds: [it.id], isNew };
  if (type === 'typein') ex.prompt = { en: it.en, register: it.register || 'neutral' };
  else ex.audio = it.id;
  const others = rivals(accept, ctx.known());
  if (others.length) ex.rivals = others;
  Object.assign(ex, { accept, names: { ...ctx.names }, loan: { ...ctx.loan }, mode,
                      tiles: tilesFor(ctx, it, accept) });
  return ex;
}

// Spare word tiles (S40 point 3): the groups of the words in the answer, and how near a tile's word is to them.
// A word taught by itself has its own group; another word has the group of the phrase it stands in.
function wordGroups(ctx) {
  const te = new Map(), en = new Map();
  for (const c of ctx.known()) {
    if (!c.group) continue;
    const t = tokenTexts(c), e = enTiles(c.en).map(low);
    if (t.length === 1 && !te.has(t[0])) te.set(t[0], c.group);
    if (e.length === 1 && !en.has(e[0])) en.set(e[0], c.group);
  }
  return { te, en };
}
function spareGap(ctx, it) {
  const own = wordGroups(ctx);
  const want = new Set([it.group, ...tokenTexts(it).map(t => own.te.get(t))].filter(Boolean));
  return (map, word, carrier) => {
    const g = map === 'en' ? own.en.get(low(word)) : own.te.get(nfc(word));
    return Math.min(FAR, ...[...want].map(w => groupGap(w, g || carrier.group)));
  };
}

function enBankEx(ctx, it, isNew) {
  const answer = enTiles(it.en);
  const bad = new Set([it.en, ...(it.en_alt || [])].flatMap(enTiles).map(w => w.toLowerCase()));
  const words = [], seen = new Set(), gap = spareGap(ctx, it);
  for (const c of ctx.cands()) {
    if (c.id === it.id) continue;
    for (const w of enTiles(c.en)) {
      const k = w.toLowerCase();
      if (bad.has(k) || ARTICLES.has(k) || seen.has(k)) continue;
      seen.add(k); words.push({ w, gap: gap('en', w, c) });
    }
  }
  const ds = byGap(shuffle(words, ctx.rng), x => x.gap).slice(0, 3).map(x => x.w);
  if (!ds.length && answer.length === 1) return null;   // one tile is no question
  return { type: 'bank_te_en', itemIds: [it.id], isNew, prompt: T(it),
           bank: shuffle([...answer, ...ds], ctx.rng), accept: [it.en, ...(it.en_alt || [])] };
}

function teBankEx(ctx, it, type, isNew) {
  const answer = tokensOf(it);
  const accepted = type === 'listen_bank' ? [answer.map(t => t.te)] : ordersOf(it);
  const inAnswer = new Set(ordersOf(it).flat().map(nfc));
  for (const t of answer) inAnswer.add(nfc(t.te));
  const avoid = new Set((ctx.bankAvoid || []).map(nfc));
  const known = ctx.known();
  const anchors = known.filter(y => !y.practice && tokenTexts(y).some(t => inAnswer.has(t)));
  const banned = new Set();
  for (const x of known) {
    if (anchors.some(y => y.id !== x.id && tooClose(x, y))) for (const t of tokenTexts(x)) banned.add(t);
  }
  const toks = [], seen = new Set(), gap = spareGap(ctx, it);
  for (const c of ctx.cands()) {
    if (c.id === it.id) continue;
    for (const t of tokensOf(c)) {
      const k = nfc(t.te);
      if (inAnswer.has(k) || avoid.has(k) || banned.has(k) || seen.has(k)) continue;
      seen.add(k); toks.push({ t, gap: gap('te', t.te, c) });
    }
  }
  const ds = byGap(shuffle(toks, ctx.rng), x => x.gap).slice(0, 3).map(x => x.t);
  if (!ds.length && answer.length === 1) return null;
  const ex = { type, itemIds: [it.id], isNew };
  if (type === 'bank_en_te') ex.prompt = { en: it.en, register: it.register || 'neutral' };
  else ex.audio = it.id;
  ex.bank = shuffle([...answer, ...ds], ctx.rng);
  ex.accept = accepted;
  return ex;
}

// S40 point 3b: an answer of one tile is nothing to build. A one-word bank becomes a typed step; a word of one letter
// tile (నా, ఫోన్) is said from memory where it is its turn to be said (ctx.say), else picked, and typed on the keyboard
// only when both picks were used: a learner who builds with tiles has not asked for a keyboard.
const oneWord = it => tokensOf(it).length === 1 && ordersOf(it).every(o => o.length === 1);
const oneTile = (it, mode) => mode === 'tiles' && unitCount(it) === 1;
const SPELLED = { bank_en_te: ['typein', 'listen_type'], listen_bank: ['listen_type', 'typein'] };
function realTypes(ctx, it, type, mode) {
  // only where the bank could have been made: else the next of the caller's types has its turn, as before
  const list = !SPELLED[type] || !oneWord(it) ? [type] : teBankEx(ctx, it, type, false) ? SPELLED[type] : [];
  if (!oneTile(it, mode)) return list;
  return list.flatMap(t => (t === 'typein' || t === 'listen_type' ? [...(ctx.say ? ['say_recall'] : []), 'choice_en_te', 'listen_choice', t] : [t]));
}

/**
 * The first of `types` that can be made for this item and was not yet given in this run (S26 rule 8), else
 * null. Every item step goes through here.
 */
function firstStep(ctx, it, types, isNew, contrast = false, mode = ctx.mode) {
  for (const t of types) {
    for (const type of realTypes(ctx, it, t, mode)) {
      if (ctx.used.has(`${it.id}|${type}`)) continue;
      if (type === 'typein' && !typeable(it)) continue;
      const ex = type === 'bank_te_en' ? enBankEx(ctx, it, isNew)
        : type === 'bank_en_te' || type === 'listen_bank' ? teBankEx(ctx, it, type, isNew)
        : type === 'typein' || type === 'listen_type' ? typeEx(ctx, it, type, oneTile(it, mode) ? 'keyboard' : mode, isNew)
        : type === 'say_recall' ? { type, itemIds: [it.id], item: it, isNew }
        : choiceEx(ctx, it, type, true, isNew, contrast);
      if (!ex) continue;
      ctx.used.add(`${it.id}|${type}`);
      return ex;
    }
  }
  return null;
}

/** S41 P3 "Read this word": the word in Telugu alone, its meaning to choose. */
const READ_FROM = 4;   // the 5th letter lesson
function readEx(ctx, it) {
  const ex = choiceEx(ctx, it, 'choice_te_en', false, false);
  return ex && { ...ex, read: true };
}

/**
 * S38 F8: a missed recognition step comes back one step harder. `again` is that step: the same item from memory,
 * made here with a random stream of its own, so the first pass stays as it was.
 */
const EASY = new Set(['choice_te_en', 'choice_en_te', 'listen_choice', 'bank_te_en']);
function withAgain(list, ctx, seed, find) {   // a missed "Read this word" comes back as it was
  const own = { ...ctx, say: false, rng: mulberry32((Math.trunc(Number(seed) || 0) ^ 0x5bd1e995) >>> 0) };
  return list.map(ex => {
    const it = EASY.has(ex.type) && !ex.read ? find(ex.itemIds[0]) : null;
    if (!it) return ex;
    const types = it.kind === 'sentence' || tokenTexts(it).length > 1 ? ['bank_en_te', 'listen_type'] : ['typein', 'listen_type'];
    const again = firstStep({ ...own, used: new Set([`${it.id}|${ex.type}`]) }, it, types, ex.isNew);
    return again ? { ...ex, again: { id: `${ex.id}+`, ...again } } : ex;
  });
}

/**
 * S42 T2 "What did they mean?": about one in three listening steps asks for the meaning: the sound first, English to
 * choose, the Telugu with the answer. It takes the place of a listen_choice of the same card, in a review also of a
 * built or typed one while enough steps from memory stay. It has a random stream of its own, so the rest of the run stays
 * as it was; a half-done one from before (`old`, session.thawCards) keeps the types it had. Only for an item met with its
 * meaning twice: an old one, or a new one after two of its steps. Never two right meanings.
 */
function meaningEx(ctx, it, isNew, later) {
  const said = new Set([it.te, ...(it.te_alt || [])].map(s => nfc(s).trim()));
  const own = { ...ctx, cands: () => ctx.cands().filter(c => !later(c) && !sharesEn(it, c) && ![c.te, ...(c.te_alt || [])].some(s => said.has(nfc(s).trim()))) };
  const ex = choiceEx(own, it, 'listen_choice', false, isNew);
  return ex && { ...ex, meaning: true };
}
const HEARS = new Set(['listen_choice', 'listen_bank', 'listen_type']);
const SHOWS_MEANING = new Set(['intro', 'choice_te_en', 'choice_en_te', 'bank_te_en', 'bank_en_te', 'typein', 'match', 'say_recall']);
function withMeanings(list, ctx, seed, find, cards = null) {
  const rng = mulberry32((Math.trunc(Number(seed) || 0) ^ 0x3c6ef372) >>> 0);
  const met = new Map(), able = [];
  const saw = id => met.set(id, (met.get(id) || 0) + 1);
  const shownAt = new Map();   // a word is a choice only after its own card
  list.forEach((ex, k) => {
    const id = (ex.itemIds || [])[0];
    if (ex.type === 'intro') shownAt.set(id, k);
    if (ex.letters || cards && ((cards[id] || {}).lt === 'listen_choice' || owes(cards[id]))) return;   // never the last kind again (S32 rule 20)
    if ((ex.type === 'listen_choice' || (cards && HEARS.has(ex.type) && !(cards[id] || {}).old)) && find(id) && (ex.isNew === false || (met.get(id) || 0) >= 2)) able.push(k);
    if (ex.type === 'match') for (const p of ex.pairs || []) { if (p && p.t) saw(p.t.itemId); }
    else if (SHOWS_MEANING.has(ex.type)) saw(id);
  });
  let left = Math.round(list.filter(ex => HEARS.has(ex.type)).length / 3);
  const out = list.slice();
  const mind = ex => MEMORY.has(ex.type), words = list.filter(ex => find((ex.itemIds || [])[0])).length;
  let spare = list.filter(mind).length - Math.max(Math.ceil(list.length * MEMORY_SHARE), Math.min(WAY_MEMORY, Math.ceil(words / 2)));
  for (const k of shuffle(able, rng).sort((a, b) => mind(list[a]) - mind(list[b]))) {
    if (left <= 0) break;
    if (mind(list[k]) && spare <= 0) break;
    const ex = meaningEx({ ...ctx, rng }, find(list[k].itemIds[0]), list[k].isNew, c => shownAt.get(c.id) > k);
    if (!ex) continue;
    if (mind(list[k])) spare--;
    out[k] = { id: list[k].id, ...ex };
    left--;
  }
  return out;
}

/**
 * S46: from the third lesson on about one checked step in four is by ear. What is missing is made from steps the lesson
 * has: known words first (their meaning by ear), then known words spelled from the sound and practice sentences built
 * from it, then new words met twice with their text. As many steps as before, no kind twice for one item, and one step typed from
 * its meaning stays. A random stream of its own, and a half-done lesson from before (cards.mix false) keeps its steps.
 */
const EAR_SHARE = 0.25;
const BY_EAR = { choice_te_en: 'listen_choice', choice_en_te: 'listen_choice', bank_te_en: 'listen_bank', bank_en_te: 'listen_bank', typein: 'listen_type' };
function withEar(list, ctx, seed, find) {
  const checked = list.filter(ex => !['intro', 'pattern', 'say_recall', 'speak'].includes(ex.type)).length;
  let left = Math.round(checked * EAR_SHARE) - list.filter(ex => HEARS.has(ex.type)).length;
  if (left <= 0) return list;
  const rng = mulberry32((Math.trunc(Number(seed) || 0) ^ 0x2545f491) >>> 0);
  const met = new Map(), shownAt = new Map(), able = [], had = new Set(list.map(ex => `${(ex.itemIds || [])[0]}|${ex.type}`));
  const saw = id => met.set(id, (met.get(id) || 0) + 1);
  list.forEach((ex, k) => {
    const id = (ex.itemIds || [])[0], it = find(id);
    if (ex.type === 'intro') shownAt.set(id, k);
    if (it && BY_EAR[ex.type]) {
      const sentence = it.kind === 'sentence', bank = ex.type.startsWith('bank_');
      const rank = ex.isNew === false ? (bank && !sentence ? 3 : ex.type === 'typein' ? 1 : 0) : sentence ? (ex.type === 'bank_te_en' ? 1 : 3) : (met.get(id) || 0) >= 2 && !bank ? 2 : null;
      if (rank !== null) able.push({ k, it, rank });
    }
    if (ex.type === 'match') for (const p of ex.pairs || []) { if (p && p.t) saw(p.t.itemId); }
    else if (SHOWS_MEANING.has(ex.type)) saw(id);
  });
  const out = list.slice(), own = { ...ctx, rng, say: false };
  for (const { k, it } of shuffle(able, rng).sort((a, b) => a.rank - b.rank)) {
    if (left <= 0) break;
    const was = list[k], type = BY_EAR[was.type];
    if (had.has(`${it.id}|${type}`) || (was.type === 'typein' && out.filter(ex => ex.type === 'typein').length < 2)) continue;
    const ex = type === 'listen_choice' ? meaningEx(own, it, was.isNew, c => shownAt.get(c.id) > k)
      : firstStep({ ...own, used: new Set() }, it, [type], was.isNew, true);
    if (!ex || ex.type !== type) continue;
    out[k] = { id: was.id, ...ex };
    had.add(`${it.id}|${type}`);
    left--;
  }
  return out;
}

// ---- situations (S32) ----------------------------------------------------------------------
// {id, after, who, ask, answer, others: [ids]} -> "You are speaking to <who>. <ask>" with Telugu choices.
// Only forms the learner has met. Fewer than 3 options: topped up with other known items.

function situationStep(ctx, s) {
  const target = ctx.met(s.answer);
  if (!target) return null;
  const others = [], keys = new Set([nfc(target.te).trim()]);
  const add = c => {
    const k = c && nfc(c.te).trim();
    if (!c || others.length >= 3 || keys.has(k)) return;
    keys.add(k); others.push(c);
  };
  for (const id of s.others || []) add(ctx.met(id));
  if (!others.length) return null;   // the forms to tell apart are not known yet
  if (others.length < MIN_WRONG) {
    for (const c of pickDistractors(ctx, target, true)) if (others.length < MIN_WRONG) add(c);
  }
  if (others.length < MIN_WRONG) return null;
  const all = shuffle([target, ...others], ctx.rng);
  return { type: 'situation', situation: s.id, itemIds: [target.id], isNew: false, who: s.who, ask: s.ask,
           choices: all.map(T), answer: all.indexOf(target), ...(s.meaning ? { meaning: true } : {}) };
}

/** One situation the learner is ready for, or null. `ready(s)`: its `after` lesson is behind them. */
function situationFor(ctx, list, ready = () => true) {
  for (const s of shuffle((list || []).filter(x => x && x.answer), ctx.rng)) {
    const ex = ready(s) ? situationStep(ctx, s) : null;
    if (ex) return ex;
  }
  return null;
}

export function namesMap(unit) {   // exported for S11 review runs (typing names of the owning units)
  const out = {};
  const toks = (unit.items || []).flatMap(it => [...(it.tokens || []), ...(it.units || [])]);
  for (const [te, en] of Object.entries(unit.names || {})) {
    const hit = toks.find(t => nfc(t.te) === nfc(te));
    out[String(en).toLowerCase()] = hit ? hit.rom : String(en).toLowerCase();
  }
  return out;
}

function numbered(list, prefix) {
  return list.map((ex, k) => ({ id: `${prefix}#${k}`, ...ex }));
}

const oddSeed = seed => ((Math.trunc(Number(seed) || 0) % 2) + 2) % 2 === 1;

// ---- forLesson ----------------------------------------------------------------------

// S26: the version of forLesson's step order; a saved run made with another one is not resumed.
export const LESSON_GEN = 3;

const STEPS_AIM = 24, STEPS_MAX = 27;   // S32 rule 19, intros included
const OLD_MAX = 4, OLD_MIN = 2;         // S32 rule 18
const BOARD_MAX = 5;
const LISTEN_GAP = 4;                   // a listening step comes at least this many steps after the choice

/** S43 X3: the steps said aloud and the others take turns; the longer list begins. Among the
 *  ones said, a practice sentence comes last: it was built in the middle of the lesson. */
function takeTurns(list, practice) {
  const made = e => practice.some(s => s.id === e.itemIds[0]);
  const said = list.filter(e => e.type === 'say_recall').sort((x, y) => made(x) - made(y)), rest = list.filter(e => e.type !== 'say_recall');
  const [a, b] = said.length > rest.length ? [said, rest] : [rest, said], out = [];
  a.forEach((x, i) => { out.push(x); if (b[i]) out.push(b[i]); });
  return out;
}

// S32. A new item is met four times, with growing gaps: its card, a choice 1 to 3 steps later, a listening
// step at least 4 after that, and a last step near the end (typed, said, or built). The one match board
// comes after the last block. The run is: blocks (cards, choices, early listening steps), the middle
// (match, practice sentences, old items, the other listening steps), then the late steps.
export function forLesson(unit, lessonId, prior = [], opts = {}) {
  const rng = mulberry32(opts.seed ?? 0);
  const pool = (opts.pool || []).filter(Boolean);
  const byId = new Map();
  for (const it of [...pool, ...(unit.items || [])]) byId.set(it.id, it);
  const get = x => (typeof x === 'string' ? byId.get(x) : x);

  const lessons = unit.lessons || [];
  const at = lessons.findIndex(l => l.id === lessonId);
  if (at < 0) throw new Error(`exgen: no lesson ${lessonId} in ${unit.id}`);
  const lesson = lessons[at];
  const unitItem = new Map((unit.items || []).map(it => [it.id, it]));
  const news = (lesson.items || []).map(id => unitItem.get(id)).filter(Boolean);
  const practice = (lesson.practice || []).map(id => unitItem.get(id)).filter(Boolean);
  const priorItems = (prior || []).map(get).filter(Boolean);
  const cards = opts.cards || null;
  const mode = opts.typing === 'keyboard' ? 'keyboard' : 'tiles';
  const recall = opts.recall === true && !!opts.speak;

  // Distractor candidates (S5): this unit's earlier lessons, this lesson's items
  // once introduced, and opts.pool.
  const introduced = new Map();
  for (const l of lessons.slice(0, at)) {
    for (const id of [...(l.items || []), ...(l.practice || [])]) {
      if (unitItem.has(id)) introduced.set(id, unitItem.get(id));
    }
  }
  const earlier = new Set(introduced.keys());
  for (const it of pool) if (!introduced.has(it.id)) introduced.set(it.id, it);
  // A replay has no cards: its words are all known, so all of them are options from the first question.
  if (opts.replay) for (const it of news) introduced.set(it.id, it);
  const priorMap = new Map(priorItems.map(it => [it.id, it]));
  const mine = new Set([...news, ...practice].map(it => it.id));
  const ctx = {
    rng, mode, recall, say: recall,
    cands: () => [...introduced.values()],
    tileItems: () => [...introduced.values()].filter(it => unitItem.has(it.id)),
    known: () => [...introduced.values(), ...news, ...priorItems],
    // S32 rule 23: contrast partners are items the learner has met before this lesson
    met: id => (mine.has(id) && !opts.replay ? null : priorMap.get(id)
      || (earlier.has(id) || (cards && cards[id]) ? introduced.get(id) || null : null)),
    names: namesMap(unit),
    loan: unit.loan || {},
    // S5: the unit's list plus opts.bank_avoid (the screen passes every unit's in the index)
    bankAvoid: [...new Set([...(unit.bank_avoid || []), ...(opts.bank_avoid || [])])],
    // S26 rule 8 (S15): one run never has two steps of the same kind for the same item.
    used: new Set(),
  };
  const make = (it, types, isNew, contrast = !!opts.replay) => firstStep(ctx, it, types, isNew, contrast);

  // 1. Roles. The last step of each new item: two typed (one a phrase), two said from memory (one a phrase
  // or sentence, else one of the practice sentences), the others a Telugu choice or word tiles.
  const late = new Map();   // item id -> step types, best first
  const isPhrase = it => it.kind === 'phrase';
  const short = list => list.slice().sort((a, b) => unitCount(a) - unitCount(b));
  const TYPED = [['typein', 'listen_type'], oddSeed(opts.seed) ? ['listen_type', 'typein'] : ['typein', 'listen_type']];
  const free = () => news.filter(it => !late.has(it.id));
  const pick = list => (list.length ? list[Math.floor(rng() * list.length)] : null);
  const typed = [];
  // S40: a word of one letter tile is not one of the typed ones (nothing to build); it is said from memory first
  const tiny = it => oneTile(it, mode);
  const spare = (list, ok) => (list.some(ok) ? list.filter(ok) : list);
  {
    // a long sentence is only typed when the lesson has nothing shorter
    const first = pick(spare(news.filter(isPhrase), it => !tiny(it)));
    if (first) { late.set(first.id, TYPED[0]); typed.push(first); }
    while (typed.length < 2) {
      const words = free().filter(it => it.kind === 'word');
      const next = pick(spare(words, it => !tiny(it))) || short(free())[0];
      if (!next) break;
      late.set(next.id, TYPED[typed.length]); typed.push(next);
    }
  }
  const saidTypes = recall ? ['say_recall'] : null;
  // without the screen for it: typed or built, so the item still ends with a step from memory
  const said = it => saidTypes || (tokenTexts(it).length > 1 ? ['bank_en_te', 'typein', 'listen_type'] : ['typein', 'listen_type']);
  let saidLeft = 2, sentence = null;
  const longer = pick(free().filter(it => it.kind !== 'word'));
  if (longer) { late.set(longer.id, said(longer)); saidLeft--; }
  else if (practice.length) { sentence = pick(short(practice).slice(0, 2)); saidLeft--; }
  while (saidLeft > 0 && free().length) { const it = pick(recall ? spare(free(), tiny) : free()); late.set(it.id, said(it)); saidLeft--; }
  for (const it of free()) {
    late.set(it.id, tokenTexts(it).length > 1 ? ['bank_en_te', 'choice_en_te', 'listen_choice'] : ['choice_en_te', 'listen_choice']);
  }
  const lateChoice = it => late.get(it.id).includes('choice_en_te');

  // S43 X3: one more step said from memory at the end, in place of a pick: the word that would end with a choice is
  // said at the end, and is the one repeated aloud when it is new (unless the lesson has a new phrase for that). A half-done run saved before
  // that (session.thawCards) keeps the steps it had.
  const talking = !!opts.speak && news.length > 0;
  const sayMore = recall && !(cards && cards.sayMore === false);
  const most = list => list.reduce((b, it) => (!b || unitCount(it) > unitCount(b) ? it : b), null);
  const picks = news.filter(it => late.get(it.id)[0] === 'choice_en_te');
  const aloud = sayMore && talking ? most(picks.filter(isPhrase)) || most(picks) : null;
  if (aloud) late.set(aloud.id, saidTypes);

  // 2. The board, and how many listening and old-item steps fit. A new item off the board always has its
  // listening step (three graded steps each); the others and old items 3 and 4 come while there is room.
  const board = boardFor(news.slice(0, BOARD_MAX), priorItems);
  const onBoard = new Set(board.items.map(o => o.item.id));
  const old = oldItems(priorItems.filter(it => !mine.has(it.id)), cards);
  if (old.length < OLD_MIN) old.push(...priorItems.filter(it => mine.has(it.id)).slice(0, OLD_MIN - old.length));   // a replay of lesson 1
  // strictly after its `after` lesson; one from another unit only needs its words to be known
  const situation = opts.situations ? situationFor(ctx, Array.isArray(opts.situations) ? opts.situations : unit.situations,
    s => lessons.findIndex(l => l.id === s.after) < at) : null;
  const base = (opts.replay ? 0 : news.length) + news.length * 2 + (board.board ? 1 : 0) + practice.length
    + (sentence ? 1 : 0) + (talking ? 1 : 0) + (situation ? 1 : 0);
  const must = news.filter(it => !onBoard.has(it.id));
  let nOld = Math.min(OLD_MIN, old.length);
  let room = STEPS_AIM - base - must.length - nOld;
  // the ones with no step from memory first, then those no practice sentence repeats
  const inSentence = it => practice.some(s => tokenTexts(it).every(t => tokenTexts(s).includes(t)));
  const may = shuffle(news.filter(it => onBoard.has(it.id)), rng)
    .sort((a, b) => (lateChoice(b) - lateChoice(a)) || (inSentence(a) - inSentence(b)));
  const listen = new Set([...must, ...may.slice(0, Math.max(0, room))].map(it => it.id));
  room -= Math.max(0, Math.min(room, may.length));
  if (room > 0) nOld += Math.min(room, OLD_MAX - nOld, old.length - nOld);
  while (nOld > 0 && base + listen.size + nOld > STEPS_MAX) nOld--;
  const speakStep = talking && base + listen.size + nOld <= STEPS_MAX;
  // no word ends with a choice: a sentence built in the middle is said at the end, in place of the last word's
  // listening choice (that word is on the board and ends with a step from memory all the same)
  let again = null;
  if (sayMore && !aloud) {
    const extra = short(practice).find(s => s !== sentence);
    const less = extra ? [...listen].reverse().find(id => onBoard.has(id)) : null;
    if (less) { listen.delete(less); again = extra; }
  }

  // 3. Blocks (S26 rule 12): two cards at a time, then their choices. A choice has at least 3 options
  // (S32 rule 16): with too few words shown so far it waits for the next card.
  const out = [];
  const askedAt = new Map();   // item id -> place of its first choice
  const push = ex => { out.push(ex); return ex; };
  const phrases = news.filter(isPhrase), endsSaid = it => late.get(it.id)[0] === 'say_recall';
  const speakTarget = !speakStep ? null
    : (aloud && (isPhrase(aloud) || !phrases.length) ? aloud : null)   // a new phrase goes first (S5 step 6)
    || pick(sayMore && phrases.some(endsSaid) ? phrases.filter(endsSaid) : phrases) || news.reduce((b, it) => (unitCount(it) > unitCount(b) ? it : b));
  const heard = [];            // items whose listening step is still to come, in order
  const choose = (it, force) => {
    const t = index.get(it.id) % 2 && !lateChoice(it) ? ['choice_en_te', 'choice_te_en'] : ['choice_te_en', 'choice_en_te'];
    const late1 = late.get(it.id)[0];
    const types = t.filter(x => x !== late1);
    // no third option anywhere in the lesson: spelled with tiles instead of a guess between two
    const ex = make(it, force ? [...types, ...TYPED[0].filter(x => x !== late1), 'listen_type'] : types, true);
    if (!ex) return false;
    push(ex);
    askedAt.set(it.id, out.length - 1);
    // S32 rule 17: repeat it aloud while it is fresh
    if (speakTarget === it) push({ type: 'speak', itemIds: [it.id], isNew: true, item: it });
    if (listen.has(it.id)) heard.push(it);
    return true;
  };
  const index = new Map(news.map((it, i) => [it.id, i]));
  const hear = () => {
    const i = heard.findIndex(it => out.length - askedAt.get(it.id) >= LISTEN_GAP);
    if (i < 0) return false;
    const [it] = heard.splice(i, 1);
    const ex = make(it, ['listen_choice', 'listen_type', 'bank_en_te', 'typein'].filter(x => x !== late.get(it.id)[0]), true);
    if (ex) push(ex);
    return !!ex;
  };
  let waiting = [];
  let queue = news.slice();
  while (queue.length || waiting.length) {
    const g = queue.splice(0, waiting.length ? 1 : 2);
    if (!opts.replay && g.length) {
      if (out.length) hear();   // an early word comes back between two blocks
      for (const it of g) { push({ type: 'intro', itemIds: [it.id], isNew: true, item: it }); introduced.set(it.id, it); }
    }
    const now = [...waiting, ...g];
    waiting = [];
    for (const it of now) if (!choose(it, !queue.length)) waiting.push(it);
    if (!queue.length && waiting.length) break;   // nothing can be made of it at all
  }

  // 4. The middle: practice sentences in order, the board, old items, the rest of the listening steps.
  const bank = practice.map((s, k) => {
    // the sentence that is said from memory later is first built from its English or heard, never the same way
    const type = BANK_ROT[k % 3];
    return () => (s === sentence && !recall && type === 'bank_en_te' ? make(s, ['listen_bank', 'bank_te_en'], true)
      : make(s, [type, ...BANK_ROT.filter(t => t !== type)], true));
  });
  const oldSteps = oldPlan(old.slice(0, nOld), it => !!cards && owes(cards[it.id])).map(({ item, types }) => () => make(item, types, false, true)
    || make(item, OLD_ANY, false, true));
  const boardStep = board.board ? () => ({ type: 'match', itemIds: board.items.map(o => o.item.id), isNew: true,
    pairs: board.items.map(o => ({ t: T(o.item), en: o.item.en, fill: o.fill })) }) : null;
  const sit = situation ? () => situation : null;
  // one old item or sentence first, so the board is not the last word's second look in a row
  const lead = oldSteps.length ? oldSteps.shift() : bank.length ? bank.shift() : null;
  const mid = [lead, boardStep].filter(Boolean);
  const rest = [];
  for (let k = 0; k < Math.max(bank.length, oldSteps.length); k++) {
    if (bank[k]) rest.push(bank[k]);
    if (oldSteps[k]) rest.push(oldSteps[k]);
  }
  if (sit) rest.splice(Math.ceil(rest.length / 2), 0, sit);
  for (const f of [...mid, ...rest]) {
    const ex = f();
    if (ex) push(ex);
    if (ex && ex.type !== 'match') hear();
  }
  while (heard.length) {   // no other step left to put between
    const n = out.length;
    if (!hear()) { const it = heard[0]; askedAt.set(it.id, -LISTEN_GAP); hear(); }
    if (out.length === n && !heard.length) break;
  }

  // 5. The late steps, one per new item, first met first; the two kinds from memory alternate.
  const ends = news.slice();
  const lateSteps = ends.map(it => () => make(it, [...late.get(it.id), ...LATE_ANY], true));
  if (sentence) lateSteps.splice(Math.ceil(lateSteps.length / 2), 0, () => make(sentence, [...said(sentence), 'listen_type'], true));
  if (again) lateSteps.push(() => make(again, said(again), true));
  const lasts = lateSteps.map(f => f()).filter(Boolean);
  for (const ex of sayMore ? takeTurns(lasts, practice) : lasts) push(ex);

  // the pattern the lesson's sentences follow, once they have been met
  if (opts.patterns) for (const p of (unit.patterns || []).filter(x => x && x.after === lessonId)) {
    out.push({ type: 'pattern', pattern: p.id, itemIds: [], isNew: true, title: p.title, text: p.text, pairs: p.pairs || [], ...(p.note_forms ? { note_forms: p.note_forms } : {}) });
    // then the learner changes a sentence by it (LRN-17); it grades no card. The content lists the right choice first.
    for (const a of p.asks || []) {
      const choices = shuffle(a.choices, rng);
      out.push({ type: 'pattern_ask', pattern: p.id, itemIds: [], isNew: false, from: a.from, en: a.choices[0].en, choices, answer: choices.indexOf(a.choices[0]) });
    }
  }
  const steps = withMeanings(numbered(out, lessonId), ctx, opts.seed, get);
  const third = at >= 2 || priorItems.some(it => !unitItem.has(it.id));   // the third lesson, or a later unit's
  return withAgain(third && !(cards && cards.mix === false) ? withEar(steps, ctx, opts.seed, get) : steps, ctx, opts.seed, get);
}

const LATE_ANY = ['listen_type', 'typein', 'bank_en_te', 'choice_en_te', 'listen_choice', 'choice_te_en'];
const OLD_ANY = ['choice_en_te', 'listen_choice', 'bank_te_en', 'listen_bank', 'choice_te_en', 'listen_type', 'typein', 'bank_en_te'];

/** S32 rule 18: the weakest item first (prior is sorted that way), then the longest unseen. */
function oldItems(items, cards) {
  if (!cards || items.length < 2) return items.slice();
  // `last` is an ISO time in UTC, so text order is time order
  const key = it => `${(cards[it.id] && cards[it.id].last) || ''}|${it.id}`;
  return [items[0], ...items.slice(1).sort((a, b) => (key(a) < key(b) ? -1 : 1))];
}

/** Two from memory (not the weakest when there are three or more; S46: first the ones that owe it), the others recognised or heard. */
function oldPlan(items, due = () => false) {
  const memory = it => (it.kind === 'sentence' ? ['bank_en_te', 'listen_type']
    : tokenTexts(it).length > 1 ? ['bank_en_te', 'typein', 'listen_type'] : ['typein', 'listen_type']);
  const easy = (it, k) => (it.kind === 'sentence' ? (k ? ['listen_bank', 'bank_te_en'] : ['bank_te_en', 'listen_bank'])
    : (k ? ['listen_choice', 'choice_en_te'] : ['choice_en_te', 'listen_choice']));
  const from = items.length > 2 ? 1 : 0;
  const mind = new Set([...items.filter(due), ...items.slice(from), ...items].slice(0, 2));
  let k = 0;
  return items.map(item => ({ item, types: mind.has(item) ? memory(item) : easy(item, k++) }));
}

// ---- letters --------------------------------------------------------------------------

function letterResolver(opts) {
  const map = new Map();
  const src = opts.letters;
  if (Array.isArray(src)) src.forEach(l => map.set(l.id, l));
  else if (src && typeof src === 'object') for (const [k, l] of Object.entries(src)) map.set(k, l);
  return x => {
    if (x && typeof x === 'object') return x;
    if (typeof x !== 'string') return null;
    return map.get(x.startsWith('L:') ? x.slice(2) : x) || null;
  };
}

const isLetterObj = x => !!x && typeof x === 'object' && 'glyph' in x && !('kind' in x);
const letterClass = l => (l.type === 'vowel' || l.type === 'consonant' ? 'a'
  : l.type === 'cluster' ? 'c' : 'b');

function pickLetters(target, cands, rng) {
  const out = [], roms = new Set([nfc(target.rom)]);
  for (const c of cands) {
    if (out.length >= 3) break;
    const r = nfc(c.rom);
    if (c.id === target.id || roms.has(r)) continue;
    roms.add(r); out.push(c);
  }
  return out;
}

// S32 rule 24: letters that sound the same today. By ear neither can be the wrong answer to the other.
const SAME_SOUND = [['ర', 'ఱ'], ['శ', 'ష']];
const soundsLike = (a, b) => SAME_SOUND.some(g => g.includes(nfc(a.glyph)) && g.includes(nfc(b.glyph)));

// S42 T4: the letters the ear mixes up (`soundalike` in the letters file; a short and a long vowel share `confusable`).
// Two that sound the same are never put side by side.
const vowelish = l => l.type === 'vowel' || l.type === 'sign';
const soundGroup = l => l.soundalike || (vowelish(l) ? l.confusable : null) || null;
export const soundPartners = (l, taught) => (soundGroup(l) ? taught.filter(o => o.id !== l.id && o.type === l.type
  && soundGroup(o) === soundGroup(l) && nfc(o.rom) !== nfc(l.rom) && !soundsLike(l, o)) : []);

// one taught partner among the wrong answers of "Which letter did you hear?", in place of the last one
function withPartner(target, ds, taught, twin) {
  const partners = soundPartners(target, taught);
  if (!partners.length || ds.some(d => partners.includes(d))) return ds;
  const drop = ds.length > 1 && ds[ds.length - 1] === twin ? ds.length - 2 : ds.length - 1;
  const rest = ds.filter((d, i) => i !== drop);
  const fit = partners.filter(p => !rest.some(d => soundsLike(p, d) || nfc(d.rom) === nfc(p.rom)));
  if (!fit.length) return ds;
  // chosen by what stands there already: no draw from the run's stream, so the other steps stay as they were
  const pick = fit[[...ds].reduce((n, d) => n + d.id.length + d.id.charCodeAt(0), 0) % fit.length];
  return ds.map((d, i) => (i === drop ? pick : d));
}

/** S42 T6: the letter's sound typed in English letters, with nothing to choose from. One rule for what is accepted
 *  (grade.checkRecall): the sound with or without its last "a", a sign also without the n that carries it. */
export function letterRecall(l, isNew = false) {
  return { type: 'letter_name', recall: true, itemIds: ['L:' + l.id], isNew, say: l.say, rom: l.rom, sign: ['sign', 'mark', 'final'].includes(l.type) };
}

// One letter_sound / letter_name, or null when there is no possible distractor.
// alike (reviews): a known letter that looks like this one is always among the choices.
function letterChoice(target, type, taught, rng, isNew, confusable = false, alike = false) {
  let cands, twin = null;
  if (confusable) {
    if (!target.confusable) return null;
    cands = shuffle(taught.filter(l => l.id !== target.id && l.confusable === target.confusable), rng);
  } else {
    const cls = letterClass(target);
    cands = shuffle(taught.filter(l => l.id !== target.id && letterClass(l) === cls), rng);
    if (cls !== 'a' && cands.length < 3) {
      const ids = new Set(cands.map(l => l.id));
      cands = cands.concat(shuffle(taught.filter(l => l.type === 'consonant' && !ids.has(l.id)), rng));
    }
    const twins = alike && target.confusable ? taught.filter(l => l.id !== target.id && l.confusable === target.confusable
      && nfc(l.rom) !== nfc(target.rom) && !(type === 'letter_sound' && soundsLike(target, l))) : [];
    if (twins.length) {
      twin = twins[Math.floor(rng() * twins.length)];
      cands = [twin, ...cands.filter(l => l !== twin)];
    }
  }
  if (type === 'letter_sound') {
    cands = cands.filter((c, i) => !soundsLike(target, c) && !cands.slice(0, i).some(o => soundsLike(o, c)));
  }
  let ds = pickLetters(target, cands, rng);
  if (!ds.length) return null;
  if (type === 'letter_sound' && !confusable) ds = withPartner(target, ds, taught, twin);
  const all = shuffle([target, ...ds], rng);
  const ex = { type, itemIds: ['L:' + target.id], isNew };
  if (type === 'letter_sound') {
    Object.assign(ex, { audio: target.id, choices: all.map(l => l.say), answer: all.indexOf(target), confusable });
  } else {
    Object.assign(ex, { say: target.say, choices: all.map(l => l.rom), answer: all.indexOf(target) });
  }
  return ex;
}

// Q3c-d S1: the parts of the answer come first (from the letters file when the learner has no
// card for them, e.g. a reader who opened a later letter lesson first), so the form list always
// holds the answer. Distractors come from taught letters (cards + this lesson), topped up from
// earlier letter lessons when there are too few.
// S38 F2: `syl` can also be a letter by itself or a joined letter (syllableOf): {parts: {c}} with no sign.
function buildEx(syl, taught, extra, findGlyph, rank, built, rng) {
  const isMark = l => l.type === 'sign' || l.type === 'mark';
  const parts = syl.parts || {};
  const byGlyph = (list, g, ok) => list.find(l => ok(l) && nfc(l.glyph) === nfc(g));
  const ansC = parts.c ? (byGlyph(taught, parts.c, l => l.type === 'consonant')
    || byGlyph(extra, parts.c, l => l.type === 'consonant') || findGlyph(parts.c, l => l.type === 'consonant')) : null;
  const ansS = parts.s ? (byGlyph(taught, parts.s, isMark) || byGlyph(extra, parts.s, isMark)
    || findGlyph(parts.s, isMark)) : null;
  // SPECS S5: not generated until a sign or mark has been taught (this lesson, a card, or an earlier lesson).
  if (!ansC || !(taught.some(isMark) || extra.some(isMark))) return null;
  const newestFirst = list => list.slice().sort((x, y) => rank(y) - rank(x));
  // a letter by itself and the same letter with a visarga sound nearly the same
  const taughtMarks = newestFirst(taught.filter(isMark)).filter(m => m !== ansS && (ansS || m.id !== 'visarga'));
  const extraMarks = newestFirst(extra.filter(isMark)).filter(m => m !== ansS && !taughtMarks.includes(m));
  const otherMarks = [...taughtMarks, ...extraMarks].slice(0, ansS || syl.joined ? 2 : 3);
  const marks = [...(ansS ? [ansS] : []), ...otherMarks].sort((x, y) => rank(x) - rank(y));
  if (!marks.length) return null;
  // S38 F2: never two letters in the row that sound the same (rule 24): the ear could not choose
  const heard = l => l.type === 'consonant' && l !== ansC && !soundsLike(l, ansC);
  const tCons = shuffle(taught.filter(heard), rng);
  const xCons = shuffle(extra.filter(l => heard(l) && !tCons.includes(l)), rng);
  const others = [...tCons, ...xCons].slice(0, 3);
  const chosenCons = [ansC, ...others];
  const forms = {};
  for (const c of chosenCons) {
    forms[c.glyph] = [{ te: c.say ?? c.glyph, rom: c.rom },
      ...marks.map(s => built && built[c.id] && built[c.id][s.id]).filter(Boolean)
        .map(b => ({ te: b.te, rom: b.rom }))];
    // among joined letters, so the answer is not the only one
    if (syl.joined) for (const l of taught.filter(x => x.type === 'cluster' && startsWithLetter(x, c) && nfc(x.glyph) !== nfc(syl.te)).slice(0, 1)) {
      forms[c.glyph].push({ te: l.glyph, rom: l.rom });
    }
  }
  const own = forms[ansC.glyph];
  if (!own.some(f => nfc(f.te) === nfc(syl.te))) own.push({ te: syl.te, rom: syl.rom });
  return { type: 'letter_build', itemIds: ['L:' + ansC.id, ...(ansS ? ['L:' + ansS.id] : [])], isNew: true,
           prompt: { audio: syl.te }, consonants: shuffle(chosenCons, rng).map(c => c.glyph),
           forms, answer: syl.te,
           syllable: { te: syl.te, rom: syl.rom, confidence: syl.confidence ?? null } };
}

const startsWithLetter = (cluster, c) => [...nfc(cluster.glyph)][0] === nfc(c.glyph);

/** S38 F2: a consonant by itself or a joined letter as something to build: it has its own clip. Else null. */
function syllableOf(l) {
  if (!l || !l.audio || (l.type !== 'consonant' && l.type !== 'cluster')) return null;
  const joined = l.type === 'cluster';
  return { te: joined ? l.glyph : l.say ?? l.glyph, rom: l.rom, parts: { c: joined ? [...nfc(l.glyph)][0] : l.glyph }, joined, confidence: l.confidence };
}

/** S16 R3: a strokes.json entry is usable only when strokes is a non-empty list of polylines of at
 *  least 2 [number, number] points, and every ghost item passes the same test. */
const okPoint = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const okLine = l => Array.isArray(l) && l.length >= 2 && l.every(okPoint);
export function strokeEntryOk(e) {
  if (!e || typeof e !== 'object' || !Array.isArray(e.strokes) || !e.strokes.length || !e.strokes.every(okLine)) return false;
  if (e.ghost !== undefined && e.ghost !== null && !(Array.isArray(e.ghost) && e.ghost.every(okLine))) return false;
  return true;
}

const BUILDS_MIN = 4;   // S38 F2

export function forLetters(lesson, known = [], opts = {}) {
  const rng = mulberry32(opts.seed ?? 0);
  const resolve = letterResolver(opts);
  const L = (lesson.letters || []).map(resolve).filter(Boolean);
  const lessonIds = new Set(L.map(l => l.id));
  const K = (known || []).map(resolve).filter(l => l && !lessonIds.has(l.id));
  const taught = [...K, ...L];
  const order = new Map();
  if (Array.isArray(opts.letters)) opts.letters.forEach((l, i) => order.set(l.id, i));
  else taught.forEach((l, i) => order.set(l.id, i));
  const rank = l => (order.has(l.id) ? order.get(l.id) : 1e9);

  const out = [];
  // S40 point 6: two new letters, then one easy question about them before the next one. Its random stream is its
  // own, so the rest of the lesson stays as it was.
  const early = mulberry32((Math.trunc(Number(opts.seed) || 0) ^ 0x2545f491) >>> 0);
  const askEarly = n => {
    const sofar = [...K, ...L.slice(0, n)];
    for (const l of shuffle(L.slice(n - 2, n), early)) for (const type of ['letter_sound', 'letter_name']) {
      const ex = letterChoice(l, type, sofar, early, true);
      if (ex) return ex;
    }
    return null;
  };
  // S17: a `letter_draw` right after every new letter's intro (stroke data or not: shape stages work for
  // all letters; opts.strokes only tells whether the Watch uses the stroke demo). opts.draw === false: none.
  for (const [i, l] of L.entries()) {
    const ask = i > 0 && i % 2 === 0 ? askEarly(i) : null;
    if (ask) out.push(ask);
    out.push({ type: 'letter_intro', itemIds: ['L:' + l.id], isNew: true, letter: l });
    if (opts.draw !== false) out.push({ type: 'letter_draw', itemIds: ['L:' + l.id], isNew: true, letterId: l.id });
  }

  const drills = [];
  for (const l of L) {
    for (const type of ['letter_sound', 'letter_name']) {
      const ex = letterChoice(l, type, taught, rng, true);
      if (ex) drills.push(ex);
    }
  }
  out.push(...shuffle(drills, rng));

  // Earlier letter lessons (opts.lessons, the letters file's list): top-up distractors for a build.
  const lessons = Array.isArray(opts.lessons) ? opts.lessons : [];
  const at = lessons.findIndex(x => x.id === lesson.id);
  const taughtIds = new Set(taught.map(l => l.id));
  const extra = [];
  for (const ls of (at > 0 ? lessons.slice(0, at) : [])) {
    for (const l of (ls.letters || []).map(resolve)) if (l && !taughtIds.has(l.id)) { taughtIds.add(l.id); extra.push(l); }
  }
  const all = Array.isArray(opts.letters) ? opts.letters : Object.values(opts.letters || {});
  const findGlyph = (g, ok) => all.find(l => l && ok(l) && nfc(l.glyph) === nfc(g)) || null;
  // S38 F2: at least 4 steps from memory: 3 of the lesson's syllables, then its joined letters, the other
  // syllables, and its letters by themselves
  const syls = lesson.syllables || [];
  const more = [...L.filter(l => l.type === 'cluster').map(syllableOf), ...syls.slice(3), ...L.filter(l => l.type === 'consonant').map(syllableOf)];
  let builds = 0;
  for (const syl of [...syls.slice(0, 3), ...more.filter(Boolean)]) {
    if (builds >= BUILDS_MIN) break;
    const ex = buildEx(syl, taught, extra, findGlyph, rank, opts.built, rng);
    if (ex) { out.push(ex); builds++; }
  }

  K.slice(0, 2).forEach((l, k) => {
    const ex = letterChoice(l, k === 0 ? 'letter_sound' : 'letter_name', taught, rng, false);
    if (ex) out.push(k === 1 && recallReady((opts.cards || {})['L:' + l.id]) ? letterRecall(l) : ex);   // S42 T6
  });

  for (const l of L) {
    const ex = letterChoice(l, 'letter_sound', taught, rng, true, true);
    if (ex) out.push(ex);
  }
  // S41 P3: from the 5th letter lesson on, one taught word made only of met letters, to read. A run saved before
  // that has no `way`: it keeps the steps it had.
  if (opts.way >= 2 && at >= READ_FROM) {
    const taughtWords = (opts.items || []).filter(it => it && (opts.cards || {})[it.id]);
    const { words } = readableWords(taughtWords, { cards: opts.cards, met: taught.map(l => l.id), reads: opts.reads });
    const fresh = it => (it.units || []).some(u => (u.needs || []).some(l => lessonIds.has(l)));
    const at0 = it => readAt(opts.cards[it.id]);
    const own = mulberry32((Math.trunc(Number(opts.seed) || 0) ^ 0x51ed270b) >>> 0);
    const ctx = { rng: own, cands: () => taughtWords, met: id => taughtWords.find(it => it.id === id) || null };
    for (const it of words.sort((a, b) => at0(a) - at0(b) || fresh(b) - fresh(a))) {
      const ex = readEx(ctx, it);
      if (ex) { out.push(ex); break; }
    }
  }
  return numbered(out, lesson.id);
}

// ---- forReview ----------------------------------------------------------------------------

const TRICKY_LAPSES = 4;                 // S32 rule 22; the same number as reviewpick.js
const RECALL_PER = 5, RECALL_MAX = 3;    // S32 rule 21
const MEMORY_SHARE = 0.25;               // S38 F2
const WAY_MEMORY = 4;                    // S41 P2: with 8 words or more, 4 of them are said or built from memory
const READ_TWO = 8;                      // S41 P3: words to read in a review: 1, or 2 from this many words on
const NAME_MOST = 4;                     // S46: steps in one review that only name a letter
const TRICKY_GAP = 3;                    // the card, two other steps, its question

// S32 rule 20: the step comes from how firm the card is. A single word has no word tiles: its tile step is
// spelling it with letter tiles. The easy steps stop at 2 days, not the 3 of the spec: a word answered without a
// miss in its lesson starts at 2.3 days, and with 3 three out of four reviews were recognition.
const FIRM_FROM = 2, FIRM_ABOVE = 10;
const tierOf = s => (s < FIRM_FROM ? 1 : s <= FIRM_ABOVE ? 2 : 3);
function reviewTypes(it, tier) {
  if (it.kind === 'sentence') {
    return tier === 1 ? ['bank_te_en', 'listen_bank'] : tier === 2 ? ['bank_en_te', 'listen_bank'] : ['bank_en_te', 'listen_type'];
  }
  const many = tokenTexts(it).length > 1;
  if (tier === 1) return CHOICE_ROT;
  if (tier === 2) return ['choice_en_te', 'listen_choice', many ? 'bank_en_te' : 'typein'];
  return many ? ['typein', 'listen_type', 'bank_en_te'] : ['typein', 'listen_type'];
}

// Nothing here depends on opts.now: a review continued tomorrow must give the same steps from its seed.
export function forReview(items, pool = [], opts = {}) {
  const rng = mulberry32(opts.seed ?? 0);
  const resolve = letterResolver(opts);
  const entries = (items || []).map(x => (typeof x === 'string' && x.startsWith('L:') ? resolve(x) : x))
    .filter(x => x && typeof x === 'object');
  const all = [...(pool || []), ...entries].filter(Boolean)
    .map(x => (typeof x === 'string' && x.startsWith('L:') ? resolve(x) : x)).filter(x => x && typeof x === 'object');
  const itemMap = new Map(), letterMap = new Map();
  for (const x of all) (isLetterObj(x) ? letterMap : itemMap).set(x.id, x);
  const cards = opts.cards || {};
  const cardOf = x => cards[isLetterObj(x) ? 'L:' + x.id : x.id] || null;
  const stab = x => { const c = cardOf(x); return Number(c && c.fsrs && c.fsrs.stability) || 0; };
  const mode = opts.typing === 'keyboard' ? 'keyboard' : 'tiles';
  const ctx = {
    rng, mode, recall: opts.recall === true && opts.speak !== false,
    cands: () => [...itemMap.values()],
    tileItems: () => [...itemMap.values()],
    known: () => [...itemMap.values()],
    met: id => itemMap.get(id) || null,
    names: opts.names || {},
    loan: opts.loan || {},
    bankAvoid: opts.bank_avoid || [],
    used: new Set(),
  };
  const letters = [...letterMap.values()];
  const lt = x => (cardOf(x) || {}).lt || null;

  // S32 rule 21: who is said from memory: phrases and sentences first, the firmest first, never a weak
  // card and never one whose last step was this one.
  const said = new Set();
  if (ctx.recall) {
    const n = Math.min(RECALL_MAX, Math.floor(entries.length / RECALL_PER));
    const list = shuffle(entries.filter(x => !isLetterObj(x) && tierOf(stab(x)) > 1 && lt(x) !== 'say_recall'), rng)
      .sort((a, b) => ((a.kind === 'word') - (b.kind === 'word')) || (tierOf(stab(b)) - tierOf(stab(a))));
    for (const x of list.slice(0, n)) said.add(x.id);
  }

  const count = new Map();   // step types given so far, so one run mixes them
  const least = types => shuffle(types, rng).sort((a, b) => (count.get(a) || 0) - (count.get(b) || 0));
  const out = [], tricky = [];
  // Only the letter lessons' own syllables and the letters have a clip; every letter in it must be one the learner knows.
  const isMet = (g, ok) => letters.some(l => ok(l) && nfc(l.glyph) === nfc(g));
  const isCons = l => l.type === 'consonant', isMark = l => l.type === 'sign' || l.type === 'mark';
  const syls = (opts.lessons || []).flatMap(l => l.syllables || []).filter(s => s.parts && s.parts.c && s.parts.s
    && isMet(s.parts.c, isCons) && isMet(s.parts.s, isMark));
  // S38 F2: a syllable to build for a sign, a consonant or a joined letter
  const sylOf = it => {
    if (!opts.built || !(isMark(it) || isCons(it) || it.type === 'cluster')) return null;
    const list = syls.filter(s => nfc(isMark(it) ? s.parts.s : s.parts.c) === nfc(it.glyph));
    const self = syllableOf(it);
    if (self && isMet(self.parts.c, isCons)) list.push(self);
    return list.length ? list[Math.floor(rng() * list.length)] : null;
  };
  const letterBuild = (it, syl) => {
    const at = new Map(letters.map((l, i) => [l.id, i]));
    const ex = buildEx(syl, letters, [], () => null, l => at.get(l.id) ?? 1e9, opts.built, rng);
    if (!ex) return null;
    // about this letter alone, so its answer can grade the card. `ok`: the wrong answers with this letter in
    // them: another letter was the wrong one, and session.js does not hold it against this one.
    const forms = Object.values(ex.forms).flat().map(f => f.te);
    const signOf = new Set(isMark(it) ? letters.filter(isCons).map(c => ((opts.built[c.id] || {})[it.id] || {}).te).filter(Boolean).map(nfc) : []);
    const ok = isMark(it) ? forms.filter(te => signOf.has(nfc(te))) : isCons(it) ? (ex.forms[it.glyph] || []).map(f => f.te) : [];
    return { ...ex, itemIds: ['L:' + it.id], isNew: false, ok: ok.filter(te => nfc(te) !== nfc(ex.answer)) };
  };
  const letterStep = it => {
    const syl = sylOf(it);
    const kinds = ['letter_sound', 'letter_name', ...(syl ? ['letter_build'] : [])];
    const last = lt(it);
    for (const t of [...least(kinds.filter(k => k !== last)), ...(kinds.includes(last) ? [last] : [])]) {
      const ex = t === 'letter_build' ? letterBuild(it, syl) : letterChoice(it, t, letters, rng, false, false, true);
      if (ex) return ex;
    }
    return null;
  };
  const wordStep = it => {
    if (said.has(it.id)) return firstStep(ctx, it, ['say_recall'], false);
    const tier = tierOf(stab(it)), types = reviewTypes(it, tier), last = lt(it);
    if (owes(cardOf(it))) {
      const mem = it.kind === 'sentence' || tokenTexts(it).length > 1 ? ['bank_en_te', 'listen_type'] : ['typein', 'listen_type'];
      const ex = firstStep(ctx, it, [...(ctx.recall && oneTile(it, 'tiles') ? ['say_recall'] : []), ...least(mem)], false, true, tier === 3 ? mode : 'tiles');
      if (ex) return ex;
    }
    let order = least(types.filter(t => t !== last));
    // from memory every other time as soon as the tier allows it (never the last kind again, so it alternates)
    if (tier === 2 && !MEMORY.has(last)) order = [...order.filter(t => MEMORY.has(t)), ...order.filter(t => !MEMORY.has(t))];
    return firstStep(ctx, it, [...order, ...types, ...OLD_ANY], false, true, tier === 2 ? 'tiles' : mode);
  };
  // S38 F2: at least a quarter of the steps are from memory, whatever the mix; the firmest cards first
  const fromMemory = it => {
    const syl = isLetterObj(it) ? sylOf(it) : null;
    if (isLetterObj(it)) return syl && letterBuild(it, syl);
    return firstStep(ctx, it, it.kind === 'sentence' || tokenTexts(it).length > 1 ? ['bank_en_te', 'listen_type'] : ['typein', 'listen_type'],
      false, true, 'tiles');
  };
  const recalled = ex => MEMORY.has(ex.type) || ex.type === 'letter_build' || !!ex.recall;
  const steps = [];
  for (const it of entries) {
    const ex = isLetterObj(it) ? letterStep(it) : wordStep(it);
    if (!ex) continue;
    count.set(ex.type, (count.get(ex.type) || 0) + 1);
    // S42 T6: a letter picked right twice is said from memory about every second time (the last kind of step is on the card)
    steps.push({ it, ex: isLetterObj(it) && recallReady(cardOf(it)) ? letterRecall(it) : ex });
  }
  // (one to three cards by themselves stay as firm cards or new ones are asked)
  let short = steps.length < 4 ? 0 : Math.ceil((steps.length + (opts.situations ? 1 : 0)) * MEMORY_SHARE) - steps.filter(s => recalled(s.ex)).length;
  // first the cards that did not have such a step last time
  const last = s => (lt(s.it) === 'letter_build' || lt(s.it) === 'letter_type' || MEMORY.has(lt(s.it)) ? 1 : 0);
  for (const s of steps.filter(x => !recalled(x.ex)).sort((a, b) => last(a) - last(b) || stab(b.it) - stab(a.it))) {
    if (short <= 0) break;
    const ex = fromMemory(s.it);
    if (ex) { s.ex = ex; short--; }
  }
  // S41 (`way`: a review saved before it has none and keeps the steps it had)
  if (opts.way >= 2) {
    const own = steps.filter(s => !isLetterObj(s.it)), inMind = () => own.filter(s => MEMORY.has(s.ex.type)).length;
    const goal = own.length >= 4 ? Math.min(WAY_MEMORY, Math.ceil(own.length / 2)) : 0;
    for (const s of own.filter(x => !MEMORY.has(x.ex.type)).sort((a, b) => last(a) - last(b) || stab(b.it) - stab(a.it))) {
      if (inMind() >= goal) break;
      const ex = fromMemory(s.it) || (ctx.recall ? firstStep(ctx, s.it, ['say_recall'], false) : null);
      if (ex) s.ex = ex;
    }
    // P3: words to read instead of their usual step, never read yet first; not twice in a row for the same word
    const { words } = readableWords(own.map(s => s.it), { cards, met: letters.map(l => l.id), reads: opts.reads });
    let left = own.length >= READ_TWO ? 2 : 1, given = 0;
    const ask = [...words.filter(it => !owes(cardOf(it)) && (!readAt(cardOf(it)) || lt(it) !== 'choice_te_en'))].map(it => own.find(s => s.it === it));
    const easy = ask.filter(s => !MEMORY.has(s.ex.type));
    // a step from memory is given up only when there is no other word to read, and never one of the 4
    for (const s of [...easy, ...ask.filter(x => !easy.includes(x))]) {
      if (!left || (!easy.includes(s) && (given || inMind() <= goal))) break;
      const ex = readEx(ctx, s.it);
      if (ex) { s.ex = ex; left--; given++; }
    }
  }
  // S46: at most four steps only name a letter. The others become a step with a known word that has the letter in it: to
  // read, or to spell by the meaning or by ear. `letters` = the letter such a step is there for: right, and that card is
  // done too (session.js). A letter asked in a word last time is named this time. No such word: a syllable to build. The
  // name stays only when there is neither. A review saved before has `mix` false and keeps its steps.
  if (opts.way >= 2 && cards.mix !== false) {
    const naming = steps.filter(s => isLetterObj(s.it) && s.ex.type !== 'letter_build');
    let over = naming.length - NAME_MOST;
    if (over > 0) {
      const own = { ...ctx, rng: mulberry32((Math.trunc(Number(opts.seed) || 0) ^ 0x1f83d9ab) >>> 0) };
      const taken = new Set(steps.map(s => s.it.id));
      const { words } = readableWords([...itemMap.values()].filter(it => !taken.has(it.id)), { cards, met: letters.map(l => l.id), reads: opts.reads });
      const has = (it, l) => (it.units || []).some(u => (u.needs || []).includes(l.id));
      const given = { read: 0, typein: 0, listen_type: 0 };
      const lapsed = s => ((Number((cardOf(s.it) || {}).lapses) || 0) >= TRICKY_LAPSES ? 1 : 0);
      const inWord = s => (lt(s.it) === 'letter_word' ? 1 : 0);
      for (const s of shuffle(naming, own.rng).sort((a, b) => lapsed(a) - lapsed(b) || inWord(a) - inWord(b) || stab(b.it) - stab(a.it))) {
        if (over <= 0) break;
        let ex = null;
        const mind = steps.filter(x => recalled(x.ex)).length <= Math.ceil(steps.length * MEMORY_SHARE);
        for (const it of words.filter(w => !taken.has(w.id) && has(w, s.it))) {
          const kinds = ['read', 'typein', 'listen_type'].filter(k => lt(it) !== (k === 'read' ? 'choice_te_en' : k) && (k === 'read' || unitCount(it) > 1))
            .sort((a, b) => (mind ? (a === 'read') - (b === 'read') : 0) || given[a] - given[b]);
          for (const k of kinds) {
            ex = k === 'read' ? readEx(own, it) : firstStep(own, it, [k], false, true, 'tiles');
            if (ex) { given[k]++; break; }
          }
          if (ex) { ex = { ...ex, letters: ['L:' + s.it.id] }; taken.add(it.id); break; }
        }
        if (!ex) ex = fromMemory(s.it);
        if (ex) { s.ex = ex; over--; }
      }
    }
  }
  for (const { it, ex } of steps) {
    const c = cardOf(it);
    if (c && (Number(c.lapses) || 0) >= TRICKY_LAPSES) tricky.push({ ex, card: isLetterObj(it)
      ? { type: 'letter_intro', itemIds: ['L:' + it.id], isNew: false, letter: it, tricky: true }
      : { type: 'intro', itemIds: [it.id], isNew: false, item: it, tricky: true } });
    else out.push(ex);
  }
  if (opts.situations) {
    const s = situationFor(ctx, Array.isArray(opts.situations) ? opts.situations : []);
    if (s) out.push(s);
  }
  const find = id => itemMap.get(id);
  return withAgain(withMeanings(numbered(withCards(shuffle(out, rng), tricky), 'review'), ctx, opts.seed, find, cards), ctx, opts.seed, find);
}

/** S32 rule 22: each tricky card's intro goes in early enough for two other steps before its question. */
function withCards(steps, tricky) {
  if (!tricky.length) return steps;
  const out = [], open = [];
  const every = Math.max(1, Math.floor(steps.length / (tricky.length + 1)));
  let since = every;
  steps = steps.slice(); tricky = tricky.slice();
  while (steps.length || tricky.length || open.length) {
    if (open.length && out.length - open[0].at >= TRICKY_GAP) { out.push(open.shift().ex); since++; continue; }
    if (tricky.length && (since >= every || !steps.length)) {
      const t = tricky.shift();
      open.push({ ex: t.ex, at: out.length });
      out.push(t.card); since = 0; continue;
    }
    if (steps.length) { out.push(steps.shift()); since++; continue; }
    out.push(open.shift().ex);   // nothing left to put between
  }
  return out;
}
