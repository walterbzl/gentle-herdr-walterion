// trabajo/pendientes.js: the Tareas tab as DATA (gentle-unico T3 / S6). Pure: no host module, no file access (node tests:
// flujo/tests/trabajo/pendientes.test.mjs). Every ODD document (`odd/tasks/*.md`, summaries of auditor/odd.js) of every repo of the project,
// each Specs S# coverage and Tasks T#, plus the LIVE work mapped to the T# it names:
//   - the session's own to-dos (`T3 ...` in the feed's todo items)                                  -> owner «sesión»
//   - the live subagents: the launch prompt of Gentle Shell carries `Spec: odd/tasks/<doc>.md, T3 + T4` (admission requires it) -> owner = the
//     subagent's name (role); their `## Allowed edit surfaces` are the folders the task touches.
// State of a task: done (the document says so), active (a live to-do in progress, or a running subagent on it), blocked (a blocked to-do), else
// pending. Filters: Pendientes · En curso (active + blocked) · Terminadas · Todas. A row keeps `touch` ({ rel, abs }: the paths it is known to
// touch: its subagent's edit surfaces, the session's changed files for the session's own active task): auditor/repos.js turns them into the
// Cumplimiento items the badge links to. Nothing is invented: a done task with no known folder has no badge.

import { taskRef, todoKind, GLYPH } from "./model.js";

export const FILTERS = [["all", "Todas"], ["pending", "Pendientes"], ["active", "En curso"], ["done", "Terminadas"]];
export const PHASE_WORD = { spec: "Especificar", plan: "Planificar", build: "Implementar", close: "Cerrar" };
const SESSION = "sesión";
const PARENT_WORDS = new Set(["parent", "orquestador", "orchestrator", "sesion", "sesión", "session"]);

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const stemOf = (f) => String(f ?? "").replace(/\\/g, "/").split("/").pop().replace(/\.md$/i, "");

// The newest document with open tasks, else the newest (summaries come newest first); null without documents.
export function activeDoc(docs) {
  const list = docs ?? [];
  return list.find((d) => d.tasks.open > 0) ?? list[0] ?? null;
}

// The tab's badge: the open tasks of the active document of each repo.
export const openCount = (repos) => (repos ?? []).reduce((n, r) => n + (activeDoc(r.docs)?.tasks.open ?? 0), 0);

// A launch prompt -> { file, refs } of its `Spec: odd/tasks/<doc>.md, T3 + T4 + T6 (...)` line, or null.
export function specRef(prompt) {
  const m = /Spec:\s*(?:[^\s,]*[\\/])?odd[\\/]tasks[\\/]([\w.-]+\.md)\s*,\s*((?:T\d+[a-z]*)(?:\s*(?:\+|,|&|y|and)\s*T\d+[a-z]*)*)/i.exec(String(prompt ?? ""));
  return m ? { file: m[1], refs: m[2].match(/T\d+[a-z]*/gi).map((x) => x.toUpperCase()) } : null;
}

// A launch prompt -> the repository-relative paths of its `## Allowed edit surfaces` (the folders the task touches), `/**` and quotes removed.
export function editSurfaces(prompt) {
  const m = /Allowed edit surfaces\b([\s\S]*?)(?:\s##\s|\n##\s|$)/i.exec(String(prompt ?? ""));
  if (!m) return [];
  const out = [];
  for (const raw of m[1].split(/\s-\s|\r?\n\s*[-*]\s+/)) {
    const tok = raw.replace(/[`'"]/g, " ").trim().split(/\s+/)[0] ?? "";
    const p = tok.replace(/\\/g, "/").replace(/(\/\*\*?)+$/, "").replace(/\/+$/, "");
    if (p && /[./]/.test(p) && !/^(https?:)/i.test(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

const commitOf = (raw) => {
  const text = String(raw ?? "").trim();
  return text ? { hash: /^[0-9a-f]{7,40}$/i.test(text) ? text : null, text } : null;
};

const bucketOf = (state) => (state === "done" || state === "dropped" ? "done" : state === "pending" ? "pending" : "active");

// opts:
//   repos     [{ name, root, docs }]           docs: auditor/odd.js summarizeDocs() of that repo (each with `allTasks`)
//   session   { name, feed } | null            the focused session (its feed's todo items)
//   agents    [{ id, role, label, prompt, state }]  the live subagents (state: queued | running | waiting)
//   changed   [absolute path]                  files the session changed (feed.changes, joined to its worktree root)
//   filter    all | pending | active | done
// -> { docs: [{ repo, repoRoot, file, feature, phase, active, specs, rows }], counts: { all, pending, active, done }, shown, loose }
export function buildTareas({ repos = [], session = null, agents = [], changed = [], filter = "all" }) {
  const docs = [];
  const counts = { all: 0, pending: 0, active: 0, done: 0 };
  const find = (ref, file) => {
    for (const r of repos) {
      for (const d of r.docs ?? []) {
        if (file ? d.file !== file : d !== activeDoc(r.docs)) continue;
        if ((d.allTasks ?? []).some((t) => t.id === ref)) return { repo: r, doc: d };
      }
    }
    // S15b: a to-do names a T# without its document: when the active one has no such task, any document of the project that has it
    if (!file) for (const r of repos) for (const d of r.docs ?? []) if ((d.allTasks ?? []).some((t) => t.id === ref)) return { repo: r, doc: d };
    return null;
  };
  // live work per `${root}|${file}|${T#}`
  const live = new Map();
  const add = (hit, ref, entry) => {
    const k = `${hit.repo.root}|${hit.doc.file}|${ref}`;
    if (!live.has(k)) live.set(k, []);
    live.get(k).push(entry);
  };
  const loose = [];
  for (const t of session?.feed?.todo?.items ?? []) {
    const kind = todoKind(t.state);
    if (kind === "done") continue;
    const ref = taskRef(t.title);
    const hit = ref ? find(ref, null) : null;
    const entry = { who: SESSION, kind, glyph: GLYPH[kind], title: clean(t.title), note: t.note ? clean(t.note) : null, session: true };
    if (hit) add(hit, ref, entry);
    else loose.push(entry);
  }
  for (const a of agents ?? []) {
    const ref = specRef(a.prompt);
    const paths = editSurfaces(a.prompt);
    const kind = a.state === "queued" ? "pending" : "active";
    for (const id of ref?.refs ?? []) {
      const hit = find(id, ref.file) ?? find(id, null);
      if (hit) add(hit, id, { id: a.id, label: clean(a.label), who: a.role || "subagente", kind, glyph: GLYPH[kind], title: clean(a.label) || a.role || "subagente", note: null, paths, agent: true });
    }
  }
  for (const r of repos) {
    const active = activeDoc(r.docs);
    for (const d of r.docs ?? []) {
      const rows = [];
      for (const t of d.allTasks ?? []) {
        const entries = live.get(`${r.root}|${d.file}|${t.id}`) ?? [];
        const open = t.done ? [] : entries;
        // T13: the document's own status (canonical `status: in_progress | blocked | dropped`) counts; live work refines it
        const state = t.status === "dropped" ? "dropped" : t.done ? "done" : open.some((x) => x.kind === "active") ? "active" : open.some((x) => x.kind === "blocked") ? "blocked" : t.status === "blocked" ? "blocked" : t.status === "in_progress" ? "active" : "pending";
        const lead = open.find((x) => x.kind === "active") ?? open.find((x) => x.kind === "blocked") ?? open[0] ?? null;
        const routeWord = String(t.route ?? "").toLowerCase();
        const owner = lead?.who ?? (PARENT_WORDS.has(routeWord) ? SESSION : t.route || null);
        const sessionActive = open.some((x) => x.session && x.kind === "active");
        const rel = [...new Set(open.flatMap((x) => x.paths ?? []))];
        const bucket = bucketOf(state);
        const dropped = state === "dropped"; // listed (muted, under Terminadas) but not part of the plan: it is not counted
        if (!dropped) { counts.all++; counts[bucket]++; }
        if (filter !== "all" && bucket !== filter) continue;
        rows.push({
          id: t.id, title: t.title, specs: t.specs, state, bucket, glyph: GLYPH[state] ?? "–", owner, commit: commitOf(t.commits?.[0] || t.commit), dropped,
          why: state === "blocked" ? open.find((x) => x.kind === "blocked")?.note ?? (t.statusNote || "bloqueada") : state === "active" ? t.statusNote || null : null,
          notes: t.notes ?? [],
          todos: open.map((x) => ({ glyph: x.glyph, kind: x.kind, title: x.title, who: x.who, note: x.note })),
          workers: open.filter((x) => x.agent).map((x) => ({ id: x.id ?? null, who: x.who, label: x.label ?? "", state: x.kind })), // T10: the live subagents on it (Todos' `N workers →`)
          touch: { rel, abs: sessionActive ? [...changed] : [] },
        });
      }
      if (!rows.length) continue;
      const covered = d.specs.filter((s) => s.state !== "sin-tarea").length;
      docs.push({ repo: r.name, repoRoot: r.root, file: d.file, feature: d.feature, phase: PHASE_WORD[d.phase] ?? d.phase, active: Boolean(active) && d.file === active.file, specs: { total: d.specs.length, covered, uncovered: d.uncovered }, rows });
    }
  }
  const looseRows = [];
  for (const e of loose) {
    const state = e.kind === "pending" ? "pending" : e.kind === "blocked" ? "blocked" : "active";
    const bucket = bucketOf(state);
    counts.all++;
    counts[bucket]++;
    if (filter === "all" || bucket === filter) looseRows.push({ id: "·", title: e.title, specs: [], state, bucket, glyph: GLYPH[state], owner: SESSION, commit: null, why: e.note, todos: [], touch: { rel: [], abs: [] } });
  }
  const shown = docs.reduce((n, d) => n + d.rows.length, 0) + looseRows.length;
  return { docs, counts, shown, loose: looseRows, docCount: repos.reduce((n, r) => n + (r.docs?.length ?? 0), 0) };
}

export { stemOf };
