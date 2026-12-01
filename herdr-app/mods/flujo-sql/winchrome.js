// winchrome.js: the look of a Herdr terminal peek window, for the tool windows (SQL, API, Skills): a floating window with
// the terminal's background, a thin title bar (small icon + the name in 13 px semibold, `↗ keep` and `✕` on the right, a
// 1px bottom border) and the content in the terminal's monospace font and colours. Opened with openOverlay({ kind: "window" });
// the host draws the 1px border, the rounded corners and the shadow around it, so this adds no other chrome.
// CANONICAL COPY: flujo-sql, flujo-api, flujo-skills and flujo-logs (T36) carry a byte-identical copy (a mod cannot import outside its folder).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, props, openOverlay } from "herdr";
import * as host from "herdr"; // closeOverlay is read off the namespace (a host without it only loses the ✕)

// Whether this view runs inside an overlay window (the host puts the overlay id in props()).
export function windowed() {
  try { return Boolean(props()?.overlay); } catch { return false; }
}

// The overlay spec of a tool window (what `↗ keep` re-opens, and what es-tabs opens): one window per mod and project (same key = same window).
// es-tabs/main.js builds the same key (toolWindowKey), so a second press replaces the open window in place.
export const toolWindowKey = (mod, root) => `${mod}-${String(root ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "proyecto"}`;
export const toolWindowSpec = (mod, root, width = 1180, height = 760) => ({ mod, kind: "window", key: toolWindowKey(mod, root), width, height, props: root ? { root } : {} });

export function closeWindow() {
  try { host.closeOverlay?.(props()?.overlay); } catch { /* already closed */ }
}

// The terminal's colours: the theme's own background / foreground, the bar one step lighter, the border as the host's.
export function termLook(c) {
  const t = theme() ?? {};
  return { bg: t.background ?? c.card, bar: t.surface ?? c.surface, fg: t.foreground ?? c.text, line: t.border ?? c.line, muted: t.muted ?? c.muted, font: c.mono };
}

// The window's root: title bar + body. `spec` is the overlay spec the `↗ keep` button re-opens with keep: true (same key = same window).
// o: { id, icon, title, spec, body, tip?, afterKeep? } (afterKeep, T36: runs after `↗ keep` re-opened the spec, e.g. an unkeyed window closing itself)
export function windowFrame(c, o) {
  const k = termLook(c);
  const btn = (id, label, onClick, tip) => div().id(id).flex_none().px(8).py(2).rounded(0).cursor_pointer().text_size(12).line_height("18px").text_color(k.muted)
    .hover((s) => s.bg(c.hover).text_color(k.fg)).tooltip(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(); }).child(label);
  const keep = () => { try { if (o.spec) { openOverlay({ ...o.spec, keep: true }); o.afterKeep?.(); } } catch { /* not available */ } };
  const bar = h_flex().id(`${o.id}-bar`).flex_none().h(34).px(12).gap(8).items_center().bg(k.bar).border_b(1).border_color(k.line)
    .child(svg(o.icon).size(14).flex_none().text_color(k.fg))
    .child(div().flex_1().min_w(0).truncate().font_family(k.font).font_weight(600).text_size(13).line_height("19px").text_color(k.fg).tooltip(o.tip ?? o.title).child(o.title))
    .child(btn(`${o.id}-keep`, "↗ keep", keep, "Conservar esta ventana (se reabre al iniciar)"))
    .child(btn(`${o.id}-close`, "✕", closeWindow, "Cerrar"));
  const root = v_flex().id(o.id).size_full().min_h(0).bg(k.bg).font_family(k.font).text_color(k.fg).child(bar).child(o.body);
  return root;
}
