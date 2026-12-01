// Unit tests for mods/flujo-logs/logs.js (pure log parser / merge / filter / windows: S23 / C29).
// Run:  node --test flujo/tests/logs/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const L = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-logs", "logs.js")).href);

const NOW = new Date(2026, 10, 28, 12, 0, 0).getTime(); // 2026-11-28 12:00:00 local
const at = (y, mo, d, h = 0, mi = 0, s = 0, ms = 0) => new Date(y, mo - 1, d, h, mi, s, ms).getTime();
const parse = (text, extra = {}) => L.parseText(text, { now: NOW, ...extra });
const ESC = "\u001b";

test("stripAnsi removes colours, OSC titles, charset selects and control characters", () => {
  assert.equal(L.stripAnsi(`${ESC}[2m2026${ESC}[0m ${ESC}[1;31mERR${ESC}[0m`), "2026 ERR");
  assert.equal(L.stripAnsi(`${ESC}]0;title\u0007hola${ESC}(B`), "hola");
  assert.equal(L.stripAnsi("a\u0000b\rc\td\ne"), "abc\td\ne");
  assert.equal(L.stripAnsi(null), "");
});

test("levelFrom maps words and numeric pino / bunyan levels", () => {
  const cases = { trace: "TRACE", VERBOSE: "TRACE", debug: "DEBUG", QUERY: "DEBUG", info: "INFO", SUCCESS: "INFO", warn: "WARN", WARNING: "WARN", error: "ERROR", ERR: "ERROR", severe: "ERROR", fatal: "FATAL", CRITICAL: "FATAL", panic: "FATAL", wat: "UNKNOWN", "": "UNKNOWN" };
  for (const [raw, want] of Object.entries(cases)) assert.equal(L.levelFrom(raw), want, raw);
  const nums = [[10, "TRACE"], [20, "DEBUG"], [30, "INFO"], [40, "WARN"], [50, "ERROR"], [60, "FATAL"], ["30", "INFO"], [35, "WARN"], [0, "TRACE"], [99, "FATAL"]];
  for (const [n, want] of nums) assert.equal(L.levelFrom(n), want, String(n));
  assert.equal(L.levelFrom(null), "UNKNOWN");
  assert.equal(L.levelFrom(undefined), "UNKNOWN");
});

test("LOGGER format [HH:MM:SS] LEVEL: msg (Vigia) groups the indented continuation lines", () => {
  const text = [
    "Started development server: http://localhost:3010",
    "[02:50:21] INFO: BD OK",
    "    tipoA: 12",
    "    tipoB: 7",
    "[02:50:21] INFO: Servidor escuchando",
    "    port: \"3010\"",
    "[04:20:20] INFO: <-- GET /api/salud",
    "[04:20:20] INFO: --> GET /api/salud 200 1ms",
    "",
  ].join("\n");
  const { entries, format } = parse(text);
  assert.equal(format, "logger");
  assert.equal(entries.length, 5);
  assert.equal(entries[0].level, "UNKNOWN"); // the header line has no head
  assert.equal(entries[0].message, "Started development server: http://localhost:3010");
  const bd = entries[1];
  assert.deepEqual([bd.format, bd.level, bd.time, bd.date, bd.message, bd.n, bd.lines.length], ["logger", "INFO", "02:50:21", "", "BD OK", 2, 3]);
  assert.equal(bd.text, "[02:50:21] INFO: BD OK\n    tipoA: 12\n    tipoB: 7");
  assert.equal(entries[2].lines.length, 2);
  assert.equal(entries[2].message, "Servidor escuchando");
  assert.equal(entries[4].message, "--> GET /api/salud 200 1ms"); // the "-->" is the message, not a separator
  // time-only lines are anchored to today
  assert.equal(bd.eff, at(2026, 11, 28, 2, 50, 21));
  assert.equal(bd.ts, null);
  assert.equal(entries[3].eff, at(2026, 11, 28, 4, 20, 20));
});

test("NOVA LOGGER lines: ANSI, icon, padded level, 24-space continuation", () => {
  const dim = `${ESC}[2m`, rs = `${ESC}[0m`, cy = `${ESC}[36m`, b = `${ESC}[1m`, rd = `${ESC}[31m`, yl = `${ESC}[33m`;
  const text = [
    `${dim}2026-11-28 03:42:48${rs} ${cy}▮${rs} ${b}INFO   ${rs} Verificando conexión a base de datos...`,
    `${dim}2026-11-28 03:42:49${rs} ${yl}⚠${rs} ${b}WARN   ${rs} Pool casi lleno`,
    `${dim}2026-11-28 03:42:50${rs} ${rd}✗${rs} ${b}ERROR  ${rs} Falló la consulta`,
    `${dim}${" ".repeat(24)}└─ {`,
    `${dim}${" ".repeat(24)}   "message": "timeout"`,
    `${dim}${" ".repeat(24)}}${rs}`,
    `${dim}2026-11-28 03:42:51${rs} ${cy}✓${rs} ${b}SUCCESS${rs} Listo`,
    `${dim}2026-11-28 03:42:52${rs} \u{1F4CA} ${b}QUERY  ${rs}SELECT compras (3 campos) (12ms)`,
  ].join("\n");
  const { entries, format } = parse(text);
  assert.equal(format, "iso");
  assert.deepEqual(entries.map((e) => e.level), ["INFO", "WARN", "ERROR", "INFO", "DEBUG"]);
  assert.equal(entries[0].message, "Verificando conexión a base de datos...");
  assert.equal(entries[0].date, "2026-11-28");
  assert.equal(entries[0].time, "03:42:48");
  assert.equal(entries[0].ts, at(2026, 11, 28, 3, 42, 48));
  assert.equal(entries[2].lines.length, 4); // the └─ block belongs to the ERROR entry
  assert.ok(!entries[2].text.includes(ESC));
  assert.equal(entries[3].message, "Listo");
  assert.equal(entries[4].message, "SELECT compras (3 campos) (12ms)");
});

test("ISO / LogScope style: millis, [thread], logger, T and Z", () => {
  const { entries } = parse([
    "2026-11-28 10:15:30.123 [main] INFO  com.acme.Server - Started in 2.1s",
    "2026-11-28 10:15:31,456 ERROR [worker-1] com.acme.Job: failed to run",
    "2026-11-28T10:15:32.5Z WARN disk almost full",
    "2026-11-28 10:15:33 [INFO] [http] listening",
  ].join("\n"));
  assert.deepEqual([entries[0].thread, entries[0].logger, entries[0].message, entries[0].level, entries[0].time], ["main", "com.acme.Server", "Started in 2.1s", "INFO", "10:15:30.123"]);
  assert.equal(entries[0].ts, at(2026, 11, 28, 10, 15, 30, 123));
  assert.deepEqual([entries[1].thread, entries[1].logger, entries[1].message, entries[1].level], ["worker-1", "com.acme.Job", "failed to run", "ERROR"]);
  assert.equal(entries[2].ts, Date.UTC(2026, 10, 28, 10, 15, 32, 500));
  assert.equal(entries[2].level, "WARN");
  assert.equal(entries[2].message, "disk almost full");
  assert.deepEqual([entries[3].level, entries[3].thread, entries[3].message], ["INFO", "http", "listening"]);
});

test("JSON lines: pino numeric level, bunyan, winston string level, epoch seconds, non-record JSON", () => {
  const t1 = 1764324930123;
  const { entries, format } = parse([
    JSON.stringify({ level: 50, time: t1, pid: 7, hostname: "h", name: "api", msg: "boom" }),
    JSON.stringify({ name: "svc", level: 30, msg: "hola", time: "2026-11-28T10:00:00.000Z" }),
    JSON.stringify({ level: "warn", message: "ojo", timestamp: "2026-11-28 10:00:05" }),
    JSON.stringify({ level: 20, time: 1764324930, msg: "segundos" }),
    JSON.stringify({ level: 60, msg: "caída", logger: "core", thread: "t1" }),
  ].join("\n"));
  assert.equal(format, "json");
  assert.deepEqual(entries.map((e) => e.level), ["ERROR", "INFO", "WARN", "DEBUG", "FATAL"]);
  assert.deepEqual([entries[0].logger, entries[0].message, entries[0].ts], ["api", "boom", t1]);
  assert.equal(entries[1].ts, Date.UTC(2026, 10, 28, 10, 0, 0));
  assert.equal(entries[2].ts, at(2026, 11, 28, 10, 0, 5));
  assert.equal(entries[3].ts, 1764324930000);
  assert.deepEqual([entries[4].logger, entries[4].thread, entries[4].message], ["core", "t1", "caída"]);
  assert.equal(entries[0].date.length, 10);
  // a JSON object with no level / msg / time is data: it joins the entry above it
  const data = parse([JSON.stringify({ level: 30, msg: "x", time: t1 }), '{"a":1,"b":2}'].join("\n"));
  assert.equal(data.entries.length, 1);
  assert.equal(data.entries[0].lines.length, 2);
});

test("JSON block (pretty-printed object) joins the previous entry", () => {
  const { entries } = parse([
    "2026-11-28 10:00:00 INFO payload",
    "{",
    '  "a": 1,',
    '  "b": [1, 2]',
    "}",
    "2026-11-28 10:00:01 INFO next",
  ].join("\n"));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].lines.length, 5);
});

test("Stack traces group into the entry that raised them", () => {
  const { entries } = parse([
    "2026-11-28 10:00:00 ERROR Unhandled rejection",
    "Error: boom",
    "    at run (C:\\app\\a.js:1:1)",
    "    at next (C:\\app\\b.js:2:2)",
    "Caused by: Error: inner",
    "    at x (y.js:1:1)",
    "2026-11-28 10:00:01 INFO recovered",
  ].join("\n"));
  assert.equal(entries.length, 3);
  assert.equal(entries[0].level, "ERROR");
  assert.equal(entries[1].lines.length, 5); // "Error: boom" is its own entry (ERROR by keyword) with its frames and the Caused by block
  assert.equal(entries[1].level, "ERROR");
  assert.equal(entries[2].message, "recovered");
  // frames directly under a head join it
  const direct = parse(["[10:00:00] ERROR: boom", "    at run (a.js:1:1)", "    at next (b.js:2:2)", "[10:00:01] INFO: ok"].join("\n"));
  assert.equal(direct.entries.length, 2);
  assert.equal(direct.entries[0].lines.length, 3);
});

test("Vite / npm / node plain lines: UNKNOWN, WARN and ERROR by keyword, 4+ space indent continues", () => {
  const { entries, format } = parse([
    "",
    "> beta-frontend@0.0.0 dev",
    "> vite",
    "",
    "(node:78516) [DEP0205] DeprecationWarning: `module.register()` is deprecated. Use `module.registerHooks()` instead.",
    "(Use `node --trace-deprecation ...` to show where the warning was created)",
    "",
    "  VITE v6.4.1  ready in 571 ms",
    "",
    "  ➜  Local:   http://localhost:5180/",
    "  ➜  Network: use --host to expose",
    "[vite] error: Failed to resolve import \"x\"",
    "Found 0 errors. Watching for file changes.",
    "    at Object.resolve (vite.js:1:1)",
  ].join("\n"));
  assert.equal(format, "plain");
  const by = (re) => entries.find((e) => re.test(e.message));
  assert.equal(by(/^> vite/).level, "UNKNOWN");
  assert.equal(by(/DeprecationWarning/).level, "WARN");
  assert.equal(by(/VITE v6/).level, "UNKNOWN");
  assert.equal(by(/VITE v6/).message, "VITE v6.4.1  ready in 571 ms");
  assert.equal(by(/Local:/).level, "UNKNOWN");
  assert.equal(by(/Failed to resolve/).level, "ERROR");
  const found = by(/Found 0 errors/);
  assert.equal(found.level, "UNKNOWN"); // "0 errors" is not an error
  assert.equal(found.lines.length, 2); // its indented frame joined it
  assert.ok(entries.every((e) => e.format === "plain"));
  assert.equal(entries[0].message, "> beta-frontend@0.0.0 dev"); // blank lines are skipped
});

test("plain lines with a 12-hour time (Vite, es/en locale) get a time and are ordered by it", () => {
  const { entries } = parse(["3:42:49 a. m. [vite] (client) Re-optimizing dependencies", "11:05:00 PM [vite] error: boom", "12:01:00 a. m. [vite] hmr update", "13:00:00 a. m. no es hora"].join("\n"));
  assert.deepEqual(entries.map((e) => [e.time, e.level]), [["03:42:49", "INFO"], ["23:05:00", "ERROR"], ["00:01:00", "INFO"], ["", "UNKNOWN"]]);
  assert.equal(entries[0].message, "[vite] (client) Re-optimizing dependencies");
  assert.equal(entries[0].format, "plain");
  // anchoring walks back from the newest: 00:01 is today, 23:05 can only be yesterday's, and 03:42 before it yesterday's too
  assert.equal(entries[2].eff, at(2026, 11, 28, 0, 1, 0));
  assert.equal(entries[1].eff, at(2026, 11, 27, 23, 5, 0));
  assert.equal(entries[0].eff, at(2026, 11, 27, 3, 42, 49));
});

test("generic [LEVEL] / LEVEL: / logfmt / npm / python heads", () => {
  const { entries, format } = parse([
    "[WARN] cache miss",
    "ERROR: no se pudo abrir",
    "npm WARN deprecated left-pad@1.0.0: use String.prototype.padStart",
    'time=2026-11-28T10:00:00Z level=error msg="bad thing" id=3',
    "WARNING:root:disk low",
    "INFO | listo",
  ].join("\n"));
  assert.equal(format, "generic");
  assert.deepEqual(entries.map((e) => e.level), ["WARN", "ERROR", "WARN", "ERROR", "WARN", "INFO"]);
  assert.equal(entries[0].message, "cache miss");
  assert.equal(entries[1].message, "no se pudo abrir");
  assert.equal(entries[2].logger, "npm");
  assert.equal(entries[3].message, "bad thing");
  assert.equal(entries[3].ts, Date.UTC(2026, 10, 28, 10, 0, 0));
  assert.deepEqual([entries[4].logger, entries[4].message], ["root", "disk low"]);
  assert.equal(entries[5].message, "listo");
});

test("detectFormat picks the dominant head format, plain when heads are rare", () => {
  const lines = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  assert.equal(L.detectFormat(lines(5, (i) => `[10:00:0${i}] INFO: x`)), "logger");
  assert.equal(L.detectFormat(lines(5, (i) => `2026-11-28 10:00:0${i} INFO x`)), "iso");
  assert.equal(L.detectFormat(lines(5, (i) => JSON.stringify({ level: 30, msg: String(i) }))), "json");
  assert.equal(L.detectFormat(lines(30, () => "just text")), "plain");
  assert.equal(L.detectFormat([]), "plain");
  assert.equal(L.detectFormat([...lines(1, () => "[10:00:00] INFO: x"), ...lines(200, () => "text")]), "plain");
});

test("CRLF text, blank lines and an empty text", () => {
  const { entries } = parse("[10:00:00] INFO: a\r\n\r\n[10:00:01] INFO: b\r\n");
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => !e.text.includes("\r")));
  assert.deepEqual(parse("").entries, []);
  assert.deepEqual(parse("\n\n").entries, []);
});

test("firstLine numbers the entries of a text that starts mid-file", () => {
  const { entries } = parse("[10:00:00] INFO: a\n[10:00:01] INFO: b", { firstLine: 101 });
  assert.deepEqual(entries.map((e) => e.n), [101, 102]);
});

test("time-only lines: a time later than now is yesterday's; times going backwards across midnight step a day back", () => {
  const justAfterMidnight = at(2026, 11, 28, 0, 10, 0);
  const { entries } = L.parseText(["[23:59:50] INFO: a", "[00:01:00] INFO: b", "[00:05:00] INFO: c"].join("\n"), { now: justAfterMidnight });
  assert.equal(entries[0].eff, at(2026, 11, 27, 23, 59, 50));
  assert.equal(entries[1].eff, at(2026, 11, 28, 0, 1, 0));
  assert.equal(entries[2].eff, at(2026, 11, 28, 0, 5, 0));
  // a long log whose times wrap twice
  const wrap = L.parseText(["[22:00:00] INFO: a", "[01:00:00] INFO: b", "[21:00:00] INFO: c", "[02:00:00] INFO: d"].join("\n"), { now: at(2026, 11, 28, 3, 0, 0) });
  assert.deepEqual(wrap.entries.map((e) => e.eff), [at(2026, 11, 26, 22, 0, 0), at(2026, 11, 27, 1, 0, 0), at(2026, 11, 27, 21, 0, 0), at(2026, 11, 28, 2, 0, 0)]);
});

test("entries without time take the instant of the entry above; a source with none takes fallbackTs", () => {
  const mixed = parse(["intro", "[10:00:00] INFO: a", "[10:00:00] INFO: b", "texto sin hora"].join("\n"));
  assert.equal(mixed.entries[0].eff, at(2026, 11, 28, 10, 0, 0)); // first one: the first known instant
  assert.equal(mixed.entries[3].eff, at(2026, 11, 28, 10, 0, 0)); // carried forward
  const none = parse("> vite\nready", { fallbackTs: 12345 });
  assert.deepEqual(none.entries.map((e) => e.eff), [12345, 12345]);
});

test("mergeSources orders by instant with a source column and does not touch its inputs", () => {
  const be = parse(["[10:00:00] INFO: be1", "[10:00:10] ERROR: be2"].join("\n")).entries;
  const fe = parse(["2026-11-28 10:00:05 INFO fe1", "2026-11-28 10:00:10 WARN fe2"].join("\n")).entries;
  const file = parse("2026-11-27 23:00:00 INFO ayer").entries;
  const beBefore = JSON.stringify(be);
  const rows = L.mergeSources([{ id: "sv:BE", label: "SV BE", entries: be }, { id: "sv:FE", label: "SV FE", entries: fe }, { id: "file:x", label: "x.log", entries: file }]);
  assert.deepEqual(rows.map((r) => r.message), ["ayer", "be1", "fe1", "be2", "fe2"]); // tie at 10:00:10: source order
  assert.deepEqual(rows.map((r) => r.sourceLabel), ["x.log", "SV BE", "SV FE", "SV BE", "SV FE"]);
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3, 4, 5]);
  assert.equal(rows[1].source, "sv:BE");
  assert.equal(JSON.stringify(be), beBefore);
  assert.ok(!("seq" in be[0]));
  assert.deepEqual(L.mergeSources([]), []);
});

const sample = () => parse([
  "[10:00:00] INFO: servidor listo",
  "[10:00:01] WARN: pool casi lleno",
  "[10:00:02] ERROR: falló /api/envios",
  "    at handler (envios.js:10:5)",
  "[10:00:03] DEBUG: query ok",
  "[10:00:04] INFO: GET /api/salud 200",
].join("\n")).entries;

test("compileFilter: plain text is a case-insensitive substring over the whole entry", () => {
  const es = sample();
  const f = (t) => L.filterEntries(es, { text: t }).map((e) => e.message);
  assert.deepEqual(f("SALUD"), ["GET /api/salud 200"]);
  assert.deepEqual(f("envios.js"), ["falló /api/envios"]); // a continuation line counts
  assert.equal(f("").length, 5);
  assert.equal(f("   ").length, 5);
  assert.deepEqual(f("/api/"), ["falló /api/envios", "GET /api/salud 200"]); // "/api/" alone is not a /regex/
});

test("compileFilter: /regex/ and /regex/flags, invalid regex reports an error and filters nothing", () => {
  const es = sample();
  const f = (t) => L.filterEntries(es, { text: t }).map((e) => e.message);
  assert.deepEqual(f("/^falló.*envios$/"), []); // anchors apply to the whole text (multi-line entry), not the first line
  assert.deepEqual(f("/GET|query/"), ["query ok", "GET /api/salud 200"]); // case-insensitive by default
  assert.deepEqual(f("/GET/"), ["GET /api/salud 200"]);
  assert.deepEqual(f("/get/i"), ["GET /api/salud 200"]);
  assert.deepEqual(f("/get/"), ["GET /api/salud 200"]); // no flags: i
  assert.deepEqual(f("/get/s"), []); // explicit flags replace the default
  const bad = L.compileFilter("/(/");
  assert.match(bad.error, /^Expresión inválida/);
  assert.equal(L.filterEntries(es, { text: bad }).length, 5);
  assert.equal(L.compileFilter("hola").error, null);
  assert.equal(L.compileFilter("").empty, true);
});

test("filterEntries combines level chips and text; countLevels follows the text but not the chips", () => {
  const es = sample();
  assert.deepEqual(L.filterEntries(es, { levels: new Set(["ERROR", "WARN"]) }).map((e) => e.level), ["WARN", "ERROR"]);
  assert.deepEqual(L.filterEntries(es, { levels: ["INFO"], text: "salud" }).map((e) => e.message), ["GET /api/salud 200"]);
  assert.deepEqual(L.filterEntries(es, { levels: [], text: "" }), []);
  assert.equal(L.filterEntries(es, { levels: null, text: "" }), es);
  const all = L.countLevels(es);
  assert.deepEqual(all, { TRACE: 0, DEBUG: 1, INFO: 2, WARN: 1, ERROR: 1, FATAL: 0, UNKNOWN: 0 });
  assert.deepEqual(L.countLevels(es, L.compileFilter("api")), { TRACE: 0, DEBUG: 0, INFO: 1, WARN: 0, ERROR: 1, FATAL: 0, UNKNOWN: 0 });
  assert.deepEqual(Object.keys(all), L.LEVELS);
});

test("lastWindow keeps the last N entries and reports how many are left out", () => {
  const es = Array.from({ length: 12 }, (_, i) => ({ n: i }));
  assert.deepEqual(L.lastWindow(es, 5), { entries: es.slice(7), hidden: 7 });
  assert.deepEqual(L.lastWindow(es, 12), { entries: es, hidden: 0 });
  assert.deepEqual(L.lastWindow(es, 50), { entries: es, hidden: 0 });
  assert.equal(L.WINDOW_ENTRIES, 5000);
  assert.equal(L.lastWindow(Array.from({ length: 5001 }, (_, i) => i)).hidden, 1);
});

test("sliceTail keeps the last rows drawn and counts the older ones", () => {
  const rows = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(L.sliceTail(rows, 4), { rows: [6, 7, 8, 9], older: 6 });
  assert.deepEqual(L.sliceTail(rows, 10), { rows, older: 0 });
  assert.deepEqual(L.sliceTail([], 4), { rows: [], older: 0 });
  assert.equal(L.sliceTail(rows, 0).rows.length, 1);
});

test("a window of 5000+ entries parses and the last 5000 are kept", () => {
  const text = Array.from({ length: 5200 }, (_, i) => `[10:00:00] INFO: línea ${i}`).join("\n");
  const { entries } = parse(text);
  assert.equal(entries.length, 5200);
  const w = L.lastWindow(entries);
  assert.equal(w.entries.length, 5000);
  assert.equal(w.hidden, 200);
  assert.equal(w.entries[0].message, "línea 200");
});

test("badge and entryText", () => {
  const es = sample();
  assert.equal(L.badge(es), "1 err");
  assert.equal(L.badge(es.filter((e) => e.level === "INFO")), "2");
  assert.equal(L.badge([]), "0");
  assert.equal(L.entryText(es[2]), "[10:00:02] ERROR: falló /api/envios\n    at handler (envios.js:10:5)");
  assert.deepEqual(L.LEVELS, ["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL", "UNKNOWN"]);
});

// ---- T12b (A-L4): lowercase levels at the head of a plain line ----------------------------------------------------
test("generic heads: `info: msg` / `debug: msg` in lower case read as INFO / DEBUG like the upper-case ones", () => {
  const e = L.parseText("info: servidor listo\ndebug: cache fría\nWARN: lleno\nerror: falló\n", { now: 0 }).entries;
  assert.deepEqual(e.map((x) => x.level), ["INFO", "DEBUG", "WARN", "ERROR"]);
  assert.deepEqual(e.map((x) => x.message), ["servidor listo", "cache fría", "lleno", "falló"]);
});
