// T41 / S31: empty states as title + note (Desktop) instead of one-liners, and the logs window opening on «Todos» with the segments in the order
// Todos / BE / FE (panel and window alike). Under node with the host stubbed.
// Run:  node --test flujo/tests/logs/vacios-t41.test.mjs        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods");
installHostStubs();
globalThis.__host = { checking: () => true, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home, shared: () => null, setShared: () => null, props: () => ({}) };
const L = await import(pathToFileURL(path.join(mods, "es-inspector", "logs-tab.js")).href);
const F = await import(pathToFileURL(path.join(mods, "flujo-logs", "main.js")).href);
const src = (p) => fs.readFileSync(path.join(mods, p), "utf8").replace(/^\s*\/\/.*$/gm, "");

const CASES = [
  [{ role: "BE", address: null }, { title: "Sin servidor BE", note: "La sesión lo inicia cuando haga falta." }],
  [{ role: "FE", address: "t3" }, { title: "Sin salida todavía", note: "El servidor aún no escribió nada; se vuelve a leer cada 2 s." }],
  [{ jobs: 2 }, { title: "Sin salida todavía", note: "El servidor aún no escribió nada; se vuelve a leer cada 2 s." }],
  [{ all: true }, { title: "Aún no hay entradas", note: "Espera a los servidores del flujo o abre un archivo con + Archivo." }],
  [{}, { title: "El archivo no tiene entradas", note: "Se vuelve a leer mientras tail esté activo." }],
  [{ filtered: true, role: "BE" }, { title: "Ninguna entrada coincide", note: "Cambia el filtro o activa más niveles." }],
];

test("emptyLog: every empty log list is a title + a note; the inspector's panel and the logs window say the same", () => {
  for (const [input, want] of CASES) {
    assert.deepEqual(L.emptyLog(input), want, JSON.stringify(input));
    assert.deepEqual(F.emptyLog(input), want, `window: ${JSON.stringify(input)}`);
  }
});

test("the empty states named by QA T38 are kit emptyState / title+note now, not one-line notes", () => {
  const wk = src("es-inspector/workers-tab.js");
  for (const t of ["Sin trabajos en segundo plano", "Sin subagentes en curso", "Nada terminado todavía", "Sin llamadas a herramientas todavía"]) {
    assert.ok(!wk.includes(`this.note(c, "${t}")`), `workers: ${t} is not a one-liner`);
    assert.match(wk, new RegExp(`emptyState\\(c, "[a-z-]+", \\{ title: "${t}", note: "`), `workers: ${t} has a title and a note`);
  }
  const gh = src("es-inspector/github-tab.js");
  assert.ok(!/this\.line\(c, q \? "Nada coincide/.test(gh));
  assert.match(gh, /title: "No hay pull requests abiertos", note: "/);
  assert.match(gh, /title: "No hay issues abiertos", note: "/);
  const lt = src("es-inspector/logs-tab.js");
  assert.ok(!lt.includes(`this.message(c, info.jobs ? "Sin salida todavía"`));
  assert.ok(!lt.includes(`this.message(c, "Ninguna entrada coincide`));
  const fl = src("flujo-logs/main.js");
  assert.ok(!fl.includes(`this.message(c, info.jobs ? "Sin salida todavía"`));
  assert.ok(!fl.includes(`this.message(c, "Ninguna entrada coincide`));
  assert.match(fl, /body = this\.empty\(c, emptyLog\(/);
});

test("logs window: opens on «Todos» unless a source is asked for; the segments are Todos / BE / FE then the files (as the inspector's panel)", () => {
  const fl = src("flujo-logs/main.js");
  assert.match(fl, /this\.active = src === "be" \? serverId\("BE"\) : src === "fe" \? serverId\("FE"\) : ALL;/);
  assert.match(fl, /const sources = \[ALL, serverId\("BE"\), serverId\("FE"\), \.\.\.this\.model\.fileIds\(\)\];/);
  const seg = src("es-inspector/servers-section.js");
  assert.match(seg, /SEGMENTS = \[\{ id: ALL, label: "Todos" \}, \{ id: serverId\("BE"\), label: "BE" \}, \{ id: serverId\("FE"\), label: "FE" \}\]/);
});
