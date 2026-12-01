// RB-13b (S6): la identidad de una tarea es DOCUMENTO ODD + T# (`entrega-semanal.md#T2`): todos los documentos ODD numeran desde T1,
// asi que un T# suelto mezclaba tareas de documentos distintos. Muestras v:1 (task "T#" sin documento) se siguen leyendo como `?#T#`.
// Run:  node --test flujo/tests/metricas/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { agregar, porModo, parseTask, taskKey, SIN_DOC } from "../../metricas/agregar.mjs";
import { parseOddCommits } from "../../metricas/retrabajo.mjs";
import { generarInforme } from "../../metricas/generar.mjs";
import { renderInforme } from "../../metricas/reporte.mjs";
import { prepareSample, appendSample, dataFile, VERSION } from "../../metricas/muestras.mjs";
import { S, at, ROOT, tareaSimple } from "./_fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, "..", "..", "metricas", "informe.mjs");
const DOC_A = "entrega-semanal.md";
const DOC_B = "panel-ventas.md";

test("parseTask / taskKey: string `doc#T#`, objeto {doc,id} y T# suelto (v:1 -> documento `?`)", () => {
  assert.equal(SIN_DOC, "?");
  assert.deepEqual(parseTask(`${DOC_A}#T2`), { doc: DOC_A, id: "T2", key: `${DOC_A}#T2` });
  assert.deepEqual(parseTask({ doc: DOC_A, id: "T13b" }), { doc: DOC_A, id: "T13b", key: `${DOC_A}#T13b` });
  assert.deepEqual(parseTask("T2"), { doc: "?", id: "T2", key: "?#T2" });
  assert.deepEqual(parseTask({ id: "T2" }), { doc: "?", id: "T2", key: "?#T2" });
  assert.deepEqual(parseTask("  T2 "), { doc: "?", id: "T2", key: "?#T2" });
  assert.deepEqual(parseTask("?#T2"), { doc: "?", id: "T2", key: "?#T2" });
  assert.deepEqual(parseTask(`otro#doc.md#T7`), { doc: "otro#doc.md", id: "T7", key: "otro#doc.md#T7" }, "el T# es lo que va tras el ultimo #");
  for (const nada of [null, undefined, "", "   ", {}, { doc: DOC_A }, 5, []]) assert.equal(parseTask(nada), null, JSON.stringify(nada));
  assert.equal(taskKey(DOC_A, "T2"), `${DOC_A}#T2`);
  assert.equal(taskKey("", "T2"), "?#T2");
  assert.equal(taskKey(null, "T2"), "?#T2");
});

test("el T1 de dos documentos distintos son DOS tareas (antes se mezclaban), cada una con su modo", () => {
  const a = tareaSimple({ id: `${DOC_A}#T1`, modo: "una-terminal", ini: 0, dur: 60, costo: 1 });
  const b = tareaSimple({ id: `${DOC_B}#T1`, modo: "flujo-gentle", ini: 200, dur: 30, costo: 2, role: "BE" });
  const r = agregar([...a, ...b]);
  assert.deepEqual(r.map((t) => [t.task, t.doc, t.id, t.modo, t.estado]), [
    [`${DOC_A}#T1`, DOC_A, "T1", "una-terminal", "hecha"],
    [`${DOC_B}#T1`, DOC_B, "T1", "flujo-gentle", "hecha"],
  ]);
  assert.equal(r[0].wallMin, 60);
  assert.equal(r[1].wallMin, 30);
  const m = porModo(r);
  assert.equal(m["una-terminal"].n, 1);
  assert.equal(m["flujo-gentle"].n, 1);
});

test("el mismo T# en dos documentos y la MISMA sesion seguidos: terminar uno no cierra el otro", () => {
  const s = [
    S(0, { task: `${DOC_A}#T2`, todo: { done: 0, total: 4 } }),
    S(5, { task: `${DOC_A}#T2`, todo: { done: 0, total: 4 }, costUsd: 0.5 }),
    S(8, { task: null, todo: { done: 1, total: 4 }, costUsd: 0.5 }),
    S(10, { task: `${DOC_B}#T2`, todo: { done: 1, total: 4 }, costUsd: 0.5 }),
    S(14, { task: `${DOC_B}#T2`, todo: { done: 1, total: 4 }, costUsd: 0.9 }),
  ];
  const r = agregar(s);
  assert.deepEqual(r.map((t) => [t.task, t.estado]), [[`${DOC_A}#T2`, "hecha"], [`${DOC_B}#T2`, "abierta"]]);
  assert.equal(r[0].fin, at(8));
});

test("muestras v:1 (task `T#` sin documento) se leen como `?#T#`; taskDone y tasksDone tambien; objeto {doc,id} vale", () => {
  const r = agregar([
    S(0, { v: 1, task: "T1" }),
    S(3, { v: 1, task: "T1", taskDone: "T1" }),
    S(5, { v: 2, task: { doc: DOC_A, id: "T1" } }),
    S(9, { v: 2, task: null, tasksDone: [{ doc: DOC_A, id: "T1" }] }),
  ]);
  assert.deepEqual(r.map((t) => [t.task, t.doc, t.estado]), [["?#T1", "?", "hecha"], [`${DOC_A}#T1`, DOC_A, "hecha"]]);
});

test("taskDone con T# suelto cierra solo la tarea sin documento; con doc#T# cierra la de ese documento", () => {
  const s = [S(0, { task: `${DOC_A}#T3` }), S(1, { task: `${DOC_B}#T3`, session: "s2" }), S(4, { task: `${DOC_B}#T3`, session: "s2", taskDone: `${DOC_B}#T3` })];
  const r = agregar(s);
  assert.deepEqual(r.map((t) => [t.task, t.estado]), [[`${DOC_A}#T3`, "abierta"], [`${DOC_B}#T3`, "hecha"]]);
});

test("commits del ODD por documento: parseOddCommits devuelve claves doc#T#; el mismo T1 con commits distintos se conserva", () => {
  const a = `- [x] T1 [S1] algo — commit: aaaaaaa\n- [x] T2 [S1] algo — commit: a222222`;
  const b = `- [x] T1 [S1] otro — commit: bbbbbbb`;
  assert.deepEqual(parseOddCommits([{ doc: DOC_A, text: a }, { doc: DOC_B, text: b }]), {
    [`${DOC_A}#T1`]: "aaaaaaa", [`${DOC_A}#T2`]: "a222222", [`${DOC_B}#T1`]: "bbbbbbb",
  });
  assert.deepEqual(parseOddCommits([a]), { "?#T1": "aaaaaaa", "?#T2": "a222222" }, "un texto suelto es el documento `?`");
  assert.deepEqual(parseOddCommits(a), { "?#T1": "aaaaaaa", "?#T2": "a222222" });
  assert.deepEqual(parseOddCommits([{ doc: DOC_A, text: a }, { doc: DOC_A, text: "- [x] T1 [S1] repetida — commit: 9999999" }]), { [`${DOC_A}#T1`]: "aaaaaaa", [`${DOC_A}#T2`]: "a222222" }, "en un documento gana la primera");
  assert.deepEqual(parseOddCommits(null), {});
});

test("retrabajo y commit: cada tarea toma el commit de la linea T# de SU documento (no el del otro T1)", async () => {
  const a = `- [x] T1 [S1] algo — commit: aaaaaaa`;
  const b = `- [x] T1 [S1] otro — commit: bbbbbbb`;
  const horas = { aaaaaaa: at(70), bbbbbbb: at(240) };
  const samples = [
    ...tareaSimple({ id: `${DOC_A}#T1`, modo: "una-terminal", ini: 0, dur: 60, files: ["src/a.js"] }),
    ...tareaSimple({ id: `${DOC_B}#T1`, modo: "flujo-gentle", ini: 200, dur: 30, role: "BE", files: ["src/b.js"] }),
  ];
  const seen = [];
  const run = async (args) => {
    seen.push(args.join(" "));
    if (args[0] === "show") return `${horas[args[args.length - 1]]}\n`;
    if (args[0] === "diff-tree") return args[args.length - 1] === "aaaaaaa" ? "src/a.js\n" : "src/b.js\n";
    if (args[0] === "log") {
      const since = Date.parse(args.find((x) => x.startsWith("--since=")).slice(8));
      return Date.parse(horas.bbbbbbb) === since ? `@@f1\t${at(300)}\tfix: b\nsrc/b.js\n` : "";
    }
    throw new Error(`inesperado ${args.join(" ")}`);
  };
  const r = await generarInforme({ samples, oddTexts: [{ doc: DOC_A, text: a }, { doc: DOC_B, text: b }], repo: "R", run });
  const ta = r.tareas.find((t) => t.task === `${DOC_A}#T1`);
  const tb = r.tareas.find((t) => t.task === `${DOC_B}#T1`);
  assert.equal(ta.retrabajo, 0);
  assert.equal(ta.retrabajoFuente, "commit");
  assert.equal(tb.retrabajo, 1);
  assert.equal(tb.retrabajoFuente, "commit");
  assert.ok(seen.some((x) => x === "show -s --format=%cI aaaaaaa") && seen.some((x) => x === "show -s --format=%cI bbbbbbb"), seen.join(" | "));
});

test("una tarea con documento desconocido (`?#T#`, muestras v:1) usa el commit solo si UN documento lo tiene; con dos es ambiguo y no se inventa", async () => {
  const samples = tareaSimple({ id: "T1", modo: "una-terminal", ini: 0, dur: 10, files: ["src/x.js"] });
  const run = async (args) => {
    if (args[0] === "show") return `${at(20)}\n`;
    if (args[0] === "diff-tree") return "src/x.js\n";
    return "";
  };
  const uno = await generarInforme({ samples, oddTexts: [{ doc: DOC_A, text: "- [x] T1 [S1] x — commit: aaaaaaa" }], repo: "R", run });
  assert.equal(uno.tareas[0].task, "?#T1");
  assert.equal(uno.tareas[0].retrabajoFuente, "commit");
  const dos = await generarInforme({ samples, oddTexts: [{ doc: DOC_A, text: "- [x] T1 [S1] x — commit: aaaaaaa" }, { doc: DOC_B, text: "- [x] T1 [S1] y — commit: bbbbbbb" }], repo: "R", run });
  assert.equal(dos.tareas[0].retrabajoFuente, "ventana", "ambiguo: cae a la ventana de archivos de las muestras");
});

test("muestras nuevas: v:2 por omision; una v:1 existente se conserva; el formato admite task {doc,id}", () => {
  assert.equal(VERSION, 2);
  assert.equal(prepareSample({ at: at(0), root: ROOT }).v, 2);
  assert.equal(prepareSample({ at: at(0), root: ROOT, v: 1 }).v, 1);
  assert.equal(prepareSample({ at: at(0), root: ROOT, v: 2, task: `${DOC_A}#T2` }).task, `${DOC_A}#T2`);
});

test("informe: la tabla y la lista usan doc#T#; --odd con una carpeta lee el nombre de cada documento", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metricas-clave-"));
  try {
    const datos = path.join(dir, "datos");
    const odd = path.join(dir, "odd");
    fs.mkdirSync(odd);
    fs.writeFileSync(path.join(odd, DOC_A), "- [x] T1 [S1] algo — commit: (parent)\n");
    fs.writeFileSync(path.join(odd, DOC_B), "- [x] T1 [S1] otro\n");
    const muestras = [
      ...tareaSimple({ id: `${DOC_A}#T1`, modo: "una-terminal", ini: 0, dur: 60 }),
      ...tareaSimple({ id: `${DOC_B}#T1`, modo: "flujo-gentle", ini: 200, dur: 30, role: "BE" }),
    ];
    for (const s of muestras) appendSample(dataFile(ROOT, datos), s);
    const r = spawnSync(process.execPath, [CLI, "--root", ROOT, "--datos", datos, "--odd", odd, "--sin-git", "--json"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.tareas.map((t) => t.task), [`${DOC_A}#T1`, `${DOC_B}#T1`]);
    const txt = spawnSync(process.execPath, [CLI, "--root", ROOT, "--datos", datos, "--odd", odd, "--sin-git"], { encoding: "utf8" }).stdout;
    assert.ok(txt.includes(`${DOC_A}#T1`) && txt.includes(`${DOC_B}#T1`), txt);
    assert.ok(renderInforme({ ...j, root: ROOT, identidad: "x", muestras: 1, descartadas: 0 }).includes(`${DOC_B}#T1`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
