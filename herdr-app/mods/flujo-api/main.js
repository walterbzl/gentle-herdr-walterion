// flujo-api: endpoint detector + tester (flujo-agentes S16, contract C22). A Herdr tab `API · <proyecto>`.
//
// Left: every endpoint the backend declares (Express / Hono, found by detect.js without running anything) and the
// ones of a Postman collection in the project, as a tree grouped by prefix (filter box, method colours, middleware
// tags such as jwtAuth, `dinámica` for template paths). Click = load it in the tester.
// Right: the tester. Method, base URL (remembered per project in flujo/api/<slug>.json, WITHOUT secrets: only the base
// URL and the headers that are not Authorization/cookies/tokens; default = port of the live BE flujo server, else the
// port the code says), path parameters, query, headers, the Authorization token (kept in memory ONLY, never written
// anywhere), a JSON body editor, Send (fetch, with the elapsed time), the response (status, time, pretty JSON/text),
// `Copiar respuesta`, `Copiar como curl` (the token value is left out unless `incluir token` is on).
// The right side has three views of the selected endpoint (S20, C27): `Probar` (the tester), `Código` (the route and
// its handler, the validation it calls and the Zod schema, read-only in this same tab, route line highlighted) and
// `Formatos` (Entrada esperada from Zod or `inferido`, Salida esperada from the handler/service envelopes with
// file:line, and the `Forma real` of the last response). The body editor starts with an example built from the schema.
// Nothing is executed to get them: schema.js reads the source text.
//
// Opening: palette entry `API: endpoints y probador` = `tab.new {mod:"flujo-api"}` (the tab renames itself `API ·
// <proyecto>`); the mod command `flujo-api.open` (key bindings: "<key>": "flujo-api.open") reaches a shown copy and
// opens one more API tab for ITS project; `tab.new {mod:"flujo-api", props:{root:"<folder>"}}` opens one for a folder.
// `props.view` ("codigo" | "formatos") opens that view of the right side; `props.select` ("GET /api/salud") loads that endpoint once detected; `props.send: true` also sends it, but only for a
// GET/HEAD (a deep link never fires a write by itself).
// The project: props.root, else the cwds of the active tab's panes (C17b), else, for the tab that only holds this
// mod, the other tabs of the space (most recently changed first) with chips to pick another one, or `Carpeta…`.
// Pure logic: ./detect.js and ./logic.js (tested in flujo/tests/api).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Textarea, TextareaState, Editor, EditorState } from "gpui-base";
import * as fs from "fs/promises";
import { hc, run, exec, spaces, panes, terminals, home, appHome, checking, readTextFile, nextCommand, pickFolder, theme, props as hostProps } from "herdr";
import { tokens, btn, TOAST_MS } from "./tokens.js";
import { windowed, windowFrame, toolWindowSpec, closeWindow } from "./winchrome.js";
import { ProjectWatcher, migrateProjectData } from "./project.js";
import { projectIo } from "./projectio.js";
import { origenBlock } from "./origen.js";
import { detectProject } from "./detect.js";
import { cacheFile, readCache, writeCache, sameFingerprint, parseScanStatus, scannedLabel, needsRevalidation } from "./scancache.js";
import { createProject, analyzeEndpoint, findErrorEnvelopes, highlightLines, flattenFields, exampleJson, shapeLines, shapeOfJson, sourceText } from "./schema.js";
import {
  METHOD_LIST, slugOf, leaf, liveBeTerminal, portFromLogs, defaultBase, shortPath, placeholders, buildRequest, curlOf,
  prettyBody, statusTone, sameRoot, canSaveMemory, methodTone, elapsedText, sizeText, defaultBody, memoryText, parseMemory, headersText, tabName, rootsRelate,
} from "./logic.js";
// T44: groups by the first real segment (also behind a `${prefix}` mount) and sub-tab labels that tell copies apart
import { groupEndpoints, sourceLabels } from "./api/vista.js";

const ICON = (n) => `mods/flujo-api/icons/${n}.svg`;
const TIMEOUT_MS = 30000;
const MANY = 60; // above this the groups start collapsed

const reader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};

export default class FlujoApi extends View {
  init(initProps, cx) {
    let props = initProps; // the host passes them through props() (the init argument can be empty)
    if (!props) { try { props = hostProps(); } catch { props = null; } }
    this.propsRoot = props?.root ? String(props.root) : "";
    this.propsSelect = props?.select ? String(props.select) : "";
    this.kept = props?.kept === true; // T44: the keyed copy `↗ keep` re-opened (the unkeyed, centered one closes itself)
    this.propsSend = props?.send === true;
    this.root = this.propsRoot;
    this.rootSource = this.propsRoot ? "props" : "";
    let h0 = "";
    try { h0 = home(); } catch { h0 = ""; }
    this.watch = new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h0 });
    this.regAt = 0;
    this.choices = [];
    this.sources = []; // [{ id, kind: "backend"|"postman", label, endpoints, port?, rel? }]
    this.srcId = null;
    this.loading = false;
    this.scanned = false;
    this.error = null;
    this.open = new Set();
    this.sel = null;
    this.method = "GET";
    this.resp = null;
    this.sending = false;
    this.copied = "";
    this.includeToken = false;
    this.livePort = null;
    this.detectedPort = null;
    this.baseExplicit = false;
    this.memoryLoadedRoot = ""; // the root whose flujo/api/<slug>.json is loaded into the fields ("" = none yet)
    this.saveSeq = 0;
    this.toast = "";
    this.paramPool = new Map(); // placeholder name -> InputState (values survive moving between endpoints)
    this.params = [];
    this.renamed = "";
    this.tab = ["probar", "codigo", "formatos"].includes(props?.view) ? props.view : "probar"; // props.view opens that view
    this.analyses = new Map(); // endpoint id -> { state: loading|ready|error|none, data, hl, example }
    this.fromCache = false; // what is on screen came from data/cache/api and is being revalidated (T38b)
    this.scannedAt = 0; // when the shown detection was made, or last confirmed unchanged by the fingerprint
    this.fp = null; // fingerprint of the files behind the shown detection
    this.timing = {}; // { cache, node, scan, read } ms, shown in the muted line
    this.myTab = ""; // this copy's tab id, learnt on its first render (it only renders while shown)
    this.windowed = windowed(); // opened as a floating window (S14): shown whenever it exists, drawn with the terminal window chrome
    this.wasShown = false;
    this.ageMin = -1;

    this.filter = InputState.new({ placeholder: "Filtrar: método, ruta, tag (jwtAuth), archivo…" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.base = InputState.new({ placeholder: "http://localhost:3000" });
    this.base.on("change", (_e, cx) => { if (this.settingBase) return; this.baseExplicit = true; this.scheduleSave(cx); cx.notify(); });
    this.query = InputState.new({ placeholder: "opcional: a=1&b=2" });
    this.query.on("change", (_e, cx) => cx.notify());
    this.headers = TextareaState.new({ placeholder: "Nombre: valor (uno por línea). Authorization va en el campo Token.", rows: 3 });
    this.headers.on("change", (_e, cx) => { this.scheduleSave(cx); cx.notify(); });
    this.token = InputState.new({ placeholder: "Token (solo memoria; no se guarda)" });
    this.token.set_masked(true);
    this.token.on("change", (_e, cx) => cx.notify());
    const t = theme() ?? {};
    const syntax = { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6, boolean: t.ansi3, punctuation: t.muted };
    this.bodyEd = EditorState.new({ language: "json", value: "", line_numbers: false, folding: false, syntax });
    this.respJson = EditorState.new({ language: "json", value: "", readonly: true, line_numbers: false, folding: true, syntax });
    this.respText = EditorState.new({ language: "text", value: "", readonly: true, line_numbers: false, folding: false });
    this.bodyEd.on("change", (_e, cx) => cx.notify());

    if (checking()) return; // herdr-app check: no timers, no disk, no network
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        try { if (c === "open") this.openAnother(); } catch { /* a key command never breaks the view */ }
      }
    });
    cx.timer.every(3000, (cx) => { if (!this.root) this.ensureRoot(cx); this.tick(cx); });
    this.ensureRoot(cx);
  }

  // ---- freshness (T38b, C36 item 8) ------------------------------------------------------------------

  // This copy's tab is the active tab of the active space.
  isShown() {
    if (this.windowed) return true;
    if (!this.myTab) return false;
    return ProjectWatcher.activeTab(spaces()).tab?.id === this.myTab;
  }

  // Every 3 s: when the tab has just been shown after more than a minute since the last scan, revalidate it (a fingerprint
  // check; a detection only if something changed); while it stays shown, redraw when the `escaneado hace N` minute changes.
  tick(cx) {
    if (!this.root || !this.scanned) return;
    const shown = this.isShown();
    const justShown = shown && !this.wasShown;
    this.wasShown = shown;
    if (!shown) return;
    const now = Date.now();
    if (justShown && needsRevalidation({ scannedAt: this.scannedAt, now, busy: this.loading })) { this.scan(cx); return; }
    if (Math.floor((now - this.scannedAt) / 60000) !== this.ageMin) cx.notify();
  }

  // Brings data/cache/api/<slug>.json up to date with a small node process (scan-cli.mjs: the same detect.js, ~15x faster than
  // the host, plus the fingerprint check; the host has no stat). -> { status: "fresh"|"scanned", fp, ms, scanMs } or null
  // when node cannot run it (then the tab detects by itself).
  async nodeScan(root, file, force) {
    const t = Date.now();
    try {
      const cli = `${String(appHome()).replace(/\\/g, "/")}/mods/flujo-api/scan-cli.mjs`;
      const r = await exec("node", [cli, root, file, ...(force ? ["--force"] : [])], { timeout: 120000 });
      this.timing = { ...this.timing, node: Date.now() - t };
      return r.code === 0 ? parseScanStatus(r.stdout) : null;
    } catch { return null; }
  }

  // ---- project ---------------------------------------------------------------------------------------

  // C30 (1): a tool tab's project is the root it was opened with (props), else the one recorded for this tab in
  // flujo/tabs.json, else its name `API · X` matched against known roots; nothing else (no other tab, no space folder,
  // no guess). Only while this view's own tab shows (a hidden instance must not adopt another tab's project).
  adoptRoot(cx) {
    const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    if (!tab || !snap.panes.some((p) => p.tab === tab.id && p.mod === "flujo-api")) return;
    const r = this.watch.get(snap, () => { try { this.ensureRoot(cx); } catch { /* gone */ } });
    if (r.root) {
      if (!sameRoot(r.root, this.root)) this.rootChanged();
      this.root = r.root;
      this.rootSource = r.source;
    }
  }

  // The tab records its root in flujo/tabs.json so the other views (servers panel, logs, skills) see it.
  register() {
    if (!this.root || checking() || Date.now() - this.regAt < 5000) return;
    this.regAt = Date.now();
    this.watch.registerTool({ spaces: spaces(), panes: panes() }, "flujo-api", this.root).catch(() => {});
  }

  ensureRoot(cx) {
    if (this.root && this.scanned) return;
    if (!this.root) this.adoptRoot(cx);
    if (this.root && !this.loading && !this.scanned) this.scan(cx);
    cx.notify();
  }

  // B-L5: another project: the token typed for the old one goes away, its memory is no longer "loaded" and a pending save is dropped.
  rootChanged() {
    this.token.set_value("");
    this.includeToken = false;
    this.memoryLoadedRoot = "";
    this.saveSeq++;
  }

  setRoot(root, cx) {
    if (!sameRoot(root, this.root)) this.rootChanged();
    this.root = String(root);
    this.rootSource = "chosen";
    this.regAt = 0; // record the chosen folder for this tab
    this.scanned = false;
    this.sel = null;
    this.resp = null;
    this.baseExplicit = false;
    this.scan(cx);
    cx.notify();
  }

  // The tab is called `API · <proyecto>` (the palette opens it with a fixed name).
  renameTab() {
    try {
      const want = tabName(this.root);
      if (this.renamed === want) return;
      const space = (spaces() ?? []).find((s) => s.active);
      const tab = space?.tabs?.find((t) => t.active);
      const mine = (panes() ?? []).find((p) => p.mod === "flujo-api" && p.tab === tab?.id);
      if (!tab || !mine) return;
      this.renamed = want;
      if (tab.name !== want) run("tab.rename", { id: tab.id, name: want });
    } catch { /* cosmetic */ }
  }

  openAnother() {
    if (!this.root) { run("tab.new", { mod: "flujo-api", name: "API" }); return; }
    run("tab.new", { mod: "flujo-api", name: tabName(this.root), props: { root: this.root } });
  }

  // ---- detection -------------------------------------------------------------------------------------

  // T38b (C36 items 8, 9): the first detection of a root shows the cached one at once (`en caché · revalidando…`); then, in the
  // background, scan-cli.mjs (node) compares the fingerprint of the files the detector reads with the stored one: equal ->
  // nothing to redo; different (no cache, or `force` = Actualizar) -> it detects again and rewrites the cache entry, which the
  // tab reads and shows. The screen stays on the old detection meanwhile. If node cannot run, the tab detects by itself.
  scan(cx, force = false) {
    if (this.loading || !this.root) return;
    this.loading = true;
    this.error = null;
    const root = this.root;
    const t0 = Date.now();
    cx.spawn(async (cx) => {
      try {
        const file = cacheFile(appHome(), "api", root);
        const expect = { kind: "api", root };
        if (!force && !this.scanned) {
          const entry = await readCache(file, expect);
          if (root !== this.root) return;
          if (entry) { await this.present(entry, true, cx, root); this.timing = { cache: Date.now() - t0 }; }
        }
        const via = await this.nodeScan(root, file, force);
        if (root !== this.root) return;
        let done = false;
        if (via) {
          if (!force && this.scanned && sameFingerprint(via.fp, this.fp)) { // no file changed since what is on screen
            this.fromCache = false;
            this.scannedAt = Date.now();
            done = true;
          } else {
            const entry = await readCache(file, expect); // what the helper just wrote (or found current)
            if (root !== this.root) return;
            if (entry) {
              await this.present(entry, false, cx, root, force);
              if (via.status === "fresh") this.scannedAt = Date.now();
              this.timing = { ...this.timing, scan: via.scanMs, read: Date.now() - t0 };
              done = true;
            }
          }
        }
        if (!done) { // no node: detect inside the host (slower, no fingerprint: the entry is shown first next time, then replaced)
          const ts = Date.now();
          const data = await detectProject(root, reader);
          if (root !== this.root) return;
          const scannedAt = Date.now();
          await this.present({ data, fingerprint: null, scannedAt }, false, cx, root, force);
          this.timing = { ...this.timing, scan: Date.now() - ts, read: Date.now() - t0 };
          writeCache(file, { kind: "api", root, fingerprint: null, scannedAt, ms: Date.now() - ts, data }).catch(() => {});
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  // A detection (cached or fresh) goes on screen: sources, the open groups, the selected endpoint, the base URL.
  // `cached`: shown before it was checked against the files.
  async present(entry, cached, cx, root, force = false) {
    const proj = entry.data;
    const first = !this.scanned;
    const prev = this.sel;
    const sources = [];
    proj.backends.forEach((b, i) => sources.push({ id: `be:${i}`, kind: "backend", label: b.name, framework: b.framework, endpoints: b.endpoints, port: b.port, root: b.root, files: b.files, project: createProject(reader, b.root), errors: null }));
    proj.postman.forEach((p, i) => { if (!p.error) sources.push({ id: `pm:${i}`, kind: "postman", label: p.name, endpoints: p.endpoints, rel: p.rel }); });
    this.analyses.clear();
    this.sources = sources;
    if (!sources.some((s) => s.id === this.srcId)) this.srcId = sources[0]?.id ?? null;
    const be = sources.find((s) => s.kind === "backend");
    this.detectedPort = be?.port ?? null;
    if (first) {
      const total = this.current()?.endpoints.length ?? 0;
      this.open = new Set(total > MANY ? [] : groupEndpoints(this.current()?.endpoints ?? []).map((g) => g.key));
    }
    // the same endpoint in the new detection (ids are positions, so the object is replaced)
    this.sel = prev ? (this.current()?.endpoints ?? []).find((e) => e.method === prev.method && e.path === prev.path && e.file === prev.file && e.line === prev.line) ?? null : null;
    if (this.sel) this.analyze(this.sel, cx);
    this.fp = entry.fingerprint;
    this.fromCache = cached;
    this.scannedAt = entry.scannedAt;
    if (!sameRoot(this.memoryLoadedRoot, root)) await this.loadMemory(root);
    if (first || force) { await this.readLive(); this.applyBase(); }
    this.scanned = true;
    this.selectFromProps(cx);
    this.renameTab();
    cx.notify();
  }

  // props.select "METHOD /path": the first endpoint of the shown source with that method and path (once).
  selectFromProps(cx) {
    const want = this.propsSelect;
    this.propsSelect = "";
    if (!want) return;
    const m = /^\s*([A-Za-z]+)\s+(\S+)\s*$/.exec(want);
    const hit = m && (this.current()?.endpoints ?? []).find((e) => e.method === m[1].toUpperCase() && e.path === m[2]);
    if (!hit) return;
    this.loadEndpoint(hit, cx);
    if (this.propsSend && ["GET", "HEAD"].includes(hit.method)) this.send(cx);
  }

  current() {
    return this.sources.find((s) => s.id === this.srcId) ?? null;
  }

  // flujo/api/<slug>.json -> the base URL and the headers someone saved (never a secret).
  memFile(root = this.root) {
    return `${String(appHome()).replace(/\\/g, "/")}/flujo/api/${slugOf(root)}.json`;
  }

  async loadMemory(root = this.root) {
    let m = { baseUrl: "", headers: [] };
    try {
      // B-M2: the memory of before the project identity (`<leaf>.json`) is adopted once when it is this project's.
      if (!checking()) await migrateProjectData({ io: projectIo, appHome: appHome(), root, area: "api", terms: terminals() });
      m = parseMemory(await readTextFile(this.memFile(root)));
    } catch { /* none yet */ }
    if (!sameRoot(root, this.root)) return; // the project changed while the file was being read
    this.remembered = m.baseUrl;
    this.baseExplicit = Boolean(m.baseUrl);
    this.headers.set_value(headersText(m.headers));
    this.memoryLoadedRoot = root;
  }

  scheduleSave(cx) {
    const root = this.root; // captured now: a save scheduled for project A is dropped if the tab moved to project B
    if (!canSaveMemory({ loadedRoot: this.memoryLoadedRoot, root, scheduledRoot: root }) || checking()) return;
    const seq = ++this.saveSeq;
    cx.timer.after(700, (cx) => { if (seq === this.saveSeq) this.saveMemory(cx, root); });
  }

  saveMemory(cx, scheduledRoot = this.root) {
    if (!canSaveMemory({ loadedRoot: this.memoryLoadedRoot, root: this.root, scheduledRoot })) return;
    const text = memoryText({ baseUrl: this.baseExplicit ? this.base.value() : "", headersTextValue: this.headers.value() });
    const file = this.memFile(scheduledRoot);
    cx.spawn(async () => {
      try {
        await fs.mkdir(file.replace(/\/[^/]*$/, ""), { recursive: true });
        await fs.writeFile(file, text);
      } catch (e) { this.toast = `No se pudo guardar la memoria: ${String(e?.message ?? e)}`; }
    });
  }

  // The port the live BE flujo server of this project announced in its log.
  async readLive() {
    this.livePort = null;
    try {
      const address = liveBeTerminal(terminals(), this.root);
      if (!address) return;
      const r = await hc(["read", address, "--lines", "200"]);
      if (r.code === 0) this.livePort = portFromLogs(r.stdout);
    } catch { /* no live server */ }
  }

  applyBase() {
    const d = defaultBase({ remembered: this.baseExplicit ? this.remembered : "", livePort: this.livePort, detectedPort: this.detectedPort });
    this.baseFrom = d.from;
    this.settingBase = true;
    try { this.base.set_value(d.url); } finally { this.settingBase = false; }
  }

  autoBase(cx) {
    this.baseExplicit = false;
    this.remembered = "";
    const root = this.root;
    cx.spawn(async (cx) => {
      await this.readLive();
      if (!sameRoot(root, this.root)) return;
      this.applyBase();
      this.saveMemory(cx, root);
      cx.notify();
    });
  }

  // ---- selection and request -------------------------------------------------------------------------

  loadEndpoint(e, cx) {
    this.sel = e;
    this.method = METHOD_LIST.includes(e.method) ? e.method : e.method === "ALL" ? "GET" : e.method;
    this.resp = null;
    this.params = placeholders(e.path).map((name) => {
      let st = this.paramPool.get(name);
      if (!st) {
        st = InputState.new({ placeholder: name });
        st.on("change", (_e, cx) => cx.notify());
        this.paramPool.set(name, st);
      }
      return { name, state: st };
    });
    this.bodyEd.set_value(defaultBody(e, this.method));
    this.query.set_value((e.query ?? []).filter((q) => !q.disabled && q.value && !/^[<{]/.test(q.value)).map((q) => `${q.key}=${q.value}`).join("&"));
    this.analyze(e, cx);
    cx.notify();
  }

  setMethod(m, cx) {
    this.method = m;
    if (this.sel) this.applyExample(this.sel);
    if (!["GET", "HEAD"].includes(m) && !this.bodyEd.value().trim()) this.bodyEd.set_value("{}");
    cx.notify();
  }

  request() {
    const values = {};
    for (const p of this.params) values[p.name] = p.state.value();
    return buildRequest({
      method: this.method, baseUrl: this.base.value(), path: this.sel?.path ?? "", values, query: this.query.value(),
      headersTextValue: this.headers.value(), token: this.token.value(), body: this.bodyEd.value(),
    });
  }

  send(cx) {
    if (this.sending || !this.sel) return;
    const req = this.request();
    if (req.missing.length) { this.resp = { error: `Falta el valor de: ${req.missing.join(", ")}` }; cx.notify(); return; }
    if (!/^https?:\/\//i.test(req.url)) { this.resp = { error: "La URL base debe empezar con http:// o https://" }; cx.notify(); return; }
    this.sending = true;
    this.resp = null;
    cx.notify();
    const t0 = Date.now();
    cx.spawn(async (cx) => {
      try {
        const headers = {};
        for (const h of req.headers) headers[h.name] = h.value;
        const call = fetch(req.url, { method: req.method, headers, ...(req.body != null ? { body: req.body } : {}) });
        const timeout = new Promise((resolve) => cx.timer.after(TIMEOUT_MS, () => resolve(null)));
        const r = await Promise.race([call, timeout]);
        if (!r) throw new Error(`Sin respuesta en ${TIMEOUT_MS / 1000} s`);
        const text = await r.text();
        const ms = Date.now() - t0;
        const p = prettyBody(text);
        (p.json ? this.respJson : this.respText).set_value(p.text);
        let shape = null;
        if (p.json) { try { shape = shapeOfJson(JSON.parse(text.trim())); } catch { shape = null; } }
        this.resp = { status: r.status, ok: r.ok, ms, size: text.length, json: p.json, text: p.text, url: req.url, shape };
      } catch (e) {
        this.resp = { error: String(e?.message ?? e), ms: Date.now() - t0 };
      }
      this.sending = false;
      cx.notify();
    });
  }

  flash(what, cx) {
    this.copied = what;
    cx.notify();
    cx.timer.after(TOAST_MS.short, (cx) => { if (this.copied === what) { this.copied = ""; cx.notify(); } });
  }

  copyResponse(cx) {
    if (!this.resp || this.resp.error || this.resp.text == null) return;
    cx.write_to_clipboard(this.resp.text);
    this.flash("respuesta", cx);
  }

  copyCurl(cx) {
    if (!this.sel) return;
    cx.write_to_clipboard(curlOf(this.request(), { includeToken: this.includeToken }));
    this.flash("curl", cx);
  }

  // ---- code and formats (schema.js reads the source text; nothing runs) -----------------------------------

  analysisOf(e) { return e ? this.analyses.get(e.id) ?? null : null; }

  analyze(e, cx) {
    const src = this.current();
    if (!e || !src) return;
    const known = this.analyses.get(e.id);
    if (known) { if (known.state === "ready") this.applyExample(e); return; }
    if (e.source === "postman" || !src.project) { this.analyses.set(e.id, { state: "none" }); return; }
    this.analyses.set(e.id, { state: "loading" });
    cx.spawn(async (cx) => {
      let entry;
      try {
        if (!src.errors) src.errors = await findErrorEnvelopes(src.project).catch(() => []);
        const data = await analyzeEndpoint(src.project, e, { errors: src.errors });
        entry = data.error ? { state: "error", error: data.error }
          : { state: "ready", data, hl: data.code.map((s) => highlightLines(s.lines)), example: data.input?.body?.fields?.length ? exampleJson(data.input.body.fields) : null };
      } catch (err) { entry = { state: "error", error: String(err?.message ?? err) }; }
      this.analyses.set(e.id, entry);
      if (this.sel?.id === e.id) this.applyExample(e);
      cx.notify();
    });
  }

  // The body editor starts with the example built from the schema, while it still holds the placeholder.
  applyExample(e) {
    const a = this.analysisOf(e);
    if (!a?.example || this.sel?.id !== e.id || ["GET", "HEAD"].includes(this.method)) return;
    const cur = this.bodyEd.value().trim();
    if (cur === "" || cur === "{}") this.bodyEd.set_value(a.example);
  }

  useExample(cx) {
    const a = this.analysisOf(this.sel);
    if (!a?.example) return;
    this.bodyEd.set_value(a.example);
    this.flash("ejemplo", cx);
  }

  copySnippet(s, i, cx) {
    cx.write_to_clipboard(s.lines.join("\n"));
    this.flash(`code-${i}`, cx);
  }

  async pick(cx) {
    try {
      const folder = await pickFolder({ prompt: "Proyecto" });
      if (folder) this.setRoot(folder, cx);
    } catch { /* cancelled */ }
  }

  // ---- pieces ----------------------------------------------------------------------------------------

  field(c, state, opts = {}) {
    return h_flex().flex_none().h(28).px(8).items_center().rounded(0).border(1).border_color(c.btnLine).bg(c.card)
      .when(Boolean(opts.w), (el) => el.w(opts.w)).when(!opts.w, (el) => el.flex_1().min_w(0))
      .child(Input.new(state).flex_1().min_w(0).text_size(12.5).font_family(opts.mono === false ? c.sans : c.mono).text_color(c.text));
  }

  chip(c, id, label, on, onClick, tone) {
    const color = tone ?? c.accent;
    return h_flex().id(id).flex_none().px(8).py(3).rounded(0).border(1).cursor_pointer().whitespace_nowrap().text_size(12).line_height("16px")
      .font_family(c.mono).font_weight(on ? 700 : 500)
      .border_color(on ? color : c.btnLine).text_color(on ? color : c.muted).hover((s) => s.bg(c.selected))
      .on_click(onClick).child(label);
  }

  methodBadge(c, m) {
    return div().w(46).flex_none().font_family(c.mono).font_weight(700).text_size(10.5).line_height("16px").text_color(c[methodTone(m)] ?? c.muted).child(String(m).slice(0, 6));
  }

  row(c, e, key) {
    const on = this.sel?.id === e.id;
    const tags = e.tags ?? [];
    return h_flex().id(`ep-${e.id}`).flex_none().min_w(0).gap(6).items_center().pl(18).pr(6).py(3).rounded(0).cursor_pointer()
      .when(on, (el) => el.bg(c.selected)).hover((s) => s.bg(c.selected))
      .on_click((_e, cx) => this.loadEndpoint(e, cx))
      .child(this.methodBadge(c, e.method))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.text).tooltip(`${e.method} ${e.path}`).child(shortPath(e, key)))
      .when(e.dinamica, (el) => el.child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.warn).tooltip("Ruta armada con una plantilla o un montaje dinámico").child("din")))
      .when(tags.length > 0, (el) => el.child(div().flex_none().max_w(96).truncate().px(4).rounded(0).border(1).border_color(c.lineStrong).font_family(c.mono).text_size(10.5).line_height("14px").text_color(c.muted)
        .tooltip(tags.join(", ")).child(tags.length > 1 ? `${tags[0]} +${tags.length - 1}` : tags[0])));
  }

  tree(c) {
    const src = this.current();
    const query = this.filter.value();
    const groups = groupEndpoints(src?.endpoints ?? [], query);
    const searching = Boolean(query.trim());
    const kids = [];
    for (const g of groups) {
      const open = searching || this.open.has(g.key);
      kids.push(h_flex().id(`gr-${g.key}`).flex_none().min_w(0).gap(6).items_center().px(6).py(4).mt(2).rounded(0).cursor_pointer().hover((s) => s.bg(c.selected))
        .on_click((_e, cx) => { if (this.open.has(g.key)) this.open.delete(g.key); else this.open.add(g.key); cx.notify(); })
        .child(div().w(10).flex_none().text_size(10.5).text_color(c.muted).child(open ? "▾" : "▸"))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(c.accent).tooltip(g.key).child(g.label))
        .child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.muted).child(String(g.items.length))));
      if (open) for (const e of g.items) kids.push(this.row(c, e, g.key));
    }
    if (!kids.length) kids.push(div().p(8).text_size(12).line_height("18px").text_color(c.muted).child(src ? "Ningún endpoint coincide con el filtro." : this.loading ? "Detectando endpoints…" : "Sin endpoints."));
    return v_flex().id("tree").flex_1().min_h(0).overflow_y_scrollbar().gap(1).children(kids);
  }

  label(c, text) {
    return div().flex_none().w(64).font_family(c.mono).text_size(10.5).line_height("28px").text_color(c.muted).child(text);
  }

  requestPane(c) {
    const e = this.sel;
    const req = this.request();
    const tokenSet = Boolean(this.token.value().trim());
    const showBody = !["GET", "HEAD"].includes(this.method);
    const kids = [];
    // method + base url
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap()
      .children(METHOD_LIST.map((m) => this.chip(c, `m-${m}`, m, this.method === m, (_ev, cx) => this.setMethod(m, cx), c[methodTone(m)]))));
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_center()
      .child(this.label(c, "Base URL"))
      .child(this.field(c, this.base))
      .child(btn(c, "auto-base", "↺ auto", { onClick: (_ev, cx) => this.autoBase(cx) }).px(8).py(4).tooltip(`Vuelve a ${this.livePort ? `el puerto del servidor BE en vivo (${this.livePort})` : `el puerto detectado (${this.detectedPort ?? 3000})`}`)));
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_center()
      .child(this.label(c, "URL"))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("18px").text_color(req.missing.length ? c.warn : c.muted).tooltip(req.url).child(req.url))
      .child(div().flex_none().text_size(10.5).text_color(c.faint).child(this.baseFrom && !this.baseExplicit ? `base: ${this.baseFrom}` : "")));
    for (const p of this.params) {
      kids.push(h_flex().flex_none().min_w(0).gap(6).items_center().child(this.label(c, `:${p.name}`.slice(0, 11))).child(this.field(c, p.state)));
    }
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_center().child(this.label(c, "Query")).child(this.field(c, this.query)));
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_start()
      .child(this.label(c, "Headers"))
      .child(div().flex_1().min_w(0).h(66).px(8).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden()
        .child(Textarea.new(this.headers).size_full().text_size(12).font_family(c.mono).text_color(c.text))));
    kids.push(h_flex().flex_none().min_w(0).gap(6).items_center()
      .child(this.label(c, "Token"))
      .child(this.field(c, this.token))
      .child(this.chip(c, "inc-token", `${this.includeToken ? "✓" : "○"} incluir token`, this.includeToken, (_ev, cx) => { this.includeToken = !this.includeToken; cx.notify(); }, c.warn)
        .tooltip("Copiar como curl: incluye el valor del token (por omisión queda como <token>)"))
      .child(div().flex_none().text_size(10.5).text_color(c.faint).child(tokenSet ? "solo memoria" : "")));
    if (showBody) {
      kids.push(h_flex().flex_none().min_w(0).gap(6).items_start()
        .child(this.label(c, "Body"))
        .child(div().flex_1().min_w(0).h(120).px(6).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden()
          .child(Editor.new(this.bodyEd).size_full().text_size(12))));
    }
    return v_flex().id("req").flex_1().min_h(0).gap(6).overflow_y_scrollbar().children(kids);
  }

  responsePane(c) {
    const r = this.resp;
    const head = h_flex().flex_none().min_w(0).gap(8).items_center().flex_wrap()
      .child(btn(c, "send", this.sending ? "Enviando…" : "Enviar", { primary: true, icon: ICON("bolt"), onClick: (_ev, cx) => this.send(cx) }))
      .when(Boolean(r && !r.error), (el) => el
        .child(div().px(7).py(2).rounded(0).border(1).border_color(c[statusTone(r.status)] ?? c.muted).font_family(c.mono).font_weight(700).text_size(12).line_height("16px").text_color(c[statusTone(r.status)] ?? c.muted).child(`${r.status}${r.ok ? " OK" : ""}`))
        .child(div().font_family(c.mono).text_size(12).text_color(c.muted).child(`${elapsedText(r.ms)} · ${sizeText(r.size)} · ${r.json ? "JSON" : "texto"}`)))
      .child(div().flex_1())
      .child(btn(c, "copy-resp", this.copied === "respuesta" ? "✓ Copiado" : "Copiar respuesta", { onClick: (_ev, cx) => this.copyResponse(cx) }).px(8).py(3))
      .child(btn(c, "copy-curl", this.copied === "curl" ? "✓ Copiado" : "Copiar como curl", { onClick: (_ev, cx) => this.copyCurl(cx) }).px(8).py(3)
        .tooltip(this.includeToken ? "curl con el valor del token" : "curl sin el valor del token (<token>)"));
    let body;
    if (this.sending) body = div().p(10).text_size(12).text_color(c.muted).child("Esperando respuesta…");
    else if (!r) body = div().p(10).text_size(12).line_height("18px").text_color(c.muted).child("Sin respuesta todavía. Enviar hace la petición real a la URL de arriba.");
    else if (r.error) body = div().p(10).text_size(12).line_height("18px").text_color(c.err).child(`${r.error}${r.ms != null ? ` (${elapsedText(r.ms)})` : ""}`);
    else body = Editor.new(r.json ? this.respJson : this.respText).size_full().text_size(12);
    return v_flex().id("resp").flex_1().min_h(0).gap(6).child(head)
      .child(div().id("resp-body").flex_1().min_h(0).px(6).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden().child(body));
  }

  note(c, text, tone) {
    return div().flex_none().p(8).text_size(12).line_height("18px").text_color(tone ?? c.muted).child(text);
  }

  // endpoint heading: method + path, file:line, tags
  endpointHead(c) {
    const e = this.sel;
    return v_flex().flex_none().min_w(0).gap(4)
      .child(div().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12.5).line_height("18px").text_color(c.text).child(`${e.method} ${e.path}`))
      .child(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().font_family(c.mono).text_size(11).text_color(c.muted).child(e.source === "postman" ? `Postman · ${e.group || e.name || ""}` : `${e.file}:${e.line}`))
        .when(e.dinamica, (el) => el.child(div().px(5).rounded(0).border(1).border_color(c.warn).font_family(c.mono).text_size(10.5).text_color(c.warn).child("dinámica")))
        .when(Boolean(e.sinMontar), (el) => el.child(div().px(5).rounded(0).border(1).border_color(c.muted).font_family(c.mono).text_size(10.5).text_color(c.muted).tooltip("Ningún app.use / app.route llega a este router").child("sin montar")))
        .children((e.tags ?? []).map((t) => div().px(5).rounded(0).border(1).border_color(c.lineStrong).font_family(c.mono).text_size(10.5).text_color(c.accentSoft).child(t))));
  }

  tabsRow(c) {
    const tabs = [["probar", "Probar"], ["codigo", "Código"], ["formatos", "Formatos"]];
    return h_flex().flex_none().min_w(0).gap(6).items_center()
      .children(tabs.map(([id, label]) => this.chip(c, `tab-${id}`, label, this.tab === id, (_ev, cx) => { this.tab = id; cx.notify(); })));
  }

  // One code snippet: label + file:lines + copy, then the lines (gutter, route line highlighted, a little colour).
  snippetView(c, s, tokens, i) {
    const color = { kw: c.accent, str: c.ok, com: c.faint, num: c.warn, fn: c.info, type: c.accentSoft, txt: c.text };
    const rows = s.lines.map((_text, k) => {
      const n = s.startLine + k;
      const hot = s.highlight === n;
      return h_flex().flex_none().h(18).items_center().when(hot, (el) => el.bg(c.selected))
        .child(h_flex().flex_none().w(50).justify_end().pr(8).font_family(c.mono).text_size(11).text_color(hot ? c.accent : c.faint).child(hot ? `▶ ${n}` : String(n)))
        .child(h_flex().flex_none().pr(12).font_family(c.mono).text_size(12).line_height("18px").whitespace_nowrap()
          .children(tokens[k].map((tok) => div().flex_none().text_color(color[tok.k] ?? c.text).child(tok.t))));
    });
    return v_flex().flex_none().min_w(0).gap(4)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(div().flex_none().font_weight(600).text_size(12).text_color(c.text).child(s.label))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).tooltip(sourceText(s)).child(sourceText(s)))
        .when(s.truncated, (el) => el.child(div().flex_none().text_size(10.5).text_color(c.warn).child(`recortado a ${s.lines.length} líneas`)))
        .child(btn(c, `copy-code-${i}`, this.copied === `code-${i}` ? "✓ Copiado" : "Copiar", { onClick: (_ev, cx) => this.copySnippet(s, i, cx) }).px(8).py(2)))
      .child(v_flex().id(`snip-${i}`).flex_none().min_w(0).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_x_scrollbar().children(rows));
  }

  codePane(c) {
    const a = this.analysisOf(this.sel);
    const kids = [];
    if (!a || a.state === "loading") kids.push(this.note(c, "Leyendo el código…"));
    else if (a.state === "none") kids.push(this.note(c, "Este endpoint viene de una colección Postman: no hay código que mostrar."));
    else if (a.state === "error") kids.push(this.note(c, `No se pudo leer el código: ${a.error}`, c.err));
    else {
      kids.push(div().flex_none().text_size(11).line_height("16px").text_color(c.faint).child("Solo lectura. La línea de la ruta va resaltada; abajo, la validación que llama."));
      a.data.code.forEach((s, i) => kids.push(this.snippetView(c, s, a.hl[i], i)));
    }
    return v_flex().id("code").flex_1().min_h(0).gap(10).overflow_y_scrollbar().children(kids);
  }

  fieldRow(c, r) {
    const flagColor = r.forbidden ? c.warn : r.flag === "requerido" ? c.ok : c.muted;
    const extra = [r.constraints, r.note].filter(Boolean).join(" · ");
    return h_flex().flex_none().min_w(0).gap(8).items_start().py(2)
      .child(div().w(150).flex_none().pl(r.depth * 12).truncate().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(c.accent).tooltip(r.name).child(r.name))
      .child(div().w(170).flex_none().truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.info).tooltip(r.type).child(r.type))
      .child(div().w(72).flex_none().text_size(11).line_height("16px").text_color(flagColor).child(r.flag))
      .child(h_flex().flex_1().min_w(0).gap(6).items_start()
        .when(r.inferred, (el) => el.child(div().flex_none().px(4).rounded(0).border(1).border_color(c.warn).text_size(10.5).line_height("14px").text_color(c.warn).tooltip("Leído del código, no de un esquema").child("inferido")))
        .when(Boolean(extra), (el) => el.child(div().flex_1().min_w(0).text_size(11).line_height("16px").text_color(c.muted).child(extra))));
  }

  // A group of fields with its source label: Zod / inferido / de la ruta.
  roleBlock(c, title, role, extraEl) {
    const label = role.source === "zod" ? "Zod" : role.source === "inferido" ? "inferido" : role.source === "ruta" ? "de la ruta" : "";
    const tone = role.source === "zod" ? c.ok : c.warn;
    const rows = flattenFields(role.fields).map((r) => this.fieldRow(c, r));
    return v_flex().flex_none().min_w(0).gap(2)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(12).text_color(c.text).child(title))
        .when(Boolean(label), (el) => el.child(div().flex_none().px(5).rounded(0).border(1).border_color(tone).font_family(c.mono).text_size(10.5).text_color(tone).child(label)))
        .when(Boolean(role.origin), (el) => el.child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(10.5).text_color(c.faint).tooltip(role.origin).child(role.origin)))
        .when(!role.origin, (el) => el.child(div().flex_1()))
        .when(Boolean(extraEl), (el) => el.child(extraEl)))
      .when(role.via?.length > 0, (el) => el.child(div().text_size(10.5).line_height("15px").text_color(c.faint).child(`vía ${role.via.join(", ")}`)))
      .children(rows)
      .when(Boolean(role.rest), (el) => el.child(div().py(2).text_size(11).text_color(c.muted).child(`…y los demás (…${role.rest}): el código reparte el resto sin nombrarlo`)))
      .when(!rows.length, (el) => el.child(div().py(2).text_size(12).text_color(c.muted).child("Sin campos detectados.")));
  }

  shapeBlock(c, node) {
    const lines = shapeLines(node);
    return v_flex().flex_none().min_w(0).py(4).px(8).rounded(0).border(1).border_color(c.btnLine).bg(c.card)
      .children(lines.map((l) => div().flex_none().min_w(0).pl(l.depth * 14).font_family(c.mono).text_size(12).line_height("17px").text_color(c.text).whitespace_nowrap().child(l.text)));
  }

  responseBlock(c, r, scope) {
    const tone = r.status == null ? c.muted : c[statusTone(r.status)] ?? c.muted;
    const kind = r.kind === "empty" ? "sin cuerpo" : r.kind === "text" ? "texto" : "JSON";
    return v_flex().flex_none().min_w(0).gap(4)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(div().flex_none().px(6).py(1).rounded(0).border(1).border_color(tone).font_family(c.mono).font_weight(700).text_size(12).line_height("16px").text_color(tone).tooltip(r.status == null ? "El estado lo decide el código en tiempo de ejecución" : "").child(r.status == null ? "según el error" : String(r.status)))
        .child(div().flex_none().text_size(11).text_color(c.muted).child(scope ? `${scope} · ${kind}` : kind))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(10.5).text_color(c.faint).tooltip(r.source ?? "").child(r.source ?? "")))
      .when(Boolean(r.node), (el) => el.child(this.shapeBlock(c, r.node)));
  }

  formatsPane(c) {
    const e = this.sel;
    const a = this.analysisOf(e);
    const kids = [];
    if (!a || a.state === "loading") kids.push(this.note(c, "Leyendo el código…"));
    else if (a.state === "none") kids.push(this.note(c, "Este endpoint viene de una colección Postman: no hay código del que leer los formatos. Envía la petición para ver la forma real."));
    else if (a.state === "error") kids.push(this.note(c, `No se pudo leer el código: ${a.error}`, c.err));
    else {
      const { input, output } = a.data;
      const hasBody = !["GET", "HEAD"].includes(this.method);
      kids.push(div().flex_none().font_weight(700).text_size(12.5).text_color(c.text).child("Entrada esperada"));
      if (input.params.fields.length) kids.push(this.roleBlock(c, "Parámetros de ruta", input.params));
      if (input.query.fields.length || !hasBody) kids.push(this.roleBlock(c, "Query", input.query));
      if (hasBody || input.body.fields.length) {
        const useBtn = a.example ? btn(c, "use-example", this.copied === "ejemplo" ? "✓ En Body" : "Usar ejemplo en Body", { onClick: (_ev, cx) => this.useExample(cx) }).px(8).py(2).tooltip("Pone el JSON de ejemplo en el editor del Body (pestaña Probar)") : null;
        kids.push(this.roleBlock(c, "Body (JSON)", input.body, useBtn));
      }
      kids.push(div().flex_none().h(1).bg(c.btnLine));
      kids.push(div().flex_none().font_weight(700).text_size(12.5).text_color(c.text).child("Salida esperada"));
      if (!output.success.length) kids.push(div().text_size(12).line_height("17px").text_color(c.muted).child("No se encontró una respuesta fija en el handler (¿responde otro módulo o un helper?)."));
      for (const r of output.success) kids.push(this.responseBlock(c, r, "éxito"));
      for (const r of output.errors) kids.push(this.responseBlock(c, r, "error del handler"));
      if (output.global.length) {
        kids.push(div().flex_none().font_family(c.mono).font_weight(600).text_size(12).text_color(c.text).child("Errores del backend (middleware / responder)"));
        for (const r of output.global) kids.push(this.responseBlock(c, { ...r, kind: "json" }, "error global"));
      }
    }
    kids.push(div().flex_none().h(1).bg(c.btnLine));
    kids.push(div().flex_none().font_weight(700).text_size(12.5).text_color(c.text).child("Forma real (última respuesta)"));
    const r = this.resp;
    if (!r) kids.push(div().text_size(12).line_height("17px").text_color(c.muted).child("Envía la petición en la pestaña Probar: aquí aparece la forma que devolvió de verdad."));
    else if (r.error) kids.push(div().text_size(12).line_height("17px").text_color(c.err).child("La última petición falló: no hay respuesta que leer."));
    else if (!r.shape) kids.push(div().text_size(12).line_height("17px").text_color(c.muted).child(`La respuesta (${r.status}) no es JSON: no hay estructura que mostrar.`));
    else kids.push(this.responseBlock(c, { status: r.status, kind: "json", node: r.shape, source: `${elapsedText(r.ms)} · ${sizeText(r.size)}` }, "real"));
    return v_flex().id("fmt").flex_1().min_h(0).gap(8).overflow_y_scrollbar().children(kids);
  }

  tester(c) {
    if (!this.sel) {
      return v_flex().flex_1().min_w(0).h_full().items_center().justify_center().gap(6)
        .child(div().text_size(13).font_weight(600).text_color(c.text).child("Elige un endpoint"))
        .child(div().text_size(12).line_height("18px").text_color(c.muted).child("Al hacer clic se carga en el probador: método, ruta, parámetros y tags; en Código y Formatos, su código y lo que espera y devuelve."));
    }
    return v_flex().flex_1().min_w(0).h_full().min_h(0).gap(8)
      .child(this.endpointHead(c))
      .child(this.tabsRow(c))
      .when(this.tab === "probar", (el) => el.child(this.requestPane(c)).child(this.responsePane(c)))
      .when(this.tab === "codigo", (el) => el.child(this.codePane(c)))
      .when(this.tab === "formatos", (el) => el.child(this.formatsPane(c)));
  }

  header(c) {
    const n = this.current()?.endpoints.length ?? 0;
    const now = Date.now();
    this.ageMin = this.scanned ? Math.floor((now - this.scannedAt) / 60000) : -1;
    const text = this.loading && !this.scanned ? "detectando…"
      : this.loading ? `${n} endpoints · ${this.fromCache ? "en caché · revalidando…" : "revalidando…"}`
        : `${n} endpoints${this.scanned ? ` · ${scannedLabel(this.scannedAt, now)}` : ""}`;
    const t = this.timing;
    return v_flex().flex_none().min_w(0).gap(6)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .when(!this.windowed, (el) => el.child(div().flex_none().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text).child(this.root ? tabName(this.root) : "API · Sin proyecto")))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).tooltip(this.root).child(this.root || "Sin proyecto"))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.muted).child(text))
        .child(btn(c, "rescan", "Actualizar", { onClick: (_ev, cx) => this.scan(cx, true) }).px(8).py(3).tooltip("Vuelve a leer el código y el puerto del servidor"))
        .child(btn(c, "pick", "Carpeta…", { onClick: (_ev, cx) => this.pick(cx) }).px(8).py(3)))
      .child(origenBlock({ div, v_flex }, c, "api", Boolean(this.origenOpen), (_ev, cx2) => { this.origenOpen = !this.origenOpen; cx2.notify(); })) // S25: where the data comes from (collapsed)
      .when(this.scanned && (t.cache != null || t.node != null || t.read != null), (el) => el.child(div().flex_none().min_w(0).font_family(c.mono).text_size(10.5).line_height("15px").text_color(c.faint)
        .child(`detección${t.cache != null ? ` · caché ${t.cache} ms` : ""}${t.node != null ? ` · node ${t.node} ms` : ""}${t.scan != null ? ` · escaneo ${t.scan} ms` : ""}${t.read != null ? ` · contenido a los ${t.read} ms` : ""}`)))
      .when(this.sources.length > 1, (el) => el.child(h_flex().flex_none().min_w(0).gap(6).items_center().flex_wrap()
        .children(((labels) => this.sources.map((s) => this.chip(c, `src-${s.id}`, labels.get(s.id)?.text ?? s.label, s.id === this.srcId,
          (_ev, cx) => { this.srcId = s.id; this.open = new Set(s.endpoints.length > MANY ? [] : groupEndpoints(s.endpoints).map((g) => g.key)); cx.notify(); }).tooltip(labels.get(s.id)?.tip ?? s.label)))(sourceLabels(this.sources, this.root)))))
      .when(Boolean(this.toast), (el) => el.child(div().flex_none().text_size(12).text_color(c.err).child(this.toast)));
  }

  render(cx) {
    const c = tokens();
    this.register();
    if (!this.myTab) { // render only happens while this copy's tab shows: that tab is the active one
      const { tab } = ProjectWatcher.activeTab(spaces());
      if (tab && (panes() ?? []).some((p) => p.tab === tab.id && p.mod === "flujo-api")) this.myTab = tab.id;
    }
    const emptyMsg = !this.root
      ? "Sin proyecto. Abre la API desde una pestaña dentro de un proyecto (botón API de la barra lateral) o elige Carpeta…."
      : this.error ? `Error: ${this.error}`
        : this.scanned && !this.sources.length ? `No se detectó ningún backend Express/Hono bajo ${this.root}. Prueba con Carpeta….` : null;
    const page = v_flex().id("root").size_full().min_h(0).p(10).gap(8).font_family(this.windowed ? c.mono : c.sans).text_color(c.text)
      .child(this.header(c))
      .when(Boolean(emptyMsg), (el) => el.child(div().flex_none().text_size(12.5).line_height("19px").text_color(this.error ? c.err : c.muted).child(emptyMsg)))
      .child(h_flex().id("body").flex_1().min_h(0).min_w(0).gap(10).items_stretch()
        .child(v_flex().id("left").w(340).h_full().flex_none().min_h(0).gap(6)
          .child(h_flex().flex_none().h(30).px(8).gap(6).items_center().rounded(0).border(1).border_color(c.btnLine).bg(c.card)
            .child(svg(ICON("search")).size(13).flex_none().text_color(c.muted))
            .child(Input.new(this.filter).flex_1().min_w(0).text_size(12.5).text_color(c.text)))
          .child(this.tree(c)))
        .child(this.tester(c)));
    if (!this.windowed) return page;
    const title = this.root ? tabName(this.root) : "API · Sin proyecto";
    return windowFrame(c, { id: "api-win", icon: ICON("plug"), title, tip: this.root || title, spec: this.keepSpec(), body: page.flex_1(), afterKeep: () => { if (!this.kept) closeWindow(); } });
  }

  // T44: what `↗ keep` re-opens: the same window under its key (it remembers its spot and comes back on start), marked kept.
  keepSpec() {
    const spec = toolWindowSpec("flujo-api", this.root, 0.66, 0.75);
    return { ...spec, props: { ...spec.props, kept: true } };
  }
}
