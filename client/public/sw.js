/* Krikbuzz Live Service Worker — B2 Offline PWA Scorecard
 * - Versioned shell & public-only scorecard caches
 * - NEVER caches JWTs, Authorization requests, auth endpoints, predictions, chat, Ask, or WS
 * - Safe user-controlled update flow (waits for SKIP_WAITING message)
 */
const CACHE_VERSION = "v2";
const SHELL_CACHE = `krikbuzz-shell-${CACHE_VERSION}`;
const PUBLIC_API_CACHE = `krikbuzz-public-api-${CACHE_VERSION}`;
const ACTIVE_CACHES = new Set([SHELL_CACHE, PUBLIC_API_CACHE]);

const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
];

function isPublicScorecardEndpoint(pathname) {
  // Strictly allow ONLY GET /api/matches and GET /api/matches/:id (no sub-routes!)
  if (pathname === "/api/matches") return true;
  if (/^\/api\/matches\/[A-Za-z0-9_-]+$/.test(pathname)) return true;
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(SHELL_ASSETS).catch(() => {
        // Fallback: ensure core shell entries are cached individually
        return Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url)));
      })
    )
  );
  // Intentionally do NOT call skipWaiting() here so updates activate cleanly on user action.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("krikbuzz-") && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function withOfflineHeader(cachedResponse) {
  const body = await cachedResponse.clone().arrayBuffer();
  const headers = new Headers(cachedResponse.headers);
  headers.set("X-Krikbuzz-Cache", "offline");
  return new Response(body, {
    status: cachedResponse.status,
    statusText: cachedResponse.statusText,
    headers,
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never touch non-GET requests (POST/PUT/DELETE predictions, chat, ask, auth, simulate)
  if (request.method !== "GET") return;

  // Never cache or intercept requests carrying credentials/Authorization headers
  if (request.headers.has("authorization")) return;

  const url = new URL(request.url);

  // Only handle same-origin HTTP(S) traffic; never cache cross-origin opaque responses
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/ws") return;

  // API traffic: ONLY cache explicitly allowlisted public scorecard GET endpoints
  if (url.pathname.startsWith("/api/")) {
    if (!isPublicScorecardEndpoint(url.pathname)) {
      return; // Auth, predictions, chat, ask, health, ai/status, cluster/status bypass SW completely
    }

    event.respondWith(
      fetch(request)
        .then(async (networkResponse) => {
          if (networkResponse.ok && networkResponse.type === "basic") {
            const cache = await caches.open(PUBLIC_API_CACHE);
            await cache.put(request, networkResponse.clone());
          }
          return networkResponse;
        })
        .catch(async () => {
          const cache = await caches.open(PUBLIC_API_CACHE);
          const cached = await cache.match(request);
          if (cached) {
            return withOfflineHeader(cached);
          }
          return new Response(
            JSON.stringify({
              error: "You are offline and no cached public scorecard is available yet.",
              offline: true,
            }),
            {
              status: 503,
              headers: { "Content-Type": "application/json", "X-Krikbuzz-Cache": "miss" },
            }
          );
        })
    );
    return;
  }

  // SPA navigation: network-first so new hashed builds load cleanly; cached shell when offline
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (networkResponse) => {
          if (networkResponse.ok && networkResponse.type === "basic") {
            const cache = await caches.open(SHELL_CACHE);
            await cache.put("/index.html", networkResponse.clone());
          }
          return networkResponse;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match("/index.html")) ||
            (await cache.match("/")) ||
            new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })
          );
        })
    );
    return;
  }

  // Hashed Vite assets (/assets/*): cache-first (immutable filenames)
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkResponse = await fetch(request);
        if (networkResponse.ok && networkResponse.type === "basic") {
          await cache.put(request, networkResponse.clone());
        }
        return networkResponse;
      })
    );
    return;
  }

  // Public static assets (icons, manifest): stale-while-revalidate
  if (url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest") {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res.ok && res.type === "basic") {
              cache.put(request, res.clone());
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
  }
});

// === B1: Wicket Web Push & Notification Click Handlers ===
self.addEventListener("push", (event) => {
  let payload = {
    title: "WICKET! Krikbuzz Live",
    body: "A wicket just fell in the demo match.",
    tag: "krikbuzz-wicket",
    url: "/",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text.slice(0, 220);
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: payload.tag || "krikbuzz-wicket",
      renotify: false,
      data: {
        url: typeof payload.url === "string" && payload.url.startsWith("/") ? payload.url : "/",
        matchId: payload.matchId || "demo",
        seq: payload.seq || null,
      },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    event.notification.data?.url && String(event.notification.data.url).startsWith("/")
      ? event.notification.data.url
      : "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
