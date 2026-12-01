// es-inspector: the right inspector of the chosen design (region 5,
// design/herdr-desktop/01-inspector.html `.inspector` / `.itabs` / `.ipanel`, l.271-279 and the
// panel rules l.191-221): a tab strip (Cambios, Trabajo, Tareas, Cumplimiento, Logs, Proyecto, Notas) over one panel, for the Gentle Shell
// session of the shown Herdr tab (desktop snapshot, docs/desktop-feed.md). T44 (S39): no Sesión tab; the servers of the project live in
// the Logs tab (servers-section.js). RB-12g (S5, design 04-arbol-panel-gentle): the rejected merged Auditor is gone; Trabajo (the work tree of the
// session: orchestrator → subagents → jobs, with the Gentle Shell panel blocks), Tareas (the ODD documents with the live to-dos) and
// Cumplimiento (OpenSpec + ODD + RDD + the Gentle Shell standard + the organisation's local rules, each failing item with its exact
// action to copy) are drawn by trabajo-tab.js. The strip is calm: an inactive tab is its icon with a neutral counter, the active one
// shows its label.
//
// One mod draws the strip and the panels: Herdr 0.1.15 rejects a stack `"header": "tabs"` (L7),
// and a header mod would need its own copy of the snapshot reader anyway. The layout block gives
// the frame (372px, 1px border, radius 10, chrome background).
//
// gentle-unico (S1, S5, S12): one Gentle Shell session per project, so the inspector follows the single focused session of the shown Herdr tab
// (no merged view, no chip filter). Cambios (cambios-tab.js) is by repository / worktree of the project: a directory tree of the changed files,
// a light commit graph with the review marks and «Abrir en lazygit».
//
// Actions (T7, ./actions.js): Stop (subagent) and Cancel (job) ask the session's owners, as the
// desktop RPC does; a change row and the diff button open the es-diff window (herdr-funky-es: no
// button types a command into the TUI); the review consent is answered in the terminal, and
// "Responde en la terminal" focuses it; the RDD row runs
// `gentle-ai review mode enable|disable --scope global` after a confirmation that says it is
// global (every repository), as you would in a shell.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, openOverlay, settings, nextCommand, run, shared, setShared, checking, props } from "herdr";
import * as herdrNs from "herdr"; // closeOverlay is read off the namespace (a host without it only loses the close)
import { tokens } from "./tokens.js";
import { PAD_X, S, keycap, button, emptyState } from "./ui/kit.js";
import { NotasTab } from "./notas-tab.js"; // notas (S14 / L45): Notas is a regular inspector tab again (same kit as the others), the notes logic of flujo-notas
import { FeedSource, FEEDS_DIGEST_KEY } from "./snapshot.js";
import { consumerShowing, INSPECTOR_TAB_KEY, SHOWN_KEY } from "./servers-logic.js"; // T34: a logs consumer showing is part of what the sync pass follows (the publisher's poll exists only then)
import { PROYECTO_KEY } from "./shared.js";
import { singleSession } from "./flow.js"; // the one session of the shown tab, in the shape the work tabs read
import { sendAction, errorText, tuiCommand, showTerminal, confirm, confirmed } from "./actions.js";
import { LiveAgents } from "./live.js"; // herdr-funky-es: extras/inspector/live.js
import { LogsTab } from "./logs-tab.js"; // S23 / C29: the compact log viewer; T10 (S14): it is the Servidores tab
import { ProyectoTab } from "./proyecto-tab.js"; // S16: Proyecto is its own tab again (stack, dependencies, skills per component)
import { CambiosTab } from "./cambios-tab.js"; // gentle-unico T5 (S5): the changes tree by repository, the commit graph, review marks, lazygit
import { TrabajoTab } from "./trabajo-tab.js"; // T10: no longer a panel; Workers and Todos read it through `host.work` (project, ACTIVIDAD, compliance)
import { WorkersTab } from "./workers-tab.js"; // T10 (S13): jobs, agents, finished
import { TodosTab, SessionScan } from "./todos-tab.js"; // T10 (S13): the ODD / OpenSpec to-dos with their compliance
import { CoreTab } from "./core-tab.js"; // T20 (S20): Core: Engram, GGA, skill registry, Gentle AI, Gentle Shell (the important data only)
import { GhWindow } from "./github/ventana.js"; // T26: the floating gh pr view / gh issue view window of the PRs / Issues sub-tabs of Cambios (props.peek.gh)
import { AuditoriasTab } from "./auditorias-tab.js"; // T10 (S13): audit and review reports
import { ServersPublisher } from "./publisher.js"; // RB-12f: the shared-logs publisher of the flujo servers (it was the es-servers mod)
import { JuntosBar } from "./juntos.js"; // L45: one half of «Ver juntos» (the label bar over a server terminal)
import { makePeek } from "./trabajo/peek.js"; // S18: the floating «Abrir terminal» window of a subagent (this mod opened as a window with props.peek)
import { MetricasSampler } from "./metricas/capturar.js"; // RB-13b (S6): appends the per-task metrics samples (flujo/metricas/datos), on the publisher's timer

const ICON = (name) => `mods/es-inspector/icons/${name}.svg`;
// T10 (S13 / S14, L14): the strip is `Cambios N · Workers N · Todos d/t · Auditorías N · Servidores N` | separator | the secondary group `Notas · Core`
// (icon + small label). Keys ctrl-shift-1..7 / cmd-alt-1..7 follow STRIP order. Each panel tab is a class with `constructor(host)`, `render(cx)`,
// `count()` (its badge) and an optional `command(name, cx)`; the host (this view) is what they read: tab, feed, address, rdd, root.
export const PRIMARY = [
  { id: "changes", label: "Cambios", icon: "diff" }, // cambios-tab.js
  { id: "workers", label: "Workers", icon: "people" }, // workers-tab.js: jobs, agents, finished
  { id: "todos", label: "Todos", icon: "todo" }, // todos-tab.js: done/total of the plan
  { id: "auditorias", label: "Auditorías", icon: "cumplimiento" }, // auditorias-tab.js
  { id: "servidores", label: "Servidores", icon: "server" }, // logs-tab.js restyled: the servers and their logs
  { id: "proyecto", label: "Proyecto", icon: "proyecto" }, // proyecto-tab.js (S16: its own section, not inside Docs y Reglas)
];
// notas (L45): Notas is a regular tab of this inspector (notas-tab.js, drawn with ui/kit.js like the others); the layout stack `panel-views` still has the
// flujo-notas child, but it is never shown: flujo-notas.toggle (ctrl-shift-m, palette) relays to `es-inspector.notas-toggle` here.
export const PANEL_STACK = "panel-views";
export const NOTAS_CHILD = "notas";
export const NOTAS_TAB = { id: "notas", label: "Notas", icon: "notas" };
// T20 (S20): Core is the last of the secondary group (strip order: ... Notas · Core), so its keys are ctrl-shift-8 / cmd-alt-8 since T21.
export const CORE_TAB = { id: "core", label: "Core", icon: "core" };
// T21 (S21): the Docs y Reglas tab is retired for now (respaldos/docs-y-reglas/); the secondary group is Notas · Core (keys 7 and 8).
export const SECONDARY = [NOTAS_TAB, CORE_TAB];
export const TABS = [...PRIMARY]; // the panels of the primary group (Proyecto is the sixth); Notas and Core follow
export const TAB_IDS = [...TABS.map((t) => t.id), NOTAS_TAB.id, CORE_TAB.id]; // every tab this mod can show (Notas is the eighth)
export const STRIP = [...PRIMARY, ...SECONDARY];
// footer (S14 / S12): SQL / API / Skills are three equal buttons in the panel FOOTER, to the right of the `Ctrl+K Comandos` keycap (no longer in the strip nor in « ⋯ »); same commands as before.
export const TOOLS = [
  { id: "sql", icon: "sql", tip: "SQL: funciones, vistas y procedimientos (Ctrl+Shift+Q)", command: ["es-tabs.sql"] },
  { id: "api", icon: "api", tip: "API: endpoints y probador (Ctrl+Shift+R)", command: ["es-tabs.api"] },
  { id: "skills", icon: "skills", tip: "Skills: buscar, leer y copiar (Ctrl+Shift+S)", command: ["mod.open", { name: "flujo-skills" }] },
];
export const STRIP_H = S.stripH; // the scale's strip tab height (44)
export const FOOTER = { keys: "Ctrl+K", label: "Comandos" };
// Below this panel width the three footer buttons show the icon only (the label stays in the tooltip).
export const FOOTER_ICON_BELOW = 440;
export const footerMode = (width = STRIP_W) => (width < FOOTER_ICON_BELOW ? "icon" : "full");
// `<Tab> · <Proyecto>` (the header every tab draws); without a project just the tab's name.
export const headerText = (tab, project) => (project ? `${tab} · ${project}` : tab);
// Commands `<prefix>-<name>` go to the tab's own `command(name, cx)`; the prefixes of the older tabs reach the tab that now holds them.
const PREFIXES = { changes: ["cambios-"], workers: ["workers-", "trabajo-", "agents-"], todos: ["todos-", "tareas-", "cumplimiento-"], auditorias: ["auditorias-", "auditor-"], servidores: ["servidores-", "logs-"], proyecto: ["proyecto-"], notas: ["notas-"], core: ["core-"] };
export function routeCommand(tabs, command, cx) {
  for (const [id, prefixes] of Object.entries(PREFIXES)) {
    for (const p of prefixes) {
      if (command.startsWith(p)) { tabs?.[id]?.command?.(command.slice(p.length), cx); return true; }
    }
  }
  return false;
}
// The strip's badge: only the number (`3 fallan` -> 3, `2 err` -> 2) or a `d/t` fraction; the full text is the tooltip.
export const shortCount = (count) => {
  const s = String(count ?? "").trim();
  if (!s) return "";
  if (/^\d+\/\d+$/.test(s)) return s;
  const m = /^(\d+)(?:\s|$)/.exec(s);
  if (m) return m[1];
  if (/^cumple/i.test(s)) return "OK";
  return s.length <= 3 ? s : s.slice(0, 3);
};
// The badges of the strip from the tab objects: each `count()` is a string, a number or the old [text, tone] pair; no count() or a throwing one: none.
export function badgesOf(tabs) {
  const out = {};
  for (const t of STRIP) {
    let v = "";
    try { v = tabs?.[t.id]?.count?.() ?? ""; } catch { v = ""; }
    if (Array.isArray(v)) v = v[0] ?? "";
    out[t.id] = String(v ?? "");
  }
  return out;
}
// T31 (S29, L91 / L92): the strip is ONE row and every tab is STACKED, always: its icon centred on top and its label below (no icon-only / compact mode any more).
// The tabs share the row equally (flex_1: the primary group and the secondary group Notas · Core alike; the separator stays between them). The count goes NEXT TO
// the label (below the icon) when label + count fit the tab, else UNDER the label (the row is then STRIP_H_TALL). The layout is chosen from the REAL width of the
// inspector (the root's on_size_change, `this.w`; 680 until the first measure): when the labels do not fit, the label font shrinks (12 -> 11 -> 10) for every tab,
// then the labels that still do not fit are cut with « … » (the whole label is the tooltip); only when a tab would be narrower than TAB_MIN_W do the least-used
// tabs move into « ⋯ » (Proyecto, Core, Servidores, Auditorías, Notas, Todos, Workers; Cambios stays), which never happens at the panel's minimum width (340).
// Text widths are estimates (JetBrains Mono advance, no measurement API) but the AVAILABLE width is measured.
export const STRIP_W = 680; // the default panel width (layout size px), what is assumed before the first measure
export const PANEL_MIN_W = 340; // the panel's minimum width (layout block)
export const STRIP_PAD = 6;
export const MORE_W = 28;
export const STRIP_H_TALL = 58; // a count under its label: icon + label + count
export const TAB_MIN_W = 36; // narrower than this a tab could not show its icon and a cut label: the least-used go into « ⋯ »
export const LABEL_FONTS = [12, 11, 10]; // the label font, shrunk for every tab before any label is cut (T35: kept, a fit fallback of the T31 strip, not a text step)

// T35 (S31, Desktop): a strip counter is toned by what it means, not by being there: Auditorías = corrections pending (warn), Workers = running now (info);
// every other count stays neutral, and a zero / empty count is never toned. -> "warn" | "info" | null. Pure.
export const COUNT_TONES = Object.freeze({ auditorias: "warn", workers: "info" });
// T45 (S31): the Cambios counter = the files the Cambios tab lists (staged + unstaged + untracked of the focused project: its badge() pair once it has read,
// main.js keeps it fresh while hidden through badgeSync); else a tab's count() that says something (a class without badge()); else the session's own
// snapshot count; nothing known -> no counter. Before Cambios has read, its count() is 0: that uncounted 0 never shows. own: badge() pair | null.
export function changesBadge(own, feed, counted = "") {
  const v = Array.isArray(own) ? own[0] : null;
  if (v !== null && v !== undefined && v !== "") return String(v);
  const n = String(counted ?? "");
  if (n && n !== "0") return n;
  return feed?.changes ? String(feed.changes.summary?.files ?? 0) : "";
}
export function countTone(id, count) {
  const s = String(count ?? "").trim();
  if (!s || s === "0") return null;
  return COUNT_TONES[id] ?? null;
}
const SEP_W = 7, TAB_IN = 6, COUNT_GAP = 4, CH_EM = 0.6, COUNT_FONT = 11;
export const textWidth = (text, font) => Math.ceil(String(text ?? "").length * font * CH_EM);
export const countWidth = (short) => (short ? Math.max(18, textWidth(short, COUNT_FONT) + 10) : 0);
// The label cut to `room` px at `font` with « … » (at least one letter); the label itself when it fits.
export function ellipsize(label, font, room) {
  const s = String(label ?? "");
  if (textWidth(s, font) <= room) return s;
  const n = Math.max(1, Math.floor((room - textWidth("…", font)) / (font * CH_EM)));
  return `${s.slice(0, n)}…`;
}
// What moves into « ⋯ » first (the least-used).
export const OVERFLOW_ORDER = ["proyecto", "core", "servidores", "auditorias", "notas", "todos", "workers"];
// entries: [{ id, kind: "primary" | "tab2", label, short? }] in strip order.
// Returns { items: [{ id, kind, mode: "stacked", label, text, font, count: "side" | "under" | "none", width }], over: [ids], moreW, height, font, cell }.
export function stripLayout(entries, width = STRIP_W) {
  const avail = Math.max(0, width - 2 * STRIP_PAD);
  const over = new Set();
  const shown = () => entries.filter((e) => !over.has(e.id));
  const cellOf = () => {
    const v = shown();
    const groups = ["primary", "tab2"].filter((k) => v.some((e) => e.kind === k)).length;
    return (avail - Math.max(0, groups - 1) * SEP_W - (over.size ? MORE_W : 0)) / Math.max(1, v.length);
  };
  for (const id of OVERFLOW_ORDER) {
    if (cellOf() >= TAB_MIN_W) break;
    if (entries.some((e) => e.id === id)) over.add(id);
  }
  const v = shown();
  const cell = Math.max(0, Math.floor(cellOf() * 100) / 100);
  const room = Math.max(0, cell - TAB_IN);
  const font = LABEL_FONTS.find((f) => v.every((e) => textWidth(e.label, f) <= room)) ?? LABEL_FONTS[LABEL_FONTS.length - 1];
  const items = v.map((e) => {
    const text = ellipsize(e.label, font, room);
    const count = !e.short ? "none" : textWidth(text, font) + COUNT_GAP + countWidth(e.short) <= room ? "side" : "under";
    return { id: e.id, kind: e.kind, mode: "stacked", label: e.label, text, font, count, width: cell };
  });
  const height = items.some((i) => i.count === "under") ? STRIP_H_TALL : STRIP_H;
  return { items, over: entries.filter((e) => over.has(e.id)).map((e) => e.id), moreW: over.size ? MORE_W : 0, height, font, cell };
}
// The ids of older inspectors (the 8-tab one, the merged Auditor, the six-tab one of RB-12g) and the tab each one opens now: a remembered one
// (localStorage) or an old command (`tab-auditor`, `tab-logs`…) lands on the tab that holds what it showed.
export const LEGACY_TABS = { auditor: "auditorias", todo: "todos", agents: "workers", agentes: "workers", jobs: "workers", trabajos: "workers", trabajo: "workers", tareas: "todos", cumplimiento: "todos", review: "todos", revision: "todos", logs: "servidores" };
const isLegacy = (id) => Object.prototype.hasOwnProperty.call(LEGACY_TABS, id);
export const tabFrom = (saved) => (TAB_IDS.includes(saved) ? saved : isLegacy(saved) ? LEGACY_TABS[saved] : "changes");
// herdr-funky-es: no es-chat reveal request; the diff window opens from the Changes tab itself.
const TICK_EVERY = 15000; // herdr-funky-es: running jobs' elapsed time redraws this often while the Jobs tab shows one
// T34 (S31, Gentle Shell Desktop: render() only draws): the sync work of the tabs (project, notes, live subagents, work, scan, servers, audits) runs in
// syncPass, never inside render. render() only compares a cheap key (shown tab, the tab's session and its updatedAt, the feeds digest, the project es-tabs
// published, a logs consumer showing): a change runs the pass from a 1 ms timer; any other redraw runs it at most SYNC_MS later (one coalesced timer), so the
// chains of the tabs (a project still resolving, the live reads, the notes' disk check) go on as before. The pass redraws only when what it follows changed.
export const SYNC_MS = 250;
// T34: the metrics sampler ticks with every pass (the feed changed) and on its own clock only while a live session exists (it rode the publisher's 2 s timer).
export const METRICS_MS = 10000;
const sameSig = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const tilde = (p) => {
  const h = home();
  return h && String(p).startsWith(h) ? "~" + String(p).slice(h.length) : String(p ?? "");
};

export default class GentleInspector extends View {
  init(_props, cx) {
    // S18: opened as a window by Workers (props.peek = { file, title }): it is the subagent's live output, not the inspector
    let peek = null;
    try { peek = _props?.peek ?? props()?.peek ?? null; } catch { peek = null; }
    let juntos = null;
    try { juntos = _props?.juntos ?? props()?.juntos ?? null; } catch { juntos = null; }
    // T19: a window of this mod that is neither «Ver juntos» nor a peek / «Ver todos» tile with something to show is an ORPHAN (a kept window restored without its props, or a
    // spec that carried nothing): it would be an empty dark rectangle with no title bar and no ✕. It closes itself right away instead of staying on screen.
    let overlayId = null;
    try { overlayId = props()?.overlay ?? null; } catch { overlayId = null; }
    const hollow = !juntos && (!peek || (!peek.file && !peek.title && !peek.part));
    if (overlayId && hollow && !checking()) {
      this.orphan = true;
      try { herdrNs.closeOverlay(overlayId); } catch { /* already closed */ }
      return;
    }
    if (juntos) { this.juntosBar = new JuntosBar(juntos); return; }
    if (peek) {
      this.peek = peek.gh ? new GhWindow(peek) : makePeek(peek); // T26: a pull request / issue window or a subagent / job output
      this.peek.start(cx);
      return;
    }
    this.tab = tabFrom(localStorage.getItem("tab"));
    // gentle-unico: the one-session inspector has no flow view. trabajo-tab.js still reads these two (always off) until T3 drops them.
    this.flowInfo = null;
    this.filter = "all";
    this.busy = null; // the action in flight ("job-<id>", "agent-<id>", "rdd", …)
    this.error = null; // the last action's refusal or failure, shown under the panel
    this.notice = null;
    this.reveal = null; // the changed file whose diff was opened last
    this.rdd = null; // { cwd, effective, source, at } from `gentle-ai review mode status`
    this.source = new FeedSource();
    this.live = new LiveAgents(); // herdr-funky-es: the live subagent reads of the Trabajo tab (live.js)
    this.selectedWorker = null; // T10: the worker chosen in Workers filters Cambios and Todos (the tabs read and set it through setWorker)
    this.servidores = new LogsTab(this); // S23 / C29 + T10: Servidores (logs-tab.js); its project is resolved at mount (the badge), its 2 s chain runs only while it shows
    this.cambios = new CambiosTab(this); // gentle-unico T5: the Cambios tab (cambios-tab.js); reads nothing until its tab shows
    this.work = new TrabajoTab(); // see render: resolved at mount, refreshed only while Workers or Todos show
    this.proyecto = new ProyectoTab(this); // S16: Proyecto (proyecto-tab.js); the Servidores tech chips read its stack
    this.workers = new WorkersTab(this); // T10 (workers-tab.js)
    this.scan = new SessionScan(this); // S15: what the focused session itself points at (its ODD documents, the git repositories it edited)
    this.todos = new TodosTab(this); // T10 (todos-tab.js)
    this.auditorias = new AuditoriasTab(this); // T10 (auditorias-tab.js): host.root / host.shared / host.openFile
    this.notas = new NotasTab(this); // notas: the notes of the project (notas-tab.js); reads nothing until its tab shows (its badge reads the lists once at mount)
    this.core = new CoreTab(this); // T20: reads nothing until its tab shows (then every 60 s while it shows)
    this.tabs = { core: this.core, notas: this.notas, changes: this.cambios, workers: this.workers, todos: this.todos, auditorias: this.auditorias, servidores: this.servidores, proyecto: this.proyecto }; // by tab id
    this.waiting = null; // the wake-up set now (see wake): "tick" | null
    this.syncedKey = undefined; // T34: the key the last sync pass ran for (see syncPass)
    this.syncDue = 0; // T34: when the one pending pass timer fires (0: none)
    this.checkRun = Boolean(checking());
    if (checking()) return; // A-L5: `herdr-app check` runs init for real: no shared write, no feed watch, no timer, no command loop
    this.publishTab(); // T38d: es-servers reads shared("es-inspector.tab") to hide its log bodies while Logs shows
    this.source.start(cx);
    this.publisher = new ServersPublisher(); // RB-12f: reads the servers' terminals and publishes `flujo.logs` (it lived in the zero-size es-servers block)
    // RB-13b (S6): the metrics sampler (single-terminal work: every sample is una-terminal): one sample per live Gentle Shell session on state
    // changes and every minute while something changes (heartbeat every 4 min while it works). T34: it ticks with every sync pass (the feed changed) and on
    // its own METRICS_MS clock only while a live session exists (tickMetricas). Never under checking() (returned above).
    this.metricas = new MetricasSampler({ sessions: () => this.source.sessions() });
    this.publisher.start(cx); // T34: no standing poll: it is created by publisher.ensure (from the sync pass) only while a logs consumer shows
    // Commands: a confirm dialog's Confirm (the RDD switch), and tab-<id> to show a tab.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        try {
          if (confirmed(c, cx)) { /* handled */ }
          else if (c.startsWith("tab-") && (TAB_IDS.includes(c.slice(4)) || isLegacy(c.slice(4)))) this.select(tabFrom(c.slice(4)), cx);
          else if (c === "ver-todos") this.workers?.command?.("ver-todos", cx); // T39 / S33: `es-inspector.ver-todos` opens «Ver todos» (no tab / pane / space select)
          else routeCommand(this.tabs, c, cx); // `<tab id>-<name>` (cambios-refresh, workers-…) and the older prefixes (proyecto-, logs-, trabajo-…)
        } catch (e) {
          this.error = String(e?.message ?? e);
        }
        cx.notify();
      }
    });
  }

  // T10: what the tabs read of their host. `root`: the project folder of the shown Herdr tab (the Proyecto part's, else Servidores').
  get root() { return this.proyecto?.root || this.servidores?.root || this.scan?.gitRoots?.[0] || ""; }

  // S15: the git repositories the focused session edited (newest first): where Cambios and Auditorías look when its folder has no project (home).
  get touchedRoots() { return this.scan?.gitRoots ?? []; }

  // T10 (S14): the worker chosen in Workers filters Cambios and Todos; the tabs that set it call this (null = none).
  setWorker(id, cx) {
    this.selectedWorker = id ?? null;
    const next = this.selectedWorker ? { worker: this.selectedWorker } : null;
    // T34 (S31): published only when it really changes (setting shared state re-renders every mod)
    try { if (JSON.stringify(shared("es-inspector.seleccion") ?? null) !== JSON.stringify(next)) setShared("es-inspector.seleccion", next); } catch { /* shared state unavailable (check) */ }
    cx?.notify?.();
  }

  select(id, cx) {
    // herdr-funky-es: showing Cumplimiento again re-reads the RDD switch (see readRdd).
    if (id === "cumplimiento" && this.rdd) this.rdd = { ...this.rdd, at: 0 };
    const was = this.tab;
    if (id === "notas" && was !== "notas") this.beforeNotas = was; // notas-toggle goes back to it
    this.tab = id;
    localStorage.setItem("tab", id);
    if (id === "notas") this.notas.enter(cx);
    this.publishTab();
    this.error = null;
    this.notice = null;
    if (!this.checkRun) { try { this.syncPass(cx); } catch { /* the next pass */ } } // T34: the shown tab changed: sync now (a handler, not render)
    cx.notify();
  }

  // ---- T34 (S31): the sync pass (out of render) ----

  // What the pass follows: the shown tab, the tab's session and its updatedAt, the feeds digest, the project es-tabs published, a logs consumer showing.
  syncKeyOf(f) {
    let digest = null;
    let proyecto = null;
    let consumer = false;
    try { digest = shared(FEEDS_DIGEST_KEY) ?? null; } catch { digest = null; }
    try { const p = shared(PROYECTO_KEY); proyecto = p ? `${p.tabId ?? ""}|${p.root ?? ""}` : null; } catch { proyecto = null; }
    try { consumer = consumerShowing({ inspectorTab: shared(INSPECTOR_TAB_KEY), shownAt: shared(SHOWN_KEY), now: Date.now() }); } catch { consumer = false; }
    return `${this.tab}|${this.address ?? ""}|${f?.identity?.sessionId ?? ""}@${f?.updatedAt ?? ""}|${digest}|${proyecto}|${consumer ? 1 : 0}`;
  }

  // One pending pass at a time; a sooner one (a key change) replaces a later one.
  syncSoon(cx, ms) {
    const due = Date.now() + ms;
    if (this.syncDue && this.syncDue <= due) return;
    this.syncDue = due;
    const gen = (this.syncGen = (this.syncGen ?? 0) + 1);
    try {
      cx.timer.after(ms, (cx2) => {
        if (gen !== this.syncGen) return;
        this.syncDue = 0;
        const before = this.passSig();
        try { this.syncPass(cx2); } catch { /* the next pass */ }
        if (!sameSig(before, this.passSig())) cx2.notify(); // only what the pass changed redraws (the loads redraw when they finish)
      });
    } catch { this.syncDue = 0; }
  }

  // What a pass can change synchronously that the panels draw.
  passSig() {
    return [this.notas?.projectRoot, this.notas?.projectName, this.servidores?.root, this.servidores?.model, this.work?.root, this.work?.st, this.work?.pending, this.proyecto?.root, this.scan?.state, this.auditorias?.loadedRoot, this.auditorias?.loading, this.cambios?.shown];
  }

  // The sync work render() used to do (same calls, same order, same conditions), plus the publisher's poll and the sampler's clock.
  syncPass(cx) {
    this.syncedKey = this.syncKeyOf(this.feed);
    // T35 (S31): an action's error / notice belongs to the session and project it happened in: a different shown session or project clears it.
    let proj = "";
    try { proj = shared(PROYECTO_KEY)?.root ?? ""; } catch { proj = ""; }
    const who = `${this.address ?? ""}|${this.feed?.identity?.sessionId ?? ""}|${proj}`;
    if (this.errorFor !== undefined && who !== this.errorFor && (this.error || this.notice)) { this.error = null; this.notice = null; try { cx.notify(); } catch { /* gone */ } }
    this.errorFor = who;
    if (this.tab !== "changes") { this.cambios.shown = false; this.cambios.leave?.(); try { this.cambios.badgeSync?.(cx, this.feed); } catch { /* the badge falls back to the session's count */ } } // T45: hidden, Cambios only keeps its badge (paced)
    if (this.tab !== "notas") this.notas.leave(); // its fields must not keep the keyboard once another tab shows
    this.notas.sync(cx); // the project of the shown Herdr tab and, while Notas shows, the lists and the disk check
    this.live.syncAll(cx, (this.sessions ?? []).map((m) => m.feed), this.tab === "workers"); // herdr-funky-es: reads files only while Workers shows
    // T10: `work` (trabajo-tab.js) is what Workers and Todos read through the host (project, ACTIVIDAD, compliance); it no longer draws a panel.
    // The project is resolved at mount and when it changes, whatever tab shows; its slow refresh runs only while Workers or Todos show.
    const working = this.tab === "workers" || this.tab === "todos";
    this.work.shown = working;
    this.work.sync(cx);
    this.scan.sync(cx); // S15: session-first: the session's own references, whatever the project says
    if (working) this.work.arm(cx, () => this.tab === "workers" || this.tab === "todos");
    // Servidores follows its project whatever tab shows (the badge); while it shows, the stack of the components (tech chips) and its 2 s chain (logs-tab.js).
    this.servidores.sync(cx);
    if (this.tab === "servidores") { this.proyecto?.sync?.(cx); this.servidores.arm?.(cx, () => this.tab === "servidores"); }
    if (this.tab !== "auditorias") { try { this.auditorias.sync?.(cx); } catch { /* the badge stays empty */ } }
    try { this.publisher?.ensure?.(cx); } catch { /* the next pass */ }
    if (this.metricas) this.tickMetricas(cx);
  }

  // The sampler: a tick now (an in-memory decision) and, while a live session exists, one more every METRICS_MS (one timer, never two).
  tickMetricas(cx) {
    try { this.metricas.tick(cx); } catch { /* the sampler logs its own failures */ }
    if (this.metricasArmed) return;
    let live = 0;
    try { live = this.source.sessions().length; } catch { live = 0; }
    if (!live) return;
    this.metricasArmed = true;
    try { cx.timer.after(METRICS_MS, (cx2) => { this.metricasArmed = false; this.tickMetricas(cx2); }); } catch { this.metricasArmed = false; }
  }

  // The selected tab id in shared("es-inspector.tab"), written only when it differs from what is there.
  publishTab() {
    try { if (shared("es-inspector.tab") !== this.tab) setShared("es-inspector.tab", this.tab); } catch { /* shared state unavailable (check) */ }
  }

  // herdr-funky-es: the diff of the Changes tab, inside Herdr: the es-diff window (props { root, path? }).
  // The root is the one the row / button passes (the repository or worktree it belongs to; the files are relative to it); else the first
  // repository of the Cambios tab, else the first worktree of the session's own snapshot.
  openDiff(path, cx, root) {
    root = root ?? this.cambios?.cd?.sections?.[0]?.root ?? this.feed?.changes?.worktrees?.[0]?.root;
    if (typeof root !== "string" || !root) { this.error = "No se encontró la carpeta del repositorio."; cx.notify(); return; }
    this.error = null;
    openOverlay({ mod: "es-diff", kind: "window", key: "es-diff", width: 0.7, height: 0.8, props: path ? { root, path } : { root } });
  }

  // ---- Actions (T7) ----

  // One action at a time; its refusal shows under the panel.
  act(key, cx, work) {
    if (this.busy) return;
    this.busy = key;
    this.error = null;
    this.notice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const line = await work(cx);
        if (line) this.error = line;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy = null;
      cx.notify();
    });
  }

  // `feed` = the session that owns the item (Stop / Cancel of a Trabajo node); default the focused session's.
  owner(key, kind, args, cx, feed) {
    this.act(key, cx, async (cx) => {
      const r = await sendAction(cx, feed ?? this.feed, kind, args);
      return r.ok ? null : errorText(r);
    });
  }

  // After the await, Herdr's ambient calls (run) only work from a host call: the Terminal is
  // shown from a timer callback (T10, live: a run() right after `hc send` was ignored).
  command(key, text, cx) {
    const address = this.address;
    // A session outside Herdr app (T11): its TUI screens open in its own terminal only.
    if (!address) { this.error = "Abre la terminal de esa sesión para ejecutar /comandos."; cx.notify(); return; }
    this.act(key, cx, (cx) => tuiCommand(address, this.feed, text, () => cx.timer.after(1, () => showTerminal(address))));
  }

  // No standing timer (S13): what the shown tab needs, set from render and gone once it is not.
  // Subagents and jobs show their elapsed time: a 15s redraw (TICK_EVERY) only while Trabajo shows something running. The RDD switch reads `gentle-ai review mode status` once per project (see readRdd), not on a timer.
  wake(cx) {
    const feeds = this.feed ? [this.feed] : [];
    const busy = feeds.some((fd) => (fd?.agents?.active ?? 0) > 0 || (fd?.jobs?.running?.length ?? 0) > 0);
    const ticking = this.tab === "workers" && busy;
    if (this.feed) this.readRdd(cx); // herdr-funky-es: reads a project it has not read yet (Cumplimiento's badge counts it), or after select() / a switch reset it
    const want = ticking ? "tick" : null;
    if (!want || this.waiting === want) return;
    const gen = (this.wakeGen = (this.wakeGen ?? 0) + 1);
    this.waiting = want;
    try {
      cx.timer.after(TICK_EVERY, (cx) => {
        if (gen !== this.wakeGen) return;
        this.waiting = null;
        if (want === "tick") cx.notify(); // its render sets the next second while a job still runs
        else this.wake(cx);
      });
    } catch {
      this.waiting = null;
    }
  }

  // `gentle-ai review mode status` for the session's project: read-only, re-read now and then.
  readRdd(cx, force = false) {
    const cwd = this.feed?.project?.cwd ?? this.feed?.identity?.cwd;
    if (!cwd || this.rddLoading) return;
    if (!force && this.rdd?.cwd === cwd && this.rdd.at > 0) return; // herdr-funky-es: no timer; select() and a switch zero .at
    this.rddLoading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("gentle-ai", ["review", "mode", "status", "--cwd", cwd, "--json"], { cwd, timeout: 15000 });
        const st = r.code === 0 ? JSON.parse(r.stdout)?.status : null;
        this.rdd = { cwd, effective: st?.effective ?? null, source: st?.source ?? null, at: Date.now() };
      } catch {
        this.rdd = { cwd, effective: null, source: null, at: Date.now() };
      }
      this.rddLoading = false;
      cx.notify();
    });
  }

  // The review switch: `gentle-ai review mode enable|disable`, exactly as you would run it, after
  // a confirmation. It is the GLOBAL switch (its default scope): every repository of this user
  // changes, and a repository's own clone-local "off" still wins. Its own output is the answer.
  switchRdd(cx) {
    const cwd = this.rdd?.cwd;
    const on = this.rdd?.effective === "on";
    if (!cwd || this.busy) return;
    const op = on ? "disable" : "enable";
    const args = ["review", "mode", op, "--scope", "global", "--cwd", cwd, "--json"];
    const shown = ["gentle-ai", ...args.map((a) => (a === cwd ? tilde(cwd) : a))].join(" ");
    confirm("es-inspector", {
      title: on ? "¿Desactivar la revisión guiada por recibos en todas partes?" : "¿Activar la revisión guiada por recibos en todas partes?",
      detail: `Este es el interruptor GLOBAL: cambia la revisión guiada por recibos de TODOS tus repositorios, no solo de este (el "off" local del clon de un repositorio sigue prevaleciendo). ${on ? "La revisión deja de filtrar los candidatos nuevos." : "Solo se aplica a candidatos futuros."} Se ejecuta, como en un shell: ${shown}`,
      height: 230,
    }, (cx) => this.act("rdd", cx, async () => {
      const r = await exec("gentle-ai", args, { cwd, timeout: 30000 });
      let st = null;
      try { st = JSON.parse(r.stdout)?.status ?? null; } catch { st = null; }
      if (st?.effective) this.rdd = { cwd, effective: st.effective, source: st.source ?? null, at: Date.now() };
      else this.rdd = { ...this.rdd, at: 0 }; // read it again
      if (r.code !== 0) return (r.stderr || r.stdout || `gentle-ai review mode ${op} falló`).trim().split("\n")[0];
      this.notice = `RDD: ${st?.effective ?? (op === "enable" ? "on" : "off")}${st?.source ? ` (${st.source})` : ""}.`;
      return null;
    }));
  }

  // herdr-funky-es: takeReveal is gone, only es-chat's "Open in Changes" wrote its request.

  // ---- Tab strip (.itabs / .itab) ----

  // The strip's badges (badgesOf: each tab's count()). Cambios falls back to the older reads (its badge() pair, else the session's own count)
  // while its class does not offer count().
  tabBadges(f) {
    const out = badgesOf(this.tabs);
    let own = null;
    try { own = this.cambios?.badge?.() ?? null; } catch { own = null; }
    out.changes = changesBadge(own, f, out.changes); // T45: count() said 0 before the tab had read anything, which hid this fallback
    return out;
  }

  // notas: Notas is one more panel of this inspector; `flujo-notas.toggle` (ctrl-shift-m) reaches it as `notas-toggle` (NotasTab.command).
  openNotas(cx) {
    if (this.tab !== "notas") this.select("notas", cx);
  }

  // Back from Notas to the tab it was opened from (Cambios when it was the remembered one).
  closeNotas(cx) {
    if (this.tab !== "notas") return;
    const back = TABS.some((t) => t.id === this.beforeNotas) ? this.beforeNotas : "changes";
    this.select(back, cx);
  }

  // T10 (S14): the footer `Ctrl+K Comandos` opens the Gentle commands palette (es-palette) about this tab's session, as the chat's ⌘K does.
  openPalette() {
    try {
      setShared("es-palette.terminal", { address: this.address ?? null, key: this.feed?.identity?.sessionId ?? null, at: Date.now() });
      run("mod.open", { name: "es-palette" });
    } catch (e) { this.error = `No se pudo abrir los comandos: ${String(e?.message ?? e)}`; }
  }

  // T31 (S29): ONE row, always: primary tabs | Notas · Core | « ⋯ » (only for tabs that cannot fit even stacked). Every tab is stacked (icon on top, label below, the count
  // beside the label or under it) and takes an equal share of the row (flex_1). The active tab is highlighted as a whole with the accent underline (the « ⋯ » shows
  // it when the active tab is inside it).
  stripEntries(badges) {
    return [
      ...PRIMARY.map((t) => ({ id: t.id, kind: "primary", label: t.label, short: shortCount(badges[t.id] ?? "") })),
      ...SECONDARY.map((t) => ({ id: t.id, kind: "tab2", label: t.label, short: shortCount(badges[t.id] ?? "") })),
    ];
  }

  strip(c, feed) {
    const badges = this.tabBadges(feed);
    const plan = stripLayout(this.stripEntries(badges), this.w ?? STRIP_W);
    const byId = Object.fromEntries(STRIP.map((t) => [t.id, t]));
    const top = plan.height === STRIP_H ? 6 : 5; // every tab starts at the same height, so the icons line up whether its count is beside or under the label
    const item = (p) => {
      const t = byId[p.id];
      const on = this.tab === t.id;
      const count = badges[t.id] ?? "";
      const short = shortCount(count);
      const tone = countTone(t.id, count); // T35: warn / info by meaning
      const pill = () => div().flex_none().h(16).px(5).rounded(0).bg(on ? c.selected : c.raised).text_center().font_family(c.mono).font_weight(600).text_size(S.counter).line_height("16px").text_color(tone ? c[tone] : on ? c.text : c.muted).child(short);
      // the label (cut with « … » by stripLayout when it cannot fit; `truncate` is only the safety net) and, when it fits, the count next to it
      const label = div().min_w(0).whitespace_nowrap().truncate().text_center().text_size(p.font).line_height("16px").font_weight(on ? 600 : 400).child(p.text);
      const line = h_flex().flex_none().max_w("100%").min_w(0).h(16).items_center().justify_center().gap(COUNT_GAP).child(label).when(p.count === "side", (e) => e.child(pill()));
      return v_flex().id(`itab-${t.id}`).relative().flex_1().min_w(0).h_full().pt(top).gap(2).items_center().overflow_hidden().cursor_pointer()
        .text_color(on ? c.text : c.muted).when(on, (e) => e.bg(c.surface)).hover((s) => s.text_color(c.text).bg(c.surface))
        .tooltip(count ? `${t.label} · ${count}` : t.label)
        .on_click((_e, cx) => this.select(t.id, cx))
        .child(svg(ICON(t.icon)).size(16).flex_none()) // the icon, centred on top
        .child(line)
        .when(p.count === "under", (e) => e.child(pill())) // too narrow for label + count on one line: the count under the label
        .when(on, (e) => e.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(c.accent))); // [aria-selected]: the whole stacked tab, accent underline
    };
    const sep = (id) => h_flex().id(id).flex_none().h_full().w(SEP_W).items_center().justify_center().child(div().flex_none().w(1).h(22).bg(c.line));
    const kids = [];
    let prev = null;
    for (const p of plan.items) {
      if (prev && prev !== p.kind) kids.push(sep(`itab-sep-${kids.length}`));
      prev = p.kind;
      kids.push(item(p));
    }
    const nameOf = (id) => byId[id]?.label ?? id;
    if (plan.over.length) {
      const inMore = plan.over.includes(this.tab);
      kids.push(h_flex().id("itab-more").relative().flex_none().w(MORE_W).h_full().items_center().justify_center().cursor_pointer().text_color(this.moreOpen || inMore ? c.text : c.muted)
        .hover((s) => s.text_color(c.text).bg(c.surface)).tooltip(`Más: ${plan.over.map(nameOf).join(" · ")}`)
        .on_click((_e, cx) => { this.moreOpen = !this.moreOpen; cx.notify(); })
        .child(div().font_weight(700).text_size(18).line_height("18px").child("⋯"))
        .when(inMore, (e) => e.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(c.accent))));
    } else this.moreOpen = false;
    const menu = this.moreOpen && plan.over.length
      ? v_flex().id("itab-menu").flex_none().w_full().py(4).bg(c.surface).border_t(1).border_color(c.line)
        .children(plan.over.map((id) => {
          const t = byId[id];
          const label = badges[id] ? `${t.label} · ${badges[id]}` : t.label;
          const on = this.tab === id;
          return h_flex().id(`imore-${id}`).flex_none().w_full().h(S.rowH).px(PAD_X).gap(10).items_center().cursor_pointer().bg(on ? c.selected : c.surface)
            .hover((s) => s.bg(c.selected))
            .on_click((_e, cx) => { this.moreOpen = false; this.select(id, cx); cx.notify(); })
            .child(svg(ICON(t.icon)).size(16).flex_none().text_color(on ? c.text : c.muted))
            .child(div().flex_1().min_w(0).truncate().text_size(S.body).text_color(on ? c.text : c.muted).font_weight(on ? 600 : 400).child(label));
        }))
      : null;
    return v_flex().id("itabs").flex_none().w_full().min_w(0).border_b(1).border_color(c.line)
      .child(h_flex().id("itabs-row").flex_none().w_full().min_w(0).h(plan.height).px(STRIP_PAD).overflow_hidden().children(kids))
      .when(Boolean(menu), (el) => el.child(menu));
  }

  // T10 (S14): the footer is segments split by thin dividers: `Ctrl+K Comandos` | SQL | API | Skills (three equal kit buttons, icon + label; icon only below FOOTER_ICON_BELOW px,
  // the label then lives in the tooltip). Only the first segment opens the palette; each button runs its TOOLS command.
  footer(c) {
    const mode = footerMode(this.w ?? STRIP_W);
    const divider = (id) => div().id(id).flex_none().w(1).h(S.footerH - 14).bg(c.line);
    const kids = [
      h_flex().id("ifooter-comandos").flex_none().h_full().px(mode === "icon" ? 12 : PAD_X).gap(10).items_center().cursor_pointer()
        .hover((s) => s.bg(c.surface)).tooltip("Abre los comandos de Gentle Shell").on_click(() => this.openPalette())
        .child(keycap(c, FOOTER.keys))
        .child(div().text_size(S.label).line_height("16px").text_color(c.muted).child(FOOTER.label)),
    ];
    for (const t of TOOLS) {
      kids.push(divider(`ifooter-div-${t.id}`));
      kids.push(h_flex().id(`ifooter-cell-${t.id}`).flex_1().min_w(0).h_full().px(6).items_center().justify_center()
        .child(button(c, `ifooter-${t.id}`, t.tip.split(":")[0], { variant: "ghost", icon: ICON(t.icon), tip: t.tip, small: true, iconOnly: mode === "icon", onClick: () => run(...t.command) })));
    }
    return h_flex().id("ifooter").flex_none().w_full().min_w(0).h(S.footerH).overflow_hidden().items_center().border_t(1).border_color(c.line).children(kids);
  }

  // ---- Panels ----

  // The kv row "RDD  on · global" (01-inspector.html l.581); the value is the switch.
  rddRow(c) {
    const st = this.rdd;
    const word = this.busy === "rdd" ? "cambiando…" : st?.effective ? `${st.effective}${st.source ? ` · ${st.source}` : ""}` : st ? "desconocido" : "…";
    const can = Boolean(st?.effective) && !this.busy;
    return h_flex().id("kv-rdd").gap(12).items_center()
      .child(div().flex_1().min_w(0).truncate().text_color(c.muted).child("RDD"))
      .child(div().id("rdd-switch").flex_none().text_right().font_family(c.mono).text_color(c.text).child(word)
        .when(can, (el) => el.cursor_pointer().hover((s) => s.text_color(c.accentSoft))
          .tooltip(st.effective === "on" ? "Desactiva la revisión guiada por recibos en todos los repositorios (gentle-ai review mode disable)" : "Activa la revisión guiada por recibos en todos los repositorios (gentle-ai review mode enable)")
          .on_click((_e, cx) => this.switchRdd(cx))));
  }

  render(cx) {
    if (this.orphan) return div().size_full(); // T19: closing itself (see init)
    if (this.juntosBar) return this.juntosBar.render(cx);
    if (this.peek) return this.peek.render(cx);
    const c = tokens();
    // RB-12d / A-M2: the session of the SHOWN HERDR TAB (snapshot.js tabSession), nothing else: no last-shown, no other tab's or
    // project's session, no newest snapshot.
    const shown = this.source.tabTarget();
    this.address = shown?.terminal?.address ?? null;
    const f = shown?.feed ?? null;
    this.feed = f;
    this.wake(cx);
    const sessions = singleSession(f, this.address); // gentle-unico: the one session of the shown tab
    this.sessions = sessions;
    this.work.update({ members: sessions, session: f, rdd: this.rdd }); // pure, cached by the session's updatedAt (trabajo-tab.js)
    // T34 (S31): no sync work here: a change of what the pass follows runs it at once (1 ms timer), any other redraw at most SYNC_MS later.
    if (!this.checkRun) this.syncSoon(cx, this.syncKeyOf(f) !== this.syncedKey ? 1 : SYNC_MS);
    const tab = this.tabs[this.tab] ?? this.cambios;
    let body;
    try {
      body = tab.render(cx);
    } catch (e) { // a tab that throws must not blank the inspector: its error is the body
      // T35 (S31): title + note (why, what to do) + Reintentar, never a raw red line.
      const name = STRIP.find((t) => t.id === this.tab)?.label ?? this.tab;
      body = v_flex().flex_1().min_h(0).child(emptyState(c, "tab-error", {
        title: `«${name}» no se pudo mostrar`, tone: "err",
        note: `Falló al dibujar sus datos (${String(e?.message ?? e).split(/\r?\n/)[0]}). El resto del panel sigue funcionando; prueba otra vez o cambia de pestaña.`,
        action: { label: "Reintentar", onClick: (_e, cx2) => cx2.notify() },
      }));
    }
    const line = this.error ?? this.notice;
    return v_flex().id("root").size_full().min_h(0).min_w(0).overflow_hidden().font_family(c.sans).text_color(c.text)
      .on_size_change((size, cx2) => { // L45: the REAL width of the panel drives the strip; on_size_change reports window pixels, the layout's units are divided by the app zoom (0.9 -> 440 px = 489)
        let z = 1;
        try { z = Number(settings()?.zoom) || 1; } catch { z = 1; }
        const w = size.width / z;
        if (Math.abs((this.w ?? 0) - w) >= 1) { this.w = w; cx2.notify(); }
      })
      .child(this.strip(c, f))
      .child(body)
      // T35 (S31): an action's failure as title + note (cleared when the shown session or project changes, syncPass); a notice stays a muted line.
      .when(Boolean(this.error), (el) => el.child(emptyState(c, "action-error", { title: "No se pudo completar la acción", note: String(this.error), tone: "err", px: 12 })))
      .when(!this.error && Boolean(line), (el) => el.child(div().flex_none().px(12).pb(8).text_size(S.label).line_height(S.lhLabel).text_color(c.muted).child(line)))
      .child(this.footer(c));
  }
}
