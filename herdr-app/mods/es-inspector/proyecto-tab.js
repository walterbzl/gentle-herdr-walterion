// es-inspector/proyecto-tab.js: the `Proyecto` tab of the inspector (flujo-agentes S27 / S29, contract C33; reshaped by gentle-unico T2 / S9, S12).
// It lists the project of the active tab (C30, `Sin proyecto` otherwise) BY COMPONENT: one simple section per folder that has its own manifest
// (backend/, frontend/, ...), each with
//   header         `backend/  · .NET 8 · PostgreSQL` and a role chip (backend | frontend | otro, detected from the stack)
//   Tecnologías    the technologies found in that folder
//   Dependencias   version lens (installed → latest; amber only when outdated, red when deprecated; other ecosystems `sin consulta`);
//                  collapsed by default, showing `N · M desactualizadas`
//   Skills sugeridas  the ones worth having for that folder's stack: ✓ installed / `falta` (suggestion only, installs nothing)
// A project is 1..N repos (proyecto/modelo.js): a monorepo (one repo, several component folders) or separate repos grouped by an optional
// `herdr-proyecto.json` at the root of any member repo; with more than one repo each section sits under its repo's header, and a missing
// path of the file is a warning.
// T45 (S40): the OpenSpec / OKF compliance block lives in its own tab (cumplimiento-tab.js, a subclass of this one that reuses the project
// resolution below).
// The pure parts are ./proyecto/*.js (tests: flujo/tests/proyecto). Nothing runs unless this tab shows, and there is no timer: it loads
// when the project changes, when the refresh button is pressed, and when it shows after 2 minutes. Only package names leave the machine
// (see ./proyecto/nota.js). The registry is asked by a separate node process (flujo/proyecto/deps-refresh.mjs, C36 item 4): the tab
// shows the cache at once and reads it again when it ends; the host thread never fetches.
// T46 (gentle-unico S31): what the tab last drew for a project (components, dependency tables, skills) is kept in memory and in
// data/proyecto/vista/<project>.json (proyecto/cache-vista.js): opening the tab again draws it at once, before any manifest walk; the walk
// then runs in the background, and the registry is neither read nor asked again while the manifests are unchanged and the last check
// is younger than its TTL (6 h). With tables to show, the status line says «actualizado hace …», never «consultando el registro…».

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home, appHome, spaces, panes, terminals, shared } from "herdr";
import { ProjectWatcher, slugOf } from "./project.js";
import { sharedProject, toolTabNoProject, PROYECTO_KEY, retryDelay } from "./shared.js";
import { projectIo } from "./projectio.js";
import { ORIGEN_LABEL, ORIGEN_HIDE_TIP, ORIGEN_SHOW_TIP } from "./origen.js";
import { tokens } from "./tokens.js";
import { PAD_X, chip, header, ICON, shell, spaced } from "./ui/kit.js";
import { detectStack } from "./proyecto/stack.js";
import { resolveProyecto, buildProyecto } from "./proyecto/modelo.js";
import { parseMap, scanInstalled, suggest, rowName, MAP_FILE } from "./proyecto/skills.js";
import { RegistryClient, parseNpmrc, resolveNpmrc, planRegistry, registryLines, registryFor, parseRange, analyze, analyzeLocal, sortRows, ageText, refreshRequestText, parseRefreshSummary, withRefreshErrors } from "./proyecto/deps.js";
import { createScanCache, ECO_LABEL } from "./proyecto/manifests.js";
import { PROYECTO_NOTA } from "./proyecto/nota.js";
import { VISTA_DIR, vistaFileName, manifestsSig, depsReusable, ageLine, packVista, unpackVista } from "./proyecto/cache-vista.js";

const MAP_LOCAL_FILE = "flujo/proyecto/skills-map.local.json";

const REFRESH_AFTER_MS = 120000;
const ROWS_SHOWN = 12;
const CHIPS_SHOWN = 8; // installed skills shown as chips per component; the rest sit behind a +N chip
const OUTDATED = ["major", "minor", "patch"];
const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";

const treeIo = {
  list: async (p) => (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() })),
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  stat: async (p) => { try { const s = await fs.stat(p); return { mtimeMs: s.mtimeMs ?? s.mtime?.getTime?.() ?? null }; } catch { return null; } },
};

// RB-12c: the manifest walk of each repo, kept with an mtime fingerprint (manifests.js): showing the tab again re-reads
// nothing while the tree is unchanged. Shared by every instance; the buttons ↻ drop the entry to force a new walk.
const scanCache = createScanCache();

// T46: the last drawn view of each project (lower-case root -> unpackVista's shape), shared by every instance; the file is the copy
// that survives a restart or a hot reload.
export const vistaMemory = new Map();
const vistaKey = (root) => fwd(root).toLowerCase();

// Only the registry lines of an .npmrc are kept (registryLines drops credentials before anything else happens).
async function npmrcAt(path) {
  try { return parseNpmrc(registryLines(await fs.readFile(path, "utf8")).join("\n")); } catch { return null; }
}

export class ProyectoTab {
  constructor() {
    this.root = "";
    this.gen = 0;
    this.st = {};
    this.depsOpen = {}; // component key -> its dependencies are shown (collapsed by default: S12, calm)
    this.onlyOld = false;
    this.showAll = {};
    this.origenOpen = false;
    this.toast = "";
    this.waitProject = false;
    this.depsBusy = new Map(); // project root -> the load generation whose dependency refresh is running (A-M4)
  }

  // C30: the project of the active tab; a different one starts clean and loads its components.
  sync(cx) {
    let h = "";
    try { h = home(); } catch { h = ""; }
    this.homeDir = h;
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h });
    const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    // C36 item 14: the project es-tabs published for this very tab first; else our own watcher.
    const pub = sharedProject(shared(PROYECTO_KEY), tab?.id);
    const r = pub ? { root: pub, pending: false } : this.watch.get(snap, () => { try { cx.notify(); } catch { /* gone */ } });
    if (r.root) this.projectResolved();
    if (!pub && toolTabNoProject({ root: r.root, tab, panes: snap.panes })) this.retryProject(cx); // C36 item 5
    this.pending = Boolean(r.pending) && !r.root;
    if (r.pending && !this.waitProject) {
      this.waitProject = true;
      try { cx.timer.after(150, (cx2) => { this.waitProject = false; cx2.notify(); }); } catch { this.waitProject = false; }
    }
    if (r.root !== this.root) {
      this.root = r.root;
      this.gen++;
      this.st = {};
      this.showAll = {};
      this.depsOpen = {};
      if (r.root) this.loadAll(cx, true);
      return;
    }
    // shown again after a while: look again (the stamps tell the age); never in a loop (a load sets `at` at once)
    const mark = this.freshMark();
    if (this.root && mark?.at && !mark.loading && Date.now() - mark.at > REFRESH_AFTER_MS) this.loadAll(cx, true);
  }

  // The load whose stamp tells how old what is shown is (the compliance tab overrides it with its own).
  freshMark() { return this.st.stack; }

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

  // `quiet`: called while drawing (sync), where cx.notify() is not allowed; the loads notify when they finish.
  loadAll(cx, quiet = false) {
    this.loadStack(cx, quiet);
  }

  // The components of every repo of the loaded project, in drawing order.
  components() { return (this.st.stack?.data?.proyecto?.repos ?? []).flatMap((r) => r.components); }

  // Forget the cached walks of this project (every repo) before a new load.
  forgetScans() {
    scanCache.delete(fwd(this.root));
    for (const r of this.st.stack?.data?.proyecto?.repos ?? []) scanCache.delete(fwd(r.root));
  }

  // Commands from the inspector (main.js): `proyecto-toggle-deps` (opens / closes every component's dependencies), `proyecto-refresh` and
  // `proyecto-refresh-deps` (keys.json can bind them).
  command(name, cx) {
    if (name === "toggle-deps") {
      const comps = this.components();
      const anyOpen = comps.some((x) => this.depsOpen[x.key]);
      this.depsOpen = Object.fromEntries(comps.map((x) => [x.key, !anyOpen]));
      cx.notify();
      return;
    }
    if (name === "refresh-deps" && this.root) { this.loadDeps(cx, true); return; } // ↻ of Dependencias, from a key
    if (name === "refresh" && this.root) { this.forgetScans(); this.gen++; this.st = {}; this.showAll = {}; this.forceNext = true; this.loadAll(cx); cx.notify(); }
  }

  toggleDeps(key, cx) {
    this.depsOpen[key] = !this.depsOpen[key];
    cx.notify();
  }

  // The tab strip's count: this tab has none (the compliance level badge is on the Cumplimiento OpenSpec tab, T45).
  count() { return ""; }

  // S16: the contract of the inspector's tabs (constructor(host), render(cx), count(), command(name, cx)): the project is resolved and its panel drawn.
  render(cx) {
    this.sync(cx);
    return this.panel(tokens(), cx);
  }

  // ---- loads (each ignores its answer when the project changed meanwhile) ----

  // `fresh`: forget the cached walks of this project first (the ↻ buttons); the automatic loads use the cache.
  // The project (proyecto/modelo.js): the repo(s) of the C30 root, each walked by manifests.js, turned into components.
  // T46: the last drawn view first (memory at once, else one file read), the walk in the background; the dependencies are only checked
  // again when the manifests changed, the last check is 6 h old or did not end clean, or the ↻ button asked (forceNext).
  loadStack(cx, quiet = false, fresh = false) {
    const gen = this.gen;
    const root = this.root;
    const forced = fresh || Boolean(this.forceNext);
    this.forceNext = false;
    if (fresh) this.forgetScans();
    const t0 = Date.now();
    this.tiempos = { inicio: t0 };
    const mem = vistaMemory.get(vistaKey(root));
    if (mem && !this.st.stack?.data) { this.applyVista(mem); this.tiempos.vista = 0; }
    this.st.stack = { ...(this.st.stack ?? {}), loading: true, at: Date.now() };
    if (!quiet) cx.notify();
    if (!mem) {
      cx.spawn(async (cx) => {
        let v = null;
        try { v = unpackVista(await fs.readFile(`${fwd(appHome())}/${VISTA_DIR}/${vistaFileName(root)}`, "utf8"), root); } catch { v = null; }
        if (!v || gen !== this.gen || this.st.stack?.data) return; // nothing kept, another project, or the walk was quicker
        vistaMemory.set(vistaKey(root), v);
        this.applyVista(v);
        this.tiempos.vista = Date.now() - t0;
        cx.notify();
      });
    }
    cx.spawn(async (cx) => {
      let st;
      try {
        const t0 = Date.now();
        const grupo = await resolveProyecto({ root, io: treeIo, slugOf });
        const results = await Promise.all(grupo.repos.filter((r) => r.exists).map(async (r) => {
          if (fresh) scanCache.delete(fwd(r.root));
          try {
            const data = await detectStack(r.root, treeIo, () => Date.now(), { cache: scanCache });
            return { root: r.root, stack: data };
          } catch (e) { return { root: r.root, error: String(e?.message ?? e) }; }
        }));
        const proyecto = buildProyecto(grupo, results);
        const manifests = proyecto.repos.flatMap((r) => r.components.flatMap((x) => x.manifests));
        st = { loading: false, at: Date.now(), data: { proyecto, manifests }, ms: Date.now() - t0 };
      } catch (e) { st = { loading: false, at: Date.now(), error: String(e?.message ?? e) }; }
      if (gen !== this.gen) return;
      this.st.stack = st;
      this.tiempos.stack = Date.now() - t0;
      cx.notify();
      this.loadSkills(cx);
      if (!forced && st.data && depsReusable(this.st.deps, manifestsSig(st.data.manifests))) { this.tiempos.deps = "caché"; this.saveVista(cx); return; }
      this.loadDeps(cx, false);
    });
  }

  // T46: draw a kept view (vistaMemory / the file); what is already loaded wins, and a running load keeps its flags.
  applyVista(v) {
    const cur = this.st.stack ?? {};
    this.st.stack = { loading: Boolean(cur.loading), at: cur.at ?? v.stack.at ?? v.at, data: v.stack.data, cached: true };
    if (v.deps && !this.st.deps?.tables) this.st.deps = { ...v.deps, loading: false, cached: true };
    if (v.skills && !this.st.skills?.byComp) this.st.skills = { ...v.skills, loading: false, cached: true };
  }

  // T46: keep what is drawn now (memory at once, the file in order: each write waits for the previous one and writes the newest view).
  // Parts still loading keep their last finished copy.
  saveVista(cx) {
    const root = this.root;
    if (!root || !this.st.stack?.data || this.st.stack.cached) return;
    const key = vistaKey(root);
    const prev = vistaMemory.get(key);
    const done = (p) => (p && !p.loading ? p : null);
    const deps = done(this.st.deps)?.tables ? this.st.deps : prev?.deps ?? null;
    const skills = done(this.st.skills)?.byComp ? this.st.skills : prev?.skills ?? null;
    const now = Date.now();
    const tiempos = { ...(this.tiempos ?? {}) };
    vistaMemory.set(key, unpackVista(packVista({ root, stack: this.st.stack, deps, skills, tiempos, now }), root));
    const before = this.savingVista ?? null; // the previous write (none yet: null)
    this.savingVista = new Promise((resolve) => {
      try {
        cx.spawn(async () => {
          try {
            if (before) await before;
            const v = vistaMemory.get(key);
            if (v) {
              const dir = `${fwd(appHome())}/${VISTA_DIR}`;
              const vistaFile = `${dir}/${vistaFileName(root)}`;
              const vistaText = packVista({ root, stack: v.stack, deps: v.deps, skills: v.skills, tiempos: v.tiempos, now: v.at });
              await fs.mkdir(dir, { recursive: true });
              await fs.writeFile(vistaFile, vistaText);
            }
          } catch { /* no copy on disk: the next open walks again */ }
          resolve();
        });
      } catch { resolve(); }
    });
  }

  // The suggested skills of each component (its own technologies, the skills of its repo); the team standard ("siempre") once.
  loadSkills(cx) {
    const gen = this.gen;
    const root = this.root;
    const comps = this.components();
    this.st.skills = { ...(this.st.skills ?? {}), loading: true };
    cx.spawn(async (cx) => {
      let st;
      try {
        let text = null;
        try { text = await fs.readFile(`${fwd(appHome())}/${MAP_FILE}`, "utf8"); } catch { text = null; }
        const mapping = text === null ? { map: {}, siempre: [], error: `No se encontró ${MAP_FILE}` } : parseMap(text);
        // T37 / C38: personal additions live in skills-map.local.json (same format; never shipped): their skills are added to
        // the shared map's, key by key, and to "siempre".
        let local = null;
        try { local = await fs.readFile(`${fwd(appHome())}/${MAP_LOCAL_FILE}`, "utf8"); } catch { local = null; }
        if (local !== null) {
          const extra = parseMap(local);
          for (const [k, v] of Object.entries(extra.map)) mapping.map[k] = [...new Set([...(mapping.map[k] ?? []), ...v])];
          mapping.siempre = [...new Set([...mapping.siempre, ...extra.siempre])];
          if (extra.error && !mapping.error) mapping.error = extra.error.replace("skills-map.json", "skills-map.local.json");
        }
        const io = { readdir: async (p) => (await fs.readdir(p)).map(String), exists: (p) => fs.exists(p) };
        const repoOf = (comp) => comp.manifests[0]?.repo || root;
        const installedBy = new Map();
        for (const rr of new Set([root, ...comps.map(repoOf)])) installedBy.set(rr, await scanInstalled({ home: this.homeDir, root: rr, io }));
        const own = { map: mapping.map, siempre: [] };
        const byComp = {};
        for (const comp of comps) byComp[comp.key] = suggest(comp.techs, own, installedBy.get(repoOf(comp)));
        const siempre = suggest([], { map: {}, siempre: mapping.siempre }, installedBy.get(root));
        st = { loading: false, at: Date.now(), error: mapping.error ?? "", byComp, siempre };
      } catch (e) { st = { loading: false, at: Date.now(), error: String(e?.message ?? e), byComp: {}, siempre: [] }; }
      if (gen !== this.gen) return;
      this.st.skills = st;
      if (this.tiempos) this.tiempos.skills = Date.now() - this.tiempos.inicio;
      cx.notify();
      this.saveVista(cx);
    });
  }

  // `force`: ask the registry again even for fresh cache entries (the ↻ button); else cache first, stale-while-revalidate.
  // C36 item 4: the cache is shown at once; what is missing / stale / forced is fetched by a node process outside the host
  // (flujo/proyecto/deps-refresh.mjs, fed by a request file with package names only) and the cache is read again when it
  // ends. One refresh per project at a time (A-M4: keyed by root; every run writes its own request file); no host fetch.
  // RB-12c: one table per manifest of every ecosystem (manifests.js); only npm packages are asked to the registry, the
  // other ecosystems show the installed version, labelled `sin consulta`. T2: the manifests of every repo of the project.
  loadDeps(cx, force) {
    const gen = this.gen;
    const root = this.root;
    const mans = this.st.stack?.data?.manifests ?? [];
    const sig = manifestsSig(mans);
    const busyKey = fwd(root).toLowerCase();
    if (this.depsBusy.get(busyKey) === gen) return; // this project's refresh is already running (another project's does not block)
    const prev = this.st.deps;
    this.st.deps = { ...(prev ?? {}), loading: true, error: "", t0: Date.now() };
    this.depsBusy.set(busyKey, gen);
    cx.notify();
    cx.spawn(async (cx) => {
      const t0 = Date.now();
      const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      let reqFile = "";
      try {
        const base = fwd(appHome());
        const cacheDir = `${base}/data/proyecto/registry`;
        await fs.mkdir(cacheDir, { recursive: true });
        const user = await npmrcAt(`${this.homeDir.replace(/\\/g, "/")}/.npmrc`);
        // the .npmrc of every folder from the repo root down to the package's, read once per run
        const rcMemo = new Map();
        const readRc = (repo, rel) => { const k = `${repo}|${rel}`; if (!rcMemo.has(k)) rcMemo.set(k, npmrcAt(`${repo || root}${rel ? `/${rel}` : ""}/.npmrc`)); return rcMemo.get(k); };
        const asks = [];
        const groups = [];
        for (const m of mans) {
          const rc = m.eco === "npm" ? await resolveNpmrc({ user, dir: m.dir, read: (rel) => readRc(m.repo, rel) }) : null;
          const rows = [];
          for (const d of m.deps) {
            let registry = null;
            if (m.eco === "npm" && !d.local && parseRange(d.spec).kind !== "skip") { registry = registryFor(d.name, rc); asks.push({ name: d.name, registry }); }
            rows.push({ ...d, registry });
          }
          groups.push({ key: m.key, dir: m.dir, label: m.label, tree: m.tree, eco: m.eco, file: m.file, name: m.name, lock: m.lock, deps: rows });
        }
        // the same name behind two registries is two cache entries (planRegistry)
        const plan = planRegistry(asks);
        for (const g of groups) for (const d of g.deps) if (d.registry) d.cacheKey = plan.keyOf(d.name, d.registry);
        const items = plan.items;
        // Reads the cache only: the network calls of this client are never made (cacheOnly), the node process fills the cache.
        const noNetwork = () => { throw new Error("el host no consulta el registro"); };
        const client = new RegistryClient({
          fetch: noNetwork,
          cache: { read: (f) => fs.readFile(`${cacheDir}/${f}`, "utf8"), write: noNetwork },
          sleep: () => new Promise(() => {}),
        });
        let firstMs = null;
        const show = (results, done, extra = {}) => {
          if (gen !== this.gen) return;
          if (firstMs === null) firstMs = Date.now() - t0;
          this.st.deps = { loading: !done, at: Date.now(), t0, firstMs, ms: Date.now() - t0, sig, groups, ...this.rowsOf(groups, results), ...extra };
          if (this.tiempos) { this.tiempos.depsFirst ??= Date.now() - this.tiempos.inicio; if (done) { this.tiempos.depsDone = Date.now() - this.tiempos.inicio; this.tiempos.depsMs = Date.now() - t0; } }
          cx.notify();
          if (done) this.saveVista(cx);
        };
        const first = await client.cacheOnly(items, { force });
        // Nothing to ask the registry: one show, done. Otherwise show the cache now (stale entries too) and let the process work;
        // two analyses in one synchronous stretch are too long for the host's script budget, the awaits below split them.
        if (!force && !first.stale.length) { show(first.results, true, { offline: false, fetched: 0, failed: 0, error: "" }); return; }
        show(first.results, false);
        if (this.tiempos) this.tiempos.pedidos = force ? items.length : first.stale.length;
        let results = first.results;
        let summary = null;
        let refreshError = "";
        if (force || first.stale.length) {
          try {
            const dir = `${base}/data/proyecto/requests`;
            await fs.mkdir(dir, { recursive: true });
            reqFile = `${dir}/${fwd(root).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(-60) || "proyecto"}-${runId}.json`;
            await fs.writeFile(reqFile, refreshRequestText({ cacheDir, force, items: force ? items : first.stale }));
            const r = await exec("node", [`${base}/flujo/proyecto/deps-refresh.mjs`, reqFile], { timeout: 150000 });
            summary = parseRefreshSummary(r.stdout);
            if (this.tiempos) this.tiempos.registro = summary?.ms ?? null;
            if (!summary) refreshError = `No se pudo actualizar en segundo plano${r.code ? ` (node terminó con ${r.code})` : ""}: se muestra la caché.`;
          } catch (e) {
            refreshError = `No se pudo actualizar en segundo plano (${String(e?.message ?? e).split("\n")[0]}): se muestra la caché.`;
          }
          if (gen !== this.gen) return;
          results = withRefreshErrors((await client.cacheOnly(items)).results, summary);
        }
        show(results, true, { offline: Boolean(summary?.offline), fetched: summary?.fetched ?? 0, failed: summary?.failed ?? 0, error: refreshError });
      } catch (e) {
        if (gen !== this.gen) return;
        this.st.deps = { ...(this.st.deps ?? {}), loading: false, at: Date.now(), error: String(e?.message ?? e) };
        cx.notify();
      } finally {
        if (this.depsBusy.get(busyKey) === gen) this.depsBusy.delete(busyKey);
        if (reqFile) { try { await fs.unlink(reqFile); } catch { /* already gone */ } }
      }
    });
  }

  // The analysis of every dependency (memoized in the state: render never re-parses packuments). npm rows are compared with
  // the registry (against the INSTALLED version when a lockfile gives it); the other ecosystems are `sin consulta`.
  rowsOf(groups, results) {
    let oldest = 0;
    for (const r of results.values()) if (r.data && (!oldest || r.fetchedAt < oldest)) oldest = r.fetchedAt;
    // T2: components often share a dependency (a QA copy, the same package in backend and frontend): each (package, range, installed) is analysed once
    // (an analysis walks every published version, and the host runs scripts far slower than node)
    const memo = new Map();
    const tables = groups.map((g) => ({
      key: g.key, dir: g.dir, label: g.label, tree: g.tree, eco: g.eco, file: g.file, name: g.name, lock: g.lock,
      rows: sortRows(g.deps.map((d) => {
        if (g.eco !== "npm") return { ...analyzeLocal(d), dev: d.dev, kind: d.kind, local: d.local, error: "", source: "" };
        const r = results.get(d.cacheKey ?? d.name);
        const mk = `${d.cacheKey ?? d.name}|${d.spec}|${d.installed ?? ""}|${d.local ? 1 : 0}`;
        let a = memo.get(mk);
        if (!a) { a = analyze(d, r?.data ?? null, d.local, d.installed); memo.set(mk, a); }
        return { ...a, dev: d.dev, kind: d.kind, local: d.local, installedFrom: d.installedFrom, catalog: d.catalog, error: r?.error && !r?.data ? r.error : "", source: r?.source ?? "" };
      })),
    }));
    return { tables, oldest };
  }

  // ---- drawing ----

  tint(c, tone) { return { ok: c.ok, warn: c.warn, err: c.err, info: c.info, muted: c.muted, faint: c.faint }[tone] ?? c.muted; }

  note(c, text, tone) {
    return div().flex_none().min_w(0).py(4).text_size(12).line_height("17px").text_color(tone ? this.tint(c, tone) : c.muted).child(text);
  }

  // The small mono caption of a part of a component section (TECNOLOGÍAS, SKILLS SUGERIDAS).
  caption(c, text) {
    return div().flex_none().font_family(c.mono).font_weight(600).text_size(10.5).line_height("14px").text_color(c.muted).whitespace_nowrap().child(spaced(text));
  }

  techChip(c, comp, t) {
    const where = t.dirs.map((d) => d || "(raíz)").join(", ");
    return h_flex().id(`pc-${comp.key}-${t.id}`).flex_none().gap(5).items_center().px(9).py(3).rounded(0).border(1).border_color(c.lineStrong)
      .text_size(12).line_height("16px").whitespace_nowrap().tooltip(`${where}${t.via.length ? ` · ${t.via.join(", ")}` : ""}`)
      .child(div().text_color(c.text).child(t.label))
      .when(Boolean(t.version), (el) => el.child(div().max_w(84).truncate().font_family(c.mono).text_size(10.5).text_color(c.muted).child(String(t.version))));
  }

  // The tooling (lint, bundlers, package managers) stays out of the chips to keep the section short: a tooltip names it.
  techsPart(c, comp) {
    const tools = comp.techs.filter((t) => t.cat === "herramientas");
    const shown = comp.techs.filter((t) => t.cat !== "herramientas");
    return v_flex().flex_none().min_w(0).gap(8)
      .child(this.caption(c, "Tecnologías"))
      .child(comp.techs.length
        ? h_flex().flex_none().min_w(0).gap(6).flex_wrap().children(shown.map((t) => this.techChip(c, comp, t)))
          .when(tools.length > 0, (el) => el.child(div().id(`pt-more-${comp.key}`).flex_none().px(5).py(2).text_size(10.5).text_color(c.faint).tooltip(tools.map((t) => t.label).join(", ")).child(`+${tools.length} herramientas`)))
        : this.note(c, "No se detectó ninguna tecnología conocida en esta carpeta."));
  }

  skillRow(c, idp, r, i) {
    const names = r.ok && (r.spec.includes("*") || r.spec.includes("|")) ? r.names.join(", ") : rowName(r);
    return h_flex().id(`ps-${idp}-${i}`).flex_none().min_w(0).h(20).gap(6).items_center().text_size(12)
      .tooltip(r.ok ? `${r.names.join(", ")} · ${r.where.join(", ")}` : `No está instalada. Sugerida por: ${r.techs.join(", ")}`)
      .child(div().flex_none().w(34).font_family(c.mono).font_weight(600).text_size(10.5).text_color(r.ok ? c.ok : c.warn).child(r.ok ? "✓" : "falta"))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_color(r.ok ? c.text : c.warn).child(names))
      .child(div().flex_none().max_w(110).truncate().text_size(10.5).text_color(c.faint).child(r.ok ? r.where.join(" · ") : r.techs.join(", ")));
  }

  // An installed skill: a compact ✓ chip (the missing ones get their own row: they are what needs attention).
  skillChip(c, idp, r, i) {
    const names = r.spec.includes("*") || r.spec.includes("|") ? r.names.join(", ") : rowName(r);
    return h_flex().id(`psc-${idp}-${i}`).flex_none().gap(5).items_center().px(8).py(2).rounded(0).border(1).border_color(c.lineStrong)
      .text_size(10.5).line_height("15px").whitespace_nowrap().tooltip(`${r.names.join(", ")} · ${r.where.join(", ")} · sugerida por ${r.techs.join(", ")}`)
      .child(div().text_color(c.ok).font_weight(600).child("✓"))
      .child(div().max_w(150).truncate().font_family(c.mono).text_color(c.muted).child(names));
  }

  // `rows`: suggest()'s answer (the missing ones first); `idp`: unique id prefix.
  skillsPart(c, idp, rows, title = "Skills sugeridas") {
    const s = this.st.skills;
    if (!rows && s?.loading !== false) return v_flex().flex_none().min_w(0).gap(3).child(this.caption(c, title)).child(this.note(c, "Buscando skills…"));
    const list = rows ?? [];
    const missing = list.filter((r) => !r.ok);
    const have = list.filter((r) => r.ok);
    return v_flex().flex_none().min_w(0).gap(6)
      .child(this.caption(c, `${title}${list.length ? ` · ${missing.length} faltan de ${list.length}` : ""}`))
      .when(!list.length, (el) => el.child(this.note(c, "Nada que sugerir para este stack.")))
      .children(missing.map((r, i) => this.skillRow(c, idp, r, i)))
      .when(have.length > 0, (el) => el.child(h_flex().flex_none().min_w(0).gap(4).flex_wrap().mt(missing.length ? 4 : 0).children(have.slice(0, CHIPS_SHOWN).map((r, i) => this.skillChip(c, idp, r, i)))
        .when(have.length > CHIPS_SHOWN, (e2) => e2.child(div().id(`psc-more-${idp}`).flex_none().px(5).py(1).text_size(10.5).text_color(c.faint).tooltip(have.slice(CHIPS_SHOWN).map((r) => rowName(r)).join(", ")).child(`+${have.length - CHIPS_SHOWN} instaladas`)))));
  }

  // ---- dependencies with version lens ----

  // The dependency tables of one component (the keys of its manifests).
  tablesOf(comp) {
    const keys = new Set(comp.manifests.map((m) => m.key));
    return (this.st.deps?.tables ?? []).filter((t) => keys.has(t.key));
  }

  // `N · M desactualizadas` (S9 / S12): the collapsed line of Dependencias. -> { text, tone }
  depSummary(comp) {
    const s = this.st.deps;
    if (!s || (!s.tables && s.loading)) return { text: "leyendo…", tone: "faint" };
    if (!s.tables) return { text: s.error ? "sin datos" : "—", tone: "faint" };
    const rows = this.tablesOf(comp).flatMap((t) => t.rows);
    if (!rows.length) return { text: "sin dependencias", tone: "faint" };
    if (rows.every((r) => r.state === "sin-consulta")) return { text: `${rows.length} · sin consulta`, tone: "faint" };
    const old = rows.filter((r) => OUTDATED.includes(r.badge)).length;
    const dep = rows.filter((r) => r.deprecated).length;
    return { text: `${rows.length} · ${old} desactualizadas${dep ? ` · ${dep} deprecadas` : ""}`, tone: dep ? "err" : old ? "warn" : "muted" };
  }

  // installed → latest. Amber only when outdated, red when deprecated (the only "vulnerable" signal the registry gives), the rest neutral.
  lensCell(c, r) {
    const mono = (t, tone) => div().flex_none().font_family(c.mono).text_size(10.5).text_color(tone).child(t);
    const quiet = (t) => div().flex_none().text_size(10.5).text_color(c.faint).child(t);
    const wrap = h_flex().flex_none().gap(5).items_center().justify_end();
    if (r.state === "sin-consulta") return wrap.child(mono(r.installed ?? "—", c.muted)).child(quiet("sin consulta"));
    if (r.state === "omitida") return wrap.child(mono("—", c.faint));
    if (r.state === "sin-datos") return wrap.child(mono(r.installed ?? r.spec, c.muted)).child(quiet("sin datos"));
    const from = r.installed ?? r.satisfying ?? r.spec;
    if (r.deprecated) return wrap.child(mono(from, c.err)).child(div().flex_none().text_size(10.5).text_color(c.err).child("deprecada"));
    if (OUTDATED.includes(r.badge)) return wrap.child(mono(from, c.muted)).child(mono("→", c.warn)).child(mono(r.latest ?? "—", c.warn));
    return wrap.child(mono(from, c.muted)).child(quiet("al día"));
  }

  lensRow(c, t, r, i) {
    const inst = r.installed ? ` · instalada ${r.installed}${r.installedFrom === "lock" ? " (lockfile)" : r.installedFrom === "manifest" ? " (versión fijada)" : ""}` : "";
    const tip = r.state === "sin-consulta" ? `${r.name}: sin consulta (no se pregunta al registro de ${ECO_LABEL[t.eco] ?? t.eco}); ${r.installed ? `versión instalada ${r.installed}${r.installedFrom === "lock" ? " (lockfile)" : " (fijada en el manifiesto)"}` : "sin versión fija ni lockfile"}`
      : r.state === "omitida" ? `${r.spec}: no es una versión del registro (${r.note})`
      : r.error ? `${r.name}: ${r.error}` : r.deprecated ? `Deprecada: ${r.deprecated}` : r.partial ? `${r.name}: paquete muy grande, solo se leyeron sus dist-tags (la versión que cumple es aproximada)` : `${r.name}${r.dev ? " (dev)" : ""} · rango ${r.spec}${r.satisfying ? ` · cumple ${r.satisfying}` : ""}${r.kind && r.kind !== "dependencies" && r.kind !== "devDependencies" ? ` · ${r.kind}` : ""}${inst}`;
    const line = h_flex().id(`pd-${t.key}-${i}`).flex_none().min_w(0).h(19).gap(6).items_center().text_size(12).tooltip(tip)
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_color(r.deprecated ? c.err : c.text).child(`${r.name}${r.deprecated ? " ⚠" : ""}`))
      .child(this.lensCell(c, r));
    if (!r.prerelease) return line;
    return v_flex().flex_none().min_w(0).child(line)
      .child(div().pl(8).h(14).truncate().font_family(c.mono).text_size(10.5).text_color(c.faint).child(`prerelease ${r.prerelease} (${r.prereleaseTag})`));
  }

  // The rows of one component's tables (shown when its Dependencias line is open).
  depsRows(c, comp) {
    const tables = this.tablesOf(comp).filter((t) => t.rows.length);
    return v_flex().flex_none().min_w(0).gap(4).pl(14)
      .child(h_flex().id(`pd-only-${comp.key}`).flex_none().self_start().gap(4).items_center().px(6).py(1).rounded(0).border(1).cursor_pointer().text_size(10.5)
        .border_color(this.onlyOld ? c.accent : c.btnLine).text_color(this.onlyOld ? c.accentSoft : c.muted).hover((s2) => s2.bg(c.selected))
        .tooltip("Muestra solo las que no están al día").on_click((_e, cx2) => { this.onlyOld = !this.onlyOld; cx2.notify(); }).child("solo desactualizadas"))
      .children(tables.map((t, ti) => {
        const rows = this.onlyOld ? t.rows.filter((r) => r.deprecated || OUTDATED.includes(r.badge)) : t.rows;
        const more = !this.showAll[t.key] && rows.length > ROWS_SHOWN;
        const shown = more ? rows.slice(0, ROWS_SHOWN) : rows;
        const extra = t.eco !== "npm" ? `${ECO_LABEL[t.eco] ?? t.eco} · ${t.file}` : (comp.manifests.length > 1 || tables.length > 1 ? "package.json" : "");
        return v_flex().flex_none().min_w(0).gap(1)
          .when(Boolean(extra), (el) => el.child(div().flex_none().text_size(10.5).text_color(c.faint).tooltip(t.lock ? `lockfile: ${t.lock}` : "sin lockfile: la versión instalada es la fijada en el manifiesto, si la hay").child(`${extra}${t.lock ? ` · ${t.lock}` : ""}`)))
          .children(shown.map((r, i) => this.lensRow(c, t, r, i)))
          .when(more, (el) => el.child(div().id(`pd-more-${t.key}-${ti}`).flex_none().h(20).text_size(11).text_color(c.accentSoft).cursor_pointer().hover((s2) => s2.text_color(c.text))
            .on_click((_e, cx2) => { this.showAll[t.key] = true; cx2.notify(); }).child(`Mostrar las ${rows.length - ROWS_SHOWN} restantes`)))
          .when(!rows.length, (el) => el.child(this.note(c, "Todo está al día.")));
      }));
  }

  depsPart(c, comp) {
    const open = Boolean(this.depsOpen[comp.key]);
    const sum = this.depSummary(comp);
    const head = h_flex().id(`pd-h-${comp.key}`).flex_none().min_w(0).h(28).gap(8).items_center().cursor_pointer().rounded(0)
      .hover((s) => s.bg(c.selected)).on_click((_e, cx) => this.toggleDeps(comp.key, cx))
      .child(svg(ICON(open ? "chev-d" : "chev-r")).size(12).flex_none().text_color(c.muted))
      .child(this.caption(c, "Dependencias"))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(10.5).text_color(this.tint(c, sum.tone)).child(sum.text));
    return v_flex().flex_none().min_w(0).gap(3).child(head).when(open, (el) => el.child(this.depsRows(c, comp)));
  }

  // ---- components ----

  // `backend/  · .NET 8 · PostgreSQL`, its role chip, and its three parts.
  componentSection(c, comp) {
    const name = comp.label === "(raíz)" ? comp.label : `${comp.label}/`;
    // a long folder name leaves no room for the headline on the same line: it goes under the header
    const long = name.length > 18;
    const head = h_flex().flex_none().min_w(0).gap(8).items_center()
      .child(div().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(13).text_color(c.text).tooltip(comp.dir || "(raíz)").child(name))
      .child(chip(c, comp.role, { variant: "accent", mono: false, tip: "Rol detectado por el stack de la carpeta" }))
      .when(comp.tree.startsWith("wt:"), (el) => el.child(chip(c, comp.tree)))
      .when(!long, (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.muted).tooltip(comp.headline).child(comp.headline ? `· ${comp.headline}` : "")));
    return v_flex().id(`pcomp-${comp.key}`).flex_none().min_w(0).gap(12).pb(16).border_b(1).border_color(c.line)
      .child(head)
      .when(long && Boolean(comp.headline), (el) => el.child(div().flex_none().min_w(0).truncate().text_size(12).text_color(c.muted).child(`· ${comp.headline}`)))
      .child(this.techsPart(c, comp))
      .child(this.depsPart(c, comp))
      .child(this.skillsPart(c, comp.key, this.st.skills?.byComp?.[comp.key]));
  }

  repoHeader(c, repo, i) {
    return h_flex().id(`prepo-${i}`).flex_none().min_w(0).gap(8).items_baseline().mt(i ? 4 : 0)
      .child(div().flex_none().max_w(240).truncate().font_family(c.mono).font_weight(600).text_size(12).text_color(c.accentSoft).tooltip(repo.root).child(repo.name))
      .child(div().flex_none().text_size(10.5).text_color(c.faint).tooltip(repo.worktree ? `Worktree ${repo.worktree} del proyecto` : repo.holder ? "El repo que contiene herdr-proyecto.json (o el abierto)" : repo.root).child(repo.worktree ? "worktree" : "repo"))
      .when(!repo.exists, (el) => el.child(div().flex_none().text_size(10.5).text_color(c.warn).child("no existe")));
  }

  repoBody(c, repo, i, many) {
    const parts = [];
    if (many) parts.push(this.repoHeader(c, repo, i));
    if (!repo.exists) return parts;
    if (repo.error) parts.push(this.note(c, repo.error, "err"));
    else if (!repo.components.length) parts.push(this.note(c, many ? "Sin manifiestos reconocidos en este repo." : "No se encontró ningún manifiesto (package.json, *.csproj, pom.xml, go.mod, pyproject.toml, composer.json…)."));
    for (const comp of repo.components) parts.push(this.componentSection(c, comp));
    return parts;
  }

  // T46: the registry line. With tables to show (kept or just read) it tells their age (the oldest registry answer behind them) and,
  // while a check runs in the background, says so in words; «consultando el registro…» only while there is nothing to show yet.
  registryLine() {
    const s = this.st.deps;
    if (!s || s.offline) return null;
    if (s.tables) {
      const age = ageLine(s.oldest || s.at);
      if (!age) return s.loading ? { text: "revisando versiones nuevas en segundo plano", tone: "faint" } : null;
      return { text: s.loading ? `${age} · revisando versiones nuevas` : age, tone: "faint" };
    }
    return s.loading ? { text: "consultando el registro…", tone: "muted" } : null;
  }

  // The registry state (only when there is something to say) and the project's warnings.
  statusLines(c) {
    const s = this.st.deps;
    const lines = [];
    const reg = this.registryLine();
    if (s?.offline) lines.push(div().flex_none().px(6).py(2).self_start().rounded(0).border(1).border_color(c.warn).text_size(10.5).text_color(c.warn).tooltip("No se pudo llegar al registro: se muestra la copia guardada")
      .child(`sin conexión · caché ${s.oldest ? ageText(s.oldest) : "vacía"}`));
    else if (reg) lines.push(div().id("pr-registro").flex_none().text_size(10.5).text_color(this.tint(c, reg.tone)).tooltip("Versiones de npm: se guardan 6 h; ↻ vuelve a preguntar al registro").child(reg.text));
    if (s?.error && s.tables) lines.push(this.note(c, s.error, "err"));
    for (const w of this.st.stack?.data?.proyecto?.warnings ?? []) lines.push(this.note(c, w, "warn"));
    if (this.st.skills?.error) lines.push(this.note(c, this.st.skills.error, "err"));
    return lines;
  }

  originBlock(c, nota = PROYECTO_NOTA, id = "origen-proyecto") {
    const open = this.origenOpen;
    const toggle = div().id(id).flex_none().self_start().cursor_pointer().whitespace_nowrap().text_size(11).line_height("16px")
      .text_color(open ? c.text : c.muted).hover((s) => s.text_color(c.text)).tooltip(open ? ORIGEN_HIDE_TIP : ORIGEN_SHOW_TIP)
      .on_click((_e, cx) => { this.origenOpen = !this.origenOpen; cx.notify(); }).child(ORIGEN_LABEL);
    const col = v_flex().flex_none().min_w(0).gap(3).child(toggle);
    if (!open) return col;
    return col.child(v_flex().flex_none().min_w(0).gap(3).px(8).py(6).rounded(0).border(1).border_color(c.line).bg(c.canvas)
      .children(nota.map((line, i) => div().id(`${id}-${i}`).min_w(0).text_size(11).line_height("16px").text_color(c.muted).child(line))));
  }

  // The content under the header (stack per component, dependencies with version lens, skills): the Proyecto panel and, since T10 (S13),
  // the `Proyecto` section of the Docs y Reglas tab (reglas-tab.js) draw the same rows.
  bodyRows(c) {
    const s = this.st.stack;
    const p = s?.data?.proyecto;
    if (!s || (s.loading && !s.data)) return [this.note(c, "Analizando el proyecto…")];
    if (s.error) return [this.note(c, s.error, "err")];
    const many = p.repos.length > 1;
    const body = [...this.statusLines(c), ...p.repos.flatMap((repo, i) => this.repoBody(c, repo, i, many))];
    const siempre = this.st.skills?.siempre ?? [];
    if (siempre.length) body.push(this.skillsPart(c, "std", siempre, "Estándar del equipo"));
    body.push(div().flex_none().text_size(10.5).text_color(c.faint).child("Solo sugerencias: no se instala nada. Edita flujo/proyecto/skills-map.json."));
    return body;
  }

  // The tab's whole panel (it lays out its own scrolling).
  panel(c, cx) {
    const p = this.st.stack?.data?.proyecto;
    const shape = !p ? "" : p.shape === "repos" ? `${p.repos.length} repos` : p.shape === "worktrees" ? `${p.repos.length} worktrees` : p.shape === "monorepo" ? "monorepo" : "";
    const head = header(c, "pr-head", this.root ? `Proyecto · ${p?.nombre || leafOf(this.root)}` : "Proyecto", { tip: "Vuelve a leer todo (las dependencias vuelven a preguntar al registro)", tipTitle: p?.file || this.root || "",
      extra: shape ? chip(c, shape) : null,
      onRefresh: this.root ? (_e, cx2) => { this.forgetScans(); this.gen++; this.st = {}; this.showAll = {}; this.forceNext = true; this.loadAll(cx2); } : null });
    if (!this.root) {
      return shell(c, "proyecto-panel", [head], [v_flex().flex_none().px(PAD_X).pt(12).gap(8).child(this.originBlock(c))
        .child(this.note(c, this.pending ? "Detectando el proyecto…" : "Sin proyecto. Enfoca una terminal de la carpeta del proyecto para ver sus carpetas, tecnologías, dependencias y skills."))]);
    }
    const body = this.bodyRows(c);
    return v_flex().id("proyecto-panel").flex_1().min_h(0)
      .child(head)
      .child(v_flex().id("proyecto-scroll").flex_1().min_h(0).px(PAD_X).pt(12).pb(12).gap(14).overflow_y_scrollbar().child(this.originBlock(c)).children(body));
  }
}
