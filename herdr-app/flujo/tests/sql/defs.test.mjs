// flujo-sql/defs.js: the SQL definition parser (flujo-agentes S21 / C28). Pure fixtures, no database, no network.
// Run: node --test flujo/tests/sql/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "defs.js")).href);
const FIX = path.join(here, "fixtures", "proj");
const readFix = (rel) => fs.readFile(path.join(FIX, rel), "utf8");
const find = (cat, name) => cat.objects.find((o) => o.name === name);

test("one object per file: header block parsed (nombre, Descripción con continuación, Creado, Última edición, Prueba)", async () => {
  const text = await readFix("back/src/bd/definiciones/adq_fn_listar_cosas.sql");
  const ops = D.parseSqlFile(text);
  assert.equal(ops.length, 1);
  const o = ops[0];
  assert.equal(o.op, "create");
  assert.equal(o.kind, "function");
  assert.equal(o.name, "adq_fn_listar_cosas");
  assert.equal(o.header.nombre, "adq_fn_listar_cosas");
  assert.equal(o.header.descripcion, "una página de cosas con cursor. Sigue en la segunda línea.");
  assert.equal(o.header.creado, "2026-01-01 · alguien · primera versión");
  assert.equal(o.header.ultimaEdicion, "2026-01-02 · alguien · agrega p_limite");
  assert.equal(o.header.prueba, "SELECT * FROM adq_fn_listar_cosas(1, 'todas', p_limite => 5);");
  assert.equal(o.line, 9, "line of the CREATE statement");
});

test("function: typed params with DEFAULT, RETURNS TABLE, LANGUAGE, volatility; a comment mentioning DEFAULT is not a default", async () => {
  const cat = D.buildCatalog([{ rel: "x/bd/definiciones/adq_fn_listar_cosas.sql", text: await readFix("back/src/bd/definiciones/adq_fn_listar_cosas.sql") }]);
  const o = find(cat, "adq_fn_listar_cosas");
  assert.deepEqual(o.params.map((p) => [p.mode, p.name, p.type, p.default]), [
    ["IN", "p_usuario_id", "integer", null],
    ["IN", "p_bandeja", "text", null],
    ["IN", "p_filtros", "jsonb", "'{}'"],
    ["IN", "p_descendente", "boolean", "false"],
    ["IN", "p_cursor_id", "integer", "NULL"],
    ["IN", "p_limite", "integer", "50"],
  ]);
  assert.equal(o.returns, "TABLE (id integer, valor text)");
  assert.equal(o.language, "sql");
  assert.equal(o.volatility, "stable");
  assert.equal(o.description, "una página de cosas con cursor. Sigue en la segunda línea.");
  assert.equal(o.prueba, "SELECT * FROM adq_fn_listar_cosas(1, 'todas', p_limite => 5);");
  assert.match(o.definition, /^CREATE FUNCTION adq_fn_listar_cosas\(/);
  assert.ok(!o.definition.includes("\r"), "definition is normalized to \\n");
  assert.equal(find(cat, "no_soy_real"), undefined, "a CREATE inside a string is not an object");
});

test("procedure with INOUT / OUT params; the body's text never becomes an object", async () => {
  const cat = D.buildCatalog([{ rel: "x/bd/definiciones/adq_spc_crear_cosa.sql", text: await readFix("back/src/bd/definiciones/adq_spc_crear_cosa.sql") }]);
  const o = find(cat, "adq_spc_crear_cosa");
  assert.equal(o.kind, "procedure");
  assert.deepEqual(o.params.map((p) => [p.mode, p.name, p.type, p.default]), [
    ["IN", "p_creador_id", "integer", null],
    ["IN", "p_datos", "jsonb", null],
    ["INOUT", "p_cosa_id", "integer", "NULL"],
    ["OUT", "p_aviso", "text", null],
  ]);
  assert.equal(o.returns, null);
  assert.equal(o.language, "plpgsql");
  assert.equal(cat.objects.length, 1);
});

test("view: kind view, header Prueba; materialized views are views flagged materialized", async () => {
  const cat = D.buildCatalog([
    { rel: "x/bd/definiciones/adq_vw_cosa.sql", text: await readFix("back/src/bd/definiciones/adq_vw_cosa.sql") },
    { rel: "m/migrations/001.sql", text: "CREATE MATERIALIZED VIEW public.mv_resumen AS SELECT 1;\nCREATE OR REPLACE VIEW vista_b(a, b) AS SELECT 1, 2;" },
  ]);
  const v = find(cat, "adq_vw_cosa");
  assert.equal(v.kind, "view");
  assert.equal(v.materialized, false);
  assert.equal(v.prueba, "SELECT * FROM adq_vw_cosa LIMIT 5;");
  const mv = find(cat, "mv_resumen");
  assert.equal(mv.kind, "view");
  assert.equal(mv.materialized, true);
  assert.equal(mv.schema, "public");
  assert.equal(D.typeLabel(mv), "Vista materializada");
  assert.equal(find(cat, "vista_b").kind, "view");
});

test("trigger: a trigger function plus its CREATE TRIGGER is ONE object of kind trigger with table/event", async () => {
  const cat = D.buildCatalog([{ rel: "x/bd/definiciones/adq_trg_sincronizar_cosa.sql", text: await readFix("back/src/bd/definiciones/adq_trg_sincronizar_cosa.sql") }]);
  assert.equal(cat.objects.length, 1);
  const t = cat.objects[0];
  assert.equal(t.kind, "trigger");
  assert.equal(t.triggerFunction, true);
  assert.equal(t.fires.length, 1);
  assert.deepEqual({ ...t.fires[0], text: undefined, file: undefined, line: undefined }, {
    name: "adq_trg_sincronizar_cosa", timing: "BEFORE", events: "INSERT OR UPDATE OF nombre, estado", table: "cosas", tableSchema: null, forEach: "ROW",
    fn: "adq_trg_sincronizar_cosa", when: null, text: undefined, file: undefined, line: undefined,
  });
  assert.match(t.definition, /CREATE TRIGGER adq_trg_sincronizar_cosa/, "the definition includes the CREATE TRIGGER");
});

test("migrations: several objects per file, the latest CREATE wins, DROP removes, tables are never listed", async () => {
  const files = [
    { rel: "back/db/migrations/002_cambios.sql", text: await readFix("back/db/migrations/002_cambios.sql") },
    { rel: "back/db/migrations/001_funciones.sql", text: await readFix("back/db/migrations/001_funciones.sql") },
  ];
  const cat = D.buildCatalog(files); // given out of order on purpose: 001 is applied before 002
  assert.deepEqual(cat.objects.map((o) => o.name), ["mv_resumen", "rc_proc_c_get_algo", "trg_auditar_algo", "vista_algo"]);
  const f = find(cat, "rc_proc_c_get_algo");
  assert.equal(f.file, "back/db/migrations/002_cambios.sql", "latest definition wins");
  assert.equal(f.versions, 2);
  assert.deepEqual(f.params.map((p) => [p.name, p.type, p.default]), [["p_id", "integer", null], ["p_extra", "text", "'x'"]]);
  assert.match(f.returns, /EXTRA/);
  assert.match(f.definition, /v2/);
  assert.equal(f.replaces, null, "002 drops it first, so it replaces nothing");
  assert.equal(find(cat, "rc_proc_c_get_otro"), undefined, "dropped in 002 (a DROP with a list of names)");
  assert.equal(find(cat, "ignorada"), undefined, "tables are not definitions");
});

test("migration order: prisma/migrations/<timestamp>/migration.sql sorts by the folder name; loose .sql first, definiciones last", () => {
  const mk = (n) => `CREATE OR REPLACE FUNCTION f() RETURNS text LANGUAGE sql AS $$ SELECT '${n}' $$;`;
  const cat = D.buildCatalog([
    { rel: "prisma/migrations/20260102/migration.sql", text: mk("b") },
    { rel: "prisma/migrations/20260101/migration.sql", text: mk("a") },
    { rel: "sql/suelto.sql", text: mk("suelto") },
  ]);
  assert.match(cat.objects[0].definition, /'b'/);
  assert.equal(cat.objects[0].versions, 3);
  assert.equal(cat.objects[0].replaces.file, "prisma/migrations/20260101/migration.sql", "CREATE OR REPLACE over an earlier one records what it replaced");
  const cat2 = D.buildCatalog([
    { rel: "src/bd/definiciones/f.sql", text: mk("def") },
    { rel: "db/migrations/001.sql", text: mk("mig") },
  ]);
  assert.match(cat2.objects[0].definition, /'def'/, "bd/definiciones is the source of truth");
});

test("trigger variants: standalone trigger (function not local), drop trigger, EXECUTE PROCEDURE, WHEN", () => {
  const cat = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `
    CREATE TRIGGER trg_a AFTER DELETE ON public.cosas FOR EACH STATEMENT EXECUTE PROCEDURE public.fn_externa();
    CREATE CONSTRAINT TRIGGER trg_b AFTER INSERT ON cosas FOR EACH ROW WHEN (NEW.x > 0) EXECUTE FUNCTION fn_b();
    CREATE TRIGGER trg_c BEFORE UPDATE ON cosas EXECUTE FUNCTION fn_c();
    DROP TRIGGER IF EXISTS trg_c ON cosas;
  ` }]);
  assert.deepEqual(cat.objects.map((o) => o.name), ["trg_a", "trg_b"]);
  const a = find(cat, "trg_a");
  assert.equal(a.kind, "trigger");
  assert.equal(a.standalone, true);
  assert.equal(a.fires[0].table, "cosas");
  assert.equal(a.fires[0].tableSchema, "public");
  assert.equal(a.fires[0].fn, "fn_externa");
  assert.equal(a.fires[0].forEach, "STATEMENT");
  assert.equal(find(cat, "trg_b").fires[0].when, "NEW.x > 0");
});

test("scanner: comments, strings, dollar quotes and E'' strings do not confuse statement splitting", () => {
  const ops = D.parseSqlFile(`
    -- CREATE FUNCTION comentada() RETURNS int LANGUAGE sql AS 'select 1';
    /* CREATE FUNCTION tambien_comentada() ...; */
    SELECT 'CREATE FUNCTION en_un_string()';
    DO $do$ BEGIN EXECUTE 'CREATE FUNCTION dinamica() RETURNS int LANGUAGE sql AS ''select 1'''; END $do$;
    CREATE FUNCTION real_uno(a text DEFAULT E'it\\'s; ok') RETURNS text LANGUAGE sql AS $f$ SELECT 'x;y' $f$;
    CREATE FUNCTION "Real_Dos"() RETURNS int LANGUAGE sql AS 'select 1; select 2';
  `);
  assert.deepEqual(ops.map((o) => o.name), ["real_uno", "Real_Dos"]);
  assert.equal(ops[0].params[0].default, "E'it\\'s; ok'");
});

test("params: unnamed types, multiword types, arrays, numeric(p, s), quoted names, '=' defaults, VARIADIC", () => {
  const [o] = D.parseSqlFile(`CREATE FUNCTION f(integer, double precision, character varying(10), timestamp without time zone, p_a text[] = ARRAY['a', 'b'], "Mi Col" numeric(10, 2) DEFAULT 1.5, VARIADIC p_r integer[], OUT salida text) RETURNS SETOF record LANGUAGE sql AS 'x';`);
  assert.deepEqual(o.params.map((p) => [p.mode, p.name, p.type, p.default]), [
    ["IN", null, "integer", null],
    ["IN", null, "double precision", null],
    ["IN", null, "character varying(10)", null],
    ["IN", null, "timestamp without time zone", null],
    ["IN", "p_a", "text[]", "ARRAY['a', 'b']"],
    ["IN", "Mi Col", "numeric(10, 2)", "1.5"],
    ["VARIADIC", "p_r", "integer[]", null],
    ["OUT", "salida", "text", null],
  ]);
  assert.equal(o.returns, "SETOF record");
});

test("no parameters, schema-qualified and quoted names; SECURITY DEFINER", () => {
  const [o] = D.parseSqlFile(`CREATE OR REPLACE FUNCTION "Esquema"."MiFn"() RETURNS void LANGUAGE plpgsql SECURITY DEFINER VOLATILE AS $$ BEGIN END $$;`);
  assert.equal(o.name, "MiFn");
  assert.equal(o.schema, "Esquema");
  assert.deepEqual(o.params, []);
  assert.equal(o.returns, "void");
  assert.equal(o.volatility, "volatile");
  assert.equal(o.securityDefiner, true);
});

test("free comment above a statement becomes its description (a blank line breaks the link); a header-less file has no header", () => {
  const ops = D.parseSqlFile(`
-- Esta no es de nadie.

-- Calcula algo.
-- En dos líneas.
CREATE FUNCTION a() RETURNS int LANGUAGE sql AS 'select 1';

/* bloque libre sin campos */
CREATE FUNCTION b() RETURNS int LANGUAGE sql AS 'select 1';

CREATE FUNCTION c() RETURNS int LANGUAGE sql AS 'select 1';
`);
  assert.equal(ops[0].comment, "Calcula algo. En dos líneas.");
  assert.equal(ops[0].header, null);
  assert.equal(ops[1].comment, "bloque libre sin campos");
  assert.equal(ops[1].header, null);
  assert.equal(ops[2].comment, "");
});

test("backups, test fixtures and underscore files are not definitions", () => {
  const fn = "CREATE FUNCTION f() RETURNS int LANGUAGE sql AS 'select 1';";
  const cat = D.buildCatalog([
    { rel: "sql/_respaldo_f.sql", text: fn },
    { rel: "respaldos/viejo.sql", text: fn.replace("f()", "viejo()") },
    { rel: "src/bd/pruebas/referencia.sql", text: fn.replace("f()", "ref()") },
    { rel: "test/fixtures/x.sql", text: fn.replace("f()", "fx()") },
    { rel: "db/migrations/001.sql", text: fn.replace("f()", "bueno()") },
  ]);
  assert.deepEqual(cat.objects.map((o) => o.name), ["bueno"]);
  assert.equal(cat.ignored.length, 4);
});

test("empty and table-only SQL give no objects", () => {
  assert.deepEqual(D.buildCatalog([]).objects, []);
  assert.deepEqual(D.buildCatalog([{ rel: "a.sql", text: "CREATE TABLE t (id int); INSERT INTO t VALUES (1); CREATE INDEX i ON t(id);" }]).objects, []);
});

test("overloads: a DROP with a type list removes only that overload; other types add one; aliases (int/integer) are the same signature", () => {
  const fn = (args, tag) => `CREATE OR REPLACE FUNCTION public.f(${args}) RETURNS text LANGUAGE sql AS $$ SELECT '${tag}' $$;`;
  const only = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `${fn("a integer", "uno")}\n${fn("a integer, b text", "dos")}\nDROP FUNCTION IF EXISTS public.f(p_a integer);` }]);
  assert.equal(only.objects.length, 1, "still there: the 2-param overload survives the DROP of the 1-param one");
  assert.match(only.objects[0].definition, /dos/);
  assert.deepEqual(only.objects[0].overloads, []);

  const both = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `${fn("a integer", "uno")}\n${fn("a text", "dos")}` }]);
  assert.equal(both.objects.length, 1);
  assert.match(both.objects[0].definition, /dos/, "the latest created overload is the one shown");
  assert.deepEqual(both.objects[0].overloads.map((o) => o.signature), ["integer"]);

  const same = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `${fn("a integer", "uno")}\n${fn("a int", "dos")}` }]);
  assert.deepEqual(same.objects[0].overloads, [], "int and integer are one signature: the second replaces the first");
  assert.match(same.objects[0].definition, /dos/);

  const gone = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `${fn("a integer", "uno")}\nDROP FUNCTION f;` }]);
  assert.deepEqual(gone.objects, [], "DROP without a type list removes the routine");
  assert.equal(D.signatureKey("function", [{ mode: "IN", type: "Character Varying(10)" }, { mode: "OUT", type: "text" }, { mode: "IN", type: "public.int4[]" }]), "character varying,integer[]");
});

test("a header block followed by `--` comment lines before the CREATE is still the header (NOVA adq_fn_normalizar_numero_oc)", () => {
  const [o] = D.parseSqlFile(`/*
 * adq_fn_x
 * Descripción: hace x.
 * Creado: 1
 * Última edición: 2
 * Prueba: SELECT adq_fn_x();
 */
-- porqué: una razón larga
-- en dos líneas.
CREATE FUNCTION adq_fn_x() RETURNS int LANGUAGE sql AS 'select 1';`);
  assert.equal(o.header.nombre, "adq_fn_x");
  assert.equal(o.header.prueba, "SELECT adq_fn_x();");
  assert.equal(o.comment, "");
});
