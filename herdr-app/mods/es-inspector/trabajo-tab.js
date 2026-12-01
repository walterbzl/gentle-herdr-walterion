// es-inspector/trabajo-tab.js: the Trabajo, Tareas and Cumplimiento tabs of the inspector for ONE Gentle Shell session (gentle-unico T3 + T4 + T6 / S4, S6, S7,
// S10, S12; the design is 04-arbol-panel-gentle, simplified). Single session: no roles, no chip row and no mailbox.
//   Trabajo        one node = the focused session: header (ODD phase, current task doc#T#, model / profile), its live subagents (tool, time, Detener)
//                  and jobs as children, and the blocks ACTIVIDAD · TODOS · AGENTS · CHANGES · STATS (each folds), then the folded MÉTRICAS section.
//                  ACTIVIDAD is the latest tool calls of the session, read from the session's own pi file (trabajo/actividad.js says why: the desktop
//                  feed carries no tool arguments).
//   Tareas         every ODD document (odd/tasks/*.md) of the project's repos with its Specs and Tasks, plus the live to-dos of the session and its
//                  subagents mapped to their T#; filters Todas · Pendientes · En curso · Terminadas; each task with its owner and a compliance badge
//                  that opens Cumplimiento focused on the folders it touches (trabajo/pendientes.js, trabajo/repos.js).
//   Cumplimiento   per repo and per component folder: OpenSpec (Codely layout), ODD health, the minimum tests (1 use case, 2 repository, 3 API),
//                  Vitest checks, the Gentle Shell standard and the organisation's local rule pack; each failing item shows the exact action and a click
//                  copies it; every component has «Auditar pruebas» (copies `Usa la skill auditar-pruebas sobre <path>`; see auditarPrompt).
// Read-only: the tabs never change anything in a project. The data model is in ./trabajo/*.js and ./auditor/*.js (pure; tests:
// flujo/tests/trabajo); this file loads the files and draws. It reads files under the project's repos, the Herdr home and, for ACTIVIDAD, the session
// file under the session's agent dir (the tail only, `tail -c`).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { appHome, exec } from "herdr";
import { CumplimientoTab } from "./cumplimiento-tab.js";
import { btn, stateDot, ago, agentRole, TOAST_MS } from "./tokens.js";
import { NO_TAB_SESSION } from "./snapshot.js";
import { slugOf } from "./project.js";
import { CUMPLIMIENTO_NOTA } from "./proyecto/nota.js";
import { levelLabel, checkCumplimiento, okfRootOf, CONFIG_FILE } from "./proyecto/cumplimiento.js";
import { detectStack } from "./proyecto/stack.js";
import { resolveProyecto, buildProyecto } from "./proyecto/modelo.js";
import { createScanCache } from "./proyecto/manifests.js";
import { summarizeDocs, oddItems } from "./auditor/odd.js";
import { parseRulePack, evaluateRules, RULES_FILE } from "./auditor/rules.js";
import { gentleItems, rddItems, PIN_FILE } from "./auditor/gentle.js";
import { verdict, badge, openspecItems, dedupe } from "./auditor/verdict.js";
import { scanComponent, componentItems, auditarPrompt } from "./auditor/pruebas.js";
import { GLYPH } from "./trabajo/model.js";
import { BLOCKS, sessionModel, foldNew, foldToggle, foldAll, foldAny } from "./trabajo/sesion.js";
import { parseEntries, activityList } from "./trabajo/actividad.js";
import { buildTareas, openCount, activeDoc, FILTERS } from "./trabajo/pendientes.js";
import { buildCumplimiento, badgeFor, touchedComps } from "./trabajo/repos.js";
import { MetricasBlock } from "./metricas/bloque.js"; // RB-13b (S6): the folded «Métricas» section at the end of Trabajo

const ICON = (name) => `mods/es-inspector/icons/${name}.svg`;
export const TRABAJO_TABS = ["trabajo", "tareas", "cumplimiento"];
export const WORK_NOTA = [
  ...CUMPLIMIENTO_NOTA,
  "Trabajo muestra lo que la instantánea de escritorio de la sesión publica (tareas, subagentes, cambios, estadísticas, fase ODD); lo que no publica sale como «—». La actividad sale del archivo de sesión de Gentle Shell (solo lee su final).",
  "Tareas y Cumplimiento leen odd/tasks/*.md, AGENTS.md, .pi/gentle-ai/profile.json, la estructura de openspec/ y los archivos de prueba de cada carpeta del proyecto.",
  `Las reglas de tu organización solo se leen de ${RULES_FILE}, un archivo local de la carpeta de Herdr que nunca se publica ni se exporta.`,
];

const MAX_DOCS = 24; // odd documents read per repo
const MAX_DOC_CHARS = 300000;
const ACT_MIN_MS = 3000; // the session file is read at most this often while Trabajo shows
const TAIL_BYTES = 262144; // the end of the session file is all the list needs
const MAX_SESSION_DIRS = 80; // folders of <agentDir>/sessions looked at when the session's own is not where pi puts it
const SYM = "Segoe UI Symbol"; // the glyphs ✓ ◐ ⊘ ○ └ (the design's --sym)

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const readText = async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } };
const io = { exists: (p) => fs.exists(p), readText, readdir: async (p) => (await fs.readdir(p)).map(String) };
const treeIo = {
  list: async (p) => (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() })),
  readText,
  stat: async (p) => { try { const s = await fs.stat(p); return { mtimeMs: s.mtimeMs ?? s.mtime?.getTime?.() ?? null }; } catch { return null; } },
};
const scanCache = createScanCache(); // the manifest walks (mtime fingerprint, manifests.js)
const SAFE_SESSION = /^[A-Za-z0-9_-]{1,128}$/;

export class TrabajoTab extends CumplimientoTab {
  constructor() {
    super();
    this.model = null; // { all, verdict, report, repos, sesion }: set by update() on every render
    this.session = null; // the focused session's feed
    this.fold = foldNew();
    this.filter = "all"; // Tareas: all | pending | active | done
    this.focus = null; // Cumplimiento focused on { keys: Set(component key), label }: set by the badge of a task
    this.okOpen = new Set(); // compliance groups whose `N cumplen` list is open
    this.highlight = null; // the T# the to-do tag of Trabajo jumped to
    this.act = null; // the session file's state: { key, file, lines, state, at, loading, mark }
    this.metricas = new MetricasBlock(); // RB-13b: the per-task metrics of the project; folded by default, reads nothing until it is opened
  }

  // The project of the shown tab (ProyectoTab.sync); the Métricas section follows it (a new project starts clean; an open section loads).
  sync(cx) {
    super.sync(cx);
    this.metricas.sync(cx, this.root);
  }

  // The load that ProyectoTab.sync / the slow timer / ↻ run: the whole project (repos, ODD documents, components and their tests).
  freshMark() { return this.shown ? this.st.proj : null; }

  loadAll(cx) { this.loadProject(cx); }

  refreshSlow(cx) { if (!this.st.proj?.loading) this.loadProject(cx); }

  command(name, cx) {
    if (name === "refresh" && this.root) { scanCache.clear(); this.gen++; this.st = {}; this.loadAll(cx); cx.notify(); }
  }

  // ---- loads ----

  // The project (proyecto/modelo.js): its repos and the components of each (a folder with its own manifest), then per repo the ODD documents,
  // AGENTS.md, the profile pin, the OpenSpec check and the local rule pack, then per component its test files. The repos show as soon as they
  // are read (Tareas); the components' tests fill in after (`scanning`).
  loadProject(cx) {
    const gen = this.gen;
    const root = fwd(this.root);
    if (!root) return;
    this.st.proj = { ...(this.st.proj ?? {}), loading: true, at: Date.now() };
    cx.spawn(async (cx) => {
      let st;
      try {
        const grupo = await resolveProyecto({ root, io: treeIo, slugOf });
        const stacks = await Promise.all(grupo.repos.filter((r) => r.exists).map(async (r) => {
          try { return { root: r.root, stack: await detectStack(r.root, treeIo, () => Date.now(), { cache: scanCache }) }; } catch (e) { return { root: r.root, error: String(e?.message ?? e) }; }
        }));
        const proyecto = buildProyecto(grupo, stacks);
        const okfRoot = okfRootOf((await readText(`${fwd(appHome())}/${CONFIG_FILE}`)) ?? "");
        const rules = await this.loadRules();
        const repos = [];
        for (const r of proyecto.repos) {
          const repo = { name: r.name, root: fwd(r.root), error: r.error, ...(await this.readRepo(fwd(r.root), okfRoot)), rules: rules.state === "ok" ? { state: "ok", pack: rules.pack, items: await evaluateRules(rules.pack, { root: fwd(r.root), io }) } : rules };
          repo.comps = r.components.map((c) => ({ key: c.key, label: c.label, dir: c.dir, tree: c.tree, role: c.role, headline: c.headline, eco: c.manifests[0]?.eco ?? "npm", path: fwd(c.dir ? `${repo.root}/${c.dir}` : repo.root), items: [], scan: null, scanning: true }));
          repos.push(repo);
        }
        st = { loading: false, at: Date.now(), data: { nombre: proyecto.nombre, shape: proyecto.shape, warnings: proyecto.warnings, repos } };
      } catch (e) { st = { loading: false, at: Date.now(), error: String(e?.message ?? e) }; }
      if (gen !== this.gen) return;
      this.st.proj = st;
      cx.notify();
      if (st.data) await this.loadTests(cx, gen, st.data.repos);
    });
  }

  // ODD documents, AGENTS.md, the pin and the OpenSpec check of one repo (read-only, bounded).
  async readRepo(root, okfRoot) {
    let names = [];
    try { names = (await fs.readdir(`${root}/odd/tasks`)).map(String).filter((n) => /\.md$/i.test(n)).sort().slice(0, MAX_DOCS); } catch { names = []; }
    const docs = [];
    for (const name of names) {
      const file = `${root}/odd/tasks/${name}`;
      const text = await readText(file);
      if (text === null) continue;
      let mtime = 0;
      try { const s = await fs.stat(file); mtime = s.mtimeMs ?? s.mtime?.getTime?.() ?? 0; } catch { mtime = 0; }
      docs.push({ file: name, text: text.slice(0, MAX_DOC_CHARS), mtime });
    }
    let cumpl = null;
    try { cumpl = await checkCumplimiento({ root, okfRoot, io }); } catch { cumpl = null; }
    return { docs: summarizeDocs(docs), files: { agents: await readText(`${root}/AGENTS.md`), pin: await readText(`${root}/${PIN_FILE}`) }, cumpl };
  }

  // The test files of every component, one at a time (the walk is bounded: auditor/pruebas.js).
  async loadTests(cx, gen, repos) {
    for (const repo of repos) {
      for (const comp of repo.comps) {
        if (gen !== this.gen) return;
        try {
          const others = repo.comps.filter((o) => o !== comp && o.path.startsWith(`${comp.path}/`)).map((o) => o.path);
          comp.scan = await scanComponent({ root: comp.path, io: treeIo, exclude: others });
          comp.items = componentItems({ key: comp.key, label: comp.label, role: comp.role, eco: comp.eco, scan: comp.scan });
        } catch (e) { comp.items = [{ key: `${comp.key}:error`, group: "Pruebas mínimas", status: "warn", label: `no se pudieron leer las pruebas (${String(e?.message ?? e)})`, action: null }]; }
        comp.scanning = false;
        this.rev = (this.rev ?? 0) + 1; // T34: the components changed in place: the cached model is rebuilt (update)
        if (gen === this.gen) cx.notify();
      }
    }
  }

  // The local rule pack: { state: "none" } without the file, { state: "error", error } when it is broken, else { state: "ok", pack }.
  async loadRules() {
    const text = await readText(`${fwd(appHome())}/${RULES_FILE}`);
    if (text === null) return { state: "none" };
    const pack = parseRulePack(text);
    return pack.ok ? { state: "ok", pack } : { state: "error", error: pack.error };
  }

  // ---- the activity of the session (ACTIVIDAD) ----

  // Called from render while Trabajo shows (main.js `this.work.syncActivity(cx)`): the tail of the session file is read at most every ACT_MIN_MS,
  // and again while the session works. Nothing is read without a session id and an agent dir.
  syncActivity(cx) {
    const feed = this.session;
    const id = feed?.identity;
    if (!id || !SAFE_SESSION.test(String(id.sessionId ?? "")) || typeof id.agentDir !== "string" || !id.agentDir) { this.act = null; return; }
    const key = `${fwd(id.agentDir)}|${id.sessionId}`;
    if (this.act?.key !== key) this.act = { key, file: null, lines: null, state: "", at: 0, loading: false, mark: null, timer: false };
    const a = this.act;
    const mark = feed.updatedAt ?? null;
    const working = feed.activity?.state === "working" || feed.activity?.state === "waiting";
    if (a.loading || Date.now() - a.at < ACT_MIN_MS) return;
    if (a.at && !working && a.mark === mark) return;
    a.loading = true;
    const cwd = id.realCwd || id.cwd || feed.project?.cwd || "";
    cx.spawn(async (cx) => {
      let lines = null;
      let state = "";
      try {
        a.file ??= await this.locateSession(fwd(id.agentDir), id.sessionId, cwd);
        if (!a.file) state = "none";
        else {
          const text = await this.tail(a.file);
          lines = text === null ? null : activityList(parseEntries(text), { cwd });
          if (text === null) state = "none";
        }
      } catch { lines = null; state = "none"; }
      if (this.act !== a) return;
      a.lines = lines;
      a.state = state;
      a.at = Date.now();
      a.mark = mark;
      a.loading = false;
      cx.notify();
      if (working && !a.timer) {
        a.timer = true;
        try { cx.timer.after(ACT_MIN_MS, (cx2) => { a.timer = false; cx2.notify(); }); } catch { a.timer = false; }
      }
    });
  }


  // <agentDir>/sessions/--<cwd>--/<time>_<sessionId>.jsonl (docs/session-format.md): pi's own folder name first, else a bounded look at the others.
  async locateSession(agentDir, sessionId, cwd) {
    const base = `${agentDir}/sessions`;
    const suffix = `_${sessionId}.jsonl`;
    const own = `--${fwd(cwd).replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
    const inDir = async (dir) => { try { return (await fs.readdir(`${base}/${dir}`)).map(String).find((n) => n.endsWith(suffix)) ?? null; } catch { return null; } };
    const hit = cwd ? await inDir(own) : null;
    if (hit) return `${base}/${own}/${hit}`;
    let dirs = [];
    try { dirs = (await fs.readdir(base)).map(String).filter((n) => n !== own).slice(0, MAX_SESSION_DIRS); } catch { return null; }
    for (const d of dirs) { const f = await inDir(d); if (f) return `${base}/${d}/${f}`; }
    return null;
  }

  // The end of a session file: `tail -c` (the file is read whole by the host otherwise), whole as the fallback; the cut first line is dropped.
  async tail(file) {
    let text = null;
    let cut = false;
    try {
      const r = await exec("tail", ["-c", String(TAIL_BYTES), file], { timeout: 8000 });
      if (r && r.code === 0 && typeof r.stdout === "string") { text = r.stdout; cut = text.length >= TAIL_BYTES - 64; }
    } catch { text = null; }
    if (text === null) {
      const whole = await readText(file);
      if (whole === null) return null;
      cut = whole.length > TAIL_BYTES;
      text = cut ? whole.slice(-TAIL_BYTES) : whole;
    }
    if (cut) { const nl = text.indexOf("\n"); text = nl >= 0 ? text.slice(nl + 1) : ""; }
    return text;
  }

  // ---- the model (pure over what was loaded) ----

  // session: the focused feed; rdd: { effective } | null. Called from every render (cheap, no I/O: the heavy parts were computed when loaded).
  // T34 (S31): cached: the model is rebuilt only when the session (its id and updatedAt), the RDD state, the loaded project or its tests changed.
  update({ session = null, rdd = null } = {}) {
    this.session = session;
    const data = this.st.proj?.data ?? null;
    const memo = `${session?.identity?.sessionId ?? ""}@${session?.updatedAt ?? ""}|${session ? 1 : 0}|${this.rev ?? 0}`;
    if (this.model && this.memo && this.memo.key === memo && this.memo.rdd === rdd && this.memo.data === data) return this.model;
    this.memo = { key: memo, rdd, data };
    const sesionItems = [
      ...gentleItems({ members: session ? [{ short: null, feed: session }] : [], files: null }).filter((i) => i.key !== "gentle:sesion" || !session),
      ...rddItems({ members: session ? [{ short: null, feed: session }] : [], rdd }),
    ];
    const repos = (data?.repos ?? []).map((r) => {
      const rules = r.rules;
      const own = [];
      if (rules?.state === "error") own.push({ key: "reglas:paquete", group: "Reglas de la organización", label: `${RULES_FILE} no es válido (${rules.error})`, status: "warn", action: `corrige ${RULES_FILE}: ${rules.error}` });
      if (rules?.state === "ok" && rules.pack.skipped.length) {
        const first = rules.pack.skipped[0];
        own.push({ key: "reglas:ignoradas", group: rules.pack.name, label: `${rules.pack.skipped.length} reglas del paquete local ignoradas (${rules.pack.skipped.map((s) => s.id).slice(0, 4).join(", ")})`, status: "warn", action: `corrige en ${RULES_FILE} la regla «${first.id}»: ${first.why}` });
      }
      const items = dedupe([
        ...gentleItems({ members: [], files: r.files }).filter((i) => i.key !== "gentle:sesion"), // first: AGENTS.md is drawn under the Gentle Shell standard
        ...openspecItems(r.cumpl),
        ...oddItems(r.docs),
        ...(rules?.state === "ok" ? rules.items : []),
        ...own,
      ]);
      return { name: r.name, root: r.root, items, comps: r.comps, docs: r.docs, pack: { state: rules?.state ?? "none", name: rules?.pack?.name ?? "" }, levels: { openspec: r.cumpl ? levelLabel(r.cumpl.level, r.cumpl.maxLevel) : "", odd: r.docs.length ? `${r.docs.length} documentos` : "" } };
    });
    const report = buildCumplimiento({ sesion: sesionItems, repos });
    const all = [...sesionItems, ...repos.flatMap((r, i) => [...r.items, ...r.comps.flatMap((c) => c.items)].map((x) => ({ ...x, key: `r${i}:${x.key}` })))];
    this.model = { all: dedupe(all), verdict: verdict(all), report, repos, sesionItems, loaded: Boolean(data) };
    return this.model;
  }

  // The strip's neutral counters: open tasks of the active documents, what does not comply.
  badges() {
    const m = this.model;
    const v = m ? badge(m.verdict) : ["", null];
    const open = m ? openCount(m.repos) : 0;
    return { trabajo: ["", null], tareas: [open ? String(open) : "", null], cumplimiento: v };
  }

  // ---- drawing: shared pieces ----

  copy(text, what = "Acción copiada") {
    return (_e, cx2) => { cx2.write_to_clipboard(text); this.toast = what; cx2.notify(); cx2.timer.after(TOAST_MS.short, (cx3) => { this.toast = ""; cx3.notify(); }); };
  }

  tone(c, kind) {
    return { done: c.ok, ok: c.ok, active: c.accent, blocked: c.warn, warn: c.warn, pending: c.muted, muted: c.muted, failed: c.err, fail: c.err, err: c.err, info: c.faint, work: c.info, need: c.warn, idle: c.muted }[kind] ?? c.muted;
  }

  // A glyph cell (14 px, centred), in the symbol font.
  glyph(c, text, kind, id) {
    return div().when(Boolean(id), (el) => el.id(id)).w(14).flex_none().text_center().font_family(SYM).font_weight(600).text_size(12).line_height("20px").text_color(this.tone(c, kind)).child(text);
  }

  // Text and numbers in one line: segments { t, mono?, muted?, warn? } (sans for words, mono for numbers, ids and models).
  segs(c, list, size = 12.5) {
    return h_flex().min_w(0).items_baseline().whitespace_nowrap().text_size(size).line_height("20px")
      .children(list.map((s) => div().flex_none().text_color(s.warn ? c.warn : s.muted ? c.muted : c.text).when(Boolean(s.mono), (el) => el.font_family(c.mono).text_size(size - 1)).child(s.t)));
  }

  // The copy icon button of a row.
  copyBtn(c, id, text, tip) {
    return div().id(id).w(22).h(22).flex_none().flex().items_center().justify_center().rounded(0).cursor_pointer()
      .hover((s) => s.bg(c.raised)).tooltip(tip ?? `Copiar: ${text}`).on_click(this.copy(text))
      .child(svg(ICON("copy")).size(13).flex_none().text_color(c.muted));
  }

  // One line of a block: current marker gutter (the single accent mark), glyph, content, optional tail.
  line(c, id, { glyph, gkind, current = false, content, tail = null, onClick = null, tip = null }) {
    let el = h_flex().id(id).w_full().min_w(0).min_h(22).gap(8).items_start().pl(6).rounded(0)
      .child(div().w(2).flex_none().self_stretch().my(3).rounded(0).when(current, (e) => e.bg(c.accent)))
      .child(glyph === null ? div().w(14).flex_none() : this.glyph(c, glyph, gkind))
      .child(div().flex_1().min_w(0).child(content))
      .when(Boolean(tail), (e) => e.child(tail));
    if (tip) el = el.tooltip(tip);
    if (onClick) el = el.cursor_pointer().hover((s) => s.bg(c.surface)).on_click(onClick);
    return el;
  }

  mono(c, text, tone, size = 11.5) {
    return div().flex_none().font_family(c.mono).text_size(size).line_height("20px").whitespace_nowrap().text_color(tone ?? c.muted).child(text);
  }

  // A chip (filters): `on` marks a pressed one.
  chip(c, id, label, { on = false, onClick = null, mono = false, tip = null } = {}) {
    let el = h_flex().id(id).flex_none().h(24).px(9).items_center().rounded(0).border(1).whitespace_nowrap().text_size(12)
      .border_color(on ? c.lineStrong : c.line).text_color(on ? c.text : c.muted).when(on, (e) => e.bg(c.selected)).when(mono, (e) => e.font_family(c.mono));
    if (tip) el = el.tooltip(tip);
    if (onClick) el = el.cursor_pointer().hover((s) => s.text_color(c.text).border_color(c.lineStrong)).on_click(onClick);
    return el.child(label);
  }

  tag(c, text) {
    return div().flex_none().h(18).px(6).flex().items_center().rounded(0).border(1).border_color(c.line).font_family(c.mono).font_weight(600).text_size(10.5).text_color(c.muted).child(text);
  }

  note(c, text) {
    return div().flex_none().min_w(0).px(16).py(10).text_size(12.5).line_height("19px").text_color(c.muted).child(text);
  }

  toastRow(c) {
    return this.toast ? div().flex_none().mx(12).mb(8).px(12).py(6).rounded(0).border(1).border_color(c.lineStrong).bg(c.raised).text_size(12).text_color(c.text).child(this.toast) : null;
  }

  // The shell of a tab: header row(s), a scroll, an optional footer; the strip is drawn by the inspector.
  shell(c, id, head, body, foot) {
    return v_flex().id(id).flex_1().min_h(0)
      .children(head.filter(Boolean))
      .child(v_flex().id(`${id}-scroll`).flex_1().min_h(0).overflow_y_scrollbar().children(body.filter(Boolean)))
      .children([this.toastRow(c), ...(foot ?? [])].filter(Boolean));
  }

  chev(c, open) {
    return svg(ICON(open ? "chev-d" : "chev-r")).size(12).flex_none().text_color(c.muted);
  }

  // ---- Trabajo ----

  // The data of the node for the shown tab (pure, see trabajo/sesion.js).
  node(view) {
    const info = (id) => {
      const e = view.live?.byId?.get(id);
      return e ? { label: e.meta?.label ?? "", since: e.meta?.since ?? 0, tool: e.view?.tool ?? null } : null;
    };
    const docs = this.model?.repos?.[0]?.docs ?? [];
    return sessionModel({ feed: view.feed ?? this.session, info, actividad: this.act?.lines ?? null, actividadState: this.act?.state ?? "", docFile: activeDoc(docs)?.file ?? "", now: Date.now() });
  }

  blockView(c, view, node, b) {
    const open = this.fold.open.has(b.id);
    const head = h_flex().id(`tb-h-${b.id}`).w_full().min_w(0).h(24).px(4).gap(6).items_center().rounded(0).cursor_pointer()
      .hover((s) => s.bg(c.surface)).on_click((_e, cx) => { this.fold = foldToggle(this.fold, b.id); cx.notify(); })
      .child(this.chev(c, open))
      .child(div().flex_none().font_weight(600).text_size(10.5).line_height("14px").text_color(c.muted).child(b.title))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(b.warn ? c.warn : c.muted).child(b.summary));
    const body = open ? v_flex().min_w(0).pt(4).pl(8).pr(2).children(this.blockBody(c, view, node, b)) : null;
    return v_flex().id(`tb-${b.id}`).flex_none().min_w(0).mt(8).child(head).when(Boolean(body), (el) => el.child(body));
  }

  blockBody(c, view, node, b) {
    const k = (s) => `tb-${b.id}-${s}`;
    if (b.id === "actividad") {
      if (!b.present) return [this.note(c, b.summary === "—" ? "—" : "No se encontró el archivo de sesión de Gentle Shell: la actividad no está disponible.")];
      if (!b.lines.length) return [this.note(c, "Sin llamadas a herramientas todavía")];
      const now = Date.now();
      return b.lines.map((l, n) => this.line(c, k(`l-${n}`), {
        glyph: l.state === "running" ? GLYPH.active : l.state === "error" ? GLYPH.failed : "·", gkind: l.state === "running" ? "active" : l.state === "error" ? "failed" : "muted", current: n === 0 && l.state === "running", tip: l.text,
        content: div().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("20px").text_color(l.state === "ok" ? c.muted : c.text).child(l.text),
        tail: l.at ? this.mono(c, ago(l.at, now), c.faint, 10.5) : null,
      }));
    }
    if (b.id === "todos") {
      if (!b.present) return [this.note(c, "—")];
      const rows = [this.line(c, k("done"), { glyph: GLYPH.done, gkind: "done", content: this.segs(c, [{ t: String(b.done), mono: true, muted: true }, { t: " done", muted: true }]) })];
      b.items.forEach((i, n) => {
        const tag = i.ref ? div().id(k(`go-${n}`)).flex_none().px(2).rounded(0).cursor_pointer().hover((s) => s.bg(c.raised)).tooltip(`Ver ${i.ref} en Tareas`)
          .on_click((_e, cx) => { this.highlight = i.ref; view.select("tareas", cx); })
          .child(div().font_family(c.mono).text_size(11).line_height("20px").text_color(c.muted).child(i.ref)) : null;
        rows.push(this.line(c, k(`i-${n}`), { glyph: i.glyph, gkind: i.kind, current: i.current, tip: i.title, tail: tag,
          content: div().min_w(0).text_size(12.5).line_height("20px").text_color(c.text).child(i.title) }));
        if (i.reason) rows.push(h_flex().id(k(`r-${n}`)).w_full().min_w(0).gap(8).pl(16).child(this.glyph(c, "└", "muted")).child(div().flex_1().min_w(0).text_size(12).line_height("18px").text_color(c.muted).child(i.reason)));
      });
      if (b.truncated) rows.push(this.note(c, "Mostrando las primeras tareas"));
      return rows;
    }
    if (b.id === "agents") {
      if (!b.present) return [this.note(c, "—")];
      if (!b.rows.length) return [this.note(c, node.kids.some((x) => x.type === "agent") ? "Los subagentes en curso están en el árbol" : "Sin subagentes terminados")];
      const out = b.rows.map((r, n) => this.line(c, k(`a-${n}`), { glyph: r.glyph, gkind: r.kind, tip: r.label,
        content: div().min_w(0).text_size(12.5).line_height("20px").text_color(c.muted).truncate().child(r.label),
        tail: this.mono(c, [r.role, r.tokens, r.time].filter((x) => x !== "—").join(" ")) }));
      if (b.more) out.push(this.note(c, `…y ${b.more} más`));
      return out;
    }
    if (b.id === "changes") {
      if (!b.present) return [this.note(c, "—")];
      const out = b.files.map((f, n) => this.line(c, k(`f-${n}`), {
        glyph: f.letter, gkind: f.kind, tip: `${f.path} · abre el visor de diferencias`, onClick: (_e, cx) => view.openDiff(f.path, cx, node.root),
        content: div().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("20px").text_color(c.text).child(f.name),
        tail: h_flex().flex_none().gap(6).font_family(c.mono).text_size(11).line_height("20px")
          .when(f.added !== null, (el) => el.child(div().text_color(c.ok).child(`+${f.added}`)))
          .when(f.deleted !== null, (el) => el.child(div().text_color(c.muted).child(`−${f.deleted}`))),
      }));
      if (b.truncated) out.push(this.note(c, "Mostrando los primeros archivos"));
      out.push(this.line(c, k("diff"), { glyph: null, onClick: (_e, cx) => view.openDiff(null, cx, node.root), tip: "Abre el visor de diferencias",
        content: div().text_size(12).line_height("20px").text_color(c.muted).child(b.files.length ? "Abrir visor de diferencias" : "Árbol de trabajo limpio") }));
      return out;
    }
    // stats
    const out = [];
    b.rows.forEach((r, n) => {
      out.push(h_flex().id(k(`s-${r.key}`)).w_full().min_w(0).min_h(20).gap(8).items_baseline().pl(8)
        .child(div().w(62).flex_none().text_size(12.5).line_height("20px").text_color(c.muted).child(r.key))
        .child(div().flex_1().min_w(0).child(this.segs(c, r.segs)))
        .when(Boolean(r.action), (el) => el.child(this.copyBtn(c, k(`cp-${n}`), r.action, `Copiar la acción: ${r.action}`))));
      if (r.sub) out.push(h_flex().w_full().min_w(0).pl(78).child(this.segs(c, r.sub, 12)));
    });
    return out;
  }

  // The header of the session node: status dot, name, muted model, status word; under it the ODD phase, the current task and the profile.
  nodeHead(c, view, m) {
    const head = h_flex().id("tn-head").w_full().min_w(0).h(28).px(6).gap(8).items_center()
      .child(stateDot(c, m.status.kind))
      .child(div().min_w(0).truncate().font_weight(600).text_size(13).line_height("20px").text_color(c.text).child(m.name))
      .child(div().min_w(0).truncate().font_family(c.mono).text_size(11).line_height("20px").text_color(c.muted).child(m.model))
      .child(div().flex_1().min_w(8))
      .child(div().flex_none().text_size(12).text_color(c.muted).child(m.status.word));
    const meta = h_flex().id("tn-meta").w_full().min_w(0).pl(22).pr(6).gap(8).items_center().flex_wrap().text_size(12.5).line_height("20px")
      .child(h_flex().gap(5).items_baseline().child(div().text_size(10.5).font_weight(600).text_color(c.muted).child("FASE")).child(div().text_color(m.phase ? c.text : c.muted).child(m.phase?.label ?? "—")))
      .child(h_flex().gap(5).items_baseline().min_w(0)
        .child(div().text_size(10.5).font_weight(600).text_color(c.muted).child("TAREA"))
        .child(m.task ? div().id("tn-task").flex_none().font_family(c.mono).font_weight(600).text_size(12).text_color(c.accentSoft).cursor_pointer().tooltip("Ver la tarea en Tareas").on_click((_e, cx) => { this.highlight = m.task.ref; view.select("tareas", cx); }).child(m.task.text) : div().text_color(c.muted).child("—"))
        .when(Boolean(m.task?.title), (el) => el.child(div().min_w(0).max_w(260).truncate().text_color(c.text).child(m.task.title))))
      .when(Boolean(m.profile), (el) => el.child(h_flex().gap(5).items_baseline().child(div().text_size(10.5).font_weight(600).text_color(c.muted).child("PERFIL")).child(div().font_family(c.mono).text_size(12).text_color(c.muted).child(m.profile))));
    return v_flex().min_w(0).child(head).child(meta);
  }

  // A child of the node: its own guide segment (the elbow at the header), the row, and for a live one the tool and Detener.
  kidRow(c, view, m, kid, n, last) {
    const stopping = view.busy === (kid.type === "job" ? `job-${kid.id}` : `agent-${kid.id}`);
    const stop = kid.stoppable ? btn(c, `tk-stop-${n}`, stopping ? "Deteniendo…" : "Detener", {
      danger: true,
      onClick: (_e, cx) => (kid.type === "job" ? view.owner(`job-${kid.id}`, "cancel_job", { id: kid.id }, cx, m.feed) : view.owner(`agent-${kid.id}`, "cancel_subagent", { id: kid.id }, cx, m.feed)),
    }).px(7).py(0).text_size(12).tooltip(kid.type === "job" ? "Detener este trabajo en segundo plano" : "Detener este subagente") : null;
    const body = v_flex().min_w(0).child(h_flex().id(`tk-${n}`).w_full().min_w(0).h(26).gap(8).items_center()
      .child(this.glyph(c, kid.glyph, kid.kind))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).line_height("20px").text_color(c.text).tooltip(kid.label).child(kid.label))
      .child(this.mono(c, [kid.role, kid.time].filter((x) => x && x !== "—").join(" ")))
      .when(Boolean(stop), (el) => el.child(stop)))
      .when(Boolean(kid.tool), (el) => el.child(h_flex().w_full().min_w(0).pl(22).child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).line_height("18px").text_color(c.muted).child(kid.tool))));
    return h_flex().min_w(0).items_stretch().pt(4)
      .child(div().relative().w(14).flex_none()
        .child(div().absolute().left(0).top(0).w(1).bg(c.lineStrong).when(last, (el) => el.h(14)).when(!last, (el) => el.bottom(0)))
        .child(div().absolute().left(0).top(14).w(12).h(1).bg(c.lineStrong)))
      .child(div().flex_1().min_w(0).child(body));
  }

  trabajoPanel(c, view) {
    const m = this.node(view);
    const any = foldAny(this.fold);
    const fold = div().id("tb-fold").w(28).h(28).flex_none().flex().items_center().justify_center().rounded(0).cursor_pointer().hover((s) => s.bg(c.surface))
      .tooltip(any ? "Plegar todos los bloques" : "Mostrar ACTIVIDAD y TODOS").on_click((_e, cx) => { this.fold = foldAll(this.fold); cx.notify(); })
      .child(svg(ICON(any ? "fold" : "unfold")).size(15).flex_none().text_color(c.muted));
    const head = h_flex().id("tb-bar").flex_none().h(40).pl(16).pr(8).gap(8).items_center().border_b(1).border_color(c.line)
      .child(div().flex_1().font_weight(600).text_size(10.5).text_color(c.muted).child("TRABAJO"))
      .child(fold);
    let body;
    if (m.kind === "empty") body = [this.note(c, NO_TAB_SESSION), this.note(c, "Enfoca una pestaña que ejecute gentle-shell para ver su trabajo.")];
    else body = [v_flex().min_w(0).px(12).pt(8).pb(12)
      .child(this.nodeHead(c, view, m))
      .when(m.kids.length > 0, (el) => el.child(v_flex().min_w(0).ml(10).children(m.kids.map((k, i) => this.kidRow(c, view, m, k, i, i === m.kids.length - 1)))))
      .child(v_flex().min_w(0).mt(6).ml(10).pl(14).border_l(1).border_color(c.lineStrong).children(BLOCKS.map((id) => this.blockView(c, view, m, m.blocks.find((b) => b.id === id)))))];
    body = [...body, this.metricasSection(c)];
    const legend = h_flex().flex_none().gap(12).px(16).py(8).flex_wrap().border_t(1).border_color(c.line).text_size(12).line_height("16px").text_color(c.muted)
      .children([["done", "hecho"], ["active", "en curso"], ["blocked", "bloqueado"], ["pending", "pendiente"]].map(([k, w]) => h_flex().gap(4)
        .child(div().font_family(SYM).font_weight(600).text_color(this.tone(c, k)).child(GLYPH[k])).child(div().child(w))));
    return this.shell(c, "trabajo-panel", [head], body, [legend]);
  }

  // RB-13b (S6): the end of the Trabajo scroll: a folded «MÉTRICAS» section (title, one-line summary, ↻ when open) over metricas/bloque.js.
  metricasSection(c) {
    const m = this.metricas;
    const head = h_flex().id("tb-m-h").w_full().min_w(0).h(24).px(4).gap(6).items_center().rounded(0).cursor_pointer()
      .hover((s) => s.bg(c.surface)).on_click((_e, cx) => m.toggle(cx))
      .child(this.chev(c, m.open))
      .child(div().flex_none().font_weight(600).text_size(10.5).line_height("14px").text_color(c.muted).child("MÉTRICAS"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(c.muted).child(m.summary()))
      .when(m.open, (el) => el.child(div().id("tb-m-r").flex_none().px(5).rounded(0).text_color(c.muted).cursor_pointer().hover((s) => s.text_color(c.accentSoft).bg(c.card))
        .tooltip("Vuelve a leer las muestras de este proyecto").on_click((_e, cx) => { cx.stop_propagation(); m.load(cx); }).child("↻")));
    return v_flex().id("tb-m").flex_none().min_w(0).mx(12).mt(8).pt(8).pb(16).border_t(1).border_color(c.line)
      .child(head)
      .when(m.open, (el) => el.child(v_flex().min_w(0).pt(4).pl(8).pr(2).child(m.body(c))));
  }

  // ---- Tareas ----

  // The agents the Tareas model maps through their launch prompts: the live subagents of the session (live.js keeps the launch record).
  liveAgents(view) {
    const items = (view.feed ?? this.session)?.agents?.items ?? [];
    return items.filter((a) => a.state === "queued" || a.state === "running" || a.state === "waiting").map((a) => {
      const e = view.live?.byId?.get(a.id);
      return { id: a.id, role: agentRole(a.name), label: e?.meta?.label ?? "", prompt: e?.meta?.full ?? "", state: a.state };
    });
  }

  // The changed files of the session as absolute paths (feed.changes: relative to its worktree root).
  changedFiles(feed) {
    const root = fwd(feed?.changes?.worktrees?.[0]?.root ?? "");
    return (feed?.changes?.files ?? []).map((f) => (root ? `${root}/${fwd(f.path)}` : fwd(f.path)));
  }

  // The compliance badge of a task row: { fail, warn, ok, level, keys } from the components it touches, or null (nothing known).
  taskBadge(row) {
    const m = this.model;
    if (!m) return null;
    const keys = touchedComps(row.touch, m.repos.map((r) => ({ root: r.root, comps: r.comps })));
    return badgeFor(m.report, keys);
  }

  // Opens Cumplimiento focused on the components a task touches.
  openCompliance(view, row, badge, cx) {
    const names = badge.keys.map((k) => this.model.repos.flatMap((r) => r.comps).find((x) => x.key === k)?.label || "(raíz)");
    this.focus = { keys: new Set(badge.keys), label: `${row.id} · ${names.join(", ")}` };
    view.select("cumplimiento", cx);
  }

  tareasPanel(c, view) {
    const m = this.model;
    const feed = view.feed ?? this.session;
    const repos = (m?.repos ?? []).map((r) => ({ name: r.name, root: r.root, docs: r.docs }));
    const r = buildTareas({ repos, session: feed ? { name: "sesión", feed } : null, agents: this.liveAgents(view), changed: this.changedFiles(feed), filter: this.filter });
    if (!this.root) return this.shell(c, "tareas-panel", [], [this.note(c, this.pending ? "Detectando el proyecto…" : "Sin proyecto. Enfoca una terminal de la carpeta del proyecto para ver sus tareas ODD.")]);
    const label = { all: r.counts.all, pending: r.counts.pending, active: r.counts.active, done: r.counts.done };
    const bar = h_flex().id("ta-bar").flex_none().px(12).pt(8).pb(8).gap(6).items_center().flex_wrap()
      .children(FILTERS.map(([id, name]) => this.chip(c, `ta-f-${id}`, `${name} ${label[id]}`, { on: this.filter === id, onClick: (_e, cx) => { this.filter = id; cx.notify(); } })));
    const count = div().flex_none().px(12).py(5).border_b(1).border_color(c.line).text_size(12).text_color(c.muted)
      .child(m?.loaded ? `${r.shown} de ${r.counts.all} tareas · ${r.docCount} documentos ODD${repos.length > 1 ? ` · ${repos.length} repos` : ""}` : "Leyendo los documentos ODD…");
    const body = [];
    for (const d of r.docs) {
      const cv = d.specs.uncovered.length
        ? h_flex().gap(4).text_size(11).line_height("16px").text_color(c.muted).child(div().font_family(c.mono).child(`specs ${d.specs.covered}/${d.specs.total} ·`)).child(div().text_color(c.warn).font_weight(600).child(`${d.specs.uncovered.slice(0, 6).join(", ")} sin tarea`))
        : div().font_family(c.mono).text_size(11).line_height("16px").text_color(c.muted).child(`specs ${d.specs.covered}/${d.specs.total} ✓`);
      body.push(v_flex().id(`ta-d-${d.repoRoot}-${d.file}`).flex_none().min_w(0).px(12).py(6).gap(2).bg(c.chrome).border_b(1).border_color(c.line)
        .child(h_flex().min_w(0).gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12).text_color(c.text).tooltip(`${d.repoRoot}/odd/tasks/${d.file}`).child(repos.length > 1 ? `${d.repo} · ${d.file}` : d.file))
          .child(this.tag(c, d.phase)))
        .child(cv));
      for (const t of d.rows) body.push(this.taskRow(c, view, d, t));
    }
    if (r.loose.length) {
      body.push(v_flex().id("ta-d-loose").flex_none().min_w(0).px(12).py(6).bg(c.chrome).border_b(1).border_color(c.line)
        .child(div().font_weight(600).text_size(12).text_color(c.text).child("Sesión · to-dos sin T#")));
      r.loose.forEach((t, n) => body.push(h_flex().id(`ta-l-${n}`).flex_none().min_w(0).px(12).py(6).gap(7).items_baseline().border_b(1).border_color(c.line)
        .child(this.glyph(c, t.glyph, t.state))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).line_height("20px").text_color(c.text).tooltip(t.title).child(t.title))
        .child(this.tag(c, t.owner))));
    }
    if (m?.loaded && !r.shown) body.push(v_flex().flex_none().py(22).px(16).items_center().gap(3)
      .child(div().font_weight(600).text_color(c.text).child(r.docCount ? "Sin tareas para este filtro" : "Sin documentos ODD"))
      .child(div().text_size(12.5).text_color(c.muted).child(r.docCount ? "Cambia el filtro: Todas muestra también las terminadas." : "Crea odd/tasks/<feature>.md con las secciones ## Specs, ## Tasks y ## Log.")));
    return this.shell(c, "tareas-panel", [bar, count], body);
  }

  taskRow(c, view, d, t) {
    const hl = this.highlight === t.id && d.active;
    const badge = this.taskBadge(t);
    const l1 = h_flex().min_w(0).gap(7).items_baseline()
      .child(this.glyph(c, t.glyph, t.state))
      .child(div().w(34).flex_none().font_family(c.mono).font_weight(600).text_size(12).line_height("20px").text_color(c.accentSoft).child(t.id))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).line_height("20px").text_color(t.state === "done" ? c.muted : c.text).tooltip(t.title).child(t.title))
      .child(this.tag(c, t.owner ?? "—"))
      .when(Boolean(badge), (el) => el.child(this.complianceBadge(c, `ta-b-${d.file}-${t.id}`, badge, (_e, cx) => this.openCompliance(view, t, badge, cx))));
    const stateWord = { done: "hecha", active: "en curso", blocked: "bloqueada", pending: "en cola" }[t.state];
    const l2 = h_flex().min_w(0).pl(55).gap(8).items_baseline().flex_wrap().font_family(c.mono).text_size(11).line_height("18px").text_color(c.muted)
      .child(div().child(`[${t.specs.join(",")}]`))
      .child(div().text_color(this.tone(c, t.state)).child(stateWord))
      .child(t.commit
        ? (t.commit.hash
          ? div().id(`ta-c-${d.file}-${t.id}`).cursor_pointer().text_color(c.text).hover((s) => s.text_color(c.accentSoft)).tooltip("Copiar el hash").on_click(this.copy(t.commit.hash, "Hash copiado")).child(`⎇ ${t.commit.hash}`)
          : div().child(`⎇ ${t.commit.text}`))
        : div().child("⎇ sin commit"))
      .when(Boolean(t.why), (el) => el.child(div().font_family(c.sans).text_size(12).text_color(c.warn).child(t.why)));
    const todos = t.todos.map((x, i) => h_flex().id(`ta-t-${d.file}-${t.id}-${i}`).min_w(0).pl(55).gap(8).items_baseline()
      .child(this.glyph(c, x.glyph, x.kind))
      .child(div().flex_1().min_w(0).truncate().text_size(12).line_height("18px").text_color(x.kind === "pending" ? c.muted : c.text).child(x.title))
      .child(this.mono(c, x.who ?? "—", c.muted, 10.5)));
    return v_flex().id(`ta-r-${d.repoRoot}-${d.file}-${t.id}`).flex_none().min_w(0).px(12).py(7).gap(2).border_b(1).border_color(c.line)
      .when(hl, (el) => el.border_l(2).border_color(c.accent))
      .child(l1).child(l2).children(todos);
  }

  // `✕ 2` / `! 1` / `✓`: the worst level of the components a task touches; a click opens Cumplimiento on them.
  complianceBadge(c, id, b, onClick) {
    const kind = b.level === "fail" ? "fail" : b.level === "warn" ? "warn" : "ok";
    const text = b.level === "fail" ? `✕ ${b.fail}` : b.level === "warn" ? `! ${b.warn}` : "✓";
    return div().id(id).flex_none().h(18).px(6).flex().items_center().rounded(0).border(1).border_color(kind === "ok" ? c.line : this.tone(c, kind)).font_family(c.mono).font_weight(600).text_size(10.5)
      .text_color(this.tone(c, kind)).cursor_pointer().hover((s) => s.bg(c.raised)).tooltip("Cumplimiento de las carpetas que toca: clic para verlas").on_click(onClick).child(text);
  }

  // ---- Cumplimiento ----

  // The failing items of a group (each with its exact action: a click copies it) and the `N cumplen` fold.
  itemRows(c, id, bad, good) {
    const open = this.okOpen.has(id);
    const items = bad.map((i) => v_flex().id(`cu-i-${id}-${i.key}`).flex_none().min_w(0).px(12).pt(6).pb(8).gap(5)
      .child(h_flex().min_w(0).gap(8).items_baseline()
        .child(div().w(14).flex_none().text_center().font_family(c.mono).font_weight(700).text_size(12).text_color(this.tone(c, i.status)).child(i.mark))
        .child(div().flex_1().min_w(0).text_size(12.5).line_height("19px").text_color(c.text).child(i.label))
        .when(Boolean(i.owner), (el) => el.child(this.tag(c, i.owner))))
      .when(Boolean(i.action), (el) => el.child(h_flex().min_w(0).pl(22).gap(6).items_start()
        .child(div().id(`cu-a-${id}-${i.key}`).flex_1().min_w(0).px(8).py(5).rounded(0).border(1).border_color(c.line).bg(c.canvas).font_family(c.mono).text_size(12).line_height("16px").text_color(c.text)
          .cursor_pointer().hover((s) => s.border_color(c.lineStrong)).tooltip("Clic para copiar").on_click(this.copy(i.action)).child(i.action))
        .child(btn(c, `cu-cp-${id}-${i.key}`, "Copiar", { onClick: this.copy(i.action) }).px(8).py(3).tooltip("Copia la acción exacta")))));
    const goodRows = good.length
      ? [h_flex().id(`cu-ok-${id}`).w_full().px(12).py(3).gap(8).items_center().cursor_pointer().text_size(12).text_color(c.muted).hover((s) => s.bg(c.surface))
        .on_click((_e, cx) => { if (this.okOpen.has(id)) this.okOpen.delete(id); else this.okOpen.add(id); cx.notify(); })
        .child(div().w(14).flex_none().text_center().font_family(c.mono).font_weight(700).text_color(c.ok).child("✓"))
        .child(div().child(`${good.length} cumplen`)).child(this.chev(c, open)),
        ...(open ? good.map((i) => h_flex().id(`cu-g-${id}-${i.key}`).min_w(0).pl(34).pr(12).py(1).gap(8).text_size(12).line_height("18px").text_color(c.muted).child(div().flex_1().min_w(0).child(i.label))) : [])]
      : [];
    return [...items, ...goodRows];
  }

  countsChips(c, counts, empty) {
    return h_flex().flex_none().gap(6).items_center()
      .when(counts.fail > 0, (el) => el.child(div().px(6).rounded(0).bg(c.raised).font_family(c.mono).font_weight(600).text_size(10.5).text_color(c.err).child(`✕ ${counts.fail}`)))
      .when(counts.warn > 0, (el) => el.child(div().px(6).rounded(0).bg(c.raised).font_family(c.mono).font_weight(600).text_size(10.5).text_color(c.warn).child(`! ${counts.warn}`)))
      .when(!counts.fail && !counts.warn && !empty, (el) => el.child(div().font_family(c.mono).text_size(11).text_color(c.ok).child("✓ al día")));
  }

  // One component of a repo: its header (folder, role, stack, counts, «Auditar pruebas») and its items (minimum tests, Vitest).
  // T6 (S10): «Auditar pruebas» copies the prompt for the skill auditar-pruebas. Herdr has no API that types into a Gentle terminal without
  // sending it (terminal.paste pastes the clipboard into whichever terminal has the focus, which cannot be told from here), so it copies and says so.
  auditarAction(comp) {
    const prompt = auditarPrompt(comp.path);
    return { prompt, onClick: this.copy(prompt, "Prompt copiado: pégalo en la terminal de Gentle Shell (no se escribe solo)") };
  }

  componentView(c, comp) {
    const { prompt, onClick } = this.auditarAction(comp);
    const audit = btn(c, `cu-aud-${comp.key}`, "Auditar pruebas", { onClick })
      .px(8).py(2).text_size(12).tooltip(`Copia «${prompt}» para pegarlo en la terminal de Gentle Shell: no se escribe sola ni se envía`);
    const head = v_flex().id(`cu-ch-${comp.key}`).w_full().min_w(0).px(12).py(7).gap(4).bg(c.surface)
      .child(h_flex().w_full().min_w(0).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(12).text_color(c.text).tooltip(comp.path).child(comp.label))
        .child(this.tag(c, comp.role))
        .when(Boolean(comp.tree), (el) => el.child(this.tag(c, comp.tree.replace(/^wt:/, "worktree "))))
        .child(this.countsChips(c, comp.counts, comp.scanning)))
      .child(h_flex().w_full().min_w(0).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.muted).child(comp.headline || ""))
        .child(audit));
    const body = comp.scanning
      ? [div().px(12).py(6).text_size(12).text_color(c.muted).child("Revisando las pruebas de esta carpeta…")]
      : this.itemRows(c, `comp-${comp.key}`, comp.bad, comp.good);
    return v_flex().id(`cu-c-${comp.key}`).flex_none().min_w(0).border_t(1).border_color(c.line).child(head).children(body);
  }

  cumplimientoPanel(c, view) {
    const m = this.model;
    if (!this.root) return this.shell(c, "cumpl-panel", [], [this.note(c, this.pending ? "Detectando el proyecto…" : "Sin proyecto. Enfoca una terminal de la carpeta del proyecto para auditar OpenSpec, ODD, las pruebas y el estándar Gentle Shell.")]);
    const loading = !m?.loaded && (this.st.proj?.loading ?? true);
    const r = m ? buildCumplimiento({ sesion: m.sesionItems, repos: m.repos, onlyComps: this.focus?.keys ?? null }) : null;
    const counts = r?.counts ?? { fail: 0, warn: 0, ok: 0 };
    const pill = (kind, text, tip) => div().flex_none().px(9).py(4).rounded(0).border(1).font_family(c.mono).font_weight(600).text_size(12).whitespace_nowrap()
      .text_color(this.tone(c, kind)).border_color(kind === "ok" ? c.line : this.tone(c, kind)).tooltip(tip).child(text);
    const verd = h_flex().id("cu-verd").flex_none().px(12).py(10).gap(8).items_center().border_b(1).border_color(c.line)
      .child(pill("fail", `✕ ${counts.fail}`, "Fallan")).child(pill("warn", `! ${counts.warn}`, "Advertencias")).child(pill("ok", `✓ ${counts.ok}`, "Cumplen"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(c.muted).child(this.st.proj?.data?.nombre ?? ""))
      .child(btn(c, "cu-refresh", "↻", { onClick: (_e, cx) => this.command("refresh", cx) }).px(8).py(2).tooltip("Vuelve a revisar el proyecto"));
    const focus = this.focus
      ? h_flex().id("cu-focus").flex_none().px(12).py(6).gap(8).items_center().border_b(1).border_color(c.line).text_size(12).text_color(c.muted)
        .child(div().flex_1().min_w(0).truncate().child(`Filtrado por ${this.focus.label}${r?.hiddenComps ? ` · ${r.hiddenComps} carpetas más ocultas` : ""}`))
        .child(btn(c, "cu-all", "Ver todo", { onClick: (_e, cx) => { this.focus = null; cx.notify(); } }).px(7).py(0))
      : null;
    const body = [];
    if (loading) body.push(this.note(c, "Revisando…"));
    if (this.st.proj?.error) body.push(this.note(c, this.st.proj.error));
    for (const w of this.st.proj?.data?.warnings ?? []) body.push(this.note(c, w));
    if (r && (r.sesion.bad.length || r.sesion.good.length)) {
      body.push(v_flex().id("cu-g-sesion").flex_none().min_w(0).border_b(1).border_color(c.line)
        .child(h_flex().w_full().min_w(0).px(12).py(8).gap(8).items_center()
          .child(div().font_family(c.mono).font_weight(600).text_size(11).text_color(c.muted).child("SESIÓN"))
          .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).child("perfil · permisos · RDD"))
          .child(this.countsChips(c, r.sesion.counts, false)))
        .children(this.itemRows(c, "sesion", r.sesion.bad, r.sesion.good)));
    }
    for (const repo of r?.repos ?? []) {
      const many = r.repos.length > 1 || repo.comps.length > 1;
      body.push(v_flex().id(`cu-r-${repo.root}`).flex_none().min_w(0).border_b(1).border_color(c.line)
        .child(h_flex().w_full().min_w(0).px(12).py(8).gap(8).items_center()
          .child(div().font_family(c.mono).font_weight(600).text_size(11).text_color(c.text).tooltip(repo.root).child(repo.name.toUpperCase()))
          .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(11).text_color(c.muted).child(repo.comps.length ? `${repo.comps.length} ${repo.comps.length === 1 ? "carpeta" : "carpetas"}` : "sin manifiestos"))
          .child(this.countsChips(c, repo.counts, false)))
        .children(repo.groups.flatMap((g) => [
          h_flex().w_full().min_w(0).px(12).py(4).gap(8).items_center().bg(c.surface)
            .child(div().font_family(c.mono).font_weight(600).text_size(10.5).text_color(c.muted).child(g.title.toUpperCase()))
            .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(10.5).text_color(c.muted).child(g.level))
            .child(this.countsChips(c, g.counts, Boolean(g.empty))),
          ...(g.empty ? [div().px(12).py(4).text_size(12).text_color(c.muted).tooltip(`Crea ${RULES_FILE} en la carpeta de Herdr: es local y nunca se publica`).child(g.empty)] : []),
          ...this.itemRows(c, `${repo.root}:${g.id}`, g.bad, g.good),
        ]))
        .children(repo.comps.map((comp) => this.componentView(c, comp)))
        .when(many && !repo.comps.length && !repo.groups.length, (el) => el.child(this.note(c, "Sin chequeos para este repo"))));
    }
    if (m?.loaded && r && !r.repos.length) body.push(v_flex().flex_none().py(22).px(16).items_center().gap(3)
      .child(div().font_weight(600).text_color(c.text).child("Sin chequeos"))
      .child(div().text_size(12.5).text_color(c.muted).child(this.focus ? "Ninguna de esas carpetas está en el proyecto: pulsa Ver todo." : "No se encontró ningún repo.")));
    body.push(div().flex_none().px(12).py(8).child(this.originBlock(c, WORK_NOTA, "origen-trabajo")));
    return this.shell(c, "cumpl-panel", [verd, focus], body, [div().flex_none().px(12).pb(6).text_size(10.5).text_color(c.faint).child("Solo lectura: no crea nada en el proyecto · un clic copia la acción")]);
  }

  // The panel of the shown tab (the inspector draws the strip above it).
  workPanel(c, view, tab) {
    if (tab === "tareas") return this.tareasPanel(c, view);
    if (tab === "cumplimiento") return this.cumplimientoPanel(c, view);
    return this.trabajoPanel(c, view);
  }
}
