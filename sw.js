// Service worker : permet d'installer LAVRAISAP comme une application et d'ouvrir le site sans réseau.
// Les fichiers du site sont servis « réseau d'abord » : chaque mise à jour du site est visible tout de suite,
// la copie locale ne sert que hors connexion. Les échanges avec Supabase et Stripe ne passent jamais par ce cache.
const CACHE = "lavraisap-v1";
const SHELL = [
  "./", "index.html", "css/style.css", "js/app.js", "js/config.js", "js/vendor/supabase-js.mjs",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/favicon-32.png",
  "mentions-legales.html", "cgu.html", "confidentialite.html",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return; // Supabase, Stripe, photos : réseau direct
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    } catch {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      if (req.mode === "navigate") return (await caches.match("index.html")) ?? Response.error();
      return Response.error();
    }
  })());
});
