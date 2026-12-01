// es-inspector/juntos.js: «Ver juntos» of the Servidores tab (gentle-unico L45 / B): the BE and FE server terminals side by side in ONE floating window, the same live
// terminal Herdr's own peek («Ver») shows. The host has one `terminal.peek` at a time, so this opens a keyed window (openOverlay kind "window") whose layout is a row
// of two columns: each is a 30 px label bar (this mod, props.juntos: the role, the URL, ✕ on the right one) over a `{ terminal: address }` block. A terminal keeps its
// presses (selecting text), so the bars are what you drag the window by; Esc goes to the terminals, so ✕ closes it. The window closes itself when a terminal ends.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props } from "herdr";
import * as host from "herdr"; // closeOverlay is read off the namespace (a host without it only loses the ✕)
import { tokens } from "./tokens.js";
import { chip, statusDot, button } from "./ui/kit.js";

export const JUNTOS_KEY = "es-juntos";
const BAR_H = 34;

// The overlay spec for two servers [{ address, label, url?, tone? }, { ... }]; the second one's bar carries the ✕. Pure (tests check it).
export function juntosSpec(a, b) {
  const col = (s, close) => ({
    type: "column",
    children: [
      { type: "block", size: { px: BAR_H }, window_drag: true, content: { mod: "es-inspector", props: { juntos: { label: s.label, url: s.url ?? "", tone: s.tone ?? "ok", close } } } },
      { type: "block", content: { terminal: s.address } },
    ],
  });
  return { kind: "window", key: JUNTOS_KEY, width: 0.92, height: 0.78, layout: { type: "row", divider: { width: 1, color: "border" }, children: [col(a, false), col(b, true)] } };
}

// The label bar of one half (what es-inspector renders when props.juntos is set).
export class JuntosBar {
  constructor(spec) {
    this.label = spec?.label ?? "";
    this.url = spec?.url ?? "";
    this.tone = spec?.tone ?? "ok";
    this.close = Boolean(spec?.close);
  }

  render(_cx) {
    const c = tokens();
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex().id("juntos-bar").size_full().px(14).gap(10).items_center().bg(c.chrome).font_family(c.sans).text_color(c.text)
      .child(statusDot(c, this.tone))
      .child(div().flex_none().font_weight(600).text_size(13).line_height("19.5px").child(this.label))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.muted).child(this.url))
      .when(this.close, (el) => el.child(div().flex_none().on_mouse_down("left", stop)
        .child(button(c, "juntos-close", "✕", { small: true, tip: "Cerrar las dos terminales", onClick: () => { try { host.closeOverlay(props().overlay); } catch { /* already closed */ } } }))));
  }
}
