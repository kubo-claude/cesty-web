// Service worker: appka i zašifrovaná data offline.
// Appka: z mezipaměti a na pozadí aktualizovat. data.bin a key.json: nejdřív síť, offline z mezipaměti.
// Cesty jsou relativní k místu workeru (appka běží pod /cesty-web/). Verzi cache doplní build.
const CACHE = "cesty-397e2cb9b9";
const BASE = new URL("./", self.location).pathname;
const SHELL = ["", "index.html", "app.css", "app.js", "crypto.js", "ics.js", "manifest.webmanifest", "icons/icon.svg", "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "key.json", "data.bin"];
const NETWORK_FIRST = new Set(["data.bin", "key.json"]);

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      for (const u of SHELL) {
        try {
          const r = await fetch(BASE + u, { cache: "no-cache" });
          if (cacheable(r)) await c.put(BASE + u, r);
        } catch {}
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("cesty-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheable(r) {
  return r && r.ok && r.type === "basic" && !r.redirected;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  const rel = url.pathname.slice(BASE.length);
  const key = req.mode === "navigate" ? BASE : url.pathname;

  if (NETWORK_FIRST.has(rel)) {
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        try {
          const r = await fetch(req, { cache: "no-cache" });
          if (cacheable(r)) await c.put(key, r.clone());
          return r;
        } catch {
          return (await c.match(key)) || Response.error();
        }
      })
    );
    return;
  }

  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(key);
      const net = fetch(req)
        .then((r) => {
          if (cacheable(r)) c.put(key, r.clone());
          return r;
        })
        .catch(() => null);
      if (hit) {
        e.waitUntil(net);
        return hit;
      }
      return (await net) || new Response("Offline", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
    })
  );
});
