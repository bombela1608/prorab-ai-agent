// Service worker of the specialist's pages (MVP-F8). It keeps the pages under /t/{slug}/work, and only these, for use
// without a connection: a page that was open on this phone in the last 24 hours opens again from here. Data that
// waits to be sent is in IndexedDB, not here. Signing out deletes the kept pages (src/ui/data/offline-store.ts).

/** The name of the kept pages, as PAGE_CACHE in src/ui/data/offline-store.ts. */
const CACHE = "prorab-work-pages";
/** A kept page older than this is not shown: the story allows 24 hours. */
const KEPT_MS = 24 * 60 * 60 * 1000;
const SAVED_AT = "x-saved-at";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** The path of the scope, such as /t/alpha/work: pages and their data under it are kept. */
const scopePath = () => new URL(self.registration.scope).pathname.replace(/\/$/, "");

async function keep(request, response) {
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT, String(Date.now()));
  const body = await response.clone().blob();
  const cache = await caches.open(CACHE);
  await cache.put(request, new Response(body, { status: response.status, statusText: response.statusText, headers }));
}

async function kept(request) {
  const cache = await caches.open(CACHE);
  const response = await cache.match(request, { ignoreVary: true });
  if (!response || Date.now() - Number(response.headers.get(SAVED_AT) ?? 0) > KEPT_MS) return undefined;
  return response;
}

/** The page from the network, kept for later; without a connection the kept one. */
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) await keep(request, response);
    return response;
  } catch (error) {
    const response = await kept(request);
    if (response) return response;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The scripts and styles of the kept pages. Network first, as in development their names stay when they change.
  if (url.pathname.startsWith("/_next/static/")) return event.respondWith(networkFirst(request));
  const scope = scopePath();
  if (url.pathname === scope || url.pathname.startsWith(`${scope}/`)) event.respondWith(networkFirst(request));
});
