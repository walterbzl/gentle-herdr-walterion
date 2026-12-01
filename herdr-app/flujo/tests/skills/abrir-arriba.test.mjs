// T44 (S18, S31): the Skills window opens with its list at the top. The open path restored the last used row AND scrolled it
// into view (ScrollHandle.scroll_to_item = smallest scroll, so the row landed on the bottom edge and the first visible row was
// cut at the top: 16-ventana-skills.png). Now the row stays selected (and in the detail) but the list is not scrolled on open;
// keys and a search still scroll to their row.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const main = (await fs.readFile(path.join(here, "..", "..", "..", "mods", "flujo-skills", "main.js"), "utf8")).replace(/\/\/.*$/gm, "");
const body = (name) => {
  const i = main.indexOf(`\n  ${name}(`);
  assert.ok(i > 0, `${name} exists`);
  return main.slice(i, main.indexOf("\n  }\n", i));
};

test("open path: the last used row is selected without scrolling the list (reveal = false)", () => {
  const open = body("rescan");
  const call = /this\.pick\(cx, target, true, ([^)]*)\)/.exec(open);
  assert.ok(call, "the open path picks the restored row");
  assert.equal(call[1].trim(), "false", "no scroll on open: the list starts at its top");
  assert.ok(/initialPick\(all, await this\.loadLast\(\)\)/.test(open), "the last used row is still restored");
});

test("keys and search still scroll to their row", () => {
  assert.ok(/this\.pick\(cx, g, false, true\)/.test(body("step")), "arrow keys reveal");
  assert.ok(/false, true\);/.test(main.slice(main.indexOf("this.input.on(\"change\""), main.indexOf("this.input.on(\"change\"") + 600)), "a search reveals its match");
  assert.ok(/scroll_to_item\(i\)/.test(body("pick")), "pick still knows how to reveal");
});
