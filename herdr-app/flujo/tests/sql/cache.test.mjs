// flujo-sql/scancache.js, T38b (C36 items 8 and 9): per-root cache file, fingerprint comparison, `escaneado hace N`.
// The same file lives in flujo-api; this test also asserts the two copies are identical.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const C = await import(pathToFileURL(path.join(mods, "flujo-sql", "scancache.js")).href);

test("the cache module is byte-identical in flujo-api and flujo-sql", async () => {
  const a = await fs.readFile(path.join(mods, "flujo-sql", "scancache.js"));
  const b = await fs.readFile(path.join(mods, "flujo-api", "scancache.js"));
  assert.ok(a.equals(b));
});

test("slugOf: readable leaf + hash of the whole root; slashes and case do not change it; two roots with one leaf differ", () => {
  const a = C.slugOf("C:\\Users\\x\\Proyectos\\NOVA_Compras");
  assert.match(a, /^nova-compras-[0-9a-z]+$/);
  assert.equal(C.slugOf("c:/users/x/proyectos/nova_compras/"), a);
  assert.notEqual(C.slugOf("C:/otra/NOVA_Compras"), a);
  assert.match(C.slugOf(""), /^proyecto-/);
});

test("cacheFile: data/cache/<kind>/<slug>.json under the Herdr home", () => {
  assert.equal(C.cacheFile("C:\\Home\\.config\\herdr-app", "sql", "C:/p/Demo"), `C:/Home/.config/herdr-app/data/cache/sql/${C.slugOf("C:/p/Demo")}.json`);
});

test("write then read: the entry comes back; a different root, kind or version does not", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-cache-"));
  try {
    const file = C.cacheFile(dir, "sql", "C:/p/Demo");
    const entry = { kind: "sql", root: "C:/p/Demo", fingerprint: "abc", scannedAt: 1234, ms: 55, data: { objects: [{ name: "f" }] } };
    assert.equal(await C.writeCache(file, entry), true, "creates data/cache/sql on the way");
    const back = await C.readCache(file, { kind: "sql", root: "C:\\p\\demo" });
    assert.equal(back.fingerprint, "abc");
    assert.equal(back.scannedAt, 1234);
    assert.deepEqual(back.data, { objects: [{ name: "f" }] });
    assert.equal(await C.readCache(file, { kind: "api", root: "C:/p/Demo" }), null, "another kind");
    assert.equal(await C.readCache(file, { kind: "sql", root: "C:/p/Otro" }), null, "another root");
    const old = JSON.parse(await fs.readFile(file, "utf8"));
    await fs.writeFile(file, JSON.stringify({ ...old, version: 0 }));
    assert.equal(await C.readCache(file, { kind: "sql", root: "C:/p/Demo" }), null, "another version");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("writeCache creates the folders for native (backslash) paths too", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-cache-"));
  try {
    const file = path.join(dir, "a", "b", "x.json"); // backslashes on Windows
    assert.equal(await C.writeCache(file, { kind: "sql", root: "C:/p", scannedAt: 5, data: { a: 1 } }), true);
    assert.equal((await C.readCache(file, { kind: "sql", root: "C:/p" })).scannedAt, 5);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("readCache: missing, empty, corrupt or shapeless files give null and never throw", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-cache-"));
  try {
    const expect = { kind: "api", root: "C:/p/Demo" };
    assert.equal(await C.readCache(path.join(dir, "nope.json"), expect), null);
    for (const text of ["", "{", "[]", "null", JSON.stringify({ version: C.CACHE_VERSION, kind: "api", root: "C:/p/Demo" }), JSON.stringify({ version: C.CACHE_VERSION, kind: "api", root: "C:/p/Demo", data: {}, scannedAt: "x" })]) {
      const f = path.join(dir, "x.json");
      await fs.writeFile(f, text);
      assert.equal(await C.readCache(f, expect), null, JSON.stringify(text));
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("writeCache: a failing disk reports false instead of throwing", async () => {
  assert.equal(await C.writeCache("C:/x/y.json", { kind: "sql", root: "C:/x", scannedAt: 1, data: {} }, { write: async () => { throw new Error("read-only"); } }), false);
});

test("sameFingerprint: only two equal, non-empty fingerprints confirm the cache", () => {
  assert.equal(C.sameFingerprint("a1", "a1"), true);
  assert.equal(C.sameFingerprint("a1", "a2"), false);
  assert.equal(C.sameFingerprint(null, null), false);
  assert.equal(C.sameFingerprint("", ""), false);
  assert.equal(C.sameFingerprint("a1", null), false);
});

test("parseFingerprintOutput: the CLI's last JSON line", () => {
  assert.equal(C.parseFingerprintOutput('{"fp":"x9","files":3,"ms":4}\n'), "x9");
  assert.equal(C.parseFingerprintOutput('warning\n{"fp":"x9"}'), "x9");
  assert.equal(C.parseFingerprintOutput(""), null);
  assert.equal(C.parseFingerprintOutput("not json"), null);
  assert.equal(C.parseFingerprintOutput('{"fp":""}'), null);
});

test("parseScanStatus: the scan helper's last JSON line, only a known status with a fingerprint", () => {
  assert.deepEqual(C.parseScanStatus('{"status":"fresh","fp":"a.b","ms":12,"scanMs":0}\n'), { status: "fresh", fp: "a.b", ms: 12, scanMs: 0 });
  assert.deepEqual(C.parseScanStatus('x\n{"status":"scanned","fp":"a.b","ms":300,"scanMs":170}'), { status: "scanned", fp: "a.b", ms: 300, scanMs: 170 });
  assert.equal(C.parseScanStatus('{"status":"other","fp":"a"}'), null);
  assert.equal(C.parseScanStatus('{"status":"fresh"}'), null);
  assert.equal(C.parseScanStatus(""), null);
  assert.equal(C.parseScanStatus("boom"), null);
});

test("ageText / scannedLabel: relative, minute granularity", () => {
  assert.equal(C.ageText(0), "menos de 1 min");
  assert.equal(C.ageText(59999), "menos de 1 min");
  assert.equal(C.ageText(60000), "1 min");
  assert.equal(C.ageText(14 * 60000 + 5000), "14 min");
  assert.equal(C.ageText(60 * 60000), "1 h");
  assert.equal(C.ageText(25 * 3600000), "1 d");
  assert.equal(C.ageText(-5), "menos de 1 min");
  assert.equal(C.scannedLabel(1000, 1000 + 3 * 60000), "escaneado hace 3 min");
});

test("needsRevalidation: only after more than 60 s, with a scan on record and nothing running", () => {
  const now = 1_000_000;
  assert.equal(C.needsRevalidation({ scannedAt: now - 59000, now, busy: false }), false);
  assert.equal(C.needsRevalidation({ scannedAt: now - 60001, now, busy: false }), true);
  assert.equal(C.needsRevalidation({ scannedAt: now - 600000, now, busy: true }), false);
  assert.equal(C.needsRevalidation({ scannedAt: 0, now, busy: false }), false, "never scanned: the normal first scan handles it");
});
