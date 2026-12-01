// flujo-notas: the notes panel (flujo-agentes S26 / C32; placement revised by S31 / C34 and RB-12f / S5).
// ONE mod, two faces:
//  - the PANEL: the `notas` child of the layout stack `panel-views` (props {part:"panel"}), the right column of the window.
//    It is the fifth tab of the inspector's strip: that tab (and the mod command `flujo-notas.toggle`, key ctrl-shift-m, palette
//    `Notas`) runs `layout.select {stack:"panel-views", child:"notas"}`; the header's `‹` selects the inspector again. Nothing
//    floats over the terminals. The shown state is the stack's own `active` child (layout(), persisted by Herdr in layouts/.state);
//    the pure rules are ./drawer.js (tested: flujo/tests/notas).
//  - a window (mod.json overlay, kind "window") with the same UI, an optional pop-out opened by the panel's `Ventana`
//    button or `mod.open:flujo-notas` (props().overlay set). Both faces read and write the same files.
//
// Notes: plain `.md` files under ~/.config/herdr-app/data/notas/<slug>/ (the C30 project's slug) or `_global/`, never in
// a repository. Sections: `Proyecto · <nombre>` (the project project.js resolves for the active tab; `Sin proyecto` ->
// only Global) and `Global`. The store (naming, listing, search, quick capture, snippets, trash, conflicts) is the
// pure ./notas.js (tested: flujo/tests/notas); this file is the view. Editing is autosaved after 800 ms without typing
// through writeTextFile with the last-read text as `expected`; a refusal keeps both versions (`<name>-conflicto-<hhmm>.md`).
// Deleting moves the note to data/notas/_papelera/. `{fecha}` and `{hora}` expand while typing and in quick capture.
// No sync, no AI, no encryption (NoteFlow is GPL-3.0: its ideas only, none of its code).

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle, EditorState, Editor } from "gpui-base";
import { run, spaces, panes, terminals, home, appHome, checking, layout, nextCommand, props, closeOverlay, settings, theme } from "herdr";
import { tokens, btn, TOAST_MS } from "./tokens.js";
import { ProjectWatcher, NO_PROJECT, migrateProjectData } from "./project.js";
import { projectIo } from "./projectio.js";
import { notasIo } from "./notasio.js";
import { TAB_TIP, activeChild, isOpen, plan, wanted } from "./drawer.js";
import { notasBase, sectionsFor, listNotes, sortNotes, searchNotes, createNote, saveNote, renameNote, trashNote, appendCapture, expandAtCursor, ownsNote, formatModified, notePath, hm, SAVE_DEBOUNCE_MS, QUICK_FILE } from "./notas.js";

const ROW_H = 46;
const TICK_MS = 3000;
const ICON = "mods/flujo-notas/icons/notas.svg";
const stop = (_e, cx) => cx.stop_propagation();

export default class FlujoNotas extends View {
  init(_props, cx) {
    this.home = "";
    this.base = "";
    this.projectName = ""; // C30 project leaf ("" = Sin proyecto)
    this.projectRoot = null; // last root seen, to notice a change
    this.pickId = ""; // the section the person chose (an id from sectionsFor)
    this.lists = new Map(); // section id -> sorted notes
    this.listing = false;
    this.listAgain = false;
    this.cur = null; // { sectionId, label, dir, file, title, base }: the note in the editor; base = last text known on disk
    this.text = ""; // the editor's text as last seen
    this.dirty = false;
    this.saveSeq = 0;
    this.chain = null;
    this.saveState = ""; // "" | "saving" | "saved HH:MM" | "error"
    this.query = "";
    this.renaming = false;
    this.confirming = false;
    this.status = null; // { id, text, tone }
    this.wasOpen = false;
    this.error = "";
    this.isWindow = false;
    this.isDrawer = false; // the panel face: the `notas` child of the layout stack (props.part === "panel")
    let p = _props ?? {};
    try { p = { ...p, ...(props() ?? {}) }; } catch { /* only the init props */ }
    this.isWindow = Boolean(p.overlay);
    this.isDrawer = !this.isWindow && p.part === "panel";

    this.handle = cx.focus_handle();
    this.listScroll = ScrollHandle.new();
    this.capture = InputState.new({ placeholder: "Captura rápida: escribe y pulsa Enter" });
    this.search = InputState.new({ placeholder: "Buscar en títulos y notas…" });
    this.rename = InputState.new({ placeholder: "Nuevo título" });
    this.capture.on("submit", (_e, cx) => this.doCapture(cx));
    this.search.on("change", (_e, cx) => { this.query = this.search.value(); cx.notify(); });
    this.rename.on("submit", (_e, cx) => this.commitRename(cx));
    const t = theme() ?? {};
    const hex = (v) => (typeof v === "string" && v.startsWith("#") ? v : undefined);
    const syntax = {};
    for (const [k, v] of Object.entries({ heading: hex(t.accent), strong: hex(t.foreground), emphasis: hex(t.foreground), code: hex(t.ansi2), quote: hex(t.dim), list: hex(t.accent), link: hex(t.ansi4) })) if (v) syntax[k] = v;
    this.editor = EditorState.new({ language: "markdown", value: "", soft_wrap: true, line_numbers: false, folding: false, font_family: settings()?.font_family, syntax });
    this.editor.on("change", (_e, cx) => this.onEdit(cx));

    this.checkRun = Boolean(checking());
    if (this.checkRun) return; // herdr-app check runs init for real: no timers, no files
    try { this.home = String(home()); } catch { this.home = ""; }
    this.base = notasBase(appHome());
    if (this.isWindow) cx.timer.after(250, () => { try { this.search.focus(); } catch { /* not laid out */ } });
    if (this.isDrawer) {
      // The stack's shown child changes outside render (the inspector's Notas tab, a command, a click). T34 (S31): no 1 s layout poll: the stack lays
      // out only its shown child, so this face is drawn exactly when the stack shows it; its render asks for one reconcile (reconcileSoon), which
      // relays to the inspector's Notas tab as before and looks once more a second later. (render reads this.shownNow, not layout(): a render right
      // after layout.select can still see the old child.)
      this.shownNow = this.shown();
      if (this.shownNow) this.reconcileSoon(cx);
      // `flujo-notas.toggle|open|close` (key, palette): only the panel copy listens, so each command runs once.
      cx.spawn(async (cx) => {
        for (;;) {
          const c = String(await nextCommand());
          try { this.command(cx, c); } catch { /* keep listening */ }
        }
      });
    }
  }

  // T34 (S31): the 3 s re-read of the lists and the disk check, a chain that exists only while this face is on screen (the window, or the panel while
  // the stack shows it); it was a standing timer.every(3000) that checked active() on every tick.
  armTick(cx) {
    if (this.checkRun || this.ticking || !this.active()) return;
    this.ticking = true;
    try {
      cx.timer.after(TICK_MS, (cx2) => {
        this.ticking = false;
        if (this.isDrawer) { const on = this.shown(); if (on !== this.shownNow) { this.shownNow = on; cx2.notify(); } }
        if (!this.active()) return;
        this.refreshLists(cx2);
        this.checkDisk(cx2);
        this.armTick(cx2);
      });
    } catch { this.ticking = false; }
  }

  // T34: one reconcile of the panel face with the stack's shown child (asked by its render; again `again` ms later while it is shown).
  reconcileSoon(cx, again = 1) {
    if (this.checkRun || this.reconciling) return;
    this.reconciling = true;
    try {
      cx.timer.after(again, (cx2) => {
        this.reconciling = false;
        const on = this.shown();
        if (on !== this.shownNow) { this.shownNow = on; if (on) this.command(cx2, "open"); cx2.notify(); }
        if (on) { this.armTick(cx2); this.reconcileSoon(cx2, 1000); } // the relay moves the stack back to the inspector: look again
      });
    } catch { this.reconciling = false; }
  }

  // Is the notes panel the stack's shown child, as the layout reports it? (unknown: not shown)
  shown() {
    try { return isOpen(activeChild(layout())); } catch { return false; }
  }

  expanded() {
    return this.shownNow === undefined ? this.shown() : this.shownNow;
  }

  // Is this face on screen? The window always; the panel only while its stack child is the shown one.
  active() {
    if (this.isWindow) return true;
    return this.isDrawer && this.expanded();
  }

  // Carries out the app command drawer.js plans for toggle/open/close; after opening, hands the keyboard to the editor.
  // notas (L45): the notes are a tab of the inspector now (es-inspector notas-tab.js); the stack child of this mod is never shown. toggle/open/close are relayed
  // to `es-inspector.notas-<op>`; if the stack was left on this child, it goes back to the inspector first. The window face is not affected.
  command(cx, name) {
    const want = wanted(name);
    if (!want) return;
    let at = null;
    try { at = activeChild(layout()); } catch { at = null; }
    if (isOpen(at)) run("layout.select", { stack: "panel-views", child: "inspector" });
    run(`es-inspector.notas-${want}`);
    return;
  }

  // The previous panel behaviour (the stack child showing the notes), kept for the window-less fallback and the tests of drawer.js.
  commandStack(cx, name) {
    const want = wanted(name);
    if (!want) return;
    let was = null;
    try { was = activeChild(layout()); } catch { was = null; }
    const steps = plan(want, was);
    for (const s of steps) run(s.name, s.args);
    const nowOpen = want === "toggle" ? !isOpen(was) : want === "open";
    if (steps.length) this.shownNow = nowOpen; // draw the new face at once; the timer reconciles with the layout
    if (nowOpen) this.armTick(cx);
    if (nowOpen) this.focusSoon(cx); else this.releaseKeys(cx);
    cx.notify();
  }

  focusSoon(cx) {
    cx.timer.after(180, () => { try { (this.cur ? this.editor : this.capture).focus(); } catch { /* not laid out yet */ } });
  }

  releaseKeys(cx) {
    cx.timer.after(0, (cx) => {
      for (const f of [this.editor, this.capture, this.search, this.rename]) { try { f.blur(); } catch { /* not focused */ } }
      this.flush(cx);
    });
  }

  // The `‹` control: back to the inspector (open: show the notes).
  setOpen(cx, open) {
    this.command(cx, open ? "open" : "close");
  }

  // Esc / ✕ in the window: save what is pending, then close. (The host also calls close() when the copy goes away.)
  async dismiss(cx) {
    await this.flush(cx);
    try { closeOverlay(props().overlay); } catch { /* already closed */ }
  }

  async close(cx) {
    await this.flush(cx);
  }

  // -- project and sections ---------------------------------------------------------------------------------------

  // C30: the project of the active tab, from project.js (asked every render: cached, refreshed in the background).
  project(cx) {
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: this.home });
    return this.watch.get({ spaces: spaces(), panes: panes(), terms: terminals() }, () => { try { cx?.notify(); } catch { /* gone */ } });
  }

  sections() {
    return sectionsFor(this.base, this.projectName, this.projectRoot ?? "");
  }

  section() {
    const all = this.sections();
    return all.find((s) => s.id === this.pickId) ?? all[0];
  }

  // What changed since the last render that needs files read: the project, or the panel being shown.
  track(cx, project, open) {
    const root = project.pending ? this.projectRoot : project.root;
    this.projectName = project.pending ? this.projectName : (project.project || "");
    const opened = open && !this.wasOpen;
    const closed = !open && this.wasOpen;
    this.wasOpen = open;
    // The panel went away (the inspector was selected): its fields must not keep the keyboard.
    if (closed && this.isDrawer) this.releaseKeys(cx);
    if (root !== this.projectRoot || (this.projectRoot === null && !project.pending)) {
      this.projectRoot = root ?? "";
      this.closeForeign(cx);
      this.refreshLists(cx);
    } else if (opened) {
      this.refreshLists(cx);
      this.checkDisk(cx);
    }
  }

  // -- files ------------------------------------------------------------------------------------------------------

  // B-L6: after a project / tab switch the note of the previous project must not stay in the editor: pending edits
  // are saved (to its own folder), then the editor is emptied and shows the current project's list.
  closeForeign(cx) {
    const cur = this.cur;
    if (!cur || ownsNote(cur, this.sections())) return;
    this.flush(cx).then(() => {
      if (this.cur !== cur) return;
      this.cur = null;
      this.dirty = false;
      this.saveState = "";
      this.renaming = false;
      this.confirming = false;
      this.setEditor("");
      try { cx.notify(); } catch { /* gone */ }
    });
  }

  // B-M2: the notes folder of before the project identity (`data/notas/<leaf>`) is adopted once per root, when it is this
  // project's (project.js migrateProjectData: exactly one known root with that leaf; the original stays as `<leaf>.bak`).
  async adoptOldNotes() {
    const root = this.projectRoot;
    if (!root || checking()) return;
    this.adopted ??= new Set();
    if (this.adopted.has(root)) return;
    this.adopted.add(root);
    await migrateProjectData({ io: projectIo, appHome: appHome(), root, area: "notas", terms: terminals() });
  }

  // Re-reads the notes of every section (one at a time; a request during a read repeats it after).
  refreshLists(cx) {
    if (!this.base) return;
    if (this.listing) { this.listAgain = true; return; }
    this.listing = true;
    cx.spawn(async (cx) => {
      try {
        await this.adoptOldNotes();
        for (const s of this.sections()) this.lists.set(s.id, sortNotes(await listNotes(notasIo, s.dir)));
        this.error = "";
      } catch (e) {
        this.error = `No se pudieron leer las notas: ${String(e?.message ?? e).split(/\r?\n/)[0]}`;
      }
      this.listing = false;
      if (this.listAgain) { this.listAgain = false; this.refreshLists(cx); }
      cx.notify();
    });
  }

  // The note on disk changed under the editor (another copy of the mod, VS Code): follow it unless there are unsaved edits.
  checkDisk(cx) {
    const cur = this.cur;
    if (!cur || this.dirty || this.renaming || this.saveState === "saving") return;
    cx.spawn(async (cx) => {
      const disk = await notasIo.readText(notePath(cur.dir, cur.file)).catch(() => undefined);
      if (this.cur !== cur || this.dirty || disk === undefined || disk === null || disk === cur.base) return;
      cur.base = disk;
      this.setEditor(disk);
      this.flash(cx, "Nota actualizada desde disco", "muted");
    });
  }

  setEditor(text) {
    this.text = text;
    this.editor.set_value(text);
  }

  flash(cx, text, tone) {
    const id = Date.now() + Math.random();
    this.status = { id, text, tone };
    try { cx.notify(); } catch { /* gone */ }
    cx.timer.after(tone === "err" ? TOAST_MS.error : TOAST_MS.short, (cx) => { if (this.status?.id === id) { this.status = null; cx.notify(); } });
  }

  // -- editing and saving -----------------------------------------------------------------------------------------

  onEdit(cx) {
    if (!this.cur) return;
    let v = this.editor.value();
    if (v === this.text) return; // our own set_value, or a no-op event
    const sel = this.editor.selected_range();
    const ex = expandAtCursor(v, sel?.end ?? v.length, new Date());
    if (ex.changed) {
      v = ex.text;
      this.setEditor(v);
      try { this.editor.set_selected_range({ start: ex.cursor, end: ex.cursor }); } catch { /* keep the host's caret */ }
    }
    this.text = v;
    this.dirty = v !== this.cur.base;
    if (this.dirty) this.schedule(cx);
    cx.notify();
  }

  schedule(cx) {
    const id = ++this.saveSeq;
    cx.timer.after(SAVE_DEBOUNCE_MS, (cx) => { if (id === this.saveSeq) this.flush(cx); });
  }

  // Saves pending edits (saves run one after another). Resolves when done; never rejects.
  flush(cx) {
    const p = (this.chain ?? Promise.resolve()).then(() => this.doSave(cx));
    this.chain = p.catch(() => {});
    return p.catch(() => {});
  }

  async doSave(cx) {
    const cur = this.cur;
    if (!cur || !this.dirty) return;
    const text = this.text;
    this.saveState = "saving";
    try { cx.notify(); } catch { /* gone */ }
    try {
      const now = new Date();
      const r = await saveNote(notasIo, cur.dir, cur.file, text, cur.base, now);
      cur.base = text;
      if (r.ok) {
        this.saveState = `saved ${hm(now)}`;
      } else {
        cur.file = r.file; // the editor now holds our copy; the other version stays under its own name
        cur.title = "";
        this.saveState = `saved ${hm(now)}`;
        this.flash(cx, `Conflicto: la nota cambió en disco; tu versión quedó en ${r.file}`, "warn");
      }
      if (this.cur === cur) {
        this.dirty = this.text !== cur.base;
        if (this.dirty) this.schedule(cx);
      }
      this.refreshLists(cx);
    } catch (e) {
      this.saveState = "error";
      this.flash(cx, `No se pudo guardar: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
    try { cx.notify(); } catch { /* gone */ }
  }

  // -- actions ----------------------------------------------------------------------------------------------------

  async open(cx, section, note) {
    await this.flush(cx);
    const text = (await notasIo.readText(notePath(section.dir, note.file)).catch(() => null)) ?? "";
    this.cur = { sectionId: section.id, label: section.label, dir: section.dir, file: note.file, title: note.title, base: text };
    this.dirty = false;
    this.saveState = "";
    this.renaming = false;
    this.confirming = false;
    this.setEditor(text);
    try { this.editor.focus(); } catch { /* not laid out */ }
    cx.notify();
  }

  async newNote(cx) {
    const s = this.section();
    try {
      await this.flush(cx);
      const n = await createNote(notasIo, s.dir, "", new Date());
      await this.refreshNow(cx);
      await this.open(cx, s, n);
      this.startRename(cx);
    } catch (e) {
      this.flash(cx, `No se pudo crear la nota: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
  }

  async refreshNow(cx) {
    for (const s of this.sections()) this.lists.set(s.id, sortNotes(await listNotes(notasIo, s.dir)));
    cx.notify();
  }

  startRename(cx) {
    if (!this.cur) return;
    this.renaming = true;
    this.confirming = false;
    this.rename.set_value(this.curTitle());
    cx.notify();
    cx.timer.after(60, () => { try { this.rename.focus(); } catch { /* not laid out */ } });
  }

  async commitRename(cx) {
    const cur = this.cur;
    if (!cur || !this.renaming) return;
    await this.flush(cx);
    try {
      const r = await renameNote(notasIo, cur.dir, cur.file, this.rename.value(), new Date());
      if (!r.ok) { this.flash(cx, r.error, "err"); return; }
      cur.file = r.file;
      cur.title = r.title;
      cur.base = r.content;
      if (this.cur === cur) this.setEditor(r.content);
      this.renaming = false;
      await this.refreshNow(cx);
      try { this.editor.focus(); } catch { /* not laid out */ }
    } catch (e) {
      this.flash(cx, `No se pudo renombrar: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
  }

  async trash(cx) {
    const cur = this.cur;
    if (!cur) return;
    await this.flush(cx);
    try {
      const r = await trashNote(notasIo, this.base, cur.sectionId, cur.file, new Date());
      if (!r.ok) { this.flash(cx, r.error, "err"); this.confirming = false; return; }
      this.cur = null;
      this.dirty = false;
      this.saveState = "";
      this.confirming = false;
      this.renaming = false;
      this.setEditor("");
      await this.refreshNow(cx);
      this.flash(cx, "Nota movida a la papelera", "ok");
    } catch (e) {
      this.flash(cx, `No se pudo eliminar: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
  }

  async doCapture(cx) {
    const s = this.section();
    const text = this.capture.value();
    try {
      if (this.cur && this.cur.dir === s.dir && this.cur.file === QUICK_FILE) await this.flush(cx);
      const r = await appendCapture(notasIo, s.dir, text, new Date());
      if (!r.ok) { this.flash(cx, r.error, "warn"); return; }
      this.capture.set_value("");
      if (this.cur && this.cur.dir === s.dir && this.cur.file === QUICK_FILE && !this.dirty) { this.cur.base = r.content; this.setEditor(r.content); }
      await this.refreshNow(cx);
      this.flash(cx, `Capturado en ${s.label}: ${r.line}`, "ok");
    } catch (e) {
      this.flash(cx, `No se pudo capturar: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
  }

  // `Ventana`: optional pop-out of the same notes into a window that stays open until closed.
  async pin(cx) {
    await this.flush(cx);
    try { run("mod.open", { name: "flujo-notas" }); } catch (e) { this.flash(cx, `No se pudo abrir la ventana: ${String(e?.message ?? e)}`, "err"); }
  }

  curTitle() {
    if (!this.cur) return "";
    const n = (this.lists.get(this.cur.sectionId) ?? []).find((x) => x.file === this.cur.file);
    return n?.title || this.cur.title || this.cur.file.replace(/\.md$/i, "");
  }

  // -- drawing ----------------------------------------------------------------------------------------------------

  chip(c, s, on) {
    const n = (this.lists.get(s.id) ?? []).length;
    return h_flex().id(`sec-${s.id}`).flex_none().h(24).px(9).gap(6).items_center().rounded(0).border(1).cursor_pointer().text_size(12)
      .border_color(on ? c.accent : c.btnLine).text_color(on ? c.text : c.muted)
      .when(on, (el) => el.bg(c.selected))
      .hover((st) => st.border_color(c.accent))
      .on_click((_e, cx) => { this.pickId = s.id; cx.notify(); })
      .child(div().max_w(220).truncate().child(s.label))
      .child(div().font_family(c.mono).text_size(10.5).text_color(c.muted).child(String(n)));
  }

  row(c, s, n) {
    const on = this.cur && this.cur.dir === s.dir && this.cur.file === n.file;
    const second = n.snippet ? n.snippet : formatModified(n.mtime, new Date());
    return v_flex().id(`note-${n.file}`).w_full().h(ROW_H).flex_none().px(10).py(4).gap(1).justify_center().rounded(0).cursor_pointer()
      .when(on, (el) => el.bg(c.selected))
      .hover((st) => st.bg(c.hover))
      .on_click((_e, cx) => this.open(cx, s, n))
      .child(h_flex().gap(6).items_center().h(18)
        .when(n.quick, (el) => el.child(div().flex_none().text_color(c.accent).text_size(12).child("⚡")))
        .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(13).line_height("18px").text_color(c.text).child(n.title))
        .when(Boolean(n.snippet), (el) => el.child(div().flex_none().text_size(10.5).text_color(c.faint).child(formatModified(n.mtime, new Date())))))
      .child(div().min_w(0).truncate().h(16).text_size(12).line_height("16px").text_color(c.muted).child(n.snippet ? second : `${formatModified(n.mtime, new Date())} · ${preview(n.content)}`));
  }

  noteList(c, s, notes) {
    const empty = this.query.trim()
      ? "Ninguna nota coincide con la búsqueda"
      : "Aún no hay notas aquí. Usa «+ Nueva» o la captura rápida.";
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id("notas-list").absolute().inset_0().overflow_y_scroll().track_scroll(this.listScroll)
        .when(!notes.length, (el) => el.child(div().p(12).text_size(12).line_height("17px").text_color(c.faint).child(this.listing && !this.lists.has(s.id) ? "Leyendo notas…" : empty)))
        .children(notes.map((n) => this.row(c, s, n))))
      .child(Scrollbar.vertical("notas-list").absolute().inset_0());
  }

  saveLabel(c) {
    if (this.dirty && this.saveState !== "saving") return { text: "● Sin guardar", color: c.warn };
    if (this.saveState === "saving") return { text: "Guardando…", color: c.muted };
    if (this.saveState === "error") return { text: "Error al guardar", color: c.err };
    if (this.saveState.startsWith("saved")) return { text: `Guardado ${this.saveState.slice(6)}`, color: c.ok };
    return { text: "", color: c.muted };
  }

  editorPane(c) {
    if (!this.cur) {
      return v_flex().flex_1().min_w(0).min_h(0).items_center().justify_center().gap(10).p(14).text_size(12.5).text_color(c.faint)
        .child(div().text_center().child("Elige una nota de la lista o crea una nueva"))
        .child(btn(c, "empty-new", "+ Nueva nota", { primary: true, onClick: (_e, cx) => this.newNote(cx) }));
    }
    const sv = this.saveLabel(c);
    const head = this.renaming
      ? h_flex().flex_none().h(32).gap(6).items_center()
        .child(h_flex().flex_1().min_w(0).h(30).px(8).items_center().rounded(0).border(1).border_color(c.accent).bg(c.card)
          .child(Input.new(this.rename).flex_1().h_full().text_size(13).text_color(c.text)))
        .child(btn(c, "rn-ok", "Guardar", { primary: true, onClick: (_e, cx) => this.commitRename(cx) }))
        .child(btn(c, "rn-no", "Cancelar", { onClick: (_e, cx) => { this.renaming = false; cx.notify(); } }))
      : this.confirming
        ? h_flex().flex_none().h(32).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(c.warn).child("¿Mover esta nota a la papelera?"))
          .child(btn(c, "del-yes", "Sí, mover", { danger: true, onClick: (_e, cx) => this.trash(cx) }))
          .child(btn(c, "del-no", "No", { onClick: (_e, cx) => { this.confirming = false; cx.notify(); } }))
        : h_flex().flex_none().h(32).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(13).text_color(c.text).tooltip(this.cur.file).child(this.curTitle()))
          .child(div().flex_none().text_size(11).text_color(sv.color).child(sv.text))
          .child(btn(c, "act-rename", "Renombrar", { onClick: (_e, cx) => this.startRename(cx) }))
          .child(btn(c, "act-del", "Eliminar", { danger: true, onClick: (_e, cx) => { this.confirming = true; this.renaming = false; cx.notify(); } }));
    return v_flex().flex_1().min_w(0).min_h(0).p(10).gap(8)
      .child(head)
      .child(div().flex_1().min_h(0).rounded(0).border(1).border_color(c.line).bg(c.card).overflow_hidden().child(Editor.new(this.editor).size_full()))
      .child(h_flex().flex_none().gap(8).items_center().text_size(11).text_color(c.faint)
        .child(div().flex_none().truncate().child(this.cur.label))
        .child(div().flex_1())
        .child(div().flex_none().child("{fecha} y {hora} se expanden al escribir")));
  }

  panel(c, drawer) {
    const secs = this.sections();
    const s = this.section();
    const notes = searchNotes(this.lists.get(s.id) ?? [], this.query);
    const stBar = this.status
      ? div().flex_none().px(12).pb(6).text_size(12).line_height("16px").truncate().text_color(this.status.tone === "err" ? c.err : this.status.tone === "ok" ? c.ok : this.status.tone === "warn" ? c.warn : c.muted).child(this.status.text)
      : null;
    return v_flex().flex_1().min_w(0).min_h(0)
      // header: also the drag handle of the window / drawer; only its buttons stop the press
      // header: 42 px as the inspector's strip (symmetry); only its buttons stop the press
      .child(h_flex().id("notas-head").flex_none().h(42).px(12).gap(8).items_center().border_b(1).border_color(c.line)
        .when(drawer, (el) => el.child(div().id("notas-collapse").flex_none().px(7).py(2).rounded(0).cursor_pointer().text_size(20).line_height("20px").font_weight(700).text_color(c.muted)
          .hover((st) => st.text_color(c.text).bg(c.hover)).tooltip(TAB_TIP)
          .on_mouse_down("left", stop).on_click((_e, cx) => this.setOpen(cx, false)).child("‹")))
        .child(svg(ICON).size(15).flex_none().text_color(c.accent))
        .child(div().font_weight(600).text_size(13).child("Notas"))
        .when(!this.projectName, (el) => el.child(div().text_size(12).text_color(c.faint).child(NO_PROJECT)))
        .child(div().flex_1())
        .when(drawer, (el) => el.child(btn(c, "act-pin", "Ventana", { onClick: (_e, cx) => this.pin(cx) }).tooltip("Abre las notas en una ventana aparte (opcional)").on_mouse_down("left", stop)))
        .when(!drawer, (el) => el.child(div().id("notas-close").flex_none().px(6).py(2).rounded(0).cursor_pointer().text_color(c.muted).hover((st) => st.text_color(c.text).bg(c.hover)).tooltip("Cerrar (Esc)")
          .on_mouse_down("left", stop).on_click((_e, cx) => this.dismiss(cx)).child("✕"))))
      .child(v_flex().id("notas-body").flex_1().min_h(0).on_mouse_down("left", stop)
        .child(h_flex().w_full().flex_none().px(12).pb(8).gap(6).items_center().flex_wrap().children(secs.map((x) => this.chip(c, x, x.id === s.id))))
        .child(div().w_full().flex_none().px(12).pb(8)
          .child(h_flex().w_full().h(32).px(10).gap(8).items_center().rounded(0).border(1).border_color(c.accent).bg(c.card)
            .child(div().flex_none().text_color(c.accent).child("⚡"))
            .child(Input.new(this.capture).flex_1().h_full().text_size(13).text_color(c.text))))
        .child(h_flex().w_full().flex_none().px(12).pb(8).gap(8).items_center()
          .child(h_flex().flex_1().min_w(0).h(30).px(10).gap(8).items_center().rounded(0).border(1).border_color(c.lineStrong).bg(c.card)
            .child(div().flex_none().text_color(c.muted).child("⌕"))
            .child(Input.new(this.search).flex_1().h_full().text_size(13).text_color(c.text)))
          .child(btn(c, "act-new", "+ Nueva", { primary: true, onClick: (_e, cx) => this.newNote(cx) })))
        .when(Boolean(this.error), (el) => el.child(div().flex_none().px(12).pb(6).text_size(12).text_color(c.err).child(this.error)))
        .when(Boolean(stBar), (el) => el.child(stBar))
        .child(drawer
          ? v_flex().flex_1().min_h(0).border_t(1).border_color(c.line)
            .child(v_flex().h(170).flex_none().p(4).child(this.noteList(c, s, notes)))
            .child(div().h(1).flex_none().bg(c.line))
            .child(this.editorPane(c))
          : h_flex().flex_1().min_h(0).items_stretch().border_t(1).border_color(c.line)
            .child(v_flex().w(250).flex_none().min_h(0).border_r(1).border_color(c.line).p(4).child(this.noteList(c, s, notes)))
            .child(this.editorPane(c))));
  }

  render(cx) {
    const c = tokens();
    const drawer = this.isDrawer;
    // The panel draws its full face whenever it is laid out (the stack lays out only its shown child); `open` tells track() to read files.
    const open = drawer ? (this.checkRun ? true : this.expanded()) : false;
    if (!this.checkRun) this.track(cx, this.project(cx), drawer ? open : false);
    if (!this.checkRun) { if (drawer) this.reconcileSoon(cx); else if (this.isWindow) this.armTick(cx); } // T34: no standing timers (see armTick / reconcileSoon)
    return v_flex().id("flujo-notas").size_full().min_w(0).bg(c.raised).text_color(c.text).font_family(c.sans).text_size(13).line_height(1.4).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (this.isWindow && e.key === "escape") { this.dismiss(cx); cx.stop_propagation(); }
      })
      .child(this.panel(c, drawer));
  }
}

// The first line of a note's text that is not just a heading marker, to show under its title.
function preview(content) {
  const lines = String(content ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const body = lines.slice(1).find((l) => !/^#+$/.test(l)) ?? "";
  return body.replace(/^[-*]\s*/, "").slice(0, 90) || "(vacía)";
}
