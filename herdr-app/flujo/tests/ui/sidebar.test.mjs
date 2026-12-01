// T12a (S5 c, d): the sidebar's brand row holds the SQL / API / Skills icon buttons (no separate tools row) and the
// layout's two headers have the same height. Static: reads the layout JSON and the mod source; no host needed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const layout = JSON.parse(fs.readFileSync(path.join(home, "layouts", "herdr-funky-es.json"), "utf8"));
const src = fs.readFileSync(path.join(home, "mods", "es-sidebar", "main.js"), "utf8");
const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
const brandFn = src.slice(src.indexOf("  brand(c) {"), src.indexOf("  // The panel's `r`"));

test("layout: the sidebar brand row and the tab strip have the same height (44 px)", () => {
  assert.deepEqual(find(layout, "brand").size, { px: 44 });
  assert.deepEqual(find(layout, "tabs").size, { px: 44 });
  assert.equal(find(layout, "brand").content.props.part, "brand");
});

test("layout: the sidebar defaults to 300 px and the right panel to 680 px (L45: wider, more room)", () => {
  assert.deepEqual(find(layout, "sidebar").size, { px: 300 });
  assert.deepEqual(find(layout, "panel").size, { px: 680 });
  assert.ok(find(layout, "panel").min <= 340 && find(layout, "panel").max >= 900, "narrow and wide panels stay possible");
  const state = JSON.parse(fs.readFileSync(path.join(home, "layouts", ".state", "herdr-funky-es.json"), "utf8"));
  const panel = (function walk(n) { return n && (n.id === "panel" ? n : (n.children ?? []).map(walk).find(Boolean)); })(state.layout ?? state);
  if (panel?.size) assert.equal(panel.size.px, 680, "the saved state has the same width");
});

test("layout (RB-12f): no 0 px servers block and no 22 px notes strip; Notas is a child of the right panel's stack", () => {
  assert.equal(find(layout, "servers"), undefined);
  assert.equal(layout.children.some((c) => c.id === "notas"), false);
  assert.deepEqual(find(layout, "panel-views").children.map((c) => c.id), ["inspector", "notas"]);
});

test("brand (L45): SQL, API and Skills left the brand row (mark + title only); the inspector footer has them with the same commands", () => {
  for (const id of ["tool-sql", "tool-api", "tool-skills", "brand-tools"]) assert.ok(!brandFn.includes(id), `${id} is gone from the brand row`);
  assert.ok(!/run\(/.test(brandFn), "the brand row runs no command");
  const main = fs.readFileSync(path.join(home, "mods", "es-inspector", "main.js"), "utf8");
  assert.match(main, /id: "sql", icon: "sql", tip: "SQL: [^"]*", command: \["es-tabs\.sql"\]/);
  assert.match(main, /id: "api", icon: "api", tip: "API: [^"]*", command: \["es-tabs\.api"\]/);
  assert.match(main, /id: "skills", icon: "skills", tip: "Skills: [^"]*", command: \["mod\.open", \{ name: "flujo-skills" \}\]/);
  for (const icon of ["sql", "api", "skills"]) assert.ok(fs.existsSync(path.join(home, "mods", "es-inspector", "icons", `${icon}.svg`)), icon);
});

test("tools (L45): tooltips are label + shortcut", () => {
  const main = fs.readFileSync(path.join(home, "mods", "es-inspector", "main.js"), "utf8");
  assert.match(main, /tip: "SQL: [^"]*\(Ctrl\+Shift\+Q\)"/);
  assert.match(main, /tip: "API: [^"]*\(Ctrl\+Shift\+R\)"/);
  assert.match(main, /tip: "Skills: [^"]*\(Ctrl\+Shift\+S\)"/);
});

test("brand (L45): one row with the mark and the title, 44 px tall, no tools", () => {
  assert.ok(!/TOOL_PX/.test(src), "the tool size constant is gone");
  assert.match(brandFn, /h_flex\(\)\.id\("brand"\)\.size_full\(\)/);
  assert.match(brandFn, /id\("brand-title"\)/);
  assert.ok(!/\.h\(46\)|\.pb\(8\)/.test(brandFn));
  assert.ok(fs.existsSync(path.join(home, "mods", "es-sidebar", "icons", "mark.svg")));
});
