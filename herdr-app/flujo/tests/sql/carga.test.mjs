// T44 (S18, S31): the SQL window opens at once with a loading line; the first open of a project (no cache entry yet) says it
// is a one-time full read, later opens show the cached result first (scancache.js). Pure: mods/flujo-sql/sql/carga.js.
// Run:  node --test flujo/tests/sql/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "flujo-sql");
const C = await import(pathToFileURL(path.join(mod, "sql", "carga.js")).href);
const main = (await fs.readFile(path.join(mod, "main.js"), "utf8")).replace(/\/\/.*$/gm, "");

test("loadingNote: cache lookup, first read without cache, and pass-through of the in-host progress", () => {
  assert.equal(C.loadingNote("cache"), "buscando el resultado guardado…");
  assert.match(C.loadingNote("first"), /^primera lectura de este proyecto \(sin caché\)/);
  assert.match(C.loadingNote("first"), /las próximas aperturas salen al instante$/);
  assert.equal(C.loadingNote("listando", "listando 3/9"), "listando 3/9");
  assert.equal(C.loadingNote("x"), "");
});

test("main.js: the open path shows the cached result first and, without one, the first-read line before node scans", () => {
  const i = main.indexOf("\n  rescan(");
  const open = main.slice(i, main.indexOf("\n  }\n", i));
  assert.match(main, /from "\.\/sql\/carga\.js"/);
  assert.match(open, /loadingNote\("cache"\)/, "the first line while the cache is read");
  const cache = open.indexOf("await readCache(file, expect)");
  const first = open.indexOf('loadingNote("first")');
  const node = open.indexOf("await this.nodeScan(");
  assert.ok(cache > 0 && first > cache && node > first, "cache read -> first-read line (no entry) -> node scan");
  assert.ok(/cx\.spawn\(/.test(open), "the scan runs in a task, never in init's frame");
});
