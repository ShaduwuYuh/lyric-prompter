// Lyric Prompter offline worker: keeps the app's own files so it opens with no connection.
// Cache first (instant on set, even on bad signal), then refresh in the background so the next open has updates.
// Bump VERSION when the file list changes.
const VERSION = 'lp-v37';
const CDN = 'lp-cdn';            // the on-device speech library (pinned version), kept across app updates
const FILES = ['./', 'index.html', 'asr-worker.js', 'manifest.webmanifest', 'logos/ksg.png', 'logos/eye.png', 'logos/lp.png', 'logos/burst.png', 'logos/title.webp', 'logos/gotem.webp', 'fonts/KSG2-Bold.ttf', 'fonts/KSG2-ColorBold.ttf', 'fonts/KSG2-Upright.ttf', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== CDN && k !== 'transformers-cache').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const u = new URL(req.url);
  // pinned library files (speech, hand tracking) and the versioned hand-gesture model never change: keep them once, use them offline
  if (req.method === 'GET' && ((u.origin === 'https://cdn.jsdelivr.net' && u.pathname.startsWith('/npm/')) || (u.origin === 'https://storage.googleapis.com' && u.pathname.startsWith('/mediapipe-models/')))) {
    e.respondWith(caches.open(CDN).then(async cache => {
      const hit = await cache.match(req); if (hit) return hit;
      const res = await fetch(req); if (res.ok) cache.put(req, res.clone()); return res;
    }));
    return;
  }
  if (req.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;   // lyric-making talks to the PC live
  // only the app's own page counts as the app; any other page (a tryout, say) is fetched as it is
  if (req.mode === 'navigate' && !/\/(index\.html)?$/.test(u.pathname)) return;
  e.respondWith(caches.open(VERSION).then(async cache => {
    const key = req.mode === 'navigate' ? 'index.html' : req;
    const hit = await cache.match(key, { ignoreSearch: true });
    const fresh = fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok) cache.put(key, res.clone()); return res; }).catch(() => null);
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return (await fresh) || hit || new Response('Offline', { status: 503 });  // testing on the PC: newest first
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || new Response('Offline', { status: 503 });
  }));
});
