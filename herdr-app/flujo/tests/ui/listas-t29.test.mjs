// gentle-unico T29 (S27): the long lists of the inspector build only their first rows and a «Ver más (n)» row (never virtualized: a lazy list must be the
// scroll container itself and its item renderer cannot register handlers, while these rows have several click targets and share one scroll with their
// sections). Nothing is dropped: the model keeps every row and «Ver más» shows the rest.
// Run:  node --test flujo/tests/ui/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
installHostStubs();
const { capRows, LIST_SHOWN } = await import(pathToFileURL(path.join(mod, "ui", "kit.js")).href);
const src = (f) => fs.readFileSync(path.join(mod, f), "utf8");

test("capRows: at most `max` rows are built, the rest is counted; `all` shows every row; nothing is lost", () => {
  const rows = Array.from({ length: 25 }, (_, i) => i);
  assert.equal(LIST_SHOWN, 20);
  assert.deepEqual(capRows(rows), { shown: rows.slice(0, 20), hidden: 5, total: 25, capped: true });
  assert.deepEqual(capRows(rows, { all: true }), { shown: rows, hidden: 0, total: 25, capped: true });
  assert.deepEqual(capRows(rows.slice(0, 20)), { shown: rows.slice(0, 20), hidden: 0, total: 20, capped: false });
  assert.deepEqual(capRows(rows.slice(0, 21)), { shown: rows.slice(0, 20), hidden: 1, total: 21, capped: true });
  assert.deepEqual(capRows(rows, { max: 10 }).hidden, 15);
  assert.deepEqual(capRows([]), { shown: [], hidden: 0, total: 0, capped: false });
  assert.deepEqual(capRows(null), { shown: [], hidden: 0, total: 0, capped: false });
  assert.equal(rows.length, 25, "the input is not mutated");
});

test("static: Todos (task groups), Cambios (folders) and Auditorías (Ejecuciones) cap their rows with «Ver más»; the shell keeps one scroll (no lazy list)", () => {
  const todos = src("todos-tab.js");
  for (const g of ["live", "done", "ses"]) assert.ok(todos.includes(`this.capped("${g}"`), `Todos caps its ${g} rows`);
  assert.ok(/moreRow\(/.test(todos) && /capRows\(/.test(todos));
  const cambios = src("cambios-tab.js");
  assert.ok(/capRows\(sec\.groups/.test(cambios) && /moreRow\(/.test(cambios), "Cambios caps the folders of a section");
  const aud = src("auditorias-tab.js");
  assert.ok(/capRows\(tree\.items/.test(aud) && /moreRow\(/.test(aud), "Auditorías caps Ejecuciones");
  const kit = src("ui/kit.js");
  assert.ok(!/\b(uniform_list|v_virtual_list)\(|[^_]list\("/.test(kit), "no lazy list in the shell");
});

test("TodosTab.capped: 25 tasks build 20 rows + «Ver más»; its click shows all 25 + «Ver menos»; another click folds again", async () => {
  globalThis.__host ??= { shared: () => undefined, setShared: () => null, run: () => null, theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, checking: () => false, home: () => "", appHome: () => "" };
  const { TodosTab } = await import(pathToFileURL(path.join(mod, "todos-tab.js")).href);
  const t = new TodosTab();
  const tasks = Array.from({ length: 25 }, (_, i) => `T${i + 1}`);
  const build = () => { const body = []; t.capped("done", tasks, (id) => id, body, {}); return body; };
  let body = build();
  assert.equal(body.length, 21);
  assert.deepEqual(body.slice(0, 20), tasks.slice(0, 20));
  t.more.add("done"); // what the «Ver más» click does (its handler toggles this set and notifies)
  body = build();
  assert.equal(body.length, 26);
  assert.deepEqual(body.slice(0, 25), tasks);
  t.more.delete("done");
  assert.equal(build().length, 21);
  const few = []; t.capped("live", tasks.slice(0, 3), (id) => id, few, {});
  assert.deepEqual(few, ["T1", "T2", "T3"], "a short group is unchanged (no «Ver más» row)");
});
