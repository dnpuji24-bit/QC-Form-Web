// Retire the previous root-scoped app without affecting the /react/ worker.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all([
      caches.delete('qc-form-v49-1'),
      caches.delete('qc-form-cache-v2'),
    ])
    await self.registration.unregister()
  })())
})
