// trabajo/peek.js: the floating window of «Abrir terminal» for a Gentle Shell subagent (gentle-unico S18). It looks like Herdr's own terminal peek (the one
// «Ver» of a server opens): a title bar with an icon and the name, `↗ keep` and `✕` on the right, and the live output below with its scrollback, pinned to the
// newest line. A subagent has no Herdr terminal, so what it streams is its own session file (trabajo/transcript.js): the prompt, its thoughts, each tool call
// and the tool's output. T18b / S19: every step is its OWN BOX (a thought, an answer, a tool call: tinted header `Bash cat …` / `Edit …` with its output beneath),
// and a job's log is drawn as boxes of chunks (blank-line / test-run sections, salida.js logChunks). Read-only; one `tail -c` every REFRESH_MS while the window is open.
// Opened by workers-tab.js with openOverlay({ mod: "es-inspector", kind: "window", key, props: { peek: { file, title } } }); main.js draws this instead of the
// inspector when the overlay's props carry `peek`.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { exec, readTextFile, openOverlay, props, checking } from "herdr";
import * as host from "herdr"; // closeOverlay / run are read off the namespace (a host without them only loses the ✕ / the kill)
import { tokens } from "../tokens.js";
import { parseEntries } from "./actividad.js";
import { transcriptSteps, transcriptLines } from "./transcript.js";
import { logLines, logChunks, cardLines, columnBlocks, COL_HEAD_H } from "./salida.js";
import { tint, countPill, statusDot, toneColor, chip } from "../ui/kit.js";

export const REFRESH_MS = 1500;
const TAIL_BYTES = 262144;
const ICON = "mods/es-inspector/icons/bot.svg";
const JOB_ICON = "mods/es-inspector/icons/jobs.svg";
const LOG_BYTES = 98304; // a job log's end is all a pane shows
export const BAR_H = 34;
export const HEAD_H = 30;
const MISSING = { job: "No se encontró el registro de este trabajo (se borra al cerrar la sesión).", agent: "No se encontró la sesión de este subagente." }; // the file could not be read
const NO_SOURCE = { job: "No se encontró el registro de este trabajo (se borra al cerrar la sesión).", agent: "Aún no se encontró la sesión de este subagente." };
// what tells that the boxes changed: how many and the last one (a running call that gets its output changes the last box)
const signature = (items) => `${items.length}|${JSON.stringify(items.at(-1) ?? null)}`;

// The overlay spec for a subagent's window (also what the tests check).
export const peekSpec = ({ id, file, title }) => ({ mod: "es-inspector", kind: "window", key: `es-peek-${String(id ?? title ?? "x")}`, width: 0.62, height: 0.7, props: { peek: { file, title } } });

export class PeekWindow {
  constructor(spec) {
    this.file = spec?.file ?? "";
    this.title = spec?.title ?? "subagente";
    this.lines = null; // null = not read yet; else the boxes: [{ kind, head, lines, more, error, running, before? }]
    this.error = "";
    this.at = 0;
    this.reading = false;
    this.scroll = ScrollHandle.new();
    this.auto = true;
    this.mark = 0;
    // T18 / S19: «Ver todos» draws each item as two blocks of this same view: part "bar" (the label bar, draggable, no keep) and part "body" (the live output, no bar),
    // and each column's heading as part "head" (`JOBS n` / `AGENTES / WORKERS n`, draggable; the last one has ✕); no part is the whole window.
    // kind "job" streams a log, else a subagent.
    // T39 / S33: parts of the mosaic: "card" (a compact card: dot + name + kind chip + elapsed over its last lines), "quiet" (the one-line rows of the items
    // without output), "blank" (the padding of an incomplete row).
    // T42 / S35: part "col" (a vertical column of the job / worker rows: header line + Gentle Shell style body; `quiet` = only the «sin salida» header).
    this.part = ["bar", "body", "head", "card", "quiet", "blank", "col"].includes(spec?.part) ? spec.part : "";
    this.quiet = spec?.quiet === true;
    this.kind = spec?.kind === "job" ? "job" : "agent";
    this.elapsed = spec?.elapsed ?? "";
    this.state = String(spec?.state ?? "");
    this.closeAll = Boolean(spec?.closeAll);
    this.more = Number(spec?.more) > 0 ? Number(spec.more) : 0;
    this.count = Number(spec?.count) > 0 ? Number(spec.count) : 0;
    this.rows = Array.isArray(spec?.rows) ? spec.rows : [];
    this.kill = typeof spec?.kill === "string" ? spec.kill : ""; // T41: the terminal this window's ✕ ends («Ver salida»: its own less)
  }

  // The boxes of a tail of the source: a subagent's steps here, a job's log chunks in JobLogPane.
  convert(text) { return transcriptSteps(parseEntries(text)); }

  bytes() { return TAIL_BYTES; }

  start(cx) {
    if (checking() || this.part === "bar" || this.part === "head" || this.part === "quiet" || this.part === "blank") return;
    if (!this.file) { this.error = NO_SOURCE[this.kind]; this.lines = []; return; }
    this.read(cx);
    const tick = (cx2) => { this.read(cx2); try { cx2.timer.after(REFRESH_MS, tick); } catch { /* window gone */ } };
    try { cx.timer.after(REFRESH_MS, tick); } catch { /* no timer */ }
  }

  async tail() {
    try {
      const r = await exec("tail", ["-c", String(this.bytes()), this.file], { timeout: 8000 });
      if (r && r.code === 0 && typeof r.stdout === "string") {
        let text = r.stdout;
        if (text.length >= this.bytes() - 64) { const nl = text.indexOf("\n"); text = nl >= 0 ? text.slice(nl + 1) : ""; }
        return text;
      }
    } catch { /* the whole file below */ }
    const whole = await readTextFile(this.file);
    if (whole === null || whole === undefined) return null;
    return whole.length > this.bytes() ? whole.slice(-this.bytes()) : whole;
  }

  read(cx) {
    if (this.reading || !this.file) return;
    this.reading = true;
    cx.spawn(async (cx2) => {
      try {
        const text = await this.tail();
        if (text === null) this.error = MISSING[this.kind];
        else {
          this.error = "";
          const next = this.convert(text);
          const changed = !this.lines || signature(next) !== signature(this.lines);
          this.lines = next;
          if (changed) { this.auto = true; cx2.notify(); }
        }
      } catch (e) { this.error = String(e?.message ?? e); }
      this.reading = false;
      this.at = Date.now();
    });
  }

  // ✕. T41 (S31): a window that owns a terminal («Ver salida»: `less -R +F` started with `hc run --bg --rm`) ends it first, so no less.exe stays alive.
  close() {
    if (this.kill) { try { host.run?.("terminal.kill", { terminal: this.kill }); } catch { /* already gone */ } }
    try { host.closeOverlay?.(props()?.overlay); } catch { /* already closed */ }
  }

  // `↗ keep`: the window stays where it is and comes back on the next start (the overlay's `keep`).
  keep() {
    try { openOverlay({ ...peekSpec({ id: this.title, file: this.file, title: this.title }), keep: true }); } catch { /* not available */ }
  }

  // One step as its own box (T18b). Terminal font, the kit colours; a call carries a tinted header with its output beneath.
  box(c, it, i) {
    const wrap = it.kind === "user" || it.kind === "say" || it.kind === "thought"; // prose wraps; output lines are cut at the edge
    const text = (t, color, k) => {
      let el = div().id(`pk-${i}-${k}`).min_w(0).w_full().font_family(c.mono).text_size(12).line_height("17px").text_color(color);
      if (!wrap) el = el.whitespace_nowrap().truncate();
      return el.child(t === "" ? " " : t);
    };
    const note = (t) => div().id(`pk-${i}-m`).min_w(0).pt(2).font_family(c.mono).text_size(11).line_height("16px").text_color(c.faint).child(t);
    const caption = (t, color) => div().id(`pk-${i}-c`).font_family(c.mono).text_size(11).line_height("16px").text_color(color).child(t);
    const lines = (color) => (it.lines ?? []).map((l, k) => text(l, color, k));
    const frame = (color, bg) => {
      let el = v_flex().id(`pk-${i}`).flex_none().w_full().min_w(0).rounded(0).border(1).border_color(color).overflow_hidden();
      if (bg) el = el.bg(bg);
      return el;
    };
    if (it.kind === "call" || (it.kind === "result" && !it.head)) {
      const tone = it.error ? c.err : it.running ? c.accent : c.info;
      const head = it.kind === "call" ? it.head : "salida";
      return frame(it.error ? tint(c.err, "88") : it.running ? tint(c.accent, "88") : c.lineStrong, c.card)
        .child(h_flex().id(`pk-${i}-h`).min_w(0).px(10).py(5).gap(8).items_center().bg(tint(tone, "1c"))
          .child(div().flex_1().min_w(0).truncate().whitespace_nowrap().font_family(c.mono).font_weight(600).text_size(12).line_height("17px").text_color(tone).child(head))
          .when(it.running, (el) => el.child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.accentSoft).child("ejecutando…")))
          .when(it.error, (el) => el.child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.err).child("error"))))
        .when((it.lines ?? []).length > 0 || it.more > 0, (el) => el.child(v_flex().min_w(0).px(10).py(6).border_t(1).border_color(c.line)
          .children(lines(it.error ? c.err : c.muted)).when(it.more > 0, (e) => e.child(note(`… ${it.more} líneas más`)))));
    }
    if (it.kind === "chunk") {
      return frame(it.error ? tint(c.err, "88") : c.line, c.surface).child(v_flex().min_w(0).px(10).py(6)
        .when(it.more > 0, (el) => el.child(note(`… ${it.more} líneas antes`)))
        .children(lines(it.error ? c.err : c.text)));
    }
    if (it.kind === "user") return frame(tint(c.accent, "55"), tint(c.accent, "14")).child(v_flex().min_w(0).px(10).py(6).child(caption("PROMPT", c.accentSoft)).children(lines(c.accentSoft)));
    if (it.kind === "thought") return frame(c.line, null).child(v_flex().min_w(0).px(10).py(6).child(caption("razonamiento", c.faint)).children(lines(c.muted)).when(it.more > 0, (el) => el.child(note(`… ${it.more} líneas más`))));
    return frame(c.line, c.surface).child(v_flex().min_w(0).px(10).py(6).children(lines(c.text)).when(it.more > 0, (el) => el.child(note(`… ${it.more} líneas más`))));
  }

  // The heading of a «Ver todos» column: `JOBS 3` (draggable by the host), `+N más` and, on the last column, ✕ that closes the window.
  headRender(c, closeBtn) {
    return h_flex().id("peek-root").size_full().min_w(0).font_family(c.sans).text_color(c.text).child(
      h_flex().id("peek-head").flex_1().min_w(0).h(HEAD_H).px(12).gap(8).items_center().bg(c.chrome).border_b(1).border_color(c.line)
        .child(div().flex_none().font_family(c.mono).font_weight(700).text_size(12).text_color(c.muted).child(this.title))
        .when(this.count > 0, (el) => el.child(countPill(c, this.count, { tone: "accent", id: "peek-count" })))
        .child(div().flex_1().min_w(0))
        .when(this.more > 0, (el) => el.child(div().flex_none().text_size(12).text_color(c.muted).child(`+${this.more} más`)))
        .when(this.closeAll, (el) => el.child(closeBtn)));
  }

  // T39 / S33: the state dot of a card / quiet row: static (S31: no animation). running accent, waiting warn, queued a ring, finished ok.
  dot(c, state) {
    const s = String(state ?? "");
    return statusDot(c, s === "waiting" ? "warn" : s === "queued" ? "muted" : s === "done" ? "ok" : s === "failed" ? "err" : "accent", { ring: s === "queued", size: 8 });
  }

  // A compact card (T39): `● name [job|agente] 6h` over its last lines, each coloured by its level / kind; one muted line while it has none.
  cardRender(c) {
    const lines = this.lines ?? [];
    const body = [];
    if (this.error) body.push(div().id("pc-error").min_w(0).truncate().font_family(c.mono).text_size(12).line_height("17px").text_color(c.err).child(this.error));
    else if (this.lines === null) body.push(div().id("pc-wait").font_family(c.mono).text_size(12).line_height("17px").text_color(c.faint).child("Leyendo…"));
    else if (!lines.length) body.push(div().id("pc-none").font_family(c.mono).text_size(12).line_height("17px").text_color(c.faint).child("Sin salida todavía"));
    lines.forEach((l, i) => body.push(div().id(`pc-${i}`).min_w(0).w_full().whitespace_nowrap().truncate().font_family(c.mono).text_size(12).line_height("17px").text_color(toneColor(c, l.tone)).child(l.text || " ")));
    return v_flex().id("peek-root").size_full().min_h(0).min_w(0).overflow_hidden().bg(c.surface).font_family(c.sans).text_color(c.text)
      .child(h_flex().id("pc-head").flex_none().h(30).px(10).gap(8).items_center().border_b(1).border_color(c.line)
        .child(this.dot(c, this.state))
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12.5).line_height("19px").text_color(c.text).tooltip(this.file || this.title).child(this.title))
        .child(chip(c, this.kind === "job" ? "job" : "agente", { variant: this.kind === "job" ? "info" : "accent" }))
        .when(Boolean(this.elapsed), (el) => el.child(div().flex_none().font_family(c.mono).text_size(10.5).line_height("16px").text_color(c.muted).child(this.elapsed))))
      .child(v_flex().id("pc-body").flex_1().min_h(0).min_w(0).px(10).py(6).overflow_hidden().children(body));
  }

  // The items without output (T39): one line each, `○ name · sin salida · 1m`, under the cards.
  quietRender(c) {
    return v_flex().id("peek-root").size_full().min_w(0).py(4).bg(c.chrome).font_family(c.mono).text_color(c.muted).children(this.rows.map((r, i) => h_flex().id(`pq-${i}`).flex_none().min_w(0).h(26).px(12).gap(8).items_center()
      .child(statusDot(c, "muted", { ring: true, size: 8 }))
      .child(div().flex_none().max_w(320).truncate().text_size(12.5).line_height("19px").text_color(c.text).child(String(r?.title ?? "")))
      .child(div().flex_1().min_w(0).truncate().text_size(12).line_height("18px").text_color(c.faint).child(`${r?.kind === "job" ? "job" : "agente"} · sin salida${r?.elapsed ? ` · ${r.elapsed}` : ""}`))));
  }

  render() {
    const c = tokens();
    if (this.part === "card") return this.cardRender(c);
    if (this.part === "quiet") return this.quietRender(c);
    if (this.part === "blank") return div().id("peek-root").size_full().bg(c.canvas ?? c.card);
    const bar = (id, label, onClick, tip) => div().id(id).flex_none().px(8).py(2).rounded(0).cursor_pointer().text_size(12).line_height("18px").text_color(c.muted)
      .hover((s) => s.bg(c.surface).text_color(c.text)).tooltip(tip).on_click((_e, cx) => { cx.stop_propagation(); onClick(); }).child(label);
    const emb = this.part !== "";
    const stop = (_e, cx) => cx.stop_propagation(); // a press on a button must not start dragging the window
    if (this.part === "head") return this.headRender(c, div().flex_none().on_mouse_down("left", stop).child(bar("peek-close", "✕", () => this.close(), "Cerrar todas las ventanas")));
    const head = h_flex().id("peek-head").flex_none().h(emb ? BAR_H : 38).px(12).gap(10).items_center().bg(c.chrome).border_b(1).border_color(c.line)
      .child(svg(this.kind === "job" ? JOB_ICON : ICON).size(15).flex_none().text_color(c.accentSoft))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(13).text_color(c.text).tooltip(this.file).child(this.title))
      .when(emb && Boolean(this.elapsed), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(this.elapsed)))
      .when(!emb, (el) => el.child(bar("peek-keep", "↗ keep", () => this.keep(), "Conservar esta ventana (se reabre al iniciar)")))
      .when(!emb || this.closeAll, (el) => el.child(div().flex_none().on_mouse_down("left", stop).child(bar("peek-close", "✕", () => this.close(), this.kill ? "Cerrar (termina el visor de este registro)" : emb ? "Cerrar todas las ventanas" : "Cerrar"))));
    if (this.part === "bar") return h_flex().id("peek-root").size_full().min_w(0).font_family(c.sans).text_color(c.text).child(head.flex_1());
    const body = [];
    if (this.error) body.push(div().id("pk-error").flex_none().px(2).py(2).text_size(12).text_color(c.err).child(this.error));
    if (this.lines === null && !this.error) body.push(div().id("pk-wait").flex_none().px(2).py(2).text_size(12).text_color(c.muted).child(this.kind === "job" ? "Leyendo el registro…" : "Leyendo la sesión del subagente…"));
    else if (this.lines && !this.lines.length && !this.error) body.push(div().id("pk-none").flex_none().px(2).py(2).text_size(12).text_color(c.muted).child("Aún no hay salida."));
    for (const [i, it] of (this.lines ?? []).entries()) body.push(this.box(c, it, i));
    body.push(div().id("pk-end").flex_none().w_full().h(1));
    if (this.auto) this.scroll.scroll_to_item(body.length - 1);
    const handle = this.scroll;
    const list = v_flex().id("peek-body").flex_1().min_h(0).p(10).gap(8).bg(c.canvas ?? c.card).overflow_y_scrollbar().track_scroll(handle)
      .on_scroll_wheel((e, cx) => {
        if ((e.delta?.y ?? 0) > 0) { if (this.auto) { this.auto = false; cx.notify(); } }
        else if (!this.auto && handle.offset().y + handle.viewport_size().height >= handle.content_size().height - 1) { this.auto = true; cx.notify(); }
      })
      .children(body);
    return v_flex().id("peek-root").size_full().min_h(0).font_family(c.sans).text_color(c.text).when(this.part !== "body", (el) => el.child(head)).child(list);
  }
}

// A background job's log in a pane: the end of the file as readable chunks (ANSI removed, carriage-return progress folded, blank-line / test-run sections), pinned to the newest.
export class JobLogPane extends PeekWindow {
  convert(text) { return logChunks(logLines(text)); }

  bytes() { return LOG_BYTES; }
}

// T39 / S33: a compact card of the mosaic: the end of the source as its last CARD_LINES lines (a job's log levels coloured; a subagent's tool lines `▸ Bash …`).
const CARD_BYTES = { job: 16384, agent: 131072 };
export class CardPane extends PeekWindow {
  convert(text) { return this.kind === "job" ? cardLines({ kind: "job", text }) : cardLines({ kind: "agent", lines: transcriptLines(parseEntries(text)) }); }

  bytes() { return CARD_BYTES[this.kind]; }
}

// T42 / S35: a column of «Ver todos» drawn like Gentle Shell's agent viewer in the terminal: a muted header line `● name · state · elapsed`, then the
// sections of its source (salida.js columnBlocks): «Thinking» (accent) with indented muted text, «Tool · bash · Complete» (crimson) + the call, «Output» with
// indented monospace lines; a job: «Output» + its log lines in level colours. Square, own scroll pinned to the newest line. A quiet column (no output when the
// window opened) is only its header `○ name · sin salida · 1m` and never reads.
const COL_BYTES = { job: 65536, agent: TAIL_BYTES };
const COL_TONE = (c, tone) => (tone === "accentSoft" ? c.accentSoft ?? c.accent : toneColor(c, tone));
export class ColumnPane extends PeekWindow {
  convert(text) { return this.kind === "job" ? columnBlocks({ kind: "job", text }) : columnBlocks({ kind: "agent", steps: transcriptSteps(parseEntries(text)) }); }

  bytes() { return COL_BYTES[this.kind]; }

  start(cx) { if (!this.quiet) super.start(cx); }

  // `· running · 6h` (or `· sin salida · 6h`) after the name.
  meta() { return [this.quiet ? "sin salida" : this.state || "running", this.elapsed].filter(Boolean).map((s) => ` · ${s}`).join(""); }

  block(c, b, i) {
    const color = COL_TONE(c, b.tone);
    if (b.t === "label") return div().id(`pcl-${i}`).flex_none().min_w(0).w_full().pt(i ? 8 : 0).truncate().whitespace_nowrap().font_family(c.mono).font_weight(600).text_size(12.5).line_height("19px").text_color(color).child(b.text);
    let el = div().id(`pcl-${i}`).flex_none().min_w(0).w_full().pl(b.indent ? 14 : 0).font_family(c.mono).text_size(b.t === "note" ? 10.5 : 12).line_height(b.t === "note" ? "16px" : "17px").text_color(color);
    if (b.t === "code") el = el.whitespace_nowrap().truncate();
    return el.child(b.text === "" ? " " : b.text);
  }

  render() {
    const c = tokens();
    const head = h_flex().id("pcol-head").flex_none().h(COL_HEAD_H).px(10).gap(6).items_center().bg(c.chrome).border_b(1).border_color(c.line)
      .child(this.dot(c, this.quiet ? "queued" : this.state))
      .child(div().min_w(0).truncate().whitespace_nowrap().font_family(c.mono).font_weight(600).text_size(12.5).line_height("19px").text_color(c.text).tooltip(this.file || this.title).child(this.title))
      .child(div().flex_1().min_w(0).truncate().whitespace_nowrap().font_family(c.mono).text_size(12).line_height("18px").text_color(this.quiet ? c.faint : c.muted).child(this.meta()));
    const root = v_flex().id("peek-root").size_full().min_h(0).min_w(0).overflow_hidden().rounded(0).bg(c.canvas ?? c.card).font_family(c.mono).text_color(c.text).child(head);
    if (this.quiet) return root;
    const body = [];
    const line = (id, text, color) => div().id(id).flex_none().font_family(c.mono).text_size(12).line_height("17px").text_color(color).child(text);
    if (this.error) body.push(line("pcol-error", this.error, c.err));
    else if (this.lines === null) body.push(line("pcol-wait", this.kind === "job" ? "Leyendo el registro…" : "Leyendo la sesión…", c.faint));
    else if (!this.lines.length) body.push(line("pcol-none", "Sin salida todavía", c.faint));
    for (const [i, b] of (this.lines ?? []).entries()) body.push(this.block(c, b, i));
    body.push(div().id("pcol-end").flex_none().w_full().h(1));
    if (this.auto) this.scroll.scroll_to_item(body.length - 1);
    const handle = this.scroll;
    return root.child(v_flex().id("pcol-body").flex_1().min_h(0).min_w(0).px(10).py(8).overflow_y_scrollbar().track_scroll(handle)
      .on_scroll_wheel((e, cx) => {
        if ((e.delta?.y ?? 0) > 0) { if (this.auto) { this.auto = false; cx.notify(); } }
        else if (!this.auto && handle.offset().y + handle.viewport_size().height >= handle.content_size().height - 1) { this.auto = true; cx.notify(); }
      })
      .children(body));
  }
}

// What main.js draws for props.peek: a «Ver todos» column (T42), a mosaic card, a job's log (kind "job") or a subagent's session.
export const makePeek = (spec) => (spec?.part === "col" ? new ColumnPane(spec) : spec?.part === "card" ? new CardPane(spec) : spec?.kind === "job" ? new JobLogPane(spec) : new PeekWindow(spec));
