// Agregacion PURA de muestras (S6): por tarea y por modo. Sin E/S. Las reglas estan en FORMATO.md ("Reglas de calculo").
//   agregar(samples, { gapMs, commits }) -> tareas[]      (una por tarea que estuvo en progreso en alguna muestra)
// IDENTIDAD DE UNA TAREA (RB-13b): documento ODD + T#, la clave `doc#T#` (p. ej. `entrega-semanal.md#T2`): todos los documentos
// ODD numeran desde T1, asi que un T# suelto mezclaba tareas de documentos distintos. Una muestra v:1 (task "T#" sin documento)
// se lee como `?#T#`. `task` / `taskDone` / `tasksDone` de una muestra pueden ser la cadena `doc#T#`, un objeto {doc, id} o un T# suelto.
// `commits` va por la misma clave.
// ESTE ARCHIVO ES COPIA IDENTICA de mods/es-inspector/metricas/agregar.js (la vista Metricas del inspector lo usa; un mod no importa
// fuera de su carpeta): flujo/tests/inspector/metricas-copias.test.mjs comprueba que no divergen.
//   porModo(tareas) -> { [modo]: resumen }
// Cada muestra pertenece a una sesion (`session`); los contadores (costo, tokens, llamadas) son acumulados de ESA sesion:
// el tramo entre dos muestras seguidas de la misma sesion se atribuye a la tarea en progreso al EMPEZAR el tramo; si un
// contador baja es un reinicio y el tramo suma el valor nuevo. Un dato que falta no suma (no es un reinicio).

export const GAP_MS = 5 * 60000;
const MIN = 60000;
const KINDS_HUMANOS = new Set(["permission", "question"]);
const COUNTERS = ["costUsd", "tokensIn", "tokensOut", "toolCalls", "toolFailed"];

const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
export const SIN_DOC = "?";
export const taskKey = (doc, id) => `${typeof doc === "string" && doc.trim() ? doc.trim() : SIN_DOC}#${id}`;
// Una tarea (cadena `doc#T#`, objeto {doc, id} o T# suelto) -> { doc, id, key } o null. Tras el ULTIMO # va el T#.
export function parseTask(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return null;
    const i = text.lastIndexOf("#");
    if (i < 0) return { doc: SIN_DOC, id: text, key: taskKey(SIN_DOC, text) };
    const id = text.slice(i + 1).trim();
    if (!id) return null;
    const doc = text.slice(0, i).trim() || SIN_DOC;
    return { doc, id, key: taskKey(doc, id) };
  }
  if (value && typeof value === "object" && !Array.isArray(value) && typeof value.id === "string" && value.id.trim()) {
    const id = value.id.trim();
    const doc = typeof value.doc === "string" && value.doc.trim() ? value.doc.trim() : SIN_DOC;
    return { doc, id, key: taskKey(doc, id) };
  }
  return null;
}
const keyOf = (value) => parseTask(value)?.key ?? null;
const taskOf = (s) => keyOf(s.task);
// La muestra con sus tareas en forma de clave (copia; lo guardado en disco no se toca).
const normalizar = (s) => {
  const out = { ...s, task: taskOf(s) };
  if ("taskDone" in s) out.taskDone = keyOf(s.taskDone);
  if (Array.isArray(s.tasksDone)) out.tasksDone = s.tasksDone.map(keyOf).filter(Boolean);
  return out;
};
const todoDone = (s) => num(s.todo?.done) ?? 0;
export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").toLowerCase();
const delta = (prev, cur) => {
  const a = num(prev);
  const b = num(cur);
  if (a === null || b === null) return 0;
  return b >= a ? b - a : b; // reinicio del contador
};

export function mediana(list) {
  const v = (list ?? []).filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const media = (list) => {
  const v = (list ?? []).filter((x) => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const iso = (t) => new Date(t).toISOString();
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function agregar(samples, { gapMs = GAP_MS, commits = {} } = {}) {
  const xs = (samples ?? [])
    .filter((s) => s && typeof s === "object" && Number.isFinite(Date.parse(s.at)))
    .map((s, i) => ({ s: normalizar(s), i, t: Date.parse(s.at) }))
    .sort((a, b) => a.t - b.t || a.i - b.i);

  // sesiones: muestras en orden de tiempo por (root, session)
  const groups = new Map();
  for (const x of xs) {
    const key = `${x.s.root ?? ""}\0${x.s.session ?? ""}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(x);
  }

  // inicio: primera muestra con la tarea en progreso
  const start = new Map();
  for (const x of xs) { const t = taskOf(x.s); if (t && !start.has(t)) start.set(t, x.t); }

  // fin: primera marca de "hecha" (explicita, state done con la tarea, o la tarea se deja y todo.done sube / state done)
  const ends = new Map();
  const mark = (task, t, fuente) => {
    if (!start.has(task) || t < start.get(task)) return;
    const cur = ends.get(task);
    if (!cur || t < cur.t) ends.set(task, { t, fuente });
  };
  for (const x of xs) {
    const { s } = x;
    if (s.taskDone) mark(s.taskDone, x.t, "muestra");
    if (Array.isArray(s.tasksDone)) for (const d of s.tasksDone) mark(d, x.t, "muestra");
    const t = taskOf(s);
    if (t && s.state === "done") mark(t, x.t, "muestra");
  }
  for (const g of groups.values()) {
    for (let i = 1; i < g.length; i++) {
      const pt = taskOf(g[i - 1].s);
      if (pt && taskOf(g[i].s) !== pt && (g[i].s.state === "done" || todoDone(g[i].s) > todoDone(g[i - 1].s))) mark(pt, g[i].t, "muestra");
    }
  }
  for (const [task, st] of start) {
    if (ends.has(task)) continue;
    const c = Date.parse(commits?.[task]);
    if (Number.isFinite(c) && c >= st) ends.set(task, { t: c, fuente: "commit" });
  }

  const fin = (task) => ends.get(task)?.t ?? Infinity;
  const acc = new Map();
  const A = (task) => {
    if (!acc.has(task)) acc.set(task, { activo: 0, espera: 0, bloqueado: 0, ocioso: 0, interv: 0, ...Object.fromEntries(COUNTERS.map((c) => [c, 0])) });
    return acc.get(task);
  };

  for (const g of groups.values()) {
    for (let i = 0; i < g.length; i++) {
      const cur = g[i];
      const prev = i ? g[i - 1] : null;
      const ct = taskOf(cur.s);
      // intervencion humana: entra en blocked con tipo permission / question
      if (ct && start.has(ct) && cur.t <= fin(ct) && cur.s.state === "blocked" && KINDS_HUMANOS.has(cur.s.blockedKind)
        && (!prev || prev.s.state !== "blocked" || prev.s.blockedKind !== cur.s.blockedKind)) A(ct).interv++;
      if (!prev) continue;
      const pt = taskOf(prev.s);
      if (!pt || prev.t >= fin(pt)) continue;
      const a = A(pt);
      for (const c of COUNTERS) a[c] += delta(prev.s[c], cur.s[c]);
      const raw = cur.t - prev.t;
      if (raw > gapMs) continue;
      const dt = (Math.min(cur.t, fin(pt)) - prev.t) / MIN;
      switch (prev.s.state) {
        case "working": a.activo += dt; break;
        case "waiting": a.espera += dt; break;
        case "blocked": a.espera += dt; a.bloqueado += dt; break;
        case "idle": case "done": a.ocioso += dt; break;
        default: break; // estado desconocido (forward compatible): no suma a nada
      }
    }
  }

  const tareas = [];
  for (const [task, st] of start) {
    const end = ends.get(task) ?? null;
    const f = fin(task);
    const win = xs.filter((x) => taskOf(x.s) === task && x.t >= st && x.t <= f);
    const modos = new Map();
    for (const x of win) { const m = x.s.mode ?? "desconocido"; modos.set(m, (modos.get(m) ?? 0) + 1); }
    let modo = "desconocido";
    let best = 0;
    for (const [m, n] of modos) if (n > best) { modo = m; best = n; }
    const sesiones = new Set();
    const roles = new Set();
    const archivos = new Set();
    const fileRoles = new Map();
    const cachePorSesion = new Map();
    for (const x of win) {
      const { s } = x;
      if (typeof s.session === "string" && s.session) sesiones.add(s.session);
      const role = typeof s.role === "string" && s.role ? s.role : null;
      if (role) roles.add(role);
      for (const file of Array.isArray(s.changesFiles) ? s.changesFiles : []) {
        if (typeof file !== "string" || !file) continue;
        const n = normPath(file);
        archivos.add(n);
        if (role) { if (!fileRoles.has(n)) fileRoles.set(n, new Set()); fileRoles.get(n).add(role); }
      }
      const ch = num(s.cacheHitPct);
      if (ch !== null) { const k = s.session ?? ""; if (!cachePorSesion.has(k)) cachePorSesion.set(k, []); cachePorSesion.get(k).push(ch); }
    }
    const medias = [...cachePorSesion.values()].map(media);
    const a = acc.get(task) ?? A(task);
    tareas.push({
      task,
      doc: parseTask(task).doc,
      id: parseTask(task).id,
      root: win[0]?.s.root ?? null,
      modo,
      estado: end ? "hecha" : "abierta",
      inicio: iso(st),
      fin: end ? iso(end.t) : null,
      finFuente: end ? end.fuente : null,
      wallMin: end ? (end.t - st) / MIN : null,
      activoMin: a.activo,
      esperaMin: a.espera,
      bloqueadoMin: a.bloqueado,
      ociosoMin: a.ocioso,
      costUsd: a.costUsd,
      tokensIn: a.tokensIn,
      tokensOut: a.tokensOut,
      toolCalls: a.toolCalls,
      toolFailed: a.toolFailed,
      cacheHitPct: medias.length ? Math.max(...medias) : null,
      intervenciones: a.interv,
      conflictos: [...fileRoles].filter(([, r]) => r.size >= 2).map(([f]) => f).sort(byName),
      archivos: [...archivos].sort(byName),
      sesiones: [...sesiones].sort(byName),
      roles: [...roles].sort(byName),
      muestras: win.length,
      _t: st,
    });
  }
  tareas.sort((a, b) => a._t - b._t || byName(a.task, b.task));
  for (const t of tareas) delete t._t;
  return tareas;
}

// Resumen por modo. Solo las tareas HECHAS entran en las cifras; las abiertas se cuentan aparte.
export function porModo(tareas) {
  const out = {};
  const modos = [...new Set((tareas ?? []).map((t) => t.modo))];
  for (const modo of modos) {
    const todas = tareas.filter((t) => t.modo === modo);
    const hechas = todas.filter((t) => t.estado === "hecha");
    out[modo] = {
      n: hechas.length,
      abiertas: todas.length - hechas.length,
      medianaWallMin: mediana(hechas.map((t) => t.wallMin)),
      medianaCostUsd: mediana(hechas.map((t) => t.costUsd)),
      medianaEsperaMin: mediana(hechas.map((t) => t.esperaMin)),
      intervencionesProm: media(hechas.map((t) => t.intervenciones)),
      conflictosProm: media(hechas.map((t) => t.conflictos?.length ?? 0)),
      retrabajoProm: media(hechas.map((t) => t.retrabajo)),
      retrabajoN: hechas.filter((t) => typeof t.retrabajo === "number").length,
    };
  }
  return out;
}
