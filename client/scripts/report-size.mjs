// size of the built client as the browser downloads it: every file of dist raw, gzip and brotli (quality 11, as
// MapStaticAssets precompresses at publish). the goal of the mvp is under 500 kb brotli for the first load
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const root = new URL("../dist/", import.meta.url);
const rootPath = root.pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** @param {string} directory @returns {string[]} */
function files(directory) {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const kb = (/** @type {number} */ bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const rows = files(rootPath).map(path => {
  const content = readFileSync(path);
  return {
    file: relative(rootPath, path).replaceAll("\\", "/"),
    raw: content.length,
    gzip: gzipSync(content, { level: 9 }).length,
    brotli: brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
});

rows.sort((a, b) => b.brotli - a.brotli);
for (const row of rows) console.log(`${row.file.padEnd(48)} ${kb(row.raw).padStart(10)} ${kb(row.gzip).padStart(10)} ${kb(row.brotli).padStart(10)}`);

// the first screen needs index.html and the scripts and styles it links (vite links static chunks there too); icons and
// the manifest are fetched for installing, chunks imported on demand, like the barcode reader, when they are used
const html = readFileSync(join(rootPath, "index.html"), "utf8");
const linked = new Set([...html.matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)].map(match => match[1]));
const firstLoad = rows.filter(row => row.file === "index.html" || linked.has(row.file));
const lazy = rows.filter(row => /\.(js|css|wasm)$/.test(row.file) && !linked.has(row.file));
const sum = (/** @type {typeof rows} */ list, /** @type {"raw" | "gzip" | "brotli"} */ key) => list.reduce((total, row) => total + row[key], 0);
console.log(`${"first load: html, js, css".padEnd(48)} ${kb(sum(firstLoad, "raw")).padStart(10)} ${kb(sum(firstLoad, "gzip")).padStart(10)} ${kb(sum(firstLoad, "brotli")).padStart(10)}`);
console.log(`${"on demand: js, css, wasm".padEnd(48)} ${kb(sum(lazy, "raw")).padStart(10)} ${kb(sum(lazy, "gzip")).padStart(10)} ${kb(sum(lazy, "brotli")).padStart(10)}`);
console.log(`${"all files".padEnd(48)} ${kb(sum(rows, "raw")).padStart(10)} ${kb(sum(rows, "gzip")).padStart(10)} ${kb(sum(rows, "brotli")).padStart(10)}`);
