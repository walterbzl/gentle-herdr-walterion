// Regla de decision de S6. Pura.
import { fmtNum, fmtMin } from "./formato.mjs";

export const MIN_TAREAS = 3;
export const UMBRAL = 0.3;
export const BASE = "una-terminal";
export const FLUJOS = ["flujo-gentle", "flujo-claude"];
export const REGLA = "el flujo de 3 terminales se justifica si es ≥30% más rápido sin más retrabajo ni más intervenciones";

const EPS = 1e-9;
const hay = (m) => m && typeof m.n === "number";

// modos: porModo(...). -> [{ modo, contra, estado: "insuficiente" | "no-concluyente" | "no-se-justifica" | "se-justifica", mensaje, masRapidoPct? }]
// Una decision por cada modo de flujo con tareas hechas (o una sola, del flujo-gentle, si ninguno tiene).
export function decidir(modos, { minTareas = MIN_TAREAS, umbral = UMBRAL } = {}) {
  const base = modos?.[BASE];
  let candidatos = FLUJOS.filter((m) => hay(modos?.[m]) && modos[m].n > 0);
  if (!candidatos.length) candidatos = [FLUJOS[0]];
  return candidatos.map((modo) => decidirUno(base, modos?.[modo], modo, minTareas, umbral));
}

function decidirUno(base, flujo, modo, minTareas, umbral) {
  const nb = base?.n ?? 0;
  const nf = flujo?.n ?? 0;
  const res = (estado, mensaje, extra = {}) => ({ modo, contra: BASE, estado, mensaje, ...extra });
  const wb = base?.medianaWallMin;
  const wf = flujo?.medianaWallMin;
  if (nb < minTareas || nf < minTareas || typeof wb !== "number" || typeof wf !== "number") {
    return res("insuficiente", `datos insuficientes: ${BASE}: ${nb} tareas hechas, ${modo}: ${nf} (hacen falta ≥${minTareas} por modo)`);
  }
  const pct = wb > 0 ? (wb - wf) / wb : 0;
  const masRapidoPct = Math.round(pct * 1000) / 10;
  const motivos = [];
  if (pct < umbral - EPS) motivos.push(pct >= 0 ? `solo es ${fmtNum(masRapidoPct)}% más rápido (hace falta ≥${fmtNum(umbral * 100, 0)}%)` : `es ${fmtNum(-masRapidoPct)}% más lento`);
  if ((flujo.intervencionesProm ?? 0) > (base.intervencionesProm ?? 0) + EPS) motivos.push(`más intervenciones por tarea (${fmtNum(flujo.intervencionesProm, 2)} vs ${fmtNum(base.intervencionesProm, 2)})`);
  const rf = flujo.retrabajoProm;
  const rb = base.retrabajoProm;
  const retrabajoConocido = typeof rf === "number" && typeof rb === "number";
  if (retrabajoConocido && rf > rb + EPS) motivos.push(`más retrabajo por tarea (${fmtNum(rf, 2)} vs ${fmtNum(rb, 2)})`);
  if (motivos.length) return res("no-se-justifica", `NO se justifica: ${motivos.join("; ")}`, { masRapidoPct });
  if (!retrabajoConocido) {
    const faltan = [typeof rb === "number" ? null : BASE, typeof rf === "number" ? null : modo].filter(Boolean).join(" y ");
    return res("no-concluyente", `no concluyente: falta el dato de retrabajo en ${faltan} (usa «commit: <hash>» en el documento ODD, o muestras con changesFiles, y un repositorio git)`, { masRapidoPct });
  }
  return res("se-justifica", `SÍ se justifica: ${modo} es ${fmtNum(masRapidoPct)}% más rápido (mediana ${fmtMin(wf)} vs ${fmtMin(wb)}) sin más retrabajo ni más intervenciones`, { masRapidoPct });
}
