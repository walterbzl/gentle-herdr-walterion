// Regla de decision de S6: "el flujo de 3 terminales se justifica si es >=30% mas rapido sin mas retrabajo ni mas intervenciones".
import test from "node:test";
import assert from "node:assert/strict";
import { decidir, REGLA, MIN_TAREAS, UMBRAL } from "../../metricas/decision.mjs";

const modo = (over = {}) => ({ n: 3, abiertas: 0, medianaWallMin: 60, medianaCostUsd: 1, medianaEsperaMin: 5, intervencionesProm: 1, conflictosProm: 0, retrabajoProm: 0, retrabajoN: 3, ...over });
const base = () => ({ "una-terminal": modo(), "flujo-gentle": modo({ medianaWallMin: 30 }) });
const uno = (modos, opts) => {
  const r = decidir(modos, opts);
  assert.equal(r.length, 1);
  return r[0];
};

test("constantes y texto de la regla", () => {
  assert.equal(MIN_TAREAS, 3);
  assert.equal(UMBRAL, 0.3);
  assert.equal(REGLA, "el flujo de 3 terminales se justifica si es ≥30% más rápido sin más retrabajo ni más intervenciones");
});

test("se justifica: 50% mas rapido, mismo retrabajo, mismas intervenciones", () => {
  const d = uno(base());
  assert.equal(d.modo, "flujo-gentle");
  assert.equal(d.estado, "se-justifica");
  assert.match(d.mensaje, /se justifica/i);
  assert.doesNotMatch(d.mensaje, /no se justifica/i);
  assert.equal(d.masRapidoPct, 50);
});

test("justo en el 30% se justifica; 29% no", () => {
  assert.equal(uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: 42 }) }).estado, "se-justifica");
  const d = uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: 42.6 }) });
  assert.equal(d.estado, "no-se-justifica");
  assert.match(d.mensaje, /r[aá]pido/i);
});

test("mas rapido pero con mas retrabajo o mas intervenciones: no se justifica y lo dice", () => {
  const r = uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: 20, retrabajoProm: 0.5 }) });
  assert.equal(r.estado, "no-se-justifica");
  assert.match(r.mensaje, /retrabajo/);
  const i = uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: 20, intervencionesProm: 2 }) });
  assert.equal(i.estado, "no-se-justifica");
  assert.match(i.mensaje, /intervenciones/);
});

test("retrabajo desconocido en cualquiera de los dos: no concluyente (no se adivina)", () => {
  const a = uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: 20, retrabajoProm: null, retrabajoN: 0 }) });
  assert.equal(a.estado, "no-concluyente");
  assert.match(a.mensaje, /retrabajo/);
  const b = uno({ "una-terminal": modo({ retrabajoProm: null, retrabajoN: 0 }), "flujo-gentle": modo({ medianaWallMin: 20 }) });
  assert.equal(b.estado, "no-concluyente");
});

test("datos insuficientes: menos de 3 tareas hechas en cualquiera de los dos modos", () => {
  const a = uno({ "una-terminal": modo({ n: 2 }), "flujo-gentle": modo({ medianaWallMin: 1 }) });
  assert.equal(a.estado, "insuficiente");
  assert.match(a.mensaje, /datos insuficientes/i);
  assert.match(a.mensaje, /una-terminal: 2/);
  assert.match(a.mensaje, /flujo-gentle: 3/);
  const b = uno({ "una-terminal": modo(), "flujo-gentle": modo({ n: 1 }) });
  assert.equal(b.estado, "insuficiente");
  const c = uno({ "una-terminal": modo({ n: 0 }), "flujo-gentle": modo({ n: 0 }) });
  assert.equal(c.estado, "insuficiente");
  assert.equal(uno({ "una-terminal": modo({ n: 4 }) }).estado, "insuficiente", "no hay ninguna tarea de flujo");
  assert.deepEqual(uno({}).estado, "insuficiente");
});

test("las abiertas no cuentan para el minimo", () => {
  assert.equal(uno({ "una-terminal": modo({ n: 2, abiertas: 5 }), "flujo-gentle": modo() }).estado, "insuficiente");
});

test("dos modos de flujo con datos: una decision por modo, el sin datos no estorba", () => {
  const r = decidir({ ...base(), "flujo-claude": modo({ medianaWallMin: 55 }) });
  assert.deepEqual(r.map((d) => [d.modo, d.estado]), [["flujo-gentle", "se-justifica"], ["flujo-claude", "no-se-justifica"]]);
  const solo = decidir({ ...base(), "flujo-claude": modo({ n: 0 }) });
  assert.equal(solo.length, 1);
});

test("minTareas configurable", () => {
  assert.equal(uno({ "una-terminal": modo({ n: 2 }), "flujo-gentle": modo({ n: 2, medianaWallMin: 10 }) }, { minTareas: 2 }).estado, "se-justifica");
});

test("sin tiempo mediano (null) en alguno: insuficiente", () => {
  assert.equal(uno({ ...base(), "flujo-gentle": modo({ medianaWallMin: null }) }).estado, "insuficiente");
});
