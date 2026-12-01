// es-inspector/todos-tab.js: the Todos tab of the inspector (gentle-unico T10c / S6, S13, S14; mockup «Todos»).
//   header     `Todos · <feature-doc>` (a selector when the project has several ODD documents) + ↻, and `Plan d/t` with its progress bar
//   rows       status dot, ✓ muted when done, `T# title`, the chip `OpenSpec: <stage>` (the task maps to an openspec/changes/<name>) or
//              `ODD: pendiente | en curso | hecha`, and `N workers →` (opens Workers with the first of them selected)
//   expanded   DESCRIPCIÓN (the task line and the text of the specs it covers) and CODELY MÍNIMO x/4 (Tests de aceptación, Nombres expresivos,
//              Sin lógica en el controlador, Validación de inputs; what cannot be checked stays unchecked: tooltip «no verificable»)
//   filters    Pendientes · En curso · Terminadas (a second click on the pressed one shows all), plus the selection of Workers
//              (shared("es-inspector.seleccion"): task, else worker) shown as a removable chip.
// Data (real; model in trabajo/todos.js): the ODD documents of the project's repos and its components' tests (the TrabajoTab of the host, trabajo-tab.js:
// `host.work`; without one this tab owns one), the session's to-dos and live subagents, openspec/changes/** (names + proposal/tasks text, read once per
// project and on ↻), and for an expanded task the files it touches: the session's changed files while it is the session's own, else the files of its
// commit (`git show --name-only`); controller / validation checks read those files (bounded). Read-only: nothing is written but the selection record.
//
// host contract (the inspector view, main.js): `feed`, `live` (LiveAgents), `select(tabId, cx)`; optional `work` (the TrabajoTab, already sync()ed).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, setShared, shared, home as herdrHome } from "herdr";
import { PanelUi, SYM } from "./trabajo/ui.js";
import { tokens } from "./tokens.js";
import { PAD_X, S, capRows, chip, countPill, moreRow, progress, row as row_, section, spaced, statusDot, tipFor, roomChars } from "./ui/kit.js";
import { TrabajoTab } from "./trabajo-tab.js";
import { buildTodos, codelyFor, countLabel, FILTERS } from "./trabajo/todos.js";
import { formatSpec, clip, MAX_LINES } from "./trabajo/descripcion.js";
import { readSelection, SELECTION_KEY } from "./trabajo/workers.js";
import { touchedComps } from "./trabajo/repos.js";
import { agentRole } from "./tokens.js";
import { parseEntries } from "./trabajo/actividad.js";
import { summarizeDocs } from "./auditor/odd.js";
import { sessionRefs, oddCandidates, preferredDoc, ancestors, dirname } from "./trabajo/sesionrefs.js";

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leaf = (p) => fwd(p).split("/").pop() ?? "";
const readText = async (p, max = 40000) => { try { const t = await fs.readFile(p, "utf8"); return t.length > max ? t.slice(0, max) : t; } catch { return null; } };
const MAX_CHANGES = 40; // openspec changes read per repo
const MAX_FILES = 12; // files read per expanded task
const CODE_RE = /\.(cs|ts|tsx|js|jsx|mjs|vue|py|java|kt|go|rb|php)$/i;

// T41 / S15 (isolation): the launch prompts of the FOCUSED session's own subagents. host.live (live.js) holds the subagents of EVERY session of the window
// (main.js syncAll over all feeds), so taking all of them let another session's prompts (e.g. Herdr's orchestrator naming .config/herdr-app/odd/tasks/gentle-unico.md)
// decide the documents and the preferred one of the session in space ProyectoAlfa (QA T38 L112). byId: Map id -> { meta: { full } }; feed: the focused session's.
export function sessionTexts(byId, feed) {
  const ids = new Set((feed?.agents?.items ?? []).map((a) => String(a?.id ?? "")).filter(Boolean));
  const out = [];
  if (!ids.size || typeof byId?.get !== "function") return out;
  for (const id of ids) { const t = byId.get(id)?.meta?.full; if (typeof t === "string") out.push(t); }
  return out;
}

// The files of a task as { path (absolute), text | null }: its session's changed files, else its commit's. Bounded; `null` when none is known.
export async function taskFiles({ touch, commit, root, run = exec, read = readText }) {
  let abs = (touch?.abs ?? []).map(fwd);
  if (!abs.length && commit?.hash && root) {
    try {
      const r = await run("git", ["-C", root, "show", "--name-only", "--format=", commit.hash], { timeout: 8000 });
      if (r && r.code === 0 && typeof r.stdout === "string") abs = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => `${fwd(root)}/${l}`);
    } catch { abs = []; }
  }
  abs = abs.slice(0, MAX_FILES);
  if (!abs.length) return { abs: [], files: null };
  const files = [];
  for (const path of abs) files.push({ path, text: CODE_RE.test(path) ? await read(path) : null });
  return { abs, files };
}

// openspec/changes/<name>/ and openspec/changes/archive/<name>/ of a repo -> [{ name, archived, files, text }] (the text of proposal.md and tasks.md, short).
export async function readChanges(root, { readdir = async (p) => (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: String(d.name), dir: d.isDirectory() })), read = (p) => readText(p, 6000) } = {}) {
  const out = [];
  const base = `${fwd(root)}/openspec/changes`;
  const scan = async (dir, archived) => {
    let list = [];
    try { list = await readdir(dir); } catch { return; }
    for (const e of list.filter((x) => x.dir && x.name !== "archive").slice(0, MAX_CHANGES)) {
      let files = [];
      try { files = (await readdir(`${dir}/${e.name}`)).filter((x) => !x.dir).map((x) => x.name); } catch { files = []; }
      const text = [(files.includes("proposal.md") ? await read(`${dir}/${e.name}/proposal.md`) : null), (files.includes("tasks.md") ? await read(`${dir}/${e.name}/tasks.md`) : null)].filter(Boolean).join("\n");
      out.push({ name: e.name, archived, files, text });
    }
  };
  await scan(base, false);
  await scan(`${base}/archive`, true);
  return out.slice(0, MAX_CHANGES * 2);
}

// ---- S15: the focused session first ----------------------------------------------------------------------------------------------------
// The session's own tool calls (the tail of its pi file, located by the TrabajoTab of the host) say which ODD documents it works on and in which
// repositories: `odd/tasks/<doc>.md` in a command, an edit path or a subagent's launch prompt (absolute, `~`, or relative to its folder and, when not
// found there, to the folders of the files it touched), and the git repository of every file it edited. A session whose folder is the home folder has no
// project, but it has these: Todos lists the documents it uses, and `gitRoots` (the newest edit first) is where Cambios and Auditorías look.
const SCAN_MIN_MS = 8000;
const MAX_ODD_ROOTS = 4;
const MAX_GIT_ROOTS = 4;
const MAX_DOCS = 24;
const MAX_DOC_CHARS = 300000;
// The host's fs/promises has readdir and exists (stat may be missing): a folder is a directory when it lists; a path exists by exists().
const isDir = async (p) => { try { await fs.readdir(p); return true; } catch { return false; } };
const exists = async (p) => { try { if (typeof fs.exists === "function") return Boolean(await fs.exists(p)); await fs.stat(p); return true; } catch { return false; } };

// The sub-folders of a folder (bounded, no dot folders): a project laid out as `<project>/main` (worktrees) keeps its odd/ there.
const MAX_SUBDIRS = 12;
async function subDirs(dir) {
  if (!dir) return [];
  try {
    const names = (await fs.readdir(dir)).map(String).filter((n) => !n.startsWith(".") && n !== "node_modules").slice(0, 60);
    const out = [];
    for (const n of names) { if (out.length >= MAX_SUBDIRS) break; if (await isDir(`${fwd(dir)}/${n}`)) out.push(`${fwd(dir)}/${n}`); }
    return out;
  } catch { return []; }
}

// The ODD documents of one folder, summarised as the TrabajoTab does (read-only, bounded).
export async function readOddDocs(root, { readdir = async (p) => (await fs.readdir(p)).map(String), read = (p) => readText(p, MAX_DOC_CHARS), stat = async (p) => { try { const s = await fs.stat(p); return s.mtimeMs ?? s.mtime?.getTime?.() ?? 0; } catch { return 0; } } } = {}) {
  let names = [];
  try { names = (await readdir(`${fwd(root)}/odd/tasks`)).filter((n) => /\.md$/i.test(n)).sort().slice(0, MAX_DOCS); } catch { return []; }
  const docs = [];
  for (const name of names) {
    const file = `${fwd(root)}/odd/tasks/${name}`;
    const text = await read(file);
    if (text === null) continue;
    docs.push({ file: name, text, mtime: await stat(file) });
  }
  return summarizeDocs(docs);
}

export class SessionScan {
  constructor(host = null) {
    this.host = host;
    this.state = { key: "", at: 0, mark: null, loading: false, done: false, repos: [], gitRoots: [], preferred: "" };
    this.gitCache = new Map(); // folder -> its git repository root | ""
  }

  get repos() { return this.state.repos; }
  get gitRoots() { return this.state.gitRoots; }

  // Called from the inspector's render: starts at most one read per SCAN_MIN_MS, and only when the session wrote something new or changed.
  sync(cx) {
    const host = this.host;
    const w = host?.work;
    const feed = host?.feed;
    const id = feed?.identity;
    if (!w || !id?.sessionId) { if (this.state.key) this.state = { ...this.state, key: "", done: false, repos: [], gitRoots: [], preferred: "" }; return; }
    const key = String(id.sessionId);
    const mark = feed.updatedAt ?? null;
    const st = this.state;
    if (st.key !== key) this.state = { key, at: 0, mark: null, loading: false, done: false, repos: [], gitRoots: [], preferred: "" };
    const s = this.state;
    if (s.loading || Date.now() - s.at < SCAN_MIN_MS || (s.done && s.mark === mark)) return;
    try { w.syncActivity?.(cx); } catch { /* the file is located on a later render */ }
    const file = w.act?.file;
    if (!file) return;
    s.loading = true;
    const cwd = fwd(id.realCwd || id.cwd || feed.project?.cwd || "");
    let homeDir = "";
    try { homeDir = fwd(herdrHome() ?? ""); } catch { homeDir = ""; }
    const texts = sessionTexts(host.live?.byId, feed); // T41 / S15: ONLY this session's subagents (live.js reads every session's)
    cx.spawn(async (cx2) => {
      let next = null;
      try {
        const tail = await w.tail(file);
        const refs = sessionRefs({ entries: tail === null ? [] : parseEntries(tail), texts, cwd, home: homeDir });
        const roots = [];
        const extra = (feed.changes?.worktrees ?? []).map((x) => fwd(x?.root ?? "")).filter(Boolean);
        for (const d of await subDirs(cwd)) extra.push(d);
        for (const cand of oddCandidates(refs, { cwd, extra })) {
          if (roots.length >= MAX_ODD_ROOTS) break;
          if ((await isDir(`${cand}/odd/tasks`)) && !roots.some((r) => r.toLowerCase() === cand.toLowerCase())) roots.push(cand);
        }
        const repos = [];
        for (const root of roots) repos.push({ name: leaf(root), root, docs: await readOddDocs(root) });
        const gitRoots = [];
        for (const f of [...refs.edited].reverse()) {
          if (gitRoots.length >= MAX_GIT_ROOTS) break;
          const g = await this.gitRootOf(dirname(f));
          if (g && !gitRoots.some((r) => r.toLowerCase() === g.toLowerCase())) gitRoots.push(g);
        }
        next = { repos: repos.filter((r) => r.docs.length), gitRoots, preferred: preferredDoc(refs) };
      } catch { next = { repos: [], gitRoots: [], preferred: "" }; }
      if (this.state !== s) return;
      Object.assign(s, next, { at: Date.now(), mark, loading: false, done: true });
      cx2.notify();
    });
  }

  // The git repository (the folder holding `.git`) a folder belongs to: asked of the file system, remembered.
  async gitRootOf(dir) {
    const d = fwd(dir);
    if (this.gitCache.has(d)) return this.gitCache.get(d);
    let found = "";
    for (const a of ancestors(d, 12)) {
      if (this.gitCache.has(a)) { found = this.gitCache.get(a); break; }
      if (await exists(`${a}/.git`)) { found = a; break; }
    }
    this.gitCache.set(d, found);
    return found;
  }
}

export class TodosTab extends PanelUi {
  constructor(host = null) {
    super();
    this.host = host;
    this.own = null; // the TrabajoTab this tab drives when the host has none
    this.scanOwn = null; // the SessionScan this tab drives when the host has none
    this.filter = "all";
    this.docByKey = new Map(); // S15b: the document chosen in the dropdown, per session (feed.identity.sessionId)
    this.docMenu = false;
    this.openRows = new Set();
    this.specMore = new Set(); // "<task key>|<S#>" whose SPEC block shows everything (not just MAX_LINES lines)
    this.doneOpen = false; // density: the finished tasks are folded under `TERMINADAS n` (a click expands)
    this.more = new Set(); // T29: the task groups ("live" | "done" | "ses") showing every row, not just LIST_SHOWN
    this.codely = new Map(); // task key -> { state: "loading" | "done", result }
    this.changes = {}; // repo root -> [openspec change]
    this.changesKey = "";
    this.toast = "";
  }

  feed() { return this.host?.feed ?? null; }

  // S15b: the manual document choice belongs to the focused session; another session starts from its own default (see pickDoc).
  get docFile() { return this.docByKey.get(String(this.feed()?.identity?.sessionId ?? "")) ?? null; }
  set docFile(file) { this.docByKey.set(String(this.feed()?.identity?.sessionId ?? ""), file ?? null); }

  loader() {
    if (this.host?.work) return this.host.work;
    this.own ??= new TrabajoTab();
    return this.own;
  }

  selection() {
    try { return readSelection(shared(SELECTION_KEY)); } catch { return null; }
  }

  // S15: what the focused session points at (the host's scan, else this tab's own).
  scan() {
    if (this.host?.scan) return this.host.scan;
    this.scanOwn ??= new SessionScan(this.host);
    return this.scanOwn;
  }

  // The live subagents as the Tareas model maps them (their launch prompt names the task): live.js has the launch record.
  liveAgents() {
    const items = this.feed()?.agents?.items ?? [];
    return items.filter((a) => a.state === "queued" || a.state === "running" || a.state === "waiting").map((a) => {
      const e = this.host?.live?.byId?.get?.(a.id);
      return { id: a.id, role: agentRole(a.name), label: e?.meta?.label ?? "", prompt: e?.meta?.full ?? "", state: a.state };
    });
  }

  changedFiles() {
    const feed = this.feed();
    const root = fwd(feed?.changes?.worktrees?.[0]?.root ?? "");
    return (feed?.changes?.files ?? []).map((f) => (root ? `${root}/${fwd(f.path)}` : fwd(f.path)));
  }

  // The model of what shows now (pure over what was loaded).
  model() {
    const m = this.loader().model;
    const sc = this.scan().state;
    const own = (m?.repos ?? []).map((r) => ({ name: r.name, root: r.root, docs: r.docs }));
    // S15: the documents the session itself uses (outside its project, or when it has none) come after the project's
    const extra = (sc.repos ?? []).filter((r) => !own.some((o) => o.root.toLowerCase() === r.root.toLowerCase())).map((r) => ({ name: r.name, root: r.root, docs: r.docs }));
    const repos = [...own, ...extra];
    const feed = this.feed();
    return { loaded: Boolean(m?.loaded) || Boolean(sc.done), repos, comps: [...(m?.repos ?? []), ...extra.map((r) => ({ ...r, comps: [] }))], todos: buildTodos({ repos, session: feed ? { name: "sesión", feed } : null, agents: this.liveAgents(), changed: this.changedFiles(), filter: this.filter, docFile: this.docFile, preferred: sc.preferred || null, selection: this.selection(), changes: this.changes }) };
  }

  // The strip's counter: `done/total` of the shown plan.
  count() { return countLabel(this.model().todos.progress); }

  // ---- loads ----

  // openspec/changes of every repo of the project: once per set of repos, again on ↻.
  syncChanges(cx, repos) {
    const key = repos.map((r) => r.root).join("|");
    if (!key || key === this.changesKey) return;
    this.changesKey = key;
    cx.spawn(async (cx2) => {
      const next = {};
      for (const r of repos) { try { next[r.root] = await readChanges(r.root); } catch { next[r.root] = []; } }
      if (this.changesKey !== key) return;
      this.changes = next;
      cx2.notify();
    });
  }

  // CODELY MÍNIMO of one task: the files it touches, then the checklist (the acceptance item from the touched components' minimum tests).
  loadCodely(row, repo, comps, cx) {
    const key = row.key;
    this.codely.set(key, { state: "loading", result: null });
    cx.spawn(async (cx2) => {
      let result;
      try {
        const { abs, files } = await taskFiles({ touch: row.touch, commit: row.commit, root: repo?.root });
        const keys = touchedComps({ abs, rel: row.touch?.rel ?? [] }, comps.map((r) => ({ root: r.root, comps: r.comps })));
        const touched = comps.flatMap((r) => r.comps).filter((c) => keys.includes(c.key));
        result = codelyFor({ touched, files });
      } catch { result = codelyFor({ touched: [], files: null }); }
      this.codely.set(key, { state: "done", result });
      cx2.notify();
    });
  }

  // ---- actions ----

  toggleRow(row, repo, comps, cx) {
    if (this.openRows.has(row.key)) this.openRows.delete(row.key);
    else {
      this.openRows.add(row.key);
      if (!this.codely.has(row.key)) this.loadCodely(row, repo, comps, cx);
    }
    cx.notify();
  }

  // `N workers →`: Workers opens with the first of them selected (the record Cambios and Todos filter by).
  openWorkers(row, cx) {
    const w = row.workers[0];
    if (w) { try { setShared(SELECTION_KEY, { worker: w.label || w.who, branch: null, task: row.id }); } catch { /* shared state unavailable */ } }
    this.host?.select?.("workers", cx);
  }

  clearSelection(cx) {
    try { setShared(SELECTION_KEY, null); } catch { /* shared state unavailable */ }
    cx.notify();
  }

  refresh(cx) {
    const w = this.loader();
    this.changesKey = "";
    this.codely.clear();
    w.command?.("refresh", cx);
    cx.notify();
  }

  // ---- drawing ----

  render(cx) {
    const c = tokens();
    const w = this.loader();
    if (!this.host?.work) { w.shown = true; w.sync(cx); w.update({ session: this.feed(), rdd: null }); }
    const m = this.model();
    const t = m.todos;
    if (m.loaded) this.syncChanges(cx, m.repos);
    const title = t.doc ? `Todos · ${t.doc.feature}` : "Todos";
    const head = this.header(c, "td-head", title, { tip: "Vuelve a leer los documentos ODD y OpenSpec", onRefresh: (_e, cx2) => this.refresh(cx2), extra: t.docs.length > 1 ? this.docButton(c, t) : null });
    if (!this.host?.scan) this.scan().sync(cx);
    if (!w.root && !m.repos.length && !t.counts.all) return this.shell(c, "todos-panel", [head], [this.note(c, m.loaded ? "Sin proyecto ni documentos ODD en esta sesión. Enfoca una terminal de la carpeta del proyecto, o trabaja con un odd/tasks/<feature>.md." : "Leyendo lo que usa la sesión…")]);
    const pct = t.progress.total ? (100 * t.progress.done) / t.progress.total : 0;
    const plan = h_flex().id("td-plan").flex_none().px(PAD_X).pt(14).pb(10).gap(10).items_center()
      .child(div().flex_none().font_weight(600).text_size(S.label).text_color(c.text).child(t.doc?.total ? "Plan" : "Sesión"))
      .child(div().flex_none().font_family(c.mono).text_size(13).text_color(c.muted).child(countLabel(t.progress)))
      .child(progress(c, pct, { tone: "accent" }));
    const filters = h_flex().id("td-filters").flex_none().px(PAD_X).pb(12).gap(8).items_center().flex_wrap()
      .children(FILTERS.filter(([id]) => id !== "all").map(([id, name]) => this.chip(c, `td-f-${id}`, `${name} ${t.counts[id]}`, { on: this.filter === id, onClick: (_e, cx2) => { this.filter = this.filter === id ? "all" : id; cx2.notify(); } })));
    const body = [];
    if (this.docMenu && t.docs.length > 1) body.push(this.docMenuView(c, t));
    const sel = this.selection();
    if (t.selected && sel) body.push(this.selectionChip(c, sel));
    if (!m.loaded) body.push(this.note(c, "Leyendo los documentos ODD…"));
    else if (!t.doc && !t.session.rows.length) body.push(v_flex().flex_none().py(22).px(16).items_center().gap(3).child(div().font_weight(600).text_color(c.text).child("Sin documentos ODD"))
      .child(div().text_size(13).text_color(c.muted).child("Crea odd/tasks/<feature>.md con las secciones ## Specs, ## Tasks y ## Log.")));
    else if (!t.rows.length && !t.session.rows.length) body.push(this.note(c, t.selected ? "Ninguna tarea de este documento coincide con el worker elegido." : "Sin tareas para este filtro."));
    const repo = m.repos.find((r) => r.root === t.doc?.repoRoot);
    // density: pending + in progress first, the finished ones folded under TERMINADAS n (the Terminadas filter shows them open)
    const live = t.rows.filter((x) => !x.done);
    const finished = t.rows.filter((x) => x.done);
    // T29 (S27): each group builds its first LIST_SHOWN rows and «Ver más (n)» (ui/kit.js capRows: why not a lazy list)
    this.capped("live", live, (row) => this.rowView(c, row, repo, m.comps, cx), body, c);
    if (finished.length) {
      const open = this.doneOpen || this.filter === "done";
      body.push(section(c, "td-done-head", "Terminadas", { count: finished.length, open, onToggle: (_e, cx2) => { this.doneOpen = !this.doneOpen; cx2.notify(); } }));
      if (open) this.capped("done", finished, (row) => this.rowView(c, row, repo, m.comps, cx), body, c);
    }
    // S15b: the session's own to-dos that no task row of the document claims (or all of them when there is no document / no parsed task)
    if (t.session.rows.length) {
      if (t.rows.length) body.push(section(c, "td-ses-head", "Sesión", { sub: countLabel(t.session.progress), }));
      this.capped("ses", t.session.rows, (row) => this.sessionRowView(c, row), body, c);
    }
    return this.shell(c, "todos-panel", [head, plan, filters], body);
  }

  // T29: the rows of one group, capped (`group` names its «Ver más» state), pushed onto `body`.
  capped(group, rows, view, body, c) {
    const all = this.more.has(group);
    const cap = capRows(rows, { all });
    for (const row of cap.shown) body.push(view(row));
    if (cap.capped) body.push(moreRow(c, `td-more-${group}`, { hidden: cap.hidden, all, pl: PAD_X + 22, tip: all ? null : "Lista todas las tareas de este grupo", onClick: (_e, cx) => { if (!this.more.delete(group)) this.more.add(group); cx.notify(); } }));
  }

  docButton(c, t) {
    return div().id("td-doc").flex_none().max_w(150).truncate().px(10).py(5).rounded(0).border(1).border_color(c.lineStrong).font_family(c.mono).text_size(12).text_color(c.muted).cursor_pointer()
      .hover((s) => s.border_color(c.accent).text_color(c.text)).tooltip("Elegir el documento ODD").on_click((_e, cx) => { this.docMenu = !this.docMenu; cx.notify(); }).child(`${t.doc?.file ?? "documento"} ▾`);
  }

  docMenuView(c, t) {
    return v_flex().id("td-docs").flex_none().mx(PAD_X).mb(8).p(4).rounded(0).border(1).border_color(c.lineStrong).bg(c.raised)
      .children(t.docs.map((d, i) => h_flex().id(`td-doc-${i}`).min_w(0).px(10).h(28).gap(8).items_center().rounded(0).cursor_pointer().hover((s) => s.bg(c.surface))
        .on_click((_e, cx) => { this.docFile = d.file; this.docMenu = false; cx.notify(); })
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).text_color(t.doc?.file === d.file && t.doc?.repoRoot === d.repoRoot ? c.text : c.muted).child(d.file))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.muted).child(`${d.done}/${d.total}`))));
  }

  selectionChip(c, sel) {
    const label = [sel.worker, sel.task].filter(Boolean).join(" · ");
    return h_flex().id("td-sel").flex_none().px(PAD_X).pb(8).items_center().gap(8)
      .child(div().text_size(12).text_color(c.muted).child("Filtrado por:"))
      .child(chip(c, label, { variant: "accent", id: "td-sel-chip", onRemove: (_e, cx) => this.clearSelection(cx) }));
  }

  // The leading mark of a row: ✓ (muted) when done, otherwise an 8px dot: amber pending, crimson in progress, red failed / blocked.
  mark(c, row) {
    if (row.done) return div().w(14).flex_none().text_center().font_family(SYM).font_weight(600).text_size(13).text_color(c.muted).child(row.dropped ? "–" : "✓");
    const kind = row.state === "blocked" ? "err" : row.state === "failed" ? "err" : row.state === "pending" ? "warn" : "accent";
    return div().w(14).flex_none().flex().items_center().justify_center().child(statusDot(c, kind, { ring: row.state === "pending" }));
  }

  rowView(c, row, repo, comps, cx) {
    const open = this.openRows.has(row.key);
    const line = row_(c, `td-r-${row.key}`, { h: S.rowH, onClick: (_e, cx2) => this.toggleRow(row, repo, comps, cx2) })
      .child(this.mark(c, row))
      .child(div().flex_none().min_w(30).font_family(c.mono).font_weight(600).text_size(S.mono).text_color(row.done ? c.muted : c.accent).child(row.id))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).line_height("20px").text_color(row.done || row.struck ? c.muted : c.text).when(Boolean(row.struck), (e) => e.line_through()).when(tipFor(row.title, roomChars(62 + 7 * String(row.chip.text).length + 16 + (row.workers.length ? 86 : 0) + 8 * 3), open), (e) => e.tooltip(row.title)).child(row.title)) // T45: `~~…~~` struck + muted
      .when(Boolean(row.route) && !open, (el) => el.child(this.chipTag(c, row.route.length > 12 ? `${row.route.slice(0, 11)}…` : row.route, { tone: "quiet", tip: `Ruta: ${row.route}` })))
      .child(this.chipTag(c, row.chip.text, { tone: row.done ? "quiet" : row.chip.kind === "openspec" ? "accent" : null, tip: open ? null : row.change ? `Cambio de OpenSpec: ${row.change}` : "Estado en el documento ODD" }))
      .when(row.workers.length > 0, (el) => el.child(div().id(`td-w-${row.key}`).flex_none().text_size(12).text_color(c.accent).cursor_pointer().hover((s) => s.text_color(c.text))
        .when(!open, (e) => e.tooltip("Abrir Workers con el worker elegido")).on_click((_e, cx2) => { cx2.stop_propagation(); this.openWorkers(row, cx2); }).child(`${row.workers.length} ${row.workers.length === 1 ? "worker" : "workers"} →`)));
    return v_flex().id(`td-b-${row.key}`).flex_none().min_w(0).border_b(1).border_color(c.line).child(line).when(open, (el) => el.child(this.detail(c, row)));
  }

  // One to-do of the session (S15b): status dot, the title, and `Sesión: <estado>`; a blocked one shows its note.
  sessionRowView(c, row) {
    const word = row.state === "done" ? "hecha" : row.state === "pending" ? "pendiente" : row.state === "blocked" ? "bloqueada" : "en curso";
    return v_flex().id(`td-sr-${row.key}`).flex_none().min_w(0).border_b(1).border_color(c.line)
      .child(row_(c, `td-sr-${row.key}-l`, { h: S.rowH })
        .child(this.mark(c, row))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).line_height("20px").text_color(row.done ? c.muted : c.text).when(tipFor(row.title, roomChars(60 + 7 * (`Sesión: `.length + 9) + 16 + 8 * 3)), (e) => e.tooltip(row.title)).child(row.title))
        .child(this.chipTag(c, `Sesión: ${word}`, { tone: null, tip: "To-do de la sesión (no pertenece a una tarea del documento)" })))
      .when(Boolean(row.note) && row.state !== "done", (el) => el.child(div().min_w(0).pl(PAD_X + 22).pr(PAD_X).pb(8).text_size(12).text_color(c.warn).child(row.note)));
  }

  detail(c, row) {
    const d = row.description;
    const cod = this.codely.get(row.key);
    const label = (t) => div().flex_none().font_family(c.mono).font_weight(600).text_size(11).line_height("14px").text_color(c.faint).child(spaced(t));
    const res = cod?.result;
    return v_flex().id(`td-d-${row.key}`).min_w(0).pl(PAD_X + 22).pr(PAD_X).pb(12).gap(8)
      .child(label("Descripción"))
      .child(div().min_w(0).text_size(S.body).line_height(S.lhBody).text_color(c.text).child(d.task))
      .when(Boolean(row.route || row.commit?.hash || row.routeNote), (el) => el.child(h_flex().min_w(0).gap(6).items_center().flex_wrap()
        .when(Boolean(row.route), (e) => e.child(this.chipTag(c, row.route, { tone: "accent", tip: "Ruta / responsable de la tarea" })))
        .when(Boolean(row.routeNote), (e) => e.child(div().min_w(0).truncate().text_size(S.head).text_color(c.muted).child(row.routeNote)))
        .when(Boolean(row.commit?.hash), (e) => e.child(this.chipTag(c, String(row.commit.hash).slice(0, 7), { tip: "Commit de la tarea" })))))
      .children((row.notes ?? []).map((n, i) => div().id(`td-n-${row.key}-${i}`).min_w(0).text_size(S.head).line_height("17px").text_color(c.muted).child(n)))
      .when(Boolean(row.evidence), (el) => el.child(div().min_w(0).text_size(S.head).line_height("17px").text_color(c.muted).child(`Evidencia: ${row.evidence}`)))
      .children(d.specs.map((s) => this.specBlock(c, row, s)))
      .when(Boolean(row.why), (el) => el.child(div().text_size(13).text_color(c.warn).child(row.why)))
      .child(res && !res.applies ? div().id(`td-cn-${row.key}`).text_size(12).text_color(c.muted).tooltip("La tarea no toca un componente de código con pruebas aplicables").child(this.codelyText(cod))
        : h_flex().gap(8).items_center().child(label("Codely mínimo")).child(countPill(c, this.codelyText(cod), { tone: res?.applies && res.score === res.total ? "ok" : "muted" })))
      .children(res?.applies ? res.items.map((i) => h_flex().id(`td-c-${row.key}-${i.id}`).min_w(0).gap(8).items_center().h(26).tooltip(i.tip)
        .child(div().w(14).flex_none().text_center().font_family(SYM).text_size(13).text_color(i.ok ? c.ok : i.known ? c.warn : c.faint).child(i.ok ? "☑" : "☐"))
        .child(div().min_w(0).truncate().text_size(13).text_color(i.ok ? c.text : c.muted).child(i.label)))
        : res ? [] : [div().text_size(12).text_color(c.muted).child("Evaluando…")]);
  }

  // One `SPEC S1` block of an expanded row (trabajo/descripcion.js): the spec's own title in semibold, the user's request in a muted line, the rest as
  // short paragraphs / bullets, about MAX_LINES lines and `Ver más`.
  specBlock(c, row, s) {
    const f = formatSpec(s);
    const key = `${row.key}|${s.id}`;
    const all = this.specMore.has(key);
    const clipped = clip(f.blocks, MAX_LINES);
    const shown = all ? f.blocks : clipped.shown;
    const toggle = (_e, cx) => { if (!this.specMore.delete(key)) this.specMore.add(key); cx.notify(); };
    return v_flex().id(`td-s-${row.key}-${s.id}`).min_w(0).gap(4).pt(4)
      .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(S.small).line_height("14px").text_color(c.faint).child(spaced(`Spec ${s.id}`)))
      .when(Boolean(f.title), (el) => el.child(div().min_w(0).font_weight(600).text_size(S.body).line_height(S.lhBody).text_color(c.text).child(f.title)))
      .when(Boolean(f.user), (el) => el.child(div().min_w(0).text_size(S.head).line_height("17px").text_color(c.muted).child(`Pedido del usuario: «${f.user}»`)))
      .children(shown.map((b, i) => b.type === "li"
        ? h_flex().id(`td-sb-${row.key}-${s.id}-${i}`).min_w(0).gap(6).items_start().child(div().flex_none().w(10).text_size(S.body).line_height(S.lhBody).text_color(c.faint).child("•")).child(div().flex_1().min_w(0).text_size(S.body).line_height(S.lhBody).text_color(c.muted).child(b.text))
        : div().id(`td-sb-${row.key}-${s.id}-${i}`).min_w(0).text_size(S.body).line_height(S.lhBody).text_color(b.type === "label" ? c.text : c.muted).when(b.type === "label", (el) => el.font_weight(600).pt(2)).child(b.type === "label" ? `${b.text}:` : b.text)))
      .when(clipped.hidden > 0, (el) => el.child(div().id(`td-sm-${row.key}-${s.id}`).flex_none().text_size(S.head).text_color(c.accent).cursor_pointer().hover((x) => x.text_color(c.text)).on_click(toggle).child(all ? "Ver menos" : "Ver más")));
  }

  // The CODELY line: `x/4` when it applies, `Codely: no aplica` when the task touches no code component (never 0/4), `…` while loading.
  codelyText(cod) {
    const res = cod?.result;
    if (!res) return "…";
    return res.applies ? `${res.score}/${res.total}` : "Codely: no aplica";
  }
}
