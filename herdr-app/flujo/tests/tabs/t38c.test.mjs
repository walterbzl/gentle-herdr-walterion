// T38c (S33 / C36 items 12, 14): the project published by es-tabs, key map, wiring.
// gentle-unico T1 (S1): the dialog text / crowded-bar tests of the 3-terminal flow moved to respaldos/flujo-3-terminales/flujo/tests/tabs/t38c.test.mjs.
// Run:  node --test flujo/tests/tabs/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const read = (rel) => fs.readFileSync(path.join(home, rel), "utf8");

// ---- C36-14: the project is published ----

test("main.js publishes flujo.proyecto {tabId, root, ts} from the C30 watcher, only on a change", () => {
  const main = read("mods/es-tabs/main.js");
  assert.match(main, /setShared\("flujo\.proyecto", value\)/);
  assert.match(main, /const value = \{ tabId: tab\?\.id \?\? null, root: p\.root \|\| "", ts: Date\.now\(\) \}/);
  assert.match(main, /if \(p\.pending\) return;/);
  assert.match(main, /if \(key === this\.published\) return;/);
  assert.match(main, /this\.publishProject\(list, cx\);/);
});

// ---- C36-12: key map ----

// In a Herdr home: keys.json (with the global and terminal sections). In the exported repository only the layout's keys
// ship (keys.herdr-funky-es.json), so the collision checks against global / terminal run on empty sections.
const keysFile = fs.existsSync(path.join(home, "keys.json")) ? "keys.json" : "keys.herdr-funky-es.json";
const keys = { global: {}, terminal: {}, ...JSON.parse(read(keysFile)) };
const funky = keys["layout:herdr-funky-es"];

// gentle-unico T10 (S13 / S14): the strip is Cambios · Workers · Todos · Auditorías · Servidores · Proyecto | Notas · Core, so 1-8 follow STRIP order; 9 is not bound (Notas is also on ctrl-shift-m).
test("keys: inspector tabs 1-8 on cmd-alt-N and on the Windows-safe ctrl-shift-N in strip order (2 Workers, 3 Todos, 4 Auditorías, 5 Servidores, 6 Proyecto, 7 Docs y Reglas, 8 Notas); 9 is not bound; Notas also on ctrl-shift-m", () => {
  const ids = ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas"];
  ids.forEach((id, i) => {
    assert.equal(funky[`cmd-alt-${i + 1}`], `es-inspector.tab-${id}`);
    assert.equal(funky[`ctrl-shift-${i + 1}`], `es-inspector.tab-${id}`);
  });
  assert.equal(funky["cmd-alt-8"], "es-inspector.tab-core", "cmd-alt-8"); // T20: Core is the ninth
  assert.equal(funky["ctrl-shift-8"], "es-inspector.tab-core", "ctrl-shift-8");
  assert.equal(funky["ctrl-shift-m"], "flujo-notas.toggle");
  assert.equal(funky["ctrl-shift-j"], "mod.open:flujo-ajustes", "the settings key is untouched");
});

test("keys: es-tabs.logs has its own chord and the neighbours kept theirs", () => {
  assert.equal(funky["ctrl-shift-g"], "es-tabs.logs");
  assert.equal(funky["ctrl-shift-r"], "es-tabs.api");
  assert.equal(funky["ctrl-shift-q"], "es-tabs.sql");
  assert.equal(funky["ctrl-shift-m"], "flujo-notas.toggle");
  assert.equal(funky["ctrl-shift-s"], "mod.open:flujo-skills");
});

test("keys: no new chord uses AltGr (ctrl-alt), and none shadows a global / terminal binding", () => {
  for (const k of Object.keys(funky)) assert.ok(!/^ctrl-alt-(?!shift-escape)/.test(k), `${k} is AltGr on Windows`);
  for (const sec of ["global", "terminal"]) for (const k of Object.keys(funky)) {
    if (k in keys[sec]) assert.fail(`${k} is bound in ${sec} too`);
  }
  if (keysFile === "keys.json") assert.equal(keys.global["ctrl-1"], "tab.select:1"); // the existing ctrl-N tab keys are untouched
});

test("keys: every es-inspector.tab-<id> targets a tab the inspector has", () => {
  const src = read("mods/es-inspector/main.js");
  const tabs = [...src.matchAll(/\{ id: "(\w+)", label: "[^"]+", icon:/g)].map((m) => m[1]);
  for (const a of Object.values(funky)) {
    const m = /^es-inspector\.tab-(\w+)$/.exec(a);
    if (m) assert.ok(tabs.includes(m[1]), `inspector has no tab ${m[1]}`);
  }
});

// ---- gentle-unico S1: the 3-terminal flow is gone from the tab bar, the keys and the palette ----

const noComments = (src) => src.replace(/\/\/.*$/gm, "");

test("S1: no Flujo ORQ/BE/FE buttons, launch dialog, flow keys or palette entries remain in es-tabs", () => {
  const main = noComments(read("mods/es-tabs/main.js"));
  assert.ok(!/flowButton|flowCollapsed|flujo-start|confirmTitle|findFlowTab|"tab-flujo|ORQ\/BE/.test(main));
  assert.ok(!/from "\.\/(confirm|crowd|flujo-detect|cumplimiento)\.js"/.test(main));
  for (const f of ["confirm.js", "crowd.js", "flujo-detect.js", "cumplimiento.js"]) assert.ok(!fs.existsSync(path.join(home, "mods", "es-tabs", f)), f);
  assert.equal(funky["ctrl-shift-a"], undefined);
  assert.equal(funky["ctrl-shift-y"], undefined);
  assert.ok(!Object.values(funky).some((a) => /es-tabs\.flujo/.test(a)));
  const mod = JSON.parse(read("mods/es-tabs/mod.json"));
  assert.equal(mod.palette, undefined, "no flow palette entries");
});

test("S1: the 3-terminal flow files are kept under respaldos/flujo-3-terminales/, not in the product", () => {
  for (const f of ["flujo-start.ps1", "flujo-msg.ps1"]) {
    assert.ok(!fs.existsSync(path.join(home, "flujo", f)), `${f} is out of the product`);
    assert.ok(fs.existsSync(path.join(home, "respaldos", "flujo-3-terminales", "flujo", f)), `${f} is kept under respaldos`);
  }
  assert.ok(fs.existsSync(path.join(home, "flujo", "flujo-server.ps1")), "flujo-server.ps1 stays (servers BE/FE)");
});

// L19 (gentle-unico): + now opens a plain PowerShell tab; the Gentle Shell session has its own button (launch.test.mjs).
test("S1: Gentle Shell sessions start through launch.js (tab.new with the built request); api / logs / sql commands are untouched", () => {
  const main = read("mods/es-tabs/main.js");
  assert.match(main, /run\("tab\.new", launchRequest\(\{ kind,/);
  for (const c of ["api", "logs", "sql"]) assert.ok(main.includes(`else if (c === "${c}") this.${c}()`), c);
});

test("S1: es-tabs.flujo (still sent by other mods' 'Iniciar flujo' buttons) only posts a notice and launches nothing", () => {
  const main = read("mods/es-tabs/main.js");
  const fn = /flujoRetirado\(\) \{([\s\S]*?)\n  \}/.exec(main);
  assert.ok(fn, "flujoRetirado exists");
  assert.ok(fn[1].includes("notify("));
  assert.ok(!/run\(|openOverlay|exec\(/.test(fn[1]));
  assert.ok(main.includes('if (c === "flujo") this.flujoRetirado()'));
  assert.ok(!noComments(main).includes('"flujo-claude"'));
});
