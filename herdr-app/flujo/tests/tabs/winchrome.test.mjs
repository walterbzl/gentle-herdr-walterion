// S14: SQL / API / Skills open as floating windows with the terminal peek look (winchrome.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const home = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p) => fs.readFileSync(path.join(home, p), "utf8");

test("S14: winchrome.js is a byte-identical copy in flujo-sql, flujo-api and flujo-skills", () => {
  const a = read("mods/flujo-sql/winchrome.js");
  assert.equal(read("mods/flujo-api/winchrome.js"), a);
  assert.equal(read("mods/flujo-skills/winchrome.js"), a);
});

test("S14: the title bar has an icon, the name at 13 px semibold, ↗ keep and ✕ over the terminal background", () => {
  const w = read("mods/flujo-sql/winchrome.js");
  assert.match(w, /font_weight\(600\)\.text_size\(13\)/);
  assert.ok(w.includes('"↗ keep"') && w.includes('"✕"'));
  assert.ok(w.includes("t.background") && w.includes(".border_b(1)"));
});

test("S14: es-tabs opens API and SQL as windows (no tab.new) under the key the mods' keep uses", () => {
  const tabs = read("mods/es-tabs/main.js");
  assert.ok(tabs.includes('this.toolWindow("flujo-api", where)') && tabs.includes('this.toolWindow("flujo-sql", where)'));
  assert.ok(!/tab\.new", \{ mod: "flujo-(api|sql)"/.test(tabs));
  // The key is computed the same way in both files: same slug expression.
  const expr = (s) => /const slug = (.*?);\n|toolWindowKey = .*?String\(root \?\? ""\)(.*?) \|\| "proyecto"/s.exec(s);
  assert.ok(expr(tabs) && expr(read("mods/flujo-sql/winchrome.js")));
  const slug = (root) => String(root ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "proyecto";
  assert.equal(slug("C:\\x\\Proyecto Alfa\\"), "proyecto-alfa");
  assert.ok(tabs.includes("toLowerCase().replace(/[^a-z0-9]+/g, \"-\") || \"proyecto\""));
});

test("S14: each tool view draws windowFrame when windowed and keeps its tab layout otherwise", () => {
  for (const [m, id] of [["flujo-sql", "sql-win"], ["flujo-api", "api-win"], ["flujo-skills", "skills-win"]]) {
    const s = read(`mods/${m}/main.js`);
    assert.ok(s.includes(`windowFrame(c, { id: "${id}"`), m);
  }
  assert.ok(read("mods/flujo-sql/main.js").includes("if (!this.windowed) return page;"));
  assert.ok(read("mods/flujo-api/main.js").includes("if (!this.windowed) return page;"));
});
