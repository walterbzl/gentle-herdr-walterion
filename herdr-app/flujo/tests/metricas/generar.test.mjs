// generarInforme (S6): muestras + documento ODD + git (runner falso) -> tareas, modos y decision.
import test from "node:test";
import assert from "node:assert/strict";
import { generarInforme } from "../../metricas/generar.mjs";
import { S, at, escenarioUna, escenarioFlujo, escenarioComparacion, tareaSimple, T0 } from "./_fixtures.mjs";

const HASH = { T1: "a000001", T2: "a000002", T3: "a000003", T11: "b000011", T12: "b000012", T13: "b000013" };
const FIN = { T1: 60, T2: 160, T3: 260, T11: 1030, T12: 1130, T13: 1230 }; // minutos en que cada tarea termina (escenarioComparacion)
const odd = [
  "# demo\n## Tasks",
  ...Object.entries(HASH).map(([t, h]) => `- [x] ${t} [S1] algo — route: writer — commit: ${h}`),
].join("\n");

// git falso: `show` da la hora del commit (fin + 10 min), `diff-tree` un archivo por hash, `log` los fix de `fixes[hash]`.
function gitFalso({ fixes = {}, calls = [] } = {}) {
  const horaDe = (h) => at(FIN[Object.keys(HASH).find((t) => HASH[t] === h)] + 10);
  return async (args, opts) => {
    calls.push({ args, opts });
    if (args[0] === "show") return `${horaDe(args[args.length - 1])}\n`;
    if (args[0] === "diff-tree") return `src/${args[args.length - 1]}.js\n`;
    if (args[0] === "log") {
      const since = args.find((a) => a.startsWith("--since=")).slice(8);
      const h = Object.values(HASH).find((x) => Date.parse(horaDe(x)) === Date.parse(since));
      return (fixes[h] ?? []).map((n) => `@@f${n}\t${new Date(Date.parse(since) + 3600000).toISOString()}\tfix: arreglo ${n}\nsrc/${h}.js\n`).join("\n");
    }
    throw new Error(`comando inesperado ${args.join(" ")}`);
  };
}

test("flujo mas rapido, sin fixes: se justifica; el retrabajo sale por tarea y por modo", async () => {
  const calls = [];
  const r = await generarInforme({ samples: escenarioComparacion(), oddTexts: [odd], repo: "R", run: gitFalso({ calls }) });
  assert.equal(r.tareas.length, 6);
  assert.ok(r.tareas.every((t) => t.retrabajo === 0 && t.retrabajoFuente === "commit"));
  assert.equal(r.modos["una-terminal"].n, 3);
  assert.equal(r.modos["flujo-gentle"].n, 3);
  assert.equal(r.modos["una-terminal"].medianaWallMin, 60);
  assert.equal(r.modos["flujo-gentle"].medianaWallMin, 30);
  assert.equal(r.decision.length, 1);
  assert.equal(r.decision[0].estado, "se-justifica");
  assert.match(r.regla, /30% más rápido/);
  assert.ok(calls.every((c) => c.opts.cwd === "R"));
});

test("un fix posterior sobre los mismos archivos de una tarea del flujo: retrabajo 1 y ya no se justifica", async () => {
  const r = await generarInforme({ samples: escenarioComparacion(), oddTexts: [odd], repo: "R", run: gitFalso({ fixes: { b000011: [1] } }) });
  const t11 = r.tareas.find((t) => t.task === "?#T11");
  assert.equal(t11.retrabajo, 1);
  assert.deepEqual(t11.retrabajoCommits, ["f1"]);
  assert.equal(r.modos["flujo-gentle"].retrabajoProm, 1 / 3);
  assert.equal(r.decision[0].estado, "no-se-justifica");
  assert.match(r.decision[0].mensaje, /retrabajo/);
});

test("mas intervenciones en el flujo: no se justifica aunque sea mas rapido", async () => {
  const r = await generarInforme({ samples: escenarioComparacion({ intervUna: 0, intervFlujo: 2 }), oddTexts: [odd], repo: "R", run: gitFalso() });
  assert.equal(r.decision[0].estado, "no-se-justifica");
  assert.match(r.decision[0].mensaje, /intervenciones/);
});

test("datos insuficientes: una tarea por modo (fixtures una terminal + flujo); sin repo no se llama a git", async () => {
  const calls = [];
  const r = await generarInforme({ samples: [...escenarioUna(), ...escenarioFlujo()], repo: null, run: gitFalso({ calls }) });
  assert.equal(r.decision[0].estado, "insuficiente");
  assert.match(r.decision[0].mensaje, /datos insuficientes/i);
  assert.equal(calls.length, 0);
  assert.ok(r.tareas.every((t) => t.retrabajo === null && /repositorio/.test(t.retrabajoNota)));
});

test("sin hash en el ODD: retrabajo por ventana (archivos de las muestras desde el fin de la tarea)", async () => {
  const s = tareaSimple({ id: "T1", modo: "una-terminal", ini: 0, dur: 10, files: ["src/x.js"] });
  const calls = [];
  const run = async (args, opts) => {
    calls.push(args);
    if (args[0] !== "log") throw new Error("solo log");
    return `@@f1\t${at(300)}\tfix: x\nsrc/x.js\n\n@@f2\t${at(400)}\tfeat: y\nsrc/x.js\n`;
  };
  const r = await generarInforme({ samples: s, oddTexts: [], repo: "R", run });
  assert.equal(r.tareas[0].retrabajo, 1);
  assert.equal(r.tareas[0].retrabajoFuente, "ventana");
  assert.ok(calls[0].includes(`--since=${at(10).replace(".000Z", "Z")}`), calls[0].join(" "));
});

test("git falla: la tarea queda con retrabajo null y su nota; el informe sigue", async () => {
  const run = async () => { throw new Error("fatal: not a git repository"); };
  const r = await generarInforme({ samples: escenarioComparacion(), oddTexts: [odd], repo: "R", run });
  assert.equal(r.tareas.length, 6);
  assert.ok(r.tareas.every((t) => t.retrabajo === null && /not a git repository/.test(t.retrabajoNota)));
  assert.equal(r.decision[0].estado, "no-concluyente");
});

test("desde: solo tareas que empiezan ese dia o despues", async () => {
  const a = tareaSimple({ id: "T1", modo: "una-terminal", ini: 0, dur: 10 });
  const b = tareaSimple({ id: "T2", modo: "una-terminal", ini: 3 * 24 * 60, dur: 10, base: 1 });
  const r = await generarInforme({ samples: [...a, ...b], desde: "2026-03-04", repo: null });
  assert.deepEqual(r.tareas.map((t) => t.task), ["?#T2"]);
  assert.equal((await generarInforme({ samples: [...a, ...b], desde: "2026-03-02", repo: null })).tareas.length, 2);
  assert.equal(r.desde, "2026-03-04");
});

test("tareas abiertas aparecen en la lista pero no en las medianas", async () => {
  const s = [...escenarioComparacion(), S(5000, { task: "T20", mode: "flujo-gentle", session: "z" }), S(5002, { task: "T20", mode: "flujo-gentle", session: "z" })];
  const r = await generarInforme({ samples: s, repo: null });
  assert.equal(r.tareas.length, 7);
  assert.equal(r.modos["flujo-gentle"].n, 3);
  assert.equal(r.modos["flujo-gentle"].abiertas, 1);
});

test("sin muestras: todo vacio y datos insuficientes", async () => {
  const r = await generarInforme({ samples: [], repo: null });
  assert.deepEqual(r.tareas, []);
  assert.deepEqual(r.modos, {});
  assert.equal(r.decision[0].estado, "insuficiente");
});
