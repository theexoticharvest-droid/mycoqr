// MycoQR service worker: lets the app open with no signal. Network first, cached copy as fallback.
var CACHE = 'mycoqr-v21';
var SHELL = ['./', 'index.html', 'app.js', 'guide.js', 'defaults.js', 'labels.html', 'print.html', 'labelkit.js', 'labelkit.css', 'app.css', 'vendor/jsQR.js', 'vendor/qrcode.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png', 'fonts/poppins-400.ttf', 'fonts/poppins-500.ttf', 'fonts/poppins-700.ttf'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // no-cache = always check with the server, so a page never pairs with an older script
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
      return res;
    }).catch(function () { return caches.match(req, { ignoreSearch: true }); })
  );
});
