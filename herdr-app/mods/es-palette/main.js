// herdr-funky-es: terminal only. No Chat, Expand/Collapse, permission-mode or profile rows (only the chat
// applied them); a command that needs an argument is typed in the terminal by the person.
// es-palette: the Gentle commands palette (⌘K), T10 / S9. The artboard promises it twice
// ("⌘K Commands" in the status bar, l.618, and "⌘K sends the slash command", l.669-670) without
// drawing it, so it is built from the artboard's own pieces: the .perm-menu surface (raised,
// 1px line-strong, radius 12, 6px padding, rows 7px 8px radius 6 with a hover fill), .eyebrow
// group titles, kbd hints and the i-search / i-cmd symbols (l.305, l.314).
//
// What it lists, for the Gentle Shell session the window is about (snapshot.js targetTerminal):
//   Needs you      every session (any agent) waiting for the person → focuses it
//   Session        Stop the agent (while it works), then pi's session commands (new, resume,
//                  fork, compact, name, export, …) from the session's snapshot `commands`
//   View           Chat, Terminal, Expand all / Collapse all, the inspector tabs, with their keys
//   Permission     the four live modes (the chat's menu path: Super-YOLO asks first)
//   Profiles       the saved model profiles (S12), the session's one checked: the chat applies the
//                  chosen one in this session (apply_profile, its confirmation dialog included);
//                  and "Refresh plan usage" (the usage panel's r, refresh_usage)
//   Commands       the session's own commands (extension commands, prompt templates, skills)
// Choosing a row runs it on the path the rest of the desktop uses (actions.js, a byte-identical
// copy): a slash command is typed into the TUI with `hc send` (refused while a question is open),
// then the Terminal shows when its result is a TUI screen, else the Chat; Stop goes to the
// session's inbox (abort_turn). The palette stays open until that answered, so a refusal shows
// in it. The chat is unloaded while the Terminal shows (a hidden stack child), so what only the
// chat does — a permission mode (Super-YOLO's dialog) and a command that needs an argument (it
// goes into the composer) — is a consume-once `es-chat.request` the chat takes on its
// command or when it mounts. Opened with `mod.open:es-palette` (herdr/keys.json ⌘K, the
// chat's ⌘K, the status bar's "Commands").
// T11 (S10): every live session counts, wherever it runs (snapshot.js allSessions). For a session
// outside Herdr app there is no Terminal row, and only its prompt templates and skills are listed:
// the chat sends them through its inbox; every other command is TUI code that stays in its terminal.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, layout, notify, props, run, setShared, shared } from "herdr";
import { sendAction, errorText, tuiCommand, showTerminal } from "./actions.js";
import { tokens, eyebrow, kbd, sessionTitle, TOAST_MS } from "./tokens.js";
import { FeedSource, selectSession, followHerdr } from "./snapshot.js";

const MOD = "es-palette";
const icon = (name, size = 15) => svg(`mods/${MOD}/icons/${name}.svg`).size(size).flex_none();

// The bindings herdr/keys.json ships for the Gentle layout (shown beside their rows).
export const KEYS = {
  palette: "⌘K", chat: "⌘J", stop: "⌘.", expand: "⌘O",
  changes: "⌥⌘1", todo: "⌥⌘2", agents: "⌥⌘3", jobs: "⌥⌘4", review: "⌥⌘5", session: "⌥⌘6",
};

const TABS = [
  { id: "changes", label: "Cambios", icon: "diff" },
  { id: "todo", label: "Tareas", icon: "todo" },
  { id: "agents", label: "Agentes", icon: "bot" },
  { id: "jobs", label: "Trabajos", icon: "jobs" },
  { id: "review", label: "Revisión", icon: "review" },
  { id: "session", label: "Sesión", icon: "stats" },
];

// es-chat's PERM (ui.js), the same four modes and words.
const PERM = [
  { mode: "normal", label: "Normal", about: "Avisos de permiso estándar", tone: null },
  { mode: "auto", label: "Auto", about: "Comprobaciones independientes; llamadas extra al modelo", tone: null },
  { mode: "yolo", label: "YOLO", about: "Trabajo acotado; las acciones destructivas piden permiso", tone: "warn" },
  { mode: "super-yolo", label: "Super-YOLO", about: "Sin avisos de permiso; rutas privadas bloqueadas; el consentimiento se mantiene", tone: "err" },
];

const LIST_H = 440;
const TAG = { builtin: "pi", extension: "ext", prompt: "prompt", skill: "skill" };

// T45 (S31): pi's built-in commands (BUILTIN_SLASH_COMMANDS) described in Spanish, like the rest of the interface. A command not listed here
// (new upstream) and the extension / prompt / skill commands keep the text they bring.
export const BUILTIN_ES = Object.freeze({
  settings: "Abrir el menú de ajustes",
  model: "Elegir el modelo (abre el selector)",
  tree: "Recorrer el árbol de la sesión (cambiar de rama)",
  thinking: "Fijar el nivel de razonamiento",
  "scoped-models": "Activar o desactivar modelos para el ciclo de Ctrl+P",
  export: "Exportar la sesión (HTML por defecto, o indica una ruta: .html/.jsonl)",
  import: "Importar una sesión JSONL con su ID y su carpeta de trabajo",
  share: "Compartir la sesión como artefacto de Radius o gist de GitHub",
  bug: "Informar de un error a quienes desarrollan Pi",
  copy: "Copiar el último mensaje del agente al portapapeles",
  name: "Poner el nombre visible de la sesión",
  session: "Ver la información y las estadísticas de la sesión",
  changelog: "Ver las novedades de cada versión",
  hotkeys: "Ver todos los atajos de teclado",
  fork: "Bifurcar desde un mensaje anterior del usuario",
  clone: "Duplicar la sesión en el punto actual",
  trust: "Guardar la confianza en el proyecto para próximas sesiones",
  login: "Configurar la autenticación de un proveedor",
  logout: "Quitar la autenticación de un proveedor",
  new: "Empezar una sesión nueva",
  compact: "Compactar a mano el contexto de la sesión",
  resume: "Retomar otra sesión",
  reload: "Recargar atajos, extensiones, skills, prompts, temas y archivos de contexto",
  quit: "Salir de la aplicación",
});
export const describeCommand = (c) => (c?.source === "builtin" && Object.prototype.hasOwnProperty.call(BUILTIN_ES, c.name) ? BUILTIN_ES[c.name] : c?.description);

// Every row the palette offers for `feed` (the session's snapshot) and the window's sessions.
// Pure but for `agents()`: rows carry what to run, never run it.
export function paletteRows(feed, sessions, blockedAgents, elsewhere = false) {
  const rows = [];
  const add = (section, row) => rows.push({ section, ...row });
  const seen = new Set();
  for (const { key, terminal, feed: f } of sessions) {
    const q = f?.pendingQuestion;
    if (!q && f?.activity?.state !== "blocked") continue;
    if (terminal) seen.add(terminal.address);
    const name = f?.identity?.sessionName || sessionTitle(terminal?.title) || "Gentle Shell";
    const id = terminal ? terminal.address : key;
    add("Te necesitan", { id: `need-${id}`, label: name, detail: q?.question || f?.activity?.blockedLabel || "Te espera", icon: "bolt", tone: "warn", act: terminal ? { kind: "focus", terminal: terminal.address } : { kind: "select", key } });
  }
  for (const a of blockedAgents) {
    if (seen.has(a.address)) continue;
    add("Te necesitan", { id: `need-${a.address}`, label: a.tab_name || a.space_name || a.program?.name || "Agente", detail: `${a.program?.name ?? "Agente"} te espera`, icon: "bolt", tone: "warn", act: { kind: "focus", terminal: a.address } });
  }
  // Outside Herdr app only prompt templates and skills run from here (they become a prompt).
  const commands = (feed?.commands?.items ?? []).filter((c) => !elsewhere || c.source === "prompt" || c.source === "skill");
  if (feed?.activity?.state === "working") add("Sesión", { id: "stop", label: "Detener al agente", detail: "Detiene este turno, como Esc Esc en la terminal", icon: "stop", tone: "err", key: KEYS.stop, act: { kind: "stop" } });
  for (const c of commands.filter((c) => c.source === "builtin")) {
    add("Sesión", { id: `cmd-${c.name}`, label: `/${c.name}`, mono: true, detail: describeCommand(c), tag: c.args ? c.args : null, icon: c.terminal ? "term" : "cmd", act: { kind: "command", command: c } });
  }
  // herdr-funky-es: no Chat, Expand all or Collapse all rows (the key ⌘J focuses the terminal).
  if (!elsewhere) add("Vista", { id: "view-terminal", label: "Terminal", detail: "La TUI real de Gentle Shell", icon: "term", key: KEYS.chat, act: { kind: "view", which: "terminal" } });
  for (const t of TABS) add("Vista", { id: `tab-${t.id}`, label: t.label, detail: "Pestaña del inspector", icon: t.icon, key: KEYS[t.id], act: { kind: "tab", tab: t.id } });
  // herdr-funky-es: no permission-mode or profile rows (the chat applied them); the plan usage refresh stays.
  if (feed) {
    add("Sesión", { id: "usage-refresh", label: "Actualizar uso del plan", detail: "Vuelve a obtener las ventanas de la suscripción, como la r del panel de uso", icon: "stats", act: { kind: "usage" } });
  }
  for (const c of commands.filter((c) => c.source !== "builtin")) {
    add("Comandos", { id: `cmd-${c.name}`, label: `/${c.name}`, mono: true, detail: c.description, tag: TAG[c.source] ?? c.source, icon: c.terminal ? "term" : "cmd", act: { kind: "command", command: c } });
  }
  return rows;
}

// Case-insensitive: every word of the query in the label or the detail ("/" is optional).
// Inside each section, an exact name comes first, then names that start with the query.
export function filterRows(rows, query) {
  const q = String(query ?? "").toLowerCase().trim().replace(/^\//, "");
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  const sections = [...new Set(rows.map((r) => r.section))];
  const name = (r) => r.label.toLowerCase().replace(/^\//, "");
  const score = (r) => (name(r) === q ? 0 : name(r).startsWith(q) ? 1 : 2);
  return rows
    .filter((r) => {
      const hay = `${r.label} ${r.detail ?? ""} ${r.section}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((r, i) => ({ r, i, k: sections.indexOf(r.section) * 4 + score(r) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.r);
}

// herdr-funky-es: the chat helpers (chatShowing, showChat, chatRequest) are gone, the layout has no chat.

export default class GentlePalette extends View {
  init(_props, cx) {
    this.query = "";
    this.at = 0;
    this.busy = null; // the row running now (its hc send or action)
    this.error = null;
    // The chat names its session when it opens the palette (⌘K in the chat); otherwise the
    // session the window is about.
    const named = shared("es-palette.terminal");
    const fresh = named && Number.isFinite(named.at) && Math.abs(Date.now() - named.at) < 3000;
    this.named = fresh ? { session: typeof named.key === "string" ? named.key : null, address: typeof named.address === "string" ? named.address : null } : null;
    this.last = null;
    this.terminal = null;
    this.source = new FeedSource();
    this.source.start(cx, null, 5000);
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Ejecuta un comando, cambia de vista o de modo…" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.choose(this.shown()[this.at], cx));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
  }

  close() {
    try { closeOverlay(props().overlay); } catch { /* already closed */ }
  }

  // The palette's session: the one the chat named when it opened it, else the shown one.
  feed() {
    const sessions = this.source.sessions();
    const n = this.named;
    const hinted = n ? sessions.find((s) => (n.session && s.key === n.session) || (n.address && s.terminal?.address === n.address)) : null;
    const session = hinted ?? this.source.target(this.last);
    if (session) this.last = session.key;
    this.terminal = session?.terminal?.address ?? null;
    return { session, term: session?.terminal ?? null, feed: session?.feed ?? null, sessions };
  }

  shown() {
    const { session, feed, sessions } = this.feed();
    let blocked = [];
    try { blocked = agents().filter((a) => a.status === "blocked"); } catch { blocked = []; }
    return filterRows(paletteRows(feed, sessions, blocked, Boolean(session && !session.terminal)), this.query);
  }

  // Runs a row (see the header): instant rows close first; a send or an action keeps the
  // palette open until it answered, then closes from a host call (the timer).
  choose(row, cx) {
    if (!row || this.busy) return;
    const act = row.act;
    const { feed, session, sessions } = this.feed();
    this.error = null;
    if (act.kind === "focus") {
      this.close();
      followHerdr();
      run("agent.focus", { terminal: act.terminal });
      // herdr-funky-es: no chat to show after focusing the terminal.
    } else if (act.kind === "select") {
      // A session outside Herdr app (T11): every region shows it.
      this.close();
      selectSession(sessions.find((s) => s.key === act.key));
      // herdr-funky-es: no chat to show after selecting the session.
    } else if (act.kind === "view") {
      this.close();
      // herdr-funky-es: terminal only.
      showTerminal(this.terminal);
    } else if (act.kind === "tab") {
      this.close();
      run(`es-inspector.tab-${act.tab}`);
    // herdr-funky-es: no expand, permission-mode or profile rows: only the chat ran them.
    } else if (act.kind === "usage") {
      this.work(row.id, cx, async (cx) => {
        const r = await sendAction(cx, feed, "refresh_usage", {});
        return r.ok ? null : errorText(r);
      }, () => {});
    } else if (act.kind === "stop") {
      this.work(row.id, cx, async (cx) => {
        const r = await sendAction(cx, feed, "abort_turn", {});
        return r.ok ? null : errorText(r);
      }, () => {});
    } else if (act.kind === "command") {
      const c = act.command;
      const text = `/${c.name}`;
      // herdr-funky-es: no chat. hc send always presses Enter, so a command that needs an argument is typed
      // by the person in the terminal; a session outside Herdr app runs its commands in its own terminal.
      if (c.args) { this.close(); showTerminal(this.terminal); notify({ title: text, body: "Este comando necesita un argumento: escríbelo en la terminal.", level: "info", timeout: TOAST_MS.short }); return; }
      if (session && !session.terminal) { this.error = "Esta sesión se ejecuta en otra terminal: ejecuta el comando allí."; cx.notify(); return; }
      this.work(row.id, cx, () => tuiCommand(this.terminal, feed, text, null), () => showTerminal(this.terminal));
    }
    cx.notify();
  }

  work(id, cx, fn, after) {
    this.busy = id;
    cx.notify();
    cx.spawn(async (cx) => {
      let line = null;
      try { line = await fn(cx); } catch (e) { line = String(e?.message ?? e); }
      this.busy = null;
      if (line) { this.error = line; cx.notify(); return; }
      cx.timer.after(1, () => { try { after(); } finally { this.close(); } });
    });
  }

  render() {
    const c = tokens();
    const rows = this.shown();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    const kids = [];
    let section = null;
    let selectedChild = 0;
    rows.forEach((r, i) => {
      if (r.section !== section) {
        section = r.section;
        kids.push(div().px(8).pt(kids.length ? 10 : 4).pb(4).child(eyebrow(c, section, section === "Te necesitan" ? c.warn : c.muted)));
      }
      if (i === this.at) selectedChild = kids.length;
      kids.push(this.row(c, r, i === this.at, i));
    });
    if (!rows.length) kids.push(div().px(8).py(10).text_size(12.5).text_color(c.muted).child(this.feed().feed ? "Ningún comando coincide." : "No hay sesión de Gentle Shell aquí. Inicia una con + en la barra de pestañas."));
    this.scroll.scroll_to_item(selectedChild);
    const { feed } = this.feed();
    const name = feed?.identity?.sessionName || null;
    return v_flex().id("palette").track_focus(this.handle).w_full().p(6).gap(6)
      .bg(c.raised).text_color(c.text).font_family(c.sans).text_size(13).line_height(1.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.close(); cx.stop_propagation(); return; }
        if (e.key === "down") this.at = (this.at + 1) % Math.max(1, rows.length);
        else if (e.key === "up") this.at = (this.at + Math.max(1, rows.length) - 1) % Math.max(1, rows.length);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      // The search field: .field's look (1px accent when focused, radius 12, background fill).
      .child(h_flex().flex_none().h(38).px(10).gap(8).items_center().rounded(0).border(1).border_color(c.accent).bg(c.card)
        .child(icon("search", 15).text_color(c.muted))
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(c.text))
        .when(Boolean(name), (el) => el.child(div().flex_none().max_w(180).truncate().text_size(12).text_color(c.muted).child(name)))
        .child(kbd(c, "Esc")))
      // A popup is as tall as its content: the list has a fixed height (about 12 rows).
      .child(v_flex().id("palette-list").flex_none().h(LIST_H).overflow_y_scrollbar().track_scroll(this.scroll).children(kids))
      .when(Boolean(this.error), (el) => el.child(div().px(8).text_size(12).text_color(c.err).child(this.error)))
      .child(h_flex().flex_none().px(8).pt(2).gap(14).items_center().text_size(12).text_color(c.muted)
        .child(h_flex().gap(3).items_center().child(kbd(c, "↑↓")).child("mover"))
        .child(h_flex().gap(3).items_center().child(kbd(c, "Enter")).child("ejecutar"))
        .child(div().flex_1())
        .child(h_flex().gap(4).items_center().child(icon("term", 13)).child("se abre en la Terminal")));
  }

  // A .perm-menu row: 18px icon column, 13px semibold label (mono for a command), 12px muted
  // detail; the right edge carries its key, its argument or its source.
  row(c, r, on, i) {
    const color = r.tone === "warn" ? c.warn : r.tone === "err" ? c.err : c.text;
    return h_flex().id(`row-${i}`).w_full().items_center().gap(8).px(8).py(7).rounded(0).cursor_pointer()
      .when(on, (el) => el.bg(c.selected))
      .when(this.busy === r.id, (el) => el.opacity(0.6))
      .hover((s) => s.bg(c.selected))
      .on_mouse_move((_e, cx) => { if (this.at !== i) { this.at = i; cx.notify(); } })
      .on_click((_e, cx) => this.choose(r, cx))
      .child(div().w(18).h(18).flex_none().flex().items_center().justify_center()
        .child(r.checked ? icon("check", 13).text_color(c.accent) : icon(r.icon, 13).text_color(r.tone ? color : c.muted)))
      .child(h_flex().flex_1().min_w(0).items_baseline().gap(10)
        .child(div().flex_none().font_weight(600).text_size(13).text_color(color)
          .when(Boolean(r.mono), (el) => el.font_family(c.mono).text_size(12.5)).child(r.label))
        .when(Boolean(r.detail), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.muted).child(r.detail))))
      .when(Boolean(r.key), (el) => el.child(kbd(c, r.key)))
      .when(!r.key && Boolean(r.tag), (el) => el.child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.faint).child(r.tag)));
  }
}
