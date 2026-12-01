// Formato y escritura de muestras (S6): JSONL append-only, un archivo por identidad, rotacion por tamano.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendSample, readSamples, parseSamples, dataFile, sampleFiles, prepareSample, MODOS, DATOS_DIR } from "../../metricas/muestras.mjs";
import { slugOf } from "../../metricas/identidad.mjs";
import { S, ROOT } from "./_fixtures.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "metricas-"));
const done = (d) => fs.rmSync(d, { recursive: true, force: true });

test("dataFile: <datos>/<identidad>.jsonl y por omision flujo/metricas/datos", () => {
  assert.equal(dataFile(ROOT, "X"), path.join("X", `${slugOf(ROOT)}.jsonl`));
  assert.equal(path.basename(DATOS_DIR), "datos");
  assert.equal(path.basename(path.dirname(DATOS_DIR)), "metricas");
  assert.deepEqual(MODOS, ["una-terminal", "flujo-gentle", "flujo-claude"]);
});

test("appendSample: una linea JSON por muestra, crea carpetas, v=2 por omision", () => {
  const d = tmp();
  try {
    const f = path.join(d, "sub", "p.jsonl");
    const { v, ...sinV } = S(0, { task: "T1" });
    appendSample(f, sinV);
    appendSample(f, S(1, { task: "T1", campoNuevo: { a: 1 } }));
    const lines = fs.readFileSync(f, "utf8").split("\n");
    assert.equal(lines.length, 3);
    assert.equal(lines[2], "");
    assert.equal(JSON.parse(lines[0]).v, 2, "v:2 por omision (RB-13b)");
    assert.equal(JSON.parse(lines[1]).campoNuevo.a, 1, "campos desconocidos se conservan");
    const r = readSamples(f);
    assert.equal(r.samples.length, 2);
    assert.equal(r.descartadas, 0);
  } finally { done(d); }
});

test("appendSample: rechaza lo que no es muestra y no escribe nada", () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    assert.throws(() => appendSample(f, null), /objeto/);
    assert.throws(() => appendSample(f, { root: ROOT }), /`at`/);
    assert.throws(() => appendSample(f, { at: "no-fecha", root: ROOT }), /`at`/);
    assert.throws(() => appendSample(f, { at: "2026-03-02T10:00:00Z" }), /`root`/);
    assert.equal(fs.existsSync(f), false);
  } finally { done(d); }
});

test("prepareSample: no muta la entrada y acota changesFiles a 200", () => {
  const files = Array.from({ length: 250 }, (_, i) => `f${i}.js`);
  const input = S(0, { changesFiles: files });
  const out = prepareSample(input);
  assert.equal(input.changesFiles.length, 250);
  assert.equal(out.changesFiles.length, 200);
  assert.equal(out.changesFilesTotal, 250);
});

test("appendSample: una escritura cortada (sin salto final) no se pega a la linea nueva", () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    appendSample(f, S(0));
    fs.appendFileSync(f, '{"v":1,"at":"2026-03-02T10:');
    appendSample(f, S(1, { task: "T9" }));
    const r = readSamples(f);
    assert.equal(r.samples.length, 2);
    assert.equal(r.descartadas, 1);
    assert.equal(r.samples[1].task, "T9");
  } finally { done(d); }
});

test("rotacion: al pasar maxBytes el archivo pasa a .1, luego .1 -> .2; no se pierde ninguna muestra", () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    const one = Buffer.byteLength(`${JSON.stringify(prepareSample(S(0, { task: "T0" })))}\n`);
    const opts = { maxBytes: one * 2 + 10 }; // caben 2 lineas
    for (let i = 0; i < 5; i++) appendSample(f, S(i, { task: `T${i}` }), opts);
    assert.deepEqual(fs.readdirSync(d).sort(), ["p.jsonl", "p.jsonl.1", "p.jsonl.2"]);
    assert.equal(fs.readFileSync(f, "utf8").trim().split("\n").length, 1);
    assert.equal(fs.readFileSync(`${f}.1`, "utf8").trim().split("\n").length, 2, ".1 es el rotado mas reciente");
    assert.deepEqual(sampleFiles(f), [`${f}.2`, `${f}.1`, f], "del mas viejo al mas nuevo");
    assert.deepEqual(readSamples(f).samples.map((s) => s.task), ["T0", "T1", "T2", "T3", "T4"]);
  } finally { done(d); }
});

test("rotacion por omision: 5 MB", () => {
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    fs.writeFileSync(f, `${JSON.stringify(S(0))}\n`.repeat(2) + "x".repeat(5 * 1024 * 1024) + "\n");
    appendSample(f, S(1, { task: "nuevo" }));
    assert.equal(fs.existsSync(`${f}.1`), true);
    assert.equal(fs.readFileSync(f, "utf8").trim().split("\n").length, 1);
  } finally { done(d); }
});

test("parseSamples: salta lineas rotas, sin at / root y BOM; readSamples ordena por at (estable)", () => {
  const txt = `\uFEFF${JSON.stringify(S(5, { task: "B" }))}\nbasura\n{"at":"x","root":"r"}\n[]\n${JSON.stringify(S(1, { task: "A" }))}\n\n${JSON.stringify(S(1, { task: "A2" }))}\n`;
  const r = parseSamples(txt);
  assert.equal(r.samples.length, 3);
  assert.equal(r.descartadas, 3);
  const d = tmp();
  try {
    const f = path.join(d, "p.jsonl");
    fs.writeFileSync(f, txt);
    assert.deepEqual(readSamples(f).samples.map((s) => s.task), ["A", "A2", "B"]);
    assert.deepEqual(readSamples(path.join(d, "no-existe.jsonl")), { samples: [], descartadas: 0 });
  } finally { done(d); }
});
