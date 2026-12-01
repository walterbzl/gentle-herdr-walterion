// gentle-unico T45 (S31): the sidebar's agents header in Spanish (Desktop\herdr-capturas\19-barra-lateral: «Agents» / «2 active · 4»).
// Run:  node --test flujo/tests/cards/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installRecorder } from "../ui/_t45-rec.mjs";

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mods", "flujo-agent-cards", "main.js");
installRecorder([MAIN]);
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const M = await import(pathToFileURL(MAIN).href);

test("T45: the agents header reads «Agentes» and «N activos · total» (singular «1 activo»), Demo and the empty state in Spanish", () => {
  assert.deepEqual(M.agentsHeader(2, 4, false), { title: "Agentes", count: "2 activos · 4", empty: "Aún no hay agentes. Aparecen aquí cuando informan su estado." });
  assert.equal(M.agentsHeader(1, 3, false).count, "1 activo · 3");
  assert.equal(M.agentsHeader(0, 2, false).count, "0 activos · 2");
  assert.equal(M.agentsHeader(0, 0, false).count, "", "no agents: no counter");
  assert.equal(M.agentsHeader(2, 4, true).count, "Demo");
});
