// es-inspector/auditorias-tab.js: the `Auditorías` tab of the inspector (gentle-unico T10d / S13, S14 mockup L14; T16 / S17 agents and runs).
//   T16b (S17 sketch): ONE sub-tab per agent (`Auditor n · Revisor n · Tester n`, the last one kept per project), ONE action row (`Alcance ▾`, `Reporte ▾` only
//     for the Revisor, `▷` Lanzar, `Copiar`), then EJECUCIONES of the selected agent as a numbered tree newest first (auditorias/arbol.js): run → `reporte`
//     (summary + Abrir) → `VAL` (the revisor's validation: cerrados a/b · regresiones r, VALIDADO / PENDIENTE) + a collapsed `eventos` line; a report nobody
//     launched is a run marked `externa`. At the bottom CORRECCIONES PENDIENTES: the open findings of that agent's reports with `Copiar` (a correction prompt).
//   · `Lanzar` opens a NEW Gentle Shell tab in the project folder (es-tabs launch.js agentRequest: `-n <name>`, skill prompt + scope as first message); `Copiar`
//     COPIES the same prompt. Nothing is ever typed into an existing terminal. Every launch is a line of <Herdr home>/flujo/auditorias/<identity>.jsonl
//     (auditorias/ejecuciones.js, append-only); the live state comes from the host (en curso · esperando · terminada · cerrada); a click on a run shows its tab.
//     Dry-run: when <project folder>/.herdr-dryrun exists, Lanzar starts the script named on its first line (or only prints a notice) instead of Gentle Shell.
//   · The reports are the `*.md` of agentes/auditorias/ in each repo of the project (auditorias/carga.js + parser.js). No folder: an empty state that keeps ▷.
// Host contract (`new AuditoriasTab(host)`): host.root: string | () => string, the project folder of the shown tab ("" without project);
// host.shared?(key) (default: Herdr's shared; read for `es-inspector.seleccion`); host.openFile?(path, cx) overrides the opener (default: abrir.js, a Herdr window; never another program).
// `render(cx)` draws the whole panel, `count()` = the reports with pending findings (the strip's badge). No timer: it reads when the project
// changes, with ↻, and when a render finds the last read older than STALE_MS.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, hc, shared as hostShared, spaces, agents, terminals, panes, appHome, home as hostHome, window as hostWindow, run, readTextFile, writeTextFile } from "herdr";
import { openDocument } from "./abrir.js";
import { slugOf } from "./project.js";
import { liveState } from "./snapshot.js";
import { resolveProyecto } from "./proyecto/modelo.js";
import { tokens, ago, TOAST_MS } from "./tokens.js";
import { PAD_X, S, badge, button, capRows, chip, footnote, header, moreRow, note, row, section, segmented, severityTone, shell, statusDot, toneColor, emptyState } from "./ui/kit.js";

export const RUNS_SHOWN = 10; // T29 (S27): Ejecuciones builds the 10 newest, then `Ver más (n)` (ui/kit.js capRows)
import { AGENTES, agenteOf, launchMessage, tabNameOf, agentPrompt } from "./auditorias/agentes.js";
import { runsFile, parseRuns, startRecord, linkRecord, endRecord, appendRecord, newRunId, findNewTab, runState, elapsedOf, formatElapsed, reportOf } from "./auditorias/ejecuciones.js";
import { agentRequest, resolveLocalAppData } from "./auditorias/launch.js";
import { loadReports, pendingCount, AUDIT_DIR } from "./auditorias/carga.js";
import { SEVERITY_LABEL } from "./auditorias/parser.js";
import { scopeOptions, selectionOf, auditorPrompt, revisorPrompt, reportToReview, correctionPrompt } from "./auditorias/prompts.js";
import { buildTree, reportSummary, resultLine, hhmm, MAX_CORRECTIONS } from "./auditorias/arbol.js";

export const AUDITORIAS_TITLE = "Auditorías";
export const SELECTION_KEY = "es-inspector.seleccion";
export const STALE_MS = 120000;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";

// The runs file: the host's compare-and-swap text read / write (`fs/promises` has no appendFile).
const runsIo = {
  read: async (p) => { try { return (await readTextFile(p)) ?? null; } catch { return null; } },
  write: (p, text, expected) => writeTextFile(p, text, expected),
  mkdirp: (p) => fs.mkdir(p, { recursive: true }),
};
const LINK_TRIES = 12; // the new tab shows within a few hundred ms; give it ~7 s
const LINK_EVERY_MS = 600;
const NEW_TAB_GRACE_MS = 20000; // a run whose tab was not found yet is still opening for this long
const TICK_MS = 5000;
const CLOSED_CONFIRM_MS = 3000;

const io = {
  list: async (p) => { try { return (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() })); } catch { return null; } },
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  stat: async (p) => { try { const s = await fs.stat(p); return { mtimeMs: s.mtimeMs ?? s.mtime?.getTime?.() ?? null }; } catch { return null; } },
};

// T10: a repo kept as `main/`, `QA/`… worktrees under one folder has its reports in the worktrees, not in the folder itself: the immediate subfolders
// that have `agentes/auditorias/` are read as repos too (bounded: MAX_SUBDIRS; never inside .git / node_modules; one directory listing each).
const MAX_SUBDIRS = 12;
export async function withWorktrees(repos, fsio = io) {
  const out = [...repos];
  const seen = new Set(repos.map((r) => fwd(r.root).toLowerCase()));
  for (const repo of repos) {
    const entries = (await fsio.list(fwd(repo.root))) ?? [];
    const dirs = entries.filter((e) => e.dir && !e.name.startsWith(".") && e.name !== "node_modules").slice(0, MAX_SUBDIRS);
    for (const d of dirs) {
      const root = `${fwd(repo.root)}/${d.name}`;
      if (seen.has(root.toLowerCase())) continue;
      if ((await fsio.list(`${root}/${AUDIT_DIR}`)) === null) continue;
      seen.add(root.toLowerCase());
      out.push({ root, name: d.name });
    }
  }
  return out;
}

export class AuditoriasTab {
  constructor(host = {}) {
    this.host = host;
    this.data = { reports: [], folders: [], errors: [], truncated: false };
    this.repos = [];
    this.projectName = "";
    this.branch = "";
    this.loadedRoot = null;
    this.loadedAt = 0;
    this.loading = false;
    this.gen = 0;
    this.scopeId = "project";
    this.scopeOpen = false;
    this.evOpen = new Set(); // keys of the runs whose `eventos` line is unfolded
    this.moreRuns = new Set(); // T29: the agents whose Ejecuciones show every run, not just RUNS_SHOWN
    this.agentSel = null; // the selected sub-tab (null: the one kept for the project)
    this.toast = "";
    this.toastTone = "muted";
    this.runs = []; // EJECUCIONES: parseRuns() of the project's JSONL (newest first)
    this.view = "ejecuciones"; // sq: the two sibling sections below the action row: ejecuciones | correcciones
    this.local = new Map(); // id -> the run launched from this window (kept up to date; wins over a re-read)
    this.seen = new Set(); // run ids this window saw working
    this.ended = new Set(); // run ids whose `end` line was queued
    this.missing = new Map(); // run id -> since when its tab was not found (a closed tab is confirmed after CLOSED_CONFIRM_MS)
    this.linked = new Set(); // run ids whose session id was queued
    this.launching = false;
    this.ticking = false;
    this.revisorTarget = null; // path of the report the Revisor takes (null: the newest with pending IDs)
    this.targetOpen = false;
    this.chain = Promise.resolve();
  }

  get root() { const r = typeof this.host.root === "function" ? this.host.root() : this.host.root; return typeof r === "string" ? r : ""; }

  // The strip's badge: reports with pending findings.
  count() { return pendingCount(this.data.reports); }

  selection() {
    try { return selectionOf((this.host.shared ?? hostShared)?.(SELECTION_KEY)); } catch { return null; }
  }

  scopes() { return scopeOptions({ projectName: this.projectName, repos: this.repos, selection: this.selection(), branch: this.branch }); }

  // The chosen scope; one that stopped being available (the worker was deselected) falls back to the whole project.
  scope() {
    const all = this.scopes();
    const hit = all.find((s) => s.id === this.scopeId && !s.disabled);
    return hit ?? all[0];
  }

  // ---- loading ----

  sync(cx) {
    const root = this.root;
    if (root !== this.loadedRoot) { this.reset(); this.loadedRoot = root; if (root) this.load(cx); return; }
    if (root && !this.loading && Date.now() - this.loadedAt > STALE_MS) this.load(cx);
  }

  reset() {
    this.gen++;
    this.data = { reports: [], folders: [], errors: [], truncated: false };
    this.repos = [];
    this.projectName = "";
    this.branch = "";
    this.loadedAt = 0;
    this.loading = false;
    this.evOpen = new Set();
    this.agentSel = null;
    this.scopeId = "project";
    this.runs = [];
    this.local = new Map();
    this.seen = new Set();
    this.ended = new Set();
    this.missing = new Map();
    this.linked = new Set();
    this.revisorTarget = null;
    this.targetOpen = false;
    this.scopeOpen = false;
  }

  load(cx) {
    const gen = this.gen;
    const root = this.root;
    const base = this.baseDir();
    this.loading = true;
    this.loadedAt = Date.now();
    cx.spawn(async (cx2) => {
      let next = null;
      try {
        const grupo = await resolveProyecto({ root, io, slugOf });
        const repos = await withWorktrees(grupo.repos.filter((r) => r.exists).map((r) => ({ root: r.root, name: r.name })));
        const [data, branch, runs] = await Promise.all([loadReports({ repos, io }), this.readBranch(repos[0]?.root), this.readRuns(base, root)]);
        next = { repos, projectName: grupo.nombre || leafOf(root), branch, data, runs };
      } catch (e) {
        next = { repos: [{ root, name: leafOf(root) }], projectName: leafOf(root), branch: "", data: { reports: [], folders: [], errors: [String(e?.message ?? e)], truncated: false }, runs: [] };
      }
      if (gen !== this.gen) return;
      this.runs = this.mergeLocal(next.runs);
      this.repos = next.repos;
      this.projectName = next.projectName;
      this.branch = next.branch;
      this.data = next.data;
      this.loading = false;
      this.loadedAt = Date.now();
      cx2.notify();
    });
  }

  // The Herdr home (where flujo/auditorias/ lives); "" when the host gives none.
  baseDir() {
    try { return fwd(typeof this.host.appHome === "function" ? this.host.appHome() : appHome()); } catch { return ""; }
  }

  runsIo() { return this.host.runsIo ?? runsIo; }

  async readRuns(base, root) {
    if (!base || !root) return [];
    try { return parseRuns(await this.runsIo().read(runsFile(base, slugOf(root)))); } catch { return []; }
  }

  // The runs read from the file, with the ones launched from this window (their live fields are newer than the file).
  mergeLocal(loaded) {
    const ids = new Set(loaded.map((r) => r.id));
    const merged = loaded.map((r) => this.local.get(r.id) ?? r);
    for (const [id, r] of this.local) if (!ids.has(id)) merged.push(r);
    return merged.sort((a, b) => b.startedAt - a.startedAt);
  }

  // Appends one line to the project's runs file, one at a time (a compare-and-swap rewrite: two at once would collide).
  enqueue(record, cx) {
    const base = this.baseDir();
    const root = this.root;
    if (!base || !root) return;
    const file = runsFile(base, slugOf(root));
    const io2 = this.runsIo();
    cx.spawn(async () => {
      this.chain = this.chain.then(() => appendRecord(io2, file, record)).catch(() => {});
      await this.chain;
    });
  }

  async readBranch(cwd) {
    if (!cwd) return "";
    try {
      const r = await exec("git", ["--no-optional-locks", "rev-parse", "--abbrev-ref", "HEAD"], { cwd });
      const b = r?.code === 0 ? String(r.stdout ?? "").trim() : "";
      return b && b !== "HEAD" ? b : "";
    } catch { return ""; }
  }

  // ---- actions (called by the buttons; tests call them directly) ----

  flash(text, cx, tone = "ok") {
    this.toast = text;
    this.toastTone = tone;
    cx.notify();
    try { cx.timer.after(TOAST_MS.short, (cx2) => { if (this.toast === text) this.toast = ""; cx2.notify(); }); } catch { /* no timer */ }
  }

  pickScope(id, cx) {
    const s = this.scopes().find((o) => o.id === id);
    if (!s || s.disabled) return;
    this.scopeId = id;
    this.scopeOpen = false;
    cx.notify();
  }

  toggleScope(cx) { this.scopeOpen = !this.scopeOpen; cx.notify(); }

  // T16b: the selected sub-tab (Auditor · Revisor · Tester), remembered per project (localStorage; memory when there is none).
  agentStoreKey() { return `es-inspector.auditorias.agente.${slugOf(this.root)}`; }

  get agentId() {
    if (this.agentSel) return this.agentSel;
    let saved = "";
    try { saved = localStorage.getItem(this.agentStoreKey()) || ""; } catch { saved = ""; }
    return agenteOf(saved) ? saved : AGENTES[0].id;
  }

  selectAgent(id, cx) {
    if (!agenteOf(id)) return;
    this.agentSel = id;
    this.targetOpen = false;
    this.scopeOpen = false;
    try { localStorage.setItem(this.agentStoreKey(), id); } catch { /* kept in memory */ }
    cx.notify();
  }

  // The `eventos` line of a run folds / unfolds.
  toggleEvents(id, cx) {
    if (this.evOpen.has(id)) this.evOpen.delete(id); else this.evOpen.add(id);
    cx.notify();
  }

  // `Copiar` of a pending correction: asks a session to fix that finding (prompts.correctionPrompt).
  copyCorrection(entry, cx) {
    const f = entry.finding;
    const severity = f.severity === "other" ? f.severityText : SEVERITY_LABEL[f.severity];
    this.copy(correctionPrompt({ finding: { id: f.id, title: f.title, severity }, report: entry.report }), `Prompt de corrección de ${f.id} copiado. Pégalo en tu sesión de Gentle Shell.`, cx);
  }

  copy(text, doneText, cx) {
    try { cx.write_to_clipboard(text); } catch (e) { this.flash(`No se pudo copiar: ${String(e?.message ?? e)}`, cx, "err"); return false; }
    this.flash(doneText, cx);
    return true;
  }

  copyAudit(cx) {
    const scope = this.scope();
    this.copy(auditorPrompt(scope), `Prompt del auditor copiado (${scope.label}). Pégalo en tu terminal de Gentle Shell.`, cx);
  }

  copyReview(cx) {
    const report = reportToReview(this.data.reports);
    this.copy(revisorPrompt({ scope: this.scope(), report }), `Prompt del revisor copiado${report ? ` (${report.file})` : ""}. Pégalo en tu terminal de Gentle Shell.`, cx);
  }

  copyReportPrompt(report, cx) {
    this.copy(revisorPrompt({ report }), `Prompt del revisor copiado (${report.file}). Pégalo en tu terminal de Gentle Shell.`, cx);
  }

  // ---- agents: Lanzar / Copiar prompt ----

  // The report the Revisor takes: the one picked, else the newest with pending IDs (else the newest). null without reports.
  revisorReport() {
    const list = this.data.reports;
    return list.find((r) => r.path === this.revisorTarget) ?? reportToReview(list);
  }

  pickTarget(path, cx) { this.revisorTarget = path; this.targetOpen = false; cx.notify(); }

  toggleTarget(cx) { this.targetOpen = !this.targetOpen; cx.notify(); }

  // `Copiar prompt` of a card: the same text Lanzar sends, for a session that already exists.
  copyAgent(id, cx) {
    const agent = agenteOf(id);
    const report = id === "revisor" ? this.revisorReport() : null;
    if (id === "revisor" && !report) { this.flash("No hay reportes que revisar: lanza antes el Auditor o el Tester.", cx, "err"); return; }
    const scope = this.scope();
    this.copy(agentPrompt(id, { scope, report }), `Prompt del ${agent.label.toLowerCase()} copiado (${report ? report.file : scope.label}). Pégalo en tu terminal de Gentle Shell.`, cx);
  }

  // `Lanzar`: a NEW Gentle Shell tab in the project folder, named `<Agente> · <Proyecto>`, whose first message is the skill prompt + scope. The run is
  // recorded (EJECUCIONES) once the tab was asked for. With .herdr-dryrun in the project folder nothing real starts (see the header).
  launchAgent(id, cx) {
    const agent = agenteOf(id);
    const root = this.root;
    if (!agent || this.launching) return;
    if (!root) { this.flash("Sin proyecto: enfoca una terminal de la carpeta del proyecto.", cx, "err"); return; }
    const scope = this.scope();
    const report = id === "revisor" ? this.revisorReport() : null;
    if (id === "revisor" && !report) { this.flash("No hay reportes que revisar: lanza antes el Auditor o el Tester.", cx, "err"); return; }
    const name = tabNameOf(id, this.projectName || leafOf(root));
    const message = launchMessage(id, { scope, report });
    const before = new Set(this.world().tabs.keys());
    let platform = "";
    let homeDir = "";
    try { platform = hostWindow()?.platform ?? ""; homeDir = String(hostHome()); } catch { /* resolved below without them */ }
    this.launching = true;
    cx.notify();
    cx.spawn(async (cx2) => {
      try {
        const dryText = await this.runsIo().read(`${root}/.herdr-dryrun`);
        const dry = dryText !== null && dryText !== undefined;
        const dryEntry = dry ? String(dryText).split(/\r?\n/)[0].trim() : "";
        this.localAppData ??= await resolveLocalAppData({ exec, home: homeDir, platform });
        const req = dry && !dryEntry
          ? { name, folder: root, argv: ["powershell.exe", "-NoProfile", "-NoExit", "-Command", `Write-Host 'DRY-RUN ${agent.label}: no se lanzó Gentle Shell'`] }
          : agentRequest({ name, message, platform, localAppData: this.localAppData, home: homeDir, project: root, entry: dryEntry });
        run("tab.new", req);
        const rec = startRecord({ id: newRunId(), agent: id, scope, root, name, target: report?.path ?? null, dry });
        const started = parseRuns(JSON.stringify(rec))[0];
        this.local.set(started.id, started);
        this.runs = this.mergeLocal(this.runs);
        this.enqueue(rec, cx2);
        this.pollTab(started, before, name, 0, cx2);
        this.flash(`${dry ? "Prueba sin lanzar: " : ""}${name} abierto en una pestaña nueva`, cx2);
      } catch (e) {
        this.flash(`No se pudo lanzar: ${String(e?.message ?? e)}`, cx2, "err");
      }
      this.launching = false;
      cx2.notify();
    });
  }

  // Finds the tab the launch opened (a few polls: the host shows it a moment after `tab.new`) and links the run to it.
  pollTab(started, before, name, tries, cx) {
    cx.timer.after(LINK_EVERY_MS, (cx2) => {
      const w = this.world();
      const hit = findNewTab(before, [...w.tabs.values()], name);
      if (!hit) { if (tries < LINK_TRIES) this.pollTab(started, before, name, tries + 1, cx2); return; }
      started.tabId = hit.id;
      const a = w.agents.find((x) => x.tab === hit.id);
      started.terminal = a?.address ?? w.panes.find((p) => p.tab === hit.id && p.terminal)?.terminal ?? null;
      this.enqueue(linkRecord({ id: started.id, tabId: hit.id, terminal: started.terminal }), cx2);
      cx2.notify();
    });
  }

  // A click on a run: show its tab (a closed one only says so).
  focusRun(v, cx) {
    if (!v.run.tabId || v.state === "cerrada") { this.flash("La pestaña de esta ejecución ya se cerró.", cx, "muted"); return; }
    try { run("tab.select", { id: v.run.tabId }); } catch (e) { this.flash(`No se pudo mostrar la pestaña: ${String(e?.message ?? e)}`, cx, "err"); }
  }

  // ---- live state of the runs ----

  // What the host shows now (read in a render or a timer, never after an await).
  world() {
    try {
      const tabs = new Map();
      for (const sp of spaces() ?? []) for (const t of sp.tabs ?? []) tabs.set(t.id, t);
      return { tabs, agents: agents() ?? [], terms: terminals() ?? [], panes: panes() ?? [] };
    } catch { return { tabs: new Map(), agents: [], terms: [], panes: [] }; }
  }

  // One run -> { run, state, elapsed, report, sessionId }. Queues the lines a change deserves: its session id once known, its end once seen.
  viewRun(r, w, now, cx) {
    const ready = w.tabs.size > 0;
    const tabOpen = r.tabId ? (ready ? w.tabs.has(r.tabId) : true) : now - r.startedAt < NEW_TAB_GRACE_MS;
    const a = r.tabId ? w.agents.find((x) => x.tab === r.tabId) : null;
    const term = a ? w.terms.find((t) => t.address === a.address) : null;
    let feed = null;
    try { feed = term && this.host.source?.of ? this.host.source.of(term) : null; } catch { feed = null; }
    const live = feed ? liveState(feed) : null;
    const status = live && (live.status === "blocked" || live.status === "working") ? live.status : a?.status ?? null;
    const busy = Boolean(live && (live.status === "waiting" || live.agents > 0 || live.jobs > 0));
    if (status === "working" || busy) this.seen.add(r.id);
    const report = reportOf(r, this.data.reports, this.runs);
    const state = runState({ run: r, now, tabOpen, status, busy, seenWorking: this.seen.has(r.id), hasReport: Boolean(report) });
    const sid = feed?.identity?.sessionId;
    if (sid && !r.sessionId && !this.linked.has(r.id)) {
      this.linked.add(r.id);
      r.sessionId = sid;
      this.enqueue(linkRecord({ id: r.id, tabId: r.tabId ?? "", terminal: r.terminal, sessionId: sid }), cx);
    }
    if (state === "cerrada") { if (!this.missing.has(r.id)) this.missing.set(r.id, now); } else this.missing.delete(r.id);
    const closedFor = state === "cerrada" ? now - (this.missing.get(r.id) ?? now) : 0; // a tab missing for an instant (the host re-reading its spaces) is not closed
    if (ready && !r.end && !this.ended.has(r.id) && (state === "terminada" || (state === "cerrada" && closedFor >= CLOSED_CONFIRM_MS))) {
      this.ended.add(r.id);
      r.end = { at: now, state };
      this.enqueue(endRecord({ id: r.id, state, now }), cx);
    }
    return { run: r, state, elapsed: elapsedOf({ run: r, state, now, report }), report, sessionId: r.sessionId ?? sid ?? null };
  }

  // The elapsed time moves: redraw every few seconds while something runs (only a rendered tab asks again).
  arm(cx, views) {
    if (this.ticking || !views.some((v) => v.state === "en curso" || v.state === "esperando")) return;
    this.ticking = true;
    try { cx.timer.after(TICK_MS, (cx2) => { this.ticking = false; cx2.notify(); }); } catch { this.ticking = false; }
  }

  // The report in a Herdr window (abrir.js: the Markdown viewer in a terminal peek, like Servidores «Ver»); never another program. If it cannot start, the path is copied.
  openReport(report, cx) {
    if (typeof this.host.openFile === "function") { this.host.openFile(report.path, cx); return; }
    this.flash(`Abriendo ${report.file}…`, cx, "muted");
    openDocument(report.path, cx, {
      host: { exec, hc, run, appHome },
      onDone: (r, cx2) => {
        if (r.ok) { this.flash(`Abierto ${report.file}`, cx2); return; }
        try { cx2.write_to_clipboard(report.path); } catch { /* no clipboard */ }
        this.flash(`No se pudo abrir ${report.file} (${r.error}). Copié la ruta.`, cx2, "err");
      },
    });
  }

  // ---- drawing ----

  tone(c, name) { return { ok: c.ok, warn: c.warn, err: c.err, info: c.info, muted: c.muted, faint: c.faint }[name] ?? c.muted; }

  dotTone(status) { return status === "pending" ? "warn" : status === "closed" ? "ok" : "faint"; }

  sevTone(c, severity) { return toneColor(c, severityTone(severity)); }

  estadoTone(c, kind) { return kind === "closed" ? c.ok : kind === "reopened" ? c.err : c.warn; }

  note(c, text, tone) { return note(c, text, { tone: tone ?? null }); }

  // The scope chip: crimson for a feature branch / PR / task (`feat/T18`, `PR #14`, `T18`), neutral for the rest (`main`, `QA`, `HEAD`).
  scopeVariant(text) { return /[/#]|^T\d|^PR\b/i.test(String(text ?? "")) ? "accent" : "neutral"; }

  chip(c, text, color, id) { return chip(c, text, { id, max: 130, tip: text, variant: color === c.faint ? "quiet" : this.scopeVariant(text) }); }

  scopeBar(c) {
    const scope = this.scope();
    const trigger = h_flex().id("au-scope").flex_1().min_w(0).gap(6).items_center().px(S.btnPx).h(S.btnH).rounded(0).border(1).border_color(this.scopeOpen ? c.accent : c.lineStrong).cursor_pointer()
      .hover((s) => s.border_color(c.accent)).tooltip("Qué se audita o revisa")
      .on_click((_e, cx) => this.toggleScope(cx))
      .child(div().flex_1().min_w(0).truncate().text_size(13).line_height("18px").text_color(c.text).child(`Alcance: ${scope.label}`))
      .child(div().flex_none().text_size(11).text_color(c.muted).child("▾"));
    return trigger;
  }

  // The Revisor's target: `Reporte: <file> ▾` and its menu (pending reports first, newest first).
  targetBar(c) {
    const cur = this.revisorReport();
    const label = cur ? cur.file : "sin reportes";
    return h_flex().id("au-target").flex_none().min_w(0).gap(6).items_center().h(S.btnH + 2).px(S.btnPx).rounded(0).border(1).border_color(this.targetOpen ? c.accent : c.lineStrong).cursor_pointer()
      .hover((s) => s.border_color(c.accent)).tooltip("Qué informe verifica el Revisor (por defecto, el más reciente con IDs pendientes)")
      .on_click((_e, cx) => this.toggleTarget(cx))
      .child(div().flex_none().text_size(12).text_color(c.muted).child("Reporte:"))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(cur ? c.text : c.faint).child(label))
      .child(div().flex_none().text_size(11).text_color(c.muted).child("▾"));
  }

  targetMenu(c) {
    const cur = this.revisorReport()?.path;
    const list = [...this.data.reports].sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending")).slice(0, 8);
    return v_flex().id("au-target-menu").flex_none().min_w(0).p(4).rounded(0).border(1).border_color(c.lineStrong).bg(c.raised)
      .when(!list.length, (el) => el.child(div().px(10).py(6).text_size(12).text_color(c.faint).child("Todavía no hay reportes en agentes/auditorias/")))
      .children(list.map((r, i) => h_flex().id(`au-to-${i}`).flex_none().min_w(0).h(30).gap(8).items_center().px(10).rounded(0).cursor_pointer()
        .hover((x) => x.bg(c.surface)).on_click((_e, cx) => this.pickTarget(r.path, cx)).tooltip(r.path)
        .child(div().flex_none().w(12).text_size(12).text_color(c.accent).child(r.path === cur ? "✓" : ""))
        .child(statusDot(c, this.dotTone(r.status)))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).text_color(c.text).child(r.file))
        .child(div().flex_none().text_size(11).text_color(c.muted).child(reportSummary(r, "auditor").split(" · ").pop()))));
  }

  stateTone(state) { return state === "en curso" ? "accent" : state === "esperando" ? "warn" : state === "terminada" ? "ok" : "faint"; }

  // ---- T16b: sub-tabs, the action row, the EJECUCIONES tree, CORRECCIONES PENDIENTES ----

  // `Auditor 2 · Revisor 1 · Tester 0` (counts = the runs and reports of each agent); the choice is kept per project.
  subTabs(c, trees) {
    const tabs = AGENTES.map((a) => ({ id: a.id, label: `${a.label} ${trees[a.id].items.length}`, tip: a.desc }));
    return h_flex().id("au-subtabs").flex_none().min_w(0).px(PAD_X).pt(10).pb(8)
      .child(segmented(c, "au-sub", tabs, this.agentId, (id, _e, cx) => this.selectAgent(id, cx)));
  }

  // One row of actions for the selected agent: `Alcance ▾` (+ `Reporte ▾` for the Revisor), `▷` Lanzar (primary), `Copiar`.
  actionRow(c) {
    const a = agenteOf(this.agentId);
    return h_flex().id("au-actions").flex_none().min_w(0).px(PAD_X).pb(8).gap(8).items_center()
      .child(this.scopeBar(c))
      .when(a.id === "revisor", (el) => el.child(this.targetBar(c)))
      .child(button(c, `au-launch-${a.id}`, "▷", { variant: "primary", disabled: this.launching, tip: `Lanzar: ${a.desc} Abre una sesión nueva de Gentle Shell en la carpeta del proyecto con la skill ${a.skill} y el alcance elegido.`, onClick: (_e, cx) => this.launchAgent(a.id, cx) }))
      .child(button(c, `au-copy-${a.id}`, "Copiar", { tip: "Copia el mismo prompt para pegarlo en una sesión que ya tengas abierta", onClick: (_e, cx) => this.copyAgent(a.id, cx) }));
  }

  // A child row of the tree: `└` + a small label, then the content.
  child(c, id, label, { onClick = null, tip = null } = {}) {
    return row(c, id, { h: 30, px: PAD_X, pl: PAD_X + 24, tip, onClick })
      .child(div().flex_none().w(12).text_size(12).text_color(c.faint).child("└"))
      .child(div().flex_none().w(58).font_family(c.mono).font_weight(600).text_size(S.small).text_color(c.faint).child(label));
  }

  // One run of the tree: `n` dot · report / agent · scope chip · state · age, then reporte → VAL → eventos.
  itemView(c, entry, n, agent, now) {
    const v = entry.view;
    const r = entry.run;
    const rep = entry.report;
    const tone = v ? this.stateTone(v.state) : "faint";
    const id = `au-it-${n}`;
    const title = rep ? rep.file : agenteOf(agent)?.label ?? agent;
    const scopeText = r ? r.scope.label || "—" : rep?.scope || "";
    const tip = v ? `${r.name} · ${ago(r.startedAt, now)}${v.sessionId ? ` · sesión ${String(v.sessionId).slice(0, 8)}` : ""} · ${v.state === "cerrada" ? "pestaña cerrada" : "clic: mostrar su pestaña"}` : `${rep?.path ?? ""} · informe sin lanzamiento registrado`;
    const head = row(c, `${id}-run`, { h: S.rowH, px: PAD_X, tip, onClick: v ? (_e, cx) => this.focusRun(v, cx) : null })
      .child(div().flex_none().w(18).font_family(c.mono).text_size(S.small).text_color(c.faint).child(String(n)))
      .child(statusDot(c, tone, { ring: !v || v.state === "cerrada" }))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(S.mono).text_color(c.text).child(title))
      .when(Boolean(scopeText), (el) => el.child(this.chip(c, scopeText, c.muted, `${id}-scope`)))
      .when(entry.external, (el) => el.child(chip(c, "externa", { variant: "quiet", id: `${id}-ext`, tip: "Informe sin lanzamiento registrado desde Herdr" })))
      .when(Boolean(r?.dry), (el) => el.child(chip(c, "prueba", { variant: "quiet", tip: "Lanzado en modo prueba (.herdr-dryrun): no es una sesión real" })))
      .when(Boolean(v), (el) => el.child(div().flex_none().text_size(12).text_color(toneColor(c, tone)).child(v.state)))
      .child(div().flex_none().min_w(44).text_right().font_family(c.mono).text_size(S.small).text_color(c.faint).child(v ? (v.elapsed === null ? ago(r.startedAt, now) : formatElapsed(v.elapsed)) : rep?.ageAt ? ago(rep.ageAt, now) : "—"));
    const kids = [head];
    const label = agent === "revisor" ? "validó" : "reporte";
    if (rep) {
      const line = agent === "revisor" ? `${rep.file} · ${reportSummary(rep, "auditor")}` : reportSummary(rep, agent);
      kids.push(this.child(c, `${id}-rep`, label)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(rep.status === "pending" ? c.warn : c.muted).tooltip(`${rep.path}\n${line}`).child(line))
        .child(button(c, `${id}-open`, "Abrir", { small: true, tip: `Abre ${rep.file} en una ventana de Herdr`, onClick: (_e, cx) => this.openReport(rep, cx) })));
    } else if (v) {
      const wait = v.state === "cerrada" ? "Sin reporte en agentes/auditorias/" : agent === "revisor" ? "Elige el reporte (Reporte ▾) y lanza de nuevo" : "Esperando su reporte en agentes/auditorias/";
      kids.push(this.child(c, `${id}-rep`, label).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.faint).child(wait)));
    }
    for (const [k, val] of entry.vals.entries()) {
      const live = val.state === "en curso" || val.state === "esperando";
      const who = val.source === "run" ? `Revisor${val.at ? ` ${hhmm(val.at)}` : ""}` : val.source === "informe" ? val.report.file : "revisión en el reporte";
      const chipId = `${id}-valchip-${k}`;
      kids.push(this.child(c, `${id}-val-${k}`, "VAL", { tip: val.report.path })
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.muted).child(`${who} · ${resultLine(val.result)}`))
        .child(val.validated ? badge(c, "VALIDADO", { tone: "ok", id: chipId }) : live ? badge(c, val.state, { tone: "accent", id: chipId }) : badge(c, "PENDIENTE", { tone: "warn", id: chipId })));
    }
    if (!entry.vals.length && rep && agent !== "revisor" && rep.status === "pending") {
      kids.push(this.child(c, `${id}-val-none`, "VAL").child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.faint).child("sin validar: lanza al Revisor sobre este reporte")).child(badge(c, "PENDIENTE", { tone: "warn", id: `${id}-valchip` })));
    }
    if (entry.events.length) {
      const open = this.evOpen.has(entry.key);
      kids.push(this.child(c, `${id}-ev`, "eventos", { onClick: (_e, cx) => this.toggleEvents(entry.key, cx), tip: open ? "Plegar eventos" : "Ver los eventos de esta ejecución" })
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.small).text_color(c.faint).child(open ? "▾" : `▸ ${entry.events.length}`)));
      if (open) {
        kids.push(v_flex().id(`${id}-evl`).flex_none().min_w(0).pl(PAD_X + 24 + 12 + 8 + 58 + 8).pr(PAD_X).pb(6).gap(2)
          .children(entry.events.map((e, k) => h_flex().id(`${id}-e${k}`).flex_none().gap(8).items_center()
            .child(div().flex_none().w(110).font_family(c.mono).text_size(12).text_color(c.muted).child(e.label))
            .child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.faint).child(e.live ? "ahora" : e.at ? hhmm(e.at) : "—")))));
      }
    }
    return v_flex().id(id).flex_none().min_w(0).border_b(1).border_color(c.line).pb(4).children(kids);
  }

  // CORRECCIONES PENDIENTES: numbered open findings of this agent's reports: ID · title · severity · source report · Copiar.
  correctionRow(c, entry, n) {
    const f = entry.finding;
    const sev = f.severity === "other" ? f.severityText || "—" : SEVERITY_LABEL[f.severity];
    return row(c, `au-co-${n}`, { h: S.rowH, px: PAD_X, border: true, tip: `${f.id} · ${f.title}\n${entry.report.path}` })
      .child(div().flex_none().w(18).font_family(c.mono).text_size(S.small).text_color(c.faint).child(String(n)))
      .child(div().flex_none().w(40).font_family(c.mono).font_weight(600).text_size(S.mono).text_color(entry.reopened ? c.err : c.text).child(f.id))
      .child(div().flex_1().min_w(0).truncate().text_size(S.body).text_color(c.text).child(f.title))
      .when(entry.reopened, (el) => el.child(chip(c, "REABIERTO", { variant: "err", id: `au-co-re-${n}` })))
      .child(div().flex_none().w(54).text_size(12).font_weight(600).text_color(this.sevTone(c, f.severity)).child(sev))
      .child(div().flex_none().max_w(150).truncate().font_family(c.mono).text_size(S.small).text_color(c.faint).child(entry.report.file))
      .child(button(c, `au-co-copy-${n}`, "Copiar", { small: true, tip: `Copia el prompt para corregir ${f.id}`, onClick: (_e, cx) => this.copyCorrection(entry, cx) }));
  }

  scopeMenu(c) {
    const cur = this.scope().id;
    return v_flex().id("au-scope-menu").flex_none().min_w(0).mx(PAD_X).mb(8).p(4).rounded(0).border(1).border_color(c.lineStrong).bg(c.raised)
      .children(this.scopes().map((s, i) => h_flex().id(`au-so-${i}`).flex_none().min_w(0).h(32).gap(8).items_center().px(10).rounded(0)
        .when(!s.disabled, (el) => el.cursor_pointer().hover((x) => x.bg(c.surface)).on_click((_e, cx) => this.pickScope(s.id, cx)))
        .tooltip(s.disabled ? s.hint : s.text)
        .child(div().flex_none().w(12).text_size(12).text_color(c.accent).child(s.id === cur ? "✓" : ""))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(s.disabled ? c.faint : c.text).child(s.label))
        .when(Boolean(s.disabled), (el) => el.child(div().flex_none().text_size(11).text_color(c.faint).child(s.hint)))));
  }

  render(cx) {
    this.sync(cx);
    const c = tokens();
    const now = Date.now();
    const root = this.root;
    const head = header(c, "au-head", root ? `${AUDITORIAS_TITLE} · ${this.projectName || leafOf(root)}` : AUDITORIAS_TITLE, { tip: "Vuelve a leer los reportes", tipTitle: root,
      onRefresh: (_e, cx2) => { this.reset(); this.loadedRoot = this.root; this.load(cx2); cx2.notify(); } });
    if (!root) {
      return shell(c, "auditorias-panel", [head], [emptyState(c, "aud-noproj", { title: "Sin proyecto", note: "Enfoca una terminal de la carpeta del proyecto para ver sus auditorías." })] /* T41 / S31 */);
    }
    const { reports, folders, errors } = this.data;
    const w = this.world();
    const views = this.runs.map((r) => this.viewRun(r, w, now, cx));
    this.arm(cx, views);
    const trees = Object.fromEntries(AGENTES.map((a) => [a.id, buildTree({ agent: a.id, views, reports })]));
    const agent = this.agentId;
    const tree = trees[agent];
    const body = [];
    body.push(this.subTabs(c, trees));
    body.push(this.actionRow(c));
    if (this.scopeOpen) body.push(this.scopeMenu(c));
    if (agent === "revisor" && this.targetOpen) body.push(v_flex().flex_none().min_w(0).px(PAD_X).pb(8).child(this.targetMenu(c)));
    // sq: Ejecuciones and Correcciones are sibling sections at the same level: `Ejecuciones n | Correcciones n` (segmented), one body at a time.
    const view = this.view === "correcciones" ? "correcciones" : "ejecuciones";
    body.push(h_flex().id("au-views").flex_none().min_w(0).px(PAD_X).pb(6).gap(10).items_center()
      .child(segmented(c, "au-view", [
        { id: "ejecuciones", label: `Ejecuciones ${tree.items.length}`, tip: `Las ejecuciones de este agente (${AUDIT_DIR}/)` },
        { id: "correcciones", label: `Correcciones ${tree.corrections.length}`, tip: "Los hallazgos abiertos de sus reportes" },
      ], view, (id, _e, cx2) => { this.view = id; cx2.notify(); }))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.small).text_color(c.faint).child(view === "ejecuciones" ? `${AUDIT_DIR}/` : "")));
    if (view === "ejecuciones") {
    if (this.loading && !tree.items.length) body.push(this.note(c, "Leyendo reportes…"));
    else if (!tree.items.length) body.push(emptyState(c, "aud-empty", { title: `Aún no hay ejecuciones del ${agenteOf(agent).label}`, note: `Pulsa ▷ para abrir una sesión nueva de Gentle Shell${folders.some((f) => f.exists) ? "" : " (este proyecto aún no tiene agentes/auditorias/)"}.` })); // T41 / S31
    else {
      const all = this.moreRuns.has(agent);
      const cap = capRows(tree.items, { all, max: RUNS_SHOWN });
      body.push(v_flex().id("au-runs").flex_none().min_w(0).border_t(1).border_color(c.line).children(cap.shown.map((entry, i) => this.itemView(c, entry, i + 1, agent, now))));
      if (cap.capped) body.push(moreRow(c, `au-more-${agent}`, { hidden: cap.hidden, all, tip: all ? null : "Lista todas las ejecuciones", onClick: (_e, cx2) => { if (!this.moreRuns.delete(agent)) this.moreRuns.add(agent); cx2.notify(); } }));
    }
    } else {
    const shown = tree.corrections.slice(0, MAX_CORRECTIONS);
    if (!tree.corrections.length) body.push(this.note(c, tree.items.length ? "Sin hallazgos abiertos en los reportes de este agente." : "Aquí aparecen los hallazgos PENDIENTE / REABIERTO de sus reportes."));
    else body.push(v_flex().id("au-corr").flex_none().min_w(0).border_t(1).border_color(c.line).children(shown.map((e, i) => this.correctionRow(c, e, i + 1))));
    if (tree.corrections.length > shown.length) body.push(this.note(c, `+${tree.corrections.length - shown.length} más en los reportes`));
    }
    if (this.data.truncated) body.push(this.note(c, "Mostrando los reportes más recientes"));
    for (const [i, e] of errors.entries()) body.push(div().id(`au-e-${i}`).flex_none().min_w(0).px(PAD_X).py(4).text_size(12).line_height("15px").text_color(c.err).child(e));
    const foot = footnote(c, this.toast || "▷ abre una sesión nueva de Gentle Shell; Copiar solo copia el texto.", { tone: this.toast ? this.toastTone : null });
    return shell(c, "auditorias-panel", [head], body, [foot]);
  }
}
