// Offline: keeps the app's own files in a cache and serves them without the network.
// Bump VERSION on every release so phones pick up the new files.
// Data never goes through here: entries live in IndexedDB on the phone.
const VERSION = 'leo-1.16-1';
const FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'js/theme.js', 'js/icons.js', 'js/app.js', 'js/calc.js', 'js/store.js', 'js/views.js', 'js/sheets.js', 'js/backup.js', 'js/backupui.js',
  'js/growth.js', 'js/growth-calc.js', 'js/who-lms.js', 'js/spitup.js', 'js/spitup-calc.js', 'js/stats.js', 'js/stats-calc.js', 'js/when.js', 'js/medical.js', 'js/medical-calc.js', 'js/docs.js', 'js/ai.js', 'js/ai-calc.js', 'js/rec.js', 'js/rec-calc.js', 'js/care.js', 'js/care-calc.js',
  'js/family.js', 'js/family-calc.js', 'js/activity.js', 'js/activity-calc.js', 'js/insights.js', 'js/insights-calc.js',
  'js/sync.js', 'js/sync-core.js', 'js/syncui.js', 'js/config.js', 'js/words.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only the app's own files. Anything else is not touched.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
