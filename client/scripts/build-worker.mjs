// writes dist/service-worker.js: the worker template with the list of the built files, each with its hash. runs after
// vite build. the version of the worker is the hash of that list, so any changed file changes the worker byte for byte,
// which is what makes the browser look for the update
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const workerName = "service-worker.js";
const marker = "/* manifest */ null";

/** @param {string} directory @returns {string[]} */
function files(directory) {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/**
 * every file of the build except the worker itself. files under assets/ carry the hash of their content in the name
 * (vite), so the worker may reuse a copy of an older version instead of loading them again
 * @param {string} root
 * @returns {{ version: string, files: { url: string, integrity: string, immutable: boolean }[] }}
 */
export function buildManifest(root) {
  const list = files(root)
    .map(path => relative(root, path).replaceAll("\\", "/"))
    .filter(path => path !== workerName)
    .sort()
    .map(path => ({
      url: `/${path}`,
      integrity: `sha256-${createHash("sha256").update(readFileSync(join(root, path))).digest("base64")}`,
      immutable: path.startsWith("assets/"),
    }));
  if (!list.some(file => file.url === "/index.html")) throw new Error("The build has no index.html.");
  const version = createHash("sha256")
    .update(list.map(file => `${file.url} ${file.integrity}`).join("\n"))
    .digest("hex")
    .slice(0, 16);
  return { version, files: list };
}

/** @param {string} template @param {object} manifest */
export function renderWorker(template, manifest) {
  if (template.split(marker).length !== 2) throw new Error(`The worker template needs exactly one "${marker}".`);
  return template.replace(marker, () => JSON.stringify(manifest));
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("../dist/", import.meta.url));
  const template = readFileSync(new URL("../worker/service-worker.js", import.meta.url), "utf8");
  const manifest = buildManifest(root);
  writeFileSync(join(root, workerName), renderWorker(template, manifest));
  console.log(`service worker ${manifest.version}: ${String(manifest.files.length)} files`);
}
