// flujo-sql/calls.js: the calls to copy and the psql hint (S21 / C28). Builds text only; nothing connects to a database.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "flujo-sql");
const C = await import(pathToFileURL(path.join(mods, "calls.js")).href);
const D = await import(pathToFileURL(path.join(mods, "defs.js")).href);

const one = (sql) => D.buildCatalog([{ rel: "db/migrations/001.sql", text: sql }]).objects[0];

test("sampleFor: typed sample literals; NULL::type for unknown types; arrays", () => {
  assert.equal(C.sampleFor("integer"), "1");
  assert.equal(C.sampleFor("bigint"), "1");
  assert.equal(C.sampleFor("numeric(10, 2)"), "1");
  assert.equal(C.sampleFor("text"), "'texto'");
  assert.equal(C.sampleFor("character varying(20)"), "'texto'");
  assert.equal(C.sampleFor("boolean"), "true");
  assert.equal(C.sampleFor("date"), "'2026-01-01'");
  assert.equal(C.sampleFor("timestamp without time zone"), "'2026-01-01 00:00:00'");
  assert.equal(C.sampleFor("jsonb"), "'{}'::jsonb");
  assert.equal(C.sampleFor("uuid"), "'00000000-0000-0000-0000-000000000000'");
  assert.equal(C.sampleFor("integer[]"), "ARRAY[1]");
  assert.equal(C.sampleFor("tm_estado_oc"), "NULL::tm_estado_oc");
});

test("function: SELECT * FROM name(required typed placeholders, named => non-NULL defaults); NULL defaults left out", () => {
  const o = one(`CREATE FUNCTION adq_fn_listar_cosas(p_usuario_id integer, p_bandeja text, p_filtros jsonb DEFAULT '{}', p_descendente boolean DEFAULT false, p_cursor_id integer DEFAULT NULL, p_limite integer DEFAULT 50)
    RETURNS TABLE (id integer) LANGUAGE sql STABLE AS 'select 1';`);
  assert.equal(C.generatedCall(o), "SELECT * FROM adq_fn_listar_cosas(1, 'texto', p_filtros => '{}', p_descendente => false, p_limite => 50);");
});

test("function: OUT params are not arguments; unknown types become NULL::type; schema is kept unless public", () => {
  const o = one(`CREATE FUNCTION esquema_x.fn_a(p_e tm_estado_oc, OUT salida text, INOUT p_n integer) RETURNS record LANGUAGE sql AS 'select 1';`);
  assert.equal(C.generatedCall(o), "SELECT * FROM esquema_x.fn_a(NULL::tm_estado_oc, 1);");
  const pub = one(`CREATE FUNCTION public.fn_b() RETURNS int LANGUAGE sql AS 'select 1';`);
  assert.equal(C.generatedCall(pub), "SELECT * FROM fn_b();");
  const quoted = one(`CREATE FUNCTION "MiFn"("P_X" integer) RETURNS int LANGUAGE sql AS 'select 1';`);
  assert.equal(C.generatedCall(quoted), 'SELECT * FROM "MiFn"(1);');
});

test("procedure: CALL name(...) with every arg in order, INOUT / OUT as NULL, defaults as written", () => {
  const o = one(`CREATE PROCEDURE adq_spc_crear_cosa(p_creador_id integer, p_datos jsonb, p_x text DEFAULT 'a', INOUT p_cosa_id integer DEFAULT NULL, OUT p_aviso text)
    LANGUAGE plpgsql AS $$ BEGIN END $$;`);
  assert.equal(C.generatedCall(o), "CALL adq_spc_crear_cosa(1, '{}'::jsonb, 'a', NULL, NULL);");
  const t = C.testCall(o);
  assert.match(t.note, /INOUT \/ OUT van como NULL/);
});

test("view: SELECT * FROM name LIMIT 50; trigger: no call, the note says table and event", () => {
  const v = one(`CREATE VIEW adq_vw_cosa AS SELECT 1;`);
  assert.equal(C.generatedCall(v), "SELECT * FROM adq_vw_cosa LIMIT 50;");
  const t = D.buildCatalog([{ rel: "db/migrations/001.sql", text: `
    CREATE FUNCTION trg_f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE TRIGGER trg_f BEFORE INSERT OR UPDATE OF a, b ON public.cosas FOR EACH ROW EXECUTE FUNCTION trg_f();` }]).objects[0];
  assert.equal(C.generatedCall(t), null);
  assert.equal(C.testCall(t).note, "BEFORE INSERT OR UPDATE OF a, b ON public.cosas FOR EACH ROW → trg_f()");
  const bare = one(`CREATE FUNCTION trg_g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;`);
  assert.match(C.testCall(bare).note, /no trae el CREATE TRIGGER/);
});

test("testCall: the header's Prueba line wins; the generated call is shown too unless it is the same text", () => {
  const withHeader = D.buildCatalog([{ rel: "x/bd/definiciones/f.sql", text: `/*
 * adq_fn_f
 * Descripción: x.
 * Creado: 1
 * Última edición: 1
 * Prueba: SELECT adq_fn_f(1);
 */
CREATE FUNCTION adq_fn_f(p integer) RETURNS integer LANGUAGE sql AS 'select 1';` }]).objects[0];
  const t = C.testCall(withHeader);
  assert.equal(t.header, "SELECT adq_fn_f(1);");
  assert.equal(t.generated, "SELECT * FROM adq_fn_f(1);");
  const same = { ...withHeader, prueba: "select * from adq_fn_f(1)" };
  assert.equal(C.testCall(same).generated, null, "no duplicate block when both say the same");
  const noHeader = one(`CREATE FUNCTION adq_fn_g(p integer) RETURNS integer LANGUAGE sql AS 'select 1';`);
  assert.deepEqual([C.testCall(noHeader).header, C.testCall(noHeader).generated], [null, "SELECT * FROM adq_fn_g(1);"]);
});

test("signatureOf: one parameter a line from the second on, RETURNS below; views and standalone triggers", () => {
  const o = one(`CREATE FUNCTION f(p_a integer, p_b text DEFAULT 'x') RETURNS TABLE (id integer) LANGUAGE sql AS 'select 1';`);
  assert.equal(C.signatureOf(o), "FUNCTION f(\n  p_a integer,\n  p_b text DEFAULT 'x'\n)\nRETURNS TABLE (id integer)");
  assert.equal(C.signatureOf(one(`CREATE FUNCTION g() RETURNS int LANGUAGE sql AS 'select 1';`)), "FUNCTION g()\nRETURNS int");
  assert.equal(C.signatureOf(one(`CREATE MATERIALIZED VIEW public.mv AS SELECT 1;`)), "MATERIALIZED VIEW mv");
  const trg = one(`CREATE TRIGGER trg_a AFTER DELETE ON cosas FOR EACH ROW EXECUTE FUNCTION fn_externa();`);
  assert.equal(C.signatureOf(trg), "TRIGGER trg_a → fn_externa()");
});

test("undefinedCall: a call to start from for an object that is not defined here", () => {
  assert.equal(C.undefinedCall({ name: "spc_x", kind: "procedure" }), "CALL spc_x(/* argumentos */);");
  assert.equal(C.undefinedCall({ name: "fn_x", kind: "function" }), "SELECT * FROM fn_x(/* argumentos */);");
  assert.equal(C.undefinedCall({ name: "vw_x", kind: "view" }), "SELECT * FROM vw_x LIMIT 50;");
});

test("psqlTargets: host/port/database from README text; a web URL's path is not a database; never credentials", () => {
  const readme = [
    "La base local es `TicketCompras` en el puerto `5433` (host `localhost` o `127.0.0.1`).",
    "Pruebas: `localhost|127.0.0.1:5433/TicketCompras_pruebas`.",
    "La base de desarrollo es `gamma_local` en `localhost:5434`.",
    "API en localhost:9972/apiWMS y http://localhost:3000/health.",
    "DATABASE_URL=postgresql://usuario:clave@127.0.0.1:6543/otra_base",
  ].join("\n");
  const t = C.psqlTargets([readme]);
  assert.deepEqual(t.map((x) => `${x.host}:${x.port}/${x.db}`), [
    "localhost:5433/TicketCompras_pruebas",
    "127.0.0.1:6543/otra_base",
    "localhost:5433/TicketCompras",
    "localhost:5434/gamma_local",
  ]);
  assert.equal(C.psqlLine(t[0]), "psql -h localhost -p 5433 -d TicketCompras_pruebas");
  assert.ok(!JSON.stringify(t).includes("clave") && !JSON.stringify(t).includes("usuario"));
  assert.deepEqual(C.psqlTargets(["sin datos de base aquí", "`algo` en el cajón"]), []);
  assert.deepEqual(C.psqlTargets([]), []);
});

test("signatureOf: RETURNS TABLE with more than three columns goes one column a line (types with commas stay whole)", () => {
  const o = one(`CREATE FUNCTION f() RETURNS TABLE (a integer, b numeric(10, 2), c text, d timestamptz) LANGUAGE sql AS 'select 1';`);
  assert.equal(C.signatureOf(o), "FUNCTION f()\nRETURNS TABLE (\n  a integer,\n  b numeric(10, 2),\n  c text,\n  d timestamptz\n)");
});
