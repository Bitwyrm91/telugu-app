// store.js: everything the app keeps on this device (task E2; SPECS S3, S37).
//
//   get(key) -> value          synchronous; a copy (changing it changes nothing stored)
//   set(key, val) -> bool      synchronous; JSON under 'telugu.<key>' in localStorage; false = not on the disk
//   setAll({key: val}) -> bool all of them or none: when one fails, the disk is put back as it was (ENG-04)
//   flush() -> bool            tries again what could not be written; true when nothing waits any more
//   newId() -> 16 hex digits   crypto.getRandomValues (never crypto.randomUUID)
//   exportAll() -> object      every exported key (what waits in memory too)
//   markExported(kind)         a copy left the app: 'exported' (shared) or 'downloaded' (not sure it arrived)
//   importAll(obj, opts)       merges (never replaces) by the S3 rules; opts.settings: take theirs
//   importPreview(obj)         what importAll would add, in numbers and in words; writes nothing
//   inContent(map, ids)        the entries of `map` whose id is in `ids` (the rest are kept, not counted)
//   askPersist()               asks the browser to keep the data
//   lifeChanged()              the data was wiped or put back by another page since this page started
//   dump() / restore(data)     the raw keys for a safety copy (copies.js)
//   keepCopy()                 a safety copy now; also made by itself soon after every finished run
//
// ENG-01: every read looks at the disk, and a write first compares the disk with what this page last saw; when
// another page wrote in between, the two are merged (merge.js, merge3), so no page can erase the other's work.
// ENG-02: a value that cannot be read, or has the wrong shape, is kept under 'telugu.bad.<key>' and taken from
// the newest safety copy. ENG-03: in a damaged card only what is missing is filled in (srs.js).
// If localStorage throws (private mode, full, blocked), the app shows the banner
// "Progress can’t be saved in this browser" and carries on in memory.

import { merge3, onlyNew, mergeMap, mergeLesson, mergeLetter, mergeCard, mergeStreak, mergeReports, mergeGame,
  mergeWriting, mergeMistakes, settledMistakes, mergeTonight } from './merge.js';
import { mergeTalkMap } from './talk.js';   // S23: progress.talk import merge (pure, no imports)
import { mergeStars } from './phrases.js';   // S24: progress.stars import merge (pure, no imports)
import { validCard, repairCard } from './srs.js';
import { current, addDays, localDate } from './streak.js';
import * as copies from './copies.js';

const PREFIX = 'telugu.';
export const SCHEMA = 1;
const EXPORTED = ['meta', 'settings', 'progress', 'cards', 'streak', 'reports', 'game', 'writing', 'mistakes'];   // writing: SPECS S17; mistakes: S11
const ONCE_USED = new Set(['game', 'writing', 'mistakes']);   // exported only once stored
const NOT_COPIED = /^(bad\.|errors$|repaired$|__)/;            // not part of a safety copy
const NEVER_EMPTIED = new Set(['progress', 'cards', 'streak', 'settings', 'writing', 'mistakes']);
const COPY_AFTER = new Set(['progress', 'cards', 'streak', 'writing']);

// Shapes returned by get() when nothing is stored yet.
const DEFAULTS = {
  settings: {
    rom: 'auto', voice: 'f', slow: false, speak: true, goal: 1, theme: 'system',
    strict: false, typing: 'tiles', reads: false, onboarded: false,
  },
  progress: { lessons: {}, letters: {} },
  cards: {},
  streak: { days: [], xp: {} },
  reports: [],
  resume: null,
  meta: null,
  game: { best: {}, runs: {}, mute: false }, // game (GAME-PLAN.md): best score and runs per mode
  writing: { items: {} },   // S17 writing trainer: stage and writing SRS per letter / syllable
  mistakes: {},             // S11 F2: {cardId: {at, n}}
  day: null,                // S44 B1: Home's plan of today (today.js); never exported, a new date replaces it
};

const seen = new Map();    // key -> the text this page last read or wrote
const fine = new Map();    // key -> the last text that was checked and found readable
const cardsRead = { text: null, cards: null };   // the last `cards` text with its damaged cards repaired
let held = new WeakMap();  // a value handed out by get() -> the text it came from
const dirty = new Map();   // key -> {text, base}: could not be written; base = the disk's text then
let broken = false;        // storage has thrown at least once
let life = '';             // whose data this is (device, and the last restore)
let repairing = null;

const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nowIso = () => new Date().toISOString();
const parse = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

function ls() {
  return globalThis.localStorage; // the getter itself may throw (blocked site data)
}

function storageFailed() {
  broken = true;
  showBanner();
}

export function showBanner() {
  if (typeof document === 'undefined') return;
  const put = () => {
    if (!document.body || document.getElementById('storage-banner')) return;
    const b = document.createElement('div');
    b.className = 'banner';
    b.id = 'storage-banner';
    b.setAttribute('role', 'status');
    b.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
      + '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>'
      + '<path d="M12 11v6M12 7.5v.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const t = document.createElement('span');
    t.textContent = "Progress can’t be saved in this browser";
    b.append(t);
    document.body.prepend(b);
  };
  if (document.body) put();
  else document.addEventListener('DOMContentLoaded', put, { once: true });
}

function storageWorks() {
  if (!broken || dirty.size) return;
  broken = false;
  if (typeof document !== 'undefined') document.getElementById('storage-banner')?.remove();
}

function tell(name, detail) {
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(name, { detail }));
}

// ---- damaged values (ENG-02) -------------------------------------------------------------

const objOr = (v) => v === undefined || v === null || isObj(v);
const SHAPES = {
  progress: (v) => isObj(v) && objOr(v.lessons) && objOr(v.letters) && objOr(v.talk) && objOr(v.stars),
  streak: (v) => isObj(v) && (v.days === undefined || Array.isArray(v.days)) && objOr(v.xp) && objOr(v.count) && objOr(v.secs) && objOr(v.cards),
  writing: (v) => isObj(v) && objOr(v.items),
  game: (v) => isObj(v) && objOr(v.best) && objOr(v.runs),
  meta: (v) => isObj(v) && typeof v.device === 'string',
  reports: Array.isArray,
};
const CHECKED = ['meta', 'settings', 'progress', 'cards', 'streak', 'reports', 'resume', 'game', 'writing', 'mistakes'];

function readable(key, text) {
  if (text === null || fine.get(key) === text) return true;
  const v = parse(text);
  if (v === undefined) return false;
  if (v !== null && CHECKED.includes(key) && !(SHAPES[key] || isObj)(v)) return false;
  fine.set(key, text);
  return true;
}

function keepBad(key, text) {
  try { if (ls().getItem(`${PREFIX}bad.${key}`) !== text) ls().setItem(`${PREFIX}bad.${key}`, text); } catch { /* no room for it */ }
}

/** The disk's text, or undefined when storage does not answer. A damaged one counts as the last good one. */
function diskText(key) {
  let text;
  try { text = ls().getItem(PREFIX + key); } catch { storageFailed(); return undefined; }
  if (readable(key, text)) return text;
  keepBad(key, text);
  return fine.get(key) ?? null;
}

function readRaw(key) {
  if (dirty.has(key)) return dirty.get(key).text;
  const text = diskText(key);
  if (text === undefined) return seen.get(key) ?? null;
  seen.set(key, text);
  return text;
}

export function get(key) {
  const text = readRaw(key);
  let v = text == null ? undefined : JSON.parse(text);
  if (v === undefined || v === null) v = clone(DEFAULTS[key] ?? null);
  else if (key === 'settings') v = { ...clone(DEFAULTS.settings), ...v };
  else if (key === 'cards') v = readCards(text, v);
  else if (key === 'reports') v = v.filter(isObj);
  if (v !== null && typeof v === 'object') held.set(v, text);
  return v;
}

// ENG-03: one damaged card must not stop a review; what it still says about the word is kept
function readCards(text, v) {
  if (cardsRead.text === text) return cardsRead.cards ? clone(cardsRead.cards) : v;
  const bad = Object.keys(v).filter((id) => !validCard(v[id]));
  for (const id of bad) v[id] = repairCard(v[id], id, new Date());
  cardsRead.text = text;
  cardsRead.cards = bad.length ? clone(v) : null;
  return v;
}

// ---- writing (ENG-01, ENG-04) ------------------------------------------------------------

const lifeOf = (meta) => (isObj(meta) ? `${meta.device}|${meta.restored || ''}` : '');

export function lifeChanged() {
  const text = diskText('meta');
  if (text === undefined || dirty.has('meta')) return false;
  return lifeOf(text === null ? null : parse(text)) !== life;
}

function merged(key, base, mine, disk) {
  if (disk === base || disk === mine) return mine;
  if (disk === null) {
    // gone from the disk: wiped by another page (then only what is new here stays), or lost by itself
    if (NEVER_EMPTIED.has(key) && !lifeChanged()) return mine;
    return mine === null || base === null ? mine : JSON.stringify(onlyNew(key, parse(base), parse(mine)));
  }
  const v = merge3(key, base === null ? undefined : parse(base), parse(mine ?? 'null'), parse(disk ?? 'null'));
  return v === null || v === undefined ? null : JSON.stringify(v);
}

/** The text to write for `val`: merged with what another page saved since `val` was read. */
function plan(key, val) {
  const obj = val !== null && typeof val === 'object';
  const mine = val === undefined || val === null ? null : JSON.stringify(val);
  const now = dirty.has(key) ? dirty.get(key).text : diskText(key);
  const base = obj && held.has(val) ? held.get(val) : seen.has(key) ? seen.get(key) : now;
  if (obj) held.set(val, mine);
  return now === undefined ? mine : merged(key, base, mine, now);
}

function putBack(was) {
  let left = was;
  for (let turn = 0; turn < 3 && left.length; turn++) {   // one that shrinks makes room for the next
    left = left.filter(([key, text]) => {
      try {
        if (text === null) ls().removeItem(PREFIX + key); else ls().setItem(PREFIX + key, text);
        return false;
      } catch { return true; }
    });
  }
}

/** Writes every [key, text], or none of them. What fails stays in memory (dirty) and is tried again later. */
function put(list) {
  const was = [];
  try {
    const s = ls();
    for (const [key, text] of list) {
      const old = s.getItem(PREFIX + key);
      if (text === null) s.removeItem(PREFIX + key);
      else s.setItem(PREFIX + key, text);
      was.push([key, old]);   // only what really changed: the one that failed still has its old value
    }
  } catch {
    putBack(was);
    const old = new Map(was);
    for (const [key, text] of list) {
      dirty.set(key, { text, base: old.has(key) ? old.get(key) : diskText(key) ?? null });
      seen.set(key, text);
    }
    storageFailed();
    return false;
  }
  for (const [key, text] of list) { dirty.delete(key); seen.set(key, text); if (text !== null) fine.set(key, text); }
  storageWorks();
  return true;
}

function write(list) {
  if (!dirty.size) return put(list);
  // what waits belongs together (a lesson and its streak), so it goes in one piece, with the new values
  const waiting = new Map([...dirty].map(([key, d]) => [key, merged(key, d.base, d.text, diskText(key) ?? null)]));
  const mine = new Map(list);
  if (put([...new Map([...waiting, ...mine])])) return true;
  // no room for all of it: a value that has nothing to do with the waiting ones (a setting) may still fit
  return list.length > 0 && !list.some(([key]) => waiting.has(key)) && put(list);
}

function touchMeta() {
  const meta = get('meta') || newMeta();
  meta.updated = nowIso();
  write([['meta', JSON.stringify(meta)]]);
}

export function setAll(values) {
  const list = Object.entries(values).map(([key, val]) => [key, plan(key, val)]);
  const ok = write(list);
  if (!list.some(([key]) => key === 'meta')) touchMeta();
  if (ok && list.some(([key]) => COPY_AFTER.has(key))) copySoon();
  return ok;
}

export function set(key, val) {
  return setAll({ [key]: val });
}

export function flush() {
  return !dirty.size || write([]);
}

export function newId() {
  const bytes = new Uint8Array(8);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- first run ----------------------------------------------------------------

function newMeta() {
  return { schema: SCHEMA, device: newId(), updated: nowIso(), persisted: null, exported: null };
}

function init() {
  try {
    const s = ls();
    s.setItem(PREFIX + '__probe', '1');
    s.removeItem(PREFIX + '__probe');
  } catch {
    storageFailed();
  }
  const hurt = findDamage();
  const first = !get('meta');
  if (first) write([['meta', JSON.stringify(newMeta())]]);
  life = lifeOf(get('meta'));
  if (hurt.length) repairing = repair(hurt);
  if (first) askPersist();
}

/** Asks the browser not to throw the data away (first run, first finished lesson, installed). */
export async function askPersist() {
  try {
    const st = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!st || typeof st.persist !== 'function') return null;
    const ok = !!(await st.persist());
    const meta = get('meta');
    if (meta && meta.persisted !== ok) { meta.persisted = ok; write([['meta', JSON.stringify(meta)]]); }
    return ok;
  } catch { return null; /* persisted stays as it was */ }
}

// ---- damage found at the start, and safety copies (ENG-02) ----------------------------------

function findDamage() {
  const hurt = [];
  for (const key of CHECKED) {
    let text = null;
    try { text = ls().getItem(PREFIX + key); } catch { return hurt; }
    if (readable(key, text)) continue;
    keepBad(key, text);
    try { ls().removeItem(PREFIX + key); } catch { /* put() writes over it */ }
    hurt.push(key);
  }
  return hurt;
}

/** Takes the damaged keys from the newest copy that has them, notes it for Home, and starts the page again. */
async function repair(hurt) {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  if (root) root.style.visibility = 'hidden';   // no flash of the welcome screen
  const list = await Promise.race([copies.list().catch(() => []), new Promise((r) => setTimeout(r, 3000, []))]);
  let from = null, all = true;
  for (const key of hurt) {
    const copy = list.find((c) => c.data[key] !== undefined && readable(key, c.data[key]));
    if (!copy) { if (!['resume', 'meta', 'reports'].includes(key)) all = false; continue; }
    if (key === 'resume') continue;   // a place in a lesson is not worth going back for
    put([[key, copy.data[key]]]);
    if (!from || copy.at < from) from = copy.at;
  }
  const lost = hurt.some((k) => k !== 'resume' && k !== 'meta' && k !== 'reports');
  if (from || lost) put([['repaired', JSON.stringify({ at: nowIso(), from, all, keys: hurt })]]);
  if (from && typeof location !== 'undefined') { location.reload(); return; }
  if (root) root.style.visibility = '';
  if (lost) tell('store-changed', { repaired: true });
}
export function _repaired() { return repairing; }

/** Every raw key that belongs in a safety copy: {key: text}. */
export function dump() {
  const out = {};
  try {
    const s = ls();
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k.startsWith(PREFIX)) continue;
      const key = k.slice(PREFIX.length);
      if (NOT_COPIED.test(key)) continue;
      const text = s.getItem(k);
      if (readable(key, text)) out[key] = text;
    }
  } catch { /* blocked: what was read so far */ }
  return out;
}

const doneCount = (progress) => Object.values((isObj(progress) && progress.lessons) || {}).filter((l) => l && l.done).length;
const wordCount = (cards) => Object.keys(cards || {}).filter((id) => !id.startsWith('L:')).length;

let copyTimer = null;
function copySoon() {
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { keepCopy(); }, 1500);
}

export async function keepCopy(tag = '') {
  clearTimeout(copyTimer);
  const data = dump();
  const progress = parse(data.progress ?? 'null'), cards = parse(data.cards ?? 'null');
  const writing = parse(data.writing ?? 'null');
  const lessons = doneCount(progress), words = wordCount(cards);
  if (!data.meta) return null;
  if (!(lessons || words || (writing && Object.keys(writing.items || {}).length))) return null;   // nothing worth keeping
  try {
    await copies.keep({ data, at: nowIso(), day: localDate(), device: parse(data.meta).device, lessons, words, tag });
    return true;
  } catch { return false; }
}

/** Puts a safety copy back: every key as it was then. All or nothing. The caller reloads the page. */
export function restore(data) {
  const list = Object.keys(dump()).filter((k) => !(k in data)).map((k) => [k, null]);
  for (const [key, text] of Object.entries(data)) if (readable(key, text)) list.push([key, text]);
  const meta = parse(data.meta ?? 'null') || newMeta();
  meta.restored = newId();   // other open pages see that this is another state, and start again
  meta.updated = nowIso();
  const all = [...list.filter(([k]) => k !== 'meta'), ['meta', JSON.stringify(meta)]];
  dirty.clear();
  if (!put(all)) { dirty.clear(); return false; }
  held = new WeakMap();
  return true;
}

// ---- export / import ------------------------------------------------------------

export function exportAll() {
  const out = {};
  for (const k of EXPORTED) if (!ONCE_USED.has(k) || readRaw(k) != null) out[k] = get(k); // game, writing, mistakes: once used
  out.meta = { ...out.meta, exported: nowIso() };
  return out;
}

/** 'exported': the copy was handed over. 'downloaded': the browser took it; nobody knows whether it arrived. */
export function markExported(kind = 'exported') {
  const meta = get('meta');
  if (!meta) return;
  meta[kind === 'downloaded' ? 'downloaded' : 'exported'] = nowIso();
  meta.copyLessons = doneCount(get('progress'));
  meta.copyXp = Object.values(get('streak').xp || {}).reduce((s, n) => s + (Number(n) || 0), 0);
  write([['meta', JSON.stringify(meta)]]);
}

// ENG-12: a phone whose clock was wrong. A date more than a day ahead counts as now, in the whole entry.
const DATED = new Set(['at', 'last', 'last_review', 'done', 'seen', 'prod']);
function clockWrong(v, limit) {
  if (!isObj(v)) return false;
  return Object.entries(v).some(([k, x]) => (DATED.has(k) && typeof x === 'string' && Date.parse(x) > limit) || clockWrong(x, limit));
}
function toNow(v, limit, now) {
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}/.test(v) && Date.parse(v) > limit ? now : v;
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toNow(x, limit, now)]));
}

function incoming(obj) {
  if (!isObj(obj)) throw new Error('Not a progress file');
  if (isObj(obj.meta) && Number(obj.meta.schema) > SCHEMA) {
    const e = new Error('Update the app first');
    e.code = 'newer';
    throw e;
  }
  const at = new Date(), now = at.toISOString(), limit = at.getTime() + 864e5;
  const out = clone(obj);
  // `have`: an entry with a wrong clock never beats the one on this phone
  const fix = (map, have) => {
    if (!isObj(map)) return;
    for (const id of Object.keys(map)) {
      if (!clockWrong(map[id], limit)) continue;
      if (isObj(have) && isObj(have[id])) delete map[id]; else map[id] = toNow(map[id], limit, now);
    }
  };
  const mine = get('progress');
  if (isObj(out.progress)) for (const k of ['lessons', 'letters', 'talk', 'stars']) fix(out.progress[k], mine[k]);
  // S46: an answer from a day still to come would stand in the way of every later one
  if (isObj(out.progress) && isObj(out.progress.tonight) && out.progress.tonight.day > addDays(localDate(at), 1)) delete out.progress.tonight;
  const cards = get('cards');
  fix(out.cards, cards);
  if (isObj(out.cards)) {
    for (const id of Object.keys(out.cards)) {
      if (validCard(out.cards[id])) continue;
      const raw = out.cards[id], c = repairCard(raw, id, at);
      // one that does not say when it was last seen never beats the card on this phone
      if (cards[id] && !(isObj(raw) && (Date.parse(raw.last) || (isObj(raw.fsrs) && Date.parse(raw.fsrs.last_review))))) delete out.cards[id]; else out.cards[id] = c;
    }
  }
  fix(out.mistakes, get('mistakes'));
  if (isObj(out.writing)) fix(out.writing.items, get('writing').items);
  if (isObj(out.streak)) {
    const last = addDays(localDate(at), 1);
    if (Array.isArray(out.streak.days)) out.streak.days = out.streak.days.filter((d) => typeof d === 'string' && d <= last);
    else delete out.streak.days;
    for (const k of ['xp', 'count', 'secs', 'cards']) {
      if (isObj(out.streak[k])) for (const d of Object.keys(out.streak[k])) if (d > last) delete out.streak[k][d];
    }
  }
  return out;
}

function mergedWith(obj, opts = {}) {
  const next = {
    progress: (() => {
      const a = get('progress'), b = isObj(obj.progress) ? obj.progress : {}, tonight = mergeTonight(a.tonight, b.tonight);
      return {
        ...a,
        lessons: mergeMap(a.lessons, b.lessons, mergeLesson),
        letters: mergeMap(a.letters, b.letters, mergeLetter),
        ...(isObj(a.talk) || isObj(b.talk) ? { talk: mergeTalkMap(a.talk, b.talk) } : {}),   // S23
        ...(isObj(a.stars) || isObj(b.stars) ? { stars: mergeStars(a.stars, b.stars) } : {}),   // S24 phrasebook stars
        ...(tonight ? { tonight } : {}),   // S46: the last answer on "Say it tonight"
      };
    })(),
    cards: mergeMap(get('cards'), obj.cards, mergeCard),
    streak: mergeStreak(get('streak'), obj.streak),
    reports: mergeReports(get('reports'), obj.reports),
    game: mergeGame(get('game'), obj.game),
    writing: mergeWriting(get('writing'), obj.writing),
    mistakes: settledMistakes(mergeMistakes(get('mistakes'), obj.mistakes), get('mistakes'), get('cards'), obj.mistakes, obj.cards),
  };
  if (opts && opts.settings && isObj(obj.settings)) next.settings = { ...get('settings'), ...obj.settings };
  return next;
}

// Merges an exported object into this device's data. `meta` and `resume` are never imported.
export function importAll(obj, opts = {}) {
  const next = mergedWith(incoming(obj), opts);
  const changed = {};
  for (const [k, v] of Object.entries(next)) {
    if (JSON.stringify(v) !== JSON.stringify(get(k))) changed[k] = v;
  }
  return Object.keys(changed).length ? setAll(changed) : true;
}

/** {lessons, words, letters, days, changes, text}: what the file adds. Throws like importAll. */
export function importPreview(obj, opts = {}) {
  const next = mergedWith(incoming(obj), opts), today = localDate();
  const mine = { progress: get('progress'), cards: get('cards'), streak: get('streak') };
  const lessons = doneCount(next.progress) - doneCount(mine.progress);
  const words = wordCount(next.cards) - wordCount(mine.cards);
  const letters = Object.keys(next.cards).length - Object.keys(mine.cards).length - words;
  const days = current(next.streak, today);
  const other = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(get(k)));
  const changes = other.length > 0;
  const n = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`;
  const parts = [lessons > 0 && n(lessons, 'lesson'), words > 0 && n(words, 'word'), letters > 0 && n(letters, 'letter'),
    days > current(mine.streak, today) && `${days} day streak`].filter(Boolean);
  const text = parts.length ? `${parts.join(', ')}. Add?`
    : other.length === 1 && other[0] === 'settings' ? 'Only the settings are different. Use them?'
    : changes ? 'No new lessons or words, but some results that are not on this device. Add?' : 'Nothing new in this file.';
  return { lessons, words, letters, days, changes, text };
}

// Entries of a stored map (cards, progress.lessons, progress.letters) whose id is in the
// compiled content. The others stay in the store and count again if their item returns.
export function inContent(map, ids) {
  const has = ids instanceof Set ? (id) => ids.has(id) : (id) => ids.includes(id);
  const out = {};
  for (const [id, v] of Object.entries(map || {})) if (has(id)) out[id] = v;
  return out;
}

// Tests only: forget what this page knows and run the first-run steps again.
export function _reset() {
  seen.clear(); fine.clear(); dirty.clear();
  held = new WeakMap();
  cardsRead.text = cardsRead.cards = null;
  clearTimeout(copyTimer);
  broken = false;
  init();
}
export function _isBroken() { return broken; }

init();

// S41 P7: what could not be written (the storage was full) is tried again when a screen opens or the app comes
// back to the front, not only at the next write.
if (typeof document !== 'undefined') {
  const again = () => { if (dirty.size && document.visibilityState !== 'hidden') flush(); };
  window.addEventListener('hashchange', again);
  window.addEventListener('pageshow', again);
  window.addEventListener('focus', again);
  document.addEventListener('visibilitychange', again);
  document.addEventListener('screen', again);
}
