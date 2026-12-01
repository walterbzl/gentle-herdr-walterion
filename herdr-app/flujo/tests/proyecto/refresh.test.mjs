// T38d / C36 item 4: the dependency refresh runs OUT of the host thread. Covers the pure request / summary helpers and
// RegistryClient.cacheOnly (deps.js), the node process flujo/proyecto/deps-refresh.mjs against a local fake registry
// (same cache format / TTL / force / errors / offline, only package names sent) and that the tab never fetches itself.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const D = await import(pathToFileURL(path.join(home, "mods", "es-inspector", "proyecto", "deps.js")).href);
const CLI = path.join(home, "flujo", "proyecto", "deps-refresh.mjs");
const fixture = (name) => fs.readFileSync(path.join(here, "fixtures", `${name}.json`), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t38d-refresh-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// ---- pure helpers ----------------------------------------------------------------------------------------------

test("refresh request: only names and registry urls travel; invalid names and unsafe registries are dropped and counted", () => {
  const text = D.refreshRequestText({
    cacheDir: "C:/h/data/proyecto/registry", force: 1,
    items: [{ name: "vite", registry: "https://registry.npmjs.org", token: "SECRET" }, { name: "@scope/pkg", registry: "https://reg.example.com/npm/" }],
  });
  assert.ok(!text.includes("SECRET"));
  const req = D.parseRefreshRequest(text);
  assert.deepEqual(req, { cacheDir: "C:/h/data/proyecto/registry", force: true, items: [{ name: "vite", registry: "https://registry.npmjs.org" }, { name: "@scope/pkg", registry: "https://reg.example.com/npm" }], skipped: 0 });
  const dirty = D.parseRefreshRequest(JSON.stringify({ v: 1, cacheDir: "x", items: [
    { name: "../evil", registry: "https://registry.npmjs.org" }, { name: "a/b/c", registry: "https://registry.npmjs.org" }, { name: "ok", registry: "ftp://x" },
    { name: "ok2", registry: "https://u:p" + "@reg.io/" }, { name: "ok3", registry: "https://${HOST}/" }, { name: 5, registry: "https://registry.npmjs.org" }, { name: "fine", registry: "https://registry.npmjs.org" },
  ] }));
  assert.deepEqual(dirty.items.map((i) => [i.name, i.registry]), [["ok2", "https://reg.io"], ["fine", "https://registry.npmjs.org"]], "credentials are stripped from the url, placeholders refused");
  assert.equal(dirty.skipped, 5);
  for (const bad of [null, "", "no json", JSON.stringify({ v: 2, cacheDir: "x", items: [] }), JSON.stringify({ v: 1, items: [] }), JSON.stringify({ v: 1, cacheDir: "x", items: "no" })]) assert.equal(D.parseRefreshRequest(bad), null);
  assert.equal(D.isPackageName("@prisma/client"), true);
  assert.equal(D.isPackageName("left-pad"), true);
  for (const n of ["", "a b", "@x", "../x", "a\\b", "x".repeat(215), null]) assert.equal(D.isPackageName(n), false, String(n));
});

test("refresh summary: one JSON line in, tolerant parsing out; errors are merged into the cached results", () => {
  const line = D.refreshSummaryText({ fetched: 3, failed: 1, offline: false, skipped: 2, errors: { left: "no encontrada" }, ms: 120 });
  const s = D.parseRefreshSummary(`ruido\n${line}\n`);
  assert.deepEqual(s, { ok: true, fetched: 3, failed: 1, offline: false, skipped: 2, errors: { left: "no encontrada" }, ms: 120 });
  for (const bad of [null, "", "no json", JSON.stringify({ ok: false, error: "x" }), "[1]"]) assert.equal(D.parseRefreshSummary(bad), null);
  const cached = new Map([["vite", { name: "vite", data: { versions: ["1.0.0"] }, fetchedAt: 5, source: "caché" }]]);
  const merged = D.withRefreshErrors(cached, { errors: { vite: "sin conexión", nuevo: "no encontrada" } });
  assert.equal(merged.get("vite").error, "sin conexión");
  assert.equal(merged.get("vite").data.versions[0], "1.0.0", "the cached data stays");
  assert.equal(merged.get("nuevo").data, null);
  assert.equal(cached.get("vite").error, undefined, "the input is not mutated");
  assert.equal(D.withRefreshErrors(cached, null).get("vite").name, "vite");
});

test("cacheOnly never touches the network; reports stale = missing + expired (+ all with force)", async () => {
  const T0 = 1_800_000_000_000;
  const REG = "https://registry.npmjs.org";
  const file = (name, at) => JSON.stringify({ v: 1, name, registry: REG, fetchedAt: at, data: D.reducePackument(JSON.parse(fixture("vite"))) });
  const files = { "fresh.json": file("fresh", T0 - 1000), "old.json": file("old", T0 - 7 * 3600_000) };
  const client = new D.RegistryClient({
    fetch: () => { throw new Error("la red no se toca"); },
    cache: { read: async (f) => { if (!(f in files)) throw new Error("no hay"); return files[f]; }, write: () => { throw new Error("no escribe"); } },
    sleep: () => new Promise(() => {}), now: () => T0,
  });
  const items = ["fresh", "old", "missing"].map((name) => ({ name, registry: REG }));
  const r = await client.cacheOnly(items);
  assert.deepEqual([...r.results.keys()].sort(), ["fresh", "old"]);
  assert.equal(r.results.get("fresh").source, "caché");
  assert.equal(r.results.get("old").source, "caché vencida");
  assert.deepEqual(r.stale.map((i) => i.name).sort(), ["missing", "old"]);
  assert.deepEqual((await client.cacheOnly(items, { force: true })).stale.map((i) => i.name).sort(), ["fresh", "missing", "old"]);
  assert.deepEqual((await client.cacheOnly([{ name: "fresh", registry: "https://other.example.com" }])).stale.length, 1, "another registry is not the same cache entry");
  assert.deepEqual((await client.cacheOnly([items[0], items[0]])).stale, [], "duplicates count once");
});

// ---- the process, against a local fake registry -----------------------------------------------------------------

function registry() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const m = /^\/(.+)$/.exec(req.url);
    const name = decodeURIComponent(m[1]);
    if (name === "vite") { res.setHeader("content-type", "application/json"); res.end(fixture("vite")); return; }
    if (name === "@prisma/client") { res.setHeader("content-type", "application/json"); res.end(fixture("@prisma+client")); return; }
    res.statusCode = 404; res.end("{}");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) })));
}
const runCli = (requestFile) => new Promise((res) => {
  const p = spawn(process.execPath, [CLI, requestFile], { encoding: "utf8" });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("exit", (code) => res({ code, out }));
});
const request = (name, body) => { const f = path.join(tmp, `${name}.json`); fs.writeFileSync(f, JSON.stringify({ v: 1, ...body })); return f; };

test("deps-refresh.mjs: fetches, writes the cache RegistryClient reads, skips fresh entries, forces on demand, reports errors", async () => {
  const reg = await registry();
  try {
    const cacheDir = path.join(tmp, "cache1");
    const items = [{ name: "vite", registry: reg.url }, { name: "@prisma/client", registry: reg.url }, { name: "no-existe", registry: reg.url }];
    const a = await runCli(request("a", { cacheDir, force: false, items }));
    assert.equal(a.code, 0, a.out);
    const s = D.parseRefreshSummary(a.out);
    assert.equal(s.fetched, 2);
    assert.equal(s.failed, 1);
    assert.equal(s.offline, false);
    assert.deepEqual(Object.keys(s.errors), ["no-existe"]);
    assert.match(s.errors["no-existe"], /no encontrada/);
    assert.deepEqual(fs.readdirSync(cacheDir).sort(), ["@prisma+client.json", "vite.json"], "same file names as RegistryClient; no temp files left");
    const j = JSON.parse(fs.readFileSync(path.join(cacheDir, "vite.json"), "utf8"));
    assert.equal(j.v, 1);
    assert.equal(j.registry, reg.url);
    assert.ok(Number.isFinite(j.fetchedAt));
    assert.deepEqual(j.data, D.reducePackument(JSON.parse(fixture("vite"))));
    // the tab's own client reads what the process wrote
    const client = new D.RegistryClient({ fetch: () => { throw new Error("no"); }, cache: { read: async (f) => fs.readFileSync(path.join(cacheDir, f), "utf8"), write: () => {} }, sleep: () => new Promise(() => {}) });
    const back = await client.cacheOnly(items.slice(0, 2));
    assert.deepEqual([...back.results.values()].map((r) => r.source), ["caché", "caché"]);
    assert.deepEqual(back.stale, []);
    // only package names went over the wire
    const urls = reg.seen.map((r) => r.url).sort();
    assert.deepEqual(urls, ["/@prisma%2fclient", "/no-existe", "/vite"]);
    for (const r of reg.seen) { assert.equal(r.headers.authorization, undefined); assert.equal(r.headers.cookie, undefined); }
    // fresh entries are not asked again; the missing one is (it was never cached)
    reg.seen.length = 0;
    const b = await runCli(request("b", { cacheDir, force: false, items }));
    assert.equal(D.parseRefreshSummary(b.out).fetched, 0);
    assert.deepEqual(reg.seen.map((r) => r.url), ["/no-existe"]);
    // force asks for every one
    reg.seen.length = 0;
    const c = await runCli(request("c", { cacheDir, force: true, items }));
    assert.equal(D.parseRefreshSummary(c.out).fetched, 2);
    assert.equal(reg.seen.length, 3);
  } finally { await reg.close(); }
});

test("deps-refresh.mjs: no connection is reported as offline (cache untouched); invalid items are skipped; a bad request exits 1", async () => {
  const cacheDir = path.join(tmp, "cache2");
  const dead = "http://127.0.0.1:9"; // nobody listens
  const o = await runCli(request("o", { cacheDir, force: true, items: [{ name: "vite", registry: dead }, { name: "../x", registry: dead }] }));
  assert.equal(o.code, 0, o.out);
  const s = D.parseRefreshSummary(o.out);
  assert.equal(s.offline, true);
  assert.equal(s.fetched, 0);
  assert.equal(s.skipped, 1);
  assert.equal(s.errors.vite, "sin conexión");
  assert.ok(!fs.existsSync(cacheDir) || fs.readdirSync(cacheDir).length === 0);
  const bad = await runCli(request("bad", { cacheDir: "", items: "no" }));
  assert.equal(bad.code, 1);
  assert.equal(JSON.parse(bad.out.trim()).ok, false);
  const missing = await runCli(path.join(tmp, "no-existe.json"));
  assert.equal(missing.code, 1);
});

// ---- the tab does not fetch from the host ---------------------------------------------------------------------

test("proyecto-tab.js asks the registry only through the node process (no host fetch, no RegistryClient.resolve)", () => {
  const src = fs.readFileSync(path.join(home, "mods", "es-inspector", "proyecto-tab.js"), "utf8");
  assert.ok(!/\bfetch\s*\(/.test(src), "no fetch( call in the tab");
  assert.ok(!/\.resolve\s*\(/.test(src), "RegistryClient.resolve fetches: the tab only reads the cache");
  assert.ok(/exec\(\s*"node"/.test(src), "runs node");
  assert.ok(/deps-refresh\.mjs/.test(src));
  assert.ok(/cacheOnly\(/.test(src));
});
