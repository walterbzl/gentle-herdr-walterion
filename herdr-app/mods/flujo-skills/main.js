// flujo-skills: the skills window (flujo-agentes S15, contract C21).
// A floating window (`mod.json` overlay kind "window") that lists every skill and agent definition on the
// machine in one place, to read and copy quickly. Opened by the palette entry `Skills (buscar, leer, copiar)`
// or by a key bound to `mod.open:flujo-skills` (`mod.open` again closes it).
//
// Sources are `flujo/skills.json` (editable: roots with label, path, kind, enabled and exclude patterns); the
// pure scanner, grouper and filter are in ./scan.js (tested: flujo/tests/skills). One row per name, with a badge
// per source, a count when several roots hold a copy and `≠` when those copies' contents differ. The detail shows
// the selected copy read-only (a copy selector appears when there are several), its path, and the buttons
// Copiar contenido / Copiar ruta / Abrir en terminal (Herdr) / Actualizar.
//
// The list has two collapsible sections (S22 / C26): `Globales` (every non-project source) and `Proyecto · <nombre>`
// (the `proyecto` source), each with its count; a skill in both shows in both; search and chips filter both.
//
// The scan is async (a loading state shows first), read only (only SKILL.md and agent .md files are read, never
// anything else beside them), and cached per root in memory for the life of this module: opening the window again
// is instant, Actualizar rescans. A source whose chip is off (Plugins sincronizados) is scanned only when switched on.
// Project sources (`<project>`) use the project of the active tab (project.js, C30): the focused terminal's project,
// a tool tab's own root; no project -> the Proyecto section is empty and says `Sin proyecto`. A Herdr space's folder is never used.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle, EditorState, Editor } from "gpui-base";
import { exec, hc, run, panes, spaces, terminals, home, appHome, checking, closeOverlay, props, settings, theme } from "herdr";
import { openDocument } from "./abrir.js";
import * as fs from "fs/promises";
import { windowFrame, closeWindow } from "./winchrome.js";
import { tokens, btn, kbd, eyebrow } from "./tokens.js";
import { ProjectWatcher } from "./project.js";
import { projectIo } from "./projectio.js";
import { origenBlock } from "./origen.js";
import { checkConfig, defaultSources, scanRoot, mapPool, resolveActiveGentle, groupSections, onlySources, PROJECT_SOURCE, countBySource, copyLabel, norm, basename, rootCacheKey, initialPick, stepPick, parseLast, packLast } from "./scan.js";

// One font scale for the list and the detail (C36 item 20): name / title, body text, and paths, badges and meta lines.
const FS = { title: 13, body: 12, meta: 11 };
const ROW_H = 62;
const HEAD_H = 32;
const HINT_H = 40;
const LEFT_W = 410;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Scan results kept for the life of this module: rootCacheKey(root, ctx) -> scanRoot's result. A window opened with
// props.prewarm fills it without drawing anything, so the first real open finds everything here.
const CACHE = new Map();
// The row used last (data/cache/skills/last.json): undefined until read, then its id ("" = none).
let LAST;

const io = {
  async readdir(p) {
    const items = await fs.readdir(p, { withFileTypes: true });
    return items.map((d) => ({ name: d.name, isDirectory: d.isDirectory() }));
  },
  readFile: (p) => fs.readFile(p, "utf8"),
  exists: (p) => fs.exists(p),
};

const isWin = (h) => /^[A-Za-z]:/.test(String(h ?? ""));
const shown = (p, win) => (win ? String(p).replace(/\//g, "\\") : String(p));
const stop = (_e, cx) => cx.stop_propagation();
const clockText = (ms) => {
  const d = new Date(ms);
  const z = (n) => String(n).padStart(2, "0");
  return `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
};

export default class FlujoSkills extends View {
  init(_props, cx) {
    this.cfg = null;
    this.error = "";
    this.home = "";
    this.win = false;
    this.ctx = null; // { home, activeGentle, project }
    this.active = new Set(); // source ids whose chip is on
    this.results = new Map(); // root id -> scanRoot result (this copy's view of CACHE)
    this.loading = true;
    this.scanning = false;
    this.again = null; // a scan asked for while one runs: { force }
    this.scannedAt = 0;
    this.opened = false; // the first list has been shown (the last used row is only restored then)
    this.prewarm = false;
    this.openedAt = Date.now(); // for the `contenido a los N ms` stat
    this.firstMs = 0; // from opening to the first list
    this.scanMs = 0; // time of the last scan that really read files (0: everything came from the memory cache)
    this.query = "";
    this.sel = "";
    this.copyIdx = 0;
    this.status = null; // { id, text, tone }
    this.collapsed = new Set(); // section ids ("global" | "project") folded away
    this.memo = { key: "", sections: [], all: [], view: [], items: [], at: new Map() };
    this.editorKey = "";

    this.handle = cx.focus_handle();
    this.listScroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Buscar por nombre, descripción o fuente…" });
    // typing selects the best match; clearing the search goes back to what was selected (or nothing), never to the first row
    this.input.on("change", (_e, cx) => {
      const before = this.sel;
      this.query = this.input.value();
      this.sel = "";
      this.copyIdx = 0;
      this.pick(cx, this.query.trim() ? this.groups()[0] ?? null : initialPick(this.allGroups(), before), false, true);
    });
    const t = theme() ?? {};
    const hex = (v) => (typeof v === "string" && v.startsWith("#") ? v : undefined);
    const syntax = {};
    for (const [k, v] of Object.entries({ heading: hex(t.accent), strong: hex(t.foreground), emphasis: hex(t.foreground), code: hex(t.ansi2), quote: hex(t.dim), list: hex(t.accent), link: hex(t.ansi4) })) if (v) syntax[k] = v;
    this.editor = EditorState.new({ language: "markdown", value: "", readonly: true, soft_wrap: true, line_numbers: false, folding: false, font_family: settings()?.font_family, syntax });

    if (checking()) { this.loading = false; return; } // herdr-app check runs init for real: no scan
    // props.prewarm (C36 item 9): the window opened by something else a few seconds after startup, only to fill CACHE; it
    // draws nothing, takes no focus and closes itself when the scan is done.
    let given = null;
    try { given = props(); } catch { given = null; }
    this.prewarm = given?.prewarm === true;
    this.kept = given?.kept === true; // T44: the keyed copy `↗ keep` re-opened (mod.open opens it unkeyed and centered)
    if (!this.prewarm) {
      this.input.focus();
      cx.timer.after(300, () => this.input.focus());
    }
    try { this.home = norm(home()); this.win = isWin(this.home); } catch { this.home = ""; }
    this.rescan(cx, false);
  }

  // The row used last: kept in memory for the life of the module and in data/cache/skills/last.json across restarts.
  async loadLast() {
    if (LAST !== undefined) return LAST;
    try { LAST = parseLast(await fs.readFile(this.lastFile(), "utf8")); } catch { LAST = ""; }
    return LAST;
  }

  lastFile() { return `${norm(appHome())}/data/cache/skills/last.json`; }

  // A row the user chose (click or keys): remembered for the next time the window opens.
  remember(id) {
    if (!id || id === LAST) return;
    LAST = id;
    const file = this.lastFile();
    fs.mkdir(file.replace(/\/[^/]*$/, ""), { recursive: true }).then(() => fs.writeFile(file, packLast(id))).catch(() => {});
  }

  close() {
    try { closeOverlay(props().overlay); } catch { /* already closed */ }
  }

  // -- scanning ----------------------------------------------------------------------------------

  // C30: the project the window is about: the one project.js resolves for the active tab of the active space (asked now,
  // awaited). null when there is none.
  async currentProject() {
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: this.home });
    const r = await this.watch.resolveNow({ spaces: spaces(), panes: panes(), terms: terminals() });
    return r.root || null;
  }

  // Loads the config, finds the context and scans every root of an active source that has no cached result.
  // `force` drops the cache first (Actualizar). One scan at a time; a request made during one runs after it.
  rescan(cx, force) {
    if (this.scanning) { this.again = { force: force || Boolean(this.again?.force) }; return; }
    this.scanning = true;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const t0 = Date.now();
      try {
        const raw = await fs.readFile(`${norm(appHome())}/flujo/skills.json`, "utf8").catch((e) => { throw new Error(`No se pudo leer flujo/skills.json: ${e?.message ?? e}`); });
        const { cfg, error } = checkConfig(raw);
        if (error) throw new Error(error);
        const first = !this.cfg;
        this.cfg = cfg;
        if (first) this.active = defaultSources(cfg);
        this.error = "";
        const activeGentle = await resolveActiveGentle(cfg, this.home, io);
        const project = await this.currentProject();
        this.ctx = { home: this.home, activeGentle, project };
        const key = (r) => rootCacheKey(r, this.ctx);
        if (force) for (const r of cfg.roots) CACHE.delete(key(r));
        const todo = cfg.roots.filter((r) => this.active.has(r.source) && !CACHE.has(key(r)));
        const done = await mapPool(todo, 4, async (r) => {
          try { return await scanRoot(r, this.ctx, io, cfg); } catch (e) { return { rootId: r.id, entries: [], skipped: `error: ${e?.message ?? e}`, folders: 0 }; }
        });
        todo.forEach((r, i) => CACHE.set(key(r), { ...done[i], at: Date.now() }));
        this.scanMs = todo.length ? Date.now() - t0 : 0;
        this.results = new Map();
        for (const r of cfg.roots) { const hit = CACHE.get(key(r)); if (hit) this.results.set(r.id, hit); }
        this.scannedAt = Math.max(0, ...[...this.results.values()].map((x) => x.at ?? 0));
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.scanning = false;
      const next = this.again;
      this.again = null;
      if (next) { this.rescan(cx, next.force); return; }
      this.loading = false;
      if (!this.firstMs) this.firstMs = Date.now() - this.openedAt;
      if (this.prewarm) { this.close(); return; }
      // no auto-selection (C36 item 20): what was selected stays; on the first list the last used row comes back, else nothing
      const all = this.allGroups();
      const kept = all.find((g) => g.id === this.sel);
      const target = kept ?? (this.opened ? null : initialPick(all, await this.loadLast()));
      // T44: selected (detail shown) but NOT scrolled to: scroll_to_item put it on the bottom edge and cut the top row; the list opens at its top
      this.pick(cx, target, true, false);
      this.opened = true;
    });
  }

  // -- data --------------------------------------------------------------------------------------

  entries() {
    const out = [];
    for (const r of this.cfg?.roots ?? []) {
      if (!this.active.has(r.source)) continue;
      const res = this.results.get(r.id);
      if (res) out.push(...res.entries);
    }
    return out;
  }

  // The two sections (Globales / Proyecto · <nombre>), each grouped by name and filtered by the search; recomputed
  // only when the entries, chips, query, project or folded sections changed. `view` = the rows of the unfolded
  // sections in display order (what the keys walk), `all` = every row of both, `items` = what the list draws
  // (headers, rows, hints) and `at` = row id -> index in `items` (for scrolling).
  memoize() {
    const project = this.ctx?.project ?? "";
    const key = `${this.scannedAt}|${[...this.active].sort().join(",")}|${this.query}|${this.results.size}|${project}|${[...this.collapsed].sort().join(",")}`;
    if (this.memo.key !== key) {
      const sections = groupSections(onlySources(this.entries(), this.active), this.cfg, this.query, { project, projectOn: this.active.has(PROJECT_SOURCE) }).reverse(); // Proyecto first: it is the most specific and would sit below 100+ globals
      const items = [];
      const at = new Map();
      const view = [];
      for (const sec of sections) {
        items.push({ type: "head", sec });
        if (this.collapsed.has(sec.id)) continue;
        if (!sec.groups.length) items.push({ type: "hint", sec });
        for (const g of sec.groups) { at.set(g.id, items.length); items.push({ type: "row", g }); view.push(g); }
      }
      this.memo = { key, sections, all: sections.flatMap((x) => x.groups), view, items, at };
    }
    return this.memo;
  }

  sections() { return this.memoize().sections; }
  groups() { return this.memoize().view; }
  allGroups() { return this.memoize().all; }

  toggleSection(cx, id) {
    if (this.collapsed.has(id)) this.collapsed.delete(id); else this.collapsed.add(id);
    this.collapsed = new Set(this.collapsed);
    cx.notify();
  }

  // A line about files that could not be read in the active sources, "" when all went well.
  problems() {
    const bad = [];
    for (const r of this.cfg?.roots ?? []) {
      if (!this.active.has(r.source)) continue;
      for (const f of this.results.get(r.id)?.failed ?? []) bad.push(`${basename(f.path.replace(/\/SKILL\.md$/i, ""))} (${f.error.split(/\r?\n/)[0].slice(0, 60)})`);
    }
    return bad.length ? `No se pudieron leer ${bad.length} archivos: ${bad.slice(0, 4).join(", ")}${bad.length > 4 ? "…" : ""}` : "";
  }

  current() {
    const g = this.allGroups().find((x) => x.id === this.sel) ?? null;
    const copy = g ? g.copies[Math.min(this.copyIdx, g.copies.length - 1)] : null;
    return { g, copy };
  }

  // Selects a group (and, optionally, keeps the copy) and puts its content in the editor. `reveal`: scroll the
  // list to it (keys and a new search; a click or a rescan leaves the list where it is).
  pick(cx, g, keepCopy = false, reveal = false) {
    const all = this.allGroups();
    if (g && !all.includes(g)) g = all.find((x) => x.id === g.id) ?? null; // nothing to fall back on: no selection
    if (!keepCopy || g?.id !== this.sel) this.copyIdx = 0;
    this.sel = g?.id ?? "";
    if (g && reveal) { const i = this.memoize().at.get(g.id); if (i !== undefined) { try { this.listScroll.scroll_to_item(i); } catch { /* not laid out yet */ } } }
    this.syncEditor();
    cx.notify();
  }

  syncEditor() {
    const { copy } = this.current();
    const want = copy ? `${copy.path}|${copy.hash}` : "";
    if (want === this.editorKey) return;
    this.editorKey = want;
    this.editor.set_value(copy ? copy.content : "");
  }

  step(cx, delta) {
    const g = stepPick(this.groups(), this.sel, delta);
    if (!g) return;
    this.pick(cx, g, false, true);
    this.remember(g.id);
  }

  toggleSource(cx, id) {
    if (this.active.has(id)) this.active.delete(id); else this.active.add(id);
    this.active = new Set(this.active);
    this.rescan(cx, false);
    this.pick(cx, this.allGroups().find((g) => g.id === this.sel) ?? null, true);
  }

  // -- actions -----------------------------------------------------------------------------------

  flash(cx, text, tone) {
    const id = Date.now() + Math.random();
    this.status = { id, text, tone };
    cx.notify();
    cx.timer.after(3500, (cx) => { if (this.status?.id === id) { this.status = null; cx.notify(); } });
  }

  copyContent(cx) {
    const { copy } = this.current();
    if (!copy) return;
    cx.write_to_clipboard(copy.content);
    this.flash(cx, `Contenido copiado (${Math.max(1, Math.round(copy.content.length / 1024))} KB)`, "ok");
  }

  copyPath(cx) {
    const { copy } = this.current();
    if (!copy) return;
    cx.write_to_clipboard(shown(copy.path, this.win));
    this.flash(cx, "Ruta copiada", "ok");
  }

  // The skill's file in a Herdr window (abrir.js: the Markdown viewer in a terminal peek); never VS Code or any other program.
  openCode(cx) {
    const { copy } = this.current();
    if (!copy) return;
    const path = shown(copy.path, this.win);
    this.flash(cx, "Abriendo en una ventana de Herdr…", "muted");
    openDocument(path, cx, {
      host: { exec, hc, run, appHome },
      onDone: (r, cx2) => { if (r.ok) this.flash(cx2, "Abierto en Herdr", "ok"); else this.flash(cx2, `No se pudo abrir el archivo (${r.error})`, "err"); },
    });
  }

  // -- drawing -----------------------------------------------------------------------------------

  colorOf(c, source) {
    const t = theme() ?? {};
    return { claude: c.accent, "claude-sync": c.accentSoft, agents: c.info, gentle: c.ok, plugin: c.warn, agente: t.ansi5 ?? c.muted, proyecto: t.ansi6 ?? c.info, "plugin-sync": c.muted }[source] ?? c.muted;
  }

  badge(c, text, color, tip) {
    return h_flex().flex_none().h(16).px(5).items_center().rounded(0).border(1).border_color(c.lineStrong)
      .font_family(c.mono).font_weight(600).text_size(FS.meta).line_height("13px").text_color(color).whitespace_nowrap()
      .when(Boolean(tip), (el) => el.tooltip(tip)).child(text);
  }

  sourceBadge(c, source) {
    const meta = (this.cfg?.sources ?? []).find((s) => s.id === source);
    return this.badge(c, meta?.badge ?? source, this.colorOf(c, source));
  }

  chip(c, source, counts) {
    const on = this.active.has(source.id);
    const roots = (this.cfg?.roots ?? []).filter((r) => r.source === source.id);
    const n = counts[source.id] ?? (roots.some((r) => this.results.has(r.id)) ? 0 : undefined);
    const skipped = on && roots.length && roots.every((r) => this.results.get(r.id)?.skipped) ? roots.map((r) => this.results.get(r.id)?.skipped).find(Boolean) : "";
    return h_flex().id(`chip-${source.id}`).flex_none().h(24).px(9).gap(6).items_center().rounded(0).border(1).cursor_pointer().text_size(12)
      .border_color(on ? this.colorOf(c, source.id) : c.btnLine).text_color(on ? c.text : c.muted)
      .when(on, (el) => el.bg(c.selected))
      .hover((s) => s.border_color(c.accent))
      .tooltip(skipped ? `${source.label}: ${skipped}` : on ? `Ocultar ${source.label}` : `Mostrar ${source.label}`)
      .on_click((_e, cx) => this.toggleSource(cx, source.id))
      .child(div().size(7).flex_none().rounded(4).bg(on ? this.colorOf(c, source.id) : c.faint))
      .child(source.label)
      .when(on && n !== undefined, (el) => el.child(div().font_family(c.mono).text_size(10.5).text_color(c.muted).child(String(n))))
      .when(on && n === undefined && this.loading, (el) => el.child(div().font_family(c.mono).text_size(10.5).text_color(c.faint).child("…")));
  }

  row(c, g, i) {
    const on = g.id === this.sel;
    return v_flex().id(`sk-${g.id}`).w_full().h(ROW_H).flex_none().px(10).py(5).gap(2).justify_center().rounded(0).cursor_pointer()
      .when(on, (el) => el.bg(c.selected))
      .hover((s) => s.bg(c.hover))
      .on_click((_e, cx) => { this.pick(cx, g); this.remember(g.id); })
      .child(h_flex().gap(6).items_center().h(18)
        .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(FS.title).line_height("18px").text_color(c.text).child(g.name))
        .when(g.differs, (el) => el.child(this.badge(c, "≠", c.warn, "Las copias tienen contenido distinto")))
        .when(g.dup > 1, (el) => el.child(this.badge(c, `×${g.dup}`, c.muted, `${g.dup} copias en distintas fuentes`))))
      .child(div().min_w(0).truncate().h(16).text_size(FS.body).line_height("16px").text_color(g.short ? c.muted : c.faint).child(g.short || "(sin descripción)"))
      .child(h_flex().gap(4).h(16).overflow_hidden().children(g.sources.map((s) => this.sourceBadge(c, s))));
  }

  // A collapsible section header: chevron, title, and the count of names (tooltip: names and copies).
  sectionHead(c, sec) {
    const open = !this.collapsed.has(sec.id);
    return h_flex().id(`sec-${sec.id}`).w_full().h(HEAD_H).flex_none().px(10).gap(8).items_center().rounded(0).cursor_pointer()
      .hover((s) => s.bg(c.hover))
      .tooltip(open ? "Plegar sección" : "Desplegar sección")
      .on_click((_e, cx) => this.toggleSection(cx, sec.id))
      .child(div().w(10).flex_none().text_size(FS.meta).text_color(c.muted).child(open ? "▾" : "▸"))
      .child(div().min_w(0).truncate().font_weight(600).text_size(FS.title).text_color(c.text).child(sec.title))
      .child(div().flex_1())
      .child(this.badge(c, String(sec.names), sec.names ? c.text : c.faint, sec.copies !== sec.names ? `${sec.names} nombres · ${sec.copies} copias` : `${sec.names} nombres`));
  }

  sectionHint(c, sec) {
    return div().id(`hint-${sec.id}`).w_full().h(HINT_H).flex_none().px(14).flex().items_center().text_size(FS.body).line_height("16px").text_color(c.faint).child(sec.hint);
  }

  pill(c, g, copy, i, sel) {
    const diff = copy.hash !== sel.hash;
    const on = copy === sel;
    return h_flex().id(`copy-${i}`).flex_none().max_w(300).h(24).px(8).gap(5).items_center().rounded(0).border(1).cursor_pointer().text_size(FS.meta)
      .border_color(on ? c.accent : c.btnLine).text_color(on ? c.text : c.muted)
      .when(on, (el) => el.bg(c.selected))
      .hover((s) => s.border_color(c.accent))
      .tooltip(shown(copy.path, this.win))
      .on_click((_e, cx) => { this.copyIdx = i; this.syncEditor(); cx.notify(); })
      .child(div().size(6).flex_none().rounded(3).bg(this.colorOf(c, copy.source)))
      .child(div().min_w(0).truncate().child(copyLabel(copy, this.cfg)))
      .when(diff, (el) => el.child(div().flex_none().text_color(c.warn).font_weight(600).tooltip("Contenido distinto del que estás viendo").child("≠")));
  }

  detail(c) {
    const { g, copy } = this.current();
    if (!g || !copy) {
      return v_flex().flex_1().min_w(0).items_center().justify_center().gap(6).p(20).text_size(FS.body).line_height("18px").text_color(c.faint)
        .child(div().font_weight(600).text_size(FS.title).text_color(c.muted).child(this.loading ? "Cargando…" : "Elige una skill de la lista"))
        .when(!this.loading, (el) => el.child("Verás su contenido aquí; ↑ ↓ para recorrer la lista, o escribe para buscar."));
    }
    const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
    const meta = [copy.kind === "agent" ? "Agente" : "Skill", copy.model && `modelo ${copy.model}`, copy.tools && `tools ${copy.tools}`, copy.license && copy.license].filter(Boolean).join("  ·  ");
    const path = shown(copy.path, this.win);
    return v_flex().flex_1().min_w(0).min_h(0).p(14).gap(10)
      .child(v_flex().flex_none().gap(5)
        .child(h_flex().gap(8).items_center()
          .child(div().min_w(0).truncate().font_weight(600).text_size(FS.title).line_height("18px").child(g.name))
          .when(g.differs, (el) => el.child(this.badge(c, "≠ distintas", c.warn, "Las copias tienen contenido distinto")))
          .when(g.dup > 1, (el) => el.child(this.badge(c, `${g.dup} copias`, c.muted)))
          .child(div().flex_1())
          .child(div().flex_none().font_family(c.mono).text_size(FS.meta).text_color(c.muted).child(meta)))
        .when(Boolean(g.short), (el) => el.child(div().max_h(54).overflow_hidden().text_size(FS.body).line_height("18px").text_color(c.muted).child(flat(g.short))))
        .when(Boolean(g.trigger), (el) => el.child(h_flex().gap(8).items_start().max_h(54).overflow_hidden()
          .child(div().flex_none().pt(2).child(eyebrow(c, "Trigger", c.accentSoft)))
          .child(div().flex_1().min_w(0).text_size(FS.body).line_height("18px").text_color(c.text).child(flat(g.trigger)))))
      )
      .when(g.copies.length > 1, (el) => el.child(h_flex().flex_none().gap(6).items_center().flex_wrap()
        .child(div().flex_none().pr(2).child(eyebrow(c, "Copias", c.muted)))
        .children(g.copies.map((cp, i) => this.pill(c, g, cp, i, copy)))))
      .child(h_flex().flex_none().gap(8).items_center().h(22)
        .child(div().flex_none().child(eyebrow(c, "Ruta", c.muted)))
        .child(div().id("detail-path").flex_1().min_w(0).truncate().font_family(c.mono).text_size(FS.meta).text_color(c.muted).tooltip(path).child(path)))
      .child(div().flex_1().min_h(0).rounded(0).border(1).border_color(c.line).bg(c.card).overflow_hidden().child(Editor.new(this.editor).size_full().text_size(FS.body)))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(btn(c, "act-copy", "Copiar contenido", { primary: true, onClick: (_e, cx) => this.copyContent(cx) }))
        .child(btn(c, "act-path", "Copiar ruta", { onClick: (_e, cx) => this.copyPath(cx) }))
        .child(btn(c, "act-code", "Abrir en terminal", { onClick: (_e, cx) => this.openCode(cx) }))
        .child(div().flex_1().min_w(0).truncate().text_size(FS.body).text_color(this.status ? (this.status.tone === "err" ? c.err : this.status.tone === "ok" ? c.ok : c.muted) : c.muted).child(this.status?.text ?? "")));
  }

  render() {
    if (this.prewarm) return div(); // a prewarm window draws nothing
    const c = tokens();
    const memo = this.memoize();
    const groups = memo.all;
    const copies = groups.reduce((n, g) => n + g.dup, 0);
    const counts = countBySource(this.entries());
    const project = this.ctx?.project ? basename(this.ctx.project) : "";
    const left = this.error
      ? div().p(14).text_size(12.5).line_height("18px").text_color(c.err).child(this.error)
      : this.loading && !groups.length
        ? h_flex().p(14).gap(8).items_center().text_size(12.5).text_color(c.muted).child(div().w(14).frames(SPIN, 90)).child("Buscando skills…")
        // Headers, rows and hints in a plain scroll area (fixed-height rows; a virtual list needs a definite height).
        : div().flex_1().min_h(0).relative()
          .child(v_flex().id("skills-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.listScroll)
            .children(memo.items.map((it, i) => (it.type === "head" ? this.sectionHead(c, it.sec) : it.type === "hint" ? this.sectionHint(c, it.sec) : this.row(c, it.g, i)))))
          .child(Scrollbar.vertical("skills-list").absolute().inset_0());

    const inner = v_flex().id("flujo-skills").flex_1().min_h(0).text_color(c.text).font_family(c.mono).text_size(13).line_height(1.4).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.close(); cx.stop_propagation(); return; }
        if (e.key === "down") this.step(cx, 1);
        else if (e.key === "up") this.step(cx, -1);
        else if (e.key === "pagedown") this.step(cx, 8);
        else if (e.key === "pageup") this.step(cx, -8);
        else return;
        cx.stop_propagation();
      })
      // S14: the title bar (icon, name, ↗ keep, ✕) is windowFrame's, the terminal peek look; this row keeps the counts and Actualizar.
      .child(h_flex().id("sk-head").flex_none().h(36).px(14).gap(10).items_center().border_b(1).border_color(c.line)
        .child(div().text_size(12).text_color(c.muted).child(this.loading ? "Buscando…" : `${groups.length} nombres · ${copies} copias`))
        .when(this.loading, (el) => el.child(div().w(14).text_color(c.accent).frames(SPIN, 90)))
        .child(div().flex_1())
        .child(div().text_size(12).text_color(c.faint).child(project ? `Proyecto: ${project}` : "Sin proyecto"))
        .when(this.scannedAt > 0, (el) => el.child(div().text_size(12).text_color(c.faint).child(`· escaneado ${clockText(this.scannedAt)}${this.firstMs ? ` · contenido a los ${this.firstMs} ms (${this.scanMs ? `escaneo ${this.scanMs} ms` : "de la memoria"})` : ""}`)))
        .child(btn(c, "act-refresh", this.scanning ? "Actualizando…" : "Actualizar", { onClick: (_e, cx) => this.rescan(cx, true) }).on_mouse_down("left", stop)))
      .child(v_flex().id("sk-body").flex_1().min_h(0).on_mouse_down("left", stop)
        .child(h_flex().flex_none().h(46).px(14).gap(8).items_center()
          .child(h_flex().flex_1().h(32).px(10).gap(8).items_center().rounded(0).border(1).border_color(c.accent).bg(c.card)
            .child(div().flex_none().text_color(c.muted).child("⌕"))
            .child(Input.new(this.input).flex_1().h_full().text_size(FS.title).text_color(c.text))
            .child(kbd(c, "Esc"))))
        .child(h_flex().flex_none().px(14).pb(10).gap(6).items_center().flex_wrap()
          .children((this.cfg?.sources ?? []).map((s) => this.chip(c, s, counts))))
        .child(v_flex().flex_none().min_w(0).px(14).pb(8) // S25: where the data comes from (collapsed)
          .child(origenBlock({ div, v_flex }, c, "skills", Boolean(this.origenOpen), (_e, cx) => { this.origenOpen = !this.origenOpen; cx.notify(); })))
        .when(Boolean(this.problems()), (el) => el.child(div().flex_none().px(14).pb(8).text_size(12).text_color(c.warn).child(this.problems())))
        .child(h_flex().flex_1().min_h(0).items_stretch().border_t(1).border_color(c.line)
          .child(v_flex().w(LEFT_W).flex_none().min_h(0).border_r(1).border_color(c.line).p(6).child(left))
          .child(this.detail(c))));
    return windowFrame(c, { id: "skills-win", icon: "mods/flujo-skills/icons/skills.svg", title: "Skills", tip: "Skills (buscar, leer, copiar)", spec: { mod: "flujo-skills", kind: "window", key: "flujo-skills", width: 0.6, height: 0.7, props: { kept: true } }, body: inner, afterKeep: () => { if (!this.kept) closeWindow(); } });
  }
}
