// MycoQR service worker: lets the app open with no signal. Network first, cached copy as fallback.
var CACHE = 'mycoqr-v24';
var SHELL = ['./', 'index.html', 'app.js', 'guide.js', 'defaults.js', 'labels.html', 'print.html', 'labelkit.js', 'labelkit.css', 'app.css', 'vendor/jsQR.js', 'vendor/qrcode.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png', 'fonts/poppins-400.ttf', 'fonts/poppins-500.ttf', 'fonts/poppins-700.ttf'];

// Cloudflare Pages answers index.html and labels.html with a redirect (to / and /labels), and a page must not be opened from
// a redirected copy. So every copy is stored clean, under the address asked for and under the one it ended at.
function keep(c, req, res) {
  return res.blob().then(function (b) {
    var h = new Headers(res.headers);
    h.delete('content-encoding'); h.delete('content-length');   // the stored body is already unpacked
    var clean = new Response(b, { status: res.status, statusText: res.statusText, headers: h });
    return Promise.all([c.put(req, clean.clone()), res.redirected && res.url ? c.put(res.url, clean) : null]);
  });
}
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) {
      return fetch(u, { cache: 'no-cache' }).then(function (res) {
        if (!res.ok) throw new Error(u + ': ' + res.status);
        return keep(c, u, res);
      });
    }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  function cached() { return caches.match(req, { ignoreSearch: true }); }
  e.respondWith(
    // no-cache = always check with the server, so a page never pairs with an older script
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res.type === 'opaqueredirect') return res;   // a page load being redirected: the browser follows it
      if (res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { return keep(c, req, copy); }).catch(function () {});
        return res;
      }
      // the server answered with an error (the site down or gone): the copy on the phone, if there is one
      return cached().then(function (m) { return m || res; });
    }).catch(cached)
  );
});
