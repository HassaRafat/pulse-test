const STATIC_CACHE = 'pulse-static-v2';
const STATIC_ASSETS = [
  './css/style.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon.svg',
  './manifest.webmanifest'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => cache.addAll(STATIC_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== STATIC_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Cache static presentation assets only; never cache HTML pages, auth, or Supabase API responses.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isStaticAsset =
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.webmanifest');
  if (!isStaticAsset) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      const networkFetch = fetch(event.request).then(response => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(STATIC_CACHE).then(cache => cache.put(event.request, clone));
        }
        return response;
      });
      return cached || networkFetch;
    })
  );
});

self.addEventListener('push', event => {
  let payload = {
    title: 'PULSE',
    body: 'You have a new productivity reminder.',
    url: './app.html#notifications',
    tag: 'pulse-reminder'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: payload.tag || 'pulse-reminder',
      data: { url: payload.url || './app.html#notifications' }
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  // Resolve against the SW scope (not the origin) so GitHub Pages project sites keep their /repo/ path.
  const targetUrl = new URL(event.notification.data?.url || './app.html#notifications', self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.includes('app.html') && 'focus' in client) {
          return client.focus().then(() => (client.navigate ? client.navigate(targetUrl) : client));
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
