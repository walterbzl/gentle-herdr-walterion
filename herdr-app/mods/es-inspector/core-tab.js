// es-inspector/core-tab.js: the `Core` tab of the inspector (gentle-unico T20 / S20): ONLY the important data of the Gentle stack, one card per tool with a status dot,
// 3-5 key lines and, when useful, one safe action: Engram (server, project, observations), GGA (installed, hook in this repo, provider), Skill registry (count, age,
// stale; «Refrescar registry»), Gentle AI (version, RDD mode, open review lineages) and Gentle Shell (version, profile, model / effort, permission mode, home).
// Cheap and cached: everything is read when the tab first shows, with ↻ and again every REFRESH_MS (60 s) ONLY while it shows (one timer armed from render, none
// otherwise). Each block is read on its own (exec with a short timeout) and drawn as soon as it arrives; a missing tool is «no disponible», never an error.
// Read-only except «Refrescar registry» (`gentle-ai skill-registry refresh`, which rewrites the registry file). The data/format logic is core/modelo.js (pure, tested).
// Contract of the inspector's tabs: `new CoreTab(host)`, `render(cx)`, `count()` (the badge: how many cards need attention), `command(name, cx)`, `sync(cx)`.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home, readTextFile } from "herdr";
import { tokens, TOAST_MS } from "./tokens.js";
import { PAD_X, S, statusDot, header, button, footnote, shell, toneColor } from "./ui/kit.js";
import { leafOf } from "./proyecto/modelo.js";
import {
  NA, REFRESH_MS, buildCards, issueCount, parseEngramHealth, parseEngramStats, parseEngramRecent, parseGgaVersion, parseGgaConfig, isGgaHook,
  parseRegistryList, registryStale, parseShellVersion, parseAiVersion, parseRddStatus, parseReviewStatus,
} from "./core/modelo.js";

const ENGRAM_URL = "http://127.0.0.1:7437"; // the local Engram HTTP API (`engram serve`, default port)
const GIT_BASH = "C:/Program Files/Git/bin/bash.exe"; // Engram /stats without ?project= reports 0 (global scope); project names are lowercase.
  // gga is a bash script: it runs through Git's bash on Windows
const MAX_STAT = 120; // skill files whose mtime is compared with the registry's

const fwd = (p) => String(p ?? "").replace(/\\/g, "/");
const safe = async (cmd, args, opts) => {
  try { const r = await exec(cmd, args, opts); return { code: r?.code ?? -1, stdout: String(r?.stdout ?? ""), stderr: String(r?.stderr ?? "") }; } catch (e) { return { code: -1, stdout: "", stderr: String(e?.message ?? e) }; }
};
// the host's fs has exists / readFile but no stat: existence through fs.exists, modification times (ms) through Git's bash `stat` in ONE call (null each when it cannot tell)
const exists = async (p) => { try { return typeof fs.exists === "function" ? Boolean(await fs.exists(p)) : false; } catch { return false; } };
async function mtimes(paths) {
  const list = paths.map(fwd);
  if (!list.length) return [];
  const r = await safe(GIT_BASH, ["-c", 'stat -c "%Y" "$@" 2>/dev/null', "_", ...list], { timeout: 15000 });
  const secs = r.stdout.split(String.fromCharCode(10)).map((s) => s.trim()).filter(Boolean);
  // a missing file prints nothing, which would shift the lines: only trust the answer when every path answered
  return secs.length === list.length ? secs.map((s) => (Number(s) > 0 ? Number(s) * 1000 : null)) : list.map(() => null);
}

export class CoreTab {
  constructor(host) {
    this.host = host ?? null;
    this.data = {}; // block -> read result; absent = not read yet (the card says «Leyendo…»)
    this.at = 0; // when the last full read started
    this.loading = false;
    this.armed = false;
    this.flash = ""; // the result line of an action
    this.flashTone = "muted";
  }

  count() {
    const n = issueCount(buildCards({ ...this.data, home: this.homeDir() }));
    return n > 0 ? String(n) : "";
  }

  homeDir() { try { return fwd(home() ?? ""); } catch { return ""; } }

  // The folder the repo-level checks run in: the project of the inspector, else the first repository the session touched, else home.
  cwd() { return fwd(this.host?.root || this.host?.touchedRoots?.[0] || this.homeDir()); }

  sync(cx) {
    if (!this.at && !this.loading) this.load(cx);
    this.arm(cx);
  }

  // One 60 s timer while the tab shows (render calls this): it reads again if the tab still shows and re-arms through the next render.
  arm(cx) {
    if (this.armed) return;
    this.armed = true;
    try {
      cx.timer.after(REFRESH_MS, (cx2) => {
        this.armed = false;
        if (this.host?.tab === "core") this.load(cx2);
      });
    } catch { this.armed = false; }
  }

  command(name, cx) {
    if (name === "refresh") { this.load(cx, true); cx.notify(); }
  }

  load(cx, force = false) {
    if (this.loading) return;
    if (!force && this.at && Date.now() - this.at < REFRESH_MS - 1000) return;
    this.loading = true;
    this.at = Date.now();
    const cwd = this.cwd();
    const put = (key, value, cx2) => { this.data[key] = value; try { cx2.notify(); } catch { /* gone */ } };
    cx.spawn(async (cx2) => {
      const jobs = [
        this.readEngram(cwd).then((v) => put("engram", v, cx2)),
        this.readGga(cwd).then((v) => put("gga", v, cx2)),
        this.readRegistry(cwd).then((v) => put("registry", v, cx2)),
        this.readAi(cwd).then((v) => put("ai", v, cx2)),
        this.readShell().then((v) => put("shell", v, cx2)),
      ];
      await Promise.allSettled(jobs);
      this.loading = false;
      try { cx2.notify(); } catch { /* gone */ }
    });
  }

  // ---- reads (each one resolves to a plain object; never throws) ----

  async readEngram(cwd) {
    const proj = this.host?.root || this.host?.touchedRoots?.[0] || this.host?.feed?.project?.cwd || this.host?.feed?.identity?.cwd || "";
    const project = proj ? leafOf(proj) : null;
    try {
      const h = await safe("curl", ["-s", "-m", "3", "-w", "\n%{http_code} %{time_total}", `${ENGRAM_URL}/health`], { timeout: 6000 });
      const health = h.code === 0 || h.stdout ? parseEngramHealth(h.stdout) : { ok: false, error: h.stderr.split(/\r?\n/)[0] || "sin respuesta" };
      if (!health.ok) return { ok: false, error: health.error || "sin respuesta", project, observations: null, lastAt: null, ms: null, version: null };
      const [st, rc] = await Promise.all([
        safe("curl", ["-s", "-m", "3", `${ENGRAM_URL}/stats${project ? `?project=${encodeURIComponent(project.toLowerCase())}` : ""}`], { timeout: 6000 }),
        safe("curl", ["-s", "-m", "3", `${ENGRAM_URL}/observations/recent?limit=5${project ? `&project=${encodeURIComponent(project)}` : ""}`], { timeout: 6000 }),
      ]);
      const stats = parseEngramStats(st.stdout);
      return { ok: true, ms: health.ms, version: health.version, project, observations: stats ? stats.observations : null, lastAt: parseEngramRecent(rc.stdout), error: null };
    } catch (e) { return { ok: false, error: String(e?.message ?? e).split(/\r?\n/)[0], project, observations: null, lastAt: null, ms: null, version: null }; }
  }

  // gga is a bash script (no .exe): Git's bash runs it; its config is read from the repo (the project file wins over the global one).
  async runGga(args, cwd) {
    const script = `${this.homeDir()}/bin/gga`;
    const viaBash = await safe(GIT_BASH, [script, ...args], { cwd, timeout: 15000 }); // Git's bash (outside the home: not stat-able, so just try it)
    if (viaBash.code === 0 || viaBash.stdout) return viaBash;
    const viaPath = await safe("gga", args, { cwd, timeout: 15000 });
    return viaPath.code === 0 || viaPath.stdout ? viaPath : { ...viaPath, stderr: viaPath.stderr || viaBash.stderr };
  }

  async readGga(cwd) {
    try {
      const v = await this.runGga(["version"], cwd);
      const version = parseGgaVersion(v.stdout);
      if (v.code !== 0 && !version) return { installed: false, version: null, hook: null, provider: null, error: v.stderr.trim().split(/\r?\n/)[0] || null };
      const cfg = parseGgaConfig((await this.runGga(["config"], cwd)).stdout);
      let hook = null;
      if (cwd && cwd !== this.homeDir()) {
        const gp = await safe("git", ["rev-parse", "--git-path", "hooks"], { cwd, timeout: 5000 });
        if (gp.code === 0 && gp.stdout.trim()) {
          let dir = fwd(gp.stdout.trim().split(/\r?\n/)[0]);
          if (!/^([A-Za-z]:)?\//.test(dir)) dir = `${cwd}/${dir}`;
          let text = null;
          try { text = await readTextFile(`${dir}/pre-commit`); } catch { text = null; }
          hook = isGgaHook(text);
        }
      }
      return { installed: true, version, hook, provider: cfg.provider };
    } catch { return { installed: false, version: null, hook: null, provider: null }; }
  }

  // The registry file is the project's (`.atl/skill-registry.md`) when it has one, else the user's (~/.atl). Stale = a skill file is newer than it.
  async readRegistry(cwd) {
    try {
      const l = await safe("gentle-ai", ["skill-registry", "list", "--json"], { cwd, timeout: 20000 });
      const list = l.code === 0 ? parseRegistryList(l.stdout) : null;
      if (!list) return { count: null, scopes: {}, mtime: null, stale: false, path: null, error: l.stderr.split(/\r?\n/)[0] || NA };
      const h = this.homeDir();
      const dir = cwd && await exists(`${cwd}/.atl/skill-registry.md`) ? cwd : h;
      const path = `${dir}/.atl/skill-registry.md`;
      const has = await exists(path);
      let mtime = null, stale = has ? null : true; // null = cannot tell (no Git bash)
      if (has) {
        const [m, ...skills] = await mtimes([path, ...list.paths.slice(0, MAX_STAT)]);
        mtime = m ?? null;
        if (mtime !== null) stale = registryStale(mtime, skills);
      }
      return { count: list.count, scopes: list.scopes, mtime, stale, has, path: has ? path : null, dir, error: null };
    } catch (e) { return { count: null, scopes: {}, mtime: null, stale: false, path: null, error: String(e?.message ?? e).split(/\r?\n/)[0] }; }
  }

  async readAi(cwd) {
    try {
      const v = await safe("gentle-ai", ["--version"], { cwd, timeout: 10000 });
      const version = v.code === 0 ? parseAiVersion(v.stdout) : null;
      if (!version) return { version: null, rdd: null, lineages: null, repo: null };
      const mode = this.host?.rdd?.effective
        ? { effective: this.host.rdd.effective, source: this.host.rdd.source ?? null }
        : parseRddStatus((await safe("gentle-ai", ["review", "mode", "status", "--cwd", cwd, "--json"], { cwd, timeout: 15000 })).stdout);
      // the open review lineages: the first checkout that answers (bare repositories have no working tree)
      let lineages = null, repo = null;
      const cands = [...new Set([this.host?.feed?.changes?.worktrees?.[0]?.root, this.host?.root, ...(this.host?.touchedRoots ?? [])].filter(Boolean).map(fwd))].slice(0, 3);
      for (const c of cands) {
        const r = await safe("gentle-ai", ["review", "status", "--cwd", c], { cwd: c, timeout: 15000 });
        const st = r.code === 0 ? parseReviewStatus(r.stdout) : null;
        if (st) { lineages = st.lineages; repo = c; break; }
      }
      return { version, rdd: mode, lineages, repo };
    } catch { return { version: null, rdd: null, lineages: null, repo: null }; }
  }

  async readShell() {
    const f = this.host?.feed ?? null;
    const session = f ? { profile: f.model?.profile?.name ?? f.profiles?.active ?? null, model: bare(f.model?.id), effort: f.model?.effort ?? null, permission: f.permission?.mode ?? (f.permission?.yolo ? "yolo" : null), home: f.identity?.agentDir ?? null } : {};
    try {
      const bin = `${this.homeDir()}/AppData/Local/gentle-shell/bin/gentle-shell.cmd`;
      const v = await safe("cmd.exe", ["/d", "/c", bin.split("/").join(String.fromCharCode(92)), "--version"], { timeout: 15000 });
      const ver = v.code === 0 ? parseShellVersion(v.stdout) : { version: null, pi: null, home: null };
      return { version: ver.version, pi: ver.pi, ...session, home: session.home ?? ver.home, session: Boolean(f) };
    } catch { return { version: null, pi: null, ...session, session: Boolean(f) }; }
  }

  // «Refrescar registry»: `gentle-ai skill-registry refresh` in the folder whose registry it rewrites; the card re-reads when it ends.
  refreshRegistry(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    this.flash = "Refrescando el registry…";
    this.flashTone = "muted";
    cx.notify();
    const dir = this.data.registry?.dir || this.cwd();
    cx.spawn(async (cx2) => {
      const r = await safe("gentle-ai", ["skill-registry", "refresh"], { cwd: dir, timeout: 120000 });
      this.refreshing = false;
      this.flash = r.code === 0 ? "Registry refrescado." : `No se pudo refrescar: ${(r.stderr || r.stdout || `código ${r.code}`).trim().split(/\r?\n/)[0]}`;
      this.flashTone = r.code === 0 ? "ok" : "err";
      this.data.registry = await this.readRegistry(this.cwd());
      try { cx2.notify(); cx2.timer.after(this.flashTone === "err" ? TOAST_MS.error : TOAST_MS.short, (cx3) => { this.flash = ""; cx3.notify(); }); } catch { /* gone */ }
    });
  }

  runAction(a, cx) {
    if (a.id === "registry-refresh") return this.refreshRegistry(cx);
    if (a.text) {
      try { cx.write_to_clipboard(a.text); this.flash = `Copiado: ${a.text}`; this.flashTone = "ok"; } catch (e) { this.flash = `No se pudo copiar: ${String(e?.message ?? e)}`; this.flashTone = "err"; }
      cx.notify();
      try { cx.timer.after(TOAST_MS.short, (cx3) => { this.flash = ""; cx3.notify(); }); } catch { /* none */ }
    }
  }

  // ---- drawing ----

  cardView(c, k, cx) {
    const tone = k.loading ? "muted" : k.tone;
    const rows = k.loading
      ? [div().id(`core-${k.id}-wait`).flex_none().text_size(S.body).line_height(S.lhBody).text_color(c.muted).child("Leyendo…")]
      : k.lines.map((l, i) => h_flex().id(`core-${k.id}-l${i}`).flex_none().min_w(0).gap(10).items_start()
        .child(div().flex_none().w(124).text_size(S.body).line_height(S.lhBody).text_color(c.muted).child(l.k))
        .child(div().flex_1().min_w(0).text_size(S.body).line_height(S.lhBody).text_color(l.tone === "muted" ? c.muted : toneColor(c, l.tone ?? "text")).when(l.mono, (el) => el.font_family(c.mono)).child(l.v)));
    const head = h_flex().id(`core-${k.id}-head`).flex_none().min_w(0).gap(10).items_center()
      .child(statusDot(c, tone === "err" ? "err" : tone))
      .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(S.h2).line_height("20px").text_color(c.text).child(k.title));
    const body = v_flex().id(`core-${k.id}`).flex_none().min_w(0).mx(PAD_X).mt(S.gapSection - 6).p(14).gap(8).rounded(0).border(1).border_color(c.line).bg(c.surface).child(head).children(rows);
    if (k.action && !k.loading) {
      body.child(h_flex().id(`core-${k.id}-act`).flex_none().pt(2).child(button(c, `core-${k.id}-btn`, this.refreshing && k.action.id === "registry-refresh" ? "Refrescando…" : k.action.label, {
        small: true, tip: k.action.tip, disabled: Boolean(this.refreshing) && k.action.id === "registry-refresh", onClick: (_e, cx2) => { cx2.stop_propagation(); this.runAction(k.action, cx2); },
      })));
    }
    return body;
  }

  render(cx) {
    const c = tokens();
    this.sync(cx);
    const root = this.host?.root ?? "";
    const name = root ? leafOf(root) : "";
    const head = header(c, "core-head", name ? `Core · ${name}` : "Core", { tip: "Vuelve a leer Engram, GGA, el registry, Gentle AI y Gentle Shell", tipTitle: root || "", onRefresh: (_e, cx2) => this.command("refresh", cx2) });
    const cards = buildCards({ ...this.data, home: this.homeDir() });
    const body = cards.map((k) => this.cardView(c, k, cx));
    const age = this.at ? `leído ${clock(this.at)} · se actualiza cada 60 s mientras está abierto` : "leyendo…";
    const foot = this.flash ? footnote(c, this.flash, { tone: this.flashTone === "muted" ? null : this.flashTone }) : footnote(c, age);
    return shell(c, "core-panel", [head], body, [foot]);
  }
}

// HH:MM:SS, 24 hours
const clock = (ms) => { const d = new Date(ms); const p = (n) => String(n).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

function bare(id) {
  return typeof id === "string" && id ? id.slice(id.lastIndexOf("/") + 1).replace(/^claude-/, "") : null;
}
