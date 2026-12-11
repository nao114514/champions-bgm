/* バージョンを上げるときは、この VERSION と config.js の APP_VERSION を必ず同じ値にする。
   sw.js 自体の中身が変わらないと、端末が更新を検知できないため、ここにも書いておく。 */
var VERSION = "0.6.0";
var CACHE = "champions-bgm-" + VERSION;
var FILES = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "db.js",
  "backup.js",
  "config.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(FILES.map(function (f) {
        return c.add(new Request(f, { cache: "reload" }));
      }));
    })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf("champions-bgm-") === 0 && k !== CACHE;
      }).map(function (k) { return caches.delete(k); }));
    })
  );
});

self.addEventListener("message", function (e) {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(req).catch(function () {
        if (req.mode === "navigate") return caches.match("index.html");
        return Response.error();
      });
    })
  );
});
