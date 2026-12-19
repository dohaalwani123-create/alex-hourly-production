/* Alex Apparels · Hourly Production — service worker
   Cache-first shell so the installed app opens and exports offline. */
var VERSION = 'alex-report-v128';

var CORE = [
  './',
  './index.html',
  './style.css?v=128',
  './auth.js?v=128',
  './cloud.js?v=128',
  './firebase-app-compat.js?sdk=10.12.2',
  './firebase-auth-compat.js?sdk=10.12.2',
  './firebase-firestore-compat.js?sdk=10.12.2',
  './app.js?v=128',
  './xlsx.js?v=128',
  './pdf.js?v=128',
  './monthly.js?v=128',
  './ie.js?v=128',
  './manpower-data.js?v=128',
  './manpower.js?v=128',
  './manifest.webmanifest',
  './icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon-180.png',
  './icons/favicon-64.png'
];

/* bigger, only needed when exporting — cached in the background */
var EXTRA = [
  './vendor/pdf-lib.min.js',
  './vendor/fontkit.umd.min.js',
  './fonts/plex-ar-regular.ttf',
  './fonts/plex-ar-bold.ttf'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(CORE.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
      }));
    })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
      .then(function () { warmExtra(); })
  );
});

function warmExtra() {
  caches.open(VERSION).then(function (cache) {
    EXTRA.forEach(function (url) {
      cache.match(url).then(function (hit) {
        if (!hit) cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
      });
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) {
        fetch(req).then(function (res) {
          if (res && res.ok) caches.open(VERSION).then(function (c) { c.put(req, res); });
        }).catch(function () {});
        return hit;
      }
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html');
      });
    })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'warm') warmExtra();
});
