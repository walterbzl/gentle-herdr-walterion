// es-tabs: the shown space's tabs as the artboard's session tabs (region 2,
// design/herdr-desktop/01-inspector.html `.tabs` / `.tab`, l.251-256). Cloned from Herdr 0.1.15's
// `tabs` (mod.clone semantics): click selects, drag reorders, double-click renames, right-click
// opens the tab menu, the wheel moves between tabs, the active tab scrolls into view. Restyled:
// 34px tabs on the bar's bottom edge, a state dot and the Gentle Shell session name, the active
// tab in the canvas colour with a 2px accent top edge. The Files / Changes buttons of `tabs` are
// gone (the inspector replaces them); + starts a new Gentle Shell session.
// gentle-unico (T1, S1): the 3-terminal flow (Flujo ORQ/BE/FE buttons, launch dialog, single-flow rule) is gone; its code is in
// respaldos/flujo-3-terminales/. Herdr is built around one Gentle Shell session per project.
// T11 (S10): the bar shows the shown session's project: its Herdr space's tabs, then one tab per
// live session of that project that runs outside Herdr app (from its snapshot: name and state);
// a click shows that session in every region (snapshot.js selectSession). A Gentle Shell tab ends
// with its kind badge (tokens.js kindBadge): Herdr for this window's terminals, TUI for the others.
// Window buttons: the layout hides the system title bar (`"titlebar": "none"`), so where the
// system draws no buttons (`window().buttons`: Windows, Linux) the bar draws minimise, maximise
// (restore when maximised) and close at its end, as Herdr's `tabs` does, with its vector icons on
// Windows (icons/win-*.svg, copied from Herdr app's defaults, Apache-2.0). macOS keeps its
// traffic lights at the layout's `traffic_lights`.
// S15: a tab's state counts its session's live work (snapshot.js liveState): its dot stays working
// and its word says "Working · 2 agents" or "Waiting on 2 agents" while background subagents or jobs
// run, even when Herdr calls the terminal idle.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, agents, terminals, panes, home, appHome, run, notify, openOverlay, window, layout, settings, nextCommand, exec, shared, setShared, checking } from "herdr";
import * as herdrNs from "herdr"; // closeOverlay is read off the namespace (a host without it only keeps the previous logs window)
import { openLogsWindow } from "./logswin.js"; // T36 (S28): the logs open as a floating window, never as a focused tab
import { ProjectWatcher } from "./project.js";
import { projectIo } from "./projectio.js";
import { launchRequest, resolveLocalAppData } from "./launch.js";
import { tokens, stateDot, sessionTitle, kindBadge, TOAST_MS } from "./tokens.js";
import { FeedSource, isGentle, followHerdr, selectSession, projectOf, spaceFor, machineOf, liveState, SESSION_KINDS } from "./snapshot.js";

const MOD = "es-tabs";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Herdr status → artboard .state kind (the tab shows only the dot; the word is its tooltip).
const KIND = { blocked: ["need", "Te necesita"], working: ["work", "Trabajando"], waiting: ["work", "Esperando"], done: ["done", "Listo"], idle: ["idle", "Inactivo"] };

export default class GentleTabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.source = new FeedSource();
    this.source.start(cx);
    // T38b (C36-9): prewarm the Skills scan once, at idle after startup, so the first Ctrl+Shift+S is instant.
    // The 1x1 frameless window scans, draws nothing, takes no focus and closes itself (flujo-skills props.prewarm).
    if (!checking()) cx.timer.after(8000, () => {
      try { openOverlay({ mod: "flujo-skills", kind: "window", key: "flujo-skills-prewarm", frame: "none", width: 1, height: 1, at: { x: 0, y: 0 }, props: { prewarm: true } }); } catch { /* optional */ }
    });
    // The mod commands `es-tabs.api`, `es-tabs.logs` and `es-tabs.sql` (keys.json, the palette and the buttons of other mods).
    // `es-tabs.flujo` stays only as a notice: the 3-terminal flow is gone, other mods' "Iniciar flujo" buttons still send it.
    cx.spawn(async (cx) => {
      for (;;) {
        this.onCommand(String(await nextCommand()), cx);
      }
    });
  }

  // One mod command (the nextCommand loop of init).
  onCommand(c, _cx) {
    try {
      if (c === "flujo") this.flujoRetirado();
      else if (c === "api") this.api().catch(() => {});
      else if (c === "logs") this.logs().catch(() => {});
      else if (c === "sql") this.sql().catch(() => {});
    } catch { /* a key command never breaks the bar */ }
  }

  // gentle-unico (S1): the 3-terminal flow was removed; a leftover "Iniciar flujo" button says what to do instead.
  flujoRetirado() {
    try { notify({ title: "El flujo de 3 terminales se retiró: trabaja con una sola sesión de Gentle Shell (pídele que levante los servidores)", level: "info", timeout: TOAST_MS.error }); } catch { /* the notice is optional */ }
  }

  // L19/L20: a new terminal for the tab bar's buttons. kind: "shell" (PowerShell, no argv), "gentle" (the user's real
  // Gentle Shell entry by absolute path, launch.js) or "claude". The folder is the C30 project of the shown tab (never
  // the space's folder); without a project, the core starts it where the focused terminal is.
  async launch(kind, project, space) {
    try {
      let root = project || "";
      if (!root) { try { root = (await this.currentProject()).root || ""; } catch { root = ""; } }
      const platform = window()?.platform ?? "";
      let h = "";
      try { h = String(home()); } catch { h = ""; }
      if (kind === "gentle") this.localAppData ??= await resolveLocalAppData({ exec, home: h, platform });
      run("tab.new", launchRequest({ kind, platform, localAppData: this.localAppData, home: h, project: root, spaceId: space?.id }));
    } catch (e) {
      try { notify({ title: "No se pudo abrir la terminal: " + (e?.message ?? e), level: "error", timeout: TOAST_MS.error }); } catch { /* optional */ }
    }
  }

  // Selects a tab found by single.js and posts the notice.
  reveal(hit, title) {
    followHerdr();
    if (!hit.tab.active || !hit.space.active) run("tab.select", { id: hit.tab.id });
    try { notify({ title, level: "info", timeout: TOAST_MS.short }); } catch { /* the notice is optional */ }
  }

  // C30: the project of the shown tab (project.js; a tool tab answers with its own root), asked now.
  async currentProject() {
    return this.projectWatcher().resolveNow({ spaces: spaces(), panes: panes(), terms: terminals() });
  }

  projectWatcher() {
    let h = "";
    try { h = String(home()); } catch { h = ""; }
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h });
    return this.watch;
  }

  // T38c (C36-14): publishes the C30 project of the shown tab as the shared key `flujo.proyecto` = { tabId, root, ts }
  // whenever the tab or its project changes (not while the answer is still pending; root "" = Sin proyecto). Other mods
  // read it first and fall back to their own project.js watcher. Called from render (es-tabs is always mounted); the
  // write runs outside the render, and only on a change, so it cannot loop.
  publishProject(list, cx) {
    try {
      const watch = this.projectWatcher();
      const p = watch.get({ spaces: list, panes: panes(), terms: terminals() }, () => cx.notify());
      if (p.pending) return;
      const { tab } = ProjectWatcher.activeTab(list);
      const key = `${tab?.id ?? ""}|${p.root || ""}`;
      if (key === this.published) return;
      this.published = key;
      // T34 (S31): nothing to publish when the shared value already names this tab and root (a reload, another copy): setting re-renders every mod.
      let cur = null;
      try { cur = shared("flujo.proyecto"); } catch { cur = null; }
      if (cur && (cur.tabId ?? null) === (tab?.id ?? null) && (cur.root ?? "") === (p.root || "")) return;
      const value = { tabId: tab?.id ?? null, root: p.root || "", ts: Date.now() };
      cx.spawn(async () => { try { setShared("flujo.proyecto", value); } catch { /* the next change publishes again */ } });
    } catch { /* publishing never breaks the bar */ }
  }

  // The registry flujo/tabs.json {tabId: root}, read now: it decides which tab holds which project's tool.
  async tabsMap() {
    if (!this.watch) await this.currentProject();
    this.watch.reg = null;
    return (await this.watch.registries()).tabsMap;
  }

  // A tool command with no project: say so, open nothing (an API / SQL / Logs tab of another project would be wrong data).
  noProject(what) {
    try { notify({ title: `Sin proyecto: abre ${what} desde una pestaña dentro de un proyecto`, level: "info", timeout: TOAST_MS.short }); } catch { /* optional */ }
  }

  // S14: API and SQL open as floating windows with the terminal peek look (mods flujo-api / flujo-sql draw their own title bar:
  // icon, `API · <proyecto>` / `SQL · <proyecto>`, ↗ keep, ✕). The sidebar / inspector buttons, the palette and the keys all send
  // `es-tabs.api` / `es-tabs.sql`.
  // T44 (S18): NO key, so the host centers it at a share of the Herdr window (≤ 90 % × 85 %, like «Ver todos» and Logs); a keyed window
  // reopened where it was once dropped (windows.json: SQL at the left, over the layout). One window per mod and project: its id is in
  // shared state under the slug winchrome.js toolWindowKey uses, and a second press closes it before opening the new one (as logswin.js).
  // Only the mods' `↗ keep` opens under that key (with keep: true).
  toolWindow(mod, root) {
    const slug = String(root ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "proyecto";
    const slot = `es-tabs.window.${mod}-${slug}`;
    let prev = null;
    try { prev = shared(slot) ?? null; } catch { prev = null; }
    if (prev) { try { herdrNs.closeOverlay?.(String(prev)); } catch { /* already closed (✕) */ } }
    const id = openOverlay({ mod, kind: "window", width: 0.66, height: 0.75, props: { root } }) ?? null;
    try { setShared(slot, id); } catch { /* the next press just adds a window */ }
  }

  async api(root) {
    const where = root || (await this.currentProject()).root;
    if (!where) { this.noProject("la API"); return; }
    this.toolWindow("flujo-api", where);
  }

  async sql(root) {
    const where = root || (await this.currentProject()).root;
    if (!where) { this.noProject("el SQL"); return; }
    this.toolWindow("flujo-sql", where);
  }

  // S23 / C29 -> T36 (S28 + S18): the full log viewer (mod flujo-logs) of the shown project opens as a FLOATING window with the terminal look
  // (logswin.js: centered, ≤ 90 % × 85 %, a second press replaces it). Never tab.new / tab.select: Ctrl+Shift+G and the palette entry
  // (`es-tabs.logs`) do not move the focus. The inspector's Expandir opens the same window itself (its own project).
  async logs(root) {
    const where = root || (await this.currentProject()).root;
    if (!where) { this.noProject("los logs"); return; }
    openLogsWindow(where, { openOverlay, closeOverlay: herdrNs.closeOverlay, shared, setShared });
  }

  // The tab's name: the Gentle Shell session name of its agent, else the name someone gave the
  // tab, else the terminal's own title without pi's "π - " prefix.
  name(tab) {
    const a = agents().find((x) => x.tab === tab.id && isGentle(x.app));
    const term = a && terminals().find((t) => t.address === a.address);
    const session = this.source.of(term)?.identity?.sessionName;
    if (session) return session;
    if (tab.named || !/^\d+$/.test(tab.name)) return tab.name;
    return sessionTitle(a?.title) || (a ? "Gentle Shell" : `Pestaña ${tab.name}`);
  }

  // Herdr's tab state with its Gentle Shell session's live work (S15): needs you when either says
  // so; the snapshot's working / waiting words over Herdr's idle or done; else Herdr's.
  tabState(tab) {
    const a = agents().find((x) => x.tab === tab.id && isGentle(x.app));
    const feed = a ? this.source.of(terminals().find((t) => t.address === a.address)) : null;
    const live = feed ? liveState(feed) : null;
    if (tab.status === "blocked" || live?.status === "blocked") return KIND.blocked;
    if (live && (live.status === "waiting" || live.status === "working")) return [KIND[live.status][0], live.label];
    return KIND[tab.status] ?? KIND.idle;
  }

  item(c, tab, i, shown, space, active, outside) {
    const on = tab.active && !outside;
    const [kind, word] = this.tabState(tab);
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex().id(`tab-${tab.id}`).relative().h(34).flex_none().max_w(260).overflow_hidden().whitespace_nowrap().px(12).gap(8).items_center()
      .rounded(0).text_size(12.5).line_height("18.75px").cursor_pointer()
      .when(i <= active, (el) => el.on_size_change((_s, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
      .when(on, (el) => el.bg(c.canvas).text_color(c.text)
        // box-shadow: inset 0 2px 0 accent, 1px 0 0 line, -1px 0 0 line.
        .border_l(1).border_r(1).border_color(c.line)
        .child(div().absolute().top(0).left(0).right(0).h(2).rounded(0).bg(c.accent)))
      .when(!on, (el) => el.text_color(c.muted).hover((s) => s.text_color(c.text)))
      .on_mouse_down("left", (e, cx) => { stop(e, cx); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: tab.id }); })
      .on_mouse_up("left", () => {
        const from = this.pressed;
        this.pressed = null;
        if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex((x) => x.id === tab.id) + 1 });
        else { followHerdr(); run("tab.select", { id: tab.id }); }
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: space.id } } }); })
      .child(div().flex_none().tooltip(word).child(stateDot(c, kind)))
      .child(div().flex_shrink_1().min_w(0).truncate().child(tab.zoomed ? `${this.name(tab)} (ampliada)` : this.name(tab)))
      // S14: a tab of a space on another machine says so, with its machine's name.
      .when(agents().some((x) => x.tab === tab.id && isGentle(x.app)), (el) => el.child(space?.machine
        ? kindBadge(c, SESSION_KINDS.remote, MOD, space.machine)
        : machineOf(tab.id) ? kindBadge(c, SESSION_KINDS.remote, MOD, machineOf(tab.id)) : kindBadge(c, SESSION_KINDS.herdr, MOD)));
  }

  // A session outside Herdr app (T11): the tab's look, its state from the snapshot, a click shows it.
  elsewhere(c, s, on) {
    const f = s.feed;
    const live = liveState(f);
    const [kind] = KIND[live.status] ?? KIND.idle;
    const word = live.label;
    const pane = f.identity?.herdr?.paneId;
    return h_flex().id(`tab-${s.key}`).relative().h(34).flex_none().max_w(260).overflow_hidden().whitespace_nowrap().px(12).gap(8).items_center()
      .rounded(0).text_size(12.5).line_height("18.75px").cursor_pointer()
      .tooltip(`Se ejecuta fuera de Herdr app${pane ? ` (Herdr ${pane})` : ` (pid ${f.identity?.pid})`}`)
      .when(on, (el) => el.bg(c.canvas).text_color(c.text)
        .border_l(1).border_r(1).border_color(c.line)
        .child(div().absolute().top(0).left(0).right(0).h(2).rounded(0).bg(c.accent)))
      .when(!on, (el) => el.text_color(c.muted).hover((st) => st.text_color(c.text)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => selectSession(s))
      .child(div().flex_none().tooltip(word).child(stateDot(c, kind)))
      .child(div().flex_shrink_1().min_w(0).truncate().child(f.identity?.sessionName || "Gentle Shell"))
      .child(kindBadge(c, SESSION_KINDS.tui, MOD));
  }

  render(cx) {
    const c = tokens();
    const list = spaces();
    // The shown session's project (snapshot.js targetSession): a session outside Herdr app shows
    // its own project's tabs, else Herdr's shown space.
    const target = this.source.target(this.last);
    if (target) this.last = target.key;
    const outside = target && !target.terminal && target.feed ? projectOf(target.feed) : null;
    const space = outside ? spaceFor(outside, list) : list.find((s) => s.active);
    const project = outside ?? null;
    const others = this.source.sessions().filter((s) => s.feed && !s.terminal && (project
      ? projectOf(s.feed) === project || (space && spaceFor(projectOf(s.feed), list)?.id === space.id)
      : space && spaceFor(projectOf(s.feed), list)?.id === space.id));
    const shown = space?.tabs ?? [];
    const active = outside ? -1 : shown.findIndex((t) => t.active);
    if (shown[active]?.id !== this.selected) {
      this.selected = shown[active]?.id;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    // The sidebar normally leaves room for the macOS window buttons; hidden or narrow, the bar does.
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / (settings().zoom ?? 1) - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const stop = (_e, cx) => cx.stop_propagation();
    this.publishProject(list, cx);
    const win = w?.platform === "windows";
    const control = (id, label, tip, action) => div().id(id).size(28).mb(6).flex_none().flex().items_center().justify_center()
      .rounded(0).text_size(14).text_color(c.muted).tooltip(tip)
      .hover((s) => s.bg(c.selected).text_color(c.text))
      .on_mouse_down("left", stop).on_click(() => run(action)).child(label);
    return h_flex().id("root").size_full().min_w(0).pl(lights).pr(10).gap(2).items_end().bg(c.chrome).font_family(c.sans)
      .border_b(1).border_color(c.line)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel((e) => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      // .tab-add (a 32px icon button, margin 0 0 4px 4px) right after the last tab, as in the
      // artboard: it is the scroller's last item, so it follows the tabs instead of the bar's end.
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_end().gap(2).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_s, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map((t, i) => this.item(c, t, i, shown, space, active, Boolean(outside))))
        .children(others.map((s) => this.elsewhere(c, s, target?.key === s.key)))
        .child(div().id("tab-new").size(32).ml(4).mb(4).flex_none().flex().items_center().justify_center().rounded(0).text_color(c.muted)
          .hover((s) => s.bg(c.selected).text_color(c.text)).tooltip("Nueva terminal (PowerShell)")
          .on_mouse_down("left", stop)
          // L19: + opens the default shell (PowerShell) in the shown project (C30), not a Gentle Shell session.
          .on_click(() => this.launch("shell", project, space))
          .child(svg("mods/es-tabs/icons/plus.svg").size(13)))
        // L19: the Gentle Shell mark opens a new Gentle Shell session (the user's real entry: same theme, auth, skills).
        .child(div().id("tab-gentle").size(32).mb(4).flex_none().flex().items_center().justify_center().rounded(0).text_color(c.accent)
          .hover((s) => s.bg(c.selected)).tooltip("Nueva sesión de Gentle Shell")
          .on_mouse_down("left", stop)
          .on_click(() => this.launch("gentle", project, space))
          .child(svg("mods/es-tabs/icons/gentle.svg").size(17)))
        // L19: the Claude logo (its own colour) opens a new Claude Code session in the same project.
        .child(div().id("tab-claude").size(32).mb(4).flex_none().flex().items_center().justify_center().rounded(0)
          .hover((s) => s.bg(c.selected)).tooltip("Nueva sesión de Claude Code")
          .on_mouse_down("left", stop)
          .on_click(() => this.launch("claude", project, space))
          .child(image("mods/es-tabs/icons/claude.svg").w(15).h(15).flex_none())))
      .when(Boolean(w?.buttons), (el) => el.child(h_flex().id("window-buttons").flex_none().items_end().gap(2).ml(6)
        .child(control("minimize", win ? svg("mods/es-tabs/icons/win-min.svg").size(16) : "−", "Minimizar", "window.minimize"))
        .child(control("maximize", win ? svg(`mods/es-tabs/icons/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", w.maximized ? "Restaurar" : "Maximizar", "window.maximize"))
        .child(control("close-window", svg(`mods/es-tabs/icons/${win ? "win-close" : "close"}.svg`).size(win ? 16 : 13), "Cerrar", "window.close"))));
  }
}
