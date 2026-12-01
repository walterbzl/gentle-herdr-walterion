// T45 (flujo-agentes S40): the compliance logic of the inspector (cumplimiento-tab.js). The block left the Proyecto tab and had
// its own tab; RB-12d merged it into the Auditor and RB-12g (S5, design 04) gave it its own tab back, Cumplimiento, drawn by a subclass
// of this class (trabajo-tab.js, see flujo/tests/inspector), so the class is the work tabs' base.
// Static checks over the sources plus the pure texts; the strip itself is checked by behaviour (main.js under host stubs).
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
const read = (...p) => fs.readFileSync(path.join(mod, ...p), "utf8");
const code = (text) => text.replace(/\/\/.*$/gm, "");
const url = (...p) => pathToFileURL(path.join(mod, ...p)).href;

installHostStubs();
globalThis.__host = { checking: () => false, appHome: () => home, home: () => path.join(home, ".."), theme: () => ({}), fonts: () => [] };
const Main = await import(url("main.js"));

// gentle-unico T10 (S13 / S14): Cumplimiento is no longer a tab (it lives in the Todos rows and in Auditorías); the class is still the work tabs' base,
// read through `host.work` by Workers and Todos, and its old tab id / commands land on Todos.
test("T10: Cumplimiento is not a tab any more; its old id, remembered tab and `cumplimiento-*` commands land on Todos, and the work tabs' class stays the base", () => {
  assert.ok(!Main.TABS.some((t) => t.id === "cumplimiento"));
  assert.ok(!Main.STRIP.some((t) => t.id === "cumplimiento"));
  assert.equal(Main.tabFrom("cumplimiento"), "todos");
  assert.equal(Main.tabFrom("tareas"), "todos");
  assert.equal(Main.tabFrom("trabajo"), "workers");
  const hits = [];
  const tabs = { todos: { command: (n) => hits.push(n) } };
  assert.equal(Main.routeCommand(tabs, "cumplimiento-refresh", null), true, "the old `cumplimiento-refresh` command still works");
  assert.deepEqual(hits, ["refresh"]);
  const main = read("main.js");
  assert.ok(main.includes('import { TrabajoTab } from "./trabajo-tab.js"'));
  assert.ok(main.includes("this.work = new TrabajoTab()"), "main.js keeps the work model for Workers and Todos");
  assert.ok(!main.includes('from "./cumplimiento-tab.js"'), "main.js no longer draws the old tab");
  assert.match(code(read("trabajo-tab.js")), /export class TrabajoTab extends CumplimientoTab/);
});

test("the tab strip truncates a long label and shows it whole in a tooltip", () => {
  const main = read("main.js");
  assert.match(main, /\.tooltip\(count \? `\$\{t\.label\} · \$\{count\}` : t\.label\)/);
  // T31 (S29): every tab (primary and Notas / Core alike) draws ONE label line: the text stripLayout cut with « … » (truncate is only the safety net); the whole label is the tooltip
  assert.equal((main.match(/\.whitespace_nowrap\(\)\.truncate\(\)[^\n]*\.child\(p\.text\)/g) ?? []).length, 1);
});

test("the Proyecto tab lists the project by component (gentle-unico T2): no global Stack / Skills / Dependencias blocks and no compliance block or badge", () => {
  const src = code(read("proyecto-tab.js"));
  assert.deepEqual([...src.matchAll(/this\.block\(c, "(\w+)", "([^"]+)"/g)], [], "the three global blocks were replaced by one section per component");
  assert.match(src, /componentSection\(/);
  assert.ok(!/checkCumplimiento|loadCumpl|cumplBody|nivelBadge|okfRootOf|"cumpl"|cumplimiento\.js/.test(src));
  assert.match(src, /count\(\) \{ return ""; \}/, "the strip badge of Proyecto is empty");
});

test("the tab shows levels, missing items with their action text (click copies), the OKF level, the warn-only note and the origin note", () => {
  const src = code(read("cumplimiento-tab.js"));
  assert.match(src, /export class CumplimientoTab extends ProyectoTab/);
  assert.match(src, /CUMPLIMIENTO_TITLE = "Cumplimiento OpenSpec"/);
  assert.match(src, /levelLabel\(r\.level, r\.maxLevel\)/);
  assert.match(src, /r\.levels\.map\(/, "every level, with its items");
  assert.match(src, /`→ \$\{i\.action\}`/, "the exact action text of each missing item");
  assert.match(src, /write_to_clipboard\(text\)/);
  assert.match(src, /"Clic para copiar"/);
  assert.match(src, /okfRoot: okfRootOf\(/, "the OKF level comes from okfRoot in flujo.json");
  assert.match(src, /Solo avisa: no crea nada en el proyecto\./);
  assert.match(src, /originBlock\(c, CUMPLIMIENTO_NOTA, "origen-cumplimiento"\)/);
  assert.match(src, /Sin proyecto\. Enfoca una terminal/);
});

test("the tab only reads: no write, no process, no fetch, no credentials", () => {
  const src = code(read("cumplimiento-tab.js"));
  assert.ok(!/writeFile|writeTextFile|mkdir|unlink|(?<![.\w])exec\(|\bfetch\(/.test(src));
  assert.ok(!/auth\.json|_authToken|NPM_TOKEN|Authorization/i.test(src));
  assert.ok(!new RegExp("\\." + "env").test(src));
});

test("the badge: `Nivel –` without a level, `Nivel N` with one; the strip shows nothing before the first check", async () => {
  const { nivelBadge } = await import(url("proyecto", "vista.js"));
  assert.equal(nivelBadge({ level: -1 }), "Nivel –");
  assert.equal(nivelBadge({ level: 0 }), "Nivel 0");
  assert.equal(nivelBadge({ level: 2 }), "Nivel 2");
  const src = code(read("cumplimiento-tab.js"));
  assert.match(src, /if \(!this\.root\) return \["", null\];\s+const r = this\.st\.cumpl\?\.data;\s+if \(!r\) return \["", null\];\s+return \[nivelBadge\(r\)/);
});

test("the compliance texts of the origin note live in CUMPLIMIENTO_NOTA and say it is read-only and creates nothing", async () => {
  const { CUMPLIMIENTO_NOTA, PROYECTO_NOTA } = await import(url("proyecto", "nota.js"));
  const all = CUMPLIMIENTO_NOTA.join("\n");
  assert.match(all, /solo lectura/);
  assert.match(all, /README\.md y AGENTS\.md/);
  assert.match(all, /openspec\//);
  assert.match(all, /okfRoot/);
  assert.match(all, /nunca crea archivos en el proyecto ni en el repositorio OKF/);
  assert.ok(!PROYECTO_NOTA.join("\n").includes("Cumplimiento"));
});

test("the exact labels and action texts still come from the unchanged compliance module", async () => {
  const C = await import(url("proyecto", "cumplimiento.js"));
  assert.equal(C.levelLabel(-1), "Sin nivel");
  assert.equal(C.levelLabel(1, 2), "Nivel 1 de 2");
  assert.equal(C.DEGIT, "npx degit CodelyTV/agent-harness/openspec/schemas/codely-spec-plan openspec/schemas/codely-spec-plan");
  const files = new Map();
  const io = { exists: async (p) => files.has(p), readText: async (p) => files.get(p) ?? null, readdir: async () => [] };
  const r = await C.checkCumplimiento({ root: "C:/p/Demo", okfRoot: "", io });
  assert.equal(r.level, -1);
  assert.equal(r.maxLevel, 1, "without okfRoot the OKF level is off: levels 0 and 1 only");
  assert.equal(r.levels.length, 2);
  assert.deepEqual(r.missing.slice(0, 2).map((m) => [m.label, m.action]), [["README.md", C.ACTIONS.readme], ["AGENTS.md", C.ACTIONS.agents]]);
  const k = await C.checkCumplimiento({ root: "C:/p/Demo", okfRoot: "C:/okf/Hub-OKF", io });
  assert.equal(k.maxLevel, 2, "with okfRoot the OKF level is on");
  assert.equal(k.levels.length, 3);
  assert.equal(k.levels[2].items[0].id, "okf");
});

test("the Proyecto note and neighbours: the shared origen.js stays byte-identical across mods (T45 changed nothing there)", () => {
  assert.equal(read("origen.js"), fs.readFileSync(path.join(home, "mods", "es-inspector", "origen.js"), "utf8"));
});
