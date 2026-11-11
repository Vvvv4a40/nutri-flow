// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, test } from "vitest";
import { buildManifest, renderWorker } from "../../scripts/build-worker.mjs";
import template from "../../worker/service-worker.js?raw";

const origin = "https://app.test";

type Manifest = ReturnType<typeof buildManifest>;
type Listener = (event: unknown) => void;

const sha = (body: string) => `sha256-${createHash("sha256").update(body).digest("base64")}`;

// a site of the given files, as the server has them
function site(files: Record<string, string>) {
  return new Map(Object.entries(files));
}

function manifestOf(files: Map<string, string>, version = "v1"): Manifest {
  return {
    version,
    files: [...files].map(([url, body]) => ({ url, integrity: sha(body), immutable: url.startsWith("/assets/") })),
  };
}

// the cache storage of a browser: match looks through every cache, the oldest first
function cacheStorage(stores = new Map<string, Map<string, Response>>()) {
  const keyOf = (request: string | { url: string }) => new URL(typeof request === "string" ? request : request.url, origin).pathname;
  return {
    stores,
    open: (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return Promise.resolve({
        put: (request: string | { url: string }, response: Response) => {
          store.set(keyOf(request), response);
          return Promise.resolve();
        },
        match: (request: string | { url: string }) => Promise.resolve(store.get(keyOf(request))?.clone()),
      });
    },
    match: (request: string | { url: string }) => {
      for (const store of stores.values()) {
        const hit = store.get(keyOf(request));
        if (hit !== undefined) return Promise.resolve(hit.clone());
      }
      return Promise.resolve(undefined);
    },
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
  };
}

class FakeRequest {
  readonly url: string;
  readonly integrity: string | undefined;
  constructor(url: string, init: { integrity?: string } = {}) {
    this.url = new URL(url, origin).href;
    this.integrity = init.integrity;
  }
}

// runs the worker script under a fake worker scope; the server answers from `server`
function startWorker(
  workerSource: string,
  { server, caches = cacheStorage() }: { server: Map<string, string>; caches?: ReturnType<typeof cacheStorage> },
) {
  const listeners = new Map<string, Listener>();
  const requested: string[] = [];
  const scope = {
    skipped: 0,
    skipWaiting: () => {
      scope.skipped++;
      return Promise.resolve();
    },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    URL,
    location: new URL(origin),
    caches,
    Request: FakeRequest,
    Response,
    fetch: (request: FakeRequest | { url: string; integrity?: string }) => {
      const path = new URL(request.url).pathname;
      requested.push(path);
      const body = server.get(path);
      if (body === undefined) return Promise.resolve(new Response("missing", { status: 404 }));
      // the browser refuses a body that does not match the integrity of the request
      if (request.integrity !== undefined && request.integrity !== sha(body)) return Promise.reject(new TypeError("integrity"));
      return Promise.resolve(new Response(body));
    },
  };
  vm.runInNewContext(workerSource, scope);

  const lifecycle = async (type: "install" | "activate") => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({ waitUntil: (promise: Promise<unknown>) => (pending = promise) });
    await pending;
  };

  const fetchEvent = (request: { method?: string; url: string; mode?: string }) => {
    let answer: Promise<Response> | null = null;
    listeners.get("fetch")?.({
      request: { method: "GET", mode: "no-cors", ...request },
      respondWith: (promise: Promise<Response>) => (answer = promise),
    });
    return answer as Promise<Response> | null;
  };

  return { scope, listeners, requested, caches, install: () => lifecycle("install"), activate: () => lifecycle("activate"), fetchEvent };
}

const pages = () =>
  site({
    "/index.html": "<html>shell</html>",
    "/manifest.webmanifest": "{}",
    "/assets/index-aaa.js": "app();",
    "/assets/reader-bbb.wasm": "wasm",
  });

const build = (files: Map<string, string>, version = "v1") => renderWorker(template, manifestOf(files, version));
const text = async (answer: Promise<Response> | null) => (await answer)?.text();

describe("the worker", () => {
  test("installing stores every file of the build under the version of the worker", async () => {
    const files = pages();
    const worker = startWorker(build(files), { server: files });

    await worker.install();

    expect([...worker.caches.stores.keys()]).toEqual(["nutriflow-offline-v1"]);
    expect([...(worker.caches.stores.get("nutriflow-offline-v1")?.keys() ?? [])].sort()).toEqual([...files.keys()].sort());
  });

  test("a file that differs from the build fails the installation, so a half published build never becomes a version", async () => {
    const files = pages();
    const server = new Map(files).set("/assets/index-aaa.js", "other();");
    const worker = startWorker(build(files), { server });

    await expect(worker.install()).rejects.toThrow("integrity");
  });

  test("a missing file fails the installation", async () => {
    const files = pages();
    const server = new Map(files);
    server.delete("/manifest.webmanifest");
    const worker = startWorker(build(files), { server });

    await expect(worker.install()).rejects.toThrow("404");
  });

  test("a file named by its content is copied from the previous version, the others are loaded again", async () => {
    const files = pages();
    const caches = cacheStorage();
    await startWorker(build(files, "v1"), { server: files, caches }).install();

    const next = new Map(files).set("/index.html", "<html>new shell</html>");
    const worker = startWorker(build(next, "v2"), { server: next, caches });
    await worker.install();

    expect(worker.requested.sort()).toEqual(["/index.html", "/manifest.webmanifest"]);
    expect(await caches.stores.get("nutriflow-offline-v2")?.get("/assets/reader-bbb.wasm")?.text()).toBe("wasm");
  });

  test("activating removes the caches of older versions and leaves the others alone", async () => {
    const files = pages();
    const caches = cacheStorage();
    await startWorker(build(files, "v1"), { server: files, caches }).install();
    await caches.open("something-else");
    const worker = startWorker(build(files, "v2"), { server: files, caches });
    await worker.install();

    await worker.activate();

    expect([...caches.stores.keys()].sort()).toEqual(["nutriflow-offline-v2", "something-else"]);
  });

  test("activating keeps the cache of a newer version that is still installing", async () => {
    const files = pages();
    const caches = cacheStorage();
    await startWorker(build(files, "v1"), { server: files, caches }).install();
    const second = startWorker(build(files, "v2"), { server: files, caches });
    await second.install();
    await startWorker(build(files, "v3"), { server: files, caches }).install();

    await second.activate();

    expect([...caches.stores.keys()]).toEqual(["nutriflow-offline-v2", "nutriflow-offline-v3"]);
  });

  test("a file that came through a redirect is cached as a plain response", async () => {
    const files = pages();
    const worker = startWorker(build(files), { server: files });
    const fetchOnce = worker.scope.fetch;
    worker.scope.fetch = (request: Parameters<typeof fetchOnce>[0]) =>
      fetchOnce(request).then(response => Object.defineProperty(response, "redirected", { value: true }));

    await worker.install();

    const cached = worker.caches.stores.get("nutriflow-offline-v1")?.get("/index.html");
    expect(cached?.redirected).toBe(false);
    expect(await cached?.text()).toBe("<html>shell</html>");
  });

  test("a new worker waits until the page asks it to take over", () => {
    const worker = startWorker(build(pages()), { server: pages() });

    worker.listeners.get("message")?.({ data: { type: "other" } });
    worker.listeners.get("message")?.({ data: null });
    expect(worker.scope.skipped).toBe(0);

    worker.listeners.get("message")?.({ data: { type: "SKIP_WAITING" } });
    expect(worker.scope.skipped).toBe(1);
    expect(template).not.toContain("clients.claim");
  });

  describe("requests", () => {
    const run = async () => {
      const files = pages();
      const worker = startWorker(build(files), { server: files });
      await worker.install();
      worker.requested.length = 0;
      return worker;
    };

    test("a listed file comes from the cache without the network", async () => {
      const worker = await run();

      expect(await text(worker.fetchEvent({ url: `${origin}/assets/index-aaa.js` }))).toBe("app();");
      expect(worker.requested).toEqual([]);
    });

    test("every page of the app is the cached shell, with or without a query", async () => {
      const worker = await run();

      for (const path of ["/", "/?showcase", "/index.html", "/anything/else"]) {
        expect(await text(worker.fetchEvent({ url: `${origin}${path}`, mode: "navigate" }))).toBe("<html>shell</html>");
      }
      expect(worker.requested).toEqual([]);
    });

    test("the server keeps its own paths: the api is never cached, not even as a page", async () => {
      const worker = await run();

      expect(worker.fetchEvent({ url: `${origin}/api/daily-progress/2026-11-11` })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/api/capabilities`, mode: "navigate" })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/swagger`, mode: "navigate" })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/health/ready`, mode: "navigate" })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/openapi/v1.json`, mode: "navigate" })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/apiary`, mode: "navigate" })).not.toBeNull();
    });

    test("writes, other sites and unknown files go to the network", async () => {
      const worker = await run();

      expect(worker.fetchEvent({ method: "POST", url: `${origin}/assets/index-aaa.js` })).toBeNull();
      expect(worker.fetchEvent({ url: "https://other.test/assets/index-aaa.js" })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/assets/unknown.js` })).toBeNull();
      expect(worker.fetchEvent({ url: `${origin}/service-worker.js` })).toBeNull();
    });

    test("a listed file missing from the cache falls back to the network", async () => {
      const worker = await run();
      worker.caches.stores.get("nutriflow-offline-v1")?.delete("/assets/index-aaa.js");

      expect(await text(worker.fetchEvent({ url: `${origin}/assets/index-aaa.js` }))).toBe("app();");
      expect(worker.requested).toEqual(["/assets/index-aaa.js"]);
    });
  });

  test("the template without a build does nothing", async () => {
    const worker = startWorker(template, { server: pages() });

    await worker.install();
    await worker.activate();

    expect(worker.caches.stores.size).toBe(0);
    expect(worker.fetchEvent({ url: `${origin}/`, mode: "navigate" })).toBeNull();
  });
});

describe("the build of the worker", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  function dist(files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), "nutriflow-dist-"));
    folders.push(root);
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), body);
    }
    return root;
  }

  const files = { "index.html": "<html></html>", "assets/app-1.js": "a", "assets/app-1.css": "c", "icons/icon-192.png": "png", "manifest.webmanifest": "{}" };

  test("lists every file with its hash, marks the files named by their content and skips the worker itself", () => {
    const manifest = buildManifest(dist({ ...files, "service-worker.js": "old" }));

    expect(manifest.files.map(file => file.url)).toEqual([
      "/assets/app-1.css",
      "/assets/app-1.js",
      "/icons/icon-192.png",
      "/index.html",
      "/manifest.webmanifest",
    ]);
    expect(manifest.files.find(file => file.url === "/assets/app-1.js")).toEqual({ url: "/assets/app-1.js", integrity: sha("a"), immutable: true });
    expect(manifest.files.find(file => file.url === "/index.html")?.immutable).toBe(false);
  });

  test("the version follows the content: the same build gives the same version, any changed file a new one", () => {
    const first = buildManifest(dist(files)).version;

    expect(buildManifest(dist(files)).version).toBe(first);
    expect(buildManifest(dist({ ...files, "index.html": "<html>changed</html>" })).version).not.toBe(first);
    expect(buildManifest(dist({ ...files, "icons/icon-192.png": "other" })).version).not.toBe(first);
  });

  test("a build without the page is an error", () => {
    expect(() => buildManifest(dist({ "assets/app-1.js": "a" }))).toThrow("index.html");
  });

  test("the list replaces the marker once, and the worker is different for a different build", () => {
    const manifest = buildManifest(dist(files));
    const worker = renderWorker(template, manifest);

    expect(worker).toContain(JSON.stringify(manifest));
    expect(worker).not.toContain("/* manifest */ null");
    expect(renderWorker(template, { ...manifest, version: "other" })).not.toBe(worker);
  });

  test("a template without the marker, or with it twice, is refused", () => {
    expect(() => renderWorker("const manifest = null;", {})).toThrow("exactly one");
    expect(() => renderWorker("/* manifest */ null /* manifest */ null", {})).toThrow("exactly one");
  });
});
