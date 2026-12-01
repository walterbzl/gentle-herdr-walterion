// flujo-logs: the full log viewer (flujo-agentes S23, contract C29), a LogScope-style view as a Herdr tab
// `Logs · <proyecto>` (one per project, opened by es-tabs.logs: palette entry `Logs: servidores y archivos`, the
// inspector's Expandir button).
//
// Sources: the project's flujo servers (SV BE, SV FE: `hc read <t> --lines N`, the C17b root) and the log files someone
// opens (`Abrir archivo…` = pickFiles, or a path typed in the box; the paths are remembered per project in
// flujo/logs/<slug>.json, PATHS ONLY). `Todos` merges every source by instant with a SOURCE column. Read-only: a file is
// never written, a server is only read. A small file is read whole (readTextFile), a big one by its last bytes
// (PowerShell, shared read); `tail` polls them every 2 s while the window is visible; truncation / rotation shows a
// notice. Each source keeps its last 5000 entries (`Cargar más antiguas` widens it); `Buscar en todo el archivo` runs
// Select-String over the whole file.
// Layout (LogScope): path box + Abrir archivo… + tail / auto toggles, text filter (plain or /regex/) + level chips with
// counts, source tabs, table `# DATE TIME LEVEL THREAD LOGGER MESSAGE` (+ SOURCE in Todos) with the row coloured by
// level and a coloured left marker, click a row = its full multi-line entry below with `Copiar`.
// `auto` pins the table to the newest row; scrolling up with the wheel turns it off (the tail's own scrolling does not).
// The pure parts: ./logs.js, ./sources.js and ./model.js (shared byte for byte with es-inspector; tests: flujo/tests/logs).
// gentle-unico T36 (S28 + S18): opened as a FLOATING window (es-tabs / es-inspector logswin.js: Expandir, Ctrl+Shift+G, palette) it draws the
// terminal-look chrome of winchrome.js (icon + `Logs · <proyecto>`, ↗ keep, ✕), takes its project only from props.root, never renames or
// registers a tab and polls while it is open. The job servers of the project (T32: job-N.log, BE / FE by role) come from
// shared("flujo.logs.jobs") (published by the inspector's Servidores) and join the BE / FE segments and Todos as in the inspector.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Input, InputState, EditorState, Editor } from "gpui-base";
import * as fs from "fs/promises";
import { exec, hc, run, spaces, panes, terminals, home, appHome, checking, readTextFile, pickFiles, window, props as hostProps, shared, setShared } from "herdr";
import { tokens, btn, typo, TOAST_MS } from "./tokens.js";
import { LEVELS, LEVEL_CHIPS, levelLabel, filterEntries, compileFilter, countLevels, sliceTail, parseText, entryText, entryDate } from "./logs.js";
import { serversByRole, slugOf, leaf, parseStore, storeText, addPaths, removePath, psArgs, deltaScript, searchScript, parseSearch, emptyServerText } from "./sources.js";
import { sharedServerLog, sharedProject, sharedJobs, ownTabShown, LOGS_KEY, READ_AT_KEY, PROYECTO_KEY, JOBS_KEY } from "./shared.js";
import { windowed, windowFrame, closeWindow, toolWindowKey } from "./winchrome.js"; // T36
import { LogModel, ALL, fileId, serverId } from "./model.js";
import { ProjectWatcher, migrateProjectData } from "./project.js";
import { projectIo } from "./projectio.js";
import { origenBlock } from "./origen.js";

const POLL_MS = 2000;
const SHOWN_KEY = "flujo-logs.shown"; // T40: es-servers publishes its `flujo.logs.readAt` heartbeat only while this stamp is fresh (< 6 s)
const SHOWN_EVERY_MS = 3000; // publish the stamp at most this often (the poll ticks every 2 s, so about every 4 s)
const ROWS = 100; // rows drawn at once; `Mostrar más antiguas` adds this many (T34 / S31: 100, was 300)
const HITS = 500;
const visible = () => window()?.visible !== false;

// `getRoot`: the project root now (a server's fresh lines are looked up in shared("flujo.logs") under it, C36 item 13).
const makeDeps = (getRoot) => ({
  now: () => Date.now(),
  hcRead: async (address, lines) => { try { const r = await hc(["read", address, "--lines", String(lines)]); return r.code === 0 ? r.stdout : null; } catch { return null; } },
  readText: (path) => readTextFile(path),
  runPs: async (script) => (await exec("powershell", psArgs(script), { timeout: 60000 })).stdout,
  // C36 item 16: files are polled by size and only the appended bytes are read (sources.js deltaScript, read-only).
  readDelta: async (path, o) => (await exec("powershell", psArgs(deltaScript(path, o.offset, o.bytes, o.head)), { timeout: 60000 })).stdout,
  sharedLog: (role, name) => sharedServerLog(shared(LOGS_KEY), getRoot(), role, { name, readAt: shared(READ_AT_KEY) })?.text ?? null,
});

// "#rrggbb" + alpha -> "#rrggbbaa" (other colour spellings are returned as they are).
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(String(color)) ? `${color}${alpha}` : /^#[0-9a-f]{8}$/i.test(String(color)) ? `${String(color).slice(0, 7)}${alpha}` : color);

const COLS = { n: 56, date: 88, time: 96, level: 66, thread: 92, logger: 132, source: 92 };

// T41 / S31: the empty states of the log table as title + note (Desktop); the same words as the inspector's logs-tab.js emptyLog.
export function emptyLog({ jobs = 0, role = null, address = null, all = false, filtered = false } = {}) {
  if (filtered) return { title: "Ninguna entrada coincide", note: "Cambia el filtro o activa más niveles." };
  if (jobs || (role && address)) return { title: "Sin salida todavía", note: "El servidor aún no escribió nada; se vuelve a leer cada 2 s." };
  if (role) return { title: `Sin servidor ${role}`, note: "La sesión lo inicia cuando haga falta." };
  if (all) return { title: "Aún no hay entradas", note: "Espera a los servidores del flujo o abre un archivo con + Archivo." };
  return { title: "El archivo no tiene entradas", note: "Se vuelve a leer mientras tail esté activo." };
}

export default class FlujoLogs extends View {
  init(initProps, cx) {
    let props = initProps;
    if (!props) { try { props = hostProps(); } catch { props = null; } }
    this.propsRoot = props?.root ? String(props.root) : "";
    this.root = this.propsRoot;
    this.windowed = windowed(); // T36: a floating window (props().overlay), not a tab
    this.kept = Boolean(props?.kept); // T36: the keyed copy `↗ keep` re-opened
    this.jobsKey = "";
    this.projName = "";
    let h0 = "";
    try { h0 = home(); } catch { h0 = ""; }
    this.watch = new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h0 });
    this.regAt = 0;
    this.model = new LogModel(makeDeps(() => this.root));
    this.files = [];
    this.storeLoaded = false;
    // props.source ("BE" | "FE" | "all") picks the first source tab; props.select "last" opens the newest row's detail
    // (deep links: tab.new {mod:"flujo-logs", props:{root, source, select}}).
    const src = String(props?.source ?? "").toLowerCase();
    this.active = src === "be" ? serverId("BE") : src === "fe" ? serverId("FE") : ALL; // T41 / S31: opens on Todos (every source merged: never an empty BE while FE has entries) unless a source is asked for
    this.selectLast = props?.select === "last";
    this.levels = null; // Set of enabled levels; null = all
    this.tail = true;
    this.auto = true;
    this.cap = ROWS;
    this.sel = null;
    this.selKey = "";
    this.copied = false;
    this.toast = "";
    this.search = null; // { query, regex, source, hits, total, loading, error }
    this.renamed = "";
    this.polling = false;
    this.pending = false;
    this.scroll = ScrollHandle.new();
    this.filter = InputState.new({ placeholder: "Filtrar: texto o /regex/" });
    this.filter.on("change", (_e, cx) => { this.cap = ROWS; this.auto = true; cx.notify(); });
    this.pathBox = InputState.new({ placeholder: "Ruta de un archivo de log…" });
    this.pathBox.on("submit", (_e, cx) => this.openTyped(cx));
    this.detail = EditorState.new({ language: "text", value: "", readonly: true, line_numbers: false, folding: false });
    if (checking()) return; // herdr-app check: no timers, no disk, no hc
    cx.timer.every(POLL_MS, (cx) => this.poll(cx));
    this.ensureRoot(cx);
  }

  // ---- project and servers ----------------------------------------------------------------------------

  // C30 (1): a tool tab's project is the root it was opened with (props), else the one recorded for this tab in
  // flujo/tabs.json, else its name `Logs · X` matched against known roots; nothing else (no other tab, no space folder,
  // no guess). Only while this view's own tab shows (a hidden instance must not adopt another tab's project).
  adoptRoot(cx) {
    if (this.windowed) return; // T36: a window's project is props.root, never the shown tab's
    const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    if (!tab || !snap.panes.some((p) => p.tab === tab.id && p.mod === "flujo-logs")) return;
    const pub = sharedProject(shared(PROYECTO_KEY), tab.id); // C36 item 14: what es-tabs published for this tab first
    if (pub) { this.root = pub; return; }
    const r = this.watch.get(snap, () => { try { this.ensureRoot(cx); } catch { /* gone */ } });
    if (r.root) this.root = r.root;
  }

  // C36 item 15: is the tab shown the one of this instance? A hidden Logs tab must not poll (hc read / PowerShell).
  // With several Logs tabs the shown tab's project tells them apart.
  shown() {
    if (this.windowed) return true; // T36: an open window is shown (visible() still stops it while Herdr is minimised)
    try {
      const snap = { spaces: spaces(), panes: panes() };
      let resolvedRoot = "";
      if (snap.panes.filter((p) => p.mod === "flujo-logs").length > 1) {
        const { tab } = ProjectWatcher.activeTab(snap.spaces);
        resolvedRoot = sharedProject(shared(PROYECTO_KEY), tab?.id) || this.watch.get({ ...snap, terms: terminals() }, () => {}).root;
      }
      return ownTabShown({ ...snap, mod: "flujo-logs", root: this.root, resolvedRoot });
    } catch { return true; }
  }

  // The tab records its root in flujo/tabs.json so the other views (servers panel, skills) see it.
  register() {
    if (this.windowed || !this.root || checking() || Date.now() - this.regAt < 5000) return; // T36: a window holds no tab
    this.regAt = Date.now();
    this.watch.registerTool({ spaces: spaces(), panes: panes() }, "flujo-logs", this.root).catch(() => {});
  }

  ensureRoot(cx) {
    if (!this.root) this.adoptRoot(cx);
    if (this.root && !this.storeLoaded) this.loadStore(cx);
    this.renameTab();
    this.syncServers(cx);
    cx.notify();
  }

  // T40: tells es-servers a consumer of `flujo.logs` is showing (shared `flujo-logs.shown` = now), only while this tab is the
  // shown one (the caller checked) and the project has a flujo server source; every ~3 s. Called from the poll timer.
  publishShown() {
    try {
      const now = Date.now();
      if (now - (this.shownAt ?? 0) < SHOWN_EVERY_MS) return;
      if (!(this.model.get(serverId("BE"))?.address || this.model.get(serverId("FE"))?.address)) return;
      this.shownAt = now;
      setShared(SHOWN_KEY, now);
    } catch { /* shared state unavailable */ }
  }

  // The project's BE / FE terminals into the model; a change (new / restarted server) is read right away.
  syncServers(cx) {
    if (!this.root) return false;
    const before = [this.model.get(serverId("BE"))?.address, this.model.get(serverId("FE"))?.address].join("|");
    this.model.setServers(serversByRole(terminals(), this.root));
    const after = [this.model.get(serverId("BE"))?.address, this.model.get(serverId("FE"))?.address].join("|");
    if (before === after) return false;
    this.pollSoon(cx);
    return true;
  }

  // T36: the project's job servers (shared "flujo.logs.jobs", T32 sources `job:<id>`) into the model; a change is read right away.
  syncJobs(cx) {
    if (!this.root) return false;
    let got = null;
    try { got = sharedJobs(shared(JOBS_KEY), this.root); } catch { got = null; }
    if (got?.name) this.projName = got.name;
    const jobs = got?.jobs ?? [];
    const key = JSON.stringify(jobs);
    if (key === this.jobsKey) return false;
    this.jobsKey = key;
    this.model.setJobs(jobs);
    if (jobs.length) this.pollSoon(cx);
    return true;
  }

  pollSoon(cx) {
    if (this.pending) return;
    this.pending = true;
    try { cx.timer.after(1, (cx) => { this.pending = false; this.poll(cx, true); }); } catch { this.pending = false; }
  }

  // C29: the tab is called `Logs · <proyecto>` (a palette tab.new may not know the project).
  renameTab() {
    try {
      const want = `Logs · ${leaf(this.root) || "proyecto"}`;
      if (this.windowed || !this.root || this.renamed === want) return; // T36: a window renames no tab (its title bar says it)
      const space = (spaces() ?? []).find((s) => s.active);
      const tab = space?.tabs?.find((t) => t.active);
      const mine = (panes() ?? []).find((p) => p.mod === "flujo-logs" && p.tab === tab?.id);
      if (!tab || !mine) return;
      this.renamed = want;
      if (tab.name !== want) run("tab.rename", { id: tab.id, name: want });
    } catch { /* cosmetic */ }
  }

  // ---- persisted files ---------------------------------------------------------------------------------

  storeFile() {
    return `${String(appHome()).replace(/\\/g, "/")}/flujo/logs/${slugOf(this.root)}.json`;
  }

  loadStore(cx) {
    this.storeLoaded = true;
    cx.spawn(async (cx) => {
      let files = [];
      try {
        // B-M2: the list of before the project identity (`<leaf>.json`) is adopted once when it is this project's.
        if (!checking()) await migrateProjectData({ io: projectIo, appHome: appHome(), root: this.root, area: "logs", terms: terminals() });
        files = parseStore(await readTextFile(this.storeFile()));
      } catch { files = []; }
      this.files = files;
      this.model.setFiles(files);
      await this.model.refresh();
      cx.notify();
    });
  }

  saveStore(cx) {
    const file = this.storeFile();
    const text = storeText(this.files);
    cx.spawn(async () => {
      try {
        await fs.mkdir(file.replace(/\/[^/]*$/, ""), { recursive: true });
        await fs.writeFile(file, text);
      } catch (e) { this.toast = `No se pudo guardar la lista de archivos: ${String(e?.message ?? e)}`; }
    });
  }

  openPaths(paths, cx) {
    const before = this.files.length;
    this.files = addPaths(this.files, paths);
    this.model.setFiles(this.files);
    const last = [].concat(paths).map((p) => fileId(String(p).trim().replace(/^"(.*)"$/, "$1"))).filter((id) => this.model.get(id)).pop();
    if (last) { this.setActive(last, cx); }
    if (this.files.length !== before) this.saveStore(cx);
    this.toast = !last && [].concat(paths).length ? "Ruta no válida o límite de archivos alcanzado" : "";
    this.poll(cx, true);
    cx.notify();
  }

  openTyped(cx) {
    const v = this.pathBox.value().trim();
    if (!v) return;
    this.pathBox.set_value("");
    this.openPaths([v], cx);
  }

  async pick(cx) {
    try {
      const picked = await pickFiles({ prompt: "Abrir log", multiple: true });
      if (picked?.length) this.openPaths(picked, cx);
    } catch (e) { this.toast = `No se pudo abrir el selector: ${String(e?.message ?? e)}`; cx.notify(); }
  }

  closeFile(id, cx) {
    const s = this.model.get(id);
    if (!s?.path) return;
    this.files = removePath(this.files, s.path);
    this.model.setFiles(this.files);
    if (this.active === id) this.setActive(ALL, cx); // T41: back to Todos, as the inspector
    this.saveStore(cx);
    cx.notify();
  }

  // ---- reading -----------------------------------------------------------------------------------------

  // Servers and the sources never read; with tail on also the shown file (every file in Todos) and the job servers of the shown segment (T36).
  pollIds(force) {
    const m = this.model;
    const ids = m.ids().filter((id) => !m.get(id).loaded);
    const role = /^sv:(\w+)$/.exec(String(this.active))?.[1] ?? null;
    if (this.tail || force) {
      for (const id of m.ids()) {
        const s = m.get(id);
        if (s.kind === "server" || this.active === ALL || this.active === id || (s.kind === "job" && role && s.role === role)) ids.push(id);
      }
    }
    return [...new Set(ids)];
  }

  poll(cx, force = false) {
    if (!this.root) { this.ensureRoot(cx); return; }
    if (!force && !visible()) return;
    if (!force && !this.shown()) return; // C36 item 15: only while its own tab is the shown one
    this.syncServers(cx);
    this.syncJobs(cx);
    if (!force) this.publishShown(); // (a forced poll does not prove the tab is shown)
    // T43 (S30): a source still being read (a big job-N.log) is left out instead of holding every other source back (the old `polling` gate).
    const ids = this.pollIds(force).filter((id) => !this.model.get(id)?.busy);
    if (!ids.length) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try { changed = await this.model.refresh(ids, () => { try { cx.notify(); } catch { /* gone */ } }); } catch { /* shown per source */ } // T43: each finished source redraws
      if (this.selectLast) {
        const rows = this.model.entries(this.active);
        if (rows.length) { this.selectLast = false; this.selectEntry(rows[rows.length - 1], this.keyOf(rows[rows.length - 1]), cx); changed = true; }
      }
      this.polling = false;
      if (changed) cx.notify();
    });
  }

  setActive(id, cx) {
    this.active = id;
    this.cap = ROWS;
    this.auto = true;
    this.search = null;
    cx.notify();
    this.poll(cx, true);
  }

  toggleLevel(level, cx) {
    const cur = this.levels ?? new Set(LEVELS);
    const next = new Set(cur);
    if (next.has(level)) next.delete(level); else next.add(level);
    this.levels = next.size === LEVELS.length ? null : next;
    this.cap = ROWS;
    this.auto = true;
    cx.notify();
  }

  loadMore(cx) {
    cx.spawn(async (cx) => {
      const ids = this.model.segmentIds(this.active); // T36: a BE / FE segment widens its job servers too
      for (const id of ids) await this.model.loadMore(id);
      cx.notify();
    });
  }

  selectEntry(e, key, cx) {
    this.sel = e;
    this.selKey = key;
    this.detail.set_value(entryText(e));
    this.copied = false;
    cx.notify();
  }

  copyEntry(cx) {
    if (!this.sel) return;
    cx.write_to_clipboard(entryText(this.sel));
    this.copied = true;
    cx.notify();
    cx.timer.after(TOAST_MS.short, (cx) => { this.copied = false; cx.notify(); });
  }

  // Buscar en todo el archivo: Select-String over the whole file for what the filter box holds.
  searchFile(cx) {
    const s = this.model.get(this.active);
    const raw = this.filter.value().trim();
    if (!s?.path || !raw || this.search?.loading) return;
    const m = /^\/(.+)\/([a-z]*)$/s.exec(raw);
    const regex = Boolean(m);
    const query = m ? m[1] : raw;
    this.search = { query: raw, regex, source: s.label, hits: [], total: 0, loading: true, error: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const mine = this.search;
      try {
        const r = await exec("powershell", psArgs(searchScript(s.path, query, { regex, max: HITS })), { timeout: 120000 });
        const p = parseSearch(r.stdout);
        if (p.missing) mine.error = "No existe el archivo";
        else if (p.error) mine.error = p.error;
        else { mine.hits = p.hits; mine.total = p.total; }
      } catch (e) { mine.error = String(e?.message ?? e); }
      mine.loading = false;
      cx.notify();
    });
  }

  // ---- pieces ------------------------------------------------------------------------------------------

  tone(c, level) {
    return { TRACE: c.faint, DEBUG: c.muted, INFO: c.info, WARN: c.warn, ERROR: c.err, FATAL: c.err, UNKNOWN: c.faint }[level] ?? c.muted;
  }

  field(c, state, opts = {}) {
    return h_flex().flex_none().h(28).px(8).items_center().rounded(0).border(1).border_color(c.btnLine).bg(c.card)
      .when(Boolean(opts.w), (el) => el.w(opts.w)).when(!opts.w, (el) => el.flex_1().min_w(0))
      .child(Input.new(state).flex_1().min_w(0).text_size(12.5).font_family(c.mono).text_color(c.text));
  }

  toggle(c, id, label, on, onClick, tip) {
    return h_flex().id(id).flex_none().gap(6).items_center().px(9).py(4).rounded(0).border(1).cursor_pointer().whitespace_nowrap()
      .text_size(12).line_height("18px").border_color(on ? c.accent : c.btnLine).text_color(on ? c.accentSoft : c.muted)
      .hover((s) => s.bg(c.selected)).on_click(onClick).tooltip(tip)
      .child(div().size(8).flex_none().rounded(4).when(on, (el) => el.bg(c.accent)).when(!on, (el) => el.border(1.5).border_color(c.muted)))
      .child(label);
  }

  chip(c, level, count, on) {
    const tone = this.tone(c, level);
    return h_flex().id(`lv-${level}`).flex_none().gap(5).items_center().px(7).py(2).rounded(0).border(1).cursor_pointer().whitespace_nowrap()
      .font_family(c.mono).font_weight(600).text_size(10.5).line_height("16px")
      .border_color(on ? tone : c.btnLine).text_color(on ? tone : c.faint).hover((s) => s.bg(c.selected))
      .tooltip(on ? `Ocultar ${levelLabel(level)}` : `Mostrar ${levelLabel(level)}`)
      .on_click((_e, cx) => this.toggleLevel(level, cx))
      .child(levelLabel(level))
      .child(div().font_weight(400).text_color(c.muted).child(String(count)));
  }

  sourceTab(c, id) {
    const info = this.model.segmentInfo(id); // T36: BE / FE count their job servers
    const on = this.active === id;
    const isFile = id.startsWith("file:");
    const dot = !isFile && id !== ALL ? this.model.get(id)?.address : null;
    return h_flex().id(`src-${id}`).relative().flex_none().h(30).gap(6).px(10).items_center().rounded(0).cursor_pointer().whitespace_nowrap()
      .text_size(12).line_height("18px").text_color(on ? c.text : c.muted).hover((s) => s.text_color(c.text).bg(c.selected))
      .when(on, (el) => el.bg(c.card))
      .on_click((_e, cx) => this.setActive(id, cx))
      .tooltip(isFile ? this.model.get(id)?.path ?? "" : id === ALL ? "Todos los orígenes por instante" : (dot ? `${info.name} · ${info.state}${info.jobs ? ` + ${info.jobs} job` : ""}` : info.jobs ? `${info.jobs} servidor(es) iniciados como job` : "Sin servidor"))
      .child(div().max_w(200).truncate().font_family(isFile || id === ALL ? c.sans : c.mono).child(info.label))
      .child(div().font_family(c.mono).text_size(10.5).text_color(c.muted).child(String(info.count)))
      .when(isFile, (el) => el.child(div().id(`x-${id}`).size(16).flex().items_center().justify_center().rounded(0).text_color(c.muted).hover((s) => s.bg(c.raised).text_color(c.err))
        .tooltip("Cerrar este archivo (no se borra nada)").on_click((_e, cx) => { cx.stop_propagation(); this.closeFile(id, cx); }).child("×")))
      .when(on, (el) => el.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(c.accent)));
  }

  // S28: THREAD column header. REQ (the reqId) when the source format is canonical; in Todos, when every source that
  // has entries is canonical. Other formats keep THREAD.
  threadLabel(id) {
    const m = this.model;
    if (id !== ALL) return m.info(id)?.format === "canonical" ? "REQ" : "THREAD";
    const infos = [serverId("BE"), serverId("FE"), ...m.fileIds()].map((x) => m.info(x)).filter((i) => i && i.count > 0);
    return infos.length && infos.every((i) => i.format === "canonical") ? "REQ" : "THREAD";
  }

  headerRow(c, merged) {
    const h = (w, t) => div().flex_none().w(w).text_size(10.5).line_height("16px").text_color(c.muted).child(t);
    return h_flex().flex_none().h(24).pr(10).items_center().gap(8).border_b(1).border_color(c.line).font_family(c.mono).font_weight(600)
      .child(div().flex_none().w(3))
      .child(h(COLS.n, "#")).child(h(COLS.date, "DATE")).child(h(COLS.time, "TIME")).child(h(COLS.level, "LEVEL"))
      .child(h(COLS.thread, this.threadLabel(this.active))).child(h(COLS.logger, "LOGGER"))
      .when(merged, (el) => el.child(h(COLS.source, "SOURCE")))
      .child(div().flex_1().min_w(0).text_size(10.5).line_height("16px").text_color(c.muted).child("MESSAGE"));
  }

  keyOf(e) {
    return `${e.source ?? this.active}:${e.n}:${e.seq ?? ""}`;
  }

  row(c, e, merged) {
    const key = this.keyOf(e);
    const tone = this.tone(c, e.level);
    const on = this.selKey === key;
    const bg = on ? c.selected : e.level === "ERROR" || e.level === "FATAL" ? tint(c.err, "22") : e.level === "WARN" ? tint(c.warn, "1c") : null;
    const cell = (w, t, color) => div().flex_none().w(w).truncate().text_color(color ?? c.muted).child(t === "" ? " " : String(t));
    const extra = e.lines.length > 1 ? e.lines.length - 1 : 0;
    return h_flex().id(`r-${key}`).flex_none().w_full().h(20).pr(10).items_center().gap(8).cursor_pointer().overflow_hidden()
      .font_family(c.mono).text_size(12).line_height("18px")
      .when(Boolean(bg), (el) => el.bg(bg)).hover((s) => s.bg(on ? c.selected : c.hover))
      .on_click((_e, cx) => this.selectEntry(e, key, cx))
      .child(div().flex_none().w(3).h_full().bg(e.level === "UNKNOWN" || e.level === "TRACE" ? c.line : tone))
      .child(cell(COLS.n, merged ? e.seq : e.n, c.faint))
      .child(cell(COLS.date, entryDate(e) || "—", entryDate(e) ? c.muted : c.faint)) // T43: a time-only line shows the day it was anchored to
      .child(cell(COLS.time, e.time || "—", e.time ? c.muted : c.faint))
      .child(cell(COLS.level, levelLabel(e.level), tone))
      .child(cell(COLS.thread, e.thread, c.muted))
      .child(cell(COLS.logger, e.logger, c.muted))
      .when(merged, (el) => el.child(cell(COLS.source, e.sourceLabel ?? "", c.accentSoft)))
      .child(h_flex().flex_1().min_w(0).gap(6).overflow_hidden()
        .child(div().min_w(0).truncate().text_color(e.level === "ERROR" || e.level === "FATAL" ? c.err : c.text).child(e.message === "" ? " " : e.message))
        .when(extra > 0, (el) => el.child(div().flex_none().text_color(c.faint).child(`+${extra}`))));
  }

  // T35 (S31): an empty / error state as title (h2 13 / 600) + note (why), never a raw red line.
  state(c, title, why, tone) {
    return v_flex().flex_none().p(12).gap(4)
      .child(typo(div(), c, "h2").text_color(tone ?? c.text).child(title))
      .when(Boolean(why), (el) => el.child(typo(div(), c, "body").text_color(c.muted).child(why)));
  }

  // T41 / S31: an empty state as title + note (emptyLog's words).
  empty(c, e) { return this.state(c, e.title, e.note); }

  message(c, text, tone) {
    return div().flex_none().p(12).text_size(12.5).line_height("19px").text_color(tone ?? c.muted).child(text);
  }

  table(c) {
    const m = this.model;
    const id = this.active;
    const info = m.segmentInfo(id); // T36: a BE / FE segment holds its flujo server and its job servers
    const merged = id === ALL || Boolean(info.jobs);
    const all = m.segmentEntries(id);
    const f = compileFilter(this.filter.value());
    const rows = filterEntries(all, { levels: this.levels, text: f });
    const tail = sliceTail(rows, this.cap);
    let body;
    if (info.error) body = this.state(c, "No se pudo leer este origen", `${info.error}. Se vuelve a intentar con tail o con Actualizar.`, c.err);
    else if (!info.loaded) body = this.message(c, "Leyendo…");
    else if (!all.length) {
      const role = m.get(id)?.role;
      body = this.empty(c, emptyLog({ jobs: info.jobs, role, address: role ? m.get(id).address : null, all: merged })); // T41 / S31: title + note
    } else if (!rows.length) body = this.empty(c, emptyLog({ filtered: true }));
    if (body) return v_flex().id("table").flex_1().min_h(0).rounded(0).border(1).border_color(c.btnLine).bg(c.card).child(this.headerRow(c, merged)).child(body);
    const kids = [];
    if (tail.older > 0) {
      kids.push(h_flex().id("older").flex_none().h(24).px(10).gap(8).items_center().cursor_pointer().text_size(12).text_color(c.accentSoft).hover((s) => s.bg(c.selected))
        .on_click((_e, cx) => { this.cap += ROWS; this.auto = false; cx.notify(); })
        .child(`↑ Mostrar ${Math.min(ROWS, tail.older)} más antiguas (${tail.older} sin dibujar)`));
    }
    for (const e of tail.rows) kids.push(this.row(c, e, merged));
    kids.push(div().id("rows-end").flex_none().w_full().h(1));
    if (this.auto) this.scroll.scroll_to_item(kids.length - 1);
    const handle = this.scroll;
    return v_flex().id("table").flex_1().min_h(0).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden()
      .child(this.headerRow(c, merged))
      .child(v_flex().id("rows").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(handle)
        .on_scroll_wheel((e, cx) => {
          if ((e.delta?.y ?? 0) > 0) { if (this.auto) { this.auto = false; cx.notify(); } }
          else if (!this.auto && handle.offset().y + handle.viewport_size().height >= handle.content_size().height - 1) { this.auto = true; cx.notify(); }
        })
        .children(kids));
  }

  searchPanel(c) {
    const s = this.search;
    const kids = [];
    if (s.loading) kids.push(this.message(c, `Buscando «${s.query}» en todo ${s.source}…`));
    else if (s.error) kids.push(this.state(c, "La búsqueda falló", `${s.error}. Revisa el filtro o vuelve a la tabla.`, c.err));
    else if (!s.hits.length) kids.push(this.state(c, "Sin coincidencias", `«${s.query}» no aparece en ${s.source}.`)); // T41 / S31: title + note
    else {
      for (const h of s.hits) {
        const lv = parseText(h.text).entries[0]?.level ?? "UNKNOWN";
        const tone = this.tone(c, lv);
        kids.push(h_flex().id(`hit-${h.line}`).flex_none().w_full().h(20).pr(10).items_center().gap(8).cursor_pointer().overflow_hidden().font_family(c.mono).text_size(12).line_height("18px")
          .hover((x) => x.bg(c.hover))
          .on_click((_e, cx) => this.selectEntry({ n: h.line, level: lv, text: h.text, lines: [h.text], message: h.text, source: "search", sourceLabel: s.source }, `hit:${h.line}`, cx))
          .child(div().flex_none().w(3).h_full().bg(lv === "UNKNOWN" ? c.line : tone))
          .child(div().flex_none().w(COLS.n + 20).text_color(c.accentSoft).child(`línea ${h.line}`))
          .child(div().flex_1().min_w(0).truncate().text_color(lv === "ERROR" || lv === "FATAL" ? c.err : c.text).child(h.text === "" ? " " : h.text)));
      }
    }
    return v_flex().id("search").flex_1().min_h(0).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden()
      .child(h_flex().flex_none().h(28).px(10).gap(8).items_center().border_b(1).border_color(c.line)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.text)
          .child(s.loading ? "Búsqueda en todo el archivo" : `Búsqueda en todo ${s.source}: ${s.hits.length}${s.total > s.hits.length ? ` de ${s.total}` : ""} coincidencias para «${s.query}»${s.regex ? " (regex)" : ""}`))
        .child(btn(c, "close-search", "Volver a la tabla", { onClick: (_e, cx) => { this.search = null; cx.notify(); } }).px(8).py(2)))
      .child(v_flex().id("hits").flex_1().min_h(0).overflow_y_scrollbar().children(kids));
  }

  detailPanel(c) {
    const e = this.sel;
    const tone = this.tone(c, e.level);
    return v_flex().id("detail").flex_none().h(170).gap(6).p(8).rounded(0).border(1).border_color(c.btnLine).bg(c.card)
      .child(h_flex().flex_none().min_w(0).gap(10).items_center()
        .child(div().flex_none().font_family(c.mono).font_weight(700).text_size(12).text_color(tone).child(levelLabel(e.level)))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).text_color(c.muted)
          .child([`#${e.seq ?? e.n}`, e.sourceLabel, [entryDate(e), e.time].filter(Boolean).join(" "), e.thread && `[${e.thread}]`, e.logger].filter(Boolean).join(" · ")))
        .child(div().flex_none().text_size(11).text_color(c.faint).child(`${e.lines.length} ${e.lines.length === 1 ? "línea" : "líneas"}`))
        .child(btn(c, "copy-entry", this.copied ? "✓ Copiado" : "Copiar", { onClick: (_e, cx) => this.copyEntry(cx) }).px(8).py(2))
        .child(btn(c, "close-detail", "Cerrar", { onClick: (_e, cx) => { this.sel = null; this.selKey = ""; cx.notify(); } }).px(8).py(2)))
      .child(div().flex_1().min_h(0).overflow_hidden().child(Editor.new(this.detail).size_full().text_size(12)));
  }

  // C30: no project: an explicit state, no sources and no data.
  noProject(c) {
    if (this.windowed) return this.framed(c, v_flex().id("root").flex_1().min_h(0).p(10).gap(8).font_family(c.sans).text_color(c.text)
      .child(div().flex_none().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text).child("Sin proyecto"))
      .child(div().text_size(12.5).line_height("19px").text_color(c.muted).child("Abre los logs desde una pestaña o una sesión dentro de un proyecto (Ctrl+Shift+G).")));
    return v_flex().id("root").size_full().min_h(0).p(10).gap(8).font_family(c.sans).text_color(c.text)
      .child(div().flex_none().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text).child("Logs · Sin proyecto"))
      .child(div().text_size(12.5).line_height("19px").text_color(c.muted).child("Sin proyecto. Abre los logs desde una pestaña dentro de un proyecto (paleta: «Logs: servidores y archivos»)."));
  }

  // T36: the project's name for the window title: the one the inspector published with the job servers (T32 projectNameOf), else the folder's.
  projectName() { return this.projName || leaf(this.root) || "proyecto"; }

  // T36 (S28 + S18): the window chrome (winchrome.js). `↗ keep` re-opens it under a key (it comes back after a restart); this unkeyed copy then closes.
  framed(c, body) {
    const title = this.root ? `Logs · ${this.projectName()}` : "Logs";
    const spec = this.root ? { mod: "flujo-logs", kind: "window", key: toolWindowKey("flujo-logs", this.root), width: 0.9, height: 0.85, props: { root: this.root, kept: true } } : null;
    return windowFrame(c, { id: "logs-win", icon: "mods/flujo-logs/icons/logs.svg", title, tip: this.root || title, spec, body, afterKeep: () => { if (!this.kept) closeWindow(); } });
  }

  render(cx) {
    const c = tokens();
    this.register();
    if (!this.root) return this.noProject(c);
    if (!checking()) this.syncServers(cx);
    const id = this.active;
    const info = this.model.segmentInfo(id) ?? this.model.info(serverId("BE")); // T36: BE / FE with their job servers
    const all = this.model.segmentEntries(id);
    const f = compileFilter(this.filter.value());
    const counts = countLevels(all, f);
    const canSearch = id.startsWith("file:") && !f.empty && !f.error;
    const sources = [ALL, serverId("BE"), serverId("FE"), ...this.model.fileIds()]; // T41 / S31: Todos / BE / FE (then the files), as the inspector's segments
    const notice = info.notice && Date.now() - info.notice.at < 60000 ? info.notice.text : "";
    const page = v_flex().id("root").when(!this.windowed, (el) => el.size_full()).when(this.windowed, (el) => el.flex_1()).min_h(0).p(10).gap(8).font_family(c.sans).text_color(c.text)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .when(!this.windowed, (el) => el.child(div().flex_none().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text).child(`Logs · ${leaf(this.root) || "proyecto"}`)))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).tooltip(this.root).child(this.root || "Sin proyecto"))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.muted).child(`${all.length} entradas${info.format && id !== ALL ? ` · ${info.format}` : ""}`))
        .child(btn(c, "reload", "Actualizar", { onClick: (_e, cx) => this.poll(cx, true) }).px(8).py(3).tooltip("Vuelve a leer ahora")))
      .child(origenBlock({ div, v_flex }, c, "logs", Boolean(this.origenOpen), (_e, cx2) => { this.origenOpen = !this.origenOpen; cx2.notify(); })) // S25: where the data comes from (collapsed)
      .child(h_flex().flex_none().min_w(0).gap(6).items_center()
        .child(this.field(c, this.pathBox))
        .child(btn(c, "open-typed", "Abrir", { onClick: (_e, cx) => this.openTyped(cx) }).px(10).py(4).tooltip("Abre la ruta escrita (también con Enter)"))
        .child(btn(c, "pick", "Abrir archivo…", { onClick: (_e, cx) => { this.pick(cx); } }).px(10).py(4))
        .child(this.toggle(c, "tail", "tail", this.tail, (_e, cx) => { this.tail = !this.tail; cx.notify(); }, "Lee de nuevo cada 2 s mientras la ventana se ve"))
        .child(this.toggle(c, "auto", "auto", this.auto, (_e, cx) => { this.auto = !this.auto; cx.notify(); }, "Sigue la última fila; al subir con la rueda se apaga")))
      .child(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap()
        .child(this.field(c, this.filter, { w: 280 }))
        .children(LEVEL_CHIPS.map((lv) => this.chip(c, lv, counts[lv], !this.levels || this.levels.has(lv))))
        .when(canSearch, (el) => el.child(btn(c, "search-file", "Buscar en todo el archivo", { onClick: (_e, cx) => this.searchFile(cx) }).px(8).py(3).tooltip("Select-String sobre el archivo completo")))
        .when(info.more, (el) => el.child(btn(c, "more", "Cargar más antiguas", { onClick: (_e, cx) => this.loadMore(cx) }).px(8).py(3).tooltip(`Hay ${info.hidden} entradas anteriores fuera de la ventana`))))
      .when(Boolean(f.error), (el) => el.child(div().flex_none().text_size(12).text_color(c.err).child(f.error)))
      .child(h_flex().id("sources").flex_none().min_w(0).items_end().gap(2).flex_wrap().children(sources.map((s) => this.sourceTab(c, s))))
      .when(Boolean(notice), (el) => el.child(div().flex_none().px(8).py(4).rounded(0).border(1).border_color(c.warn).text_size(12).text_color(c.warn).child(notice)))
      .when(Boolean(this.toast), (el) => el.child(div().flex_none().text_size(12).text_color(c.err).child(this.toast)))
      .child(this.search ? this.searchPanel(c) : this.table(c))
      .when(Boolean(this.sel), (el) => el.child(this.detailPanel(c)));
    if (!this.windowed) return page;
    return this.framed(c, page);
  }
}
