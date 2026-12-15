// sw.js: the offline copy (SPECS S12 F7). No imports; keep it small.
// tools/precache.py rewrites the VERSION line on every build, so each new build is a byte change
// the browser sees. Install fails (the old worker stays in control) if any shell file is missing.
const VERSION = '889197bd68d7';
const SHELL = 'telugu-shell-' + VERSION;
const AUDIO = 'telugu-audio';
const BASE = new URL('./', self.location).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const res = await fetch(BASE + 'content/precache.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('precache.json: ' + res.status);
    const list = await res.json();
    if (list.version !== VERSION) throw new Error('half-copied build');
    const cache = await caches.open(SHELL);
    try {
      await cache.addAll(list.shell.map((p) => new Request(BASE + p, { cache: 'reload' })));
    } catch (err) {
      await caches.delete(SHELL);
      throw err;
    }
  })());
});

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
  if (url.search) {                       // ?nosw=1, ?content=...: always the network
    if (nav) e.respondWith(fetch(req).catch(() => fromShell('index.html', req)));
    return;
  }
  let path = url.href.slice(BASE.length).split('#')[0];
  if (nav && (path === '' || path.endsWith('/'))) path += 'index.html';
  e.respondWith(path.startsWith('audio/') ? audio(req) : fromShell(path, req));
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

async function audio(req) {
  const hit = await caches.match(req.url, { cacheName: AUDIO });
  if (!hit) return fetch(req);
  const range = req.headers.get('range');
  return range ? slice(hit, range) : hit;
}

// A Range request answered from the saved whole file: 206 with the asked-for bytes.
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
