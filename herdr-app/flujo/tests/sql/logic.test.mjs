// flujo-sql/logic.js: project root rules (C17b copy), list items, groups, filter, counts. No I/O.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const L = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "logic.js")).href);
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "defs.js")).href);

const HOME = "C:\\Users\\demo";

test("tabName: SQL · <project leaf>", () => {
  assert.equal(L.tabName("C:\\Users\\demo\\Desktop\\Proyectos_Acme\\NOVA_Compras"), "SQL · NOVA_Compras");
  assert.equal(L.tabName("C:/x/y/"), "SQL · y");
  assert.equal(L.tabName(""), "SQL · proyecto");
});

// CHANGED (C30 / S24): the two resolveRoot tests encoded the old fallbacks (pane cwds + common ancestor, other tabs of the
// space). A tool tab's root now comes only from project.js (flujo/tests/project/).
test("the old root rules are gone from flujo-sql/logic.js: no resolveRoot, tabCwds, commonAncestor, space folder", () => {
  for (const name of ["resolveRoot", "tabCwds", "commonAncestor", "pickFlujoRoot"]) assert.equal(L[name], undefined, name);
});

const catalog = () => D.buildCatalog([{ rel: "db/migrations/001.sql", text: `
  -- Lista cosas con cursor.
  CREATE FUNCTION adq_fn_a() RETURNS int LANGUAGE sql AS 'select 1';
  CREATE FUNCTION adq_fn_b() RETURNS int LANGUAGE sql AS 'select adq_fn_a()';
  CREATE FUNCTION adq_fn_c() RETURNS int LANGUAGE sql AS 'select 1';
  CREATE PROCEDURE adq_spc_a() LANGUAGE sql AS 'select 1';
  CREATE VIEW adq_vw_a AS SELECT 1;
` }]).objects;
const scanOf = () => {
  const objects = catalog();
  const use = (file, extra = {}) => ({ file, line: 1, text: "x", test: false, comment: false, sql: true, ...extra });
  for (const o of objects) { o.uses = []; o.calledBy = []; }
  objects.find((o) => o.name === "adq_fn_a").uses = [use("src/repo.ts"), use("src/repo.test.ts", { test: true })];
  objects.find((o) => o.name === "adq_fn_a").calledBy = [{ key: "adq_fn_b", name: "adq_fn_b", kind: "function" }];
  objects.find((o) => o.name === "adq_spc_a").uses = [use("src/spc.ts", { comment: true })];
  objects.find((o) => o.name === "adq_vw_a").uses = [use("src/x.test.ts", { test: true })];
  return {
    objects,
    undefined: [
      { key: "spc_x", name: "spc_x", kind: "procedure", uses: [use("src/e.ts")] },
      { key: "spc_t", name: "spc_t", kind: "procedure", uses: [use("src/e.test.ts", { test: true })] },
    ],
  };
};

test("listItems: counts exclude tests and comments; `sin uso` = no code use and no SQL caller; test-only undefined hidden", () => {
  const items = L.listItems(scanOf(), { tests: false });
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.equal(by.adq_fn_a.uses, 1);
  assert.equal(by.adq_fn_a.sinUso, false);
  assert.equal(by.adq_fn_b.sinUso, true, "nobody names it");
  assert.equal(by.adq_fn_c.sinUso, true);
  assert.equal(by.adq_spc_a.uses, 0, "a comment mention is not a use");
  assert.equal(by.adq_spc_a.sinUso, true);
  assert.equal(by.adq_vw_a.sinUso, true, "only a test uses it");
  assert.equal(by.spc_x.defined, false);
  assert.equal(by.spc_t, undefined, "an object only tests call is not listed");
  const withTests = Object.fromEntries(L.listItems(scanOf(), { tests: true }).map((i) => [i.name, i]));
  assert.equal(withTests.adq_fn_a.uses, 2);
  assert.equal(withTests.adq_vw_a.sinUso, false);
  assert.ok(withTests.spc_t);
});

test("an object only called from another definition is not `sin uso` (callers count)", () => {
  const s = scanOf();
  const a = s.objects.find((o) => o.name === "adq_fn_a");
  a.uses = [];
  const by = Object.fromEntries(L.listItems(s).map((i) => [i.name, i]));
  assert.equal(by.adq_fn_a.uses, 0);
  assert.equal(by.adq_fn_a.callers, 1);
  assert.equal(by.adq_fn_a.sinUso, false);
});

test("groupItems: Funciones / Procedimientos / Vistas / Triggers / Sin definición local, empty groups left out, totals kept", () => {
  const items = L.listItems(scanOf());
  const g = L.groupItems(items);
  assert.deepEqual(g.map((x) => [x.label, x.total, x.items.length]), [["Funciones", 3, 3], ["Procedimientos", 1, 1], ["Vistas", 1, 1], ["Sin definición local", 1, 1]]);
  assert.deepEqual(g[0].items.map((i) => i.name), ["adq_fn_a", "adq_fn_b", "adq_fn_c"]);
});

test("filter: all words, over name, description, kind, used-in file, `sin uso`", () => {
  const items = L.listItems(scanOf());
  const names = (q) => L.groupItems(items, q).flatMap((g) => g.items.map((i) => i.name));
  assert.deepEqual(names("adq_fn"), ["adq_fn_a", "adq_fn_b", "adq_fn_c"]);
  assert.deepEqual(names("repo.ts"), ["adq_fn_a"], "by the file where it is used");
  assert.deepEqual(names("sin uso function"), ["adq_fn_b", "adq_fn_c"]);
  assert.deepEqual(names("cursor"), ["adq_fn_a"], "description (the free comment above the CREATE)");
  assert.deepEqual(names("sin definicion"), ["spc_x"]);
  assert.deepEqual(names("nada de nada"), []);
  const g = L.groupItems(items, "adq_fn_b");
  assert.deepEqual(g.map((x) => [x.label, x.total, x.items.length]), [["Funciones", 3, 1], ["Procedimientos", 1, 0], ["Vistas", 1, 0], ["Sin definición local", 1, 0]]);
});

test("summary, shortRel, metaLine, editorHeight", () => {
  assert.deepEqual(L.summary(L.listItems(scanOf())), { defined: 5, sinUso: 4, undefinedCount: 1 });
  assert.equal(L.shortRel("main/Compras_backend/src/tickets/tickets.repositorio.ts"), "…/src/tickets/tickets.repositorio.ts");
  assert.equal(L.shortRel("src/a.ts"), "src/a.ts");
  assert.equal(L.metaLine({ language: "sql", volatility: "stable", versions: 3, header: { ultimaEdicion: "2026-01-02 · x" } }), "sql · stable · 3 versiones (gana la última) · editada: 2026-01-02 · x");
  assert.equal(L.metaLine({}), "");
  assert.equal(L.editorHeight("a"), 44);
  assert.equal(L.editorHeight("a\n".repeat(100)), 360);
  assert.equal(L.editorHeight("a\nb\nc"), 78);
});

test("a trigger is never `sin uso` (the database fires it); overloads show in the meta line", () => {
  const objects = D.buildCatalog([{ rel: "db/migrations/001.sql", text: "CREATE FUNCTION trg_f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;" }]).objects;
  objects[0].uses = [];
  objects[0].calledBy = [];
  const [t] = L.listItems({ objects, undefined: [] });
  assert.equal(t.group, "trigger");
  assert.equal(t.sinUso, false);
  assert.equal(L.metaLine({ language: "sql", overloads: [{}, {}] }), "sql · 3 sobrecargas (se muestra la última)");
});
