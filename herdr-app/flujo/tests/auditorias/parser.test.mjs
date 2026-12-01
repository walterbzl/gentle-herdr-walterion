// gentle-unico T10d: the pure parser of agentes/auditorias/*.md (mods/es-inspector/auditorias/parser.js) on fixture markdown.
// Run:  node --test flujo/tests/auditorias/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "..", "..", "mods", "es-inspector", "auditorias");
const P = await import(pathToFileURL(path.join(dir, "parser.js")).href);
const fx = (name) => fs.readFileSync(path.join(here, "fixtures", name), "utf8");
const report = (name, mtimeMs = null) => P.parseReport(fx(name), { file: name, mtimeMs });

test("file names: <nombre>_<NNN>_<AAAAMMDD>.md, a calendar date, anything else keeps its name without a date", () => {
  const a = P.parseFileName("agentes/auditorias/auditoria-tdd_001_20261111.md");
  assert.deepEqual([a.file, a.name, a.number, a.date], ["auditoria-tdd_001_20261111.md", "auditoria-tdd", 1, new Date(2026, 10, 11).getTime()]);
  assert.equal(P.parseFileName("a_b_012_20260101.md").name, "a_b");
  assert.equal(P.parseFileName("x_001_20261345.md").date, null, "month 13 is not a date");
  const odd = P.parseFileName("libre.md");
  assert.deepEqual([odd.name, odd.number, odd.date], ["libre", null, null]);
});

test("severities: emoji, words, accents, case and single letters; unknown text is `other`", () => {
  const cases = { "🔴 Crítico": "critical", "CRÍTICO": "critical", "C": "critical", "🟠 Alto": "high", "ALTA": "high", "high": "high", "🟡 Medio": "medium", "media": "medium", "🟢 Bajo": "low", "Baja": "low", "B": "low", "urgentísimo": "other", "": "other", "—": "other" };
  for (const [text, want] of Object.entries(cases)) assert.equal(P.severityOf(text), want, text);
});

test("states: PENDIENTE / REABIERTO are open, closed words are closed, an unknown state is never hidden as closed", () => {
  const kind = (t) => P.estadoOf(t).kind;
  assert.equal(kind("PENDIENTE"), "pending");
  assert.equal(kind("Pendiente"), "pending");
  assert.equal(kind("REABIERTO"), "reopened");
  for (const t of ["CORREGIDO", "Resuelto", "NO APLICA", "no aplica", "cerrado"]) assert.equal(kind(t), "closed", t);
  assert.equal(kind(""), "other");
  assert.equal(kind("¿?"), "other");
  assert.ok(P.isOpen(P.estadoOf("¿?")) && !P.isOpen(P.estadoOf("CORREGIDO")));
});

test("well-formed auditor report: rows, escaped pipe, stats, scope chip from `Rama`, accents kept", () => {
  const r = report("backend_001_20261110.md");
  assert.equal(r.kind, "auditor");
  assert.equal(r.status, "pending");
  assert.equal(r.scope, "feat/T18-pedidos");
  assert.equal(r.ageAt, new Date(2026, 10, 10).getTime(), "age from the date of the file name, not the mtime");
  assert.deepEqual(r.rows.map((x) => [x.id, x.severity, x.estado.kind, x.commit]), [
    ["A-01", "critical", "pending", ""],
    ["A-02", "high", "reopened", ""],
    ["A-03", "high", "closed", "02e0478"],
    ["A-04", "low", "closed", "8e6e8ac"],
  ]);
  assert.equal(r.rows[1].title, "Refresh token sin revocar | rotación");
  assert.deepEqual([r.stats.total, r.stats.pending, r.stats.closed, r.stats.reopened, r.stats.critical, r.stats.high], [4, 2, 2, 1, 1, 1]);
  assert.match(r.resumen, /autenticación/);
  assert.equal(r.title, "Reporte de Auditoría — Backend Ñandú");
  assert.equal(P.summaryLine(r), "críticos 1 · altos 1 · pendientes 2");
});

test("a closed report with a Revisión section is a revisor report: `cerrados a/b · regresiones r`, green, `Módulo` chip, blank line before the table", () => {
  const r = report("cerrado_002_20261111.md");
  assert.equal(r.kind, "revisor");
  assert.equal(r.status, "closed");
  assert.equal(r.scope, "módulo api");
  assert.equal(r.rows.length, 2);
  assert.equal(P.summaryLine(r), "cerrados 2/2 · regresiones 0");
  assert.equal(P.parseReport("## x\n### Estado\n| ID | Hallazgo | Severidad | Estado | Commit |\n|---|---|---|---|---|\n| A-01 | t | 🟠 Alto | REABIERTO | — |\n| A-02 | t | 🟠 Alto | RESUELTO | — |\n", { file: "revisor_001_20261101.md" }).kind, "revisor");
  const rev = P.parseReport("## x\n| ID | Hallazgo | Severidad | Estado | Commit |\n|---|---|---|---|---|\n| A-01 | t | 🟠 Alto | REABIERTO | — |\n| A-02 | t | 🟠 Alto | RESUELTO | — |\n", { file: "revisor_001_20261101.md" });
  assert.equal(P.summaryLine(rev), "cerrados 1/2 · regresiones 1");
});

test("missing Estado table (other tables do not count): status unknown, Resumen first line, `Rama base` chip, mtime for the age when the name has no date", () => {
  const r = report("sintabla_003_20261112.md");
  assert.equal(r.status, "unknown");
  assert.deepEqual(r.rows, []);
  assert.equal(r.scope, "main");
  assert.equal(P.summaryLine(r), "Los usuarios de iPhone reportaron que no podían guardar.");
  const libre = report("libre.md", 1700000000000);
  assert.equal(libre.ageAt, 1700000000000);
  assert.equal(libre.scope, "");
  assert.equal(P.summaryLine(libre), "sin tabla Estado");
  assert.equal(P.parseReport("", { file: "x.md" }).ageAt, null);
});

test("odd tables: columns in any order, PR chip, short rows, blank rows, unknown severity and state", () => {
  const r = report("raros_004_20261113.md");
  assert.equal(r.scope, "PR #14");
  assert.deepEqual(r.rows.map((x) => [x.id, x.title, x.severity, x.estado.kind]), [
    ["X-1", "Sin id", "critical", "pending"],
    ["X-2", "Sev rara", "other", "closed"],
    ["X-3", "Corto", "other", "other"],
  ]);
  assert.equal(r.rows[1].severityText, "urgentísimo");
  assert.equal(r.status, "pending");
  assert.equal(r.stats.pending, 2);
});

test("BOM and CRLF line endings parse like LF", () => {
  const r = report("crlf_005_20261114.md");
  assert.equal(r.scope, "release/1.2");
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].title, "Línea CRLF acentuación ñ á");
  assert.equal(r.status, "pending");
});

test("garbage never throws", () => {
  for (const t of [null, undefined, "|", "| ID | Estado |", "| ID | Estado |\n|---|---|", "##", "| ID | Estado |\n|---|---|\n|", "\u0000\u0001"]) {
    const r = P.parseReport(t, { file: "z.md" });
    assert.ok(["unknown", "pending", "closed"].includes(r.status));
  }
  assert.equal(P.parseReport("| ID | Estado |\n|---|---|", { file: "z.md" }).status, "unknown", "a table with no rows has no state to show");
});
