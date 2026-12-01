// es-inspector/notas-tab.js: the `Notas` tab of the inspector (gentle-unico S14 / L45): the notes of flujo-notas as a REGULAR inspector tab, drawn with ui/kit.js like the
// other tabs (header `Notas · <Proyecto>` with its ↻ and `+ Nueva`, UPPERCASE section heads with a count pill, 36 px rows with mono 13 titles, bordered inputs and
// buttons, the same paddings; the strip and the footer `Ctrl+K` are the inspector's own). The data and the behaviour are the notes mod's, unchanged: plain `.md`
// files under ~/.config/herdr-app/data/notas/<slug>/ (the C30 project's slug) or `_global/`, never in a repository and never exported; project.js resolves the
// project of the shown Herdr tab; notas.js / notasio.js are byte-identical copies of flujo-notas' (copy test: flujo/tests/notas). Autosave after 800 ms without typing through
// writeTextFile with the last-read text as `expected` (a refusal keeps both versions); deleting moves the note to data/notas/_papelera/; `{fecha}` / `{hora}` expand
// while typing and in the quick capture. flujo-notas stays as the optional pop-out window and relays `flujo-notas.toggle` (ctrl-shift-m) to `notas-toggle` here.
//
// Contract of the inspector's tabs: `new NotasTab(host)`, `render(cx)`, `count()` (the note total), `command(name, cx)`, `sync(cx)`. Nothing polls while another tab shows: the
// 3 s disk check is armed from render only while Notas is the shown tab; the badge reads the lists once at mount and when the project changes.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, EditorState, Editor } from "gpui-base";
import { run, spaces, panes, terminals, home, appHome, checking, settings, theme } from "herdr";
import { tokens, TOAST_MS } from "./tokens.js";
import { ICON, PAD_X, S, badge, button, chip, countPill, header, row, section } from "./ui/kit.js";
import { ProjectWatcher, NO_PROJECT, migrateProjectData } from "./project.js";
import { projectIo } from "./projectio.js";
import { notasIo } from "./notasio.js";
import { notasBase, sectionsFor, listNotes, sortNotes, searchNotes, createNote, saveNote, renameNote, trashNote, appendCapture, expandAtCursor, ownsNote, formatModified, notePath, hm, SAVE_DEBOUNCE_MS, QUICK_FILE } from "./notas.js";

// T45 (S31, T35's rule): the count of a section is accent only when it is the target section AND holds notes; a zero (`0`, `0/2`) is neutral, never an alert.
export function sectionCountTone(count, picked) {
  const n = parseInt(String(count ?? "").split("/")[0], 10);
  return picked && n > 0 ? "accent" : "muted";
}

const TICK_MS = 3000;
const LIST_H = 232; // the notes list's height while a note is open (the editor takes the rest)
const flat = (e) => String(e?.message ?? e).split(/\r?\n/)[0];

export class NotasTab {
  constructor(host) {
    this.host = host ?? null;
    this.home = "";
    this.base = "";
    this.projectName = ""; // C30 project leaf ("" = Sin proyecto)
    this.projectRoot = null; // last root seen, to notice a change
    this.pickId = ""; // the section the person chose (the target of the quick capture and of `+ Nueva`)
    this.lists = new Map(); // section id -> sorted notes
    this.folded = new Set(); // section ids folded
    this.listing = false;
    this.listAgain = false;
    this.cur = null; // { sectionId, label, dir, file, title, base }: the note in the editor; base = last text known on disk
    this.text = "";
    this.dirty = false;
    this.saveSeq = 0;
    this.chain = null;
    this.saveState = ""; // "" | "saving" | "saved HH:MM" | "error"
    this.query = "";
    this.renaming = false;
    this.confirming = false;
    this.status = null; // { id, text, tone }
    this.error = "";
    this.armed = false;
    this.wasShown = false;
    this.checkRun = Boolean(checking());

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
    if (this.checkRun) return; // herdr-app check runs init for real: no files, no timers
    try { this.home = String(home()); } catch { this.home = ""; }
    try { this.base = notasBase(appHome()); } catch { this.base = ""; }
  }

  // The strip's badge: how many notes the shown sections hold ("" until they are read or when there is none).
  count() {
    let n = 0;
    for (const s of this.sections()) n += (this.lists.get(s.id) ?? []).length;
    return n ? String(n) : "";
  }

  get shown() { return this.host?.tab === "notas"; }

  // ---- project and sections ----------------------------------------------------------------------------------------

  // C30: the project of the shown Herdr tab, from project.js (asked every render: cached, refreshed in the background).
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

  // Called from the inspector's render, whatever tab shows: follows the project (the badge) and, while Notas shows, reads the lists and arms the disk check.
  sync(cx) {
    if (this.checkRun || !this.base) return;
    const project = this.project(cx);
    const root = project.pending ? this.projectRoot : project.root;
    this.projectName = project.pending ? this.projectName : (project.project || "");
    const shown = this.shown;
    const opened = shown && !this.wasShown;
    this.wasShown = shown;
    if (root !== this.projectRoot || (this.projectRoot === null && !project.pending)) {
      this.projectRoot = root ?? "";
      this.closeForeign(cx);
      this.refreshLists(cx);
    } else if (opened) {
      this.refreshLists(cx);
      this.checkDisk(cx);
    }
    if (shown) this.arm(cx);
  }

  // The 3 s disk check, from render only while Notas shows (no standing timer: it re-arms from the redraw it causes).
  arm(cx) {
    if (this.armed) return;
    this.armed = true;
    try {
      cx.timer.after(TICK_MS, (cx2) => {
        this.armed = false;
        if (!this.shown) return;
        this.refreshLists(cx2);
        this.checkDisk(cx2);
        cx2.notify();
      });
    } catch { this.armed = false; }
  }

  // The tab was selected: read now and hand the keyboard to the editor (or the quick capture).
  enter(cx) {
    this.refreshLists(cx);
    this.checkDisk(cx);
    cx.timer.after(180, () => { try { (this.cur ? this.editor : this.capture).focus(); } catch { /* not laid out yet */ } });
  }

  // Another tab shows: the fields must not keep the keyboard; pending edits are saved.
  leave() {
    if (!this.wasShown) return;
    this.wasShown = false;
    this.releaseKeys();
  }

  releaseKeys() {
    for (const f of [this.editor, this.capture, this.search, this.rename]) { try { f.blur(); } catch { /* not focused */ } }
    try { this.flush(this.lastCx); } catch { /* nothing to save */ }
  }

  command(name, cx) {
    this.lastCx = cx;
    if (name === "refresh") { this.refreshLists(cx); this.checkDisk(cx); cx.notify(); }
    else if (name === "new") { this.host?.openNotas?.(cx); this.newNote(cx); }
    else if (name === "open") this.host?.openNotas?.(cx);
    else if (name === "close") this.host?.closeNotas?.(cx);
    else if (name === "toggle") { if (this.shown) this.host?.closeNotas?.(cx); else this.host?.openNotas?.(cx); }
  }

  // ---- files -------------------------------------------------------------------------------------------------------

  // B-L6: after a project / tab switch the note of the previous project must not stay in the editor: pending edits are saved (to its own folder), then the editor is emptied.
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

  // B-M2: the notes folder of before the project identity (`data/notas/<leaf>`) is adopted once per root (project.js migrateProjectData).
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
    cx.spawn(async (cx2) => {
      try {
        await this.adoptOldNotes();
        for (const s of this.sections()) this.lists.set(s.id, sortNotes(await listNotes(notasIo, s.dir)));
        this.error = "";
      } catch (e) {
        this.error = `No se pudieron leer las notas: ${flat(e)}`;
      }
      this.listing = false;
      if (this.listAgain) { this.listAgain = false; this.refreshLists(cx2); }
      cx2.notify();
    });
  }

  // The note on disk changed under the editor (the pop-out, VS Code): follow it unless there are unsaved edits.
  checkDisk(cx) {
    const cur = this.cur;
    if (!cur || this.dirty || this.renaming || this.saveState === "saving") return;
    cx.spawn(async (cx2) => {
      const disk = await notasIo.readText(notePath(cur.dir, cur.file)).catch(() => undefined);
      if (this.cur !== cur || this.dirty || disk === undefined || disk === null || disk === cur.base) return;
      cur.base = disk;
      this.setEditor(disk);
      this.flash(cx2, "Nota actualizada desde disco", "muted");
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
    cx.timer.after(tone === "err" ? TOAST_MS.error : TOAST_MS.short, (cx2) => { if (this.status?.id === id) { this.status = null; cx2.notify(); } });
  }

  // ---- editing and saving ------------------------------------------------------------------------------------------

  onEdit(cx) {
    if (!this.cur) return;
    this.lastCx = cx;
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
    cx.timer.after(SAVE_DEBOUNCE_MS, (cx2) => { if (id === this.saveSeq) this.flush(cx2); });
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
      this.flash(cx, `No se pudo guardar: ${flat(e)}`, "err");
    }
    try { cx.notify(); } catch { /* gone */ }
  }

  // ---- actions -----------------------------------------------------------------------------------------------------

  async open(cx, section, note) {
    await this.flush(cx);
    const text = (await notasIo.readText(notePath(section.dir, note.file)).catch(() => null)) ?? "";
    this.cur = { sectionId: section.id, label: section.label, dir: section.dir, file: note.file, title: note.title, base: text };
    this.pickId = section.id;
    this.dirty = false;
    this.saveState = "";
    this.renaming = false;
    this.confirming = false;
    this.setEditor(text);
    try { this.editor.focus(); } catch { /* not laid out */ }
    cx.notify();
  }

  async newNote(cx, section = null) {
    const s = section ?? this.section();
    try {
      await this.flush(cx);
      const n = await createNote(notasIo, s.dir, "", new Date());
      await this.refreshNow(cx);
      await this.open(cx, s, n);
      this.startRename(cx);
    } catch (e) {
      this.flash(cx, `No se pudo crear la nota: ${flat(e)}`, "err");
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
      this.flash(cx, `No se pudo renombrar: ${flat(e)}`, "err");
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
      this.flash(cx, `No se pudo eliminar: ${flat(e)}`, "err");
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
      this.flash(cx, `No se pudo capturar: ${flat(e)}`, "err");
    }
  }

  // `Ventana`: the optional pop-out of the same notes (the flujo-notas window).
  async pin(cx) {
    await this.flush(cx);
    try { run("mod.open", { name: "flujo-notas" }); } catch (e) { this.flash(cx, `No se pudo abrir la ventana: ${String(e?.message ?? e)}`, "err"); }
  }

  curTitle() {
    if (!this.cur) return "";
    const n = (this.lists.get(this.cur.sectionId) ?? []).find((x) => x.file === this.cur.file);
    return n?.title || this.cur.title || this.cur.file.replace(/\.md$/i, "");
  }

  // ---- drawing (ui/kit.js) -----------------------------------------------------------------------------------------

  // A note row: 36 px, mono 13 title (the quick capture with ⚡), the age on the right, the selected one with the selection background.
  noteRow(c, s, n, cx) {
    const on = this.cur && this.cur.dir === s.dir && this.cur.file === n.file;
    const age = formatModified(n.mtime, new Date());
    return row(c, `note-${s.id}-${n.file}`, { selected: Boolean(on), onClick: (_e, cx2) => this.open(cx2, s, n), tip: n.snippet || undefined, border: true })
      .child(div().flex_none().w(14).text_color(c.accent).text_size(S.label).child(n.quick ? "⚡" : ""))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(on ? 600 : 400).text_size(S.mono).line_height("18px").text_color(c.text).child(n.title))
      .child(div().flex_none().font_family(c.mono).text_size(S.label).text_color(c.faint).child(age));
  }

  sectionBlock(c, s, cx, query) {
    const all = this.lists.get(s.id) ?? [];
    const notes = searchNotes(all, query);
    const open = !this.folded.has(s.id);
    const picked = this.section().id === s.id;
    const sub = s.kind === "project" ? (this.projectName || "") : "";
    const head = section(c, `nsec-${s.id}`, s.kind === "project" ? "Proyecto" : "Global", {
      count: query.trim() ? `${notes.length}/${all.length}` : all.length,
      tone: sectionCountTone(query.trim() ? `${notes.length}/${all.length}` : all.length, picked),
      open,
      sub,
      mt: 8,
      onToggle: (_e, cx2) => { this.pickId = s.id; if (this.folded.has(s.id)) this.folded.delete(s.id); else this.folded.add(s.id); cx2.notify(); },
      right: button(c, `nnew-${s.id}`, "+", { small: true, tip: `Nueva nota en ${s.label}`, onClick: (_e, cx2) => { cx2.stop_propagation?.(); this.pickId = s.id; this.newNote(cx2, s); } }),
    });
    const empty = query.trim() ? "Ninguna nota coincide con la búsqueda" : (this.listing && !this.lists.has(s.id) ? "Leyendo notas…" : "Aún no hay notas aquí. Usa «+» o la captura rápida.");
    return v_flex().id(`nblock-${s.id}`).flex_none().min_w(0)
      .child(head)
      .when(open, (el) => el.child(v_flex().flex_none().min_w(0).border_t(1).border_color(c.line)
        .when(!notes.length, (e2) => e2.child(div().flex_none().px(PAD_X).py(10).text_size(S.body).line_height("18px").text_color(c.faint).child(empty)))
        .children(notes.map((n) => this.noteRow(c, s, n, cx)))));
  }

  saveLabel(c) {
    if (this.dirty && this.saveState !== "saving") return { text: "Sin guardar", tone: "warn" };
    if (this.saveState === "saving") return { text: "Guardando…", tone: "muted" };
    if (this.saveState === "error") return { text: "Error al guardar", tone: "err" };
    if (this.saveState.startsWith("saved")) return { text: `Guardado ${this.saveState.slice(6)}`, tone: "ok" };
    return null;
  }

  // The editor pane under the list: the note's title row (title, save state, Renombrar / Eliminar), the bordered editor, the hint.
  editorPane(c) {
    const sv = this.saveLabel(c);
    const head = this.renaming
      ? h_flex().flex_none().h(S.btnH + 8).gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).h(S.btnH + 8).px(10).items_center().rounded(0).border(1).border_color(c.accent).bg(c.card)
          .child(Input.new(this.rename).flex_1().h_full().text_size(S.body).text_color(c.text)))
        .child(button(c, "rn-ok", "Guardar", { variant: "primary", onClick: (_e, cx) => this.commitRename(cx) }))
        .child(button(c, "rn-no", "Cancelar", { onClick: (_e, cx) => { this.renaming = false; cx.notify(); } }))
      : this.confirming
        ? h_flex().flex_none().h(S.btnH + 8).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(S.body).text_color(c.warn).child("¿Mover esta nota a la papelera?"))
          .child(button(c, "del-yes", "Sí, mover", { variant: "danger", onClick: (_e, cx) => this.trash(cx) }))
          .child(button(c, "del-no", "No", { onClick: (_e, cx) => { this.confirming = false; cx.notify(); } }))
        : h_flex().flex_none().h(S.btnH + 8).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(S.mono).line_height("20px").text_color(c.text).tooltip(this.cur.file).child(this.curTitle()))
          .when(Boolean(sv), (el) => el.child(badge(c, sv.text, { tone: sv.tone })))
          .child(button(c, "act-rename", "Renombrar", { onClick: (_e, cx) => this.startRename(cx) }))
          .child(button(c, "act-del", "Eliminar", { variant: "danger", onClick: (_e, cx) => { this.confirming = true; this.renaming = false; cx.notify(); } }))
          .child(button(c, "act-close", "×", { small: true, tip: "Cerrar la nota", onClick: (_e, cx) => this.closeNote(cx) }));
    return v_flex().id("notas-editor").flex_1().min_w(0).min_h(0).px(PAD_X).py(12).gap(10).border_t(1).border_color(c.line)
      .child(head)
      .child(div().flex_1().min_h(120).rounded(0).border(1).border_color(c.line).bg(c.card).overflow_hidden().child(Editor.new(this.editor).size_full()))
      .child(h_flex().flex_none().gap(8).items_center().text_size(S.label).text_color(c.faint)
        .child(chip(c, this.cur.label, { max: 260 }))
        .child(div().flex_1())
        .child(div().flex_none().child("{fecha} y {hora} se expanden al escribir")));
  }

  async closeNote(cx) {
    await this.flush(cx);
    this.cur = null;
    this.dirty = false;
    this.saveState = "";
    this.renaming = false;
    this.confirming = false;
    this.setEditor("");
    cx.notify();
  }

  render(cx) {
    this.lastCx = cx;
    const c = tokens();
    const name = this.projectName;
    const tipRoot = this.projectRoot || "";
    const w = this.host?.w ?? 680;
    const narrow = w < 420 ? 2 : w < 520 ? 1 : 0; // responsive: no «Ventana» below 520 px, only «+» below 420
    const head = header(c, "notas-head", name ? `Notas · ${name}` : "Notas", {
      tip: "Vuelve a leer las notas",
      tipTitle: tipRoot,
      onRefresh: (_e, cx2) => this.command("refresh", cx2),
      extra: h_flex().flex_none().gap(8).items_center()
        .when(!name, (el) => el.child(chip(c, NO_PROJECT, { variant: "quiet", mono: false })))
        .when(narrow < 1, (el) => el.child(button(c, "act-pin", "Ventana", { small: true, tip: "Abre las notas en una ventana aparte (opcional)", onClick: (_e, cx2) => this.pin(cx2) })))
        .child(button(c, "act-new", narrow ? "+" : "+ Nueva", { variant: "primary", tip: "Nueva nota en la sección elegida", onClick: (_e, cx2) => this.newNote(cx2) })),
    });
    const target = this.section();
    const box = (borderColor) => h_flex().w_full().h(S.btnH + 8).px(10).gap(8).items_center().rounded(0).border(1).border_color(borderColor).bg(c.card);
    const inputs = v_flex().id("notas-inputs").flex_none().min_w(0).px(PAD_X).pt(12).gap(8)
      .child(box(c.accent).child(div().flex_none().text_color(c.accent).child("⚡")).child(Input.new(this.capture).flex_1().h_full().text_size(S.body).text_color(c.text))
        .when((this.host?.w ?? 680) >= 520, (el) => el.child(div().flex_none().max_w(140).truncate().font_family(c.mono).text_size(S.small).text_color(c.faint).child(`→ ${target.kind === "project" ? "Proyecto" : "Global"}`))))
      .child(box(c.lineStrong).child(div().flex_none().text_color(c.muted).child("⌕")).child(Input.new(this.search).flex_1().h_full().text_size(S.body).text_color(c.text)));
    const line = this.error || this.status?.text || "";
    const lineTone = this.error ? c.err : this.status?.tone === "err" ? c.err : this.status?.tone === "ok" ? c.ok : this.status?.tone === "warn" ? c.warn : c.muted;
    const secs = this.sections();
    const list = v_flex().id("notas-scroll").min_h(0).pb(S.gapSection).overflow_y_scrollbar()
      .when(Boolean(this.cur), (el) => el.h(LIST_H).flex_none())
      .when(!this.cur, (el) => el.flex_1())
      .children(secs.map((s) => this.sectionBlock(c, s, cx, this.query)));
    return v_flex().id("notas-panel").flex_1().min_h(0)
      .child(head)
      .child(inputs)
      .when(Boolean(line), (el) => el.child(div().flex_none().px(PAD_X).pt(8).text_size(S.label).line_height("16px").truncate().text_color(lineTone).child(line)))
      .child(list)
      .when(Boolean(this.cur), (el) => el.child(this.editorPane(c)));
  }
}
