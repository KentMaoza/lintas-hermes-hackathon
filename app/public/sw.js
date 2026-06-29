// Minimal PWA service worker (M0). Makes the app installable; deliberately does
// NOT cache responses — offline shell + GPS buffering land in a later milestone.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {
  // network passthrough; the browser handles the request normally
});
