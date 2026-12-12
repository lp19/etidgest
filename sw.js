// Guarda a aplicação (não os dados) para abrir sem rede. Os pedidos /api nunca passam pela cache.
'use strict';
const CACHE = 'etidgest-nuvem-1797102686127';
const FICHEIROS = ['./', './styles.css', './regras.js', './offline.js', './nuvem.js', './app.js', './favicon.png', './manifest.webmanifest', './apple-touch-icon.png', './icon-512.png', './vendor/qrcode.js', './vendor/jsQR.js'].map((u) => new URL(u, self.location).pathname);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHEIROS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('etidgest-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// responde logo com o que está guardado e atualiza em segundo plano (a nova versão entra na abertura seguinte)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FICHEIROS.includes(url.pathname)) return;
  const resposta = caches.open(CACHE).then(async (c) => {
    const guardado = await c.match(url.pathname);
    const rede = fetch(url.pathname, { cache: 'no-cache' }).then(async (r) => { if (r.ok) await c.put(url.pathname, r.clone()); return r; });
    if (!guardado) return rede;
    e.waitUntil(rede.catch(() => {}));
    return guardado;
  });
  e.respondWith(resposta);
});
