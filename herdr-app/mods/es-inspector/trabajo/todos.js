// trabajo/todos.js: the Todos tab as DATA (gentle-unico T10c / S6, S14). Pure: no host module, no file access (node tests:
// flujo/tests/trabajo/todos.test.mjs). The tab (todos-tab.js) loads the files and draws what this builds.
//   header   `Todos · <feature-doc>` + `Plan d/t` (the whole plan of the chosen ODD document; the newest document with open tasks by default,
//            a selector when there are several)
//   row      status dot, `T# title`, the chip `OpenSpec: <stage>` when the task maps to an OpenSpec change (openspec/changes/<name>/ or
//            .../archive/...), else `ODD: pendiente | en curso | hecha`, and `N workers →` (the live subagents on it, from trabajo/pendientes.js)
//   expanded DESCRIPCIÓN (the task line + the text of the specs S# it covers) and CODELY MÍNIMO x/4: Tests de aceptación, Nombres expresivos,
//            Sin lógica en el controlador, Validación de inputs. Each is evaluated from what can be checked (the touched components' minimum tests,
//            the names and text of the files the task touches); what cannot be checked stays unchecked with the tooltip «no verificable».
// The rows come from buildTareas (pendientes.js); this does not duplicate the ODD / live-work mapping.

import { buildTareas, specRef } from "./pendientes.js";
import { taskRef, todoKind, GLYPH } from "./model.js";

export const FILTERS = [["all", "Todas"], ["pending", "Pendientes"], ["active", "En curso"], ["done", "Terminadas"]];
export const UNKNOWN = "no verificable";
export const CODELY = [
  ["acceptance", "Tests de aceptación"],
  ["names", "Nombres expresivos"],
  ["controller", "Sin lógica en el controlador"],
  ["validation", "Validación de inputs"],
];
const MAX_CONTROL = 3; // control-flow statements a controller may hold before it counts as «con lógica»
const GENERIC_NAME = /^(utils?|helpers?|misc|common|data|temp|tmp|foo|bar|baz|test\d*|stuff|things?|manager\d*|class\d*|file\d*|new|untitled|[a-z]\d?)$/i;
const CONTROL_RE = /\b(?:if|for|foreach|while|switch)\s*\(/g;
const VALIDATION_RE = /\[(?:Required|StringLength|Range|MaxLength|MinLength|RegularExpression|EmailAddress)\b|ModelState|AbstractValidator|FluentValidation|ArgumentNullException|ArgumentException|\bz\.(?:object|string|number)|\bzod\b|\bjoi\b|class-validator|@Is[A-Z]\w*|\bvalidate\w*\s*\(|\bValidator\b|\bvalidat(?:e|ion)\b/i;

const leaf = (p) => String(p ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
const stemOfFile = (f) => leaf(f).replace(/\.[^.]*$/, "");
const isTest = (p) => /(^|[\\/])(tests?|__tests__|spec)[\\/]|\.(test|spec)\.[a-z]+$|Tests?\.[a-z]+$/i.test(String(p ?? ""));
const bucketOf = (state) => (state === "done" ? "done" : state === "pending" ? "pending" : "active");
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const countLabel = (p) => `${p?.done ?? 0}/${p?.total ?? 0}`;
// T45 (S16): a pill needs a letter or a digit; an empty or escape-only text (`\`, `—`) is no pill.
export const pillText = (s) => (/[\p{L}\p{N}]/u.test(String(s ?? "")) ? String(s).trim() : "");

// ---- OpenSpec ----------------------------------------------------------------------------------------------------------------------------

// A change { name, archived, files: [names in its folder] } -> the stage it is in: archive | apply | design | propose.
export function openspecStage(change) {
  if (change?.archived) return "archive";
  const files = new Set(change?.files ?? []);
  if (files.has("tasks.md")) return "apply";
  if (files.has("design.md")) return "design";
  return "propose";
}

// The change of a task: its folder name holds the T# (`t18-pedidos`) or its text carries the launch line `odd/tasks/<doc>.md, T18`.
// A live change is preferred over an archived one. changes: [{ name, archived, files, text }] -> the change or null.
export function changeFor(changes, file, id) {
  const ref = String(id ?? "");
  if (!ref) return null;
  const byName = new RegExp(`(^|[^a-z0-9])${escapeRe(ref.toLowerCase())}($|[^a-z0-9])`);
  const hits = (changes ?? []).filter((c) => {
    if (byName.test(String(c.name ?? "").toLowerCase())) return true;
    const r = specRef(c.text);
    return Boolean(r) && r.file.toLowerCase() === String(file ?? "").toLowerCase() && r.refs.includes(ref.toUpperCase());
  });
  return hits.find((c) => !c.archived) ?? hits[0] ?? null;
}

// ---- CODELY MÍNIMO -------------------------------------------------------------------------------------------------------------------------

// The acceptance item of the «Pruebas mínimas» of the touched components (auditor/pruebas.js: n = 3): "ok" | "fail" | null (nothing known).
export function pruebasOf(comps) {
  const found = (comps ?? []).flatMap((c) => (c.items ?? []).filter((i) => i.group === "Pruebas mínimas" && i.n === 3));
  if (!found.length) return null;
  return found.every((i) => i.status === "ok") ? "ok" : "fail";
}

// files: [{ path, text | null }] | null (the files the task touches; text null = unreadable), pruebas: "ok" | "fail" | null.
// -> { items: [{ id, label, ok, known, tip }], score, total: 4 }. `known: false` is unchecked + «no verificable».
export function codelyChecklist({ files = null, pruebas = null } = {}) {
  const list = Array.isArray(files) && files.length ? files : null;
  const unknown = (id, why = UNKNOWN) => ({ ok: false, known: false, tip: why });
  const res = {};
  res.acceptance = pruebas === "ok" ? { ok: true, known: true, tip: "las carpetas que toca tienen test de aceptación de la API" }
    : pruebas === "fail" ? { ok: false, known: true, tip: "falta el test de aceptación de la API en las carpetas que toca" } : unknown();
  if (!list) { res.names = unknown(); res.controller = unknown(); res.validation = unknown(); }
  else {
    const bad = list.filter((f) => GENERIC_NAME.test(stemOfFile(f.path)));
    res.names = bad.length ? { ok: false, known: true, tip: `nombres poco expresivos: ${bad.slice(0, 4).map((f) => leaf(f.path)).join(", ")}` } : { ok: true, known: true, tip: `${list.length} archivos con nombres claros` };
    const ctrl = list.filter((f) => /controller/i.test(leaf(f.path)) && !isTest(f.path));
    const readable = ctrl.filter((f) => typeof f.text === "string");
    if (!ctrl.length) res.controller = unknown(`${UNKNOWN}: ningún controlador entre los archivos de la tarea`);
    else if (!readable.length) res.controller = unknown();
    else {
      const heavy = readable.map((f) => ({ f, n: (f.text.match(CONTROL_RE) ?? []).length })).filter((x) => x.n > MAX_CONTROL);
      res.controller = heavy.length ? { ok: false, known: true, tip: `lógica en el controlador: ${heavy.slice(0, 3).map((x) => `${leaf(x.f.path)} (${x.n} sentencias de control)`).join(", ")}` } : { ok: true, known: true, tip: `${readable.length} controlador(es) sin lógica de negocio visible` };
    }
    const src = list.filter((f) => typeof f.text === "string" && !isTest(f.path));
    if (!src.length) res.validation = unknown();
    else {
      const hit = src.find((f) => VALIDATION_RE.test(f.text));
      res.validation = hit ? { ok: true, known: true, tip: `validación detectada en ${leaf(hit.path)}` } : { ok: false, known: true, tip: `no se detectó validación de entradas en ${src.slice(0, 3).map((f) => leaf(f.path)).join(", ")}` };
    }
  }
  const items = CODELY.map(([id, label]) => ({ id, label, ...res[id] }));
  return { items, score: items.filter((i) => i.ok).length, total: CODELY.length };
}

// S15b: does CODELY MÍNIMO apply to a task? Only when it touches a code component (role backend / frontend) or one that has minimum tests to
// evaluate; a Herdr mod task or a docs task touches none, so it gets `applies: false` (the tab shows «Codely: no aplica», never 0/4).
// touched: [{ role, items }] (the components the task touches), files: as codelyChecklist. -> codelyChecklist's result + { applies }.
export function codelyFor({ touched = [], files = null, pruebas = null } = {}) {
  const code = (touched ?? []).some((c) => c?.role === "backend" || c?.role === "frontend" || (c?.items ?? []).some((i) => i.group === "Pruebas mínimas"));
  if (!code) return { applies: false, items: [], score: 0, total: CODELY.length };
  return { applies: true, ...codelyChecklist({ files, pruebas: pruebas ?? pruebasOf(touched) }) };
}

// S15b: the document the tab opens on, among docs [{ repoRoot, file, open, mtime }]: the manual choice, else the session's own (`preferred`: the
// file named by its latest subagent launch), else the one whose task ids match the session's to-dos (`matchIds`: the most matches), else the newest
// with open tasks (across ALL repos), else the newest. -> the doc or null.
export function pickDoc(docs, { docFile = null, preferred = null, matchIds = [] } = {}) {
  const list = docs ?? [];
  const byFile = (f) => (f ? list.find((d) => d.file === f) ?? null : null);
  const newest = (xs) => xs.reduce((best, d) => (!best || (Number(d.mtime) || 0) > (Number(best.mtime) || 0) ? d : best), null);
  const hits = (d) => (d.ids ?? []).filter((id) => (matchIds ?? []).includes(id)).length;
  const matching = list.filter((d) => hits(d) > 0);
  const best = matching.length ? newest(matching.filter((d) => hits(d) === Math.max(...matching.map(hits)))) : null;
  return byFile(docFile) ?? byFile(preferred) ?? best ?? newest(list.filter((d) => d.open > 0)) ?? newest(list);
}

// ---- the tab's model -----------------------------------------------------------------------------------------------------------------------

// opts: repos [{ name, root, docs }], session, agents, changed (as buildTareas), filter (all | pending | active | done), docFile (the chosen
// document's file name, else the most relevant), selection { worker, branch, task } | null, changes { <repo root>: [change] }.
// -> { docs, doc, progress, counts, rows, shown, selected, loose }
export function buildTodos({ repos = [], session = null, agents = [], changed = [], filter = "all", docFile = null, preferred = null, selection = null, changes = {} } = {}) {
  const whole = buildTareas({ repos, session, agents, changed, filter: "all" });
  const docs = repos.flatMap((r) => (r.docs ?? []).map((d) => ({ repo: r.name, repoRoot: r.root, file: d.file, feature: d.feature, done: d.tasks.done, total: d.tasks.total, open: d.tasks.open, mtime: d.mtime, ids: (d.allTasks ?? []).map((t) => t.id) })));
  // S15b: the session's own to-dos are ALWAYS part of the picture (the feed's `todo.items`, every state)
  const items = session?.feed?.todo?.items ?? [];
  const pick = pickDoc(docs, { docFile, preferred, matchIds: items.map((t) => taskRef(t.title)).filter(Boolean) });
  const known = new Set((repos.find((r) => r.root === pick?.repoRoot)?.docs.find((d) => d.file === pick?.file)?.allTasks ?? []).map((t) => t.id));
  const selected = Boolean(selection?.task || selection?.worker);
  const sessionRows = selected ? [] : items.map((t, i) => {
    const kind = todoKind(t.state);
    const ref = taskRef(t.title);
    return { t, i, kind, ref };
  }).filter((x) => !(x.ref && known.has(x.ref))).map(({ t, i, kind, ref }) => {
    const bucket = bucketOf(kind);
    return { key: `sesion|${t.id ?? i}`, id: ref ?? "·", title: String(t.title ?? "").replace(/\s+/g, " ").trim(), state: kind, bucket, done: kind === "done", glyph: GLYPH[kind], note: t.note ? String(t.note).replace(/\s+/g, " ").trim() : null };
  });
  const sCount = (b) => sessionRows.filter((r) => r.bucket === b).length;
  const sessionAll = { done: sCount("done"), total: sessionRows.length };
  const fromFeed = items.length ? (Number.isFinite(session?.feed?.todo?.progress?.total) && Number.isFinite(session?.feed?.todo?.progress?.done) ? { done: session.feed.todo.progress.done, total: session.feed.todo.progress.total } : { done: items.filter((t) => todoKind(t.state) === "done").length, total: items.length }) : { done: 0, total: 0 };
  const sessionOut = { rows: sessionRows.filter((r) => filter === "all" || r.bucket === filter), progress: sessionAll };
  const sCounts = { all: sessionRows.length, pending: sCount("pending"), active: sCount("active"), done: sCount("done") };
  const empty = { docs, doc: null, progress: fromFeed, counts: sCounts, rows: [], shown: sessionOut.rows.length, selected, loose: whole.loose, session: sessionOut };
  if (!pick) return empty;
  const entry = whole.docs.find((d) => d.repoRoot === pick.repoRoot && d.file === pick.file);
  const summary = repos.find((r) => r.root === pick.repoRoot)?.docs.find((d) => d.file === pick.file);
  const tasks = new Map((summary?.allTasks ?? []).map((t) => [t.id, t]));
  const specs = new Map((summary?.specs ?? []).map((s) => [s.id, s]));
  const all = (entry?.rows ?? []).map((t) => {
    const change = changeFor(changes?.[pick.repoRoot], pick.file, t.id);
    const word = t.state === "done" ? "hecha" : t.state === "pending" ? "pendiente" : t.state === "dropped" ? "descartada" : t.state === "blocked" ? "bloqueada" : "en curso";
    return {
      key: `${pick.repoRoot}|${pick.file}|${t.id}`, id: t.id, title: t.title, state: t.state, bucket: t.bucket, done: t.state === "done" || t.state === "dropped", glyph: t.glyph,
      chip: change ? { kind: "openspec", text: `OpenSpec: ${openspecStage(change)}` } : { kind: "odd", text: `ODD: ${word}` },
      change: change?.name ?? null, owner: t.owner, commit: t.commit, why: t.why, touch: t.touch, workers: t.workers ?? [], dropped: Boolean(t.dropped), notes: t.notes ?? [],
      route: pillText(tasks.get(t.id)?.route), routeNote: tasks.get(t.id)?.routeNote ?? "", evidence: tasks.get(t.id)?.evidence ?? "",
      struck: Boolean(tasks.get(t.id)?.struck), // T45: `~~título~~` in the document: drawn struck and muted (the parser already dropped the markers)
      description: { task: tasks.get(t.id)?.title || t.title, specs: (t.specs ?? []).map((id) => specs.get(id)).filter(Boolean).map((s) => ({ id: s.id, title: s.title, text: s.text ?? "" })) },
    };
  });
  const planned = all.filter((r) => !r.dropped); // T13: dropped tasks are listed, not counted
  const counts = { all: planned.length, pending: planned.filter((r) => r.bucket === "pending").length, active: planned.filter((r) => r.bucket === "active").length, done: planned.filter((r) => r.bucket === "done").length };
  const mine = (r) => {
    if (!selected) return true;
    if (selection.task) return r.id === selection.task;
    return r.workers.some((w) => w.id === selection.worker || w.label === selection.worker || w.who === selection.worker);
  };
  const rows = all.filter((r) => (filter === "all" || r.bucket === filter) && mine(r));
  if (!all.length) return { ...empty, doc: pick };
  const sum = { all: counts.all + sCounts.all, pending: counts.pending + sCounts.pending, active: counts.active + sCounts.active, done: counts.done + sCounts.done };
  return { docs, doc: pick, progress: { done: counts.done, total: counts.all }, counts: sum, rows, shown: rows.length + sessionOut.rows.length, selected, loose: whole.loose, session: sessionOut };
}

export { bucketOf };
