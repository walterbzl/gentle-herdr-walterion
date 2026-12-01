// Formato ODD: el parser de flujo/odd/parser.mjs sobre documentos canónicos y heredados (fixtures anonimizados).
// Run:  node --test flujo/tests/odd/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { parseOdd, specsIn, normStatus } = await import(pathToFileURL(path.join(here, "..", "..", "odd", "parser.mjs")).href);
const fx = (n) => fs.readFileSync(path.join(here, "fixtures", n), "utf8");
const byId = (doc) => Object.fromEntries(doc.tasks.map((t) => [t.id, t]));

test("canónico: cabecera, specs con citas y sub-viñetas, tareas con estado, Log con fechas", () => {
  const d = parseOdd(fx("canonico.md"), "exportar-informe.md");
  assert.equal(d.title, "exportar-informe");
  assert.equal(d.header.length, 1);
  assert.deepEqual(d.sections, { specs: true, tasks: true, log: true });
  assert.deepEqual(d.specs.map((s) => [s.id, s.title]), [["S1", "Exportar a CSV"], ["S2", "Sin datos no exporta"]]);
  assert.deepEqual(d.specs[0].quotes, ["quiero bajar los resultados filtrados a un CSV"]);
  assert.deepEqual(d.specs[0].bullets, ["Respeta los filtros activos; separador `;`."]);
  const t = byId(d);
  assert.deepEqual(d.tasks.map((x) => x.id), ["T1", "T2", "T3", "T4"]);
  assert.deepEqual([t.T1.done, t.T1.status, t.T1.commit, t.T1.route, t.T1.specs], [true, "done", "7fb679e", "writer", ["S1"]]);
  assert.deepEqual([t.T2.status, t.T2.done, t.T2.commit], ["in_progress", false, ""]);
  assert.deepEqual([t.T3.status, t.T3.statusNote], ["blocked", "espera el diseño del estado vacío"]);
  assert.deepEqual([t.T4.status, t.T4.statusNote], ["dropped", "el usuario lo descartó, L4"]);
  assert.deepEqual(d.log.map((e) => [e.id, e.date]), [["L1", "2026-03-02"], ["L2", "2026-03-02"], ["L3", "2026-03-03"], ["L4", "2026-03-03"]]);
  assert.match(d.log[0].text, /^«quiero bajar/);
  assert.deepEqual(d.progress, { done: 1, total: 3, open: 2, inProgress: 1, blocked: 1, dropped: 1 }); // lo descartado no cuenta en el total
});

test("tabla ancha: las columnas se leen por nombre de cabecera y lo que sobra queda como nota", () => {
  const d = parseOdd(fx("legacy-tabla-ancha.md"), "x.md");
  const t = byId(d);
  assert.equal(d.tasks.length, 6);
  assert.deepEqual([t.T1.done, t.T1.commit, t.T1.route, t.T1.specs], [true, "7fb679e", "writer", ["S1"]]);
  assert.ok(t.T1.notes.includes("Evidencia: 6 pruebas verdes"));
  assert.ok(t.T1.notes.includes("Riesgo: bajo"));
  assert.equal(t.T2.status, "in_progress");
  assert.deepEqual([t.T2.route, t.T2.routeNote, t.T2.specs], ["writer", "migración incluida", ["S1", "S2"]]);
  assert.ok(t.T2.notes.includes("Findings: revisar índice por folio"));
  assert.equal(t.T3.status, "blocked");
  assert.deepEqual(t.T4.commits, ["a91c0d2", "b82e1f3", "c3d4e5f"]);
  assert.equal(t.T4.route, "parent");
  assert.equal(t.T5.status, "pending");
  assert.equal(t.T6.status, "dropped");
  assert.deepEqual(d.extra.map((x) => x.name), ["Contract (decisiones técnicas compartidas)"]);
});

test("heredado: spec con cita entre comillas, Log sin fecha y con línea de continuación", () => {
  const d = parseOdd(fx("legacy-tabla-ancha.md"), "x.md");
  assert.equal(d.specs[0].title, "Emitir factura");
  assert.match(d.specs[0].text, /^Usuario: "quiero emitir/);
  assert.deepEqual(d.log.map((e) => [e.id, e.date]), [["L1", ""], ["L2", "2026-04-02"], ["L3", ""]]);
  assert.deepEqual(d.log[1].cont, ["  Continuación: el repositorio usa el pool de pruebas."]);
});

test("heredado: viñeta R1 · …, encabezado ### T3 ✓ con su detalle y checkbox con referencia cruzada", () => {
  const t = byId(parseOdd(fx("legacy-vinetas.md"), "x.md"));
  assert.deepEqual([t.R1.done, t.R1.specs, t.R1.route, t.R1.commit, t.R1.title], [true, ["S1", "S2"], "worker", "7fb679e", "buscador con debounce"]);
  assert.deepEqual([t.R2.done, t.R2.notes], [false, ["risk: bajo"]]);
  assert.deepEqual([t.T3.done, t.T3.title, t.T3.specs, t.T3.body], [true, "índice de búsqueda", ["S1"], ["Detalle del índice: usa trigramas."]]);
  assert.equal(t.T4.done, false);
  assert.deepEqual([t.T5.specs, t.T5.route, t.T5.routeNote], [["S10"], "writer", "después de T4"]);
  assert.ok(t.T5.notes.includes("ref: S10 | C13 C14"));
  assert.ok(t.T5.notes.includes("resultado: ok"));
});

test("OpenSpec: tareas N.M y el grupo de su ## N. Nombre", () => {
  const d = parseOdd(fx("legacy-openspec.md"), "x.md");
  assert.deepEqual(d.tasks.map((x) => [x.id, x.done, x.group]), [["1.1", true, "Backend"], ["1.2", false, "Backend"], ["2.1", false, "Frontend"]]);
});

test("ayudas: S1–S3 se expande y las palabras de estado se normalizan", () => {
  assert.deepEqual(specsIn("S1–S3, S7"), ["S1", "S2", "S3", "S7"]);
  assert.deepEqual(["en curso", "in_progress", "bloqueada", "blocked", "descartada", "dropped", "hecha", "pendiente", "raro"].map(normStatus), ["in_progress", "in_progress", "blocked", "blocked", "dropped", "dropped", "done", "pending", null]);
});

test("sin secciones: documento vacío o sin ## Tasks no falla", () => {
  const d = parseOdd("", "vacio.md");
  assert.deepEqual([d.tasks.length, d.specs.length, d.log.length, d.progress.total], [0, 0, 0, 0]);
  assert.deepEqual(parseOdd("# solo titulo\n", "a.md").sections, { specs: false, tasks: false, log: false });
});
