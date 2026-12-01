// flujo-sql: the SQL tab (flujo-agentes S21, contract C28). A Herdr tab `SQL · <proyecto>`.
//
// Lists every FUNCTION, PROCEDURE, VIEW and TRIGGER the project defines (never tables), found by reading the SQL
// files and the code (defs.js, uses.js, scan.js) — it never connects to or executes anything against a database and
// never opens `.env*`. Left: the list grouped Funciones / Procedimientos / Vistas / Triggers / Sin definición local with a
// filter box, counts and a `sin uso` mark. Right: the detail of the selected object: signature, description,
// `Dónde se usa` (file:line rows; a click shows ~15 lines of code inline), `Definición` (readonly SQL) and `Cómo probarlo`
// (the header's `Prueba:` line when there is one, else a generated call) with `Copiar llamada` / `Copiar definición`, and
// a `psql` hint only when a README names host, port and database.
//
// Opening: palette entry `SQL: funciones, vistas y procedimientos` = `tab.new {mod:"flujo-sql", name:"SQL"}` (the tab renames
// itself `SQL · <proyecto>`); `tab.new {mod:"flujo-sql", name:"SQL", props:{root:"<folder>"}}` opens one for a folder.
// `props.select` ("adq_spc_aprobar_ticket") selects that object once scanned.
// The project: props.root, else the cwds of the active tab's panes (C17b), else, for the tab that only holds this mod,
// the other tabs of the space with chips to pick another one, or `Carpeta…`.
// Pure logic: ./defs.js ./uses.js ./calls.js ./scan.js ./logic.js (tested in flujo/tests/sql).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Editor, EditorState } from "gpui-base";
import * as fs from "fs/promises";
import { run, exec, spaces, panes, terminals, home, appHome, checking, pickFolder, theme, props as hostProps } from "herdr";
import { tokens, btn, TOAST_MS } from "./tokens.js";
import { windowed, windowFrame, toolWindowSpec, closeWindow } from "./winchrome.js";
import { ProjectWatcher } from "./project.js";
import { projectIo } from "./projectio.js";
import { origenBlock } from "./origen.js";
import { scanProject } from "./scan.js";
import { cacheFile, readCache, writeCache, sameFingerprint, parseScanStatus, scannedLabel, needsRevalidation } from "./scancache.js";
import { signatureOf, testCall, undefinedCall, psqlLine } from "./calls.js";
import { typeLabel } from "./defs.js";
import { loadingNote } from "./sql/carga.js";
import { snippetOf } from "./uses.js";
import {
  tabName, listItems, groupItems, summary, shortRel, countedUses, mentionUses, metaLine, editorHeight, GROUPS,
} from "./logic.js";

const ICON = (n) => `mods/flujo-sql/icons/${n}.svg`;

const reader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};

const joinPath = (root, rel) => `${String(root).replace(/[\\/]+$/, "")}/${rel}`;

export default class FlujoSql extends View {
  init(initProps, cx) {
    // the host passes the props through props(); the init argument can be empty (or an empty object), so look in both
    let host = null;
    try { host = hostProps(); } catch { host = null; }
    const asObject = (p) => { if (typeof p === "string") { try { return JSON.parse(p); } catch { return null; } } return p && typeof p === "object" ? p : null; };
    const a = asObject(initProps);
    const b = asObject(host);
    const props = { ...(b ?? {}), ...(a ?? {}) };
    this.propsRoot = props?.root ? String(props.root) : "";
    this.propsSelect = props?.select ? String(props.select) : "";
    this.kept = props?.kept === true; // T44: the keyed copy `↗ keep` re-opened (the unkeyed, centered one closes itself)
    this.root = this.propsRoot;
    this.rootSource = this.propsRoot ? "props" : "";
    let h0 = "";
    try { h0 = home(); } catch { h0 = ""; }
    this.watch = new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h0 });
    this.regAt = 0;
    this.choices = [];
    this.scan = null; // the scanProject result
    this.items = [];
    this.loading = false;
    this.testsPending = false;
    this.scanId = 0;
    this.scanned = false;
    this.progress = "";
    this.fromCache = false; // what is on screen came from data/cache/sql and is being revalidated (T38b)
    this.scannedAt = 0; // when the shown result was scanned, or last confirmed unchanged by the fingerprint
    this.fp = null; // fingerprint of the files behind the shown result
    this.timing = {}; // { cache, fp, scan } ms, shown in the muted stats line
    this.progressAt = 0;
    this.myTab = ""; // this copy's tab id, learnt on its first render (it only renders while shown)
    this.windowed = windowed(); // opened as a floating window (S14): shown whenever it exists, drawn with the terminal window chrome
    this.wasShown = false;
    this.ageMin = -1;
    this.error = null;
    this.tests = false;
    this.closed = new Set(); // collapsed group keys
    this.sel = null; // item id
    this.snip = null; // { id, loading, data } the inline code fragment
    this.fileCache = new Map();
    this.copied = "";
    this.renamed = "";
    this.tc = { header: null, generated: null, note: "" };

    this.filter = InputState.new({ placeholder: "Filtrar: nombre, descripción, archivo donde se usa…" });
    this.filter.on("change", (_e, cx) => cx.notify());
    const t = theme() ?? {};
    const syntax = { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6, boolean: t.ansi3, punctuation: t.muted };
    const ed = () => EditorState.new({ language: "sql", value: "", readonly: true, line_numbers: false, folding: false, syntax });
    this.sigEd = ed();
    this.defEd = EditorState.new({ language: "sql", value: "", readonly: true, line_numbers: true, folding: false, syntax });
    this.hdrEd = ed();
    this.genEd = ed();

    if (checking()) return; // herdr-app check: no timers, no disk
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
  // check; a scan only if something changed); while it stays shown, redraw when the `escaneado hace N` minute changes.
  tick(cx) {
    if (!this.root || !this.scanned) return;
    const shown = this.isShown();
    const justShown = shown && !this.wasShown;
    this.wasShown = shown;
    if (!shown) return;
    const now = Date.now();
    if (justShown && needsRevalidation({ scannedAt: this.scannedAt, now, busy: this.loading })) { this.rescan(cx); return; }
    if (Math.floor((now - this.scannedAt) / 60000) !== this.ageMin) cx.notify();
  }

  // Brings data/cache/sql/<slug>.json up to date with a small node process (scan-cli.mjs: the same scan.js, ~15x faster than
  // the host, plus the fingerprint check; the host has no stat). -> { status: "fresh"|"scanned", fp, ms, scanMs } or null when
  // node cannot run it (then the tab scans by itself, below).
  async nodeScan(root, file, force) {
    const t = Date.now();
    try {
      const cli = `${String(appHome()).replace(/\\/g, "/")}/mods/flujo-sql/scan-cli.mjs`;
      const r = await exec("node", [cli, root, file, ...(force ? ["--force"] : [])], { timeout: 120000 });
      this.timing = { ...this.timing, node: Date.now() - t };
      return r.code === 0 ? parseScanStatus(r.stdout) : null;
    } catch { return null; }
  }

  // ---- project ---------------------------------------------------------------------------------------

  // C30 (1): a tool tab's project is the root it was opened with (props), else the one recorded for this tab in
  // flujo/tabs.json, else its name `SQL · X` matched against known roots; nothing else (no other tab, no space folder,
  // no guess). Only while this view's own tab shows (a hidden instance must not adopt another tab's project).
  adoptRoot(cx) {
    const snap = { spaces: spaces(), panes: panes(), terms: terminals() };
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    if (!tab || !snap.panes.some((p) => p.tab === tab.id && p.mod === "flujo-sql")) return;
    const r = this.watch.get(snap, () => { try { this.ensureRoot(cx); } catch { /* gone */ } });
    if (r.root) { this.root = r.root; this.rootSource = r.source; }
  }

  // The tab records its root in flujo/tabs.json so the other views (servers panel, logs, skills) see it.
  register() {
    if (!this.root || checking() || Date.now() - this.regAt < 5000) return;
    this.regAt = Date.now();
    this.watch.registerTool({ spaces: spaces(), panes: panes() }, "flujo-sql", this.root).catch(() => {});
  }

  ensureRoot(cx) {
    if (this.root && this.scanned) return;
    if (!this.root) this.adoptRoot(cx);
    if (this.root && !this.loading && !this.scanned) this.rescan(cx);
    cx.notify();
  }

  setRoot(root, cx) {
    this.root = String(root);
    this.rootSource = "chosen";
    this.regAt = 0; // record the chosen folder for this tab
    this.scanned = false;
    this.fromCache = false;
    this.fp = null;
    this.scan = null;
    this.items = [];
    this.sel = null;
    this.snip = null;
    this.rescan(cx);
    cx.notify();
  }

  // The tab is called `SQL · <proyecto>` (the palette opens it with a fixed name).
  renameTab() {
    try {
      const want = tabName(this.root);
      if (this.renamed === want) return;
      const space = (spaces() ?? []).find((s) => s.active);
      const tab = space?.tabs?.find((t) => t.active);
      const mine = (panes() ?? []).find((p) => p.mod === "flujo-sql" && p.tab === tab?.id);
      if (!tab || !mine) return;
      this.renamed = want;
      if (tab.name !== want) run("tab.rename", { id: tab.id, name: want });
    } catch { /* cosmetic */ }
  }

  // ---- scan ------------------------------------------------------------------------------------------

  // T38b (C36 items 2, 9): the first scan of a root shows the cached result at once (`en caché · revalidando…`); then, in the
  // background, scan-cli.mjs (node) compares the project's fingerprint with the stored one: equal -> nothing to redo; different
  // (no cache, or `force` = Actualizar) -> it scans and rewrites the cache entry, which the tab reads and shows. The screen
  // stays on the old result meanwhile. If node cannot run, the tab scans by itself (`hostScan`: time-budget yields, pool of 8).
  rescan(cx, force = false) {
    if (!this.root) return;
    const id = ++this.scanId; // a newer scan (another folder, Actualizar) makes this one's results stale
    this.loading = true;
    this.testsPending = false;
    this.error = null;
    this.progress = this.scanned ? "" : loadingNote("cache");
    const root = this.root;
    const t0 = Date.now();
    cx.spawn(async (cx) => {
      try {
        const file = cacheFile(appHome(), "sql", root);
        const expect = { kind: "sql", root };
        if (!force && !this.scanned) {
          const entry = await readCache(file, expect);
          if (id !== this.scanId) return;
          if (entry) {
            this.present(entry, true, cx);
            this.timing = { cache: Date.now() - t0 };
          } else {
            this.progress = loadingNote("first"); // T44: no cache yet -> one full read in node; say so
            cx.notify();
          }
        }
        const via = await this.nodeScan(root, file, force);
        if (id !== this.scanId) return;
        if (via) {
          if (!force && this.scanned && sameFingerprint(via.fp, this.fp)) { // no file changed since what is on screen
            this.fromCache = false;
            this.scannedAt = Date.now();
            this.loading = false;
            cx.notify();
            return;
          }
          const entry = await readCache(file, expect); // what the helper just wrote (or found current)
          if (id !== this.scanId) return;
          if (entry) {
            this.present(entry, false, cx);
            if (via.status === "fresh") this.scannedAt = Date.now();
            this.timing = { ...this.timing, scan: via.scanMs, read: Date.now() - t0 };
            this.loading = false;
            cx.notify();
            return;
          }
        }
        await this.hostScan(cx, id, root, file);
      } catch (e) {
        if (id === this.scanId) { this.error = String(e?.message ?? e); this.loading = false; this.testsPending = false; }
      }
      cx.notify();
    });
  }

  // A cache entry on screen: `cached` = shown before it was checked against the files.
  present(entry, cached, cx) {
    this.scan = { ...entry.data, pendingTests: 0 };
    this.fp = entry.fingerprint;
    this.fromCache = cached;
    this.scannedAt = entry.scannedAt;
    this.progress = "";
    this.showResult(cx);
    cx.notify();
  }

  // The scan inside the host, for when node is not there: the work is cut into ~8 ms slices (a yield costs the host ~24 ms,
  // so one per file made a large project take 6 s), files are read 8 at a time, test files after the list is out. No fingerprint is
  // known, so the entry it writes is shown first next time and then scanned again.
  async hostScan(cx, id, root, file) {
    const ts = Date.now();
    const result = await scanProject(root, reader, {
      deferTests: true, // test files are read after the list is on screen
      yieldFn: () => new Promise((resolve) => cx.timer.after(1, () => resolve())),
      // the progress text is cosmetic: redraw at most 4 times a second (the scan now yields every ~8 ms, and every redraw
      // lays out the whole list, which is what a yield then waits for)
      onProgress: (p) => {
        if (id !== this.scanId) return;
        this.progress = `${p.phase}${p.total ? ` ${p.done}/${p.total}` : "…"}${p.detail ? ` · ${p.detail.split("/").pop()}` : ""}`;
        const t = Date.now();
        if (t - this.progressAt >= 250) { this.progressAt = t; cx.notify(); }
      },
    });
    if (id !== this.scanId) return;
    this.scan = result;
    this.fp = null;
    this.fromCache = false;
    this.scannedAt = Date.now();
    this.timing = { ...this.timing, scan: Date.now() - ts };
    this.showResult(cx);
    this.loading = false;
    cx.notify();
    if (result.pendingTests) {
      this.testsPending = true;
      cx.notify();
      await result.finishTests();
      if (id !== this.scanId) return;
      this.testsPending = false;
      this.refreshItems();
    }
    // the entry holds the complete result (tests included), so it is written once everything is read
    writeCache(file, { kind: "sql", root, fingerprint: null, scannedAt: this.scannedAt, ms: result.stats.ms, data: result }).catch(() => {});
  }

  // A (cached or fresh) result is on screen: the list, props.select, the open object's editors and the tab name.
  showResult(cx) {
    this.refreshItems();
    this.scanned = true;
    this.selectFromProps(cx);
    const cur = this.sel ? this.item(this.sel) : null;
    if (cur) this.select(cur, cx); // the same object, now from the new data
    this.renameTab();
  }

  refreshItems() {
    this.items = listItems(this.scan, { tests: this.tests });
    if (this.sel && !this.items.some((i) => i.id === this.sel)) this.sel = null;
  }

  selectFromProps(cx) {
    const want = this.propsSelect.toLowerCase();
    this.propsSelect = "";
    if (!want) return;
    const hit = this.items.find((i) => i.defined && i.name.toLowerCase() === want) ?? this.items.find((i) => i.name.toLowerCase() === want);
    if (hit) this.select(hit, cx);
  }

  item(id) {
    return this.items.find((i) => i.id === id) ?? null;
  }

  select(item, cx) {
    this.sel = item.id;
    this.snip = null;
    const o = item.obj;
    if (item.defined) {
      this.sigEd.set_value(signatureOf(o));
      this.defEd.set_value(o.definition);
      this.tc = testCall(o);
    } else {
      this.sigEd.set_value("");
      this.defEd.set_value("");
      this.tc = { header: null, generated: undefinedCall(o), note: "" };
    }
    this.hdrEd.set_value(this.tc.header ?? "");
    this.genEd.set_value(this.tc.generated ?? "");
    cx.notify();
  }

  goTo(key, cx) {
    const hit = this.items.find((i) => i.defined && i.key === key);
    if (!hit) return;
    this.closed.delete(hit.group);
    this.select(hit, cx);
  }

  // ---- code fragment (inline, no external editor) ---------------------------------------------------

  toggleSnippet(u, cx) {
    const id = `${u.file}:${u.line}`;
    if (this.snip?.id === id) { this.snip = null; cx.notify(); return; }
    this.snip = { id, loading: true, data: null };
    cx.notify();
    cx.spawn(async (cx) => {
      let text = this.fileCache.get(u.file);
      if (text == null) {
        text = await reader.read(joinPath(this.root, u.file));
        if (text != null) { if (this.fileCache.size > 40) this.fileCache.clear(); this.fileCache.set(u.file, text); }
      }
      if (this.snip?.id !== id) return;
      this.snip = { id, loading: false, data: text == null ? null : snippetOf(text, u.line, 5, 9) };
      cx.notify();
    });
  }

  flash(what, cx) {
    this.copied = what;
    cx.notify();
    cx.timer.after(TOAST_MS.short, (cx) => { if (this.copied === what) { this.copied = ""; cx.notify(); } });
  }

  copy(what, text, cx) {
    if (!text) return;
    cx.write_to_clipboard(text);
    this.flash(what, cx);
  }

  async pick(cx) {
    try {
      const folder = await pickFolder({ prompt: "Proyecto" });
      if (folder) this.setRoot(folder, cx);
    } catch { /* cancelled */ }
  }

  // ---- pieces ----------------------------------------------------------------------------------------

  tone(c, group) {
    return { function: c.info, procedure: c.ok, view: c.accentSoft, trigger: c.warn, undefined: c.muted }[group] ?? c.muted;
  }

  badge(c, group, text) {
    const color = this.tone(c, group);
    return div().w(30).flex_none().font_family(c.mono).font_weight(700).text_size(10.5).line_height("16px").text_color(color).child(text);
  }

  chip(c, id, label, on, onClick, tone) {
    const color = tone ?? c.accent;
    return h_flex().id(id).flex_none().px(8).py(3).rounded(0).border(1).cursor_pointer().whitespace_nowrap().text_size(12).line_height("16px")
      .font_family(c.mono).font_weight(on ? 700 : 500)
      .border_color(on ? color : c.btnLine).text_color(on ? color : c.muted).hover((s) => s.bg(c.selected))
      .on_click(onClick).child(label);
  }

  tag(c, text, color, tip) {
    const el = div().flex_none().px(5).rounded(0).border(1).border_color(color).font_family(c.mono).text_size(10.5).line_height("15px").text_color(color).child(text);
    return tip ? el.tooltip(tip) : el;
  }

  row(c, item) {
    const on = this.sel === item.id;
    return h_flex().id(`it-${item.id}`).flex_none().min_w(0).gap(6).items_center().pl(14).pr(6).py(3).rounded(0).cursor_pointer()
      .when(on, (el) => el.bg(c.selected)).hover((s) => s.bg(c.selected))
      .on_click((_e, cx) => this.select(item, cx))
      .child(this.badge(c, item.group, GROUPS.find((g) => g.key === item.group)?.badge ?? ""))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.text).tooltip(item.desc ? `${item.name}\n${item.desc}` : item.name).child(item.name))
      .when(item.sinUso, (el) => el.child(this.tag(c, "sin uso", c.warn, "Ni el código ni otra definición SQL lo nombran")))
      .when(!item.sinUso && item.uses === 0 && item.callers > 0, (el) => el.child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.muted).tooltip(`Solo lo llaman otras definiciones SQL (${item.callers})`).child("sql")))
      .when(item.uses > 0, (el) => el.child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.muted).tooltip(`${item.uses} lugares del código`).child(String(item.uses))));
  }

  list(c) {
    const query = this.filter.value();
    const groups = groupItems(this.items, query, this.tests);
    const searching = Boolean(query.trim());
    const kids = [];
    for (const g of groups) {
      const open = searching || !this.closed.has(g.key);
      kids.push(h_flex().id(`gr-${g.key}`).flex_none().min_w(0).gap(6).items_center().px(6).py(4).mt(2).rounded(0).cursor_pointer().hover((s) => s.bg(c.selected))
        .on_click((_e, cx) => { if (this.closed.has(g.key)) this.closed.delete(g.key); else this.closed.add(g.key); cx.notify(); })
        .child(div().w(10).flex_none().text_size(10.5).text_color(c.muted).child(open ? "▾" : "▸"))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(this.tone(c, g.key)).child(g.label))
        .child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(c.muted).child(searching ? `${g.items.length}/${g.total}` : String(g.total))));
      if (open) for (const i of g.items) kids.push(this.row(c, i));
    }
    if (!kids.length) kids.push(div().p(8).text_size(12).line_height("18px").text_color(c.muted).child(this.loading ? "Leyendo el SQL del proyecto…" : this.items.length ? "Nada coincide con el filtro." : "Sin objetos SQL."));
    return v_flex().id("list").flex_1().min_h(0).overflow_y_scrollbar().gap(1).children(kids);
  }

  section(c, title, right) {
    return h_flex().flex_none().min_w(0).gap(8).items_center().mt(4)
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(11).line_height("15px").text_color(c.muted).child(String(title).toUpperCase()))
      .children(right ?? []);
  }

  box(c, state, text, min = 44) {
    return div().flex_none().w_full().h(editorHeight(text, min)).px(6).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card).overflow_hidden()
      .child(Editor.new(state).size_full().text_size(12));
  }

  useRow(c, u) {
    const id = `${u.file}:${u.line}`;
    const open = this.snip?.id === id;
    const rows = [h_flex().id(`use-${id}`).flex_none().min_w(0).gap(8).items_center().px(6).py(3).rounded(0).cursor_pointer()
      .when(open, (el) => el.bg(c.selected)).hover((s) => s.bg(c.selected))
      .on_click((_e, cx) => this.toggleSnippet(u, cx))
      .child(div().w(10).flex_none().text_size(10.5).text_color(c.muted).child(open ? "▾" : "▸"))
      .child(div().flex_none().max_w(300).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(u.comment ? c.muted : c.accent).tooltip(id).child(`${shortRel(u.file)}:${u.line}`))
      .when(u.test, (el) => el.child(this.tag(c, "test", c.muted)))
      .when(u.comment, (el) => el.child(this.tag(c, "comentario", c.muted)))
      .when(u.dynamic, (el) => el.child(this.tag(c, "dinámico", c.info, "El nombre se arma en tiempo de ejecución (`${...}_sufijo`); se deduce porque el archivo nombra la base")))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).line_height("16px").text_color(c.muted).child(u.text))];
    if (open) rows.push(this.snippet(c, u));
    return v_flex().flex_none().min_w(0).gap(2).children(rows);
  }

  snippet(c, u) {
    const s = this.snip;
    if (!s || s.loading) return div().ml(24).p(6).text_size(12).text_color(c.muted).child("Leyendo el archivo…");
    if (!s.data) return div().ml(24).p(6).text_size(12).text_color(c.err).child(`No se pudo leer ${u.file}`);
    return v_flex().flex_none().ml(24).min_w(0).py(4).rounded(0).border(1).border_color(c.btnLine).bg(c.card)
      .children(s.data.lines.map((l) => h_flex().flex_none().min_w(0).gap(8).px(8).py(1).when(l.n === s.data.hit, (el) => el.bg(c.selected))
        .child(div().w(34).flex_none().font_family(c.mono).text_size(11).line_height("16px").text_color(l.n === s.data.hit ? c.accent : c.faint).child(String(l.n)))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(l.n === s.data.hit ? c.text : c.muted).child(String(l.text ?? "").replace(/\t/g, "  ")))));
  }

  usesBlock(c, item) {
    const o = item.obj;
    const kids = [];
    const counted = countedUses(o.uses, this.tests);
    const mentions = mentionUses(o.uses, this.tests);
    const hiddenTests = this.tests ? 0 : (o.uses ?? []).filter((u) => u.test && !u.comment).length;
    kids.push(this.section(c, `Dónde se usa (${counted.length})`));
    for (const u of counted) kids.push(this.useRow(c, u));
    if (!counted.length) {
      kids.push(div().flex_none().px(6).text_size(12).line_height("18px").text_color(c.muted)
        .child(item.defined ? "Ningún archivo de código (src/**/*.{ts,js,mjs,cjs}) lo nombra." : "Sin llamadas fuera de los tests."));
    }
    if (hiddenTests) kids.push(div().flex_none().px(6).text_size(12).text_color(c.faint).child(`+ ${hiddenTests} en tests (activa «incluir tests» para verlos)`));
    const callers = o.calledBy ?? [];
    if (callers.length) {
      kids.push(this.section(c, `Lo llaman otras definiciones SQL (${callers.length})`));
      kids.push(h_flex().flex_none().min_w(0).gap(6).flex_wrap()
        .children(callers.map((k) => this.chip(c, `by-${k.key}`, k.name, false, (_e, cx) => this.goTo(k.key, cx), this.tone(c, k.kind)))));
    }
    if (mentions.length) {
      kids.push(this.section(c, `Mencionada en comentarios (${mentions.length})`));
      for (const u of mentions) kids.push(this.useRow(c, u));
    }
    return v_flex().flex_none().min_w(0).gap(3).children(kids);
  }

  detail(c) {
    const item = this.sel ? this.item(this.sel) : null;
    if (!item) {
      return v_flex().flex_1().min_w(0).h_full().items_center().justify_center().gap(6)
        .child(div().text_size(13).font_weight(600).text_color(c.text).child("Elige un objeto"))
        .child(div().text_size(12).line_height("18px").text_color(c.muted).child("Verás cómo se define, dónde se usa y cómo probarlo."));
    }
    const o = item.obj;
    const kids = [];
    kids.push(h_flex().flex_none().min_w(0).gap(8).items_center().flex_wrap()
      .child(div().min_w(0).font_family(c.mono).font_weight(600).text_size(13).line_height("19.5px").text_color(c.text).child(item.name))
      .child(this.tag(c, item.defined ? typeLabel(o) : "sin definición local", this.tone(c, item.group)))
      .when(item.sinUso, (el) => el.child(this.tag(c, "sin uso", c.warn, "Ni el código ni otra definición SQL lo nombran"))));
    if (item.defined) {
      kids.push(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).tooltip(`${o.file}:${o.line}`).child(`${shortRel(o.file, 4)}:${o.line}`))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.faint).child(metaLine(o))));
      if (o.description) kids.push(div().flex_none().min_w(0).text_size(12.5).line_height("19px").text_color(c.text).child(o.description));
      kids.push(this.section(c, "Firma"));
      kids.push(this.box(c, this.sigEd, signatureOf(o), 36));
      if (o.overloads?.length) {
        kids.push(div().flex_none().min_w(0).font_family(c.mono).text_size(11).line_height("16px").text_color(c.faint)
          .child(`Otras sobrecargas vivas: ${o.overloads.map((v) => `${o.name}(${v.signature})`).join(" · ")}`));
      }
    } else {
      kids.push(div().flex_none().text_size(12.5).line_height("19px").text_color(c.muted)
        .child(`El código llama a ${item.name} pero ningún .sql de este proyecto lo define (¿otra base, una extensión o una función del sistema?).`));
    }
    kids.push(this.usesBlock(c, item));
    if (item.defined) {
      kids.push(this.section(c, "Definición", [btn(c, "copy-def", this.copied === "def" ? "✓ Copiado" : "Copiar definición", { onClick: (_e, cx) => this.copy("def", o.definition, cx) }).px(8).py(3)]));
      kids.push(this.box(c, this.defEd, o.definition, 120));
    }
    // how to try it
    const tc = this.tc;
    kids.push(this.section(c, "Cómo probarlo"));
    if (tc.note) kids.push(div().flex_none().min_w(0).text_size(12).line_height("18px").text_color(c.muted).child(tc.note));
    if (tc.header) {
      kids.push(this.section(c, "Prueba de la cabecera", [btn(c, "copy-hdr", this.copied === "hdr" ? "✓ Copiado" : "Copiar llamada", { onClick: (_e, cx) => this.copy("hdr", tc.header, cx) }).px(8).py(3)]));
      kids.push(this.box(c, this.hdrEd, tc.header, 36));
    }
    if (tc.generated) {
      kids.push(this.section(c, tc.header ? "Llamada generada" : "Llamada generada (con valores de ejemplo)", [btn(c, "copy-gen", this.copied === "gen" ? "✓ Copiado" : "Copiar llamada", { primary: !tc.header, onClick: (_e, cx) => this.copy("gen", tc.generated, cx) }).px(8).py(3)]));
      kids.push(this.box(c, this.genEd, tc.generated, 36));
    } else if (!tc.header && !tc.note) {
      kids.push(div().flex_none().text_size(12).text_color(c.muted).child("No hay una llamada que generar para este objeto."));
    }
    const hints = this.scan?.psql ?? [];
    if (hints.length) {
      kids.push(h_flex().flex_none().min_w(0).gap(6).flex_wrap().items_center()
        .child(div().flex_none().text_size(11).text_color(c.faint).child("Para correrlo (el usuario y la clave los pide psql):"))
        .children(hints.map((t, n) => h_flex().id(`psql-${n}`).flex_none().gap(6).items_center().px(8).py(3).rounded(0).border(1).border_color(c.btnLine).cursor_pointer().hover((s) => s.bg(c.selected))
          .on_click((_e, cx) => this.copy(`psql-${n}`, psqlLine(t), cx))
          .child(div().font_family(c.mono).text_size(11).text_color(c.muted).child(psqlLine(t)))
          .child(div().text_size(10.5).text_color(this.copied === `psql-${n}` ? c.ok : c.faint).child(this.copied === `psql-${n}` ? "✓ copiado" : "copiar")))));
    }
    return v_flex().id("detail").flex_1().min_w(0).h_full().min_h(0).gap(8).pr(6).overflow_y_scrollbar().children(kids);
  }

  header(c) {
    const s = summary(this.items);
    const st = this.scan?.stats;
    const now = Date.now();
    this.ageMin = this.scanned ? Math.floor((now - this.scannedAt) / 60000) : -1;
    const counts = `${countText(s.defined)} · ${s.sinUso} sin uso${s.undefinedCount ? ` · ${s.undefinedCount} sin definición local` : ""}`;
    const text = this.loading && !this.scanned ? `leyendo… ${this.progress}`
      : this.loading ? `${counts} · ${this.fromCache ? "en caché · revalidando…" : "revalidando…"}${this.progress ? ` ${this.progress}` : ""}`
        : this.scanned ? `${counts}${this.testsPending ? ` · leyendo tests… ${this.progress}` : ""} · ${scannedLabel(this.scannedAt, now)}` : "";
    return v_flex().flex_none().min_w(0).gap(6)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .when(!this.windowed, (el) => el.child(svg(ICON("database")).size(15).flex_none().text_color(c.accent))
          .child(div().flex_none().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text).child(this.root ? tabName(this.root) : "SQL · Sin proyecto")))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).tooltip(this.root).child(this.root || "Sin proyecto"))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.muted).child(text))
        .child(this.chip(c, "tests", `${this.tests ? "✓" : "○"} incluir tests`, this.tests, (_e, cx) => { this.tests = !this.tests; this.refreshItems(); cx.notify(); }, c.warn)
          .tooltip("Cuenta también los usos que están en archivos de prueba (*.test.ts, test/, __tests__/)"))
        .child(btn(c, "rescan", "Actualizar", { onClick: (_e, cx) => this.rescan(cx, true) }).px(8).py(3).tooltip("Vuelve a leer los .sql y el código"))
        .child(btn(c, "pick", "Carpeta…", { onClick: (_e, cx) => this.pick(cx) }).px(8).py(3)))
      .child(origenBlock({ div, v_flex }, c, "sql", Boolean(this.origenOpen), (_e, cx2) => { this.origenOpen = !this.origenOpen; cx2.notify(); })) // S25: where the data comes from (collapsed)
      .when(Boolean(st && this.scanned), (el) => el.child(div().flex_none().min_w(0).font_family(c.mono).text_size(10.5).line_height("15px").text_color(c.faint)
        .child(`${st.definitionFiles} archivos .sql · ${st.codeFiles} de código · ${st.ms} ms (listar ${st.phases?.list} · sql ${st.phases?.definitions} · código ${st.phases?.usages}${st.yields != null ? ` · ${st.yields} cesiones, ${st.yieldMs} ms cedidos, ${st.readWaitMs} ms esperando lecturas` : ""})${st.branchCopies?.length ? ` · copias de otras ramas ignoradas: ${st.branchCopies.join(", ")}` : ""}${st.truncated ? " · lectura cortada (proyecto muy grande)" : ""}${st.slow?.length ? ` · más lentos: ${st.slow.map((x) => `${x.rel.split("/").pop()} ${x.ms} ms`).join(", ")}` : ""}${this.timing.cache != null ? ` · caché ${this.timing.cache} ms` : ""}${this.timing.node != null ? ` · node ${this.timing.node} ms` : ""}${this.timing.scan != null ? ` · escaneo ${this.timing.scan} ms` : ""}${this.timing.read != null ? ` · contenido a los ${this.timing.read} ms` : ""}`)));
  }

  render(cx) {
    const c = tokens();
    this.register();
    if (!this.myTab) { // render only happens while this copy's tab shows: that tab is the active one
      const { tab } = ProjectWatcher.activeTab(spaces());
      if (tab && (panes() ?? []).some((p) => p.tab === tab.id && p.mod === "flujo-sql")) this.myTab = tab.id;
    }
    const empty = !this.root
      ? "Sin proyecto. Abre el SQL desde una pestaña dentro de un proyecto (botón SQL de la barra lateral) o elige Carpeta…."
      : this.error ? `Error: ${this.error}`
        : this.scanned && !this.items.some((i) => i.defined) ? "Este proyecto no define funciones, vistas ni procedimientos" : null;
    const body = this.loading && !this.scanned
      ? v_flex().id("loading").flex_1().min_h(0).items_center().justify_center().gap(6)
        .child(div().text_size(13).font_weight(600).text_color(c.text).child("Leyendo el SQL del proyecto…"))
        .child(div().font_family(c.mono).text_size(12).text_color(c.muted).child(this.progress))
      : h_flex().id("body").flex_1().min_h(0).min_w(0).gap(10).items_stretch()
        .child(v_flex().id("left").w(360).h_full().flex_none().min_h(0).gap(6)
          .child(h_flex().flex_none().h(30).px(8).gap(6).items_center().rounded(0).border(1).border_color(c.btnLine).bg(c.card)
            .child(svg(ICON("search")).size(13).flex_none().text_color(c.muted))
            .child(Input.new(this.filter).flex_1().min_w(0).text_size(12.5).text_color(c.text)))
          .child(this.list(c)))
        .child(this.detail(c));
    const page = v_flex().id("root").size_full().min_h(0).p(10).gap(8).font_family(this.windowed ? c.mono : c.sans).text_color(c.text)
      .child(this.header(c))
      .when(Boolean(empty), (el) => el.child(div().flex_none().text_size(12.5).line_height("19px").text_color(this.error ? c.err : c.muted).child(empty)))
      .child(body);
    if (!this.windowed) return page;
    const title = this.root ? tabName(this.root) : "SQL · Sin proyecto";
    return windowFrame(c, { id: "sql-win", icon: ICON("database"), title, tip: this.root || title, spec: this.keepSpec(), body: page.flex_1(), afterKeep: () => { if (!this.kept) closeWindow(); } });
  }

  // T44: what `↗ keep` re-opens: the same window under its key (it remembers its spot and comes back on start), marked kept.
  keepSpec() {
    const spec = toolWindowSpec("flujo-sql", this.root, 0.66, 0.75);
    return { ...spec, props: { ...spec.props, kept: true } };
  }
}

function countText(n) {
  return `${n} ${n === 1 ? "objeto" : "objetos"}`;
}
