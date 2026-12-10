/* SAMS service worker: caches the app shell so it opens fast; data always comes live from the server. */
const CACHE = "sams-v2";
const SHELL = ["./", "index.html", "student.html", "css/app.css", "js/config.js", "js/common.js", "js/teacher.js", "js/student.js",
  "parent.html", "js/parent.js", "js/vendor/supabase.js", "js/vendor/qrcode.js", "js/vendor/html5-qrcode.min.js", "icons/sams-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;           // API calls go straight to Supabase
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request)));                                           // network first, cache if offline
});
self.addEventListener("notificationclick", (e) => { e.notification.close(); e.waitUntil(clients.openWindow((e.notification.data && e.notification.data.url) || "student.html")); });
