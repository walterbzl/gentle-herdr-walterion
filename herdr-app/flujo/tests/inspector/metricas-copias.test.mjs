// RB-13b (S6): a mod cannot import outside its folder, so the inspector carries copies of the pure pieces of flujo/metricas/ (the aggregation,
// the decision rule, the number formats) and a minimal re-implementation of the sample file (muestras.js, with an injected file system:
// the host's fs has no appendFile / stat / rename). These tests keep both sides identical, byte for byte or effect for effect.
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
const core = path.join(home, "flujo", "metricas");
const url = (...p) => pathToFileURL(path.join(...p)).href;
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
installHostStubs();

const M = await import(url(mod, "metricas", "muestras.js"));
const C = await import(url(core, "muestras.mjs"));
const P = await import(url(mod, "project.js"));
const I = await import(url(core, "identidad.mjs"));

// ---- copies ------------------------------------------------------------------------------------------------------------------
test("metricas/agregar.js and formato.js are byte-identical to flujo/metricas/agregar.mjs and formato.mjs", () => {
  assert.equal(read(mod, "metricas", "agregar.js"), read(core, "agregar.mjs"), "agregar.js drifted from flujo/metricas/agregar.mjs");
  assert.equal(read(mod, "metricas", "formato.js"), read(core, "formato.mjs"), "formato.js drifted from flujo/metricas/formato.mjs");
});

test("metricas/decision.js is flujo/metricas/decision.mjs with its one import pointing at ./formato.js", () => {
  const src = read(core, "decision.mjs");
  assert.ok(src.includes('"./formato.mjs"'));
  assert.equal(read(mod, "metricas", "decision.js"), src.replace('"./formato.mjs"', '"./formato.js"'), "decision.js drifted from flujo/metricas/decision.mjs");
});

test("the copied pure modules import nothing outside their own folder (a mod cannot) and no host module", () => {
  for (const f of ["agregar.js", "decision.js", "formato.js", "muestras.js", "decidir.js", "resumen.js"]) {
    const imports = [...read(mod, "metricas", f).matchAll(/^\s*import\s[^"']*["']([^"']+)["']/gm)].map((m) => m[1]);
    for (const i of imports) assert.ok(i.startsWith("./") || i.startsWith("../"), `${f} imports ${i}`);
    assert.ok(!imports.some((i) => ["herdr", "gpui-kit", "gpui-base", "fs/promises", "fs", "node:fs"].includes(i)), `${f} must stay pure: ${imports}`);
  }
});

// ---- identity and file name ----------------------------------------------------------------------------------------------
test("the data file of a project: slugOf of project.js (the mod) names the same file as the core's dataFile for every root", () => {
  for (const r of ["C:\\A\\main", "C:\\B\\main", "c:/a/MAIN/", "C:\\Demo\\Proyectos Demo\\Proyecto Alfa", "\\\\srv\\share\\Mi  Proy", "C:\\x\\emoji-\u{1F600}-dir"]) {
    assert.equal(M.dataFileOf(P.slugOf(r), "X/datos"), C.dataFile(r, "X/datos").replaceAll("\\", "/"), r);
    assert.equal(P.slugOf(r), I.slugOf(r), r);
  }
});

// ---- samples ---------------------------------------------------------------------------------------------------------------
const S = (min, over = {}) => ({ at: new Date(Date.parse("2026-03-02T10:00:00Z") + min * 60000).toISOString(), root: "C:\\Demo\\app", session: "s1", task: "doc.md#T1", state: "working", costUsd: min / 10, ...over });

test("prepareSample: same output as the core for valid and invalid input (v:2 by default, v:1 kept, changesFiles bounded to 200)", () => {
  const files = Array.from({ length: 250 }, (_, i) => `src/ñ${i}.js`);
  for (const s of [S(0), S(1, { v: 1 }), S(2, { v: 7 }), S(3, { v: 0 }), S(4, { v: "x" }), S(5, { changesFiles: files }), S(6, { campoNuevo: { a: [1] } })]) assert.deepEqual(M.prepareSample(s), C.prepareSample(s));
  assert.equal(M.prepareSample(S(0)).v, 2);
  assert.equal(M.VERSION, C.VERSION);
  assert.equal(M.MAX_ARCHIVOS, C.MAX_ARCHIVOS);
  for (const bad of [null, [], "x", {}, { root: "r" }, { at: "no", root: "r" }, { at: S(0).at }, { at: S(0).at, root: "  " }]) {
    assert.throws(() => C.prepareSample(bad));
    assert.throws(() => M.prepareSample(bad));
  }
});

// A file system for muestras.js backed by a real folder (the same operations as capturar.js hostIo, over node's fs).
const fsIo = () => ({
  read: async (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null),
  write: async (p, text, expected) => { const cur = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; if (cur !== expected) throw new Error("stale"); fs.writeFileSync(p, text); },
  writeRaw: async (p, text) => fs.writeFileSync(p, text),
  list: async (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []),
  mkdirp: async (p) => fs.mkdirSync(p, { recursive: true }),
});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rb13b-copias-"));
const snapshot = (d) => Object.fromEntries(fs.readdirSync(d).sort().map((n) => [n, fs.readFileSync(path.join(d, n), "utf8")]));

test("appendSample (mod, injected fs) leaves the same bytes on disk as the core, including rotation (.1 newest, older ones shift) and multi-byte text", async () => {
  const a = tmp();
  const b = tmp();
  try {
    const samples = Array.from({ length: 9 }, (_, i) => S(i, { note: i % 2 ? "ñandú — ç" : "x", changesFiles: ["src/ü.js"] }));
    const one = Buffer.byteLength(`${JSON.stringify(C.prepareSample(samples[0]))}\n`);
    const opts = { maxBytes: one * 2 + 40 };
    const io = fsIo();
    for (const s of samples) {
      C.appendSample(path.join(a, "p.jsonl"), s, opts);
      await M.appendSample(io, path.join(b, "p.jsonl"), s, opts);
    }
    assert.deepEqual(snapshot(b), snapshot(a));
    assert.ok(Object.keys(snapshot(a)).length >= 4, "the scenario really rotates several times");
    const ra = C.readSamples(path.join(a, "p.jsonl"));
    const rb = await M.readSamples(io, path.join(b, "p.jsonl"));
    assert.deepEqual(rb, ra);
    assert.equal(rb.samples.length, 9, "nothing lost");
    assert.deepEqual(rb.samples.map((s) => s.costUsd), samples.map((s) => s.costUsd));
  } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); }
});

test("appendSample (mod): a cut write (no final newline) does not stick to the new line; an empty existing file works; no rotation below maxBytes; rejected input leaves the file as it was", async () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    const io = fsIo();
    await M.appendSample(io, f, S(0));
    fs.appendFileSync(f, '{"v":2,"at":"2026-03-02T10:');
    await M.appendSample(io, f, S(1, { task: "doc.md#T9" }));
    const r = await M.readSamples(io, f);
    assert.deepEqual([r.samples.length, r.descartadas, r.samples[1].task], [2, 1, "doc.md#T9"]);
    const before = fs.readFileSync(f, "utf8");
    await assert.rejects(() => M.appendSample(io, f, { root: "C:\\x" }), /`at`/);
    assert.equal(fs.readFileSync(f, "utf8"), before);
    assert.deepEqual(fs.readdirSync(d), ["p.jsonl"], "no rotation");
    const e = path.join(d, "empty.jsonl");
    fs.writeFileSync(e, "");
    await M.appendSample(io, e, S(2));
    assert.equal(fs.readFileSync(e, "utf8").split("\n").length, 2);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("appendSample (mod): a stale compare-and-swap reads the file again and tries once more; a second failure is thrown and nothing is created", async () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    const io = fsIo();
    let calls = 0;
    // someone else appends a line between our read and our write on the first attempt
    const racing = { ...io, write: async (p, text, expected) => { calls++; if (calls === 1) fs.appendFileSync(p, `${JSON.stringify(C.prepareSample(S(5, { task: "otro" })))}
`); return io.write(p, text, expected); } };
    await M.appendSample(racing, f, S(0));
    assert.equal(calls, 2, "stale once, read again, written");
    assert.deepEqual((await M.readSamples(io, f)).samples.map((s) => s.task).sort(), ["doc.md#T1", "otro"], "both lines survive");
    const broken = { ...io, write: async () => { throw new Error("stale"); } };
    await assert.rejects(() => M.appendSample(broken, path.join(d, "q.jsonl"), S(0)), /stale/);
    assert.equal(fs.existsSync(path.join(d, "q.jsonl")), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test("readSamples (mod): the same samples as the core for broken lines, BOM, order by `at` (stable) and missing files; maxFiles keeps the newest files", async () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    const txt = `\uFEFF${JSON.stringify(S(5, { task: "B" }))}\nbasura\n{"at":"x","root":"r"}\n[]\n${JSON.stringify(S(1, { task: "A" }))}\n\n${JSON.stringify(S(1, { task: "A2" }))}\n`;
    fs.writeFileSync(f, txt);
    const io = fsIo();
    assert.deepEqual(await M.readSamples(io, f), C.readSamples(f));
    assert.deepEqual(await M.readSamples(io, path.join(d, "no-existe.jsonl")), { samples: [], descartadas: 0 });
    assert.deepEqual(M.parseSamples(txt), C.parseSamples(txt));
    for (let n = 1; n <= 3; n++) fs.writeFileSync(`${f}.${n}`, `${JSON.stringify(S(10 + n, { task: `R${n}` }))}\n`);
    assert.deepEqual(await M.readSamples(io, f), C.readSamples(f));
    assert.deepEqual((await M.readSamples(io, f, { maxFiles: 2 })).samples.map((s) => s.task), ["A", "A2", "B", "R1"], "the newest two files: the current one and .1");
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
