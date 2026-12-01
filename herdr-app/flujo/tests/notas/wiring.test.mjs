// Wiring checks of the notes panel (S26 / C32; RB-12f: the fifth tab of the right panel): the shared project rule copy, the layout's floating block, the key and
// palette entries, and the guarantees the mod promises. Static: reads files, runs nothing.
// Run:  node --test flujo/tests/notas/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const D = await import(pathToFileURL(path.join(home, "mods", "flujo-notas", "drawer.js")).href);
const read = (...p) => fs.readFileSync(path.join(home, ...p), "utf8");
const code = (src) => src.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

// Walks a layout tree: every node with its id.
function nodes(node, out = []) {
  out.push(node);
  for (const c of node.children ?? []) nodes(c, out);
  return out;
}

test("project.js and projectio.js are byte-identical to the es-inspector copy (C30: one rule, one copy per mod)", () => {
  assert.equal(read("mods", "flujo-notas", "project.js"), read("mods", "es-inspector", "project.js"));
  assert.equal(read("mods", "flujo-notas", "projectio.js"), read("mods", "es-inspector", "projectio.js"));
});

test("RB-12f: no floating block and no root-level notes strip; `notas` is the second child of the `panel-views` stack (mod flujo-notas {part:\"panel\"})", () => {
  const layout = JSON.parse(read("layouts", "herdr-funky-es.json"));
  assert.deepEqual(nodes(layout).flatMap((n) => n.floating ?? []), [], "nothing floats over the terminals");
  const all = nodes(layout).filter((x) => x.id === "notas");
  assert.equal(all.length, 1, "exactly one `notas` node");
  assert.equal(layout.children.some((c) => c.id === "notas"), false, "the 22 px strip at the far right of the window is gone");
  const stack = nodes(layout).find((x) => x.id === D.STACK_ID);
  assert.equal(stack.type, "stack");
  assert.deepEqual(stack.children.map((c) => c.id), [D.INSPECTOR_ID, D.NOTAS_ID]);
  assert.equal(stack.active, D.INSPECTOR_ID, "the inspector is the default child");
  const n = all[0];
  assert.equal(n.type, "block");
  assert.equal(n.hidden, undefined);
  assert.equal(n.content.mod, "flujo-notas");
  assert.deepEqual(n.content.props, { part: "panel" });
});

test("main.js drives the panel through layout.select / drawer.js, listens for flujo-notas commands and no longer uses placement()/peek/the 22 px bookmark", () => {
  const src = code(read("mods", "flujo-notas", "main.js"));
  assert.ok(!/\bplacement\b|\bpeek\b|hovered|bookmark|layout\.resize|nodePx|DRAWER_ID/.test(src), "no floating placement, bookmark or resize left");
  assert.match(src, /from "\.\/drawer\.js"/);
  assert.match(src, /nextCommand\(\)/);
  assert.match(src, /run\(s\.name, s\.args\)/, "runs the planned app commands");
  assert.match(src, /part === "panel"/);
  assert.match(src, /activeChild\(layout\(\)\)/);
  const raw = read("mods", "flujo-notas", "main.js");
  assert.ok(raw.includes("TAB_TIP") && read("mods", "flujo-notas", "drawer.js").includes("Volver al inspector (Ctrl+Shift+M)"), "tooltip text");
  assert.ok(raw.includes("‹"), "the way back to the inspector");
  assert.match(raw, /notas-head"\)\.flex_none\(\)\.h\(42\)/, "the header is 42 px like the inspector's strip");
});

test("keys.json: ctrl-shift-m runs flujo-notas.toggle in layout:herdr-funky-es and no other binding uses it", () => {
  // In a Herdr home: keys.json. In the exported repository only the layout's keys ship (keys.herdr-funky-es.json).
  const keys = JSON.parse(read(fs.existsSync(path.join(home, "keys.json")) ? "keys.json" : "keys.herdr-funky-es.json"));
  assert.equal(keys["layout:herdr-funky-es"]["ctrl-shift-m"], "flujo-notas.toggle");
  for (const [section, map] of Object.entries(keys)) {
    if (section === "layout:herdr-funky-es") continue;
    assert.equal(map["ctrl-shift-m"], undefined, `ctrl-shift-m is already bound in ${section}`);
  }
  const used = Object.keys(keys["layout:herdr-funky-es"]);
  assert.equal(used.filter((k) => k === "ctrl-shift-m").length, 1);
});

test("mod.json: the keyed pop-out window stays, and the palette entry `Notas` runs flujo-notas.toggle (reachable: it selects the notes in the panel stack)", () => {
  const m = JSON.parse(read("mods", "flujo-notas", "mod.json"));
  assert.equal(m.overlay.kind, "window");
  assert.equal(m.overlay.key, "flujo-notas");
  const p = m.palette.find((x) => x.title === "Notas");
  assert.ok(p, "palette entry Notas");
  assert.equal(p.command, "flujo-notas.toggle");
  assert.equal(p.args, undefined);
});

test("the mod never reads a space's folder for the project and stores notes only under data/notas", () => {
  for (const f of ["main.js", "notas.js", "notasio.js"]) {
    const src = code(read("mods", "flujo-notas", f));
    assert.ok(!/\bsp(?:ace)?\??\.folder\b|spaceFolder/.test(src), `${f} reads a space folder`);
  }
  const notas = read("mods", "flujo-notas", "notas.js");
  assert.match(notas, /\/data\/notas/);
  const main = code(read("mods", "flujo-notas", "main.js"));
  assert.ok(!/writeTextFile|fs\.writeFile/.test(main), "writes go through notasio/notas only");
});

test("the project section label is `Proyecto · <nombre>` and Sin proyecto leaves only Global (copy used by the view)", () => {
  const src = read("mods", "flujo-notas", "notas.js");
  assert.match(src, /`Proyecto · \$\{project\}`/);
  assert.match(src, /label: "Global"/);
});

test("main.js: the shown check is `expanded()`; `open(cx, section, note)` stays the note opener (a zero-arg open() once shadowed it)", () => {
  const src = code(read("mods", "flujo-notas", "main.js"));
  assert.match(src, /^  expanded\(\) \{/m);
  assert.ok(!/this\.open\(\)/.test(src), "no zero-argument this.open()");
  assert.equal((src.match(/^  (?:async )?open\(/gm) ?? []).length, 1, "a single open method");
  assert.ok(!/(?<![.\w])(?:exec|notify)\(/.test(src), "no leftover debugging");
  assert.ok(!/\bdbg\b/.test(src));
});

test("B-L6: a project change closes the previous project's open note (track -> closeForeign, using ownsNote)", () => {
  const src = code(read("mods", "flujo-notas", "main.js"));
  assert.match(src, /import \{[^}]*\bownsNote\b[^}]*\} from "\.\/notas\.js"/);
  const track = src.slice(src.indexOf("  track(cx, project, open)"), src.indexOf("  closeForeign(cx)"));
  assert.match(track, /this\.projectRoot = root \?\? "";\s*this\.closeForeign\(cx\);/);
  const close = src.slice(src.indexOf("  closeForeign(cx)"), src.indexOf("  refreshLists(cx)"));
  assert.match(close, /ownsNote\(cur, this\.sections\(\)\)/);
  assert.match(close, /this\.flush\(cx\)/, "pending edits are saved first");
  assert.match(close, /this\.cur = null/);
});
