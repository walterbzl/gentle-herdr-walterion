// metricas/bloque.js: the «Métricas» section at the end of the Trabajo tab (RB-13b / S6). Chosen over the Proyecto tab because that tab is
// pinned to Stack · Skills · Dependencias (flujo/tests/proyecto) and because Trabajo is already the tab about the session's work: the section
// is folded by default, reads nothing until it is opened, and shows the project's tasks one by one (single-terminal work: no comparison of
// modes) and «Copiar comando del informe». The samples are read from the Herdr home (flujo/metricas/datos/<project identity>.jsonl, never from
// the project) with the same aggregation as the report (resumen.js); the full report is `node flujo/metricas/informe.mjs --root <root>`.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome } from "herdr";
import { slugOf } from "../project.js";
import { button, table } from "../ui/kit.js";
import { hostIo, datosDir } from "./capturar.js";
import { readSamples, dataFileOf, MAX_READ_FILES } from "./muestras.js";
import { resumenVista } from "./resumen.js";

const REFRESH_AFTER_MS = 120000; // an open section reads the samples again after this long (they grow while you work)
const COPIED_MS = 1500;
const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

export class MetricasBlock {
  constructor() {
    this.open = (() => { try { return localStorage.getItem("metricasOpen") === "1"; } catch { return false; } })();
    this.root = "";
    this.gen = 0; // bumped when the project changes: an answer for another project is dropped
    this.st = null; // { loading, at, view, descartadas } | { loading, at, error }
    this.copied = false;
  }

  // Called from the tab's render: a different project starts clean; an open section loads once and again after a while.
  sync(cx, root) {
    if (root !== this.root) { this.root = root; this.gen++; this.st = null; }
    if (!this.open || !root) return;
    if (!this.st) { this.load(cx, true); return; }
    if (this.st.at && !this.st.loading && Date.now() - this.st.at > REFRESH_AFTER_MS) this.load(cx, true);
  }

  toggle(cx) {
    this.open = !this.open;
    try { localStorage.setItem("metricasOpen", this.open ? "1" : "0"); } catch { /* not kept */ }
    if (this.open && this.root && !this.st) this.load(cx, true); // read only once it is opened
    cx.notify();
  }

  // `quiet`: called while drawing, where cx.notify() is not allowed; the load notifies when it ends.
  load(cx, quiet = false) {
    const gen = this.gen;
    const root = this.root;
    if (!root) return;
    const base = fwd(appHome());
    this.st = { ...(this.st ?? {}), loading: true, at: Date.now() };
    if (!quiet) cx.notify();
    cx.spawn(async (cx) => {
      let st;
      try {
        const r = await readSamples(hostIo, dataFileOf(slugOf(root), datosDir(base)), { maxFiles: MAX_READ_FILES });
        st = { loading: false, at: Date.now(), descartadas: r.descartadas, view: resumenVista(r.samples, { informe: `${base}/flujo/metricas/informe.mjs`, root }) };
      } catch (e) { st = { loading: false, at: Date.now(), error: String(e?.message ?? e) }; }
      if (gen !== this.gen) return;
      this.st = st;
      cx.notify();
    });
  }

  // The one line of the section's header (beside the title).
  summary() {
    return this.st?.view?.resumen ?? "";
  }

  copy(cx) {
    const v = this.st?.view;
    if (!v) return;
    cx.write_to_clipboard(v.comando);
    this.copied = true;
    cx.notify();
    cx.timer.after(COPIED_MS, (cx2) => { this.copied = false; cx2.notify(); });
  }

  note(c, text, tone) {
    return div().flex_none().min_w(0).py(4).text_size(12).line_height("18px").text_color(tone ? c[tone] : c.muted).child(text);
  }

  // The body of the open section: the tasks (newest first) and the command of the full report.
  body(c) {
    const s = this.st;
    if (!this.root) return this.note(c, "Sin proyecto: enfoca una terminal de la carpeta del proyecto.");
    if (!s || (s.loading && !s.view)) return this.note(c, "Leyendo las muestras…");
    if (s.error) return this.note(c, s.error, "err");
    const v = s.view;
    if (v.vacio) return this.note(c, "Aún no hay muestras de este proyecto. Se registran solas mientras trabajas en una sesión de Gentle Shell (al cambiar de tarea o de estado, y cada minuto si algo cambia).");
    if (!v.filas.length) return this.note(c, "Hay muestras pero ninguna tarea en progreso todavía: una tarea aparece cuando la lista de tareas de la sesión tiene un T# en curso.");
    const num = (text, tone) => ({ text: String(text), mono: true, color: tone ?? c.text });
    const cols = [{ label: "Tarea" }, { label: "Tiempo", w: 58, align: "right" }, { label: "Costo", w: 52, align: "right" }, { label: "Esperas", w: 62, align: "right" }, { label: "Interv.", w: 58, align: "right" }];
    const rows = v.filas.map((f) => ({ id: `pm-${f.key}`, cells: [
      { text: f.label, mono: true, color: f.estado === "hecha" ? c.text : c.muted, tip: `${f.key} · ${f.estado}; tiempo = de la primera muestra al fin; esperas = minutos bloqueada o esperando; interv. = permisos y preguntas` },
      num(f.estado === "hecha" ? f.tiempo : "abierta", f.estado === "hecha" ? c.text : c.faint), num(f.costo), num(f.esperas), num(f.intervenciones),
    ] }));
    return v_flex().flex_none().min_w(0).gap(6)
      .child(table(c, "pm-table", cols, rows, { px: 0 }))
      .when(v.tareas > v.filas.length, (el) => el.child(this.note(c, `Se muestran las ${v.filas.length} más recientes de ${v.tareas}; el informe las lista todas.`)))
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(button(c, "pm-copy", this.copied ? "✓ Copiado" : "Copiar comando del informe", { small: true, tip: v.comando, onClick: (_e, cx2) => this.copy(cx2) }))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(c.faint).child(`${v.muestras} muestras · solo local, nunca se exporta${s.descartadas ? ` · ${s.descartadas} líneas descartadas` : ""}`)));
  }
}
