// es-inspector/cambios-tab.js: the `Cambios` tab of the inspector (gentle-unico T5 / S5, S12; T10b / S14 mockup). By repository (and worktree) of
// the project of the shown tab (C30; the repos of proyecto/modelo.js resolveProyecto, else the worktrees of the session's own snapshot):
//   · a removable filter chip `worker-N ×` when the Workers tab selected a worker (shared("es-inspector.seleccion") = { worker, branch, task })
//   · a repo row (name, branch chip, N archivos); under it the branch row `branch · worker` with «Ver diferencias» at the right (S25: no lazygit button)
//     (the worker is named only when it ran in its own worktree / branch: cambios/vista.js workerOf), then STAGED n and UNSTAGED n (both always
//     there, 0 allowed) grouped by folder with M / A / D letters, +x −y and an `untracked` tag, then a `Stashes (n)` line
//   · the other worktrees / branches collapsed with their file count, and a light commit graph (COMMITS) with a ✓ on the commits whose review
//     the native Gentle review consumed (cambios/modelo.js rddMarks: linked by time, the records carry no commit id)
// Decision L15 + S25: the panel NEVER writes to git and has no lazygit button anywhere. There is no commit box and no Stage all / Unstage all:
// staging, committing and amending happen in the user's own terminal.  «Ver diferencias» (the es-diff window) is the only action of a branch row.
// Host contract: `new CambiosTab(host)`, `render(cx)`, `count()` (the badge: changed files). `host` is optional: { view: { openDiff }, feed(),
// shared(key), setShared(key, value) } (what is missing falls back to herdr's own and to nothing). The pure parts are ./cambios/vista.js (view
// model) and ./cambios/modelo.js, the git reads ./cambios/git.js (tests: flujo/tests/cambios). Nothing runs unless this tab shows and there is no
// timer: it loads when the project changes, with ↻, when the tab shows again, and when the session's desktop feed publishes again (never more
// often than MIN_GAP; the feed's own cadence is the pace). Reads never write under .git.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, appHome, shared, setShared } from "herdr";
import { ProyectoTab } from "./proyecto-tab.js";
import { slugOf } from "./project.js";
import { resolveProyecto } from "./proyecto/modelo.js";
import { ago, tokens } from "./tokens.js";
import { PAD_X, S, button, capRows, chip, chipSpec, diffCounts, footnote, header, moreRow, note, row, section, segmented, emptyState } from "./ui/kit.js";
import { PrsTab, IssuesTab } from "./github-tab.js"; // T26 (S26): the PRs / Issues sub-tabs of Cambios (read-only, active gh account)
import { graphWidth, MAX_LANES, rddTip } from "./cambios/modelo.js";
import { LANE_W, LINK_H, COMMIT_H, LINE_W, DOT, laneColor, rowGeometry } from "./cambios/grafo.js";
import { RepoReader, worktreesOf } from "./cambios/git.js";
import { SELECCION_KEY, normSeleccion, splitChanges, workerOf, sectionMatches, parseTaskRecord } from "./cambios/vista.js";

const ICON = (name) => `mods/es-inspector/icons/${name}.svg`;
const FOLDER_ICON = "mods/es-inspector/cambios/folder.svg";
export const MIN_GAP = 3000; // a feed update reloads the changes at most this often
export const IDLE_MS = 30000; // with no session feed: a render of the shown tab reloads after this long
const MAX_SECTIONS = 8; // repos + worktrees listed
const MAX_WORKTREES = 4; // per repo
const MAX_TASKS = 40; // launch records read (the newest) to name the worker of a worktree
export const FILES_PER_FOLDER = 8; // density: the first 8 files of a folder, then `+N más` (a click lists the rest)
export const COMMITS_SHOWN = 5; // density: COMMITS shows 5 and `Ver más`
export const FOLDERS_SHOWN = 12; // T29 (S27): the folders of STAGED / UNSTAGED, then `Ver más (n)` (ui/kit.js capRows)
const GRAFO_BS = "mods/es-inspector/cambios/grafo-bs.svg"; // `\` merge stroke: lane k (top) to lane k+1 (bottom)
const GRAFO_FS = "mods/es-inspector/cambios/grafo-fs.svg"; // `/` merge stroke: lane k+1 (top) to lane k (bottom)
// T45 (S31): a commit row gives the MESSAGE the flexible width (it grows from its own width); the ref pills come after it and shrink first
// (REF_SHRINK times faster), each down to REF_MIN (a few letters + «…») and at most REF_MAX, with the full name as tooltip.
export const REF_MAX = 84;
export const REF_MIN = 44;
export const REF_SHRINK = 6;
const REF_GAP = 4;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";
const same = (a, b) => fwd(a).toLowerCase() === fwd(b).toLowerCase();
const nFiles = (n) => (n === 1 ? "1 archivo" : `${n} archivos`);

const listIo = {
  list: async (p) => (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() })),
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
};

export const SUBS = [{ id: "changes" }, { id: "prs" }, { id: "issues" }];
const fresh = () => ({ loading: -1, at: 0, sections: [], data: new Map(), warnings: [], error: null, tasks: [] });

export class CambiosTab extends ProyectoTab {
  constructor(host = {}) {
    super();
    this.host = host ?? {};
    this.cd = fresh();
    this.fold = new Map(); // repo root -> Set of folded ids ("~sec" the whole main section, "~graph" its commit graph)
    this.moreFolders = new Set(); // "<root>|<section>|<folder>" the user expanded past FILES_PER_FOLDER
    this.moreCommits = new Set(); // roots whose COMMITS list shows every commit read (not just COMMITS_SHOWN)
    this.wtOpen = new Set(); // roots of the linked worktrees the user opened (collapsed by default)
    this.feedRoots = [];
    this.feedKey = "";
    this.agentDir = "";
    this.sig = null;
    this.curSig = null;
    this.wasShown = false;
    this.reader = null;
    this.sub = "changes"; // T26: the sub-tab shown: "changes" (this tab's own content) | "prs" | "issues"
    this.prs = new PrsTab({ client: this.host?.client });
    this.issues = new IssuesTab({ client: this.host?.client });
  }

  // The base class reloads by age through this; this tab paces itself (see update).
  freshMark() { return null; }

  // The Cambios tab needs no Gentle session for the project parts; main.js calls sync (project) and update (session feed) while it shows.
  loadAll(cx, quiet = false) { this.load(cx, { quiet }); }

  command(name, cx) {
    if (name === "refresh") { this.refreshSub(cx); return; }
    // T26: `cambios-sub-prs` shows a sub-tab; `cambios-prs-refresh` / `cambios-prs-open-first` (and issues-) go to it
    if (name.startsWith("sub-")) { const id = name.slice(4); if (SUBS.some((x) => x.id === id)) this.setSub(id, cx); return; }
    if (name.startsWith("prs-")) { this.prs.command(name.slice(4), cx); return; }
    if (name.startsWith("issues-")) this.issues.command(name.slice(7), cx);
  }

  // T26: the sub-tabs `Cambios n | PRs n | Issues n`; the badge of the strip stays the changed files (count()).
  setSub(id, cx) {
    if (this.sub === id) return;
    this.sub = id;
    if (id !== "prs") this.prs.leave();
    if (id !== "issues") this.issues.leave();
    cx.notify();
  }

  // the ↻ of the header refreshes what the shown sub-tab shows
  refreshSub(cx) {
    if (this.sub === "prs") this.prs.load(cx, { force: true });
    else if (this.sub === "issues") this.issues.load(cx, { force: true });
    else this.load(cx, { force: true });
  }

  subRow(c) {
    const n = (v) => (v === "" || v === null || v === undefined ? "" : ` ${v}`);
    const items = [
      { id: "changes", label: `Cambios${n(this.count())}`, tip: "Los cambios de cada repositorio y worktree" },
      { id: "prs", label: `PRs${n(this.prs.count())}`, tip: "Pull requests abiertos de los repositorios de GitHub del proyecto" },
      { id: "issues", label: `Issues${n(this.issues.count())}`, tip: "Issues abiertos de los repositorios de GitHub del proyecto" },
    ];
    return h_flex().id("cb-subs").flex_none().min_w(0).px(PAD_X).py(8).gap(10).items_center().border_b(1).border_color(c.line)
      .child(segmented(c, "cb-sub", items, this.sub, (id, _e, cx2) => this.setSub(id, cx2)));
  }

  // The strip's badge: the changed files of every listed tree (0 until something loaded).
  count() {
    let n = 0;
    for (const r of this.cd.data.values()) n += r.totals?.files ?? 0;
    return n;
  }

  // Same, for main.js's older call: null until something loaded (main.js then shows the session's own count).
  badge() { return this.cd.at ? [String(this.count()), null] : null; }

  // ---- host ----

  hostView() {
    const h = this.host ?? {};
    if (h.view && typeof h.view.openDiff === "function") return h.view;
    return { reveal: null, openDiff: (...a) => { if (typeof h.openDiff === "function") h.openDiff(...a); } };
  }

  // The worker the Workers tab selected (host shared store), or null.
  selection() {
    let v;
    try { v = (this.host?.shared ?? shared)(SELECCION_KEY); } catch { v = null; }
    return normSeleccion(v);
  }

  clearSeleccion(cx) {
    try { (this.host?.setShared ?? setShared)(SELECCION_KEY, null); } catch { /* shared state unavailable */ }
    cx.notify();
  }

  // The host's way in: draws the panel (and, with a host feed, reads when due). main.js may still call sync / update / panel itself.
  render(cx) {
    try { this.sync(cx); } catch { /* no project resolver (check / tests) */ }
    const feed = typeof this.host?.feed === "function" ? this.host.feed() : this.host?.feed;
    if (feed !== undefined) this.update(cx, feed ?? null);
    this.shown = true;
    return this.panel(tokens(), cx, this.hostView());
  }

  // Once per render of the shown tab (main.js): the session feed decides when to look again.
  update(cx, feed) {
    if (this.followFeed(cx, feed)) return;
    if (this.cd.loading === this.gen) return;
    const age = Date.now() - (this.cd.at || 0);
    const showing = !this.wasShown;
    this.wasShown = true;
    if (!this.cd.at) { if (this.root || roots.length) this.load(cx, { quiet: true }); return; }
    const changed = this.curSig !== null && this.curSig !== this.sig;
    if ((showing && age > MIN_GAP) || (changed && age >= MIN_GAP) || (this.curSig === null && age >= IDLE_MS)) this.load(cx, { quiet: true });
  }

  // The session feed's worktrees, its stamp and agent dir; without a project, other worktrees start clean and load. -> true when it started a load.
  followFeed(cx, feed) {
    const roots = (feed?.changes?.worktrees ?? []).map((w) => w?.root).filter((r) => typeof r === "string" && r);
    this.feedRoots = roots;
    this.curSig = feed?.updatedAt ?? null;
    if (typeof feed?.identity?.agentDir === "string") this.agentDir = feed.identity.agentDir;
    if (!this.root) {
      const key = roots.map(fwd).join("|");
      if (key !== this.feedKey) {
        this.feedKey = key;
        this.gen++;
        this.cd = fresh();
        if (roots.length) this.load(cx, { quiet: true });
        return true;
      }
    }
    return false;
  }

  // T45 (S31): while ANOTHER tab shows (main.js's sync pass), only the strip's badge is kept: the project is followed (a different one starts
  // clean and reads), what was never read is read once, then at most every IDLE_MS when the session's feed published again. Never marks the tab shown.
  badgeSync(cx, feed) {
    try { this.sync(cx); } catch { /* no project resolver (check / tests): the session's worktrees */ }
    if (this.followFeed(cx, feed)) return;
    if (this.cd.loading === this.gen) return;
    if (!this.cd.at) { if (this.root || this.feedRoots.length) this.load(cx, { quiet: true }); return; }
    const changed = this.curSig !== null && this.curSig !== this.sig;
    if (changed && Date.now() - this.cd.at >= IDLE_MS) this.load(cx, { quiet: true });
  }

  leave() { this.wasShown = false; this.prs.leave(); this.issues.leave(); }

  // ---- loading ----

  async sectionsFor(root, feedRoots, warnings) {
    let repos;
    if (root) {
      const grupo = await resolveProyecto({ root, io: listIo, slugOf });
      warnings.push(...grupo.warnings);
      repos = grupo.repos.filter((r) => r.exists).map((r) => ({ root: r.root, name: r.name }));
    } else repos = feedRoots.map((r) => ({ root: r, name: leafOf(r) }));
    const lists = await Promise.all(repos.slice(0, MAX_SECTIONS).map(async (repo) => ({ repo, wts: (await worktreesOf(repo.root, exec)).slice(0, MAX_WORKTREES) })));
    const out = [];
    for (const { repo, wts } of lists) {
      let first = null;
      wts.forEach((w, i) => {
        if (out.length >= MAX_SECTIONS || out.some((s) => same(s.root, w.root))) return;
        first ??= w.root;
        out.push({ root: w.root, repo: repo.name, repoRoot: first, main: i === 0, title: i === 0 ? repo.name : `${repo.name} · ${leafOf(w.root)}`, branch: w.branch });
      });
    }
    return out;
  }

  // The launch records of the session's agents (`task.cwd` says where each ran): only read when a linked worktree is listed.
  async readTasks(dir) {
    if (!dir) return [];
    const base = `${fwd(dir)}/gentle-agents/tasks`;
    let names = [];
    try { names = (await listIo.list(base)).filter((e) => !e.dir && /\.json$/i.test(e.name)).map((e) => e.name).sort().reverse().slice(0, MAX_TASKS); } catch { return []; }
    const recs = await Promise.all(names.map(async (n) => parseTaskRecord(await listIo.readText(`${base}/${n}`))));
    return recs.filter(Boolean);
  }

  load(cx, { quiet = false, force = false } = {}) {
    if (this.cd.loading === this.gen) { this.again = this.again || force; return; }
    const gen = this.gen;
    const { root, feedRoots, agentDir } = { root: this.root, feedRoots: this.feedRoots, agentDir: this.agentDir };
    this.cd.loading = gen;
    this.sig = this.curSig;
    this.reader ??= new RepoReader({ exec, script: `${fwd(appHome())}/mods/es-inspector/cambios/consumos.mjs` });
    if (!quiet) cx.notify();
    const wantForce = force;
    cx.spawn(async (cx2) => {
      let next;
      try {
        const warnings = [];
        const sections = await this.sectionsFor(root, feedRoots, warnings);
        const [results, tasks] = await Promise.all([
          Promise.all(sections.map((s) => this.reader.read(s.root, { force: wantForce }))),
          sections.some((s) => !s.main) ? this.readTasks(agentDir) : Promise.resolve([]),
        ]);
        next = { loading: -1, at: Date.now(), sections, data: new Map(results.map((r) => [r.root, r])), warnings, error: null, tasks };
      } catch (e) { next = { ...fresh(), at: Date.now(), error: String(e?.message ?? e) }; }
      if (gen !== this.gen) { if (this.cd.loading === gen) this.cd.loading = -1; cx2.notify(); return; }
      this.cd = next;
      cx2.notify();
      if (this.again) { this.again = false; this.load(cx2, { force: true }); }
    });
  }

  // ---- the view model (what the panel draws; tests read it) ----

  // { selection, filteredOut, repos: [{ name, root, main: node, linked: [node] }] }; node = { root, title, branch, worker, main, files, stashes, sections, error,
  // truncated, r, show, open }. With a selection only the trees of that worker (or its branch) are shown; the rest is hidden, never listed.
  model() {
    const selection = this.selection();
    const groups = new Map();
    for (const s of this.cd.sections) {
      const r = this.cd.data.get(s.root);
      const branch = r?.branch || s.branch;
      const worker = workerOf({ root: s.root, branch, main: s.main }, this.cd.tasks);
      const match = sectionMatches({ worker, branch }, selection);
      const node = {
        root: s.root, title: s.title, branch, worker, main: s.main, r,
        files: r?.totals?.files ?? 0, stashes: r?.stashes ?? 0, error: r?.error ?? null, truncated: Boolean(r?.truncated),
        sections: splitChanges(r?.files ?? []),
        show: match,
        open: s.main ? !this.folded(s.root, "~sec") : selection ? match : this.wtOpen.has(s.root),
      };
      if (!groups.has(s.repoRoot)) groups.set(s.repoRoot, { name: s.repo, root: s.repoRoot, main: null, linked: [] });
      const g = groups.get(s.repoRoot);
      if (s.main) g.main = node; else g.linked.push(node);
    }
    const all = [...groups.values()].filter((g) => g.main);
    const repos = selection ? all.filter((g) => g.main.show || g.linked.some((n) => n.show)) : all;
    for (const g of repos) g.linked = selection ? g.linked.filter((n) => n.show) : g.linked;
    return { selection, filteredOut: Boolean(selection) && repos.length === 0 && this.cd.sections.length > 0, repos };
  }

  // ---- folding ----

  folded(root, id) { return this.fold.get(root)?.has(id) ?? false; }

  toggle(root, id, cx) {
    const set = this.fold.get(root) ?? new Set();
    if (!set.delete(id)) set.add(id);
    this.fold.set(root, set);
    cx.notify();
  }

  toggleWt(root, cx) {
    if (!this.wtOpen.delete(root)) this.wtOpen.add(root);
    cx.notify();
  }

  // ---- actions ----

  // ---- drawing ----
  // ---- drawing ----

  tone(c, name) { return { ok: c.ok, warn: c.warn, err: c.err, info: c.info, muted: c.muted, faint: c.faint }[name] ?? c.muted; }

  // Notes of this tab span the full width: the rows do, so they carry their own side padding.
  note(c, text, tone) { return note(c, text, { tone: tone ?? null }); }

  chev(c, open) { return svg(ICON(open ? "chev-d" : "chev-r")).size(12).flex_none().text_color(c.muted); }

  counts(c, added, deleted) { return diffCounts(c, added, deleted); }

  // `worker-3 ×`: the worker the Workers tab selected; × clears the shared selection.
  chip(c, sel) {
    return chip(c, sel.worker, { variant: "accent", id: "cb-chip", onRemove: (_e, cx) => this.clearSeleccion(cx),
      tip: `Filtrado por ${sel.worker}${sel.task ? ` · ${sel.task}` : ""}${sel.branch ? ` · ${sel.branch}` : ""}. Cambios y Todos muestran solo lo de este worker.` });
  }

  folderRow(c, g, id) {
    return row(c, id, { h: S.subRowH, pl: PAD_X + 12, gap: 8 })
      .child(svg(FOLDER_ICON).size(15).flex_none().text_color(c.muted))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).text_color(c.muted).tooltip(g.dir || "Raíz del repositorio").child(g.dir || "(raíz)"))
      .child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.faint).child(String(g.files.length)));
  }

  fileRow(c, root, f, id, view) {
    return row(c, id, { h: S.rowH, pl: PAD_X + 34, gap: 8, tip: `${f.path}${f.from ? ` (antes ${f.from})` : ""} · abre las diferencias`, onClick: (_e, cx) => { view.reveal = f.path; view.openDiff(f.path, cx, root); } })
      .child(div().w(12).flex_none().font_family(c.mono).font_weight(700).text_size(13).text_color(this.tone(c, f.tone)).child(f.letter))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).text_color(c.text).child(f.name))
      .when(f.untracked, (el) => el.child(div().flex_none().px(7).rounded(0).border(1).border_color(c.line).font_family(c.mono).text_size(11).line_height("16px").text_color(c.faint)
        .tooltip("Archivo nuevo que git aún no sigue (no es un cambio sin stage de un archivo conocido)").child("untracked")))
      .child(this.counts(c, f.added, f.deleted));
  }

  // STAGED n / UNSTAGED n: always drawn (an empty one says so), files grouped by folder.
  changeSection(c, node, sec, key, view) {
    const empty = sec.id === "staged" ? "Nada en el índice" : "Sin cambios por preparar";
    const moreKey = (gi) => `${node.root}|${sec.id}|${gi}`;
    const allKey = `${node.root}|${sec.id}|folders`;
    const all = this.moreFolders.has(allKey);
    const cap = capRows(sec.groups, { all, max: FOLDERS_SHOWN });
    return v_flex().id(`cb-sc-${key}-${sec.id}`).flex_none().min_w(0)
      .child(section(c, `cb-sh-${key}-${sec.id}`, sec.label, { count: sec.count, tone: sec.count ? "text" : "faint" }))
      .when(sec.count === 0, (el) => el.child(div().flex_none().px(PAD_X + 12).pb(6).text_size(12).text_color(c.faint).child(empty)))
      .children(cap.shown.flatMap((g, gi) => {
        const all = this.moreFolders.has(moreKey(gi));
        const shown = all ? g.files : g.files.slice(0, FILES_PER_FOLDER);
        const hidden = g.files.length - shown.length;
        return [
          this.folderRow(c, g, `cb-fo-${key}-${sec.id}-${gi}`),
          ...shown.map((f, fi) => this.fileRow(c, node.root, f, `cb-f-${key}-${sec.id}-${gi}-${fi}`, view)),
          ...(hidden > 0 ? [row(c, `cb-more-${key}-${sec.id}-${gi}`, { h: S.subRowH, pl: PAD_X + 34, tip: "Lista todos los archivos de esta carpeta", onClick: (_e, cx) => { this.moreFolders.add(moreKey(gi)); cx.notify(); } })
            .child(div().font_family(c.mono).text_size(S.head).text_color(c.accent).child(`+${hidden} más`))] : []),
        ];
      }))
      .when(cap.capped, (el) => el.child(moreRow(c, `cb-fmore-${key}-${sec.id}`, { hidden: cap.hidden, all, pl: PAD_X + 12, tip: all ? null : "Lista todas las carpetas", onClick: (_e, cx) => { if (!this.moreFolders.delete(allKey)) this.moreFolders.add(allKey); cx.notify(); } })));
  }

  // The graph of a row (cambios/grafo.js geometry): one LANE_W column per lane, a continuous 2px line per lane, the dot centred on its line, merge / branch
  // strokes as one diagonal from lane to lane; the lane keeps its colour from the first row to the last.
  lanes(c, geo, width) {
    const stroke = (col) => laneColor(c, col);
    const box = div().relative().flex_none().w(width * LANE_W).h(geo.h);
    return box.children(geo.segs.map((g) => {
      if (g.t === "v") return div().absolute().left(g.col * LANE_W + LANE_W / 2 - LINE_W / 2).top(g.y0).w(LINE_W).h(g.y1 - g.y0).bg(stroke(g.col));
      if (g.t === "dot") return div().absolute().left(g.col * LANE_W + LANE_W / 2 - DOT / 2).top(geo.h / 2 - DOT / 2).size(DOT).rounded(DOT / 2).bg(stroke(g.col)).border(1).border_color(c.canvas);
      return svg(g.dir === "\\" ? GRAFO_BS : GRAFO_FS).absolute().left(g.col * LANE_W).top(0).w(2 * LANE_W).h(geo.h).text_color(stroke(g.dir === "\\" ? g.col + 1 : g.col + 1));
    }));
  }

  graphRows(c, r, i) {
    const width = Math.max(1, Math.min(graphWidth(r.graph), MAX_LANES));
    const now = Date.now();
    const all = this.moreCommits.has(r.root);
    let commits = 0;
    const out = [];
    r.graph.forEach((row, idx) => {
      const show = row.type === "link" ? all || commits < COMMITS_SHOWN : all || commits++ < COMMITS_SHOWN;
      if (!show) return;
      const geo = rowGeometry(r.graph, idx, width);
      const k = out.length;
      if (row.type === "link") { out.push(h_flex().id(`cb-g-${i}-${k}`).flex_none().h(LINK_H).pl(PAD_X).items_center().child(this.lanes(c, geo, width))); return; }
      const mark = r.marks.get(row.hash);
      out.push(h_flex().id(`cb-g-${i}-${k}`).w_full().min_w(0).h(COMMIT_H).flex_none().pl(PAD_X).pr(PAD_X).gap(8).items_center()
        .child(this.lanes(c, geo, width))
        .child(mark
          ? div().flex_none().w(12).font_weight(700).text_size(12).text_color(c.ok).tooltip(rddTip(mark)).child("✓")
          : div().flex_none().w(12))
        .child(div().flex_none().font_family(c.mono).text_size(S.head).text_color(c.faint).child(row.hash))
        .child(div().flex_auto().min_w(0).truncate().text_size(S.body).text_color(c.text).tooltip(row.subject).child(row.subject))
        .when(row.refs.length > 0, (el) => el.child(this.refPills(c, row.refs.slice(0, 2), `cb-r-${i}-${k}`)))
        .child(div().flex_none().font_family(c.mono).text_size(11).text_color(c.faint).child(ago(row.time * 1000, now))));
    });
    return out;
  }

  // T45: the ref pills of a commit row, after the message: a box that shrinks REF_SHRINK times faster than the message, pills from REF_MAX down to
  // REF_MIN, the name ellipsized with its full text as tooltip (the kit's chip() is flex_none and would squeeze the message instead).
  refPills(c, refs, id) {
    return h_flex().id(id).flex_grow(0).flex_shrink(REF_SHRINK).min_w(refs.length * REF_MIN + (refs.length - 1) * REF_GAP).max_w("45%").gap(REF_GAP).items_center()
      .children(refs.map((ref, n) => {
        const s = chipSpec(c, ref.kind === "head" ? "accent" : ref.kind === "tag" ? "warn" : "neutral");
        return h_flex().id(`${id}-${n}`).flex_grow(0).flex_shrink(1).min_w(REF_MIN).max_w(REF_MAX).h(S.chipH).px(S.chipPx).items_center().rounded(0).border(1).border_color(s.border)
          .when(Boolean(s.bg), (e) => e.bg(s.bg)).font_family(c.mono).text_size(12).line_height("16px").whitespace_nowrap().text_color(s.text).tooltip(ref.name)
          .child(div().min_w(0).truncate().child(String(ref.name)));
      }));
  }

  // `branch · worker` text (the worker only when it is known for sure).
  branchLabel(c, node) {
    return h_flex().min_w(0).gap(6).items_center()
      .child(div().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(13).text_color(c.text).tooltip(node.root ? fwd(node.root) : "").child(node.branch || "(sin rama)"))
      .when(Boolean(node.worker), (el) => el.child(div().flex_none().text_size(12).text_color(c.accent).tooltip("Worker que trabajó en esta rama / worktree").child(`· ${node.worker}`)));
  }

  // «Ver diferencias»: one square icon button (tooltip = the name) at the right end of the branch / worktree header row, the same box and the same right edge in every block.
  // The panel only shows (L15, S25): no lazygit button anywhere. `stop`: the header row folds on click, the button must not.
  actions(c, node, key, view, stop = false) {
    const guard = (fn) => (_e, cx) => { if (stop) cx.stop_propagation(); fn(cx); };
    return h_flex().flex_none().gap(6).items_center()
      .child(button(c, `cb-diff-${key}`, "Ver diferencias", { iconOnly: true, icon: ICON("diff"), onClick: guard((cx) => view.openDiff(null, cx, node.root)), tip: "Ver diferencias: las muestra en una ventana de Herdr" }));
  }

  // The open native review of a tree, as a chip under its header row.
  reviewRow(c, node) {
    if (!node.r?.review?.open) return null;
    return h_flex().flex_none().px(PAD_X).pl(PAD_X + 22).pb(6).items_center()
      .child(chip(c, `revisión en curso · ${node.r.review.open}`, { variant: "info", mono: false,
        tip: node.r.review.entries.map((e) => `${e.lineage}${e.state ? ` · ${e.state}` : ""}`).join("\n") || "Revisión nativa abierta" }));
  }

  // The stashes of a tree: a plain read-only line (S25: nothing here opens lazygit).
  stashLink(c, node, key) {
    const n = node.stashes;
    return h_flex().id(`cb-stash-${key}`).flex_none().mt(4).px(PAD_X).pl(PAD_X + 12).h(28).gap(4).items_center().text_size(13).text_color(n ? c.muted : c.faint).child(`Stashes (${n})`);
  }

  commits(c, node, key) {
    const r = node.r;
    if (!r || r.error || !r.graph.length) return [];
    const gOpen = !this.folded(node.root, "~graph");
    const marked = r.marks.size;
    const out = [section(c, `cb-gh-${key}`, "Commits", { open: gOpen, mt: 8, onToggle: (_e, cx) => this.toggle(node.root, "~graph", cx),
      right: marked > 0 ? chip(c, `✓ ${marked}`, { variant: "ok", tip: "Commits cuya revisión nativa se consumió (vinculada por hora)" }) : null })];
    if (gOpen) {
      out.push(v_flex().id(`cb-graph-${key}`).flex_none().min_w(0).children(this.graphRows(c, r, key)));
      const total = r.graph.filter((x) => x.type !== "link").length;
      const all = this.moreCommits.has(r.root);
      if (total > COMMITS_SHOWN) out.push(row(c, `cb-gmore-${key}`, { h: S.subRowH, pl: PAD_X + 12, onClick: (_e, cx) => { if (!this.moreCommits.delete(r.root)) this.moreCommits.add(r.root); cx.notify(); } })
        .child(div().font_family(c.mono).text_size(S.head).text_color(c.accent).child(all ? "Ver menos" : `Ver más (${total - COMMITS_SHOWN})`)));
    }
    return out;
  }

  // The body of one tree: actions, STAGED, UNSTAGED, stashes (and, for the one listed first, the commits).
  body(c, node, key, view, withCommits) {
    const r = node.r;
    const out = [this.reviewRow(c, node)].filter(Boolean);
    if (!r) out.push(this.note(c, "Leyendo…"));
    else if (node.error) out.push(this.note(c, node.error, "err"));
    else {
      for (const sec of node.sections) out.push(this.changeSection(c, node, sec, key, view));
      if (node.truncated) out.push(this.note(c, `Mostrando los primeros ${r.files.length} archivos`));
      out.push(this.stashLink(c, node, key));
      if (withCommits) out.push(...this.commits(c, node, key));
    }
    return out;
  }

  // The repo row (name, branch chip, N archivos) and, open, the nested branch row of its main tree.
  repoRow(c, g, i) {
    const node = g.main;
    const r = node.r;
    const branch = node.branch;
    const open = !this.folded(node.root, "~sec");
    return row(c, `cb-s-${i}`, { h: 38, border: true, tip: `${fwd(node.root)} · ${open ? "plegar" : "desplegar"}`, onClick: (_e, cx) => this.toggle(node.root, "~sec", cx) })
      .child(this.chev(c, open))
      .child(div().min_w(0).truncate().font_weight(600).text_size(S.h2).text_color(c.text).child(g.name))
      .when(Boolean(branch), (el) => el.child(chip(c, `${branch}${r?.ahead ? ` ↑${r.ahead}` : ""}${r?.behind ? ` ↓${r.behind}` : ""}`, { max: 130,
        tip: r?.ahead || r?.behind ? `${r.ahead ? `${r.ahead} por subir` : ""}${r.ahead && r.behind ? " · " : ""}${r.behind ? `${r.behind} por bajar` : ""}` : "Rama actual" })))
      .child(div().flex_1())
      .when(Boolean(r && !r.error), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(nFiles(node.files))))
      .when(Boolean(r && !r.error && (r.totals.added || r.totals.deleted)), (el) => el.child(this.counts(c, r.totals.added, r.totals.deleted)));
  }

  // A linked worktree / other branch: collapsed to `branch · worker · N archivos`, opened by a click.
  linkedBlock(c, node, key, view) {
    const r = node.r;
    const head = row(c, `cb-w-${key}`, { h: 34, pl: PAD_X + 14, border: true, tip: `${fwd(node.root)} · ${node.open ? "plegar" : "desplegar"}`, onClick: (_e, cx) => this.toggleWt(node.root, cx) })
      .child(this.chev(c, node.open))
      .child(this.branchLabel(c, node))
      .child(div().flex_1())
      .when(Boolean(r && !r.error), (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).child(nFiles(node.files))))
      .when(Boolean(r && !r.error && (r.totals.added || r.totals.deleted)), (el) => el.child(this.counts(c, r.totals.added, r.totals.deleted)))
      .child(this.actions(c, node, key, view, true));
    return v_flex().id(`cb-lk-${key}`).flex_none().min_w(0).child(head).children(node.open ? this.body(c, node, key, view, Boolean(this.selection())) : []);
  }

  group(c, g, i, many, view) {
    const out = [];
    const sel = this.selection();
    const m = g.main;
    if (!sel || m.show) {
      out.push(this.repoRow(c, g, i));
      if (m.open) {
        out.push(h_flex().id(`cb-b-${i}`).flex_none().h(34).mt(4).px(PAD_X).pl(PAD_X + 22).gap(8).items_center()
          .child(div().flex_1().min_w(0).child(this.branchLabel(c, m))).child(this.actions(c, m, `${i}-m`, view)));
        out.push(...this.body(c, m, `${i}-m`, view, true));
      }
    } else out.push(row(c, `cb-s-${i}`, { h: 38, border: true }).child(div().font_weight(600).text_size(13).text_color(c.text).child(g.name)));
    g.linked.forEach((n, k) => out.push(this.linkedBlock(c, n, `${i}-${k}`, view)));
    return v_flex().id(`cb-sec-${i}`).flex_none().min_w(0).pb(many ? 6 : 0).children(out);
  }

  // The tab's whole panel (it lays out its own scrolling). `view` is the inspector (openDiff).
  panel(c, cx, view) {
    const d = this.cd;
    // T26: PRs and Issues follow the project of this tab (their counts show in the sub-tab row), they read off the render path
    this.prs.follow(cx, this.root, this.feedRoots);
    this.issues.follow(cx, this.root, this.feedRoots);
    const head = header(c, "cb-head", this.root ? `Cambios · ${leafOf(this.root)}` : "Cambios", { tip: this.sub === "changes" ? "Vuelve a leer los cambios y los commits" : "Vuelve a pedir a GitHub (cuenta activa de gh)", tipTitle: this.root || "", onRefresh: (_e, cx2) => this.refreshSub(cx2) });
    if (this.sub !== "changes") {
      return v_flex().id("cambios-panel").flex_1().min_h(0).child(head).child(this.subRow(c)).child((this.sub === "prs" ? this.prs : this.issues).view(c, cx));
    }
    let body;
    let chipRow = null;
    if (!d.at && d.loading !== this.gen) body = [this.note(c, this.pending ? "Detectando el proyecto…" : "Sin proyecto. Enfoca una terminal de la carpeta del proyecto para ver sus cambios.")];
    else if (d.error) body = [this.note(c, d.error, "err")];
    else if (!d.at) body = [this.note(c, "Analizando el árbol de trabajo…")];
    else if (!d.sections.length) body = [emptyState(c, "cambios-norepo", { title: "Sin repositorios git", note: "Este proyecto no tiene repositorios git; Cambios muestra los de las carpetas con .git." })]; // T41 / S31
    else {
      const m = this.model();
      if (m.selection) chipRow = h_flex().id("cb-chip-row").flex_none().px(PAD_X).pt(10).pb(2).items_center().gap(8).child(div().text_size(12).text_color(c.muted).child("Filtro:")).child(this.chip(c, m.selection));
      const many = m.repos.length > 1;
      body = [
        ...d.warnings.map((w, i) => div().id(`cb-w-${i}`).flex_none().min_w(0).px(PAD_X).pt(6).text_size(12).line_height("15px").text_color(c.faint).child(w)),
        ...(m.filteredOut ? [this.note(c, `Ningún worktree ni rama de ${m.selection.worker} tiene cambios atribuibles. La atribución es exacta solo cuando el worker trabajó en su propio worktree o rama. Quita el filtro con ×.`)] : []),
        ...m.repos.map((g, i) => this.group(c, g, i, many, view)),
      ];
    }
    const foot = footnote(c, "Solo lectura · ✓ revisión consumida");
    return v_flex().id("cambios-panel").flex_1().min_h(0)
      .child(head)
      .child(this.subRow(c))
      .child(v_flex().id("cambios-scroll").flex_1().min_h(0).overflow_y_scrollbar().children([chipRow, ...body].filter(Boolean)))
      .child(foot);
  }
}
