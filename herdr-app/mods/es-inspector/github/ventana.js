// es-inspector/github/ventana.js: the floating window of a pull request / issue (gentle-unico T26 / S26): the terminal look of «Ver» / the peek (title bar with the icon and `#n · owner/repo`, ✕),
// the read-only text of `gh pr view <n> --repo o/r` / `gh issue view <n> --repo o/r --comments` (github/ver.mjs runs it, colours removed) and two buttons: Copiar URL and Copiar número.
// No merge / close / comment action exists here. Opened by github-tab.js with openOverlay({ mod: "es-inspector", kind: "window", props: { peek: { gh } } }); main.js draws this when
// the overlay's props carry `peek.gh` (makePeek). One `node ver.mjs` run when it opens (and again with ↻); it never polls.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { exec, appHome, openOverlay, props, checking, nextCommand } from "herdr";
import * as host from "herdr"; // closeOverlay is read off the namespace (a host without it only loses the ✕)
import { tokens, TOAST_MS } from "../tokens.js";
import { button, chip } from "../ui/kit.js";
import { viewArgs, isSlug } from "./modelo.js";

const ICON = (k) => `mods/es-inspector/icons/${k === "issue" ? "issue" : "pr"}.svg`;
export const BAR_H = 38;
const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// The overlay spec (also what the tests check): one window per item, the same key reuses its place.
export const ghWindowSpec = (gh) => ({
  mod: "es-inspector", kind: "window", key: `es-gh-${String(gh.slug).replace(/[^A-Za-z0-9_.-]+/g, "-")}-${gh.kind}-${gh.number}`, width: 0.6, height: 0.76,
  props: { peek: { title: `${gh.kind === "issue" ? "Issue" : "PR"} #${gh.number}`, gh: { kind: gh.kind, number: gh.number, slug: gh.slug, url: gh.url ?? "", title: gh.title ?? "" } } },
});

export class GhWindow {
  constructor(spec) {
    const g = spec?.gh ?? {};
    this.kind = g.kind === "issue" ? "issue" : "pr";
    this.number = Number(g.number) || 0;
    this.slug = isSlug(g.slug) ? g.slug : "";
    this.url = String(g.url ?? "");
    this.title = String(g.title ?? "");
    this.text = null; // null: not read yet
    this.error = "";
    this.toast = "";
    this.scroll = ScrollHandle.new();
  }

  start(cx) {
    if (checking()) return;
    this.read(cx);
    // `es-inspector.gh-close` closes the window from a key or a script (Esc does not reach a window); other commands belong to the inspector
    cx.spawn(async () => {
      for (;;) {
        const c = String(await nextCommand());
        if (c === "gh-close") { this.close(); return; }
      }
    });
  }

  read(cx) {
    if (this.loading) return;
    const args = viewArgs(this.kind, this.number, this.slug);
    if (!args) { this.error = "Datos del elemento no válidos."; this.text = ""; return; }
    this.loading = true;
    this.error = "";
    cx.spawn(async (cx2) => {
      try {
        const script = `${fwd(appHome())}/mods/es-inspector/github/ver.mjs`;
        let r = null;
        try { r = await exec("node", [script, this.kind, String(this.number), this.slug], { timeout: 40000 }); } catch { r = null; }
        if (!r || r.code === null || (r.code !== 0 && !String(r.stdout ?? "").trim())) r = await exec("gh", args, { timeout: 30000 }); // no node: the plain gh text
        const out = String(r?.stdout ?? "").trimEnd() || String(r?.stderr ?? "").trim();
        this.text = out || "(sin salida)";
        if (r?.code !== 0) this.error = "gh no pudo leerlo con la cuenta activa (se muestra lo que respondió).";
      } catch (e) { this.text = ""; this.error = `No se pudo leer: ${String(e?.message ?? e).split(/\r?\n/)[0]}`; }
      this.loading = false;
      cx2.notify();
    });
  }

  close() { try { host.closeOverlay?.(props()?.overlay); } catch { /* already closed */ } }

  copy(what, cx) {
    const text = what === "url" ? this.url || `https://github.com/${this.slug}/${this.kind === "issue" ? "issues" : "pull"}/${this.number}` : String(this.number);
    try { cx.write_to_clipboard(text); this.toast = what === "url" ? "URL copiada" : `#${this.number} copiado`; } catch (e) { this.toast = `No se pudo copiar: ${String(e?.message ?? e)}`; }
    cx.notify();
    try { cx.timer.after(TOAST_MS.short, (cx2) => { this.toast = ""; cx2.notify(); }); } catch { /* no timer */ }
  }

  render() {
    const c = tokens();
    const bar = (id, label, onClick, tip) => div().id(id).flex_none().px(8).py(2).rounded(0).cursor_pointer().text_size(12).line_height("18px").text_color(c.muted)
      .hover((s) => s.bg(c.surface).text_color(c.text)).tooltip(tip).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
    const stop = (_e, cx) => cx.stop_propagation(); // a press on a button must not start dragging the window
    const head = h_flex().id("gh-head").flex_none().h(BAR_H).px(12).gap(10).items_center().bg(c.chrome).border_b(1).border_color(c.line)
      .child(svg(ICON(this.kind)).size(15).flex_none().text_color(c.accentSoft))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(13).text_color(c.text).tooltip(this.title).child(`${this.kind === "issue" ? "issue" : "pr"} #${this.number} · ${this.slug}`))
      .child(div().flex_none().on_mouse_down("left", stop).child(bar("gh-close", "✕", () => this.close(), "Cerrar")));
    const tools = h_flex().id("gh-tools").flex_none().px(12).py(8).gap(8).items_center().border_b(1).border_color(c.line)
      .child(button(c, "gh-copy-url", "Copiar URL", { small: true, tip: this.url || "Copia la URL", onClick: (_e, cx) => this.copy("url", cx) }))
      .child(button(c, "gh-copy-num", "Copiar número", { small: true, tip: `Copia ${this.number}`, onClick: (_e, cx) => this.copy("number", cx) }))
      .child(div().flex_1().min_w(0))
      .child(this.toast ? chip(c, this.toast, { variant: "ok", mono: false }) : div().flex_none().text_size(12).text_color(c.faint).child("Solo lectura"));
    const body = [];
    if (this.error) body.push(div().id("gh-error").flex_none().text_size(12).line_height("17px").text_color(c.warn).child(this.error));
    if (this.text === null) body.push(div().id("gh-wait").flex_none().text_size(12).text_color(c.muted).child("Leyendo de GitHub…"));
    else {
      const lines = this.text.split("\n");
      const cut = lines.findIndex((l) => l.trim() === "");
      const headLines = cut > 0 ? lines.slice(0, cut) : [];
      const rest = cut > 0 ? lines.slice(cut + 1) : lines;
      const line = (t, k, color, bold) => div().id(`gh-l-${k}`).w_full().min_w(0).font_family(c.mono).text_size(12).line_height("17px").text_color(color).when(bold, (e) => e.font_weight(600)).child(t === "" ? " " : t);
      if (headLines.length) body.push(v_flex().id("gh-top").flex_none().w_full().min_w(0).px(10).py(8).rounded(0).border(1).border_color(c.lineStrong).bg(c.card)
        .children(headLines.map((t, k) => line(t, `h${k}`, k === 0 ? c.text : c.muted, k === 0))));
      body.push(v_flex().id("gh-text").flex_none().w_full().min_w(0).children(rest.map((t, k) => line(t, k, c.text, false))));
    }
    const list = v_flex().id("gh-body").flex_1().min_h(0).p(12).gap(10).bg(c.canvas ?? c.card).overflow_y_scrollbar().track_scroll(this.scroll).children(body);
    return v_flex().id("gh-root").size_full().min_h(0).font_family(c.sans).text_color(c.text).child(head).child(tools).child(list);
  }
}

export const openGhWindow = (gh) => openOverlay(ghWindowSpec(gh));
