// RB-12f / RB-12g (S5, design 04): the inspector's tab strip is 42 px like the sidebar brand row and the es-tabs strip and is calm: an inactive
// tab is its icon with a neutral counter in its corner, the active one shows its label; Notas, the last tab, selects the notes in the right
// column's layout stack. The es-servers block is gone: the
// publisher runs inside es-inspector. Runs the mod under node with the host stubbed (flujo/tests/tabs/_host-stub.mjs).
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
const layout = JSON.parse(fs.readFileSync(path.join(home, "layouts", "herdr-funky-es.json"), "utf8"));
const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
installHostStubs();
globalThis.__host = { checking: () => false, theme: () => ({}), fonts: () => [] };
const Main = await import(pathToFileURL(path.join(mods, "es-inspector", "main.js")).href);
const D = await import(pathToFileURL(path.join(mods, "flujo-notas", "drawer.js")).href);

// L45: the strip is 46 px, one row (replaced by responsive.test.mjs)

test("shortCount: only the number beside the icon (`3 fallan`, `2 err`, `12`), `Cumple` -> OK, nothing -> nothing", () => {
  assert.equal(Main.shortCount("3 fallan"), "3");
  assert.equal(Main.shortCount("2 avisos"), "2");
  assert.equal(Main.shortCount("2 err"), "2");
  assert.equal(Main.shortCount("1243"), "1243");
  assert.equal(Main.shortCount("Cumple"), "OK");
  assert.equal(Main.shortCount("…"), "…");
  assert.equal(Main.shortCount(""), "");
  assert.equal(Main.shortCount(null), "");
  assert.equal(Main.shortCount(undefined), "");
});

// L45: the strip is planned from the measured width (replaced by responsive.test.mjs)

test("Notas tab: the ids the inspector selects are the layout stack's ids and the notes mod's constants", () => {
  assert.equal(Main.PANEL_STACK, D.STACK_ID);
  assert.equal(Main.NOTAS_CHILD, D.NOTAS_ID);
  const stack = find(layout, Main.PANEL_STACK);
  assert.equal(stack.type, "stack");
  assert.ok(stack.children.some((c) => c.id === Main.NOTAS_CHILD && c.content.mod === "flujo-notas"));
  assert.ok(stack.children.some((c) => c.id === D.INSPECTOR_ID && c.content.mod === "es-inspector"));
});

// L45: Notas is an inspector tab, not a layout.select (replaced by responsive.test.mjs)

test("the layout has no zero-size servers block and the notes strip is gone; the publisher is a class of es-inspector started in init", () => {
  assert.equal(find(layout, "servers"), undefined);
  assert.equal(layout.children.some((c) => c.id === "notas"), false);
  const src = read("es-inspector", "main.js");
  assert.match(src, /import \{ ServersPublisher \} from "\.\/publisher\.js"/);
  assert.match(src, /this\.publisher\.start\(cx\)/);
  const pub = read("es-inspector", "publisher.js");
  assert.match(pub, /if \(checking\(\)\) return;/, "herdr-app check starts no timer");
});
