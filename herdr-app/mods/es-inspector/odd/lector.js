// auditor/odd.js: the ODD documents of a project (`odd/tasks/*.md`) read by the Auditor tab (RB-12d / S5). Pure: no host
// module, no file access (the tab hands the texts in; node tests: flujo/tests/inspector/auditor.test.mjs).
//
// An ODD feature document has `## Specs` (one `- **S5 Title.** text` per spec), `## Tasks` (one
// `- [ ] T12d [S5] title — route: writer` per task) and `## Log`. This module turns the text into specs and tasks, links
// the tasks to the specs they cover (S# -> T#, open / done), finds what is not linked, names the phase the feature is in
// and gives the Auditor's check items for it. It never changes anything: every finding carries the exact action text.
//
// Phase (what the feature needs next):  spec (no specs yet) -> plan (specs, no tasks) -> build (open tasks) -> close
// (every task done: verify and close).

export const REQUIRED = [["specs", "Specs"], ["tasks", "Tasks"], ["log", "Log"]];
const MAX_DOCS = 12;
const MAX_LIST = 6; // ids named in one finding before "…"

const stem = (file) => String(file ?? "").replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");

// "S1, S2" -> ["S1", "S2"]
const specIds = (s) => String(s).split(/[,/]/).map((x) => x.trim().toUpperCase()).filter(Boolean);

// T13 / S16: ONE parser. The reading of the documents (canonical ODD line, legacy table / bullet / heading / OpenSpec tasks.md) lives in
// ../odd/parser.js, a byte-identical copy of flujo/odd/parser.mjs (flujo/tests/odd/copia.test.mjs keeps them equal). This module only adapts
// its records to the shape the tabs expect (`text`, `evidence`, `feature`) and keeps the coverage / Auditor logic below.
import { parseOdd as parseCanonical } from "./parser.js";

const FEATURE_PREFIX = /^Feature:\s*/i;
const EVIDENCE_NOTE = /^(?:evidencia|evidence|findings|detalle)[^:]*:\s*/i;

// text -> { file, feature, sections, specs: [{ id, title, text, quotes, bullets }], tasks: [{ id, done, status, statusNote, specs, route, routeNote, commit, commits, title, text, evidence, notes, group }] }
// status: pending | in_progress | blocked | dropped | done (statusNote: the text in parentheses after blocked / in_progress). commit: the raw text after `commit:`
// (a hash, or «(perfil, parent)» while it is not committed, «n/a»), "" when there is none; commits: the hashes found in it.
export function parseOdd(text, file = "") {
  const d = parseCanonical(text, file);
  const feature = String(d.title ?? "").replace(FEATURE_PREFIX, "").replace(/\s*\(.*$/, "").trim() || stem(file);
  const tasks = d.tasks.map((t) => ({
    ...t, text: t.title,
    evidence: t.notes.filter((n) => EVIDENCE_NOTE.test(n)).map((n) => n.replace(EVIDENCE_NOTE, "")).join(" · "),
    notes: t.notes.filter((n) => !EVIDENCE_NOTE.test(n)),
  }));
  return { file: d.file, feature, sections: d.sections, specs: d.specs.map((x) => ({ ...x })), tasks };
}

const live = (doc) => doc.tasks.filter((t) => t.status !== "dropped"); // a dropped task is not part of the plan: no count, no coverage
const phaseOf = (doc) => {
  if (!doc.specs.length) return "spec";
  const tasks = live(doc);
  if (!tasks.length) return "plan";
  return tasks.some((t) => !t.done) ? "build" : "close";
};
export const PHASE_WORD = { spec: "Especificar", plan: "Planificar", build: "Implementar", close: "Cerrar" };

// One parsed document -> its coverage: which spec has which tasks, and what is not linked.
export function summarize(doc) {
  const kept = live(doc);
  const known = new Set(doc.specs.map((s) => s.id));
  const bySpec = doc.specs.map((s) => {
    const tasks = kept.filter((t) => t.specs.includes(s.id));
    const open = tasks.filter((t) => !t.done).length;
    return { ...s, tasks: tasks.map((t) => t.id), doneTasks: tasks.filter((t) => t.done).map((t) => t.id), open, state: !tasks.length ? "sin-tarea" : open ? "abierta" : "hecha" };
  });
  const total = kept.length;
  const done = kept.filter((t) => t.done).length;
  return {
    file: doc.file, feature: doc.feature, phase: phaseOf(doc), sections: doc.sections,
    missingSections: REQUIRED.filter(([id]) => !doc.sections[id]).map(([, name]) => name),
    specs: bySpec, uncovered: bySpec.filter((s) => s.state === "sin-tarea").map((s) => s.id),
    tasks: { total, done, open: total - done },
    openTasks: kept.filter((t) => !t.done),
    allTasks: doc.tasks, // (dropped ones included, flagged by status) // RB-12g: the Tareas tab lists every task with its state, route and commit
    noSpec: kept.filter((t) => !t.specs.length).map((t) => t.id),
    noRoute: kept.filter((t) => !t.route).map((t) => t.id),
    badRef: [...new Set(kept.flatMap((t) => t.specs).filter((id) => !known.has(id)))],
  };
}

// docs: [{ file, text, mtime }] -> summaries, newest first (at most MAX_DOCS).
export function summarizeDocs(docs) {
  return (docs ?? []).map((d) => ({ ...summarize(parseOdd(d.text, d.file)), mtime: Number(d.mtime) || 0 }))
    .sort((a, b) => b.mtime - a.mtime || a.file.localeCompare(b.file)).slice(0, MAX_DOCS);
}

// The document the feature work is in now: the newest with open tasks, else the newest; null without documents.
export function activeDoc(summaries) {
  const list = summaries ?? [];
  return list.find((s) => s.tasks.open > 0) ?? list[0] ?? null;
}

const list = (ids) => (ids.length > MAX_LIST ? `${ids.slice(0, MAX_LIST).join(", ")}…` : ids.join(", "));
const rel = (s) => `odd/tasks/${String(s.file).replace(/\\/g, "/").split("/").pop()}`;

// Check items of the Auditor (see verdict.js for the shape) for the documents. Findings are grouped per document, one
// item per kind of problem, so a long old document is one line and not a flood.
export function oddItems(summaries) {
  if (!summaries?.length) {
    return [{ key: "odd:none", section: "cumplimiento", group: "ODD", label: "Sin documentos ODD en odd/tasks/", status: "warn", action: "crea odd/tasks/<feature>.md con las secciones ## Specs, ## Tasks y ## Log" }];
  }
  const out = [];
  for (const s of summaries) {
    const f = rel(s);
    const base = { section: "cumplimiento", group: "ODD" };
    const k = (x) => `odd:${s.file}:${x}`;
    if (s.missingSections.length) out.push({ ...base, key: k("sections"), label: `${s.feature}: falta ${s.missingSections.map((n) => `## ${n}`).join(", ")}`, status: "fail", action: `añade a ${f} ${s.missingSections.length > 1 ? "las secciones" : "la sección"} ${s.missingSections.map((n) => `«## ${n}»`).join(", ")}` });
    if (s.uncovered.length) out.push({ ...base, key: k("uncovered"), label: `${s.feature}: ${s.uncovered.length} specs sin tarea (${list(s.uncovered)})`, status: "warn", action: `añade en ${f} una tarea con [${list(s.uncovered)}] (p. ej. «- [ ] T# [${s.uncovered[0]}] … — route: writer»)` });
    if (s.noSpec.length) out.push({ ...base, key: k("nospec"), label: `${s.feature}: ${s.noSpec.length} tareas sin spec (${list(s.noSpec)})`, status: "warn", action: `enlaza a una spec las tareas ${list(s.noSpec)} de ${f} (p. ej. «[S1]» tras el id)` });
    if (s.noRoute.length) out.push({ ...base, key: k("noroute"), label: `${s.feature}: ${s.noRoute.length} tareas sin ruta (${list(s.noRoute)})`, status: "warn", action: `añade «— route: writer» (o la ruta que corresponda) a las tareas ${list(s.noRoute)} de ${f}` });
    if (s.badRef.length) out.push({ ...base, key: k("badref"), label: `${s.feature}: tareas apuntan a specs que no existen (${list(s.badRef)})`, status: "warn", action: `corrige en ${f} las referencias ${list(s.badRef)} o añade esas specs a ## Specs` });
    if (!s.missingSections.length && !s.uncovered.length && !s.noSpec.length && !s.noRoute.length && !s.badRef.length) {
      out.push({ ...base, key: k("ok"), label: `${s.feature}: ${s.tasks.done}/${s.tasks.total} tareas · ${s.specs.length} specs cubiertas`, status: "ok" });
    }
  }
  return out;
}
