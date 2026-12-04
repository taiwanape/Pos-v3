// 發新版時改 VERSION。只清自己的快取：同網域還有 Pos 與 Pos-v2。
var PREFIX = 'wujie-v3-', VERSION = PREFIX + '10';
var FILES = ['./', 'index.html', 'style.css', 'legacy.js', 'store.js', 'voice.js', 'app.js', 'menu.json', 'assets/hero.jpg', 'assets/icon.png'];
for (var i = 1; i <= 21; i++) {
  var n = (i < 10 ? '0' : '') + i;
  FILES.push('assets/menu/' + n + '.jpg', 'assets/voice/' + n + '.mp3');
}
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) { if (k.indexOf(PREFIX) === 0 && k !== VERSION) return caches['delete'](k); }));
  }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request;
  // Safari 的 <audio> 會發 Range 請求，交給網路處理。
  if (r.method !== 'GET' || r.headers.get('range') || r.url.indexOf(self.registration.scope) !== 0) return;
  e.respondWith(caches.open(VERSION).then(function (c) {
    return c.match(r, { ignoreSearch: true }).then(function (hit) { return hit || fetch(r); });
  }));
});
