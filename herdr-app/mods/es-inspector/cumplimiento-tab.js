// es-inspector/cumplimiento-tab.js: the `Cumplimiento OpenSpec` tab of the inspector (flujo-agentes S40 / T45; the block
// used to be the 4th one of the Proyecto tab, S27 / C33). For the project of the active tab (C30, `Sin proyecto`
// otherwise) it shows the OpenSpec / OKF levels reached, every missing item with the exact action text (a click copies
// it), the OKF level when `okfRoot` is set in flujo/flujo.json, and the `ⓘ Origen de los datos` note. Warn only: it
// never creates a file and never runs anything. The pure check is ./proyecto/cumplimiento.js (tests: flujo/tests/proyecto).
// It reuses the project resolution of ProyectoTab (the Proyecto tab, same C30 rules and publishers) and reads nothing
// until this tab shows; there is no timer (it loads when the project changes, with the ↻ button and when it shows
// again after 2 minutes).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { appHome } from "herdr";
import { ProyectoTab } from "./proyecto-tab.js";
import { btn, TOAST_MS } from "./tokens.js";
import { checkCumplimiento, okfRootOf, CONFIG_FILE, levelLabel, MAX_LEVEL } from "./proyecto/cumplimiento.js";
import { nivelBadge } from "./proyecto/vista.js";
import { CUMPLIMIENTO_NOTA } from "./proyecto/nota.js";

export const CUMPLIMIENTO_TITLE = "Cumplimiento OpenSpec";
const SLOW_MS = 120000; // T47 (S42): the check is re-run this often, only while the tab is shown

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";

const checkIo = {
  exists: (p) => fs.exists(p),
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  readdir: async (p) => (await fs.readdir(p)).map(String),
};

export class CumplimientoTab extends ProyectoTab {
  // T47 (S42): main.js calls sync() on every render (mount, project change: the badge is always current) and sets `shown`;
  // the age-based refresh only applies while the tab shows. `arm` is the slow timer for a tab that stays shown without renders.
  freshMark() { return this.shown ? this.st.cumpl : null; }

  arm(cx, showing) {
    if (this.armed || !showing()) return;
    this.armed = true;
    try {
      cx.timer.after(SLOW_MS, (cx2) => {
        this.armed = false;
        if (!showing()) return;
        if (this.root && !this.st.cumpl?.loading) this.refreshSlow(cx2);
        this.arm(cx2, showing);
      });
    } catch { this.armed = false; }
  }

  // The only load of this tab (the Auditor, its subclass, adds its own).
  loadAll(cx) { this.loadCumpl(cx); }

  // What the slow timer re-runs while the tab shows.
  refreshSlow(cx) { this.loadCumpl(cx); }

  // Commands from the inspector (main.js): `cumplimiento-refresh`.
  command(name, cx) {
    if (name === "refresh" && this.root) { this.gen++; this.st = {}; this.loadAll(cx); cx.notify(); }
  }

  // The tab strip's badge: `Nivel –` while no level is reached, else `Nivel 0` .. `Nivel 2` (empty until the first check).
  count() {
    if (!this.root) return ["", null];
    const r = this.st.cumpl?.data;
    if (!r) return ["", null];
    return [nivelBadge(r), r.level >= (r.maxLevel ?? MAX_LEVEL) ? "ok" : "warn"];
  }

  loadCumpl(cx) {
    const gen = this.gen;
    const root = this.root;
    this.st.cumpl = { ...(this.st.cumpl ?? {}), loading: true };
    cx.spawn(async (cx) => {
      let st;
      try { st = { loading: false, at: Date.now(), data: await checkCumplimiento({ root, okfRoot: okfRootOf(await fs.readFile(`${fwd(appHome())}/${CONFIG_FILE}`, "utf8").catch(() => "")), io: checkIo }) }; } catch (e) { st = { loading: false, at: Date.now(), error: String(e?.message ?? e) }; }
      if (gen !== this.gen) return;
      this.st.cumpl = st;
      cx.notify();
    });
  }

  body(c) {
    const s = this.st.cumpl;
    if (!s || (s.loading && !s.data)) return this.note(c, "Revisando…");
    if (s.error) return this.note(c, s.error, "err");
    const r = s.data;
    const tone = r.level >= (r.maxLevel ?? MAX_LEVEL) ? c.ok : r.level < 0 ? c.err : c.warn;
    const copy = (text) => (_e, cx2) => { cx2.write_to_clipboard(text); this.toast = "Acción copiada"; cx2.notify(); cx2.timer.after(TOAST_MS.short, (cx3) => { this.toast = ""; cx3.notify(); }); };
    return v_flex().flex_none().min_w(0).gap(6)
      .child(h_flex().flex_none().gap(8).items_center()
        .child(div().flex_none().px(8).py(2).rounded(0).border(1).border_color(tone).font_weight(600).text_size(12).text_color(tone).child(levelLabel(r.level, r.maxLevel)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(c.muted).child(r.missing.length ? `${r.missing.length} por completar` : "cumple todo")))
      .children(r.levels.map((l) => v_flex().id(`pl-${l.level}`).flex_none().min_w(0).gap(2)
        .child(h_flex().flex_none().gap(6).items_center()
          .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(10.5).text_color(l.ok ? c.ok : c.warn).child(l.ok ? "✓" : "✕"))
          .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(12).text_color(c.text).child(`Nivel ${l.level} · ${l.title}`)))
        .children(l.items.filter((i) => !i.ok || l.items.length > 1).map((i) => v_flex().id(`pli-${l.level}-${i.id}`).flex_none().min_w(0).pl(16).gap(1)
          .child(h_flex().flex_none().min_w(0).gap(6).items_center().text_size(12)
            .child(div().flex_none().font_family(c.mono).text_size(10.5).text_color(i.ok ? c.ok : i.unknown ? c.faint : c.warn).child(i.ok ? "✓" : "✕"))
            .child(div().flex_1().min_w(0).truncate().text_color(i.ok ? c.muted : c.text).child(i.label)))
          .when(Boolean(i.action), (el) => el.child(div().id(`pla-${l.level}-${i.id}`).min_w(0).pl(16).font_family(c.mono).text_size(10.5).line_height("15px").text_color(c.muted).cursor_pointer()
            .hover((s2) => s2.text_color(c.accentSoft)).tooltip("Clic para copiar").on_click(copy(i.action)).child(`→ ${i.action}`)))))))
      .child(div().flex_none().text_size(10.5).text_color(c.faint).child(this.toast || "Solo avisa: no crea nada en el proyecto."));
  }

  // The tab's whole panel (it lays out its own scrolling).
  panel(c, _cx) {
    const s = this.st.cumpl;
    const head = h_flex().flex_none().mb(4).items_center().justify_between().text_size(13).line_height("19.5px").font_weight(600).text_color(c.text)
      .child(div().min_w(0).truncate().tooltip(this.root || "")
        .child(this.root ? `${CUMPLIMIENTO_TITLE} · ${leafOf(this.root)}` : CUMPLIMIENTO_TITLE))
      .when(Boolean(this.root), (el) => el.child(btn(c, "cu-all", "↻ Revisar", { onClick: (_e, cx2) => { this.gen++; this.st = {}; this.loadAll(cx2); } }).px(8).py(2).tooltip("Vuelve a revisar el proyecto")));
    const origin = this.originBlock(c, CUMPLIMIENTO_NOTA, "origen-cumplimiento");
    if (!this.root) {
      return v_flex().id("cumplimiento-panel").flex_1().min_h(0).p(14).gap(6).child(head).child(origin)
        .child(this.note(c, this.pending ? "Detectando el proyecto…" : "Sin proyecto. Enfoca una terminal de la carpeta del proyecto para ver si cumple el estándar OpenSpec."));
    }
    return v_flex().id("cumplimiento-panel").flex_1().min_h(0).p(10).gap(6)
      .child(head)
      .child(origin)
      .child(v_flex().id("cumplimiento-scroll").flex_1().min_h(0).gap(8).overflow_y_scrollbar()
        .child(this.body(c))
        .child(div().flex_none().text_size(10.5).text_color(c.faint).child(s?.at ? `revisado ${new Date(s.at).toTimeString().slice(0, 8)}` : "")));
  }
}
