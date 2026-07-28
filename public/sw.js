self.addEventListener('install', e => {
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', e => {
  e.respondWith(fetch(e.request).catch(() => {
    return new Response('离线状态，请连接网络后重试', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }));
});
