// Tests for the canonical server log line in mods/flujo-logs/logs.js (flujo-agentes S28 / T35):
//   YYYY-MM-DD HH:mm:ss.SSS [<reqId|->] LEVEL logger.name - message
// Run:  node --test flujo/tests/logs/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const L = await import(pathToFileURL(path.join(home, "mods", "flujo-logs", "logs.js")).href);
const N = await import(pathToFileURL(path.join(home, "flujo", "flujo-log.mjs")).href);

const NOW = new Date(2026, 10, 28, 12, 0, 0).getTime();
const at = (y, mo, d, h = 0, mi = 0, s = 0, ms = 0) => new Date(y, mo - 1, d, h, mi, s, ms).getTime();
const parse = (text, extra = {}) => L.parseText(text, { now: NOW, ...extra });

const START = "2026-11-28 05:24:43.000 [-] INFO  nova.be - Servidor iniciado exitosamente";

test("canonical is a known format, preferred when the line matches", () => {
  assert.ok(L.FORMATS.includes("canonical"));
  const h = L.parseHead(START);
  assert.equal(h.format, "canonical");
  assert.equal(L.parseText(START, { now: NOW }).format, "canonical");
});

test("canonical fields: date, time with ms, level, empty thread for [-], logger, message", () => {
  const { entries, format } = parse(START);
  assert.equal(format, "canonical");
  assert.equal(entries.length, 1);
  const e = entries[0];
  assert.equal(e.format, "canonical");
  assert.equal(e.date, "2026-11-28");
  assert.equal(e.time, "05:24:43.000");
  assert.equal(e.level, "INFO");
  assert.equal(e.thread, "");
  assert.equal(e.logger, "nova.be");
  assert.equal(e.message, "Servidor iniciado exitosamente");
  assert.equal(e.ts, at(2026, 11, 28, 5, 24, 43, 0));
  assert.equal(e.eff, e.ts);
  assert.equal(e.n, 1);
});

test("canonical reqId goes to thread; every level incl. padding WARN/ERROR/FATAL; dotted and underscore loggers", () => {
  const text = [
    "2026-11-28 05:24:44.120 [r-1234] DEBUG nova.http.router - GET /api/salud",
    "2026-11-28 05:24:44.121 [abc-9] WARN  nova.db - consulta lenta",
    "2026-11-28 05:24:44.122 [abc-9] ERROR nova_db.pool - se cayó la conexión - reintentando",
    "2026-11-28 05:24:44.123 [-] FATAL app - fin",
    "2026-11-28 05:24:44.124 [-] TRACE _x.y1 - t",
  ].join("\n");
  const { entries, format } = parse(text);
  assert.equal(format, "canonical");
  assert.deepEqual(entries.map((e) => e.level), ["DEBUG", "WARN", "ERROR", "FATAL", "TRACE"]);
  assert.deepEqual(entries.map((e) => e.thread), ["r-1234", "abc-9", "abc-9", "", ""]);
  assert.deepEqual(entries.map((e) => e.logger), ["nova.http.router", "nova.db", "nova_db.pool", "app", "_x.y1"]);
  assert.equal(entries[2].message, "se cayó la conexión - reintentando"); // only the first " - " separates the logger
  assert.deepEqual(entries.map((e) => e.time), ["05:24:44.120", "05:24:44.121", "05:24:44.122", "05:24:44.123", "05:24:44.124"]);
});

test("canonical: 2-space-indented continuation lines append to the previous entry", () => {
  const text = [
    "2026-11-28 05:24:45.000 [r-7] ERROR nova.be - fallo al procesar",
    "  Error: boom",
    "  at x (file.js:1:1)",
    "  clave: valor",
    "  ERROR: texto que parece cabecera",
    "      más sangría",
    "2026-11-28 05:24:46.000 [-] INFO  nova.be - sigue",
  ].join("\n");
  const { entries } = parse(text);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].lines.length, 6);
  assert.equal(entries[0].level, "ERROR");
  assert.match(entries[0].text, /Error: boom\n {2}at x/);
  assert.equal(entries[0].message, "fallo al procesar");
  assert.equal(entries[1].n, 7);
  assert.equal(entries[1].lines.length, 1);
});

test("non-matching canonical lookalikes are not canonical (lower-case level, bad logger, missing brackets)", () => {
  for (const line of [
    "2026-11-28 05:24:43.000 [-] info  nova.be - x",
    "2026-11-28 05:24:43.000 [-] INFO  Nova.Be - x",
    "2026-11-28 05:24:43.000 INFO  nova.be - x",
    "2026-11-28 05:24:43 [-] INFO  nova.be - x",
  ]) {
    const h = L.parseHead(line);
    assert.notEqual(h?.format, "canonical", line);
  }
});

test("mixed file: canonical + legacy lines; each line keeps its format, the dominant one is the source format", () => {
  const text = [
    "2026-11-28 05:24:43.000 [-] INFO  nova.be - uno",
    "2026-11-28 05:24:43.500 [r-2] WARN  nova.be - dos",
    "2026-11-28 05:24:44.000 INFO  [main] com.acme.Svc - legacy iso",
    "[05:24:45] INFO: legacy logger",
    "2026-11-28 05:24:46.000 [-] ERROR nova.be - tres",
  ].join("\n");
  const { entries, format } = parse(text);
  assert.equal(format, "canonical");
  assert.deepEqual(entries.map((e) => e.format), ["canonical", "canonical", "iso", "logger", "canonical"]);
  assert.equal(entries[2].thread, "main");
  assert.equal(entries[3].level, "INFO");
  assert.equal(entries[4].message, "tres");
  // a legacy-dominant file stays legacy
  const legacy = ["[05:24:45] INFO: a", "[05:24:46] INFO: b", "[05:24:47] INFO: c", START].join("\n");
  assert.equal(parse(legacy).format, "logger");
});

test("merge ordering uses the millisecond: interleaved canonical sources sort by ms, ties by source then line", () => {
  const a = parse([
    "2026-11-28 05:24:43.100 [-] INFO  a.be - a1",
    "2026-11-28 05:24:43.300 [-] INFO  a.be - a3",
    "2026-11-28 05:24:43.500 [-] INFO  a.be - a5",
  ].join("\n")).entries;
  const b = parse([
    "2026-11-28 05:24:43.200 [r-1] INFO  b.fe - b2",
    "2026-11-28 05:24:43.300 [r-1] INFO  b.fe - b3",
    "2026-11-28 05:24:43.499 [r-1] INFO  b.fe - b4",
  ].join("\n")).entries;
  const rows = L.mergeSources([{ id: "BE", label: "BE", entries: a }, { id: "FE", label: "FE", entries: b }]);
  assert.deepEqual(rows.map((r) => r.message), ["a1", "b2", "a3", "b3", "b4", "a5"]);
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3, 4, 5, 6]);
  assert.equal(rows[1].eff - rows[0].eff, 100);
});

test("flujo-log.mjs normalizer output (--logger demo.be, 5 sample lines) is read as canonical", () => {
  const sample = [
    "[02:50:21] INFO: BD OK",
    "Started development server: http://localhost:3010",
    "[02:50:22] WARN: cache fria",
    "[02:50:23] ERROR: algo fallo",
    "    at x (file.js:1:1)",
    "listo",
  ].join("\n");
  const out = N.normalizeText(sample, { logger: "demo.be", now: () => new Date(2026, 10, 28, 2, 50, 30, 123) });
  assert.ok(out.length >= 5, out.join("\n"));
  const { entries, format } = L.parseText(out.join("\n"), { now: NOW });
  assert.equal(format, "canonical");
  assert.ok(entries.length >= 5);
  for (const e of entries) {
    assert.equal(e.format, "canonical", e.lines[0]);
    assert.equal(e.logger, "demo.be");
    assert.equal(e.thread, "");
    assert.match(e.time, /^\d\d:\d\d:\d\d\.\d{3}$/);
  }
  assert.ok(entries.some((e) => e.level === "WARN"));
  assert.ok(entries.some((e) => e.level === "ERROR"));
});
