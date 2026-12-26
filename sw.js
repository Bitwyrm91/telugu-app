// sw.js: the offline copy (SPECS S12 and S37). Keep it small.
// tools/precache.py rewrites the VERSION line on every build, so each new build is a byte change
// the browser sees. The old worker stays until every file is saved; the next try fetches only the rest.
const VERSION = '9c8c0773543c';
const SHELL = 'telugu-shell-' + VERSION;
const AUDIO = 'telugu-audio';
const STATE = 'telugu-state';   // while installing: how many files there are (pwa.js: "90 of 118")
const BASE = new URL('./', self.location).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const res = await fetch(BASE + 'content/precache.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('precache.json: ' + res.status);
    const list = await res.json();
    if (list.version !== VERSION) throw new Error('half-copied build');
    await (await caches.open(STATE)).put(BASE + 'installing',
      new Response(JSON.stringify({ version: VERSION, total: list.shell.length })));
    const cache = await caches.open(SHELL);
    const have = new Set((await cache.keys()).map((r) => r.url));
    const others = (await caches.keys()).filter((k) => k.startsWith('telugu-shell-') && k !== SHELL);
    const todo = list.shell.filter((p) => !have.has(BASE + p));
    let failed = 0;
    const lane = async () => {
      while (todo.length) {
        const p = todo.shift();
        try { await save(cache, p, list.hash && list.hash[p], others); } catch (err) { failed += 1; }
      }
    };
    await Promise.all([lane(), lane(), lane(), lane(), lane(), lane()]);
    if (failed) throw new Error(failed + ' files missing');
    await caches.delete(STATE);
  })());
});

// One file: from another version's copy when it is the same, else from the network, twice.
async function save(cache, path, want, others) {
  const url = BASE + path;
  for (const k of want ? others : []) {
    const hit = await caches.match(url, { cacheName: k });
    if (hit && await hashOf(hit.clone()) === want) return cache.put(url, hit);
  }
  for (const mode of ['no-cache', 'reload']) {
    const res = await fetch(url, { cache: mode }).catch(() => null);
    if (res && res.ok && (!want || await hashOf(res.clone()) === want)) return cache.put(url, res);
    if (res && res.body) await res.body.cancel();   // else it blocks the next try
  }
  throw new Error(path);
}

async function hashOf(res) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer()));
  return Array.from(d.slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('');
}

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('telugu-shell-') && k !== SHELL) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'skipWaiting') self.skipWaiting();
  else if (d.type === 'version' && e.ports[0]) {
    caches.has(SHELL).then((saved) => e.ports[0].postMessage({ version: VERSION, saved }));
  }
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(BASE)) return;
  const url = new URL(req.url);
  const nav = req.mode === 'navigate';
  let path = (url.origin + url.pathname).slice(BASE.length);
  if (path.startsWith('audio/')) { e.respondWith(audio(req, url, e)); return; }
  if (url.search) {                       // ?nosw=1, ?content=...: always the network
    if (nav) e.respondWith(fetch(req).catch(() => fromShell('index.html', req)));
    return;
  }
  if (nav && (path === '' || path.endsWith('/'))) path += 'index.html';
  e.respondWith(fromShell(path, req));
});

async function fromShell(path, req) {
  const hit = await caches.match(BASE + path, { cacheName: SHELL });
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (err) {
    const page = req.mode === 'navigate' && await caches.match(BASE + 'index.html', { cacheName: SHELL });
    if (page) return page;
    throw err;
  }
}

// A clip's address ends in ?v=<hash of the recording>: a new recording is not found here and is
// fetched. A played clip is kept, its older recording goes.
async function audio(req, url, e) {
  let hit = await caches.match(req.url, { cacheName: AUDIO });
  if (!hit) {
    try {
      const res = await fetch(req);
      if (res.status === 200 && url.search) e.waitUntil(keep(req.url, res.clone()).catch(() => {}));
      return res;
    } catch (err) {
      // offline: the older recording (never for a download)
      hit = req.cache !== 'no-store' && await caches.match(req.url, { cacheName: AUDIO, ignoreSearch: true });
      if (!hit) throw err;
    }
  }
  const range = req.headers.get('range');
  return range ? slice(hit, range) : hit;
}

async function keep(url, res) {
  if (!url.endsWith('?v=' + await hashOf(res.clone()))) return;
  const cache = await caches.open(AUDIO);
  await cache.put(url, res);
  for (const k of await cache.keys(url, { ignoreSearch: true })) if (k.url !== url) await cache.delete(k);
}

// A Range request answered from the saved whole file: 206.
async function slice(res, range) {
  const buf = await res.arrayBuffer();
  const total = buf.byteLength;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  let start = -1, end = -1;
  if (m && m[1]) {
    start = +m[1];
    end = m[2] ? Math.min(+m[2], total - 1) : total - 1;
  } else if (m && m[2]) {
    start = Math.max(0, total - +m[2]);
    end = total - 1;
  }
  if (start < 0 || start > end || start >= total) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
