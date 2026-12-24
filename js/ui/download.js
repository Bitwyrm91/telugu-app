// ui/download.js: "Download audio (n MB)" for a unit or the letters (SPECS S12 F7).
//
//   downloadRow(id, audio) -> element | null     audio = index.json's {files, bytes}
//
// The page saves the clips straight into the 'telugu-audio' cache (no worker needed); the worker
// serves them from there. The state always comes from cache.keys(). Four at a time, one retry per
// failed file, then "Finish download" with the missing files listed. A clip saved in an older
// recording counts as missing (clips.js). "Remove" deletes every clip of this group.
// A download keeps going if the screen changes; a new row picks it up.

import { h, icon } from '../ex/common.js';
import { CACHE, canSave, savedOf as saved, fetchInto, removeGroup } from '../clips.js';

const jobs = new Map();   // id -> {done, total, subs: Set<fn>, promise}

export function available(audio) {
  return !!(audio && Array.isArray(audio.files) && audio.files.length)
    && canSave();
}

const mb = bytes => `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`;
const name = f => f.split('/').pop().split('?')[0];

function start(id, files) {
  if (jobs.has(id)) return jobs.get(id);
  const job = { done: 0, total: files.length, subs: new Set() };
  const tell = () => job.subs.forEach(fn => fn());
  job.promise = (async () => {
    const cache = await caches.open(CACHE);
    const have = await saved(files);
    job.done = have.size;
    tell();
    const todo = files.filter(f => !have.has(f));
    const missing = [];
    let next = 0;
    const lane = async () => {
      while (next < todo.length) {
        const f = todo[next++];
        let ok = false;
        for (let t = 0; t < 2 && !ok; t++) {
          try { await fetchInto(cache, f); ok = true; } catch { ok = false; }
        }
        if (ok) { job.done += 1; tell(); } else missing.push(f);
      }
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
    return missing;
  })().catch(() => files).finally(() => { jobs.delete(id); });
  jobs.set(id, job);
  job.promise.then(() => tell());
  return job;
}

/** Save a few clips quietly (the five of "At their house"): only where the worker can serve them; never throws. */
export async function keepClips(files) {
  try {
    if (!available({ files }) || !navigator.serviceWorker.controller) return;
    const have = await saved(files);
    if (have.size === files.length) return;
    const cache = await caches.open(CACHE);
    await Promise.all(files.filter(f => !have.has(f)).map(f => fetchInto(cache, f).catch(() => {})));
  } catch { /* no room or no network: the clips still play online */ }
}

/** opts.title: a named row (Settings): the name, the size and one short button. */
export function downloadRow(id, audio, opts = {}) {
  if (!available(audio)) return null;
  const files = audio.files;
  const row = h('div', { class: 'dl', 'data-dl': id, 'data-dl-state': 'idle' });
  const text = h('p', { class: 'dl-text', role: 'status' });
  const actions = h('div', { class: 'dl-actions' });
  const bar = h('progress', { class: 'dl-bar', max: String(files.length), value: '0', 'aria-hidden': 'true' });
  if (opts.title) {
    row.classList.add('dl-named');
    row.append(h('p', { class: 'dl-name' }, h('span', { class: 'dl-title', text: opts.title }), h('span', { class: 'dl-size', text: mb(audio.bytes || 0) })));
  }
  row.append(text, actions);

  const btn = (cls, label, fn) => {
    const b = h('button', { type: 'button', class: `btn ${cls}`, text: label, 'aria-label': opts.title ? `${label}: ${opts.title}` : null });
    b.addEventListener('click', fn);
    return b;
  };
  const get = () => follow(start(id, files));
  const remove = async () => { await removeGroup(files); show('idle'); };

  function show(kind, info = {}) {
    const had = row.contains(document.activeElement);
    draw(kind, info);
    // the pressed button is gone: the focus stays in the row
    if (had && !row.contains(document.activeElement)) {
      const to = actions.querySelector('button') || text;
      if (to === text) text.tabIndex = -1;
      to.focus({ preventScroll: true });
    }
  }

  function draw(kind, info) {
    row.dataset.dlState = kind;
    const extra = row.querySelector('.dl-missing');
    if (extra) extra.remove();
    if (kind === 'idle') {
      text.replaceChildren();
      actions.replaceChildren(btn('btn-secondary dl-get', opts.title ? 'Download' : `Download audio (${mb(audio.bytes || 0)})`, get));
    } else if (kind === 'busy') {
      bar.max = info.total;
      bar.value = info.done;
      text.replaceChildren(h('span', { text: opts.title ? `${info.done} of ${info.total}` : `Downloading audio: ${info.done} of ${info.total}` }));
      actions.replaceChildren(bar);
    } else if (kind === 'done') {
      text.replaceChildren(icon('tick'), h('span', { text: opts.title ? 'Saved' : 'Audio saved for offline use' }));
      actions.replaceChildren(btn('btn-quiet dl-remove', 'Remove', remove));
    } else {
      const m = info.missing;
      text.replaceChildren(icon('info'),
        h('span', { text: opts.title ? `${m.length} of ${files.length} not saved` : `${m.length} of ${files.length} audio files are not saved yet.` }));
      actions.replaceChildren(btn('btn-secondary dl-finish', 'Finish download', get),
        btn('btn-quiet dl-remove', 'Remove', remove));
      const list = h('ul', { class: 'dl-list' });
      for (const f of m.slice(0, 50)) list.append(h('li', { text: name(f) }));
      if (m.length > 50) list.append(h('li', { text: `and ${m.length - 50} more` }));
      row.append(h('details', { class: 'dl-missing' },
        h('summary', { class: 'dl-summary', text: 'Show the missing files' }), list));
    }
  }

  function follow(job) {
    const tick = () => show('busy', job);
    job.subs.add(tick);
    tick();
    job.promise.then((missing) => {
      job.subs.delete(tick);
      if (missing.length) show('missing', { missing });
      else show('done');
    });
  }

  // first state: a running download, or what the cache holds
  show('idle');
  if (jobs.has(id)) follow(jobs.get(id));
  else {
    saved(files).then((have) => {
      if (jobs.has(id)) return;
      if (have.size === files.length) show('done');
      // a few clips kept by "At their house" are not a half-finished download
      else if (have.size * 4 >= files.length) show('missing', { missing: files.filter(f => !have.has(f)) });
    }).catch(() => {});
  }
  return row;
}
