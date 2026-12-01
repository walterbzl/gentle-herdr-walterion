// es-inspector/logs-tab.js: the `Logs` tab of the inspector (flujo-agentes S23, contract C29): the compact view of the
// LogScope-style viewer. One source at a time (SV BE / SV FE / each file someone opened / Todos = merged by instant),
// rows TIME · LEVEL · message, level chips with counts, a text filter (plain or /regex/), a `tail` toggle, the list
// pinned to the newest row unless the wheel scrolls it up, a click on a row opens its whole entry, and `Expandir`
// opens the full view (mod flujo-logs) in a FLOATING window `Logs · <proyecto>` (T36 / S28: logswin.js, no tab, no focus change).
// T36: the job servers the list reads are published once per change as shared("flujo.logs.jobs") so that window reads them too.
// Sources (C17b root of the active tab's panes): the project's flujo servers (`hc read`) and the files picked with
// `+` (paths remembered per project in flujo/logs/<slug>.json (<slug> = project identity), shared with the full view, PATHS ONLY). Read-only.
// Nothing runs unless this tab shows: one timer chain (2 s) is armed from render while it does, and it ends when
// another tab is shown. T12b (A-M3): the chain reads the servers and the ACTIVE file every tick; the other files only under
// `Todos` and at most every 15 s (sources.js filePollIds), so no powershell is spawned per file per tick. The pure parts are the byte-identical copies ./logs.js, ./sources.js, ./model.js (tests:
// flujo/tests/logs).
// T44 (S39): above the source chips the tab shows the project's servers (servers-section.js: SV BE / SV FE with name, port,
// state, Detener / Reiniciar / Ver, the external-server state and the `Sin servidor` empty state).

import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, Input, InputState } from "gpui-base";
import * as fs from "fs/promises";
import { exec, hc, run, spaces, panes, terminals, home, appHome, checking, readTextFile, pickFiles, window, shared, setShared, openOverlay } from "herdr";
import * as herdrNs from "herdr"; // closeOverlay off the namespace (T36)
import { openLogsWindow } from "./logswin.js";
import { LEVELS, LEVEL_CHIPS, levelLabel, filterEntries, compileFilter, countLevels, sliceTail, badge, entryText } from "./logs.js";
import { slugOf, parseStore, storeText, addPathsInfo, filesLimitText, filePollIds, removePath, psArgs, deltaScript, emptyServerText } from "./sources.js";
import { pickByRole, pickServers } from "./servers-logic.js";
import { sharedServerLog, sharedProject, toolTabNoProject, LOGS_KEY, READ_AT_KEY, PROYECTO_KEY, JOBS_KEY, retryDelay } from "./shared.js";
import { LogModel, ALL, fileId, serverId } from "./model.js";
import { ProjectWatcher, migrateProjectData, BRANCH_LEAF } from "./project.js";
import { projectIo } from "./projectio.js";
import { origenBlock } from "./origen.js";
import { tokens, TOAST_MS } from "./tokens.js";
import { PAD_X, S, button, chip, header, segment, segmentGroup, spaced, emptyState } from "./ui/kit.js";
import { ServersSection, SEGMENTS, techOf, levelChips, rowTag, rowTone, serverCount } from "./servers-section.js";
import { leafOf } from "./proyecto/modelo.js";

const POLL_MS = 2000;
export const JOB_SLOW_MS = 4000; // T32: under Todos each job server's log is read at most this often (its own BE / FE segment reads it every tick)

// T32 (S30): the PROJECT name of the tab (header, tooltips): a root that is a worktree / branch folder (`main`, `qa`…, BRANCH_LEAF of the T23 resolver) inside a folder
// holding two or more such branch repos is named after that folder (ProyectoAlfa\main -> ProyectoAlfa), even when that folder also holds other repos (the RDD review worktrees
// `rdd-revision-N` that made the T23 group rule fail, so the resolver answered ProyectoAlfa\main). `children`: [{ name, repo }] of the root's parent. Pure.
export function projectNameOf(root, children) {
  const own = leafOf(root);
  if (!BRANCH_LEAF.test(own)) return own;
  const branches = (children ?? []).filter((c) => c?.repo && BRANCH_LEAF.test(String(c.name)));
  const mine = branches.some((c) => String(c.name).toLowerCase() === own.toLowerCase());
  const parent = String(root ?? "").replace(/\\/g, "/").replace(/\/+$/, "").replace(/\/[^/]*$/, "");
  return mine && branches.length >= 2 && leafOf(parent) ? leafOf(parent) : own;
}

// The children of the root's parent as projectNameOf wants them (read-only: readdir + exists of <child>/.git or .bare), [] when unreadable.
export async function branchSiblings(root, io) {
  const parent = String(root ?? "").replace(/\\/g, "/").replace(/\/+$/, "").replace(/\/[^/]*$/, "");
  if (!parent || !BRANCH_LEAF.test(leafOf(root))) return [];
  let names = [];
  try { names = (await io.readdir(parent)) ?? []; } catch { return []; }
  const out = [];
  for (const name of names.slice(0, 40)) {
    if (!BRANCH_LEAF.test(String(name))) continue; // only branch-named children matter
    let repo = false;
    for (const m of [".git", ".bare"]) { try { if (await io.exists(`${parent}/${name}/${m}`)) { repo = true; break; } } catch { /* not a repo */ } }
    out.push({ name: String(name), repo });
  }
  return out;
}
const ROWS = 50; // density: the last 50 rows, then `Ver más` (render-cheap: never more than cap rows are drawn)
const visible = () => window()?.visible !== false;
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(String(color)) ? `${color}${alpha}` : /^#[0-9a-f]{8}$/i.test(String(color)) ? `${String(color).slice(0, 7)}${alpha}` : color);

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

// T41 / S31: the empty states of a log list as title + note (Desktop): a segment without a server, without output yet, Todos without entries, an empty file,
// nothing matching the filter. Pure (tests: flujo/tests/logs/vacios-t41.test.mjs). The same words in flujo-logs/main.js.
export function emptyLog({ jobs = 0, role = null, address = null, all = false, filtered = false } = {}) {
  if (filtered) return { title: "Ninguna entrada coincide", note: "Cambia el filtro o activa más niveles." };
  if (jobs || (role && address)) return { title: "Sin salida todavía", note: "El servidor aún no escribió nada; se vuelve a leer cada 2 s." };
  if (role) return { title: `Sin servidor ${role}`, note: "La sesión lo inicia cuando haga falta." };
  if (all) return { title: "Aún no hay entradas", note: "Espera a los servidores del flujo o abre un archivo con + Archivo." };
  return { title: "El archivo no tiene entradas", note: "Se vuelve a leer mientras tail esté activo." };
}

export class LogsTab {
  constructor(host) {
    this.host = host ?? null; // T10: the inspector (it knows the shown tab and the Docs y Reglas tab that holds the Proyecto stack)
    this.root = "";
    this.deps = makeDeps(() => this.root);
    this.model = new LogModel(this.deps);
    this.files = [];
    this.fileAt = new Map(); // file source id -> when it was last read (A-M3: the slow refresh of the files that are not shown)
    this.techs = new Map(); // role -> { at, value }: the tech chip is worked out once (render must stay cheap: the log text is never scanned per frame)
    this.servers = new ServersSection(); // T44 / S39: the project's servers shown above the log list
    this.jobsKey = ""; // T32: the job servers whose logs the model reads now (JSON of jobSources)
    this.names = new Map(); // T32: root -> its project name (projectNameOf), "" while it is being read
    this.active = localStorage.getItem("logsSource") || ALL;
    this.levels = null;
    this.tail = true;
    this.auto = true;
    this.cap = ROWS;
    this.openKey = "";
    this.copied = false;
    this.toast = "";
    this.armed = false;
    this.polling = false;
    this.scroll = ScrollHandle.new();
    this.filter = InputState.new({ placeholder: "Filtrar: texto o /regex/" });
    this.filter.on("change", (_e, cx) => { this.cap = ROWS; this.auto = true; cx.notify(); });
  }

  // C30: the project of the active tab (project.js: known flow root / outermost project folder of the focused terminal,
  // or a tool tab's own root; never a Herdr space's folder). No project (or still detecting): no root, no data. A
  // different project starts a clean model with its own remembered files.
  sync(cx) {
    let h = "";
    try { h = home(); } catch { h = ""; }
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h });
    const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    // C36 item 14: the project es-tabs published for this very tab first; else our own watcher.
    const pub = sharedProject(shared(PROYECTO_KEY), tab?.id);
    const r = pub ? { root: pub, pending: false } : this.watch.get(snap, () => { try { cx.notify(); } catch { /* gone */ } });
    const root = r.root;
    if (root) this.projectResolved();
    if (!pub && toolTabNoProject({ root, tab, panes: snap.panes })) this.retryProject(cx); // C36 item 5
    // Still detecting the project (a tab or folder not seen yet): look again soon (the render context is not kept for later).
    if (r.pending && !this.waitProject) {
      this.waitProject = true;
      try { cx.timer.after(150, (cx2) => { this.waitProject = false; cx2.notify(); }); } catch { this.waitProject = false; }
    }
    if (root !== this.root) {
      this.root = root;
      this.model = new LogModel(this.deps);
      this.files = [];
      this.fileAt = new Map();
      this.openKey = "";
      this.jobsKey = "";
      this.servers.reset(); this.techs.clear();
      if (!this.model.get(this.active)) this.active = ALL;
      if (root) { this.loadStore(root, cx); this.servers.refreshExt(cx, root); }
    }
    if (!root) return;
    this.servers.refreshJobs(cx, this.host, root); // T24 (S24): the focused session's background-job servers (throttled; only while a job runs)
    const before = [serverId("BE"), serverId("FE")].map((id) => this.model.get(id).address).join("|");
    this.model.setServers(pickByRole(terminals(), root)); // A-L6: the same servers as the bar's rows
    const after = [serverId("BE"), serverId("FE")].map((id) => this.model.get(id).address).join("|");
    if (before !== after) this.poll(cx, true);
    this.syncJobs(cx, root);
  }

  // T32 (S30): the LOGS list reads the job servers the cards show (same dedupe against the flujo / external ports): each one's job-N.log is a source of the
  // model with its BE / FE role (jobRole), so Todos, BE and FE show their output with the same parsing, levels, filter and tail as a flujo server's.
  syncJobs(cx, root) {
    let want = [];
    if (this.servers.jobsFor(root)) {
      let list = [];
      try { list = pickServers(terminals() ?? [], root); } catch { list = []; }
      const extRoles = this.servers.ext && this.servers.ext.key === root ? this.servers.ext.byRole : {};
      want = this.servers.jobSources(this.servers.knownPorts(list, (r, a) => this.rawOf(r, a), extRoles));
    }
    const key = JSON.stringify(want);
    this.publishJobs(cx, root, want);
    if (key === this.jobsKey) return;
    this.jobsKey = key;
    this.model.setJobs(want);
    if (want.length && this.host?.tab === "servidores") this.poll(cx, true); // read them now only while the tab shows (its chain reads them after)
  }

  // T36: the floating logs window (flujo-logs) reads the same job servers from shared("flujo.logs.jobs") = { root, name, jobs }. Written only on a
  // real change (every setShared re-renders every mod) and only while there are jobs, or once to clear them; outside render (spawn).
  publishJobs(cx, root, jobs) {
    if (checking()) return;
    const name = this.names.get(root) || leafOf(root);
    const had = Boolean(this.pubJobs && this.pubJobs !== "[]");
    const list = JSON.stringify(jobs ?? []);
    if (list === "[]" && !had) { this.pubJobs = list; return; }
    const key = `${root}|${name}|${list}`;
    if (key === this.pubKey) return;
    this.pubKey = key;
    this.pubJobs = list;
    const value = { root, name, jobs: jobs ?? [] };
    try { cx.spawn(async () => { try { if (JSON.stringify(shared(JOBS_KEY) ?? null) !== JSON.stringify(value)) setShared(JOBS_KEY, value); } catch { /* shared state unavailable */ } }); } catch { /* the next change publishes */ }
  }

  // T36 (S28 + S18): Expandir opens the full view of THIS project in a floating window (logswin.js); the focus stays where it is.
  expand() {
    try { openLogsWindow(this.root, { openOverlay, closeOverlay: herdrNs.closeOverlay, shared, setShared }); }
    catch (e) { this.toast = `No se pudo abrir la ventana de logs: ${String(e?.message ?? e).split(/\r?\n/)[0]}`; }
  }

  // T32: the project's name for the header (projectNameOf), read once per root in the background; the folder's own name until then.
  projectName(root, cx) {
    if (!root) return "";
    const hit = this.names.get(root);
    if (hit !== undefined) return hit || leafOf(root);
    this.names.set(root, "");
    try {
      cx.spawn(async (cx2) => {
        let name = "";
        try { name = projectNameOf(root, await branchSiblings(root, projectIo)); } catch { name = ""; }
        this.names.set(root, name || leafOf(root));
        if (name && name !== leafOf(root)) cx2.notify();
      });
    } catch { this.names.set(root, leafOf(root)); }
    return leafOf(root);
  }

  // RB-12d / A-L1: the project resolved: the next unresolved spell starts at the first delay again.
  projectResolved() { this.retryN = 0; }

  // C36 item 5: a tool tab (API / SQL / Logs) whose project is not resolved yet (flujo/tabs.json not written): look again
  // after 1 s, 2 s, 4 s … 30 s (RB-12d / A-L1: backs off, see shared.js retryDelay) and redraw when it resolves; it ends once the
  // project is found or the shown tab is not such a tab. A resolved project starts the delays over (projectResolved).
  retryProject(cx) {
    if (this.retrying) return;
    this.retrying = true;
    try {
      cx.timer.after(retryDelay(this.retryN ?? 0), (cx2) => {
        this.retryN = (this.retryN ?? 0) + 1;
        this.retrying = false;
        const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
        if (this.watch) this.watch.reg = null; // read the registries again, not the 4 s old copy
        cx2.spawn(async (cx3) => {
          try { await this.watch?.resolveNow(snap); } catch { /* the next try */ }
          cx3.notify();
        });
      });
    } catch { this.retrying = false; }
  }

  storeFile(root) {
    return `${String(appHome()).replace(/\\/g, "/")}/flujo/logs/${slugOf(root)}.json`;
  }

  loadStore(root, cx) {
    cx.spawn(async (cx) => {
      let files = [];
      try {
        // B-M2: the list of before the project identity (`<leaf>.json`) is adopted once when it is this project's.
        if (!checking()) await migrateProjectData({ io: projectIo, appHome: appHome(), root, area: "logs", terms: terminals() });
        files = parseStore(await readTextFile(this.storeFile(root)));
      } catch { files = []; }
      if (root !== this.root) return;
      this.files = files;
      this.model.setFiles(files);
      this.restoreSource(); // A-L4: the source picked before the restart, now that its file exists
      await this.model.refresh();
      const at = Date.now();
      for (const id of this.model.fileIds()) this.fileAt.set(id, at);
      cx.notify();
    });
  }

  // A-L4: the choice kept in localStorage survives a restart: sync() falls back to Todos while the files are not loaded yet, and
  // this puts the stored source back once they are (a source that no longer exists stays on Todos).
  restoreSource() {
    let want = "";
    try { want = localStorage.getItem("logsSource") || ""; } catch { want = ""; }
    if (want && want !== this.active && (want === ALL || this.model.get(want))) this.active = want;
  }

  saveStore(cx) {
    const file = this.storeFile(this.root);
    const text = storeText(this.files);
    cx.spawn(async () => {
      try {
        await fs.mkdir(file.replace(/\/[^/]*$/, ""), { recursive: true });
        await fs.writeFile(file, text);
      } catch (e) { this.toast = `No se pudo guardar la lista de archivos: ${String(e?.message ?? e)}`; }
    });
  }

  async pick(cx) {
    if (!this.root) return;
    try {
      const picked = await pickFiles({ prompt: "Abrir log", multiple: true });
      if (!picked?.length) return;
      const { files, dropped } = addPathsInfo(this.files, picked);
      this.files = files;
      this.model.setFiles(this.files);
      if (dropped) { // A-L4: more than MAX_FILES: say so instead of dropping the rest silently
        this.toast = filesLimitText(dropped);
        try { cx.timer.after(TOAST_MS.error, (cx2) => { this.toast = ""; cx2.notify(); }); } catch { /* it stays until the next pick */ }
      }
      const last = picked.map((p) => fileId(p)).filter((id) => this.model.get(id)).pop();
      if (last) this.setActive(last, cx);
      this.saveStore(cx);
      this.poll(cx, true);
      cx.notify();
    } catch (e) { this.toast = `No se pudo abrir el selector: ${String(e?.message ?? e)}`; cx.notify(); }
  }

  closeFile(id, cx) {
    const s = this.model.get(id);
    if (!s?.path) return;
    this.files = removePath(this.files, s.path);
    this.model.setFiles(this.files);
    if (this.active === id) this.setActive(ALL, cx);
    this.saveStore(cx);
    cx.notify();
  }

  setActive(id, cx) {
    this.active = id;
    localStorage.setItem("logsSource", id);
    this.cap = ROWS;
    this.auto = true;
    this.openKey = "";
    cx.notify();
    this.poll(cx, true);
  }

  toggleLevel(level, cx) {
    const next = new Set(this.levels ?? LEVELS);
    if (next.has(level)) next.delete(level); else next.add(level);
    this.levels = next.size === LEVELS.length ? null : next;
    this.cap = ROWS;
    this.auto = true;
    cx.notify();
  }

  // The sources a poll reads: the servers (shared lines or `hc read`, cheap) every tick, the ACTIVE file every tick, the other
  // files only under Todos and at most every FILE_SLOW_MS (A-M3); a source never read is read once.
  pollIds(force) {
    const m = this.model;
    const servers = m.ids().filter((id) => m.get(id).kind === "server");
    const ids = servers.filter((id) => !m.get(id).loaded);
    if (this.tail || force) ids.push(...servers);
    ids.push(...filePollIds({
      files: m.fileIds().map((id) => ({ id, loaded: m.get(id).loaded })),
      active: String(this.active).startsWith("file:") ? this.active : null,
      showingAll: this.active === ALL, force, tail: this.tail, now: Date.now(), lastAt: this.fileAt,
    }));
    // T32: the job servers: each is read once; then, with tail on, those of the shown segment (its BE / FE: every tick; Todos: at most every JOB_SLOW_MS).
    const role = /^sv:(\w+)$/.exec(String(this.active))?.[1] ?? null;
    const now = Date.now();
    for (const id of m.jobIds()) {
      const s = m.get(id);
      if (!s.loaded) { ids.push(id); continue; }
      if (!(this.tail || force)) continue;
      if (!(this.active === ALL || (role && s.role === role))) continue;
      const last = this.fileAt.get(id);
      if (force || role || last === undefined || now < last || now - last >= JOB_SLOW_MS) ids.push(id);
    }
    return [...new Set(ids)];
  }

  poll(cx, force = false) {
    if (!this.root || (!force && !visible())) return;
    // T43 (S30): a source still being read (job-4.log, 9 MiB) is left out instead of holding every other source back: the old `polling` gate kept the
    // whole chain waiting on it, and the FE segment showed «Sin salida todavía · 0 de 0» while its job (326 lines) was already read.
    const ids = this.pollIds(force).filter((id) => !this.model.get(id)?.busy);
    if (!ids.length) return;
    const at = Date.now();
    for (const id of ids) if (id.startsWith("file:") || id.startsWith("job:")) this.fileAt.set(id, at);
    this.polling = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try { changed = await this.model.refresh(ids, () => { try { cx.notify(); } catch { /* gone */ } }); } catch { /* shown per source */ } // T43: each finished source redraws
      this.polling = false;
      if (changed) cx.notify();
    });
  }

  // One timer chain while the tab shows (render arms it; it ends by itself once another tab is shown).
  // `showing`: a function telling whether the Logs tab is the one shown.
  arm(cx, showing) {
    if (this.armed || !showing()) return;
    this.armed = true;
    try {
      cx.timer.after(POLL_MS, (cx) => {
        this.armed = false;
        if (!showing()) return;
        this.poll(cx);
        this.servers.refreshExt(cx, this.root); // T44: external servers (file + tasklist at most every 5 s), only while this tab shows
        this.arm(cx, showing);
      });
    } catch { this.armed = false; }
  }

  // T10 (S14): the tab strip's badge: how many servers the project has (flujo ones plus live external ones), "" until the project is known.
  count() {
    if (!this.root) return "";
    let list = [];
    try { list = pickServers(terminals() ?? [], this.root); } catch { list = []; }
    const extRoles = this.servers.ext && this.servers.ext.key === this.root ? this.servers.ext.byRole : {};
    // T24: the job servers of this project that no flujo / external server already shows (one per port).
    const jobs = this.servers.jobsFor(this.root) ? this.servers.jobList(this.servers.knownPorts(list, (r, a) => this.rawOf(r, a), extRoles)).length : 0;
    return serverCount(list, extRoles, jobs);
  }

  // A flujo server's raw log text, when the model's source for that role is that very terminal.
  rawOf(role, address) { const s = this.model.get(serverId(role)); return s?.address === address ? s.raw : ""; }

  // The chip of a server block: the project's stack first (cheap); else a guess from the END of its log, at most every 10 s while it finds nothing.
  techFor(role, raw) {
    const hit = this.techs.get(role);
    if (hit && (hit.value || Date.now() - hit.at < 10000)) return hit.value;
    const proyecto = this.host?.proyecto?.st?.stack?.data?.proyecto;
    const text = String(raw ?? "");
    const value = techOf(role, proyecto, text.length > 4000 ? text.slice(-4000) : text);
    this.techs.set(role, { at: Date.now(), value });
    return value;
  }

  // T10: the contract of the inspector's tabs: the whole panel for the shown tab. T34 (S31): render only draws: the project sync (with syncJobs), the
  // components' stack (tech chips) and the 2 s chain while it shows run in the inspector's sync pass (main.js syncPass); a host without one syncs here.
  render(cx) {
    if (!this.host?.syncPass) {
      this.sync(cx);
      this.host?.proyecto?.sync?.(cx);
      this.arm(cx, () => this.host?.tab === "servidores");
    }
    return this.panel(tokens(), cx);
  }

  command(name, cx) {
    if (name === "refresh") { this.poll(cx, true); this.servers.refreshExt(cx, this.root); this.servers.jobsAt = 0; this.servers.refreshJobs(cx, this.host, this.root); cx.notify(); }
  }

  // ---- drawing ----

  tone(c, level) {
    return { TRACE: c.faint, DEBUG: c.muted, INFO: c.info, WARN: c.warn, ERROR: c.err, FATAL: c.err, UNKNOWN: c.faint }[level] ?? c.muted;
  }

  srcChip(c, id) {
    const info = this.model.info(id);
    const on = this.active === id;
    const isFile = id.startsWith("file:");
    return h_flex().id(`lsrc-${id}`).flex_none().gap(6).items_center().px(10).h(S.chipH + 4).rounded(0).border(1).cursor_pointer().whitespace_nowrap()
      .text_size(12).line_height("16px").border_color(on ? c.accent : c.lineStrong).text_color(on ? c.text : c.muted)
      .hover((s) => s.bg(c.selected)).tooltip(isFile ? this.model.get(id)?.path ?? "" : id === ALL ? "Todos los orígenes por instante" : (this.model.get(id)?.address ? `${info.name} · ${info.state}` : "Sin servidor"))
      .on_click((_e, cx) => this.setActive(id, cx))
      .child(div().max_w(120).truncate().font_family(isFile || id === ALL ? c.sans : c.mono).child(info.label))
      .child(div().font_family(c.mono).text_size(11).text_color(c.muted).child(String(info.count)))
      .when(isFile && on, (el) => el.child(div().id(`lx-${id}`).px(2).rounded(0).text_color(c.muted).hover((s) => s.text_color(c.err)).tooltip("Cerrar este archivo (no se borra nada)")
        .on_click((_e, cx) => { cx.stop_propagation(); this.closeFile(id, cx); }).child("×")));
  }

  // ERROR n (red border) · WARN n (amber border) · INFO / DEBUG / OTRO neutral; a hidden level is quiet. Same 1px rounded-full chip as every tab.
  levelChip(c, level, count, on) {
    const variant = !on ? "quiet" : level === "ERROR" || level === "FATAL" ? "err" : level === "WARN" ? "warn" : "neutral";
    return chip(c, `${levelLabel(level)}${count > 0 ? ` ${count}` : ""}`, { variant, id: `llv-${level}`, max: 120, tip: `${on ? "Ocultar" : "Mostrar"} ${levelLabel(level)}`, onClick: (_e, cx) => this.toggleLevel(level, cx) });
  }

  row(c, e, key, cx) {
    const tone = this.tone(c, e.level);
    const bad = rowTone(e.level) === "err";
    const bg = bad ? tint(c.err, "22") : e.level === "WARN" ? tint(c.warn, "1c") : null;
    const open = this.openKey === key;
    // T10 (S14): dot · time · [BE]/[FE] · level · message; error and warn rows are coloured.
    const line = h_flex().id(`lr-${key}`).flex_none().w_full().min_w(0).h(30).items_center().gap(8).px(PAD_X).cursor_pointer().overflow_hidden()
      .font_family(c.mono).text_size(S.mono).line_height("18px").when(Boolean(bg), (el) => el.bg(bg)).hover((s) => s.bg(c.selected))
      .on_click((_e, cx2) => { this.openKey = open ? "" : key; this.copied = false; cx2.notify(); })
      .child(div().flex_none().size(9).rounded(0).bg(e.level === "UNKNOWN" || e.level === "TRACE" ? c.line : tone))
      .child(div().flex_none().w(68).whitespace_nowrap().text_color(e.time ? c.muted : c.faint).child(e.time ? e.time.slice(0, 8) : "—"))
      .when(this.active === ALL || String(this.active).startsWith("file:"), (el) => el.child(div().flex_none().w(30).whitespace_nowrap().text_color(c.muted).child(rowTag(e.sourceLabel))))
      .child(div().flex_none().w(50).whitespace_nowrap().font_weight(600).text_color(tone).child(levelLabel(e.level)))
      .child(div().flex_1().min_w(0).truncate().text_color(rowTone(e.level) ? tone : c.text).child(e.message === "" ? " " : e.message));
    if (!open) return line;
    return v_flex().id(`lo-${key}`).flex_none().w_full().min_w(0)
      .child(line)
      .child(v_flex().flex_none().min_w(0).gap(2).px(8).py(4).bg(c.canvas).rounded(0)
        .children(e.lines.slice(0, 14).map((l, i) => div().id(`ll-${key}-${i}`).min_w(0).font_family(c.mono).text_size(11).line_height("15px").text_color(c.muted).child(l === "" ? " " : l)))
        .when(e.lines.length > 14, (el) => el.child(div().text_size(11).text_color(c.faint).child(`… ${e.lines.length - 14} líneas más (Expandir para verlo entero)`)))
        .child(h_flex().mt(2).child(button(c, `lc-${key}`, this.copied ? "✓ Copiado" : "Copiar", { small: true, onClick: (_e, cx2) => { cx2.write_to_clipboard(entryText(e)); this.copied = true; cx2.notify(); } }))));
  }

  message(c, text, tone) {
    return div().flex_none().p(8).text_size(S.body).line_height(S.lhBody).text_color(tone ?? c.muted).child(text);
  }

  // The tab's whole panel (it lays out its own scrolling: the host does not wrap it in the scrolling panel).
  panel(c, cx) {
    // T10 (S14): `Servidores · <Proyecto>` and the bordered ↻ on the right (kit header).
    // T32 (S30): the PROJECT's name (ProyectoAlfa), not the worktree folder's (main): projectNameOf.
    const name = this.projectName(this.root, cx);
    const head = header(c, "sv-head", this.root ? `Servidores · ${name}` : "Servidores", { tip: "Vuelve a leer los servidores y sus logs", tipTitle: this.root ? `${name} · ${this.root}` : "", onRefresh: this.root ? (_e, cx2) => this.command("refresh", cx2) : null });
    const origen = origenBlock({ div, v_flex }, c, "logs", Boolean(this.origenOpen), (_e, cx2) => { this.origenOpen = !this.origenOpen; cx2.notify(); }); // S25: where the data comes from (collapsed)
    if (!this.root) {
      return v_flex().id("logs-panel").flex_1().min_h(0).child(head).child(v_flex().flex_1().min_h(0).px(PAD_X).pt(12).gap(10).child(origen)
        .child(emptyState(c, "logs-noproj", { title: "Sin proyecto", note: "Enfoca una terminal de la carpeta del proyecto para ver sus servidores y sus logs.", px: 0 }))); // T35: title + note
    }
    const m = this.model;
    const id = m.get(this.active) || this.active === ALL ? this.active : ALL;
    const info = m.segmentInfo(id); // T32: a BE / FE segment holds its flujo server and its job servers
    const all = m.segmentEntries(id);
    const f = compileFilter(this.filter.value());
    const counts = countLevels(all, f);
    const rows = filterEntries(all, { levels: this.levels, text: f });
    const tail = sliceTail(rows, this.cap);
    const sources = [...m.fileIds()]; // T10: the servers are the segmented control; only the opened files are chips
    let list;
    if (info.error) list = emptyState(c, "logs-err", { title: "No se pudo leer este origen", note: `${info.error}. Se vuelve a intentar en la próxima lectura (tail) o con ↻.`, tone: "err", px: 8 }); // T35: title + note
    else if (!info.loaded) list = this.message(c, "Leyendo…");
    else if (!all.length) {
      const s = m.get(id);
      list = emptyState(c, "logs-empty", { ...emptyLog({ jobs: info.jobs, role: s?.role, address: s?.address, all: id === ALL }), px: 8 }); // T41 / S31: title + note
    } else if (!rows.length) list = emptyState(c, "logs-nomatch", { ...emptyLog({ filtered: true }), px: 8 });
    if (!list) {
      const kids = [];
      if (tail.older > 0) {
        kids.push(h_flex().id("lolder").flex_none().h(S.rowH - 4).px(6).items_center().cursor_pointer().text_size(S.label).text_color(c.accentSoft).hover((s) => s.bg(c.selected))
          .on_click((_e, cx2) => { this.cap += ROWS; this.auto = false; cx2.notify(); }).child(`Ver más (${Math.min(ROWS, tail.older)} de ${tail.older})`));
      }
      tail.rows.forEach((e) => { kids.push(this.row(c, e, `${e.source ?? id}:${e.n}:${e.seq ?? ""}`, cx)); });
      kids.push(div().id("lrows-end").flex_none().w_full().h(1));
      if (this.auto) this.scroll.scroll_to_item(kids.length - 1);
      const handle = this.scroll;
      list = v_flex().id("lrows").flex_1().min_h(0).rounded(0).bg(c.card).overflow_y_scrollbar().track_scroll(handle)
        .on_scroll_wheel((e, cx2) => {
          if ((e.delta?.y ?? 0) > 0) { if (this.auto) { this.auto = false; cx2.notify(); } }
          else if (!this.auto && handle.offset().y + handle.viewport_size().height >= handle.content_size().height - 1) { this.auto = true; cx2.notify(); }
        })
        .children(kids);
    } else list = v_flex().flex_1().min_h(0).rounded(0).bg(c.card).child(list);
    const notice = info.notice && Date.now() - info.notice.at < 60000 ? info.notice.text : "";
    const levelRow = [...levelChips(counts).map((x) => x.level), ...LEVEL_CHIPS.filter((lv) => counts[lv] > 0 && !["ERROR", "WARN", "INFO"].includes(lv))];
    const body = v_flex().id("logs-body").flex_1().min_h(0).px(PAD_X).pt(12).pb(10).gap(10)
      .child(origen)
      .child(this.servers.view(c, this.root, terminals(), (role, address) => { const s = m.get(serverId(role)); return s?.address === address ? s.raw : ""; }, { tech: (role, raw) => this.techFor(role, raw), host: this.host })) // T44 / S39; T10: the blocks with their tech chip; T24: host = the focused session's jobs
      .child(h_flex().flex_none().min_w(0).mt(2).gap(10).items_center()
        .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(c.muted).child(spaced("Logs")))
        .child(segmentGroup(c, "lseg", SEGMENTS.map((sg) => segment(c, "lseg", { id: sg.id, label: sg.label, tip: sg.id === ALL ? "Todos los orígenes por instante" : `Solo ${sg.label === "BE" ? "Backend" : "Frontend"}` }, id === sg.id).on_click((_e, cx2) => this.setActive(sg.id, cx2)))))
        .child(div().flex_1().min_w(0))
        .child(button(c, "logs-add", "+ Archivo", { small: true, tip: "Abre un archivo de log (solo lectura; se recuerda para este proyecto)", onClick: (_e, cx2) => { this.pick(cx2); } }))
        .child(button(c, "logs-expand", "Expandir", { small: true, tip: "Abre la vista completa en una ventana flotante (no cambia de pestaña)", onClick: (_e, cx2) => { this.expand(); cx2.notify(); } })))
      .when(sources.length > 0, (el) => el.child(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap().children(sources.map((s) => this.srcChip(c, s)))))
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).h(32).px(10).items_center().rounded(0).border(1).border_color(c.lineStrong).bg(c.surface)
          .child(Input.new(this.filter).flex_1().min_w(0).text_size(13).font_family(c.mono).text_color(c.text)))
        .child(h_flex().id("ltail").flex_none().h(32).gap(6).items_center().px(12).rounded(0).border(1).cursor_pointer().text_size(13).line_height("16px")
          .border_color(this.tail ? c.accent : c.lineStrong).text_color(this.tail ? c.text : c.muted).hover((s) => s.border_color(c.accent))
          .tooltip("Lee de nuevo cada 2 s mientras este panel se ve").on_click((_e, cx2) => { this.tail = !this.tail; cx2.notify(); })
          .child(div().size(8).flex_none().rounded(4).when(this.tail, (el) => el.bg(c.accent)).when(!this.tail, (el) => el.border(1.5).border_color(c.muted)))
          .child("tail")))
      .when(Boolean(f.error), (el) => el.child(div().flex_none().text_size(12).text_color(c.err).child(f.error)))
      .child(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap().children(levelRow.map((lv) => this.levelChip(c, lv, counts[lv] ?? 0, !this.levels || this.levels.has(lv)))))
      .when(Boolean(notice), (el) => el.child(div().flex_none().px(10).py(4).rounded(0).border(1).border_color(c.warn).text_size(12).text_color(c.warn).child(notice)))
      .child(list)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center().text_size(12).font_family(c.mono).text_color(c.muted)
        .child(div().flex_1().min_w(0).truncate().child(`${rows.length} de ${all.length} entradas${info.format && id !== ALL ? ` · ${info.format}` : ""}${this.auto ? "" : " · auto-scroll apagado"}`))
        .when(info.more, (el) => el.child(div().id("lmore").flex_none().text_color(c.accent).cursor_pointer().hover((s) => s.text_color(c.text))
          .tooltip(`Hay ${info.hidden} entradas anteriores fuera de la ventana`).on_click((_e, cx2) => { cx2.spawn(async (cx3) => { for (const x of this.model.segmentIds(id)) await this.model.loadMore(x); cx3.notify(); }); }).child("Cargar más antiguas")))
        .when(!this.auto, (el) => el.child(div().id("lauto").flex_none().text_color(c.accent).cursor_pointer().hover((s) => s.text_color(c.text))
          .on_click((_e, cx2) => { this.auto = true; cx2.notify(); }).child("↓ ir al final"))))
      .when(Boolean(this.toast), (el) => el.child(div().flex_none().text_size(12).text_color(c.err).child(this.toast)));
    return v_flex().id("logs-panel").flex_1().min_h(0).child(head).child(body);
  }
}

// T10 (S13): the inspector Servidores tab is this restyled Logs tab.
export const ServidoresTab = LogsTab;
