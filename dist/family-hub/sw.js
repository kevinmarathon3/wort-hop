const SCOPE = self.registration.scope;
const PREFIX = 'family-hub-shell:' + SCOPE;
const CACHE = PREFIX + 'v4';
const SHELL = [
  './', './index.html', './app.css', './app.mjs', './model.mjs', './api.mjs', './github.mjs', './strings.mjs',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/maskable-512.png', './icons/apple-touch.png'
];
const urls = new Set(SHELL.map(path => new URL(path, SCOPE).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key))
  )));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !urls.has(request.url) || request.headers.has('Authorization')) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(request.url) || Response.error();
  }));
});
