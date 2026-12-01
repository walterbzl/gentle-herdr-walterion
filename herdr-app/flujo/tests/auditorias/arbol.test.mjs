// gentle-unico T16b: the per-agent tree of the Auditorías tab (mods/es-inspector/auditorias/arbol.js): run -> reporte -> VAL -> VALIDADO, `externa` runs,
// the revisor sub-tab, the events and the pending corrections. Pure: reports come from the real parser, runs are plain views.
// Run:  node --test flujo/tests/auditorias/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mods", "es-inspector", "auditorias");
const A = await import(pathToFileURL(path.join(mod, "arbol.js")).href);
const { parseReport } = await import(pathToFileURL(path.join(mod, "parser.js")).href);

const tbl = (rows) => `| ID | Hallazgo | Severidad | Estado | Commit |\n|---|---|---|---|---|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;
const rep = (file, text, mtimeMs) => ({ ...parseReport(text, { file, mtimeMs }), mtimeMs, repo: "p", root: "C:/p", path: `C:/p/agentes/auditorias/${file}` });
const T0 = Date.parse("2026-11-23T10:00:00");
const min = 60000;

const backend = rep("backend_001_20261122.md", `## Auditoría\n**Rama:** \`feat/T18\`\n\n### Estado\n${tbl([["A-01", "Secreto JWT", "🔴 Crítico", "REABIERTO", "—"], ["A-02", "Refresh sin revocar", "🟠 Alto", "PENDIENTE", "—"], ["A-03", "Caché", "🟠 Alto", "CORREGIDO", "02e0478"], ["A-04", "Comentarios", "🟢 Bajo", "RESUELTO", "8e6e8a"]])}\n### Resumen\nok\n`, T0 + 10 * min);
const movil = rep("movil_002_20261123.md", `## Auditoría móvil\n\n### Estado\n${tbl([["M-01", "Token", "🟠 Alto", "CORREGIDO", "a1b2c3d"]])}\n### Resumen\nok\n`, T0 + 30 * min);
const revisor = rep("revisor_003_20261123.md", `## Revisión\n**Auditoría revisada:** movil_002_20261123.md\n\n### Estado\n${tbl([["M-01", "Token", "🟠 Alto", "CORREGIDO", "a1b2c3d"]])}\n### Resumen\nok\n\n## Revisión 2026-11-23\nOK\n`, T0 + 50 * min);
const libre = rep("api_004_20261120.md", `## API\n\n### Estado\n${tbl([["B-01", "CORS abierto", "🟡 Medio", "PENDIENTE", "—"]])}`, T0 - 3 * 24 * 60 * min);
const tester = rep("tester_005_20261123.md", `## Pruebas\n\n### Estado\n${tbl([["P-01", "Falla pedidos", "🟠 Alto", "PENDIENTE", "—"]])}\n### Resumen\nSuites: 41 pasadas / 2 falladas.\n`, T0 + 20 * min);
const reports = [revisor, movil, backend, tester, libre];

const run = (id, agent, at, extra = {}) => ({ id, agent, scope: { id: "project", label: "Proyecto completo", text: "" }, root: "C:/p", name: `${agent} · p`, target: null, dry: false, startedAt: at, tabId: null, terminal: null, sessionId: null, end: null, ...extra });
const view = (r, state, report = null) => ({ run: r, state, elapsed: 1000, report, sessionId: null });
const r1 = run("r1", "auditor", T0);
const r2 = run("r2", "auditor", T0 + 20 * min);
const rv = run("r3", "revisor", T0 + 40 * min, { target: backend.path, end: { at: T0 + 55 * min, state: "terminada" } });
const views = [view(rv, "terminada", backend), view(r2, "terminada", movil), view(r1, "terminada", backend)];

test("auditor tree: runs newest first, each with its report; the report an agent never launched is an `externa` item; revisor_* and tester_* belong to other agents", () => {
  const t = A.buildTree({ agent: "auditor", views: [view(r2, "terminada", movil), view(r1, "terminada", backend)], reports });
  assert.deepEqual(t.items.map((i) => [i.run?.id ?? null, i.report.file, i.external]), [["r2", "movil_002_20261123.md", false], ["r1", "backend_001_20261122.md", false], [null, "api_004_20261120.md", true]]);
});

test("VAL: a revisor run that targeted the report -> cerrados a/b · regresiones r, PENDIENTE while findings are open; a revisor report that names the audit -> VALIDADO", () => {
  const t = A.buildTree({ agent: "auditor", views, reports: [revisor, movil, backend] });
  const byFile = Object.fromEntries(t.items.map((i) => [i.report.file, i]));
  const b = byFile["backend_001_20261122.md"].vals;
  assert.deepEqual(b.map((v) => [v.source, v.validated, A.resultLine(v.result)]), [["run", false, "cerrados 2/4 · regresiones 1"]]);
  const m = byFile["movil_002_20261123.md"].vals;
  assert.deepEqual(m.map((v) => [v.source, v.validated, v.report.file]), [["informe", true, "revisor_003_20261123.md"]]);
  assert.equal(A.hhmm(NaN), "—");
});

test("revisor tree: a run -> the report it validated -> its result; an external revisor report validated the report it names", () => {
  const t = A.buildTree({ agent: "revisor", views, reports: [revisor, movil, backend] });
  assert.deepEqual(t.items.map((i) => [i.run?.id ?? null, i.report.file, i.external, i.vals.map((v) => v.validated)]), [["r3", "backend_001_20261122.md", false, [false]], [null, "movil_002_20261123.md", true, [true]]]);
});

test("tester tree and its pass/fail summary; summaries of the other agents", () => {
  const t = A.buildTree({ agent: "tester", views: [], reports });
  assert.deepEqual(t.items.map((i) => [i.report.file, i.external]), [["tester_005_20261123.md", true]]);
  assert.equal(A.reportSummary(tester, "tester"), "pasadas 41 · falladas 2");
  assert.equal(A.reportSummary(backend, "auditor"), "críticos 1 · altos 1 · pendientes 2");
  assert.deepEqual(t.corrections.map((c) => c.finding.id), ["P-01"]);
});

test("events: lanzada · en curso · reporte creado · validado, in that order; an external report has no `lanzada`", () => {
  const live = A.buildTree({ agent: "auditor", views: [view(r1, "en curso", null)], reports: [] }).items[0];
  assert.deepEqual(live.events.map((e) => e.label), ["lanzada", "en curso"]);
  const done = A.buildTree({ agent: "auditor", views: [view(r2, "terminada", movil)], reports: [revisor, movil] }).items[0];
  assert.deepEqual(done.events.map((e) => e.label), ["lanzada", "reporte creado", "validado"]);
  const ext = A.buildTree({ agent: "auditor", views: [], reports: [libre] }).items[0];
  assert.deepEqual(ext.events.map((e) => e.label), ["reporte creado"]);
});

test("corrections: open findings (PENDIENTE / REABIERTO) worst first with their source report; closed ones never appear", () => {
  const t = A.buildTree({ agent: "auditor", views: [view(r1, "terminada", backend)], reports: [backend, libre] });
  assert.deepEqual(t.corrections.map((c) => [c.finding.id, c.reopened, c.report.file]), [["A-01", true, "backend_001_20261122.md"], ["A-02", false, "backend_001_20261122.md"], ["B-01", false, "api_004_20261120.md"]]);
  assert.deepEqual(A.buildTree({ agent: "auditor", views: [], reports: [movil] }).corrections, []);
});

test("the parser exposes the other reports a report names (refs) and ejecuciones sends revisor_* files to the Revisor", async () => {
  assert.deepEqual(revisor.refs, ["movil_002_20261123.md"]);
  assert.deepEqual(backend.refs, []);
  const E = await import(pathToFileURL(path.join(mod, "ejecuciones.js")).href);
  assert.deepEqual(["tester_1_20261101.md", "revisor_3_20261101.md", "backend_1_20261101.md"].map(E.agentOfFile), ["tester", "revisor", "auditor"]);
});

test("correctionPrompt names the ID, the report and a Conventional Commit with the ID", async () => {
  const P = await import(pathToFileURL(path.join(mod, "prompts.js")).href);
  const text = P.correctionPrompt({ finding: { id: "A-02", title: "Refresh sin revocar", severity: "Alto" }, report: { file: "backend_001_20261122.md", root: "C:/p" } });
  assert.match(text, /^Corrige el hallazgo A-02 «Refresh sin revocar» \(severidad Alto\) del informe agentes\/auditorias\/backend_001_20261122\.md \(repositorio C:\/p\)\./);
  assert.match(text, /fix\(auditoria\): <qué corregiste> \[A-02\]/);
});
