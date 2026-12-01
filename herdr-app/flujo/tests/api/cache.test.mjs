// flujo-api cache, T38b (C36 items 8 and 9): the fingerprint of what the detector reads, the node helper that keeps
// data/cache/api/<slug>.json current, and the cache module copy. Read-only over the fixtures; the cache goes to a scratch folder
// under the system temp (removed at the end).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const API = path.join(mods, "flujo-api");
const D = await import(pathToFileURL(path.join(API, "detect.js")).href);
const C = await import(pathToFileURL(path.join(API, "scancache.js")).href);
const FIX = path.join(here, "fixtures").replace(/\\/g, "/");
const run = promisify(execFile);

const diskReader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};
// in-memory tree with size/mtime on every file
function memReader(files, meta = {}) {
  return {
    async read(p) { return files[p.replace(/^\/p\/?/, "")] ?? null; },
    async list(p) {
      const dir = p.replace(/^\/p\/?/, "");
      const prefix = dir ? `${dir}/` : "";
      const seen = new Map();
      for (const f of Object.keys(files)) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const head = rest.split("/")[0];
        if (rest.includes("/")) seen.set(head, { name: head, dir: true });
        else seen.set(head, { name: head, dir: false, size: meta[f]?.size ?? files[f].length, mtime: meta[f]?.mtime ?? 1 });
      }
      return [...seen.values()];
    },
  };
}
const PROJ = {
  "package.json": '{"name":"demo","dependencies":{"express":"4"}}',
  "src/app.js": "const express = require('express');\nconst app = express();\napp.get('/ping', (req, res) => res.json({ ok: true }));\nmodule.exports = app;\n",
  "src/util.js": "module.exports = 1;\n",
  "README.md": "# demo",
  "logo.png": "x",
};

test("the cache module is byte-identical in flujo-api and flujo-sql", async () => {
  assert.ok((await fs.readFile(path.join(API, "scancache.js"))).equals(await fs.readFile(path.join(mods, "flujo-sql", "scancache.js"))));
});

test("fingerprintLines: stable; changes with a source file, package.json or Postman collection; ignores tests, other files and skipped folders", async () => {
  const lines = (files, meta) => D.fingerprintLines("/p", memReader(files, meta));
  const base = await lines(PROJ);
  assert.ok(base.length >= 3, base.join("\n"));
  assert.deepEqual(await lines(PROJ), base, "deterministic");
  assert.ok(base.some((l) => l.startsWith("/p/src/app.js|")));
  assert.ok(!base.some((l) => /README|logo/.test(l)), "readme and images are not read by the detector");
  assert.notDeepEqual(await lines(PROJ, { "src/app.js": { size: 5, mtime: 9 } }), base, "an edited route file");
  assert.notDeepEqual(await lines({ ...PROJ, "src/extra.js": "x" }), base, "a new source file");
  assert.notDeepEqual(await lines({ ...PROJ, "package.json": '{"dependencies":{"hono":"4"}}' }, { "package.json": { size: 40, mtime: 77 } }), base, "package.json");
  assert.notDeepEqual(await lines({ ...PROJ, "docs/api.postman_collection.json": "{}" }), base, "a Postman collection");
  assert.deepEqual(await lines({ ...PROJ, "src/app.test.js": "x", "node_modules/x/index.js": "x", "test/t.js": "x", "logo2.png": "x" }), base, "tests, node_modules, test/ and images do not matter");
});

test("detectProject output survives JSON (it is what the cache stores)", async () => {
  const proj = await D.detectProject(`${FIX}/express-nested`, diskReader);
  assert.deepEqual(JSON.parse(JSON.stringify(proj)), proj);
  assert.ok(proj.backends[0].endpoints.length > 3);
});

test("CLI: first run scans and writes the entry; second is `fresh`; --force scans again; the data equals the tab's own detection", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-acli-"));
  try {
    const root = `${FIX}/express-nested`;
    const file = C.cacheFile(dir, "api", root);
    const cli = async (...flags) => JSON.parse((await run(process.execPath, [path.join(API, "scan-cli.mjs"), root, file, ...flags], { timeout: 60000 })).stdout.trim().split(/\r?\n/).pop());
    const a = await cli();
    assert.equal(a.status, "scanned");
    const entry = await C.readCache(file, { kind: "api", root });
    assert.equal(entry.fingerprint, a.fp);
    assert.deepEqual(entry.data, await D.detectProject(root, diskReader), "same detector, same result");
    const b = await cli();
    assert.equal(b.status, "fresh");
    assert.equal(b.fp, a.fp);
    assert.equal((await C.readCache(file, { kind: "api", root })).scannedAt, entry.scannedAt, "fresh does not rewrite the entry");
    assert.equal((await cli("--force")).status, "scanned");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("CLI: a changed route file scans again with another fingerprint; usage error exits 2", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-acli-"));
  try {
    const proj = path.join(dir, "proj").replace(/\\/g, "/");
    await fs.mkdir(`${proj}/src`, { recursive: true });
    await fs.writeFile(`${proj}/package.json`, PROJ["package.json"]);
    await fs.writeFile(`${proj}/src/app.js`, PROJ["src/app.js"]);
    const file = path.join(dir, "c", "x.json");
    const cli = async () => JSON.parse((await run(process.execPath, [path.join(API, "scan-cli.mjs"), proj, file], { timeout: 60000 })).stdout.trim().split(/\r?\n/).pop());
    const a = await cli();
    assert.equal((await C.readCache(file, { kind: "api", root: proj })).data.backends[0].endpoints.length, 1);
    await fs.writeFile(`${proj}/src/app.js`, `${PROJ["src/app.js"]}app.post('/otra', (req, res) => res.json({}));\n`);
    const b = await cli();
    assert.equal(b.status, "scanned");
    assert.notEqual(b.fp, a.fp);
    assert.equal((await C.readCache(file, { kind: "api", root: proj })).data.backends[0].endpoints.length, 2);
    await assert.rejects(run(process.execPath, [path.join(API, "scan-cli.mjs"), proj]), (e) => e.code === 2 && /uso:/.test(e.stderr));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
