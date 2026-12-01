// es-inspector/servers-section.js: the project's servers, shown ABOVE the log list of the inspector's Logs tab
// (flujo-agentes S39 / T44; it was the separate right-column `Servidores` block of es-servers, S6 / C10).
// One box per dev server that `flujo/flujo-server.ps1` started as a Herdr terminal (labels flujo.role / flujo.root,
// found with terminals() and matched to the project by servers-logic.js pickServers: the same C17 / C30 rules as before):
// `SV BE` / `SV FE`, its state, its port, and Copiar URL / Ver / Detener (asks first, es-confirm) / Reiniciar.
// T12b (S5 e / f): the section is the `Servidores` BAR of the Logs tab: one compact, identical card per server (BE and FE alike),
// `Copiar URL` copies the server's URL (servers-logic.js serverUrl; ✓ flash) and `Ver todos` selects the merged BE + FE log ("Todos").
// A role with no flujo server but a live external one (C18 / S12: flujo/sesiones/<slug>-externos.json, <slug> = project identity) shows
// `Corriendo fuera del flujo · puerto <n>`; a project with no server at all shows ONE compact line + the neutral hint (the session starts the servers).
// T24 (S24): servers the agent started as Gentle background JOBS (no Herdr terminal, no flujo label) are cards too: servers-jobs.js ties the focused session's
// running jobs (the feed the Workers tab shows) to LISTENING ports (process tree / job folder / job log), `refreshJobs` caches that at most every PROBE_MIN_MS, and a
// port a flujo server already shows is not repeated. Cards: Copiar URL / Ver salida (Workers' own output window) / Detener (Workers' cancel_job, asks first).
// Detener and Reiniciar run `flujo-server.ps1 stop|restart` (the panel and the agents share one path).
// The log lines themselves are the Logs tab's list below (source chips SV BE / SV FE); the heartbeat that keeps the shared
// `flujo.logs` fresh is still published by the es-servers mod (see its main.js). Nothing here polls on its own: LogsTab
// calls `refreshExt` from its 2 s chain, which only runs while the Logs tab shows. The pure parts are in ./servers-logic.js,
// a byte-identical copy of es-servers/logic.js (test: flujo/tests/panel/t44.test.mjs).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, home, appHome, readTextFile, shared, openOverlay } from "herdr";
import { juntosSpec } from "./juntos.js"; // L45: «Ver juntos», the BE and FE terminals side by side
import { confirm } from "./actions.js";
import { S, button, card, chip, badge as statusBadge, statusDot } from "./ui/kit.js";
import { ALL, serverId } from "./model.js";
import { jobsOfProject, parseProbe, probeScript, attributeJobs, dropKnown, jobRole, PROBE_MIN_MS } from "./servers-jobs.js"; // T24 (S24): servers started as Gentle background jobs
import { ROLES, serverUrl, publishedUrl, EXTERNAL_NOTE, EXTERNAL_RECHECK_MS, pickServers, pickRoot, otherProjects, othersText, stateInfo, titleText, serverPort, stopTitle, stopDetail, externalFolders, parseExternos, pickExternals, pidAlive, externalTitle, externalDetail } from "./servers-logic.js";

// gentle-unico T3 (S1, S12): the servers are started by the Gentle Shell session itself (no flow, no button): a neutral hint.
export const SERVERS_HINT = "Los servidores los inicia la sesión de Gentle Shell (por ejemplo «npm run dev»); aquí aparecen cuando corren.";
export const emptyServerText = (role) => `Sin servidor ${role}: la sesión lo inicia cuando haga falta.`;

// ---- T10 (S14 / L14): the Servidores tab's pure model --------------------------------------------------------------------------------
// One block per server: dot, Backend / Frontend, a tech chip (from the component stack of the project, else guessed from the server's log), the URL
// line, a Running badge and Copiar URL / Ver / Detener / Reiniciar. LOGS below: segmented Todos | BE | FE, level chips, rows dot · time · [BE]/[FE] · level · message.
export const roleName = (role) => ({ BE: "Backend", FE: "Frontend" }[role] ?? String(role ?? ""));
const ROLE_OF = { BE: "backend", FE: "frontend" };
// The first technology that is not tooling of the project's first component with that role (proyecto = buildProyecto's data), else a guess from
// the server's own log text (the .NET host, Vite, Next…), else "".
const LOG_TECH = [[/Microsoft\.Hosting|Now listening on/i, ".NET"], [/VITE v?\d/i, "Vite"], [/Next\.js|ready - started server/i, "Next.js"], [/webpack|Compiled successfully/i, "Webpack"], [/uvicorn|Application startup complete/i, "FastAPI"], [/Spring Boot|Tomcat started/i, "Spring"], [/Express|listening on port/i, "Node"]];
export function techOf(role, proyecto, raw) {
  const want = ROLE_OF[role];
  for (const repo of proyecto?.repos ?? []) {
    for (const comp of repo.components ?? []) {
      if (comp.role !== want) continue;
      const t = (comp.techs ?? []).find((x) => x.cat !== "herramientas");
      if (t) return String(t.label);
    }
  }
  const text = String(raw ?? "");
  return LOG_TECH.find(([re]) => re.test(text))?.[1] ?? "";
}
// The state badge of a server terminal.
export function badgeOf(term) {
  if (term?.state === "live") return { word: "Running", kind: "work" };
  const code = term?.exit_code;
  if (code === 0) return { word: "Stopped", kind: "done" };
  return { word: code != null ? `Stopped · ${code}` : "Stopped", kind: "fail" };
}
export const SEGMENTS = [{ id: ALL, label: "Todos" }, { id: serverId("BE"), label: "BE" }, { id: serverId("FE"), label: "FE" }];
const CHIP_TONE = { ERROR: "err", WARN: "warn", INFO: "info" };
export const levelChips = (counts) => ["ERROR", "WARN", "INFO"].map((level) => ({ level, count: counts?.[level] ?? 0, tone: CHIP_TONE[level] }));
// T32 (S30): a job server's rows are tagged like a flujo server's ([BE] / [FE]); a job of neither side shows [J].
export const rowTag = (label) => { const s = String(label ?? ""); const m = /^(?:SV|JOB)\s+(\w+)$/.exec(s); return m ? `[${m[1]}]` : s === "JOB" ? "[J]" : s; };
export const OUTPUTS_MIN_MS = 15000; // T32: the session file is searched for job log paths at most this often (only while a job server still lacks its path)
export const rowTone = (level) => (level === "ERROR" || level === "FATAL" ? "err" : level === "WARN" ? "warn" : null);
// The tab's badge: the project's servers (flujo ones plus the live external ones of the roles the flujo does not run).
// T24: plus the job servers the cards show (already deduped against the flujo ports by ServersSection.jobList).
export const serverCount = (list, extRoles, jobs = 0) => String(list.length + Object.keys(extRoles ?? {}).filter((r) => !list.some((s) => s.role === r)).length + (Number(jobs) || 0));
const COPIED_MS = 1500;
// S17 (user stack trace: stripAnsi <- serverUrl <- url <- box, "could not be re-rendered: interrupted"): the URL and the port are worked out from the END of the
// server's log (and its first lines, where the host prints where it listens), never from the whole text, and not on every frame: a server whose address
// is known is not scanned again; one that has none yet is looked at most every SCAN_MIN_MS.
export const SCAN_TAIL_BYTES = 32768;
export const SCAN_HEAD_BYTES = 8192;
export const SCAN_TAIL_LINES = 200;
export const SCAN_MIN_MS = 2000;
export function scanText(raw) {
  const s = String(raw ?? "");
  if (s.length <= SCAN_TAIL_BYTES + SCAN_HEAD_BYTES) return s;
  const tail = s.slice(-SCAN_TAIL_BYTES).split("\n").slice(-SCAN_TAIL_LINES).join("\n");
  return `${s.slice(0, SCAN_HEAD_BYTES)}\n${tail}`;
} // how long Copiar URL shows ✓
const firstLine = (s) => String(s ?? "").trim().split(/\r?\n/)[0];

export class ServersSection {
  constructor() {
    this.busy = new Map(); // terminal address -> "Deteniendo…" | "Reiniciando…"
    this.error = null;
    this.ext = null; // { key, byRole } the live external servers of the project
    this.extLoading = false;
    this.alive = new Map(); // pid -> { at, ok } last tasklist answer
    this.ports = new Map(); // terminal address -> port once seen (the line that said it may scroll out of the log window)
    this.urls = new Map(); // terminal address -> URL once seen (same reason)
    this.copiedAt = new Map(); // terminal address -> when Copiar URL last copied (the ✓ flash)
    this.scanned = new Map(); // terminal address -> { at, url, port }: the bounded log scan (see scanText)
    this.jobs = null; // T24: { root: project root, list: attributeJobs() } the servers of the focused session's background jobs
    this.jobsAt = 0; // when the job probe last started (PROBE_MIN_MS)
    this.jobsBusy = false;
    this.copied = new Map(); // job id -> when Copiar URL last copied
    this.logPaths = new Map(); // T32: job id -> its job-N.log (from the session file, host.workers.jobOutputs); a job's path never changes
    this.outputsAt = 0;
  }

  // T32 (S30): the job servers whose output the LOGS list reads: the deduped cards' list with their log path.
  // -> [{ id, path, role, title }] (role from jobRole: "BE" | "FE" | null).
  jobSources(knownPorts = []) {
    return this.jobList(knownPorts).map((s) => ({ id: s.id, path: s.logPath || this.logPaths.get(s.id) || "", role: jobRole(s), title: s.title })).filter((j) => j.path);
  }

  // T32: the job servers the process tree explained have no log path yet (the probe never reads the session file for them): look the paths up in the session
  // file once (cached per job; at most every OUTPUTS_MIN_MS while one is still missing).
  async fillLogPaths(list, host) {
    const missing = (list ?? []).filter((s) => !s.logPath && !this.logPaths.has(s.id));
    if (missing.length && Date.now() - this.outputsAt >= OUTPUTS_MIN_MS && typeof host?.workers?.jobOutputs === "function") {
      this.outputsAt = Date.now();
      let outputs = null;
      try { outputs = await host.workers.jobOutputs(); } catch { outputs = null; }
      for (const [id, o] of outputs ?? []) if (o?.path) this.logPaths.set(String(id), String(o.path));
    }
    return (list ?? []).map((s) => (s.logPath ? s : { ...s, logPath: this.logPaths.get(s.id) ?? "" }));
  }

  // A different project starts clean.
  reset() {
    this.ext = null;
    this.jobs = null;
    this.jobsAt = 0;
    this.error = null;
    this.scanned.clear();
  }

  // Is this pid still running under that name? Asked of `tasklist` at most every EXTERNAL_RECHECK_MS.
  async isAlive(e) {
    const hit = this.alive.get(e.pid);
    if (hit && Date.now() - hit.at < EXTERNAL_RECHECK_MS) return hit.ok;
    let ok = false;
    try {
      const r = await exec("tasklist", ["/FI", `PID eq ${e.pid}`, "/NH", "/FO", "CSV"], { timeout: 10000 });
      ok = pidAlive(r.stdout, e.pid, e.process);
    } catch { ok = false; }
    this.alive.set(e.pid, { at: Date.now(), ok });
    return ok;
  }

  // Reads the externos file of the project and keeps the entries whose pid is alive (C18). Called while the Logs tab shows.
  refreshExt(cx, root) {
    if (!root || this.extLoading) return;
    let h = "";
    try { h = home(); } catch { h = ""; }
    this.extLoading = true;
    cx.spawn(async (cx) => {
      const next = { key: root, byRole: {} };
      try {
        const dir = `${String(appHome()).replace(/\\/g, "/")}/flujo/sesiones`;
        const files = [];
        for (const f of externalFolders(root, h)) {
          const text = await readTextFile(`${dir}/${f.slug}-externos.json`);
          if (text != null) files.push({ folder: f.folder, data: parseExternos(text) });
          // B-M2: the file of before the identity (`<leaf>-externos.json`, until flujo-server.ps1 moves it) only counts for
          // entries that name their root (pickExternals then keeps this project's); one that names none is nobody's.
          const old = f.legacySlug && f.legacySlug !== f.slug ? await readTextFile(`${dir}/${f.legacySlug}-externos.json`) : null;
          if (old != null) {
            const data = Object.fromEntries(Object.entries(parseExternos(old)).filter(([, e]) => e.root));
            if (Object.keys(data).length) files.push({ folder: f.folder, data });
          }
        }
        const pick = pickExternals(files, [], root);
        if (pick) for (const [role, e] of Object.entries(pick.byRole)) if (await this.isAlive(e)) next.byRole[role] = e;
      } catch { /* none shown until the next poll */ }
      const same = this.ext && JSON.stringify(this.ext) === JSON.stringify(next);
      this.ext = next;
      this.extLoading = false;
      if (!same) cx.notify();
    });
  }

  // Detener asks first (es-confirm; its confirm comes back to the inspector's command loop); Reiniciar does not.
  askStop(s) {
    confirm("es-inspector", { title: stopTitle(s.role), detail: stopDetail(s.role, s.term), height: 230, confirmLabel: "Detener" }, (cx) => this.act(s, "stop", cx));
  }

  // Detener / Reiniciar: flujo-server.ps1 does the work (same as the agents), the box says what it is doing.
  act(s, kind, cx) {
    const address = s.term.address;
    if (this.busy.has(address)) return;
    const root = s.term.labels?.["flujo.root"] ?? s.term.cwd;
    this.busy.set(address, kind === "stop" ? "Deteniendo…" : "Reiniciando…");
    this.error = null;
    cx.notify();
    const script = `${String(appHome()).replace(/\\/g, "/")}/flujo/flujo-server.ps1`;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, kind, "-Role", s.role, "-Root", root], { timeout: 60000 });
        if (r.code !== 0) this.error = firstLine(r.stderr) || firstLine(r.stdout) || `flujo-server ${kind} falló`;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy.delete(address);
      cx.notify();
    });
  }

  // T12b: the URL of a server (serverUrl: http://localhost:<port>, or its --host / https from the log), remembered like the port.
  // The log the tab holds is only the bounded tail es-servers published, so the url es-servers worked out from its 300 lines
  // (`flujo.logs`.<root>.<role>.url) is the second source.
  url(s, raw) {
    const address = s.term.address;
    if (!this.urls.has(address)) {
      let pub = null;
      try { pub = publishedUrl(shared("flujo.logs"), s.term.labels?.["flujo.root"] ?? s.term.cwd, s.role, s.term.name); } catch { pub = null; }
      const u = this.scan(s, raw).url ?? pub;
      if (u) this.urls.set(address, u);
    }
    return this.urls.get(address) ?? null;
  }

  // The bounded, throttled scan of a server's log: { url, port }; what was found stays (see scanText).
  scan(s, raw) {
    const address = s.term.address;
    const hit = this.scanned.get(address);
    const now = Date.now();
    if (hit && (hit.url || hit.port || now - hit.at < SCAN_MIN_MS)) return hit;
    const text = scanText(raw);
    const next = { at: now, url: serverUrl(s.term, text) ?? null, port: serverPort(s.term, text) ?? null };
    this.scanned.set(address, next);
    return next;
  }

  // ---- T24 (S24): servers started as background jobs ----

  setJobs(root, list) { this.jobs = { root, list: list ?? [] }; }
  jobsFor(root) { return this.jobs && this.jobs.root === root ? this.jobs.list : null; }
  // The job servers to show: those whose port no flujo / external server already shows (one card per port).
  jobList(knownPorts = []) { return dropKnown(this.jobs?.list ?? [], knownPorts); }

  // The ports the flujo servers (their cards) and the external ones show now, for the dedupe.
  knownPorts(list, rawOf, extRoles = {}) {
    const out = [];
    for (const s of list ?? []) { const p = this.port(s, rawOf(s.role, s.term.address)); if (p) out.push(p); }
    for (const e of Object.values(extRoles ?? {})) if (e?.port) out.push(Number(e.port));
    return out;
  }

  // Reads the focused session's running jobs (the feed the Workers tab shows) and, at most every PROBE_MIN_MS and only while one runs, ties them to LISTENING ports
  // (servers-jobs.js: ONE PowerShell probe; the job logs are read only for the jobs the process tree did not explain). Called from LogsTab.sync (the badge) and its chain.
  refreshJobs(cx, host, root) {
    if (!root || this.jobsBusy) return;
    const feed = host?.feed ?? null;
    const jobs = jobsOfProject(feed, root);
    if (!jobs.length) {
      if (this.jobs?.list?.length || this.jobs?.root !== root) { this.setJobs(root, []); try { cx.notify(); } catch { /* gone */ } }
      return;
    }
    const now = Date.now();
    if (this.jobs?.root === root && now - this.jobsAt < PROBE_MIN_MS) return;
    this.jobsAt = now;
    this.jobsBusy = true;
    const pid = Number(feed?.identity?.pid);
    cx.spawn(async (cx) => {
      let list = null;
      try {
        if (Number.isInteger(pid) && pid > 0) {
          const r = await exec("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", probeScript(pid)], { timeout: 20000 });
          const probe = r?.code === 0 ? parseProbe(r.stdout) : null;
          if (probe) {
            list = attributeJobs({ jobs, probe, sessionPid: pid, root, logs: new Map(), outputs: new Map() });
            const left = jobs.filter((j) => !list.some((s) => s.id === j.id));
            if (left.length) {
              const outputs = await host?.workers?.jobOutputs?.();
              const logs = new Map();
              for (const j of left) { const text = await this.readLog(outputs?.get?.(j.id)?.path); if (text) logs.set(j.id, text); }
              if (logs.size) list = attributeJobs({ jobs, probe, sessionPid: pid, root, logs, outputs: outputs ?? new Map() });
              for (const [id, o] of outputs ?? []) if (o?.path) this.logPaths.set(String(id), String(o.path));
            }
            list = await this.fillLogPaths(list, host); // T32: the LOGS list reads each job server's job-N.log
          }
        }
      } catch { list = null; }
      this.jobsBusy = false;
      if (list === null) { if (this.jobs?.root !== root) this.setJobs(root, []); return; } // a failed probe keeps what was shown
      if (!(this.jobs?.root === root && JSON.stringify(this.jobs.list) === JSON.stringify(list))) { this.setJobs(root, list); cx.notify(); }
    });
  }

  // The head and the tail of a job log (its URL line is printed early, the latest lines last), never the whole file.
  async readLog(file) {
    if (!file) return "";
    try {
      const r = await exec("tail", ["-c", "40000", file], { timeout: 8000 });
      if (r && r.code === 0 && typeof r.stdout === "string") return r.stdout;
    } catch { /* the fallback below */ }
    try { const whole = await readTextFile(file); return String(whole ?? "").slice(-40000); } catch { return ""; }
  }

  isJobCopied(id) { const at = this.copied.get(id); return at !== undefined && Date.now() - at < COPIED_MS; }

  copyJobUrl(s, cx) {
    cx.write_to_clipboard(s.url);
    this.copied.set(s.id, Date.now());
    cx.notify();
    try { cx.timer.after(COPIED_MS + 50, (cx2) => { cx2.notify(); }); } catch { /* the next redraw clears it */ }
  }

  // Detener asks first (es-confirm) and then runs the Workers tab's own cancel_job (the one owner action; nothing new is killed from here).
  askStopJob(host, s) {
    confirm("es-inspector", { title: "Detener servidor del trabajo", detail: [`Trabajo: ${s.id} · ${s.title}`, `Puerto: ${s.port}`, "", "Se detiene con el mismo «Detener» de Workers (cancel_job)."].join("\n"), height: 230, confirmLabel: "Detener" },
      (cx) => host?.owner?.(`job-${s.id}`, "cancel_job", { id: s.id }, cx, host.feed));
  }

  isCopied(address) {
    const at = this.copiedAt.get(address);
    return at !== undefined && Date.now() - at < COPIED_MS;
  }

  // Copiar URL: the URL to the clipboard, a ✓ for COPIED_MS (a timer redraws once it is over). No port known yet: nothing to copy.
  copyUrl(s, cx) {
    const address = s.term.address;
    const url = this.urls.get(address);
    if (!url) return;
    cx.write_to_clipboard(url);
    this.copiedAt.set(address, Date.now());
    cx.notify();
    try { cx.timer.after(COPIED_MS + 50, (cx2) => { cx2.notify(); }); } catch { /* the next redraw clears it */ }
  }

  // ---- drawing ----

  port(s, raw) {
    const address = s.term.address;
    if (!this.ports.has(address)) {
      const p = this.scan(s, raw).port ?? (Number(/:(\d{2,5})$/.exec(this.url(s, raw) ?? "")?.[1]) || null);
      if (p) this.ports.set(address, p);
    }
    return this.ports.get(address) ?? null;
  }

  // One block per server (T10 / S14; L33 polish): line 1 dot · Backend|Frontend · tech chip · Running badge (right, green border); line 2 the URL (mono);
  // line 3 Copiar URL / Ver / Detener (asks first) / Reiniciar as 1px rounded buttons.
  box(c, s, raw, tech = "") {
    const address = s.term.address;
    const badge = badgeOf(s.term);
    const busy = this.busy.get(address);
    const port = this.port(s, raw);
    const url = this.url(s, raw);
    const copied = this.isCopied(address);
    const tone = { work: "ok", done: "muted", fail: "err" }[badge.kind] ?? "muted";
    return card(c, `sv-${address}`, { mx: 0, p: 14, gap: 10 })
      .tooltip(`${s.term.name} · ${s.term.cwd ?? ""}`)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(statusDot(c, tone))
        .child(div().flex_none().font_weight(600).text_size(13).line_height("19.5px").text_color(c.text).child(roleName(s.role)))
        .when(Boolean(tech), (el) => el.child(chip(c, tech, { max: 110, tip: "Tecnología del componente" })))
        .child(div().flex_1().min_w(0))
        .child(statusBadge(c, busy ?? badge.word, { tone, tip: s.term.state === "live" ? "El servidor corre" : "El servidor ya no corre" })))
      .child(div().flex_none().min_w(0).truncate().font_family(c.mono).text_size(13).line_height("18px").text_color(url ? c.muted : c.faint).tooltip("URL del servidor").child(url ?? (port !== null ? `:${port}` : "Aún sin URL")))
      .child(h_flex().flex_none().min_w(0).gap(8).items_center().flex_wrap()
        .child(button(c, `copy-${address}`, copied ? "✓ Copiado" : "Copiar URL", { disabled: !url, tip: url ? `Copia ${url}` : "Aún no se conoce el puerto del servidor", onClick: (_e, cx) => this.copyUrl(s, cx) }))
        .child(button(c, `peek-${address}`, "Ver", { tip: "Abre la terminal del servidor sobre la pestaña", onClick: () => run("terminal.peek", { terminal: address }) }))
        .child(button(c, `stop-${address}`, busy === "Deteniendo…" ? busy : "Detener", { variant: "danger", tip: "Pide confirmar y detiene el servidor (flujo-server stop)", onClick: () => this.askStop(s) }))
        .child(button(c, `restart-${address}`, busy === "Reiniciando…" ? busy : "Reiniciar", { tip: "Lo reinicia con la misma carpeta y comando (flujo-server restart)", onClick: (_e, cx) => this.act(s, "restart", cx) })));
  }

  // «Ver juntos» (L45): the two terminals of the running servers (the first BE and the first FE; else the first two) in one window, side by side.
  juntosPair(list) {
    const live = list.filter((s) => s.term.state === "live");
    const be = live.find((s) => s.role === ROLES[0]), fe = live.find((s) => s.role === ROLES[1]);
    return be && fe ? [be, fe] : live.length >= 2 ? [live[0], live[1]] : null;
  }

  verJuntos(pair, rawOf) {
    const side = (s) => ({ address: s.term.address, label: roleName(s.role), url: this.url(s, rawOf(s.role, s.term.address)) ?? "", tone: "ok" });
    try { openOverlay(juntosSpec(side(pair[0]), side(pair[1]))); } catch (e) { this.error = `No se pudieron abrir las terminales juntas: ${String(e?.message ?? e)}`; }
  }

  // T24: one card per job server, like a flujo server's: dot · title · «job» chip · Running badge, the URL (+ the job id and other ports), Copiar URL / Ver salida / Detener (no «Abrir»: S18 forbids launching programs outside Herdr).
  jobBox(c, s, host) {
    const copied = this.isJobCopied(s.id);
    const stopping = host?.busy === `job-${s.id}`;
    const extra = s.ports.length > 1 ? ` · también ${s.ports.filter((p) => p !== s.port).map((p) => `:${p}`).join(" ")}` : "";
    return card(c, `sv-job-${s.id}`, { mx: 0, p: 14, gap: 10 })
      .tooltip(`${s.id} · ${s.title}${s.pid ? ` · pid ${s.pid}` : ""} · detectado por ${s.via === "proceso" ? "el proceso del trabajo" : "su log"}`)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(statusDot(c, "ok"))
        .child(div().flex_1().min_w(0).truncate().font_weight(600).text_size(13).line_height("19.5px").text_color(c.text).child(s.title))
        .child(chip(c, "job", { max: 110, tip: "Servidor levantado como trabajo en segundo plano de Gentle Shell" }))
        .child(statusBadge(c, stopping ? "Deteniendo…" : "Running", { tone: "ok", tip: "El puerto está en escucha" })))
      .child(div().flex_none().min_w(0).truncate().font_family(c.mono).text_size(13).line_height("18px").text_color(c.muted).tooltip("URL del servidor").child(`${s.url} · ${s.id}${extra}`))
      .child(h_flex().flex_none().min_w(0).gap(8).items_center().flex_wrap()
        .child(button(c, `jcopy-${s.id}`, copied ? "✓ Copiado" : "Copiar URL", { tip: `Copia ${s.url}`, onClick: (_e, cx) => this.copyJobUrl(s, cx) }))
        .child(button(c, `jout-${s.id}`, "Ver salida", { tip: "Muestra la salida del trabajo en vivo, en la ventana de terminal", onClick: (_e, cx) => host?.workers?.openJobOutput?.({ id: s.id, name: s.title }, cx) }))
        .child(button(c, `jstop-${s.id}`, stopping ? "Deteniendo…" : "Detener", { variant: "danger", tip: "Pide confirmar y detiene el trabajo (el mismo Detener de Workers)", onClick: () => this.askStopJob(host, s) })));
  }

  // C18: a role whose server runs outside the flujo: where, who, and where its logs are. No buttons. Same card as a server's.
  externalBox(c, role, e) {
    return card(c, `sv-ext-${role}`, { mx: 0, p: 12, gap: 6 })
      .tooltip(`${externalDetail(e)} · ${EXTERNAL_NOTE}`)
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(c.accent).child(`SV ${role}`))
        .child(div().flex_1().min_w(0).truncate().text_size(13).line_height("18px").text_color(c.text).child(externalTitle(e))))
      .child(div().flex_none().min_w(0).truncate().font_family(c.mono).text_size(12).line_height("16px").text_color(c.muted).child(externalDetail(e)));
  }

  emptyBox(c, role) {
    return card(c, `sv-empty-${role}`, { mx: 0, p: 12, gap: 6 })
      .child(h_flex().flex_none().min_w(0).gap(8).items_center()
        .child(statusDot(c, "faint", { ring: true }))
        .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(12).line_height("16px").text_color(c.accent).child(`SV ${role}`))
        .child(div().flex_1().min_w(0).truncate().text_size(13).line_height("18px").text_color(c.muted).tooltip(emptyServerText(role)).child(emptyServerText(role))));
  }

  // The section for project `root` ("" = none). `terms`: terminals(); `rawOf(role, address)`: the server's raw log text
  // the Logs tab already read (for the port and the URL). No project: nothing (the Logs tab says `Sin proyecto` itself).
  // `opts.tech(role, raw)`: the tech chip of a block (techOf with the project's stack).
  view(c, root, terms, rawOf, opts = {}) {
    if (!root) return null;
    const list = pickServers(terms, root);
    const flowRoot = pickRoot(terms, root);
    const extRoles = this.ext && this.ext.key === root ? this.ext.byRole : {};
    const jobs = opts.host ? this.jobList(this.knownPorts(list, rawOf, extRoles)) : []; // T24 (S24): the servers of background jobs, one card per port
    const boxes = list.length + ROLES.filter((r) => !list.some((s) => s.role === r) && extRoles[r]).length + jobs.length;
    const none = boxes === 0; // no flujo server and no live external one: ONE compact line instead of two empty boxes
    const others = othersText(otherProjects(terms, flowRoot || root));
    // With only job servers there is no BE / FE empty card: the job cards stand alone (a project whose session runs its servers as jobs).
    const roleBoxes = none ? [] : ROLES.flatMap((role) => {
      const mine = list.filter((s) => s.role === role);
      if (mine.length) return mine.map((s) => this.box(c, s, rawOf(role, s.term.address), opts.tech ? opts.tech(role, rawOf(role, s.term.address)) : ""));
      if (extRoles[role]) return [this.externalBox(c, role, extRoles[role])];
      return jobs.length && !list.length ? [] : [this.emptyBox(c, role)];
    });
    const body = [...roleBoxes, ...jobs.map((s) => this.jobBox(c, s, opts.host))];
    const pair = this.juntosPair(list);
    return v_flex().id("sv-section").flex_none().min_w(0).gap(10)
      .when(Boolean(pair), (el) => el.child(h_flex().flex_none().min_w(0).gap(10).items_center().flex_wrap()
        .child(button(c, "sv-juntos", "Ver juntos", { variant: "primary", tip: "Abre las terminales del Backend y del Frontend una al lado de la otra", onClick: () => this.verJuntos(pair, rawOf) }))
        .child(div().flex_1().min_w(0).truncate().text_size(12).line_height("16px").text_color(c.muted).child("Backend y Frontend, lado a lado"))))
      .when(none, (el) => el.child(div().flex_none().text_size(13).line_height("20px").font_weight(600).text_color(c.text).child("Sin servidor")))
      .when(none, (el) => el.child(div().flex_none().min_w(0).text_size(12).line_height("17px").text_color(c.muted).child(SERVERS_HINT)))
      .children(body)
      .when(Boolean(others), (el) => el.child(div().flex_none().min_w(0).text_size(12).line_height("17px").text_color(c.muted).child(others)))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().text_size(13).line_height("18px").text_color(c.err).child(this.error)));
  }
}
