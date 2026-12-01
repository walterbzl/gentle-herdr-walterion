// Pure show / hide logic of the notes panel (S31 / C34; RB-12f / S5: the fifth tab of the right panel): mods/flujo-notas/drawer.js.
// Run:  node --test flujo/tests/notas/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "flujo-notas", "drawer.js");
const d = await import(pathToFileURL(mod).href);

const stack = (active) => ({ id: "panel-views", type: "stack", active, children: [{ id: "inspector", type: "block" }, { id: "notas", type: "block" }] });
const tree = (s) => ({ id: "root", type: "row", children: [{ id: "work", type: "column", children: [{ id: "work-body", type: "row", children: [{ id: "main", type: "block" }, { id: "panel", type: "column", children: [s] }] }] }] });
const SELECT = (child) => [{ name: "layout.select", args: { stack: "panel-views", child } }];

test("constants: the stack, its two children and the tooltip of the way back", () => {
  assert.equal(d.STACK_ID, "panel-views");
  assert.equal(d.NOTAS_ID, "notas");
  assert.equal(d.INSPECTOR_ID, "inspector");
  assert.equal(d.TAB_TIP, "Volver al inspector (Ctrl+Shift+M)");
});

test("activeChild / isOpen read the stack's shown child from the layout tree (nested, missing, no `active`)", () => {
  assert.equal(d.activeChild(tree(stack("notas"))), "notas");
  assert.equal(d.activeChild(tree(stack("inspector"))), "inspector");
  assert.equal(d.findNode(tree(stack("notas"))).id, "panel-views");
  assert.equal(d.activeChild(tree({ id: "panel-views", type: "stack", children: [] })), null, "no `active` field");
  assert.equal(d.activeChild({ id: "root", children: [] }), null);
  assert.equal(d.activeChild(null), null);
  assert.equal(d.findNode(undefined), null);
  assert.equal(d.isOpen("notas"), true);
  for (const a of ["inspector", null, undefined, ""]) assert.equal(d.isOpen(a), false, String(a));
});

test("toggle: inspector -> select notas; notas -> select inspector; unknown counts as not shown", () => {
  assert.deepEqual(d.plan("toggle", "inspector"), SELECT("notas"));
  assert.deepEqual(d.plan("toggle", "notas"), SELECT("inspector"));
  assert.deepEqual(d.plan("toggle", null), SELECT("notas"));
});

test("toggling twice returns to the starting child", () => {
  const a = d.plan("toggle", "inspector")[0].args.child;
  const b = d.plan("toggle", a)[0].args.child;
  assert.equal(a, "notas");
  assert.equal(b, "inspector");
});

test("open / close are idempotent: nothing to do when already as asked; an unknown state is always set", () => {
  assert.deepEqual(d.plan("open", "notas"), []);
  assert.deepEqual(d.plan("close", "inspector"), []);
  assert.deepEqual(d.plan("open", "inspector"), SELECT("notas"));
  assert.deepEqual(d.plan("close", "notas"), SELECT("inspector"));
  assert.deepEqual(d.plan("open", null), SELECT("notas"));
  assert.deepEqual(d.plan("close", null), SELECT("inspector"));
});

test("unknown commands plan nothing; wanted() normalizes case and rejects others", () => {
  assert.deepEqual(d.plan("explode", "inspector"), []);
  assert.deepEqual(d.plan("", "inspector"), []);
  assert.equal(d.wanted("Toggle"), "toggle");
  assert.equal(d.wanted(" open "), "open");
  assert.equal(d.wanted("close"), "close");
  assert.equal(d.wanted("focus"), null);
  assert.equal(d.wanted(undefined), null);
});
