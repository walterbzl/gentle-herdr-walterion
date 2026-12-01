// T13 / S16: the Herdr panel reads ODD documents with ONE parser: mods/es-inspector/odd/parser.js is a byte-identical copy of flujo/odd/parser.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const aqui = (rel) => fileURLToPath(new URL(rel, import.meta.url));

test("copia: mods/es-inspector/odd/parser.js es idéntico byte a byte a flujo/odd/parser.mjs", () => {
  const canon = readFileSync(aqui("../../odd/parser.mjs"));
  const copia = readFileSync(aqui("../../../mods/es-inspector/odd/parser.js"));
  assert.ok(canon.equals(copia), "la copia del panel difiere del parser canónico: cópialo de nuevo");
});

test("panel: auditor/odd.js lee una línea canónica con ruta, estado con nota, descartada y commit corto", async () => {
  const { summarizeDocs } = await import("../../../mods/es-inspector/auditor/odd.js");
  const text = [
    "# demo", "", "## Specs", "- **S1 Uno.** texto", "", "## Tasks",
    "- [x] T1 [S1] Hecha — route: writer — commit: 7fb679e1234 — status: done",
    "- [ ] T2 [S1] En curso — route: writer — commit: n/a — status: in_progress (revisando)",
    "- [ ] T3 [S1] Bloqueada — route: parent — commit: n/a — status: blocked (espera X)",
    "- [ ] T4 [S1] Vieja — route: writer — commit: n/a — status: dropped",
    "", "## Log", "- L1 ok",
  ].join("\n");
  const [d] = summarizeDocs([{ file: "odd/tasks/demo.md", text, mtime: 1 }]);
  assert.deepEqual(d.tasks, { total: 3, done: 1, open: 2 });
  const by = Object.fromEntries(d.allTasks.map((t) => [t.id, t]));
  assert.equal(by.T1.commits[0], "7fb679e1234");
  assert.equal(by.T2.status, "in_progress");
  assert.equal(by.T2.statusNote, "revisando");
  assert.equal(by.T3.status, "blocked");
  assert.equal(by.T3.statusNote, "espera X");
  assert.equal(by.T3.route, "parent");
  assert.equal(by.T4.status, "dropped");
});
