// clips.js: the saved audio in the 'telugu-audio' cache, page side (SPECS S12 F7, S37 delivery 1 and 9).
//
//   savedOf(files)          Set of the files that are saved, in the recording the content asks for
//   fetchInto(cache, file)  one clip from the network into the cache; its older recordings go
//   removeGroup(files)      every saved clip of this unit's folder, listed or not
//   refreshSaved()          after an update: newer recordings replace saved ones, dropped clips go
//   prepare()               the clips of the next two lessons, before the learner needs them; the five of
//                           "At their house" from the first visit (S45)
//   keepLesson(id)          the clips of the lesson that is open now
//
// The build writes a clip's address as x.f.mp3?v=<first 8 digits of its SHA-256>. The file name comes
// from the words, so a better recording has the same name and another ?v: it is another cache entry.

import * as content from './content.js';

export const CACHE = 'telugu-audio';
const LANES = 4;

const abs = f => new URL(f, document.baseURI).href;
const bare = url => url.split('?')[0];
const wantedHash = url => { const m = /[?&]v=([0-9a-f]{8})$/.exec(url); return m ? m[1] : null; };

async function hashOf(res) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()));
  return Array.from(d.slice(0, 4), b => b.toString(16).padStart(2, '0')).join('');
}

export function canSave() {
  return window.isSecureContext === true && 'caches' in window && 'serviceWorker' in navigator;
}

/** May the app fetch audio nobody asked for? Not with Data Saver, on mobile data or a very slow line. */
export function freeToFetch(c = navigator.connection) {
  if (!c) return true;             // the browser does not say (Safari, Firefox)
  return !c.saveData && c.type !== 'cellular' && !/2g$/.test(c.effectiveType || '');
}

// Quiet work: only where the worker can serve what it saves, and never on the tests' own content folder.
const quiet = () => canSave() && !!navigator.serviceWorker.controller
  && content.contentBase() === abs('content/');

export async function savedOf(files) {
  if (!(await caches.has(CACHE))) return new Set();
  const have = new Set((await (await caches.open(CACHE)).keys()).map(r => r.url));
  return new Set(files.filter(f => have.has(abs(f))));
}

async function dropOlder(cache, url) {
  for (const k of await cache.keys(url, { ignoreSearch: true })) if (k.url !== url) await cache.delete(k);
}

export async function fetchInto(cache, f) {
  const url = abs(f), v = wantedHash(url);
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(String(r.status));
  if (v && (await hashOf(r.clone())) !== v) throw new Error('another recording'); // a half-finished publish
  await cache.put(url, r);
  await dropOlder(cache, url);
}

/** Runs fn over the list, LANES at a time; one that fails does not stop the others. */
async function lanes(list, fn) {
  let next = 0;
  const lane = async () => { while (next < list.length) { try { await fn(list[next++]); } catch { /* next one */ } } };
  await Promise.all(Array.from({ length: LANES }, lane));
}

export async function removeGroup(files) {
  if (!files.length || !(await caches.has(CACHE))) return;
  const cache = await caches.open(CACHE);
  const folders = new Set(files.map(f => abs(f).replace(/[^/]*$/, '')));
  for (const k of await cache.keys()) if (folders.has(k.url.replace(/[^/]*$/, ''))) await cache.delete(k);
}

let refreshing = null;
export function refreshSaved() {
  if (!refreshing) refreshing = refresh().catch(() => null).finally(() => { refreshing = null; });
  return refreshing;
}

async function refresh() {
  if (!quiet() || !(await caches.has(CACHE))) return null;
  const index = await content.loadIndex();
  const want = new Map();          // address without ?v -> the address the content asks for now
  for (const a of [...(index.units || []).map(u => u.audio), index.letters && index.letters.audio]) {
    for (const f of (a && a.files) || []) want.set(bare(abs(f)), abs(f));
  }
  if (!want.size) return null;     // content without lists: nothing is known, so nothing is deleted
  const cache = await caches.open(CACHE);
  const out = { dropped: 0, renamed: 0, fetched: 0 };
  const older = [];
  for (const k of await cache.keys()) {
    const url = want.get(bare(k.url));
    if (!url) { await cache.delete(k); out.dropped += 1; } else if (url !== k.url) older.push([k, url]);
  }
  await lanes(older, async ([k, url]) => {
    const res = await cache.match(k);
    if (!res) return;
    // saved before clips had a ?v, and still the same recording: a new label, no download
    if (await cache.match(url)) await cache.delete(k);
    else if ((await hashOf(res.clone())) === wantedHash(url)) {
      await cache.put(url, res);
      await cache.delete(k);
      out.renamed += 1;
    } else if (freeToFetch()) {    // else it waits: playing it or "Finish download" replaces it
      await fetchInto(cache, url);
      out.fetched += 1;
    }
  });
  return out;
}

// ---- lessons that prepare themselves ----

const voices = () => {
  let v = 'f';
  try { v = (JSON.parse(localStorage.getItem('telugu.settings') || 'null') || {}).voice || 'f'; } catch { /* the first voice */ }
  return v === 'f' || v === 'm' ? [v] : ['f', 'm'];
};

async function clipsOf(id) {
  const vs = voices();
  if (id === 'house') {
    const { HOUSE, houseItems } = await import('./phrases.js');
    const us = await Promise.all([...new Set(HOUSE.map(x => x.split('.')[0]))].map(u => content.loadUnit(u)));
    return [...new Set(houseItems(us).flatMap(({ audio: a }) => vs.map(v => a && (a[v] || a.f || a.m))))].filter(Boolean).map(f => content.audioUrl(f));
  }
  const out = new Set();
  const add = a => { for (const v of vs) { const f = a && (a[v] || a.f || a.m); if (f) out.add(content.audioUrl(f)); } };
  if (/\.a\d+$/.test(id)) {
    const L = await content.loadLetters();
    const l = (L.lessons || []).find(x => x.id === id);
    if (!l) return [];
    for (const x of (L.letters || []).filter(x => (l.letters || []).includes(x.id))) { add(x.audio); add(x.example && x.example.audio); }
    for (const s of l.syllables || []) add(s.audio);
  } else {
    const u = await content.loadUnit(id.split('.')[0]);
    const l = (u.lessons || []).find(x => x.id === id);
    if (!l) return [];
    const ids = new Set([...(l.items || []), ...(l.practice || [])]);
    for (const it of u.items || []) if (ids.has(it.id)) {
      add(it.audio); add(it.audio_hyd); add(it.literary && it.literary.audio);
      for (const f of it.forms || []) add(f.audio);
    }
    // the sentences of its pattern card and "change the sentence" steps (S38)
    for (const g of u.patterns || []) if (g.after === id) for (const r of [...(g.pairs || []), ...(g.asks || []).flatMap(x => [x.from, ...x.choices])]) add(r.audio);
  }
  return [...out];
}

async function keep(ids) {
  if (!quiet() || !freeToFetch()) return 0;
  const files = [...new Set((await Promise.all(ids.map(id => clipsOf(id).catch(() => [])))).flat())];
  const have = await savedOf(files);
  const todo = files.filter(f => !have.has(f));
  if (!todo.length) return 0;
  const cache = await caches.open(CACHE);
  await lanes(todo, f => fetchInto(cache, f));
  return todo.length;
}

export const keepLesson = id => keep([id]).catch(() => 0);

/** "At their house"; the next two word lessons and the next letter lesson not done yet, once one lesson is finished. */
export async function prepare() {
  try {
    if (!quiet() || !freeToFetch()) return 0;
    const lessons = ((JSON.parse(localStorage.getItem('telugu.progress') || 'null') || {}).lessons) || {};
    const done = id => !!(lessons[id] && lessons[id].done);
    if (!Object.keys(lessons).some(done)) return await keep(['house']);
    const index = await content.loadIndex();
    const words = (index.units || []).flatMap(u => u.lessons || []).map(l => l.id || l).filter(id => !done(id));
    const letters = (index.units || []).flatMap(u => u.letter_lessons || []).filter(id => !done(id));
    return await keep(['house', ...words.slice(0, 2), ...letters.slice(0, 1)]);
  } catch { return 0; }
}
