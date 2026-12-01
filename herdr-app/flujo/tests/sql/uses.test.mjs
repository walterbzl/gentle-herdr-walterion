// flujo-sql/uses.js: where objects are used and what is called without a local definition (S21 / C28). No I/O.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const U = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "uses.js")).href);
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "defs.js")).href);

const objs = (...names) => names.map((n) => ({ key: n.toLowerCase(), name: n }));

test("whole-word match in a SQL string, with file:line and the line text", () => {
  const r = U.scanUsages([{ rel: "src/a.ts", text: "const x = 1;\nconst q = 'SELECT * FROM adq_fn_listar($1)';\nconst y = adq_fn_listar_mas;" }], objs("adq_fn_listar"));
  const u = r.uses.get("adq_fn_listar");
  assert.equal(u.length, 1, "adq_fn_listar_mas is another word");
  assert.deepEqual({ file: u[0].file, line: u[0].line, text: u[0].text, test: u[0].test, comment: u[0].comment, sql: u[0].sql }, {
    file: "src/a.ts", line: 2, text: "const q = 'SELECT * FROM adq_fn_listar($1)';", test: false, comment: false, sql: true,
  });
});

test("config string: sql: { listar: 'adq_fn_listar_estados_oc' } is a usage (not an SQL call)", () => {
  const r = U.scanUsages([{ rel: "src/catalogos.configuracion.ts", text: "export const c = {\n  sql: { listar: 'adq_fn_listar_estados_oc', crear: 'adq_spc_crear_estado_oc' },\n};" }], objs("adq_fn_listar_estados_oc", "adq_spc_crear_estado_oc"));
  assert.equal(r.uses.get("adq_fn_listar_estados_oc")[0].line, 2);
  assert.equal(r.uses.get("adq_fn_listar_estados_oc")[0].sql, false);
  assert.equal(r.uses.get("adq_spc_crear_estado_oc")[0].line, 2);
});

test("Prisma tagged template and a multi-line template: the line of the name is reported", () => {
  const text = "const f = await db.$queryRaw<X[]>`\n  SELECT * FROM gamma_listar_historial_cambios(\n    ${a}::text,\n    ${b}::bigint\n  )\n`;";
  const r = U.scanUsages([{ rel: "src/h.repositorio.ts", text }], objs("gamma_listar_historial_cambios"));
  const u = r.uses.get("gamma_listar_historial_cambios");
  assert.equal(u.length, 1);
  assert.equal(u[0].line, 2);
  assert.equal(u[0].sql, true);
});

test("case-insensitive for SQL (UPPERCASE name) and several usages in one file", () => {
  const r = U.scanUsages([{ rel: "src/a.js", text: "q('CALL ADQ_SPC_X(1)');\nq('CALL adq_spc_x(2)');\nq('CALL adq_spc_x(3)') // adq_spc_x again on the same line" }], objs("adq_spc_x"));
  assert.deepEqual(r.uses.get("adq_spc_x").map((u) => u.line), [1, 2, 3]);
});

test("comment-only lines are recorded as comment mentions, not as usage", () => {
  const r = U.scanUsages([{ rel: "src/a.ts", text: "// adq_fn_a hace algo\n/**\n * adq_fn_a otra vez\n */\nconst x = 'adq_fn_a';" }], objs("adq_fn_a"));
  const u = r.uses.get("adq_fn_a");
  assert.deepEqual(u.map((x) => [x.line, x.comment]), [[1, true], [3, true], [5, false]]);
});

test("test files are flagged (not dropped) and isTestFile recognises the usual places", () => {
  assert.equal(U.isTestFile("src/a.test.ts"), true);
  assert.equal(U.isTestFile("src/a.spec.js"), true);
  assert.equal(U.isTestFile("test/x.js"), true);
  assert.equal(U.isTestFile("src/__tests__/x.js"), true);
  assert.equal(U.isTestFile("src/tickets/tickets.repositorio.ts"), false);
  const r = U.scanUsages([{ rel: "src/a.test.ts", text: "q('SELECT adq_fn_a()')" }, { rel: "src/a.ts", text: "q('SELECT adq_fn_a()')" }], objs("adq_fn_a"));
  assert.deepEqual(r.uses.get("adq_fn_a").map((u) => [u.file, u.test]), [["src/a.test.ts", true], ["src/a.ts", false]]);
});

test("skipDirs: catalog files next to the definitions never count", () => {
  const r = U.scanUsages([{ rel: "src/bd/definiciones/orden.ts", text: "export const ORDEN = ['adq_fn_a'];" }, { rel: "src/x.ts", text: "q('adq_fn_a')" }], objs("adq_fn_a"), { skipDirs: ["src/bd/definiciones/"] });
  assert.deepEqual(r.uses.get("adq_fn_a").map((u) => u.file), ["src/x.ts"]);
  assert.equal(r.filesScanned, 1);
});

test("undefined-local calls: CALL, SELECT/FROM function(, FROM view-looking name; builtins, tables and defined names are left out", () => {
  const text = [
    "q('CALL spc_externo($1)');",
    "q('SELECT * FROM fn_externa_sola($1)');",
    "q('SELECT fn_en_select($1)');",
    "q('SELECT * FROM vw_externa');",
    "q('SELECT * FROM public.vista_otra v JOIN clientes c ON true');",
    "q('SELECT now(), count(*) FROM clientes JOIN generate_series(1, 2) g ON true');",
    "q('SELECT to_char(x) FROM pg_get_serial_sequence(a)');",
    "q('SELECT * FROM adq_fn_definida(1)');",
    "// CALL spc_comentada($1)",
    "const y = Array.from (xs); import z from 'y';",
    "q('SELECT * FROM tabla_normal');",
  ].join("\n");
  const r = U.scanUsages([{ rel: "src/a.ts", text }], objs("adq_fn_definida"));
  assert.deepEqual(r.undefined.map((u) => [u.name, u.kind, u.uses.map((x) => x.line)]), [
    ["fn_en_select", "function", [3]],
    ["fn_externa_sola", "function", [2]],
    ["spc_externo", "procedure", [1]],
    ["vista_otra", "view", [5]],
    ["vw_externa", "view", [4]],
  ]);
});

test("sqlCallers: which definitions mention which (comments ignored, strings kept)", () => {
  const cat = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `
    CREATE FUNCTION fn_base() RETURNS int LANGUAGE sql AS 'select 1';
    CREATE FUNCTION fn_usa() RETURNS int LANGUAGE sql AS $$ SELECT fn_base() -- fn_comentada()
    $$;
    CREATE FUNCTION fn_comentada() RETURNS int LANGUAGE sql AS 'select 1';
    CREATE VIEW vw_x AS SELECT fn_base() AS b;
  ` }]);
  const c = U.sqlCallers(cat.objects, D.stripComments);
  assert.deepEqual(c.get("fn_base").map((x) => x.name).sort(), ["fn_usa", "vw_x"]);
  assert.equal(c.get("fn_comentada"), undefined);
});

test("snippetOf: a window of lines around the hit, clamped to the file", () => {
  const text = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join("\n");
  const s = U.snippetOf(text, 10, 5, 9);
  assert.equal(s.lines.length, 15);
  assert.deepEqual([s.from, s.to, s.hit], [5, 19, 10]);
  assert.equal(s.lines[5].text, "l10");
  const top = U.snippetOf(text, 2, 5, 9);
  assert.equal(top.from, 1);
  const end = U.snippetOf(text, 30, 5, 9);
  assert.equal(end.to, 30);
});

test("a name built at run time (`${base}_json`) counts as a usage of <base>_json when <base> is named in the same file", () => {
  const text = "const F = { packing: 'rc_proc_c_reporte_packing' };\nconst q = `SELECT ${F[m]}_json($1)::text AS reporte`;\nconst z = `SELECT ${otra}_json($1)`;";
  const r = U.scanUsages([{ rel: "src/reportes.js", text }], objs("rc_proc_c_reporte_packing", "rc_proc_c_reporte_packing_json", "rc_proc_c_otro_json"));
  assert.deepEqual(r.uses.get("rc_proc_c_reporte_packing").map((u) => u.line), [1]);
  assert.deepEqual(r.uses.get("rc_proc_c_reporte_packing_json").map((u) => [u.line, u.dynamic]), [[2, true], [3, true]], "every `${...}_json` of a file that names the base (a heuristic, marked dynamic)");
  assert.equal(r.uses.get("rc_proc_c_otro_json"), undefined, "its base is not in the file: no guess");
});
