// La identidad de metricas es COPIA de mods/es-inspector/project.js: misma salida para cualquier raiz.
// Run:  node --test flujo/tests/metricas/
import test from "node:test";
import assert from "node:assert/strict";
import * as P from "../../../mods/es-inspector/project.js";
import * as M from "../../metricas/identidad.mjs";

const ROOTS = [
  "C:\\A\\main", "C:\\B\\main", "c:/a/MAIN/", "C:\\Demo\\Proyectos Demo\\Proyecto Alfa", "C:\\Proyectos\\Ñandú Año\\Ü-app",
  "\\\\srv\\share\\Mi  Proy", "C:\\", "", `C:\\x\\${"a".repeat(60)}`, "C:\\x\\emoji-\u{1F600}-dir", "D:/dir//sub///hoja/",
];

test("slugOf / rootHash / rootKey iguales a project.js para cada raiz", () => {
  for (const r of ROOTS) {
    assert.equal(M.slugOf(r), P.slugOf(r), `slugOf ${JSON.stringify(r)}`);
    assert.equal(M.rootHash(r), P.rootHash(r), `rootHash ${JSON.stringify(r)}`);
    assert.equal(M.rootKey(r), P.rootKey(r), `rootKey ${JSON.stringify(r)}`);
  }
});

test("forma de la identidad: <hoja>-<hash8>", () => {
  assert.match(M.slugOf("C:\\A\\main"), /^main-[0-9a-f]{8}$/);
  assert.equal(M.slugOf("C:\\A\\main"), "main-150a1e94");
  assert.notEqual(M.slugOf("C:\\A\\main"), M.slugOf("C:\\B\\main"));
});
