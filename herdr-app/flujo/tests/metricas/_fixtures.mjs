// Muestras sinteticas (nombres ficticios) para las pruebas de metricas. Sin pruebas propias: solo datos.
export const ROOT = "C:\\Demo\\proyecto-alfa";
export const T0 = Date.parse("2026-03-02T10:00:00Z");
export const at = (min) => new Date(T0 + min * 60000).toISOString();

// Una muestra completa con valores por omision; `over` pisa campos.
export const S = (min, over = {}) => ({
  v: 1, at: at(min), root: ROOT, mode: "una-terminal", session: "s1", role: null, task: null,
  todo: { done: 0, total: 3 }, state: "working", blockedKind: null, costUsd: 0, tokensIn: 0, tokensOut: 0,
  cacheHitPct: 0, toolCalls: 0, toolFailed: 0, subagentsRunning: 0, changesFiles: [], msgPendingAck: 0, ...over,
});

// Una terminal, T1: bloqueo por permiso, hueco de 14 min, reinicio de contadores, termina en el min 24.
export const escenarioUna = () => [
  S(0, { task: "T1", cacheHitPct: 40 }),
  S(2, { task: "T1", costUsd: 0.10, tokensIn: 1000, tokensOut: 200, toolCalls: 5, toolFailed: 1, cacheHitPct: 60 }),
  S(4, { task: "T1", state: "blocked", blockedKind: "permission", costUsd: 0.10, tokensIn: 1000, tokensOut: 200, toolCalls: 5, toolFailed: 1, cacheHitPct: 60 }),
  S(6, { task: "T1", costUsd: 0.20, tokensIn: 2000, tokensOut: 400, toolCalls: 8, toolFailed: 1, cacheHitPct: 80 }),
  S(20, { task: "T1", costUsd: 0.50, tokensIn: 5000, tokensOut: 1000, toolCalls: 20, toolFailed: 3, cacheHitPct: 70 }),
  S(22, { task: "T1", costUsd: 0.05, tokensIn: 100, tokensOut: 20, toolCalls: 1, toolFailed: 0, cacheHitPct: 50 }), // contadores reiniciados
  S(24, { task: null, state: "idle", todo: { done: 1, total: 3 }, costUsd: 0.08, tokensIn: 300, tokensOut: 60, toolCalls: 2, toolFailed: 0, cacheHitPct: 50 }),
];

// Flujo de 3 terminales (Gentle), T2: ORQ, BE y FE; src/compartido.js lo tocan BE y FE; termina FE (state done) en el min 126.
const F = (min, session, role, over) => S(min, { mode: "flujo-gentle", session, role, task: "T2", ...over });
export const escenarioFlujo = () => [
  F(100, "orq", "ORQ", { cacheHitPct: 50 }),
  F(115, "orq", "ORQ", { state: "blocked", blockedKind: "error", costUsd: 0.05, tokensIn: 100, tokensOut: 10, cacheHitPct: 50 }),
  S(130, { mode: "flujo-gentle", session: "orq", role: "ORQ", task: null, todo: { done: 1, total: 3 }, state: "idle", costUsd: 0.10, tokensIn: 300, tokensOut: 30, cacheHitPct: 50 }),
  F(100, "be", "BE", { changesFiles: ["src/api.js", "src/compartido.js"], cacheHitPct: 90 }),
  F(105, "be", "BE", { state: "blocked", blockedKind: "question", costUsd: 0.10, tokensIn: 500, tokensOut: 50, changesFiles: ["src/api.js", "src/compartido.js"], cacheHitPct: 90 }),
  F(110, "be", "BE", { costUsd: 0.20, tokensIn: 800, tokensOut: 80, changesFiles: ["src/api.js", "src/compartido.js"], cacheHitPct: 90 }),
  F(125, "be", "BE", { costUsd: 0.40, tokensIn: 2000, tokensOut: 200, toolFailed: 2, changesFiles: ["src/api.js", "src/compartido.js", "tests/api.test.js"], cacheHitPct: 90 }),
  F(102, "fe", "FE", { changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
  F(107, "fe", "FE", { costUsd: 0.05, tokensIn: 200, tokensOut: 20, changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
  F(112, "fe", "FE", { costUsd: 0.10, tokensIn: 400, tokensOut: 40, changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
  F(117, "fe", "FE", { state: "blocked", blockedKind: "permission", costUsd: 0.15, tokensIn: 600, tokensOut: 60, changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
  F(122, "fe", "FE", { costUsd: 0.20, tokensIn: 900, tokensOut: 90, changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
  F(126, "fe", "FE", { state: "done", costUsd: 0.30, tokensIn: 1500, tokensOut: 150, toolFailed: 1, changesFiles: ["ui/app.js", "src/compartido.js"], cacheHitPct: 70 }),
];

// Tarea simple: una muestra cada `dur/pasos` min de `ini` a `ini+dur`; la ultima deja la tarea en null y todo.done+1.
// `interv`: cuantas muestras seguidas (desde la 2.a) quedan bloqueadas por permiso; `files`/`role` van en cada muestra.
export function tareaSimple({ id, modo, ini, dur, costo = 1, interv = 0, session = `s-${id}`, role = null, files = [], base = 0 }) {
  const out = [];
  const pasos = Math.max(1, Math.round(dur / 5));
  for (let i = 0; i <= pasos; i++) {
    const fin = i === pasos;
    const bloq = !fin && i >= 1 && i <= interv;
    out.push(S(ini + i * (dur / pasos), {
      mode: modo, session, role, task: fin ? null : id, todo: { done: fin ? base + 1 : base, total: 9 },
      state: fin ? "idle" : bloq ? "blocked" : "working", blockedKind: bloq ? "permission" : null,
      costUsd: (costo * i) / pasos, tokensIn: 1000 * i, tokensOut: 100 * i, changesFiles: files,
    }));
  }
  return out;
}

// Seis tareas: T1..T3 una terminal (60 min), T11..T13 flujo de 3 (`durFlujo` min).
export function escenarioComparacion({ durFlujo = 30, intervFlujo = 0, intervUna = 1, costoFlujo = 2, costoUna = 1 } = {}) {
  const out = [];
  [1, 2, 3].forEach((n, i) => out.push(...tareaSimple({ id: `T${n}`, modo: "una-terminal", ini: i * 100, dur: 60, costo: costoUna, interv: intervUna, base: i })));
  [11, 12, 13].forEach((n, i) => out.push(...tareaSimple({ id: `T${n}`, modo: "flujo-gentle", ini: 1000 + i * 100, dur: durFlujo, costo: costoFlujo, interv: intervFlujo, base: i, role: "BE" })));
  return out;
}
