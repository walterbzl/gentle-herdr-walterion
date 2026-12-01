// flujo-ajustes: a window with three INDEPENDENT size controls (flujo-agentes: Ajustes de tamaño).
//   1. Zoom de la app          -> settings.json `zoom`        (everything: terminals, panels, mods)
//   2. Tamaño de la terminal   -> settings.json `font_size`   (only the terminals' text; + line height)
//   3. Tamaño de la interfaz   -> `zoom` with the terminal held still (`font_size` is rescaled to compensate),
//      because Herdr has no setting for the panels' text alone.
// Every click writes only the changed keys to settings.json (read, change, write back only if nobody changed it
// meanwhile, as Herdr's own Settings does) and Herdr applies them live. The rules are the pure ./ajustes.js
// (tested: flujo/tests/ajustes). Open: palette `Ajustes de tamaño (app / terminal / interfaz)` or `mod.open:flujo-ajustes`.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, closeOverlay, props, readTextFile, settings, watchFolder, writeTextFile } from "herdr";
import { tokens } from "./tokens.js";
import * as A from "./ajustes.js";

// T34 (S31): settings.json changes from elsewhere (zoom keys, Herdr's Settings) arrive through a watch of the Herdr home (watchSettings), not a 1 s poll.
// Only a batch that names settings.json (or the folder itself: "refresh everything") reads it again; a watch that cannot start or was released
// reads once and starts again after WATCH_RETRY_MS.
const WATCH_RETRY_MS = 2000;
const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const stop = (_e, cx) => cx.stop_propagation(); // a press on a control must not start dragging the window

export default class FlujoAjustes extends View {
  init(_props, cx) {
    this.raw = null; // settings.json text as last read
    this.state = A.stateFrom({});
    this.note = null; // { text, tone: "warn" | "err" | "ok" }
    this.broken = false;
    this.basePx = null; // B-L3: the terminal's on-screen px the interface clicks compensate from (no drift)
    this.chain = Promise.resolve();
    this.handle = cx.focus_handle();
    this.checkRun = Boolean(checking());
    if (this.checkRun) return; // herdr-app check runs init for real: no timers, no files
    // A cx is valid only inside the callback that got it: async work goes through cx.spawn and uses the cx it hands over.
    cx.spawn(async (cx) => { await this.reload(cx); });
    this.watchSettings(cx);
  }

  // T34: one watch of the folder that holds settings.json while this window is open (closing the copy cancels it; the loop ends at its next cx use).
  watchSettings(cx) {
    const dir = String(appHome()).replace(/[\\/]+$/, "");
    const root = norm(dir);
    const file = norm(this.file());
    cx.spawn(async (cx) => {
      for (;;) {
        let paths = null;
        try { paths = await watchFolder(dir); } catch { paths = null; }
        if (!paths || !paths.length) { // no watch, or it was released: read now and look again a bit later
          await new Promise((resolve) => { try { cx.timer.after(WATCH_RETRY_MS, () => resolve()); } catch { resolve(); } });
          await this.reload(cx);
          continue;
        }
        if (paths.some((p) => { const n = norm(p); return n === file || n === root; })) await this.reload(cx);
      }
    });
  }

  file() {
    return `${appHome()}/settings.json`;
  }

  async reload(cx) {
    try {
      const raw = await readTextFile(this.file());
      if (raw === this.raw) return;
      this.raw = raw;
      this.broken = Boolean(applyBroken(raw));
      this.state = A.stateFrom(A.parseSettings(raw));
      cx.notify();
    } catch (e) {
      this.say(cx, `No se pudo leer settings.json: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err");
    }
  }

  say(cx, text, tone = "warn") {
    this.note = text ? { text, tone } : null;
    cx.notify();
  }

  // Runs one control's { patch, reason }: writes it (serialised, so fast clicks never race) and shows why nothing happened.
  apply(cx, result) {
    if (!result.patch) { this.say(cx, result.reason, "warn"); return; }
    if (result.base !== undefined) this.basePx = result.base;
    this.note = null;
    cx.spawn(async (cx) => {
      const before = this.chain;
      let done;
      this.chain = new Promise((resolve) => { done = resolve; }); // clicks are written one after the other, never racing
      await before;
      try { await this.write(cx, result.patch); } catch (e) { this.say(cx, `No se guardó en settings.json: ${String(e?.message ?? e).split(/\r?\n/)[0]}`, "err"); } finally { done(); }
    });
  }

  async write(cx, patch) {
    let error = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await readTextFile(this.file());
      const out = A.applyPatch(raw, patch);
      if (out.error) { this.say(cx, out.error, "err"); return; }
      try {
        await writeTextFile(this.file(), out.text, raw);
        this.raw = out.text;
        this.state = A.stateFrom(A.parseSettings(out.text));
        cx.notify();
        return;
      } catch (e) {
        error = String(e?.message ?? e).split(/\r?\n/)[0]; // the file changed meanwhile: read again and redo
      }
    }
    this.say(cx, `No se guardó en settings.json: ${error}`, "err");
  }

  dismiss() {
    try { closeOverlay(props().overlay); } catch { /* already closed */ }
  }

  // ---- Pieces ----
  button(c, id, label, onClick, opts = {}) {
    const { wide, off } = opts;
    let el = div().id(id).flex_none().flex().items_center().justify_center().h(34).rounded(0).border(1).border_color(c.btnLine).text_color(off ? c.faint : c.muted).text_size(wide ? 12 : 18).on_mouse_down("left", stop);
    el = wide ? el.px(12) : el.w(40);
    if (!off) el = el.cursor_pointer().hover((s) => s.border_color(c.accent).text_color(c.accentSoft)).on_click(onClick);
    return el.child(label);
  }

  // One control: title, one-line explanation, [-] value [+] [Restablecer], and a line with the effect on screen.
  card(c, id, title, about, value, detail, change, reset, state) {
    const run = (r) => (_e, cx) => this.apply(cx, r);
    const down = change(state, -1), up = change(state, +1), rst = reset(state);
    return v_flex().flex_none().gap(6).p(12).rounded(0).bg(c.surface).border(1).border_color(c.line)
      .child(div().font_weight(600).text_size(13).text_color(c.text).child(title))
      .child(div().text_size(12).line_height("17px").text_color(c.muted).child(about))
      .child(h_flex().gap(8).items_center()
        .child(this.button(c, `${id}-menos`, "\u2212", run(down), { off: !down.patch }))
        .child(div().w(110).flex_none().flex().justify_center().font_weight(700).text_size(20).text_color(c.text).child(value))
        .child(this.button(c, `${id}-mas`, "+", run(up), { off: !up.patch }))
        .child(div().flex_1())
        .child(this.button(c, `${id}-reset`, "Restablecer", run(rst), { wide: true, off: !rst.patch })))
      .child(div().text_size(12).line_height("17px").text_color(c.faint).child(detail));
  }

  render(cx) {
    const c = tokens();
    const s = this.state;
    const live = this.checkRun ? {} : (() => { try { return settings(); } catch { return {}; } })();
    const over = A.overridden(s, live);
    const z = A.zoomPercent(s.zoom);
    const noteColor = this.note ? (this.note.tone === "err" ? c.err : this.note.tone === "ok" ? c.ok : c.warn) : c.muted;
    const lineAbout = "Altura de fila de las terminales (100 % = normal).";
    return v_flex().id("flujo-ajustes").size_full().bg(c.raised).text_color(c.text).font_family(c.sans).text_size(13).line_height(1.4).track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.dismiss(); cx.stop_propagation(); } })
      .child(h_flex().flex_none().items_center().gap(10).px(16).py(12).border_b(1).border_color(c.line)
        .child(div().flex_1().font_weight(600).text_size(13).child("Ajustes de tamaño"))
        .child(this.button(c, "ajustes-cerrar", "\u2715", () => this.dismiss(), { wide: false })))
      .child(v_flex().id("ajustes-cuerpo").flex_1().min_h(0).gap(8).p(14).overflow_y_scrollbar()
        .child(div().text_size(12).line_height("17px").text_color(c.muted).child("Tres controles independientes. Los cambios se aplican al instante y se guardan en settings.json (solo las claves que tocas)."))
        .child(this.card(c, "ajustes-app", "Zoom de la app",
          "Escala todo a la vez: terminales, paneles y textos.",
          `${z} %`, `Clave \u00ABzoom\u00BB \u00B7 rango 50\u2013300 %.`,
          A.changeZoom, A.resetZoom, s))
        .child(this.card(c, "ajustes-terminal", "Tamaño de la terminal",
          "Solo el texto de las terminales (y la vista previa de archivos y cambios); no mueve la interfaz.",
          `${A.terminalPercent(s.font_size)} %`, `${A.num(s.font_size)} px a zoom 100 % \u00B7 en pantalla ${A.num(A.terminalPx(s.font_size, s.zoom))} px \u00B7 100 % = ${A.BASE_FONT} px. Herdr no tiene zoom solo-terminal: es el tamaño de fuente en %.`,
          A.changeTerminal, A.resetTerminal, s))
        .child(this.card(c, "ajustes-interfaz", "Tamaño de la interfaz",
          "Solo paneles, barras y mods: cambia el zoom y reescala la fuente de la terminal para que esta no se mueva.",
          `${z} %`, `Texto de paneles \u2248 ${A.num(A.interfacePx(s.zoom))} px \u00B7 la terminal sigue en ${A.num(A.terminalPx(s.font_size, s.zoom))} px en pantalla.`,
          (st, d) => A.changeInterface(st, d, this.basePx), (st) => A.resetInterface(st, this.basePx), s))
        .child(this.card(c, "ajustes-linea", "Interlineado de la terminal", lineAbout,
          `${A.lineHeightPercent(s.terminal_line_height)} %`, "Clave \u00ABterminal_line_height\u00BB \u00B7 rango 80\u2013200 %.",
          A.changeLine, A.resetLine, s))
        .when(over.length > 0, (el) => el.child(div().text_size(12).line_height("17px").text_color(c.warn)
          .child("El layout activo define su propio valor para " + over.map((k) => (k === "font_size" ? "el tamaño de la terminal" : "el interlineado")).join(" y ") + ": aquí se guarda, pero se verá en otros layouts.")))
        .when(Boolean(A.rangeNote(s)), (el) => el.child(div().text_size(12).line_height("17px").text_color(c.warn).child(A.rangeNote(s))))
        .when(Boolean(this.note), (el) => el.child(div().text_size(12).line_height("17px").text_color(noteColor).child(this.note.text)))
        .when(this.broken, (el) => el.child(div().text_size(12).text_color(c.err).child("settings.json tiene errores: corrígelo para poder cambiar valores."))));
  }
}

// Truthy when settings.json text cannot be edited (does not parse as an object).
function applyBroken(raw) {
  return A.applyPatch(raw, {}).error;
}
