// Agregacion pura (S6): por tarea T# y por modo, desde muestras sinteticas (_fixtures.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { agregar, porModo, mediana, GAP_MS } from "../../metricas/agregar.mjs";
import { S, at, escenarioUna, escenarioFlujo, tareaSimple, T0 } from "./_fixtures.mjs";

const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ""} esperado ${b}, obtenido ${a}`);
const una = (samples, opts) => {
  const r = agregar(samples, opts);
  assert.equal(r.length, 1, `una sola tarea, hay ${r.map((t) => t.task)}`);
  return r[0];
};

test("GAP_MS: 5 minutos", () => assert.equal(GAP_MS, 5 * 60000));

test("una terminal: tiempo, activo/espera con hueco > 5 min, reinicio de contadores, intervencion por permiso", () => {
  const t = una(escenarioUna());
  assert.equal(t.task, "?#T1", "muestras sin documento (v:1): `?#T#`");
  assert.equal(t.modo, "una-terminal");
  assert.equal(t.estado, "hecha");
  assert.equal(t.inicio, at(0));
  assert.equal(t.fin, at(24));
  assert.equal(t.finFuente, "muestra");
  cerca(t.wallMin, 24, "wall");
  cerca(t.activoMin, 8, "activo: 2+2 + (hueco 6->20 no cuenta) + 2+2");
  cerca(t.esperaMin, 2, "espera: bloqueado 4->6");
  cerca(t.bloqueadoMin, 2, "bloqueado");
  cerca(t.ociosoMin, 0, "ocioso");
  cerca(t.costUsd, 0.58, "costo .10+0+.10+.30 + reinicio .05 + .03");
  assert.equal(t.tokensIn, 5300);
  assert.equal(t.tokensOut, 1060);
  assert.equal(t.toolCalls, 22);
  assert.equal(t.toolFailed, 3);
  cerca(t.cacheHitPct, 60, "promedio de cache de la sesion");
  assert.equal(t.intervenciones, 1);
  assert.deepEqual(t.conflictos, []);
  assert.deepEqual(t.sesiones, ["s1"]);
  assert.deepEqual(t.roles, []);
});

test("flujo de 3 terminales: fin = primera muestra done, espera por rol, intervenciones, archivos tocados por 2+ roles", () => {
  const t = una(escenarioFlujo());
  assert.equal(t.task, "?#T2");
  assert.equal(t.modo, "flujo-gentle");
  assert.equal(t.fin, at(126), "state done de FE (la ORQ lo marca en el 130, despues)");
  cerca(t.wallMin, 26, "wall");
  cerca(t.activoMin, 24, "activo BE 5 + FE 19");
  cerca(t.esperaMin, 10, "BE 5 + FE 5; el bloqueo `error` de ORQ cae en un hueco > 5 min");
  cerca(t.costUsd, 0.8, "BE .40 + FE .30 + ORQ .10");
  assert.equal(t.tokensIn, 3800);
  assert.equal(t.tokensOut, 380);
  assert.equal(t.toolFailed, 3);
  cerca(t.cacheHitPct, 90, "maximo de los promedios por sesion (BE 90, FE 70, ORQ 50)");
  assert.equal(t.intervenciones, 2, "pregunta de BE + permiso de FE; `error` no cuenta");
  assert.deepEqual(t.conflictos, ["src/compartido.js"]);
  assert.deepEqual(t.archivos, ["src/api.js", "src/compartido.js", "tests/api.test.js", "ui/app.js"]);
  assert.deepEqual(t.roles, ["BE", "FE", "ORQ"]);
  assert.deepEqual(t.sesiones, ["be", "fe", "orq"]);
});

test("dos modos y dos tareas juntas: se separan por T# y cada una lleva su modo", () => {
  const r = agregar([...escenarioFlujo(), ...escenarioUna()]);
  assert.deepEqual(r.map((t) => [t.task, t.modo]), [["?#T1", "una-terminal"], ["?#T2", "flujo-gentle"]]);
});

test("el orden de las muestras en la entrada no importa", () => {
  const a = agregar(escenarioFlujo());
  const b = agregar([...escenarioFlujo()].reverse());
  assert.deepEqual(b, a);
});

test("hueco: exactamente 5 min cuenta, 5 min y 1 s no", () => {
  const s5 = [S(0, { task: "T1" }), S(5, { task: "T1" }), S(5.5, { task: null, todo: { done: 1, total: 1 } })];
  cerca(una(s5).activoMin, 5.5, "5 min cuenta (<= 5)");
  const s6 = [S(0, { task: "T1" }), { ...S(0, { task: "T1" }), at: new Date(T0 + 5 * 60000 + 1000).toISOString() }, S(6, { task: null, todo: { done: 1, total: 1 } })];
  cerca(una(s6).activoMin, 1 - 1 / 60, "5 min 1 s no cuenta; el tramo hasta el minuto 6 si");
});

test("espera: waiting y blocked cuentan como espera, idle como ocioso; el bloqueo `permission` y `question` son intervenciones, otros no", () => {
  const s = [
    S(0, { task: "T1" }),
    S(1, { task: "T1", state: "waiting" }),
    S(2, { task: "T1", state: "idle" }),
    S(3, { task: "T1", state: "blocked", blockedKind: "question" }),
    S(4, { task: "T1", state: "blocked", blockedKind: "question" }), // sigue bloqueada: no es otra intervencion
    S(5, { task: "T1", state: "working" }),
    S(6, { task: "T1", state: "blocked", blockedKind: "permission" }),
    S(7, { task: "T1", state: "working" }),
    S(8, { task: "T1", state: "blocked", blockedKind: "rate-limit" }),
    S(9, { task: "T1", state: "working" }),
    S(10, { task: "T1", state: "blocked", blockedKind: null }),
    S(11, { task: null, state: "idle", todo: { done: 1, total: 1 } }),
  ];
  const t = una(s);
  cerca(t.activoMin, 4, "working: 0->1, 5->6, 7->8, 9->10");
  cerca(t.ociosoMin, 1, "idle 2->3");
  cerca(t.bloqueadoMin, 5, "blocked: 3->4, 4->5, 6->7, 8->9, 10->11");
  cerca(t.esperaMin, 6, "waiting 1->2 + blocked 5");
  assert.equal(t.intervenciones, 2, "question en el 3 y permission en el 6; rate-limit y sin tipo no");
});

test("tarea sin muestra de fin: abierta, sin wall; con hora de commit se cierra con finFuente commit", () => {
  const s = [S(0, { task: "T9" }), S(3, { task: "T9", costUsd: 0.2 })];
  const a = una(s);
  assert.equal(a.estado, "abierta");
  assert.equal(a.fin, null);
  assert.equal(a.wallMin, null);
  assert.equal(a.finFuente, null);
  const c = una(s, { commits: { "?#T9": at(10) } });
  assert.equal(c.estado, "hecha");
  assert.equal(c.fin, at(10));
  assert.equal(c.finFuente, "commit");
  cerca(c.wallMin, 10);
  const antes = una(s, { commits: { T9: at(-5) } });
  assert.equal(antes.estado, "abierta", "un commit anterior al inicio no cierra la tarea");
  const conMarca = una([...s, S(4, { task: null, todo: { done: 1, total: 1 } })], { commits: { "?#T9": at(10) } });
  assert.equal(conMarca.finFuente, "muestra", "la muestra de fin manda sobre el commit");
  cerca(conMarca.wallMin, 4);
});

test("fin explicito (taskDone / tasksDone) y cambio de tarea sin avance NO es fin", () => {
  const a = una([S(0, { task: "T3" }), S(2, { task: null, todo: { done: 0, total: 3 } })]);
  assert.equal(a.estado, "abierta", "dejo la tarea pero todo.done no subio");
  const b = agregar([S(0, { task: "T3" }), S(2, { task: "T4", tasksDone: ["T3"] })]);
  const t3 = b.find((t) => t.task === "?#T3");
  assert.equal(t3.estado, "hecha");
  assert.equal(t3.fin, at(2));
  assert.equal(b.find((t) => t.task === "?#T4").estado, "abierta");
  const c = una([S(0, { task: "T5" }), S(4, { task: "T5", taskDone: "T5" })]);
  assert.equal(c.fin, at(4));
  const d = agregar([S(0, { task: null, tasksDone: ["T7"] })]);
  assert.deepEqual(d, [], "una tarea que nunca estuvo in_progress no se inventa");
});

test("contadores por sesion: dos sesiones con valores distintos no se confunden con un reinicio; null y texto no suman", () => {
  const s = [
    S(0, { task: "T1", session: "a", costUsd: 5 }),
    S(1, { task: "T1", session: "b", costUsd: 1 }),
    S(2, { task: "T1", session: "a", costUsd: 6 }),
    S(3, { task: "T1", session: "b", costUsd: null, tokensIn: "x" }),
    S(4, { task: "T1", session: "b", costUsd: 2 }),
    S(5, { task: null, session: "a", costUsd: 7, todo: { done: 1, total: 1 } }),
  ];
  const t = una(s);
  cerca(t.costUsd, 2, "a: 5->6->7 = 2; b: 1->null->2 no suma (un dato que falta no es un reinicio)");
  assert.equal(t.tokensIn, 0);
});

test("reinicio: un contador que baja suma el valor nuevo; que se queda igual suma 0", () => {
  const s = [
    S(0, { task: "T1", costUsd: 1, toolCalls: 4 }),
    S(1, { task: "T1", costUsd: 1, toolCalls: 4 }),
    S(2, { task: "T1", costUsd: 0, toolCalls: 0 }),
    S(3, { task: "T1", costUsd: 0.5, toolCalls: 2 }),
    S(4, { task: null, todo: { done: 1, total: 1 }, costUsd: 0.5, toolCalls: 2 }),
  ];
  const t = una(s);
  cerca(t.costUsd, 0 + 0 + 0.5 + 0, "1->1 (0), 1->0 reinicio (0), 0->.5 (.5), .5->.5 (0)");
  assert.equal(t.toolCalls, 2);
});

test("modo: el mas frecuente en la ventana; un modo desconocido se conserva (forward compatible)", () => {
  const s = [S(0, { task: "T1", mode: "flujo-claude" }), S(1, { task: "T1", mode: "flujo-claude" }), S(2, { task: "T1", mode: "una-terminal" }), S(3, { task: null, todo: { done: 1, total: 1 } })];
  assert.equal(una(s).modo, "flujo-claude");
  assert.equal(una([S(0, { task: "T1", mode: "modo-nuevo", campoFuturo: 1 }), S(1, { task: null, todo: { done: 1, total: 1 } })]).modo, "modo-nuevo");
});

test("muestras despues del fin no cuentan (ni costo ni archivos)", () => {
  const s = [S(0, { task: "T1", costUsd: 0, changesFiles: ["a.js"] }), S(2, { task: null, todo: { done: 1, total: 1 }, costUsd: 1 }), S(4, { task: "T1", costUsd: 2, changesFiles: ["b.js"] }), S(6, { task: "T1", costUsd: 3, changesFiles: ["c.js"] })];
  const t = una(s);
  cerca(t.costUsd, 1);
  assert.deepEqual(t.archivos, ["a.js"]);
});

test("archivos con \\ y mayusculas se normalizan; un solo rol no es conflicto; roles null no cuentan", () => {
  const s = [
    S(0, { task: "T1", session: "x", role: "BE", changesFiles: ["Src\\A.js"] }),
    S(1, { task: "T1", session: "y", role: "FE", changesFiles: ["src/a.js", "ui/b.js"] }),
    S(2, { task: "T1", session: "z", role: null, changesFiles: ["ui/b.js"] }),
    S(3, { task: "T1", session: "x", role: "BE", changesFiles: ["Src\\A.js"] }),
    S(4, { task: null, session: "x", role: "BE", todo: { done: 1, total: 1 } }),
  ];
  const t = una(s);
  assert.deepEqual(t.conflictos, ["src/a.js"]);
  assert.deepEqual(t.archivos, ["src/a.js", "ui/b.js"], "rutas con / y en minuscula");
});

test("entrada vacia o sin tareas -> []", () => {
  assert.deepEqual(agregar([]), []);
  assert.deepEqual(agregar([S(0), S(1)]), []);
});

test("mediana", () => {
  assert.equal(mediana([]), null);
  assert.equal(mediana([5]), 5);
  assert.equal(mediana([3, 1, 2]), 2);
  assert.equal(mediana([4, 1, 3, 2]), 2.5);
  assert.equal(mediana([1, null, undefined, NaN, 3]), 2);
});

test("porModo: solo las hechas entran en medianas; abiertas se cuentan aparte; retrabajo desconocido no promedia", () => {
  const mk = (modo, over) => ({ modo, estado: "hecha", wallMin: 10, costUsd: 1, esperaMin: 0, intervenciones: 0, conflictos: [], retrabajo: null, ...over });
  const r = porModo([
    mk("una-terminal", { wallMin: 10, costUsd: 1, esperaMin: 2, intervenciones: 1, retrabajo: 0 }),
    mk("una-terminal", { wallMin: 20, costUsd: 3, esperaMin: 4, intervenciones: 3, retrabajo: 2 }),
    mk("una-terminal", { wallMin: 60, costUsd: 2, esperaMin: 0, intervenciones: 2, retrabajo: null }),
    mk("una-terminal", { estado: "abierta", wallMin: null }),
    mk("flujo-gentle", { wallMin: 5, conflictos: ["a", "b"] }),
  ]);
  const u = r["una-terminal"];
  assert.equal(u.n, 3);
  assert.equal(u.abiertas, 1);
  assert.equal(u.medianaWallMin, 20);
  assert.equal(u.medianaCostUsd, 2);
  assert.equal(u.medianaEsperaMin, 2);
  assert.equal(u.intervencionesProm, 2);
  assert.equal(u.conflictosProm, 0);
  assert.equal(u.retrabajoProm, 1, "(0+2)/2: la tarea sin dato no cuenta");
  assert.equal(u.retrabajoN, 2);
  const g = r["flujo-gentle"];
  assert.equal(g.n, 1);
  assert.equal(g.conflictosProm, 2);
  assert.equal(g.retrabajoProm, null);
  assert.equal(g.retrabajoN, 0);
  assert.equal(r["flujo-claude"], undefined);
});

test("tareaSimple de fixtures: una muestra por 5 min y termina con todo.done+1 (fixture sana)", () => {
  const t = una(tareaSimple({ id: "T1", modo: "una-terminal", ini: 0, dur: 30, costo: 3 }));
  cerca(t.wallMin, 30);
  cerca(t.costUsd, 3);
});
