// es-inspector/workers-tab.js: the Workers tab of the inspector for ONE Gentle Shell session (gentle-unico T10c / S4, S13, S14; mockup «Workers»).
//   header     `Workers · <project>` + ↻
//   JOBS n     the background jobs (id, T# chip, elapsed, progress bar when the feed gives one, else an indeterminate one) and the parallel subagent
//              batches as `worker ×N` with each member's real state (listo / ejecutando / en cola) and `+N más`
//   «Ver salida» (T18 / S19) on every job card: its log (the path is read from the session file, trabajo/salida.js) followed live in a terminal window,
//              or the job's own Herdr terminal when it has one. «Ver todos» in the header (from 2 running jobs / agents) and the command `es-inspector.ver-todos`
//              (T39 / S33): ONE window, an even mosaic of compact cards (dot + name + kind chip + elapsed over the last 8 lines, level colours / tool lines) under
//              `JOBS n · AGENTES m` + ✕; items with no output collapse to one-line rows at the bottom (trabajo/salida.js gridSpec).
//              T42 (S35): now two rows of side-by-side columns under `JOBS n · WORKERS m` + ✕ — one column per job on top, one per worker below (the newest 4
//              of each), each drawn like Gentle Shell's agent viewer (Thinking / Tool · bash · Complete / Output; trabajo/salida.js columnsSpec, columnBlocks).
//              T41 (S31): «Ver salida» opens its own window (label bar + the less terminal); its ✕ kills that terminal, so no less.exe is left behind.
//   AGENTES n  the live subagents: name, branch / worktree chip when its launch prompt names one, T# chip, elapsed, the line of what it does now
//              (`Editando EstimacionController.cs`), `Abrir terminal` and Detener
//   ACTIVIDAD of the session (above FINALIZADOS); no MÉTRICAS and no STATS block: the only statistic is the `cache N%` chip of the header (S16)
//   FINALIZADOS n (folded, last)
//   «Selección sincronizada»: clicking a worker writes shared("es-inspector.seleccion") = { worker, branch, task } (clicking it again clears it);
//   Cambios and Todos filter by it.
// Data (all real, see trabajo/workers.js): the focused session's desktop feed (agents, jobs, stats), the subagents' launch records and session files
// (live.js, through host.live), the session file's tail for ACTIVIDAD (through host.work, trabajo-tab.js) and the metric samples (metricas/bloque.js).
// «Abrir terminal»: Gentle Shell's subagents are not Herdr terminals, so there is nothing for `terminal.peek` to show; the button opens the
// subagent's own live output (its latest tool calls and thought, read from its session file) under its row. A Herdr terminal whose title carries the
// subagent's id, if one exists, is peeked instead.
// Read-only apart from Detener (the owner's `cancel_subagent` / `cancel_job`, as trabajo-tab.js) and the selection record.
//
// host contract (the inspector view, main.js): `feed` (the focused session's snapshot), `live` (LiveAgents), `busy`, `owner(key, kind, args, cx, feed)`,
// `select(tabId, cx)`; optional `work` (the TrabajoTab: project name, ACTIVIDAD, ↻) and `openAgentTerminal(row, cx)` (replaces the inline output).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { agents as herdrAgents, terminals as herdrTerminals, run, hc, exec, readTextFile, openOverlay, setShared, shared } from "herdr";
import * as herdrNs from "herdr"; // closeOverlay is read off the namespace (a host without it only loses the close)
import { peekSpec } from "./trabajo/peek.js";
import { resolveLess, termName, parseAddress } from "./abrir.js"; // «Ver salida»: the terminal window of abrir.js
import { parseJobOutputs, planJobLog, tilePanes, columnsSpec, salidaSpec, cardLines, canVerTodos, PEEK_DELAY_MS, MAX_COLS } from "./trabajo/salida.js"; // T18 / S19, T39 / S33, T42 / S35
import { parseEntries } from "./trabajo/actividad.js";
import { transcriptLines } from "./trabajo/transcript.js";
import { PanelUi, SYM } from "./trabajo/ui.js";
import { tokens } from "./tokens.js";
import { PAD_X, S, footnote, button, card, chip, progress, row, statusDot, tipFor, emptyState } from "./ui/kit.js";
import { MetricasBlock } from "./metricas/bloque.js";
import { buildWorkers, selectionOf, toggleSelection, readSelection, cacheChip, SELECTION_KEY } from "./trabajo/workers.js";
import { NO_TAB_SESSION } from "./snapshot.js";

const leaf = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";
const KINDS = { "en cola": "pending", ejecutando: "active", esperando: "blocked", listo: "done", "falló": "failed" };

let tilesId = null; // T19: the open «Ver todos» overlay id
let salida = null; // T41: the open «Ver salida» window { overlay, terminal } (a new one replaces it and ends its terminal)
const PROBE_BYTES = { job: 16384, agent: 131072 }; // T39: what is read of a source to know whether its card has output

// T41: closes the previous «Ver salida» window and ends the less it started (the terminal is ours: `hc run --bg --rm` in startAndPeek).
export function closeSalida() {
  const prev = salida;
  salida = null;
  if (!prev) return false;
  try { if (prev.overlay) herdrNs.closeOverlay(prev.overlay); } catch { /* already closed */ }
  try { if (prev.terminal) run("terminal.kill", { terminal: prev.terminal }); } catch { /* already gone */ }
  return true;
}

export class WorkersTab extends PanelUi {
  constructor(host = null) {
    super();
    this.host = host;
    this.open = new Set(["jobs", "agentes"]); // the folded-out sections; FINALIZADOS, ACTIVIDAD, STATS and MÉTRICAS start folded
    this.sel = null; // the last selection written (the fallback when shared state is unavailable)
    this.toast = "";
    this.metricas = new MetricasBlock();
  }

  feed() { return this.host?.feed ?? null; }

  // The record Cambios and Todos filter by (shared state), else the one written here.
  selection() {
    let raw;
    try { raw = shared(SELECTION_KEY); } catch { raw = undefined; }
    return raw === undefined ? this.sel : readSelection(raw);
  }

  // What the launch records and session files say about a subagent (live.js through host.live).
  info() {
    const byId = this.host?.live?.byId;
    return (id) => {
      const e = byId?.get?.(id) ?? (this.host?.live?.labels?.get?.(id) ? { meta: this.host.live.labels.get(id) } : null);
      return e?.meta ? { label: e.meta.label ?? "", since: e.meta.since ?? 0, prompt: e.meta.full ?? "", tool: e.view?.tool ?? null, idle: e.view?.idle ?? null, thought: e.view?.thought ?? [] } : null;
    };
  }

  model(now = Date.now()) {
    return buildWorkers({ feed: this.feed(), info: this.info(), now, selection: this.selection() });
  }

  // The strip's counter: running subagents + background jobs.
  count() { return this.model().running; }

  // A click on a worker: write { worker, branch, task } (or clear it when it is the one selected).
  selectWorker(row, cx) {
    const next = toggleSelection(this.selection(), selectionOf(row));
    this.sel = next;
    try { if (JSON.stringify(shared(SELECTION_KEY) ?? null) !== JSON.stringify(next ?? null)) setShared(SELECTION_KEY, next); } catch { /* shared state unavailable */ } // T34: only a real change
    cx?.notify?.();
    return next;
  }

  clearSelection(cx) {
    this.sel = null;
    try { if ((shared(SELECTION_KEY) ?? null) !== null) setShared(SELECTION_KEY, null); } catch { /* shared state unavailable */ } // T34: only a real change
    cx?.notify?.();
  }

  // The Herdr terminal of a worker row, when it has one: a terminal whose name or title carries the worker's id (a background job started in its own terminal).
  herdrTerminalOf(row) {
    const id = String(row?.id ?? "");
    if (!id) return null;
    const has = (t) => [t?.name, t?.title].some((v) => String(v ?? "").includes(id));
    try { return (herdrTerminals() ?? []).find(has)?.address ?? (herdrAgents() ?? []).find(has)?.address ?? null; } catch { return null; }
  }

  // «Abrir terminal» / «Ver» (S18): every one opens the SAME window the servers' «Ver» does. A worker with a Herdr terminal: terminal.peek (the host's own peek:
  // title bar with the name, keep / close, the live terminal). A Gentle Shell subagent has none: a floating window of the same look streams its own session
  // (its prompt, thoughts, tool calls and their output; trabajo/peek.js). Returns "host" | "peek" | "window" | "none".
  openTerminal(row, cx) {
    if (typeof this.host?.openAgentTerminal === "function") { this.host.openAgentTerminal(row, cx); return "host"; }
    const address = this.herdrTerminalOf(row);
    if (address) { try { run("terminal.peek", { terminal: address }); return "peek"; } catch { /* the window below */ } }
    const file = this.host?.live?.byId?.get?.(row.id)?.file ?? null;
    if (!file) {
      if (this.host) this.host.error = "Aún no se encontró la sesión de este subagente: vuelve a pulsar en unos segundos.";
      cx?.notify?.();
      return "none";
    }
    try { openOverlay(peekSpec({ id: row.id, file, title: row.name || "subagente" })); } catch (e) { if (this.host) this.host.error = `No se pudo abrir la ventana: ${String(e?.message ?? e)}`; cx?.notify?.(); return "none"; }
    return "window";
  }

  // ---- the output of jobs (T18 / S19) ----

  // The focused session's file (docs/session-format.md), found once per session by the TrabajoTab's own locator.
  async sessionFile() {
    const id = this.feed()?.identity;
    const work = this.host?.work;
    if (!id || !/^[A-Za-z0-9-]+$/.test(String(id.sessionId ?? "")) || typeof id.agentDir !== "string" || !id.agentDir || typeof work?.locateSession !== "function") return null;
    const agentDir = id.agentDir.replace(/\\/g, "/").replace(/\/+$/, "");
    const key = `${agentDir}|${id.sessionId}`;
    if (this.sess?.key === key && this.sess.file) return this.sess.file;
    const cwd = id.realCwd || id.cwd || this.feed()?.project?.cwd || "";
    const file = await work.locateSession(agentDir, id.sessionId, cwd);
    this.sess = { key, file: file ?? null };
    return file ?? null;
  }

  // jobId -> { path, label, status } for the jobs the session started: the feed has no path, the session file's `gentleJobs` tool details do.
  async jobOutputs() {
    const file = await this.sessionFile();
    if (!file) return new Map();
    let text = null;
    try {
      const r = await exec("grep", ["-o", "gentleJobs.:{[^}]*}", file], { timeout: 15000 });
      if (r && (r.code === 0 || r.code === 1) && typeof r.stdout === "string") text = r.stdout;
    } catch { text = null; }
    if (text === null) {
      try { const whole = await readTextFile(file); text = String(whole ?? "").match(/gentleJobs.:{[^}]*}/g)?.join("\n") ?? ""; } catch { text = ""; }
    }
    return parseJobOutputs(text);
  }

  // abrir.js launch(), plus a wait: the host does not know a terminal started with `hc run --bg` for a moment, and showing it right away answers "no running terminal"
  // (seen live). Starts the plan in a terminal without a pane (`--rm`: removed when it ends) and, PEEK_DELAY_MS later, shows it in its OWN window (T41 / S31,
  // salidaSpec: label bar whose ✕ kills the terminal; the host closes the window when the terminal ends). The host's terminal.peek was used before: closing
  // that peek left `less -R +F` running forever (16+ stale less.exe in `hc ls`). The previous «Ver salida» window is replaced (its terminal ended).
  async startAndPeek(plan, cx2) {
    try {
      const r = await hc(["run", "--bg", "--json", "--no-parent", "--rm", "--name", plan.name, "--cwd", plan.cwd, "--", ...plan.argv]);
      const address = parseAddress(r?.stdout);
      if (r?.code !== 0 || !address) return { ok: false, error: String(r?.stderr || r?.stdout || `código ${r?.code}`).trim().split(/\r?\n/)[0] };
      await new Promise((resolve) => { try { cx2.timer.after(PEEK_DELAY_MS, () => resolve()); } catch { resolve(); } });
      closeSalida();
      let overlay = null;
      try { overlay = openOverlay(salidaSpec({ terminal: address, title: plan.title ?? plan.name, elapsed: plan.elapsed ?? "", file: plan.file ?? "" })) ?? null; }
      catch (e) { try { run("terminal.kill", { terminal: address }); } catch { /* gone */ } throw e; }
      salida = { overlay, terminal: address };
      return { ok: true, address };
    } catch (e) { return { ok: false, error: String(e?.message ?? e).split(/\r?\n/)[0] }; }
  }

  // «Ver salida»: a job with a Herdr terminal -> terminal.peek; else its log in `less -R +F` in the same terminal window as «Abrir terminal» (abrir.js launch).
  // Returns "peek" | "pending" (the window opens when the log is found).
  openJobOutput(row, cx) {
    const address = this.herdrTerminalOf(row);
    if (address) { try { run("terminal.peek", { terminal: address }); return "peek"; } catch { /* the log below */ } }
    const fail = (msg, cx2) => { if (this.host) this.host.error = msg; cx2?.notify?.(); };
    const work = async (cx2) => {
      try {
        const info = (await this.jobOutputs()).get(String(row.id ?? ""));
        if (!info?.path) return fail("No se encontró el registro de este trabajo en la sesión.", cx2);
        try { if (!(typeof fs.exists === "function" ? await fs.exists(info.path) : Boolean(await fs.stat(info.path)))) throw new Error("missing"); } catch { return fail("El registro de este trabajo ya no existe (se borra al cerrar la sesión).", cx2); }
        const less = await resolveLess(exec);
        const r = await this.startAndPeek({ ...planJobLog({ path: info.path, less }), name: termName(row.name || row.id, Date.now()), title: row.name || String(row.id ?? ""), elapsed: row.elapsed ?? "", file: info.path }, cx2);
        if (!r.ok) fail(`No se pudo abrir la salida: ${r.error}`, cx2);
      } catch (e) { fail(`No se pudo abrir la salida: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, cx2); }
    };
    if (typeof cx?.spawn === "function") cx.spawn(work); else work(cx);
    return "pending";
  }

  // T39: the end of a pane's source (a job log / a subagent session file), or null when it cannot be read.
  async probeText(p) {
    const bytes = PROBE_BYTES[p.kind === "job" ? "job" : "agent"];
    try {
      const r = await exec("tail", ["-c", String(bytes), p.file], { timeout: 8000 });
      if (r && r.code === 0 && typeof r.stdout === "string") return r.stdout;
    } catch { /* the whole file below */ }
    try { const whole = await readTextFile(p.file); return whole === null || whole === undefined ? null : String(whole).slice(-bytes); } catch { return null; }
  }

  // T39: whether a pane has something to show in a card (its own Herdr terminal always has).
  async hasOutput(p) {
    if (p.terminal) return true;
    if (!p.file) return false;
    const text = await this.probeText(p);
    if (text === null) return false;
    return (p.kind === "job" ? cardLines({ kind: "job", text }) : cardLines({ kind: "agent", lines: transcriptLines(parseEntries(text)) })).length > 0;
  }

  // «Ver todos» (T42 / S35): ONE window, a row of job columns over a row of worker columns (the newest MAX_COLS of each; the same sources as «Ver salida» /
  // «Abrir terminal»), each in Gentle Shell's terminal style; an item without output is a compact «sin salida» column. Also the command
  // `es-inspector.ver-todos` (opens it without a click; never moves the focus).
  verTodos(cx) {
    const m = this.model();
    const fail = (msg, cx2) => { if (this.host) this.host.error = msg; cx2?.notify?.(); };
    const work = async (cx2) => {
      try {
        const outs = m.jobs.rows.some((r) => r.type === "job") ? await this.jobOutputs() : new Map();
        const tiles = tilePanes(m, {
          logOf: (r) => outs.get(String(r.id ?? ""))?.path ?? null,
          fileOf: (r) => this.host?.live?.byId?.get?.(r.id)?.file ?? null,
          terminalOf: (r) => (r.type === "job" ? this.herdrTerminalOf(r) : null),
          perCol: MAX_COLS, newest: true, // T42: the newest 4 of each kind
        });
        if (!tiles.panes.length) return fail("No hay trabajos ni agentes en curso.", cx2);
        const quiet = [];
        for (const p of tiles.panes) { if (!(await this.hasOutput(p))) quiet.push(p.id); }
        // T19: no window key (it would remember a dropped position): close the previous «Ver todos», open the new one centered
        if (tilesId) { try { herdrNs.closeOverlay(tilesId); } catch { /* already closed */ } }
        tilesId = openOverlay(columnsSpec(tiles, { quiet }));
      } catch (e) { fail(`No se pudo abrir la ventana: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, cx2); }
    };
    if (typeof cx?.spawn === "function") cx.spawn(work); else work(cx);
  }

  // Commands routed by main.js: `es-inspector.ver-todos` (T39) and `es-inspector.workers-ver-todos` open «Ver todos»; nothing else here moves the focus.
  command(name, cx) {
    if (name === "ver-todos") { this.verTodos(cx); return true; }
    return false;
  }

  toggle(id, cx) {
    if (this.open.has(id)) this.open.delete(id); else this.open.add(id);
    cx.notify();
  }

  refresh(cx) {
    this.host?.work?.command?.("refresh", cx);
    cx.notify();
  }

  // ---- drawing ----

  render(cx) {
    const c = tokens();
    const feed = this.feed();
    const project = this.host?.work?.st?.proj?.data?.nombre || leaf(this.host?.work?.root) || "";
    const m = feed ? this.model() : null;
    const head = this.header(c, "wk-head", project ? `Workers · ${project}` : "Workers", { tip: "Vuelve a leer el proyecto y las métricas", onRefresh: (_e, cx2) => this.refresh(cx2), extra: this.headerExtra(c, feed, m, cx) });
    if (!feed) return this.shell(c, "workers-panel", [head], [emptyState(c, "wk-nofeed", { title: NO_TAB_SESSION, note: "Enfoca una pestaña que ejecute gentle-shell para ver sus workers." })]); // T41 / S31: title + note
    const sel = this.selection();
    const body = [];
    if (sel) body.push(this.selectionChip(c, sel));
    // sq: ACTIVIDAD sits above FINALIZADOS; MÉTRICAS is not part of Workers any more.
    body.push(this.jobsSection(c, m, cx), this.agentsSection(c, m, cx), this.activitySection(c, cx), this.finishedSection(c, m, cx));
    const foot = footnote(c, "Selección sincronizada: al elegir un worker se filtran Cambios y Todos.");
    return this.shell(c, "workers-panel", [head], body, [foot]);
  }

  // The cache chip and, from 2 running jobs / agents, «Ver todos» (T18 / S19).
  headerExtra(c, feed, m, cx) {
    const tag = this.cacheTag(c, feed);
    if (!canVerTodos(m)) return tag;
    const all = button(c, "wk-ver-todos", "Ver todos", { small: true, variant: "primary", tip: "Abre una ventana con los trabajos (fila de arriba) y los workers (fila de abajo) en curso, una columna cada uno con su salida al estilo de Gentle Shell; también con el comando es-inspector.ver-todos", onClick: (_e, cx2) => { cx2.stop_propagation(); this.verTodos(cx2); } });
    return h_flex().min_w(0).gap(8).items_center().when(Boolean(tag), (el) => el.child(tag)).child(all);
  }

  selectionChip(c, sel) {
    const label = [sel.worker, sel.task].filter(Boolean).join(" · ");
    return h_flex().id("wk-sel").flex_none().px(PAD_X).pt(10).items_center().gap(8)
      .child(div().text_size(12).text_color(c.muted).child("Filtro:"))
      .child(chip(c, label, { variant: "accent", id: "wk-sel-chip", tip: "Quitar el filtro", onRemove: (_e, cx) => this.clearSelection(cx) }));
  }

  // JOBS n: one card per job (id, T# chip, elapsed, progress) and per parallel batch (`worker ×N` with each member's real state).
  jobsSection(c, m, cx) {
    const open = this.open.has("jobs");
    const rows = m.jobs.rows;
    const head = this.sectionHead(c, "wk-jobs", "JOBS", { open, count: rows.length, summary: rows.length ? "" : "ninguno", onToggle: () => this.toggle("jobs", cx) });
    const kids = open ? rows.map((r, n) => (r.type === "batch" ? this.batchRow(c, r, n) : this.jobRow(c, r, n, cx))) : [];
    return v_flex().id("wk-jobs").flex_none().min_w(0).child(head).when(open && !rows.length, (el) => el.child(emptyState(c, "wk-jobs-empty", { title: "Sin trabajos en segundo plano", note: "Los trabajos que la sesión lance (job_start) aparecen aquí con su salida." }))) // T41 / S31
      .when(open && rows.length > 0, (el) => el.child(v_flex().min_w(0).gap(8).pb(4).children(kids)));
  }

  progressBar(c, p, tip) {
    const none = p === null || p === undefined;
    return progress(c, none ? null : Math.round(p * 100), { tone: "accent", tip: none ? (tip ?? "Sin progreso conocido") : tip });
  }

  jobRow(c, r, n, cx) {
    const stopping = this.host?.busy === `job-${r.id}`;
    return card(c, `wk-job-${n}`, { gap: 8 })
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(statusDot(c, "accent"))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(13).line_height("18px").text_color(c.text).when(tipFor(r.name, 30), (e) => e.tooltip(r.name)).child(r.name))
        .when(Boolean(r.task), (el) => el.child(this.chipTag(c, r.task, { tone: "accent" })))
        .when(Boolean(r.elapsed), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(r.elapsed))))
      .child(h_flex().min_w(0).gap(10).items_center().child(this.progressBar(c, r.progress))
        .when(r.progress !== null, (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(`${Math.round(r.progress * 100)}%`))))
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(button(c, `wk-job-out-${n}`, "Ver salida", { small: true, tip: "Muestra la salida de este trabajo en vivo, en una ventana de terminal (la misma que «Abrir terminal»)", onClick: (_e, cx2) => { cx2.stop_propagation(); this.openJobOutput(r, cx2); } }))
        .when(r.stoppable, (e) => e.child(button(c, `wk-job-stop-${n}`, stopping ? "Deteniendo…" : "Detener", { small: true, variant: "danger", tip: "Detener este trabajo en segundo plano", onClick: () => this.host?.owner?.(`job-${r.id}`, "cancel_job", { id: r.id }, cx, this.feed()) }))));
  }

  // The dot of a batch member by its real state: listo green, ejecutando crimson, esperando amber, falló red, en cola a ring.
  memberDot(c, word) {
    const kind = KINDS[word] ?? "pending";
    return statusDot(c, { done: "ok", active: "accent", blocked: "warn", failed: "err", pending: "muted" }[kind] ?? "muted", { ring: kind === "pending", size: 8 });
  }

  batchRow(c, r, n) {
    return card(c, `wk-batch-${n}`, { gap: 8 })
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(statusDot(c, "accent"))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(S.mono).line_height("18px").text_color(c.text).child(`${r.name} ×${r.n}`))
        .when(Boolean(r.elapsed), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(r.elapsed))))
      .child(h_flex().min_w(0).gap(10).items_center().child(this.progressBar(c, r.progress)).child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(`${r.done}/${r.n}`)))
      .child(v_flex().min_w(0).pt(2).children(r.members.map((x, i) => h_flex().id(`wk-batch-${n}-m${i}`).min_w(0).gap(8).items_center().h(28)
        .child(this.memberDot(c, x.word))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).line_height("18px").text_color(c.text).when(tipFor(x.name, 30), (e) => e.tooltip(x.name)).child(x.name))
        .when(Boolean(x.task), (e) => e.child(this.chipTag(c, x.task, { tone: "accent", tip: `Tarea ${x.task}` })))
        .child(div().flex_none().text_size(12).text_color(this.tone(c, KINDS[x.word] ?? "muted")).child(x.word))))
        .when(r.more > 0, (el) => el.child(div().pt(2).text_size(12).text_color(c.muted).child(`+${r.more} más`))));
  }

  agentsSection(c, m, cx) {
    const open = this.open.has("agentes");
    const a = m.agents;
    const head = this.sectionHead(c, "wk-agentes", "AGENTES", { open, count: a.count, summary: a.count ? "" : "ninguno", onToggle: () => this.toggle("agentes", cx) });
    return v_flex().id("wk-agentes").flex_none().min_w(0).child(head)
      .when(open && !a.count, (el) => el.child(emptyState(c, "wk-ag-empty", { title: "Sin subagentes en curso", note: "Los subagentes que lance la sesión aparecen aquí mientras trabajan." }))) // T41 / S31
      .when(open && a.count > 0, (el) => el.child(v_flex().min_w(0).gap(8).pb(4).children(a.rows.map((r, n) => this.agentCard(c, r, n, cx)))
        .when(a.more > 0, (e) => e.child(div().px(PAD_X).text_size(12).text_color(c.muted).child(`+${a.more} más`)))));
  }

  agentCard(c, r, n, cx) {
    const stopping = this.host?.busy === `agent-${r.id}`;
    return card(c, `wk-ag-${n}`, { accent: r.selected, selected: r.selected, gap: 8 })
      .cursor_pointer().hover((s) => s.border_color(c.accent)).tooltip("Elegir este worker: filtra Cambios y Todos").on_click((_e, cx2) => this.selectWorker(r, cx2))
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(statusDot(c, r.state === "queued" ? "muted" : r.state === "waiting" ? "warn" : "accent", { ring: r.state === "queued" }))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(S.mono).line_height("18px").text_color(c.text).when(tipFor(r.name, 34), (e) => e.tooltip(r.name)).child(r.name))
        .when(Boolean(r.elapsed), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(r.elapsed))))
      .when(Boolean(r.branch) || Boolean(r.task), (el) => el.child(h_flex().min_w(0).gap(6).items_center().flex_wrap()
        .when(Boolean(r.branch), (e) => e.child(this.chipTag(c, r.branch.text, { tip: r.branch.kind === "worktree" ? "worktree" : "rama" })))
        .when(Boolean(r.task), (e) => e.child(this.chipTag(c, r.task, { tone: "accent", tip: `Tarea ${r.task}` })))))
      .when(Boolean(r.action), (el) => el.child(div().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.muted).child(r.action)))
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(button(c, `wk-ag-term-${n}`, "Abrir terminal", { small: true, tip: "Abre su terminal en una ventana: su salida en vivo (prompt, razonamiento, llamadas y resultados)", onClick: (_e, cx2) => { cx2.stop_propagation(); this.openTerminal(r, cx2); } }))
        .when(r.stoppable, (el) => el.child(button(c, `wk-ag-stop-${n}`, stopping ? "Deteniendo…" : "Detener", { small: true, variant: "danger", tip: "Detener este subagente", onClick: (_e, cx2) => { cx2.stop_propagation(); this.host?.owner?.(`agent-${r.id}`, "cancel_subagent", { id: r.id }, cx2, this.feed()); } }))));
  }

  finishedSection(c, m, cx) {
    const open = this.open.has("finalizados");
    const f = m.finished;
    const head = this.sectionHead(c, "wk-fin", "FINALIZADOS", { open, count: f.count, onToggle: () => this.toggle("finalizados", cx) });
    return v_flex().id("wk-fin").flex_none().min_w(0).child(head)
      .when(open, (el) => el.child(v_flex().min_w(0).children(f.rows.map((r, i) => row(c, `wk-fin-${i}`, { border: true })
        .child(div().w(14).flex_none().text_center().font_family(SYM).text_size(13).text_color(r.failed ? c.err : c.ok).child(r.failed ? "✕" : "✓"))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).text_color(c.muted).child(r.name))
        .child(div().flex_none().font_family(c.mono).text_size(12).text_color(r.failed ? c.err : c.faint).child(r.word))))
        .when(f.more > 0, (e) => e.child(div().px(PAD_X).py(6).text_size(12).text_color(c.muted).child(`+${f.more} más`)))
        .when(!f.count, (e) => e.child(emptyState(c, "wk-fin-empty", { title: "Nada terminado todavía", note: "Los trabajos y subagentes que terminen quedan aquí." }))))); // T41 / S31
  }

  // ACTIVIDAD: the session's latest tool calls (the session file, read by the TrabajoTab of the host while this section is open).
  activitySection(c, cx) {
    const open = this.open.has("actividad");
    const work = this.host?.work;
    if (open) { try { work?.syncActivity?.(cx); } catch { /* nothing to read */ } }
    const lines = work?.act?.lines ?? null;
    const head = this.sectionHead(c, "wk-act", "ACTIVIDAD", { open, summary: lines?.[0]?.text ?? "—", onToggle: () => this.toggle("actividad", cx) });
    return v_flex().id("wk-act").flex_none().min_w(0).child(head)
      .when(open, (el) => el.child(v_flex().min_w(0).px(PAD_X).pb(6).children(Array.isArray(lines) && lines.length
        ? lines.map((l, i) => div().id(`wk-act-${i}`).min_w(0).truncate().font_family(c.mono).text_size(13).line_height("22px").text_color(l.state === "running" ? c.text : c.muted).when(tipFor(l.text, 56), (e) => e.tooltip(l.text)).child(l.text))
        : [Array.isArray(lines) ? emptyState(c, "wk-act-empty", { title: "Sin llamadas a herramientas todavía", note: "Cada herramienta que use la sesión aparece aquí.", px: 0 }) : emptyState(c, "wk-act-none", { title: "Actividad no disponible", note: "No se encontró el archivo de sesión.", tone: "warn", px: 0 })]))); // T41 / S31
  }

  // The session's cache hit rate, the one statistic kept (S16): a small chip beside the header's title; nothing when the feed has none.
  cacheTag(c, feed) {
    const text = cacheChip(feed);
    return text ? chip(c, text, { id: "wk-cache", tip: "Porcentaje de tokens leídos de la caché del modelo en esta sesión" }) : null;
  }

  metricsSection(c) {
    const m = this.metricas;
    const head = this.sectionHead(c, "wk-met", "MÉTRICAS", { open: m.open, summary: m.summary(), onToggle: (_e, cx) => m.toggle(cx) });
    return v_flex().id("wk-met").flex_none().min_w(0).pb(12).child(head).when(m.open, (el) => el.child(v_flex().min_w(0).px(PAD_X).pt(4).child(m.body(c))));
  }
}
