// trabajo/ui.js: the small drawing pieces the Workers and Todos tabs share (gentle-unico T10c / S14): tone colours, chips, tags, notes, the folded
// section head, the tab shell (header row, scroll, footer) and the copy-to-clipboard toast. The same pieces as trabajo-tab.js draws with (that file
// keeps its own copy until part A drops it). No data here: the tabs hand in what to draw.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ICON, SYM, PAD_X, S, chip, note, section, header, shell, tint } from "../ui/kit.js";
import { TOAST_MS } from "../tokens.js"; // T35: the two toast durations

export { ICON, SYM };

export class PanelUi {
  tone(c, kind) {
    return { done: c.ok, ok: c.ok, active: c.accent, running: c.accent, blocked: c.warn, warn: c.warn, pending: c.muted, queued: c.muted, muted: c.muted, failed: c.err, fail: c.err, err: c.err, info: c.faint, work: c.accent, waiting: c.warn }[kind] ?? c.muted;
  }

  copy(text, what = "Copiado") {
    return (_e, cx2) => { cx2.write_to_clipboard(text); this.toast = what; cx2.notify(); cx2.timer.after(TOAST_MS.short, (cx3) => { this.toast = ""; cx3.notify(); }); };
  }

  // A small mono chip (T# / branch / stage): `tone` is a token name ("accent" for the crimson one) or null for neutral. The kit's 1px rounded-full chip.
  chipTag(c, text, { tone = null, tip = null, id = null, onClick = null } = {}) {
    const variant = !tone ? "neutral" : tone === "accentSoft" || tone === "accent" ? "accent" : tone === "quiet" ? "quiet" : tone === "ok" || tone === "warn" || tone === "err" || tone === "info" ? tone : "neutral";
    return chip(c, text, { variant, tip, id, onClick });
  }

  // A pressable filter chip (Pendientes 5 · En curso 2 · Terminadas 52): rounded-full, the active one has the crimson border.
  chip(c, id, label, { on = false, onClick = null, tip = null } = {}) {
    let el = h_flex().id(id).flex_none().h(S.btnH).px(S.btnPx).items_center().rounded(0).border(1).whitespace_nowrap().text_size(13)
      .border_color(on ? c.accent : c.lineStrong).text_color(on ? c.text : c.muted).when(on, (e) => e.bg(tint(c.accent, "1f")));
    if (tip) el = el.tooltip(tip);
    if (onClick) el = el.cursor_pointer().hover((s) => s.text_color(c.text).border_color(c.accent)).on_click(onClick);
    return el.child(label);
  }

  note(c, text) {
    return note(c, text);
  }

  chev(c, open) {
    return svg(ICON(open ? "chev-d" : "chev-r")).size(12).flex_none().text_color(c.muted);
  }

  // The head of a section: chevron, UPPERCASE letter-spaced title, rounded count pill and a right-hand summary; a click folds / unfolds.
  sectionHead(c, id, title, { open, count = null, summary = "", onToggle }) {
    return section(c, `${id}-h`, title, { open, count, onToggle, right: summary || null });
  }

  // The tab header: `<Tab> · <project>` and the bordered ↻ button on the right.
  header(c, id, title, { tip = "Volver a leer", onRefresh, extra = null }) {
    return header(c, id, title, { tip, onRefresh, extra });
  }

  toastRow(c) {
    return this.toast ? div().flex_none().mx(PAD_X).mb(8).px(12).py(8).rounded(0).border(1).border_color(c.accent).bg(c.raised).text_size(13).text_color(c.text).child(this.toast) : null;
  }

  // The shell of a tab: header, a scroll with the body, optional footer rows.
  shell(c, id, head, body, foot) {
    return shell(c, id, head, body, [this.toastRow(c), ...(foot ?? [])]);
  }
}
