const SCOPE = self.registration.scope;
const PREFIX = 'family-hub-shell:' + SCOPE;
const CACHE = PREFIX + 'v6';
const SHELL = [
  './', './index.html', './app.css', './app.mjs', './model.mjs', './api.mjs', './github.mjs', './strings.mjs',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/maskable-512.png', './icons/apple-touch.png'
];
const urls = new Set(SHELL.map(path => new URL(path, SCOPE).href));
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !urls.has(request.url) || request.headers.has('Authorization')) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(request.url) || Response.error();
  }));
});

const pushCopy = {
  en: {
    test: 'Notifications are working on this device.',
    request: 'ChatGPT updated a request. Open Family Hub to see the response.',
    reminder: 'A reminder is due. Open Family Hub for details.',
    activo: 'A booking window is open. Open Family Hub for details.',
    both: 'You have new planner updates. Open Family Hub for details.'
  },
  es: {
    test: 'Las notificaciones funcionan en este dispositivo.',
    request: 'ChatGPT actualizó una solicitud. Abre Family Hub para ver la respuesta.',
    reminder: 'Tienes un recordatorio. Abre Family Hub para ver los detalles.',
    activo: 'Ya abrió una ventana de reserva. Abre Family Hub para ver los detalles.',
    both: 'Tienes novedades. Abre Family Hub para ver los detalles.'
  }
};

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* Show the generic message. */ }
  const kinds = Array.isArray(payload.kinds) ? payload.kinds : [];
  const kind = kinds.length === 1 && Object.hasOwn(pushCopy.en, kinds[0]) ? kinds[0] : 'both';
  const copies = pushCopy[payload.language === 'es' ? 'es' : 'en'];
  const tag = typeof payload.tag === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(payload.tag) ? payload.tag : 'family-hub';
  event.waitUntil(self.registration.showNotification('Family Hub', {
    body: copies[kind], tag, icon: new URL('./icons/icon-192.png', SCOPE).href,
    data: { route: kinds.includes('activo') ? 'activo' : null }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(SCOPE));
    const route = event.notification.data?.route === 'activo' ? 'activo' : null;
    if (existing) {
      await existing.focus();
      if (route) existing.postMessage({ route });
    } else await self.clients.openWindow(SCOPE + (route ? '#activo' : ''));
  })());
});
