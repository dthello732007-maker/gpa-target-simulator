const CACHE_NAME = 'gpa-simulator-v77';
const APP_SHELL = [
  './',
  './config.js',
  './config-utils.js',
  './tokens.css',
  './manifest.webmanifest',
  './icons/dog-icon-180.png',
  './icons/dog-icon-192.png',
  './icons/dog-icon-512.png',
  './icons/favicon-rounded-192.png',
  './icons/icon-rounded-512.png',
  './icons/dog-icon-maskable-192.png',
  './icons/dog-icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(APP_SHELL.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('gpa-simulator-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  const path = new URL(request.url).pathname;
  const isAdmin = path === '/admin' || path === '/admin.html' || path.endsWith('/admin') || path.endsWith('/admin.html');

  event.respondWith((async () => {
    try {
      // Trang quản trị: luôn lấy bản mới từ mạng (bỏ qua HTTP cache), chỉ dùng bản đã lưu khi offline.
      const response = isAdmin ? await fetch(request, { cache: 'no-cache' }) : await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request);
      if (cached) return cached;
      // Không bao giờ trả trang chính thay cho trang quản trị.
      if (request.mode === 'navigate' && !isAdmin) {
        const appShell = await caches.match(new URL('./index.html', self.registration.scope).href);
        if (appShell) return appShell;
      }
      throw error;
    }
  })());
});
