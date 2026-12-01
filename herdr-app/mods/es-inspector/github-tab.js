// es-inspector/github-tab.js: the `PRs` and `Issues` SUB-TABS of the Cambios tab (gentle-unico T26 / S26; the user moved them inside Cambios: `Cambios n | PRs n | Issues n`; cambios-tab.js draws
// the segmented control and its header and calls these two). They list the OPEN pull requests / issues of the repositories of the focused project
// (C30: proyecto/modelo.js resolveProyecto; a worktree group or a bare repo shares one GitHub repo, deduped by the owner/repo of `git remote get-url origin`); never another project's.
//   PRs     `Míos` (author = the active gh account) · `Abiertos`; row: #n, title, `branch → base`, Draft chip, review chip (Aprobado / Cambios pedidos / Pendiente), checks dot, age
//   Issues  `Asignados a mí` · `Abiertos`; row: #n, title, up to 3 label chips, comments, age
//   a filter box (title / number), the repo name on each row when the project has more than one GitHub repo
//   a click on a row opens the floating terminal-look window (github/ventana.js): `gh pr view` / `gh issue view --comments`, read-only, Copiar URL · Copiar número
// Data (github/datos.js): `gh pr list` / `gh issue list --repo owner/repo` with the ACTIVE account only, cached 120 s per repo, read off the render path (cx.spawn), refreshed by the ↻ of Cambios and every 120 s
// while the sub-tab shows; a non-GitHub remote, gh missing or no access is one calm line `<repo> · no disponible: <motivo>`. Never writes anything (no merge, close or comment, no account switch).
// Host contract: `new PrsTab(host)` / `new IssuesTab(host)`: follow(cx, root, touched) (the project's folder, else the git repositories the session edited), view(c, cx) (the sub-tab's body: filter,
// sections, footnote), count() (open items, '' until read), leave(), command("refresh" | "open-first"); `host.client` (optional GhClient, tests).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import * as fs from "fs/promises";
import { exec } from "herdr";
import { slugOf } from "./project.js";
import { resolveProyecto } from "./proyecto/modelo.js";
import { ago } from "./tokens.js";
import { PAD_X, S, chip, footnote, note, row, section, statusDot, emptyState } from "./ui/kit.js";
import { GhClient } from "./github/datos.js";
import { sections, MAX_LABELS, CACHE_MS, CHECK_TIP, keyOf } from "./github/modelo.js";
import { openGhWindow } from "./github/ventana.js";

export const REFRESH_MS = CACHE_MS; // refresh while shown
const MAX_ROWS = 50;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";
const listIo = {
  list: async (p) => (await fs.readdir(p, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() })),
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
};

let shared;
const sharedClient = () => (shared ??= new GhClient({ exec: (...a) => exec(...a) }));

const fresh = () => ({ loading: -1, at: 0, items: [], failed: [], unavailable: [], me: "", repos: [] });

class GhTab {
  constructor(host = {}, kind = "pr") {
    this.host = host ?? {};
    this.kind = kind;
    this.gen = 0;
    this.root = "";
    this.touched = [];
    this.scope = null; // what is read: the project folder, else the touched repositories (null: nothing followed yet)
    this.gd = fresh();
    this.shown = false;
    this.armed = false;
    this.again = false;
    this.toast = "";
    this.filter = InputState.new({ placeholder: kind === "issue" ? "Filtrar issues: título o número" : "Filtrar PRs: título o número" });
    this.filter.on?.("change", (_e, cx) => cx.notify());
  }

  get client() { return this.host?.client ?? sharedClient(); }

  leave() { this.shown = false; }

  // `cambios-prs-refresh` / `cambios-issues-refresh` (the ↻ of Cambios); `…-open-first` opens the window of the first listed item (what a click on it does; for keys and checks).
  command(name, cx) {
    if (name === "refresh") this.load(cx, { force: true });
    else if (name === "open-first") { const first = this.model().secs.flatMap((s) => s.items)[0]; if (first) this.open(first, cx); }
  }

  // The sub-tab's count: open items of every GitHub repo of the project ('' until the first read; 0 is shown).
  count() { return this.gd.at ? this.gd.items.length : ""; }

  // What this sub-tab reads: the project's folder (Cambios' root), and without one the git repositories the session edited. A different project starts clean (never another project's rows).
  follow(cx, root, touched = []) {
    const scope = root ? `root|${fwd(root)}` : `touched|${touched.map(fwd).join("|")}`;
    if (scope === this.scope) return;
    this.scope = scope;
    this.root = root || "";
    this.touched = touched;
    this.gen++;
    this.gd = fresh();
    if (root || touched.length) this.load(cx, { quiet: true });
  }

  // ---- loading (off the render path) ----

  async roots() {
    const out = [];
    if (this.root) {
      const grupo = await resolveProyecto({ root: this.root, io: listIo, slugOf });
      for (const r of grupo.repos) if (r.exists) out.push({ root: r.root, name: r.name });
    } else for (const r of this.touched) out.push({ root: r, name: leafOf(r) });
    return out;
  }

  load(cx, { quiet = false, force = false } = {}) {
    if (this.gd.loading === this.gen) { this.again = this.again || force; return; }
    const gen = this.gen;
    this.gd.loading = gen;
    if (!quiet) cx.notify();
    cx.spawn(async (cx2) => {
      let next;
      try {
        const { repos, unavailable } = await this.client.reposOf(await this.roots(), { force });
        const [me, results] = await Promise.all([repos.length ? this.client.me({ force }) : Promise.resolve(""), this.client.listAll(this.kind, repos, { force })]);
        next = {
          loading: -1, at: Date.now(), me, repos, unavailable,
          items: results.flatMap((r) => (r.result.ok ? r.result.items : [])),
          failed: results.filter((r) => !r.result.ok).map((r) => ({ name: r.repo.slug, reason: r.result.reason })),
        };
      } catch (e) { next = { ...fresh(), at: Date.now(), failed: [{ name: "GitHub", reason: String(e?.message ?? e).split(/\r?\n/)[0] }] }; }
      if (gen !== this.gen) { if (this.gd.loading === gen) this.gd.loading = -1; cx2.notify(); return; }
      this.gd = next;
      cx2.notify();
      if (this.again) { this.again = false; this.load(cx2, { force: true }); }
    });
  }

  // while the tab shows: look again every REFRESH_MS (the client's per-repo cache decides what runs); stops itself once the tab is not shown
  arm(cx) {
    if (this.armed) return;
    this.armed = true;
    const tick = (cx2) => {
      if (!this.shown) { this.armed = false; return; }
      this.load(cx2, { quiet: true });
      try { cx2.timer.after(REFRESH_MS, tick); } catch { this.armed = false; }
    };
    try { cx.timer.after(REFRESH_MS, tick); } catch { this.armed = false; }
  }

  // ---- the view model (tests read it) ----

  // the text of the filter box (a string; anything else is no filter)
  query() { let v = ""; try { v = this.filter.value?.(); } catch { v = ""; } return typeof v === "string" ? v : ""; }

  model() {
    const secs = sections(this.kind, this.gd.items, this.gd.me, this.query());
    return { secs, many: this.gd.repos.length > 1, total: this.gd.items.length };
  }

  open(item, cx) {
    try { openGhWindow({ kind: item.kind, number: item.number, slug: item.repo, url: item.url, title: item.title }); } catch (e) { this.toast = `No se pudo abrir la ventana: ${String(e?.message ?? e)}`; cx.notify(); }
  }

  // ---- drawing ----

  line(c, text, tone) { return note(c, text, { tone: tone ?? null }); }

  // `#12` mono, faint
  num(c, item) { return div().flex_none().w(48).font_family(c.mono).text_size(S.mono).text_color(c.faint).child(`#${item.number}`); }

  age(c, item, now) { return div().flex_none().font_family(c.mono).text_size(S.small).text_color(c.faint).child(item.at ? ago(item.at, now) : ""); }

  prRow(c, it, id, many, now) {
    const sub = [`${it.head || "?"} → ${it.base || "?"}`, it.author ? `@${it.author}` : "", many ? it.repoName : ""].filter(Boolean).join("  ·  ");
    const dot = it.checks === "none" ? null : statusDot(c, { ok: "ok", fail: "err", pending: "warn" }[it.checks] ?? "muted");
    return row(c, id, { h: 54, tip: `${it.title}\n${it.repo}#${it.number}`, onClick: (_e, cx) => this.open(it, cx) })
      .child(v_flex().flex_1().min_w(0).gap(2).py(6)
        .child(h_flex().min_w(0).gap(8).items_center()
          .child(this.num(c, it))
          .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).text_color(c.text).child(it.title))
          .when(it.draft, (el) => el.child(chip(c, "Draft", { variant: "quiet", id: `${id}-d`, tip: "Borrador" })))
          .child(chip(c, it.review.text, { variant: it.review.tone, id: `${id}-r`, mono: false, tip: "Estado de la revisión" }))
          .when(Boolean(dot), (el) => el.child(div().id(`${id}-k`).flex_none().tooltip(CHECK_TIP[it.checks]).child(dot)))
          .child(this.age(c, it, now)))
        .child(div().pl(56).min_w(0).truncate().font_family(c.mono).text_size(12).text_color(c.muted).child(sub)));
  }

  issueRow(c, it, id, many, now) {
    const labels = it.labels.slice(0, MAX_LABELS);
    return row(c, id, { h: S.rowH, tip: `${it.title}\n${it.repo}#${it.number}${it.author ? ` · @${it.author}` : ""}`, onClick: (_e, cx) => this.open(it, cx) })
      .child(this.num(c, it))
      .child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.mono).text_color(c.text).child(it.title))
      .when(many, (el) => el.child(div().flex_none().max_w(110).truncate().font_family(c.mono).text_size(12).text_color(c.faint).child(it.repoName)))
      .children(labels.map((l, k) => chip(c, l, { id: `${id}-l${k}`, max: 96, tip: it.labels.length > MAX_LABELS ? `Etiquetas: ${it.labels.join(", ")}` : null })))
      .when(it.labels.length > MAX_LABELS, (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.faint).tooltip(it.labels.slice(MAX_LABELS).join(", ")).child(`+${it.labels.length - MAX_LABELS}`)))
      .when(it.comments > 0, (el) => el.child(div().flex_none().font_family(c.mono).text_size(12).text_color(c.muted).tooltip("Comentarios").child(`💬 ${it.comments}`)))
      .child(this.age(c, it, now));
  }

  // The body of the sub-tab (Cambios draws its header and the segmented control above it): filter, sections and a read-only footnote. Called only while the sub-tab shows.
  view(c, cx) {
    const was = this.shown;
    this.shown = true;
    if (!was && this.gd.at && Date.now() - this.gd.at > 5000) this.load(cx, { quiet: true });
    this.arm(cx);
    const d = this.gd;
    const body = [];
    let foot = "Solo lectura · cuenta activa de gh";
    if (!d.at && d.loading !== this.gen) body.push(this.scope === null || (!this.root && !this.touched.length) ? emptyState(c, `gh-${this.kind}-noproj`, { title: "Sin proyecto", note: "Enfoca una terminal de la carpeta del proyecto." }) : this.line(c, "Leyendo…")); // T41 / S31: title + note
    else if (!d.at) body.push(this.line(c, "Leyendo de GitHub…"));
    else {
      const m = this.model();
      const now = Date.now();
      const q = this.query().trim();
      body.push(h_flex().id(`gh-${this.kind}-filter`).flex_none().min_w(0).px(PAD_X).pt(12).pb(4)
        .child(h_flex().flex_1().min_w(0).h(32).px(10).items_center().rounded(0).border(1).border_color(c.lineStrong).bg(c.surface)
          .child(Input.new(this.filter).flex_1().min_w(0).text_size(S.body).font_family(c.mono).text_color(c.text))));
      for (const u of d.unavailable) body.push(this.line(c, `${u.name || "repositorio"} · no disponible: ${u.reason}`, "faint"));
      for (const f of d.failed) body.push(this.line(c, `${f.name} · no disponible: ${f.reason}`, "faint"));
      let any = false;
      for (const sec of m.secs) {
        if (!sec.items.length) continue;
        any = true;
        body.push(section(c, `gh-${this.kind}-s-${sec.id}`, sec.title, { count: sec.items.length, tone: sec.id === "mine" ? "accent" : "muted" }));
        sec.items.slice(0, MAX_ROWS).forEach((it) => body.push(this.kind === "issue" ? this.issueRow(c, it, `gh-${this.kind}-${sec.id}-${keyOf(it)}`, m.many, now) : this.prRow(c, it, `gh-${this.kind}-${sec.id}-${keyOf(it)}`, m.many, now)));
      }
      if (!any) {
        const none = !d.repos.length && !d.unavailable.length && !d.failed.length;
        const e = q ? { title: "Nada coincide con el filtro", note: "Cambia o borra el texto del filtro." } : d.repos.length || d.failed.length ? (this.kind === "issue" ? { title: "No hay issues abiertos", note: "Ningún repositorio del proyecto tiene issues abiertos en GitHub." } : { title: "No hay pull requests abiertos", note: "Ningún repositorio del proyecto tiene pull requests abiertos en GitHub." }) : none ? { title: "Sin repositorios git", note: "Este proyecto no tiene repositorios git con remoto en GitHub." } : null;
        if (e) body.push(emptyState(c, `gh-${this.kind}-empty`, e)); // T41 / S31: title + note (was a one-line note)
      }
      foot = `Solo lectura · cuenta activa de gh${d.me ? ` (${d.me})` : ""} · ${m.total} abiertos · ${ago(d.at, now)}`;
    }
    return v_flex().id(`gh-${this.kind}-panel`).flex_1().min_h(0)
      .child(v_flex().id(`gh-${this.kind}-scroll`).flex_1().min_h(0).pb(S.gapSection).overflow_y_scrollbar().children(body))
      .child(footnote(c, this.toast || foot));
  }
}

export class PrsTab extends GhTab {
  constructor(host) { super(host, "pr"); }
}

export class IssuesTab extends GhTab {
  constructor(host) { super(host, "issue"); }
}
