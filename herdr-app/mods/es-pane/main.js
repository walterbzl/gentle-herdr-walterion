// es-pane: the Terminal view's header (herdr/layouts/gentle-shell.json, the `main` child of
// the `views` stack). Cloned from Herdr 0.1.15's `pane` header (mod.clone semantics: props
// { pane, terminal } from the app, click focuses the pane, the hover buttons split, zoom and close
// it) and restyled as the chat header's first row (design/herdr-desktop/01-inspector.html .seg,
// l.96-99, and the artboard's open question "Chat button in the pane header"): the session's name,
// its folder and state, and the same Chat | Terminal switch with Terminal active, so the way back
// to the chat is always on screen (⌘J too).

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, home } from "herdr";
import { tokens, state, sessionTitle, kindBadge } from "./tokens.js";
import { FeedSource, SESSION_KINDS, machineOf } from "./snapshot.js";
import { modLabel } from "./labels.js";

const ICON = (name) => `mods/es-pane/icons/${name}.svg`;
// The layout's view stack and its chat child (herdr/layouts/gentle-shell.json).
const STACK = "views";
const CHAT = "chat";
const KIND = { blocked: ["need", "Te necesita"], working: ["work", "Trabajando"], done: ["done", "Listo"] };

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class GentlePane extends View {
  init(_props, cx) {
    this.hovered = false;
    this.source = new FeedSource();
    this.source.start(cx);
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(c, id, icon, command, args, tip) {
    return div().id(id).p(3).rounded(0).text_color(c.faint).tooltip(tip)
      .hover((s) => s.bg(c.selected).text_color(c.text))
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(ICON(icon)).size(14));
  }

  // .seg: the chat header's Chat | Terminal switch, Terminal active here. On a narrow card
  // (`compact`) the segments keep their icons and say their words in tooltips.
  viewSwitch(c, compact) {
    const seg = (id, icon, label, active, onClick) => h_flex().id(id).items_center().gap(6).px(compact ? 6 : 9).py(2).rounded(0)
      .border(1).border_color(active ? c.lineStrong : "#00000000").when(active, (el) => el.bg(c.selected))
      .text_size(12).text_color(active ? c.text : c.muted).cursor_pointer().hover((st) => st.text_color(c.text))
      .when(Boolean(onClick), (el) => el.on_click(onClick))
      .child(svg(ICON(icon)).size(13).flex_none()).when(!compact, (el) => el.child(label));
    return h_flex().flex_none().ml_auto().p(2).gap(2).border(1).border_color(c.lineStrong).rounded(0)
      .child(seg("sw-chat", "chat", "Chat", false, (_e, cx) => { cx.stop_propagation(); run("layout.select", { stack: STACK, child: CHAT }); })
        .tooltip("Mostrar el chat (⌘J)"))
      .child(seg("sw-term", "term", "Terminal", true, null).tooltip("La TUI real de Gentle Shell"));
  }

  render() {
    const c = tokens();
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    // The Gentle Shell session this terminal runs, for its name (snapshot.js allSessions).
    const session = p.terminal ? this.source.sessions().find((s) => s.terminal?.address === p.terminal) ?? null : null;
    const feed = session?.feed ?? null;
    // S14: a Gentle Shell terminal on another machine has no snapshot here; its badge names the machine.
    const remote = session && machineOf(p.terminal);
    // C36 item 7: a mod pane (API, SQL, Logs, Notas, Servidor) shows its Spanish label, never the mod id; terminals unchanged.
    const name = modLabel(p.terminal ? null : p.mod) || feed?.identity?.sessionName || sessionTitle(p.title) || ((p.program?.agent || p.program?.shell) && p.program.name) || p.program?.name || "shell";
    const [kind, word] = KIND[p.status] ?? [null, null];
    const compact = Number.isFinite(this.w) && this.w < 420;
    return h_flex().id(`pane-head-${pane}`).size_full().px(14).gap(10).items_center()
      .on_size_change((size, cx) => { if (Math.abs((this.w ?? 0) - size.width) >= 1) { this.w = size.width; cx.notify(); } })
      .bg(c.chrome).border_b(1).border_color(c.line).font_family(c.sans).text_size(12).text_color(c.muted)
      // T27 (S27): the kit has no group hover, so the buttons still need a redraw; only when the hover state really changes.
      .on_hover((hovered, cx) => { if (this.hovered !== hovered) { this.hovered = hovered; cx.notify(); } })
      .on_click(() => run("pane.focus", { pane }))
      // The name gives way first on a narrow card: the switch always stays whole.
      .child(div().min_w(56).flex_shrink_1().max_w(320).truncate().text_size(13).font_weight(600).text_color(c.text).child(name))
      // A Gentle Shell terminal of this window: the Herdr kind badge, as in the chat header.
      .when(Boolean(feed), (el) => el.child(kindBadge(c, SESSION_KINDS.herdr, "es-pane")))
      .when(Boolean(remote), (el) => el.child(kindBadge(c, SESSION_KINDS.remote, "es-pane", remote)))
      .child(div().flex_1().min_w(0).flex_shrink_1().truncate().child(folder(p.cwd)))
      .when(Boolean(kind), (el) => el.child(state(c, kind, word)))
      .when(this.hovered, (el) => el
        .child(this.button(c, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }, "Dividir a la derecha"))
        .child(this.button(c, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }, "Dividir hacia abajo"))
        .child(this.button(c, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }, p.zoomed ? "Restaurar tamaño" : "Ampliar"))
        .child(this.button(c, `ph-x-${pane}`, "close", "pane.close", { pane }, "Cerrar")))
      ; // herdr-funky-es: terminal only, no Chat | Terminal switch
  }
}
