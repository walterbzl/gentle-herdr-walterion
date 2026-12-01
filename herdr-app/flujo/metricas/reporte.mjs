// Informe en texto, en espanol (S6). Puro: recibe el resultado de generarInforme (+ root, identidad, muestras, descartadas).
import { fmtNum, fmtMin, fmtUsd, fmtPct, fmtTokens } from "./formato.mjs";
import { MODOS } from "./muestras.mjs";

const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(p ?? "");

// Tabla de texto: cabeceras, filas (listas de cadenas), columnas alineadas a la izquierda.
export function tabla(cabeceras, filas) {
  const todas = [cabeceras, ...filas].map((f) => f.map((c) => String(c ?? "")));
  const anchos = cabeceras.map((_, i) => Math.max(...todas.map((f) => [...f[i]].length)));
  const fila = (f) => f.map((c, i) => c + " ".repeat(anchos[i] - [...c].length)).join("  ").trimEnd();
  return [fila(todas[0]), anchos.map((a) => "-".repeat(a)).join("  "), ...todas.slice(1).map(fila)].join("\n");
}

const plural = (n, uno, varios) => (n === 1 ? `${n} ${uno}` : `${n} ${varios}`);
const orden = (m) => { const i = MODOS.indexOf(m); return i < 0 ? 99 : i; };

export function renderInforme(r) {
  const out = [];
  out.push(`Métricas del flujo — ${leaf(r.root)}${r.identidad ? ` (${r.identidad})` : ""}`);
  if (r.root) out.push(`Raíz: ${r.root}`);
  const meta = [];
  if (typeof r.muestras === "number") meta.push(plural(r.muestras, "muestra", "muestras"));
  if (r.desde) meta.push(`desde ${r.desde}`);
  if (r.descartadas) meta.push(r.descartadas === 1 ? "1 línea descartada" : `${r.descartadas} líneas descartadas`);
  if (meta.length) out.push(meta.join(" · "));
  out.push("");

  if (!r.tareas.length) {
    out.push(r.desde ? `Sin tareas que empiecen desde ${r.desde} (una tarea existe cuando alguna muestra la trae en progreso).` : "Sin tareas (una tarea existe cuando alguna muestra la trae en progreso).");
  } else {
    out.push("Por modo (solo tareas hechas; medianas por tarea, promedios por tarea)");
    const modos = Object.keys(r.modos).sort((a, b) => orden(a) - orden(b) || (a < b ? -1 : 1));
    out.push(tabla(
      ["Modo", "Tareas", "Mediana tiempo", "Costo mediano", "Esperas (mediana)", "Intervenciones/tarea", "Conflictos/tarea", "Retrabajo/tarea"],
      modos.map((m) => {
        const x = r.modos[m];
        return [m, x.abiertas ? `${x.n} (+${plural(x.abiertas, "abierta", "abiertas")})` : String(x.n), fmtMin(x.medianaWallMin), fmtUsd(x.medianaCostUsd), fmtMin(x.medianaEsperaMin),
          fmtNum(x.intervencionesProm, 2), fmtNum(x.conflictosProm, 2), x.retrabajoN ? `${fmtNum(x.retrabajoProm, 2)} (${x.retrabajoN} con dato)` : "n/d"];
      }),
    ));
    out.push("");
    out.push("Por tarea");
    out.push(tabla(
      ["Tarea", "Modo", "Estado", "Tiempo", "Activo", "Espera", "Costo", "Tokens ent/sal", "Caché", "Fallas tool", "Interv.", "Conflictos", "Retrabajo", "Roles"],
      r.tareas.map((t) => [t.task, t.modo, t.estado, fmtMin(t.wallMin), fmtMin(t.activoMin), fmtMin(t.esperaMin), fmtUsd(t.costUsd), `${fmtTokens(t.tokensIn)}/${fmtTokens(t.tokensOut)}`,
        fmtPct(t.cacheHitPct), String(t.toolFailed), String(t.intervenciones), String(t.conflictos.length), typeof t.retrabajo === "number" ? String(t.retrabajo) : "n/d", t.roles.join("+") || "—"]),
    ));
    const conf = r.tareas.filter((t) => t.conflictos.length);
    if (conf.length) {
      out.push("");
      out.push("Archivos tocados por 2 o más roles");
      for (const t of conf) out.push(`  ${t.task}: ${t.conflictos.join(", ")}`);
    }
    const sin = r.tareas.filter((t) => t.estado === "hecha" && t.retrabajo === null && t.retrabajoNota);
    if (sin.length) {
      out.push("");
      out.push("Retrabajo sin dato");
      for (const t of sin) out.push(`  ${t.task}: ${t.retrabajoNota}`);
    }
  }

  out.push("");
  out.push("Decisión");
  out.push(`Regla: ${r.regla}.`);
  for (const d of r.decision) out.push(`  ${d.modo} vs ${d.contra}: ${d.mensaje}`);
  return out.join("\n");
}
