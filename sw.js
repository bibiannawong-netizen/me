// ME — service worker: keeps the app's own files on the device so it opens
// instantly and works offline for viewing. Your data is never stored here.
// Bump VERSION whenever any app file changes, so devices pick up the update.
const VERSION = 'me-0.9.0';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './app.css',
  './main.js', './config.js', './session.js', './api.js', './store.js', './ui.js',
  './signin.js', './home.js', './placeholders.js', './more.js', './notes.js', './lists.js', './markdown.js',
  './dates.js', './tasks.js', './projects.js', './ideas.js', './calendar.js', './reminders.js', './notify.js', './food.js', './foodutil.js', './ingredients.js', './grocery.js', './fridge.js', './recipes.js', './mealplan.js', './foodlogic.js', './foodloop.js', './backups.js', './share.js', './cook.js',
  './icon-192.png', './apple-touch-icon.png',
  './fridge.html', './fridge.webmanifest', './fridge-icon-192.png', './fridge-apple-touch-icon.png'
];
const FONTS = 'me-fonts';

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's own short-term cache, so an update never stores old files.
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== FONTS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;                       // API calls are POSTs: always go to the network
  const url = new URL(req.url);

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== location.origin) return;

  // App files: serve from the device instantly, refresh in the background.
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const r = await net;
    return r || (req.mode === 'navigate' ? c.match('./index.html') : Response.error());
  }));
});
