// Une muestras + documentos ODD + git en el informe (S6). Sin E/S propia: `run` (git) se inyecta.
import { agregar, porModo, parseTask, taskKey, SIN_DOC } from "./agregar.mjs";
import { parseOddCommits, commitInfo, retrabajo, gitRunner, DIAS } from "./retrabajo.mjs";
import { decidir, REGLA, MIN_TAREAS } from "./decision.mjs";

// -> { tareas, modos, decision, regla, desde }
//   samples: muestras de UN proyecto; oddTexts: textos de odd/tasks/*.md; repo: carpeta git (null = sin retrabajo);
//   desde: "YYYY-MM-DD" (solo tareas que empiezan ese dia o despues).
export async function generarInforme({ samples = [], oddTexts = [], repo = null, run = gitRunner, desde = null, minTareas = MIN_TAREAS, dias = DIAS, gapMs } = {}) {
  const opts = gapMs ? { gapMs } : {};
  const oddCommits = parseOddCommits(oddTexts);
  // El commit de una tarea: el de la linea T# de SU documento. Un documento no dado por nombre (`?`) vale para cualquiera; una tarea sin
  // documento (muestras v:1) usa el commit solo si exactamente UN documento tiene ese T# (con dos es ambiguo y no se inventa).
  const hashFor = (t) => {
    if (oddCommits[t.task]) return oddCommits[t.task];
    if (oddCommits[taskKey(SIN_DOC, t.id)]) return oddCommits[taskKey(SIN_DOC, t.id)];
    if (t.doc !== SIN_DOC) return undefined;
    const hits = Object.entries(oddCommits).filter(([k]) => parseTask(k)?.id === t.id);
    return hits.length === 1 ? hits[0][1] : undefined;
  };
  const primera = agregar(samples, opts);

  // hora y archivos de cada commit del ODD (solo de las tareas que hay en las muestras)
  const infos = {};
  const commits = {};
  if (repo) {
    for (const t of primera) {
      const hash = hashFor(t);
      if (!hash) continue;
      try { infos[t.task] = { hash, ...(await commitInfo({ repo, hash, run })) }; commits[t.task] = infos[t.task].at; } catch (e) { infos[t.task] = { hash, error: String(e?.message ?? e) }; }
    }
  }
  let tareas = Object.keys(commits).length ? agregar(samples, { ...opts, commits }) : primera;
  if (desde) {
    const corte = Date.parse(`${desde}T00:00:00Z`);
    tareas = tareas.filter((t) => Date.parse(t.inicio) >= corte);
  }

  for (const t of tareas) {
    t.retrabajo = null;
    t.retrabajoFuente = null;
    t.retrabajoCommits = [];
    t.retrabajoNota = null;
    if (!repo) { t.retrabajoNota = "sin repositorio git (--repo)"; continue; }
    if (t.estado !== "hecha") { t.retrabajoNota = "tarea abierta"; continue; }
    const info = infos[t.task];
    let r = null;
    let fuente = null;
    let nota = null;
    if (info && !info.error && info.files.length) {
      r = await retrabajo({ repo, desde: info.at, archivos: info.files, excluir: info.hash, run, dias });
      fuente = "commit";
    } else {
      if (info?.error) nota = `commit ${info.hash}: ${info.error}`;
      if (t.archivos.length) {
        r = await retrabajo({ repo, desde: t.fin, archivos: t.archivos, run, dias });
        fuente = "ventana";
      } else nota = nota ?? (info ? `commit ${info.hash} sin archivos` : "sin commit en el ODD ni archivos en las muestras");
    }
    if (r && r.fixes !== null) {
      t.retrabajo = r.fixes;
      t.retrabajoFuente = fuente;
      t.retrabajoCommits = r.commits.map((c) => c.hash);
    } else if (r) t.retrabajoNota = r.error ?? nota;
    else t.retrabajoNota = nota;
  }

  const modos = porModo(tareas);
  return { tareas, modos, decision: decidir(modos, { minTareas }), regla: REGLA, desde: desde ?? null };
}
