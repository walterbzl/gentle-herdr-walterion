// T10 part A (S13, S14 / L14): the inspector strip `Cambios N · Workers N · Todos d/t · Auditorías N · Servidores N | Notas · Core`,
// the tab header `<Tab> · <Proyecto>`, the footer `Ctrl+K Comandos`, the keys ctrl-shift-1..7 / cmd-alt-1..7 in strip order, and the wiring of the
// tab classes by contract (constructor(host), render(cx), count(), optional command(name, cx)).
// Run:  node --test flujo/tests/ui/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods");
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
installHostStubs();
globalThis.__host = { checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home };
const Main = await import(pathToFileURL(path.join(mods, "es-inspector", "main.js")).href);

test("strip order and labels: five primary tabs, a separator, then the secondary group Notas · Core", () => {
  assert.deepEqual(Main.PRIMARY.map((t) => [t.id, t.label]), [["changes", "Cambios"], ["workers", "Workers"], ["todos", "Todos"], ["auditorias", "Auditorías"], ["servidores", "Servidores"], ["proyecto", "Proyecto"]]);
  assert.deepEqual(Main.SECONDARY.map((t) => [t.id, t.label]), [["notas", "Notas"], ["core", "Core"]]);
  assert.deepEqual(Main.STRIP.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas", "core"]);
  assert.deepEqual(Main.TABS.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"], "the panels (Notas is the layout stack's)");
  for (const t of Main.STRIP) assert.ok(fs.existsSync(path.join(mods, "es-inspector", "icons", `${t.icon}.svg`)), `icon ${t.icon}`);
});

test("badges come from each tab's count(): a string (`7`, `4/9`) or the old [text, tone] pair; a tab without count or that throws shows none", () => {
  const tabs = {
    changes: { count: () => "7" }, workers: { count: () => ["3", null] }, todos: { count: () => "4/9" }, auditorias: { count: () => "2" },
    servidores: { count: () => { throw new Error("boom"); } },
  };
  assert.deepEqual(Main.badgesOf(tabs), { changes: "7", workers: "3", todos: "4/9", auditorias: "2", servidores: "", proyecto: "", notas: "", core: "" });
  assert.equal(Main.shortCount("4/9"), "4/9");
  assert.equal(Main.shortCount("12/34"), "12/34");
  assert.equal(Main.shortCount("3 fallan"), "3");
  assert.equal(Main.shortCount(""), "");
});

test("tab header is `<Tab> · <Proyecto>`; no project: just the tab; footer is `Ctrl+K Comandos`", () => {
  assert.equal(Main.headerText("Cambios", "ProyectoAlfa"), "Cambios · ProyectoAlfa");
  assert.equal(Main.headerText("Workers", ""), "Workers");
  assert.deepEqual(Main.FOOTER, { keys: "Ctrl+K", label: "Comandos" });
});

test("tab ids of the older inspectors land on the tab that now holds what they showed", () => {
  for (const [old, now] of [["trabajo", "workers"], ["tareas", "todos"], ["cumplimiento", "todos"], ["logs", "servidores"], ["auditor", "auditorias"], ["agents", "workers"], ["jobs", "workers"], ["todo", "todos"], ["review", "todos"]]) assert.equal(Main.tabFrom(old), now, old);
  for (const same of ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"]) assert.equal(Main.tabFrom(same), same);
  assert.equal(Main.tabFrom("nope"), "changes");
  assert.equal(Main.tabFrom(null), "changes");
});

test("keys.json: ctrl-shift-1..8 and cmd-alt-1..8 follow the strip order (6 = Proyecto, 7 = Notas, 8 = Core (T21)); ctrl-shift-m stays; 8..9 unbound; the other bindings stay", () => {
  const f = JSON.parse(fs.readFileSync(path.join(home, "keys.json"), "utf8"))["layout:herdr-funky-es"];
  Main.STRIP.forEach((t, i) => {
    assert.equal(f[`ctrl-shift-${i + 1}`], `es-inspector.tab-${t.id}`, `ctrl-shift-${i + 1}`);
    assert.equal(f[`cmd-alt-${i + 1}`], `es-inspector.tab-${t.id}`, `cmd-alt-${i + 1}`);
  });
  assert.equal(f["ctrl-shift-8"], "es-inspector.tab-core"); assert.equal(f["cmd-alt-8"], "es-inspector.tab-core"); // T20 (STRIP.forEach above already covers 1..9 in strip order)
  assert.equal(f["ctrl-shift-m"], "flujo-notas.toggle");
  assert.equal(f["ctrl-shift-j"], "mod.open:flujo-ajustes");
  assert.equal(f["cmd-k"], "mod.open:es-palette");
  assert.equal(f["ctrl-shift-g"], "es-tabs.logs");
});

test("wiring by contract: main.js imports each tab class from its own file and builds them with the host", () => {
  const src = read("es-inspector", "main.js");
  for (const [cls, file] of [["CambiosTab", "cambios-tab"], ["WorkersTab", "workers-tab"], ["TodosTab", "todos-tab"], ["AuditoriasTab", "auditorias-tab"]]) {
    assert.match(src, new RegExp(`import \\{ ${cls}(?:, \\w+)? \\} from "\\./${file}\\.js"`), cls);
    assert.match(src, new RegExp(`new ${cls}\\(this\\)`), `${cls} gets the host`);
  }
  assert.doesNotMatch(src, /ReglasTab/); // T21 (S21): Docs y Reglas retired
  assert.match(src, /import \{ LogsTab \} from "\.\/logs-tab\.js"/, "Servidores is the restyled logs tab");
  assert.ok(!/workPanel\(/.test(src), "the old Trabajo/Tareas/Cumplimiento panel is no longer drawn by the inspector (trabajo-tab.js only feeds host.work)");
  assert.match(src, /this\.work = new TrabajoTab\(\)/);
});

test("the tab files the contract names exist (the writers of B, C and D create them)", () => {
  for (const f of ["cambios-tab.js", "workers-tab.js", "todos-tab.js", "auditorias-tab.js"]) assert.ok(fs.existsSync(path.join(mods, "es-inspector", f)), f);
});

// L45: one row, tools, « ⋯ » (replaced by responsive.test.mjs)

// fixvis (S14 / L14): each primary tab is ICON + label + count pill; the layout is planned: label + pill on one line when it fits, else icon + label with the pill
// under it, else icon + pill with the label in the tooltip (never a truncated label).
// L45: stripLayout from the real width (replaced by responsive.test.mjs)

// L45: full / compact / icon modes (replaced by responsive.test.mjs)
