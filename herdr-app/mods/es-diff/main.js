// es-diff: the diff of a repository, shown inside Herdr (a window opened by the inspector's Changes
// tab: openOverlay({ mod: "es-diff", kind: "window", key: "es-diff", props: { root, path? } })).
//
// Props:
//   root  the repository (worktree) folder, from the snapshot feed (changes.worktrees[0].root)
//   path  optional, a changed file relative to root: only that file's diff shows. Without it the
//         changed files list on the left and the diff of the selected one on the right.
//
// The diff logic (diffRows / untab / diffRow, the git calls and the virtual list) follows Herdr's own
// `changes` mod, which takes its folder from the focused pane and accepts no props. Reads write
// nothing under .git. An untracked file has no diff: its text shows as all added.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, readTextFile, watchFolder, theme, settings, props, closeOverlay } from "herdr";

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie): the folder watch
// would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const MAX_FILES = 1000;
const MAX_LINES = 1500;
const LIST_W = 280;
const BACKUP_MS = 30000; // a folder watch drives the refreshes; this timer only covers a missed event
const countLines = (text) => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0);
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = (size) => Math.ceil(size * 1.8);
const charWidth = (size) => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0;
  let next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

export default class EsDiff extends View {
  // The target (repository + optional file) comes from the props. Opening the window again with the same
  // key replaces it with a fresh copy (init), but the props are also compared on every render: if this
  // copy is ever kept and given another root/path, it retargets instead of showing the old one.
  target() {
    const p = props() ?? {};
    return {
      root: typeof p.root === "string" && p.root ? p.root : null,
      path: typeof p.path === "string" && p.path ? p.path : null, // one file: no list
    };
  }

  init(_props, cx) {
    this.files = [];
    this.rows = [];
    this.longest = 0;
    this.gutterChars = 4;
    this.loading = false;
    this.again = false;
    this.dead = false;
    this.seq = 0; // the newest load; an older one that ends later is dropped
    this.gen = 0; // the newest target; an older folder watch ends
    this.limited = false;
    this.note = null;
    this.handle = cx.focus_handle();
    cx.timer.every(BACKUP_MS, (cx) => this.refresh(cx));
    this.retarget(this.target(), cx);
  }

  // Points the view at `{ root, path }` and loads it: nothing of the previous target stays on screen.
  retarget({ root, path }, cx) {
    const folder = root !== this.root || this.gen === 0;
    this.gen++;
    this.seq++; // a load of the old target that ends later is dropped
    this.root = root;
    this.only = path;
    this.open = path;
    this.files = [];
    this.hasHead = false;
    this.limited = false;
    this.note = null;
    this.setLines([]);
    this.error = root ? null : "Falta la carpeta del repositorio.";
    if (!root) return;
    this.refresh(cx);
    if (folder) this.watch(cx);
  }

  close() {
    this.dead = true;
  }

  watch(cx) {
    const root = this.root;
    const folderGen = this.gen;
    // Another root starts its own watch (retarget bumps gen); this one ends at its next event.
    const same = () => !this.dead && this.root === root && this.watchGen === folderGen;
    this.watchGen = folderGen;
    cx.spawn(async (cx) => {
      try {
        while (same()) {
          await watchFolder(root);
          if (same()) this.refresh(cx);
        }
      } catch { /* no folder to watch: the timer still refreshes */ }
    });
  }

  refresh(cx) {
    if (this.dead || !this.root) return;
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        do {
          this.again = false;
          const gen = this.gen; // a retarget during this pass makes it stale: its result is dropped
          const root = this.root;
          const git = (args) => exec("git", [...READ, ...args], { cwd: root });
          const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
          if (status.code !== 0) { this.files = []; this.setLines([]); this.error = "No es un repositorio git."; break; }
          const head = await git(["rev-parse", "--verify", "HEAD"]);
          const stats = {};
          const results = head.code === 0
            ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])]
            : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
          for (const result of results) {
            if (result.code !== 0) throw new Error(result.stderr);
            for (const entry of result.stdout.split("\0")) {
              const [a, d, ...parts] = entry.split("\t");
              if (!parts.length) continue;
              const path = parts.join("\t");
              const old = stats[path] ?? { add: 0, del: 0 };
              stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
            }
          }
          if (gen !== this.gen) { this.again = true; continue; }
          const files = [];
          const entries = status.stdout.split("\0").filter(Boolean);
          for (const entry of entries.slice(0, MAX_FILES)) {
            const xy = entry.slice(0, 2);
            const path = entry.slice(3);
            const fresh = xy === "??";
            const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
            const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
            files.push({ path, status: s, fresh, ...(stats[path] ?? { add: 0, del: 0 }) });
          }
          this.hasHead = head.code === 0;
          this.files = files;
          this.limited = entries.length > MAX_FILES;
          this.error = null;
          if (this.open && !files.some((f) => f.path === this.open)) {
            this.setLines([this.only ? "Este archivo ya no tiene cambios." : ""]);
            if (!this.only) this.open = null;
          }
          // The first file's diff shows until you pick another.
          if (!this.open && files.length) this.open = files[0].path;
          if (this.open && files.some((f) => f.path === this.open)) {
            try { await this.load(this.open, root); }
            catch { this.setLines(["No se puede previsualizar esta diferencia (demasiado grande o ilegible)"]); }
          }
        } while (this.again && !this.dead);
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  async load(path, root = this.root) {
    const file = this.files.find((f) => f.path === path);
    if (!file) return;
    const seq = ++this.seq;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`).catch(() => null);
      if (text === null) lines = ["No se puede previsualizar este archivo (binario, demasiado grande o ilegible)"];
      else if (text.includes("\0")) lines = ["Archivo binario · sin diferencias de texto"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, MAX_LINES).map((l) => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n");
      const first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Archivo binario modificado" : "No hay diferencias de texto disponibles"] : all.slice(first);
    }
    if (seq === this.seq && this.open === path && root === this.root) this.setLines(lines.slice(0, MAX_LINES).map((line) => (line.length > 4000 ? `${line.slice(0, 4000)}… (línea truncada)` : line)));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map((row) => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map((row) => row.number ?? 0))).length);
  }

  pick(path, cx) {
    if (this.open === path) return;
    this.open = path;
    this.setLines([]);
    this.note = null;
    this.load(path).catch((e) => { if (this.open === path) this.note = `No se puede previsualizar esta diferencia: ${e?.message ?? e}`; }).finally(() => cx.notify());
    cx.notify();
  }

  gutter(size) {
    return Math.ceil(this.gutterChars * charWidth(size)) + 2;
  }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  fileRow(f, t) {
    const parts = f.path.split("/");
    const name = parts.pop();
    const tone = f.status === "A" ? t.ansi2 : f.status === "D" || f.status === "U" ? t.ansi1 : t.blocked;
    return h_flex().id(`diff-file-${f.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.pick(f.path, cx))
      .child(div().w(14).flex_none().text_size(11).text_color(tone).child(f.status))
      .child(h_flex().flex_1().min_w(0)
        .child(div().min_w(0).flex_shrink(1).text_color(t.dim).truncate().child(parts.length ? `${parts.join("/")}/` : ""))
        .child(div().flex_none().max_w(160).truncate().child(name)))
      .when(f.add > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
      .when(f.del > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
  }

  render(cx) {
    const want = this.target();
    if (want.root !== this.root || want.path !== this.only) this.retarget(want, cx);
    const t = theme();
    const s = settings();
    const size = s.font_size;
    const add = this.files.reduce((n, f) => n + f.add, 0);
    const del = this.files.reduce((n, f) => n + f.del, 0);
    const file = this.files.find((f) => f.path === this.open);
    const empty = this.error
      ?? (this.loading && !this.files.length ? "Cargando cambios…"
        : !this.files.length ? "No hay cambios sin confirmar"
          : !this.open ? "Selecciona un archivo para ver sus cambios" : null);
    const list = v_flex().id("diff-list").w(LIST_W).flex_none().h_full().overflow_y_scroll().p(6).border_r(1).border_color(t.border)
      .children(this.files.map((f) => this.fileRow(f, t)))
      .when(this.limited, (el) => el.child(div().px(8).py(4).text_size(11).text_color(t.dim).child(`Mostrando los primeros ${MAX_FILES} archivos`)));
    const diff = div().flex_1().min_w(0).h_full().relative().font_family(s.font_family ?? "JetBrains Mono").text_size(size)
      .child(div().id("diff-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full()
          .child(v_virtual_list("es-diff-rows", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
      .child(Scrollbar.vertical("es-diff-rows").viewport_from_layout().absolute().inset_0())
      .when(Boolean(empty), (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(this.error ? t.ansi1 : t.dim).child(empty)));
    return v_flex().id("es-diff").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border)
      .text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { try { closeOverlay(props().overlay); } catch { /* already closed */ } cx.stop_propagation(); } })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Diferencias"))
        .when(Boolean(this.only), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(this.only)))
        .when(!this.only, (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.muted)
          .child(this.files.length === 1 ? "1 archivo" : `${this.files.length} archivos`)).child(div().flex_1()))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${this.only && file ? file.add : add}`))
        .child(div().text_size(11).text_color(t.ansi1).child(`−${this.only && file ? file.del : del}`))
        .child(div().id("diff-close").px(8).py(2).rounded(6).cursor_pointer().text_color(t.muted).hover((st) => st.bg(t.hover).text_color(t.foreground))
          .tooltip("Cerrar")
          .on_click((_e, cx) => { cx.stop_propagation(); try { closeOverlay(props().overlay); } catch { /* already closed */ } })
          .child("×")))
      .child(h_flex().flex_1().min_h(0)
        .when(!this.only, (el) => el.child(list))
        .child(diff.on_click((_e, _cx) => this.handle.focus())))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)));
  }
}
