// es-inspector/servers-jobs.js: servers that the agent started as Gentle Shell BACKGROUND JOBS (gentle-unico T24 / S24). Pure (no host module), so node can test it
// (flujo/tests/servers/jobs.test.mjs); servers-section.js runs the one PowerShell probe and caches the answer.
//
// Why the Servidores tab missed them: it only knew terminals labelled `flujo.role` (servers-logic.js pickServers) and `flujo/sesiones/<slug>-externos.json`;
// a job is neither (it has no Herdr terminal), so nothing read the session feed's `jobs.running`.
//
// What a job gives (the same source as the Workers tab: the focused session's desktop feed, workers-tab.js): id, label, startedAt. No pid and no log path
// (the path comes from the session file, host.workers.jobOutputs()). So the job is tied to its process like this (Windows + Git bash, verified live):
//   1. its ROOT process: the child of the session's pid (bash -c "<job command>") created within ms of the job's startedAt;
//   2. the LISTENING ports (Get-NetTCPConnection) whose owner's parent chain reaches that root (authoritative: «proceso»); Git bash's msys layer often breaks the
//      chain (the node server's parent is a bash pid that is gone), so also the owner whose own or ancestors' command line names the folder the job `cd`'d into;
//   3. fallback «log»: the port the job's log says (`http://localhost:N`, `escuchando en :N`), only if it is LISTENING and its owner is not a process of
//      another project (isolation: the owner is unknown, or tied to this job, or it runs from this project's folder).
// Isolation (S15, C30): only the focused session's jobs, and only when that session's cwd is inside the project root (a session at home is nobody's).

import { normPath, stripAnsi, serverPort, serverUrl } from "./servers-logic.js";

export const PROBE_MIN_MS = 5000; // the probe (one Get-CimInstance + Get-NetTCPConnection) runs at most this often, and only while a job runs
const ROOT_BEFORE_MS = 500; // a job's root process is created at most this much BEFORE the feed's startedAt ...
const ROOT_AFTER_MS = 10000; // ... and this much after
const MAX_CHAIN = 16;

// ---- the running jobs of the project ----

// The focused feed's running jobs, when its session works inside `root`. -> [{ id, label, startedAt }]
export function jobsOfProject(feed, root) {
  const r = normPath(root);
  const cwd = normPath(feed?.identity?.cwd);
  if (!r || !cwd || !(cwd === r || cwd.startsWith(`${r}/`))) return [];
  const list = Array.isArray(feed?.jobs?.running) ? feed.jobs.running : [];
  return list.filter((j) => j && (j.id ?? j.uid)).map((j) => ({ id: String(j.id ?? j.uid), label: String(j.label ?? "").replace(/\s+/g, " ").trim() || "trabajo en segundo plano", startedAt: Number(j.startedAt) || 0 }));
}

// ---- the probe ----

// The PowerShell that lists what is needed to tie ports to jobs: the processes under the session (any depth) plus the owners of every LISTEN port and their
// ancestors (name, parent, command line cut at 600, creation time in ms) and the LISTEN ports. Read-only. `sessionPid` must be an integer.
export function probeScript(sessionPid) {
  const sp = Number(sessionPid);
  if (!Number.isInteger(sp) || sp < 1) throw new Error("probeScript: sessionPid must be a positive integer pid");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$sp = ${sp}`,
    "$all = @(Get-CimInstance Win32_Process)",
    "$h = @{}; foreach ($x in $all) { $h[[int]$x.ProcessId] = $x }",
    "$ls = @(Get-NetTCPConnection -State Listen | Select-Object -Property LocalPort,OwningProcess -Unique)",
    "$keep = @{}",
    "foreach ($x in $all) { $c = $x; $n = 0; while ($c -and $n -lt 24) { if ([int]$c.ParentProcessId -eq $sp) { $keep[[int]$x.ProcessId] = 1; break }; $c = $h[[int]$c.ParentProcessId]; $n++ } }",
    "foreach ($l in $ls) { $c = $h[[int]$l.OwningProcess]; $n = 0; while ($c -and $n -lt 16) { $keep[[int]$c.ProcessId] = 1; $c = $h[[int]$c.ParentProcessId]; $n++ } }",
    "$procs = @(foreach ($k in $keep.Keys) { $x = $h[[int]$k]; if ($x -and $x.Name -ne 'conhost.exe') { $cl = [string]$x.CommandLine; [pscustomobject]@{ p = [int]$x.ProcessId; pp = [int]$x.ParentProcessId; n = [string]$x.Name; c = $cl.Substring(0, [Math]::Min(600, $cl.Length)); t = [long]([DateTimeOffset]$x.CreationDate).ToUnixTimeMilliseconds() } } })",
    "$listens = @(foreach ($l in $ls) { [pscustomobject]@{ port = [int]$l.LocalPort; pid = [int]$l.OwningProcess } })",
    "@{ procs = $procs; listens = $listens } | ConvertTo-Json -Compress -Depth 4",
  ].join("; ");
}

const arr = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);
// The probe's JSON -> { procs, listens } (PowerShell prints a single item as an object, none as null) or null when it is not that JSON.
export function parseProbe(stdout) {
  let j;
  try { j = JSON.parse(String(stdout ?? "").replace(/^\uFEFF/, "").trim()); } catch { return null; }
  if (!j || typeof j !== "object") return null;
  const procs = arr(j.procs).filter((x) => Number.isInteger(x?.p)).map((x) => ({ p: x.p, pp: Number(x.pp) || 0, n: String(x.n ?? ""), c: String(x.c ?? ""), t: Number(x.t) || 0 }));
  const listens = arr(j.listens).filter((x) => Number.isInteger(x?.port) && Number.isInteger(x?.pid)).map((x) => ({ port: x.port, pid: x.pid }));
  return { procs, listens };
}

// ---- tying ports to jobs ----

const fwd = (s) => String(s ?? "").replace(/\\+/g, "/").toLowerCase();
// The folder a job's command entered: `cd "X"` / `cd \"X\"` / `cd X` (the first one), normalised; "" when none.
export function jobDir(cmd) {
  const s = String(cmd ?? "");
  const m = /\bcd\s+\\"(.+?)\\"/.exec(s) ?? /\bcd\s+"(.+?)"/.exec(s) ?? /\bcd\s+([^\s&;|"]+)/.exec(s);
  return m ? normPath(m[1]) : "";
}

// Port / url evidence in a job's log: { port, http, url } (`http`: the log gives an http(s) URL or a listening phrase for that very port), or null.
function logEvidence(text) {
  const t = String(text ?? "");
  if (!t.trim()) return null;
  const port = serverPort({}, t);
  if (!port) return null;
  const clean = stripAnsi(t);
  const explicit = new RegExp(`\\bhttps?://[^\\s/]+:${port}\\b`, "i").test(clean) || new RegExp(`\\b(?:escuchando|listening|listen)\\b[^\\n\\d]{0,30}${port}\\b`, "i").test(clean);
  return { port, http: explicit, url: explicit ? serverUrl({}, t) : null };
}

// jobs: [{ id, label, startedAt }] (jobsOfProject); probe: parseProbe's; logs: Map jobId -> log text (may be missing / empty); outputs: Map jobId -> { path }.
// -> [{ id, title, port, ports, url, pid, source: "job", via: "proceso" | "log", logPath, startedAt }] in the order of `jobs`; jobs with no listening port are omitted.
export function attributeJobs({ jobs, probe, sessionPid, root, logs, outputs } = {}) {
  if (!Array.isArray(jobs) || !jobs.length || !probe) return [];
  const procs = new Map(probe.procs.map((x) => [x.p, x]));
  const chainOf = (pid) => {
    const out = [];
    const seen = new Set();
    for (let c = procs.get(pid); c && !seen.has(c.p) && out.length < MAX_CHAIN; c = procs.get(c.pp)) { seen.add(c.p); out.push(c); }
    return out;
  };
  // 1. each job's root process
  const kids = probe.procs.filter((x) => x.pp === Number(sessionPid) && !/^conhost\.exe$/i.test(x.n));
  const taken = new Set();
  const rootOf = new Map();
  for (const j of [...jobs].sort((a, b) => a.startedAt - b.startedAt)) {
    if (!j.startedAt) continue;
    const best = kids.filter((k) => !taken.has(k.p) && k.t - j.startedAt >= -ROOT_BEFORE_MS && k.t - j.startedAt <= ROOT_AFTER_MS)
      .sort((a, b) => Math.abs(a.t - j.startedAt) - Math.abs(b.t - j.startedAt))[0];
    if (best) { taken.add(best.p); rootOf.set(j.id, { ...best, dir: jobDir(best.c) }); }
  }
  // 2. each LISTEN port -> the job whose process it belongs to (tree, else the job's folder)
  const owners = new Map(); // port -> { pid, chain }
  for (const l of probe.listens) if (!owners.has(l.port)) owners.set(l.port, { pid: l.pid, chain: chainOf(l.pid) });
  const tied = new Map(); // port -> jobId
  for (const [port, o] of owners) {
    let hit = null;
    for (const j of jobs) { const r = rootOf.get(j.id); if (r && o.chain.some((x) => x.p === r.p)) { hit = j.id; break; } }
    if (!hit) {
      for (const j of jobs) {
        const r = rootOf.get(j.id);
        if (r?.dir && o.chain.some((x) => x.t >= j.startedAt - ROOT_BEFORE_MS && fwd(x.c).includes(r.dir))) { hit = j.id; break; }
      }
    }
    if (hit) tied.set(port, hit);
  }
  const rootN = normPath(root);
  const mine = (chain, dir) => chain.some((x) => { const c = fwd(x.c); return (rootN && c.includes(rootN)) || (dir && c.includes(dir)); });
  // 3. the entries
  const out = [];
  for (const j of jobs) {
    const treePorts = [...tied].filter(([, id]) => id === j.id).map(([port]) => port).sort((a, b) => a - b);
    const ev = logEvidence(logs?.get?.(j.id));
    let logPort = null;
    if (ev && owners.has(ev.port)) {
      const o = owners.get(ev.port);
      const other = tied.get(ev.port);
      if (other === j.id || (!other && (!o.chain.length || mine(o.chain, rootOf.get(j.id)?.dir)))) logPort = ev.port;
    }
    const ports = [...new Set([...treePorts, ...(logPort ? [logPort] : [])])];
    if (!ports.length) continue;
    const port = logPort && ports.includes(logPort) ? logPort : ports[0];
    const via = treePorts.includes(port) ? "proceso" : "log";
    const http = Boolean(ev && ev.port === port && ev.http);
    out.push({ id: j.id, title: j.label, port, ports, url: http ? ev.url : `localhost:${port}`, pid: owners.get(port)?.pid ?? null, source: "job", via, logPath: outputs?.get?.(j.id)?.path ?? "", startedAt: j.startedAt, cmd: rootOf.get(j.id)?.c ?? "" });
  }
  return out;
}

// T32 (S30): the LOGS segment of a job server, from its title first and then its command: frontend / vite / web -> "FE"; backend / servidor / api / server -> "BE";
// anything else (a proxy, a database) -> null (its output shows only under Todos). The title decides when it names a side («frontend … server» is FE).
const FE_WORDS = /(?:^|[^a-záéíóúñ])(?:frontend|vite|web)(?![a-záéíóúñ])/i;
const BE_WORDS = /(?:^|[^a-záéíóúñ])(?:backend|servidor|api|server)(?![a-záéíóúñ])/i;
const sideOf = (text) => (FE_WORDS.test(String(text ?? "")) ? "FE" : BE_WORDS.test(String(text ?? "")) ? "BE" : null);
export function jobRole(s) { return sideOf(s?.title) ?? sideOf(s?.cmd); }

// One card per port: the servers the flujo (or the external list) already shows come out, and the first job wins a port two jobs share.
export function dropKnown(list, knownPorts = []) {
  const seen = new Set((knownPorts ?? []).map(Number));
  const out = [];
  for (const s of list ?? []) { if (seen.has(s.port)) continue; seen.add(s.port); out.push(s); }
  return out;
}
