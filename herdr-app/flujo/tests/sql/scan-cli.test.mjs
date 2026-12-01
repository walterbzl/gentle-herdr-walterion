// flujo-sql/scan-cli.mjs, T38b (C36 items 2 and 9): the node helper that scans a project and keeps data/cache/sql/<slug>.json
// current. Runs the real CLI over the fixture project (read-only) with the cache in a scratch folder under the system temp.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "flujo-sql");
const CLI = path.join(mods, "scan-cli.mjs");
const FIX = path.join(here, "fixtures", "proj");
const C = await import(pathToFileURL(path.join(mods, "scancache.js")).href);
const S = await import(pathToFileURL(path.join(mods, "scan.js")).href);
const run = promisify(execFile);

const diskReader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};
const cli = async (root, file, ...flags) => {
  const { stdout } = await run(process.execPath, [CLI, root, file, ...flags], { timeout: 60000 });
  return JSON.parse(stdout.trim().split(/\r?\n/).pop());
};
const strip = (d) => { const o = JSON.parse(JSON.stringify(d)); o.stats = { ...o.stats, ms: 0, phases: 0, slow: [], yields: 0, yieldMs: 0, readWaitMs: 0 }; return o; };

test("CLI: first run scans and writes the entry; second is `fresh`; --force scans again; the data equals the tab's own scan", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-scli-"));
  try {
    const file = C.cacheFile(dir, "sql", FIX);
    const a = await cli(FIX, file);
    assert.equal(a.status, "scanned");
    assert.ok(a.fp && a.ms >= 0);
    const entry = await C.readCache(file, { kind: "sql", root: FIX });
    assert.equal(entry.fingerprint, a.fp);
    assert.equal(entry.kind, "sql");
    const own = await S.scanProject(FIX, diskReader, { yieldFn: async () => {} });
    assert.deepEqual(strip(entry.data), strip(own), "the node scan is the very same scan");
    assert.equal(entry.data.pendingTests, 0);

    const b = await cli(FIX, file);
    assert.equal(b.status, "fresh");
    assert.equal(b.fp, a.fp);
    assert.equal((await C.readCache(file, { kind: "sql", root: FIX })).scannedAt, entry.scannedAt, "a fresh check does not rewrite the entry");

    const c = await cli(FIX, file, "--force");
    assert.equal(c.status, "scanned");
    assert.equal(c.fp, a.fp);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("CLI: a changed project file makes the next run scan again with the new fingerprint", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-scli-"));
  try {
    const proj = path.join(dir, "proj");
    await fs.mkdir(path.join(proj, "db", "migrations"), { recursive: true });
    await fs.mkdir(path.join(proj, "src"), { recursive: true });
    await fs.writeFile(path.join(proj, "db", "migrations", "001.sql"), "CREATE OR REPLACE FUNCTION fa() RETURNS int LANGUAGE sql AS 'select 1';");
    await fs.writeFile(path.join(proj, "src", "x.ts"), "const q = 'SELECT fa()';");
    const file = path.join(dir, "cache", "p.json");
    const a = await cli(proj, file);
    assert.equal(a.status, "scanned");
    assert.equal((await C.readCache(file, { kind: "sql", root: proj })).data.objects.map((o) => o.name).join(), "fa");
    await fs.writeFile(path.join(proj, "db", "migrations", "002.sql"), "CREATE OR REPLACE FUNCTION fb() RETURNS int LANGUAGE sql AS 'select 2';");
    const b = await cli(proj, file);
    assert.equal(b.status, "scanned");
    assert.notEqual(b.fp, a.fp);
    assert.equal((await C.readCache(file, { kind: "sql", root: proj })).data.objects.map((o) => o.name).sort().join(), "fa,fb");
    assert.equal((await cli(proj, file)).status, "fresh");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("CLI: usage error exits 2 in Spanish and writes nothing", async () => {
  await assert.rejects(run(process.execPath, [CLI, FIX]), (e) => e.code === 2 && /uso:/.test(e.stderr));
});
