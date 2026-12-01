// metricas/resumen.js: the per-task summary of the metrics log for the Proyecto tab's «Métricas» block (RB-13b / S6). Pure: no host module
// (node tests: flujo/tests/inspector/metricas-vista.test.mjs). Single-terminal work: no comparison of
// modes and no decision line here, only the project's tasks one by one, newest first, with the same aggregation as the report
// (./agregar.js is a byte-for-byte copy of flujo/metricas/agregar.mjs, tested) and the command that prints the full report
// (`informe.mjs`, which still compares modes over the history and keeps the decision rule).

import { agregar } from "./agregar.js";
import { fmtMin, fmtUsd } from "./formato.js";

export const MAX_FILAS = 8; // tasks drawn; the report lists all of them

// The command that prints the full report for a project, to paste in a terminal (absolute paths: it runs from any folder).
export const comandoInforme = (informePath, root) => `node "${String(informePath).replace(/\\/g, "/")}" --root "${String(root).replace(/\\/g, "/")}"`;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The label of a task key `doc.md#T13b` -> `doc#T13b` (the `.md` adds nothing); `?#T13b` stays.
export const taskLabel = (key) => String(key ?? "").replace(/\.md#/i, "#");

// samples: the project's samples; { informe: absolute path of informe.mjs, root, max }.
// -> { vacio, muestras, tareas, hechas, abiertas, filas: [{ key, label, doc, id, estado, tiempo, costo, esperas, intervenciones }], resumen, comando }
//    `tiempo` is the time from the first sample of the task to its end (n/d while it is open); `esperas` the minutes blocked or waiting;
//    `intervenciones` the permission / question prompts. Newest task first, at most `max` rows.
export function resumenVista(samples, { informe = "flujo/metricas/informe.mjs", root = "", max = MAX_FILAS } = {}) {
  const list = Array.isArray(samples) ? samples : [];
  const tareas = agregar(list);
  const hechas = tareas.filter((t) => t.estado === "hecha").length;
  const abiertas = tareas.length - hechas;
  const filas = [...tareas].sort((a, b) => Date.parse(b.inicio) - Date.parse(a.inicio) || (a.task < b.task ? -1 : 1)).slice(0, max).map((t) => ({
    key: t.task, label: taskLabel(t.task), doc: t.doc, id: t.id, estado: t.estado,
    tiempo: fmtMin(t.wallMin), costo: fmtUsd(t.costUsd), esperas: fmtMin(t.esperaMin), intervenciones: String(t.intervenciones),
  }));
  const resumen = !list.length ? "sin muestras" : `${plural(hechas, "tarea hecha", "tareas hechas")}${abiertas ? ` · ${plural(abiertas, "abierta", "abiertas")}` : ""}`;
  return { vacio: !list.length, muestras: list.length, tareas: tareas.length, hechas, abiertas, filas, resumen, comando: comandoInforme(informe, root) };
}
