// @ts-check
/// <reference lib="webworker" />

// the offline worker of the app. scripts/build-worker.mjs puts the list of the built files in place of the marker below
// and writes the result to dist/service-worker.js; the unbuilt template has no list and does nothing.
// a new version installs in the background and waits: only the page asks it to take over (SKIP_WAITING, from the update
// banner), and nothing here claims the open pages, so a running version never changes under the user

const worker = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (globalThis));

/** @typedef {{ url: string, integrity: string, immutable: boolean }} ManifestFile */
/** @typedef {{ version: string, files: ManifestFile[] }} Manifest */
const manifest = /** @type {Manifest | null} */ (/* manifest */ null);

const cachePrefix = "nutriflow-offline-";
const cacheName = manifest === null ? "" : `${cachePrefix}${manifest.version}`;
const shellUrl = "/index.html";
// the server owns these paths: they are never answered from the cache, not even as a page
const serverPaths = /^\/(api|swagger|openapi|health)(\/|$)/;
const listed = new Set(manifest?.files.map(file => file.url));

worker.addEventListener("install", event => {
  if (manifest !== null) event.waitUntil(install());
});

worker.addEventListener("activate", event => {
  if (manifest !== null) event.waitUntil(removeOldCaches());
});

worker.addEventListener("message", event => {
  const data = /** @type {unknown} */ (event.data);
  if (typeof data === "object" && data !== null && "type" in data && data.type === "SKIP_WAITING") void worker.skipWaiting();
});

worker.addEventListener("fetch", event => {
  const response = respond(event.request);
  if (response !== null) event.respondWith(response);
});

async function install() {
  const cache = await caches.open(cacheName);
  // one failed file fails the whole installation: a half-published build must not become a version
  await Promise.all(/** @type {Manifest} */ (manifest).files.map(file => store(cache, file)));
}

/** @param {Cache} cache @param {ManifestFile} file */
async function store(cache, file) {
  if (file.immutable) {
    // a file named by its content never changes under one name, so a copy of the previous version is as good
    const copy = await caches.match(file.url);
    if (copy !== undefined) {
      await cache.put(file.url, copy);
      return;
    }
  }

  // the hash makes a page of an old build, or an error page in its place, fail instead of being cached
  const response = await fetch(new Request(file.url, { integrity: file.integrity, cache: "no-cache" }));
  if (!response.ok) throw new Error(`${file.url}: ${String(response.status)}`);
  // a response that came through a redirect may not answer a navigation, so the verified body is cached as a plain one
  const plain = response.redirected
    ? new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers })
    : response;
  await cache.put(file.url, plain);
}

async function removeOldCaches() {
  // caches are listed in the order they were created. only the older ones may go: a newer version can be installing
  // while this one takes over, and deleting its cache would leave it without files
  const keys = await caches.keys();
  const own = keys.indexOf(cacheName);
  if (own < 0) return;
  await Promise.all(keys.slice(0, own).filter(key => key.startsWith(cachePrefix)).map(key => caches.delete(key)));
}

/** @param {Request} request @returns {Promise<Response> | null} null leaves the request to the network */
function respond(request) {
  if (manifest === null || request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin !== worker.location.origin || serverPaths.test(url.pathname)) return null;
  const isListed = listed.has(url.pathname);
  // every other page of the app is the same single page
  if (!isListed && request.mode !== "navigate") return null;
  const key = isListed ? url.pathname : shellUrl;
  return caches
    .open(cacheName)
    .then(cache => cache.match(key))
    .then(cached => cached ?? fetch(request));
}
