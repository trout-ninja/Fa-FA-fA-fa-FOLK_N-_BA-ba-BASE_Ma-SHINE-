// sw.js: keeps the whole app on the device so it opens with no signal. Your beats are not in here.
const V = '8cb9acdbc479', CORE = 'drums-' + V, TYPE = 'drums-fonts', FONT = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600&display=swap';
const FILES = ['./', 'app.js', 'clip.js', 'fx.js', 'mp3.js', 'synth.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-mask.png', 'top.webp', 'grain.webp', 'wear.webp', 'head.webp', 'bitter.woff', 'manual.html', 'manual.js', 'parts.js', 'guitar.mp3', 'paper.webp', 'porch.wav'];
async function fonts() { const c = await caches.open(TYPE); if (await c.match(FONT)) return; const r = await fetch(FONT); if (!r.ok) return; const css = await r.clone().text(); await Promise.all([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(async m => { const f = await fetch(m[1]); if (f.ok) await c.put(m[1], f); })); await c.put(FONT, r); }
self.addEventListener('install', e => e.waitUntil((async () => { const c = await caches.open(CORE); await Promise.all(FILES.map(async f => { const r = await fetch(new Request(f, { cache: 'reload' })); if (!r.ok) throw Error(f); await c.put(f, r); })); await Promise.race([fonts().catch(() => {}), new Promise(r => setTimeout(r, 8000))]); })()));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('drums-') && k !== CORE && k !== TYPE) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return;
  if (u.origin === location.origin && r.url.startsWith(self.registration.scope)) e.respondWith((async () => { const c = await caches.open(CORE); return (r.mode === 'navigate' && !/\/manual\.html$/.test(u.pathname) ? await c.match('./') : await c.match(r, { ignoreSearch: true })) || fetch(r); })());
  else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') e.respondWith((async () => { const c = await caches.open(TYPE); return await c.match(r.url, { ignoreVary: true }) || fetch(r); })());
});
