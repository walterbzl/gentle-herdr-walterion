// Static guards for the Proyecto tab (flujo-agentes S27 / S29, C33): the pure modules import nothing from the host,
// the tab never touches credentials or env files, writes only its registry cache, and is wired into the inspector.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const read = (...p) => fs.readFileSync(path.join(mod, ...p), "utf8");
const code = (text) => text.replace(/\/\/.*$/gm, "");
const PURE = ["deps.js", "stack.js", "manifests.js", "skills.js", "cumplimiento.js", "nota.js", "modelo.js"];

test("the pure modules import only each other (no host module, so node can run them)", () => {
  for (const f of PURE) {
    const imports = [...read("proyecto", f).matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
    assert.ok(imports.every((i) => i.startsWith("./")), `${f}: ${imports.join(", ")}`);
    assert.ok(!/writeTextFile|writeFile|(?<![.\w])exec\(|\bfs\./.test(code(read("proyecto", f))), `${f} writes nothing and runs nothing of its own`);
  }
  assert.ok(!/\bfetch\(/.test(code(read("proyecto", "deps.js")).replace(/this\.fetch\(/g, "")), "deps.js only calls the fetch it is given");
});

test("the tab never reads env or auth files or tokens; it writes only the refresh request (names only) and its kept view (T46); its only process is the out-of-host registry refresh; the host never fetches (T38d)", () => {
  const src = code(read("proyecto-tab.js"));
  assert.ok(!/\.env|auth\.json|_authToken|_auth\b|NPM_TOKEN|Authorization/i.test(src));
  const writes = src.match(/writeFile\([^)]*\)|writeTextFile\([^)]*\)/g) ?? [];
  assert.equal(writes.length, 2);
  assert.equal(writes.filter((x) => /reqFile.*refreshRequestText/.test(x)).length, 1, "the request: package names and registry urls");
  assert.equal(writes.filter((x) => /vistaFile, vistaText/.test(x)).length, 1, "T46: the kept view of the project (cache-vista.js packVista)");
  assert.ok(src.includes("VISTA_DIR"), "under data/proyecto/vista");
  const execs = src.match(/(?<![.\w])exec\([^)]*\)/g) ?? [];
  assert.equal(execs.length, 1, "one process: the registry refresh");
  assert.match(execs[0], /"node".*deps-refresh\.mjs/);
  assert.equal((src.match(/\bfetch\(/g) ?? []).length, 0, "the host thread never fetches");
  assert.ok(src.includes("data/proyecto/registry"));
  assert.ok(src.includes("data/proyecto/requests"));
  const servers = fs.readFileSync(path.join(mod, "..", "es-inspector", "origen.js"), "utf8");
  assert.equal(read("origen.js"), servers, "origen.js stays byte-identical across mods: the Proyecto note lives in proyecto/nota.js");
});

test("the stack scan never lists or opens env files (none of its sources names one)", () => {
  // RB-12c: the walk lives in manifests.js (the Stack and the Dependencias blocks both use it)
  for (const f of ["stack.js", "manifests.js"]) assert.ok(!/\.env/i.test(code(read("proyecto", f))), f);
  assert.match(code(read("proyecto", "manifests.js")), /name\.startsWith\("\."\)/, "dot folders are skipped");
});

test("the note texts say what leaves the machine and that nothing is created", async () => {
  const { PROYECTO_NOTA } = await import(pathToFileURL(path.join(mod, "proyecto", "nota.js")).href);
  const all = PROYECTO_NOTA.join("\n");
  assert.match(all, /solo envía los nombres de los paquetes/);
  assert.match(all, /registry=/);
  assert.match(all, /6 h/);
  assert.ok(!/Cumplimiento/.test(all), "T45: the compliance line moved to CUMPLIMIENTO_NOTA");
  const { CUMPLIMIENTO_NOTA } = await import(pathToFileURL(path.join(mod, "proyecto", "nota.js")).href);
  const cum = CUMPLIMIENTO_NOTA.join("\n");
  assert.match(cum, /solo lectura/);
  assert.match(cum, /okfRoot/);
  assert.match(cum, /nunca crea archivos en el proyecto/);
  assert.match(cum, /Nunca lee \.env\*/);
  assert.match(all, /Nunca lee \.env\*/);
});

// gentle-unico T10 (S13 / S14): the strip is Cambios · Workers · Todos · Auditorías · Servidores · Proyecto | Notas · Core; Proyecto is the last of the primary group and keeps its own panel.
installHostStubs();
globalThis.__host = { checking: () => false, appHome: () => path.join(here, "..", "..", ".."), home: () => path.join(here, "..", "..", "..", ".."), theme: () => ({}), fonts: () => [] };
const Main = await import(pathToFileURL(path.join(mod, "main.js")).href);

test("the inspector shows the Proyecto tab as the 6th and last of the primary group, with its icon, count slot and its own panel", async () => {
  assert.deepEqual(Main.PRIMARY.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"]);
  assert.deepEqual(Main.PRIMARY.map((t) => t.label), ["Cambios", "Workers", "Todos", "Auditorías", "Servidores", "Proyecto"]);
  assert.deepEqual(Main.PRIMARY.at(-1), { id: "proyecto", label: "Proyecto", icon: "proyecto" });
  assert.deepEqual(Main.SECONDARY.map((t) => t.label), ["Notas", "Core"]);
  assert.deepEqual(Main.STRIP.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas", "core"]);
  // the panels this mod draws: the primary group + Docs y Reglas (Notas is the layout stack's own panel)
  assert.deepEqual(Main.TABS.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"]);
  assert.equal(Main.tabFrom("proyecto"), "proyecto", "a remembered Proyecto stays Proyecto");
  assert.ok(fs.existsSync(path.join(mod, "icons", "proyecto.svg")));
  const main = read("main.js");
  assert.ok(main.includes('import { ProyectoTab } from "./proyecto-tab.js"'));
  assert.ok(main.includes("this.proyecto = new ProyectoTab(this)"));
  assert.ok(main.includes("proyecto: this.proyecto"), "its own panel: tabs[proyecto] is the ProyectoTab, drawn by render(cx)");
  assert.ok(main.includes("const tab = this.tabs[this.tab] ?? this.cambios;"));
  assert.deepEqual(Main.badgesOf({ proyecto: new (await import(pathToFileURL(path.join(mod, "proyecto-tab.js")).href)).ProyectoTab() }).proyecto, "", "its count slot is empty");
});

test("the skills map is under the Herdr home and is the file the tab reads", () => {
  assert.ok(fs.existsSync(path.join(here, "..", "..", "proyecto", "skills-map.json")));
  assert.match(read("proyecto", "skills.js"), /MAP_FILE = "flujo\/proyecto\/skills-map\.json"/);
});

test("C38: the tab reads okfRoot from flujo.json (no hardcoded OKF path) and adds skills-map.local.json to the shared map", () => {
  const cumpl = code(read("cumplimiento-tab.js")); // T45: the compliance load lives in its own tab
  assert.match(cumpl, /okfRootOf\(await fs\.readFile\(`\$\{fwd\(appHome\(\)\)\}\/\$\{CONFIG_FILE\}`/);
  assert.ok(!/defaultOkfRoot/.test(cumpl));
  const src = code(read("proyecto-tab.js"));
  assert.ok(!/defaultOkfRoot/.test(src));
  assert.match(src, /MAP_LOCAL_FILE = "flujo\/proyecto\/skills-map\.local\.json"/);
  assert.match(src, /mapping\.map\[k\] = \[\.\.\.new Set\(\[\.\.\.\(mapping\.map\[k\] \?\? \[\]\), \.\.\.v\]\)\]/);
  const tabsMain = code(fs.readFileSync(path.join(mod, "..", "es-tabs", "main.js"), "utf8"));
  assert.ok(!/defaultOkfRoot/.test(tabsMain));
});
