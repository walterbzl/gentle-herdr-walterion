// trabajo/salida.js: the OUTPUT of background jobs and «Ver todos» as DATA (gentle-unico T18 / S19). Pure: no host module, no file access
// (node tests: flujo/tests/trabajo/salida.test.mjs). workers-tab.js does the reading and opening.
//
// Where a job's output lives. The desktop feed deliberately carries NO path (`projectDesktopJob` keeps only id, label, status, startedAt, endedAt, exitCode).
// Gentle Shell writes every job's stdout+stderr to `<tmp>/<rand>/gentle-jobs-<rand>/<jobId>.log` and tells the session: the tool result of job_start / the exit
// notice carry `details.gentleJobs = { jobId, kind, label, status, exitCode, outputPath }` (lib/background-jobs-tools.ts jobDetails) and the text `Output: <path>`.
// Those details are in the session file, so the path of a job is read from there (`grep -o '"gentleJobs":{[^}]*}'`, workers-tab.js): the LAST entry of its jobId.
//
// «Ver salida»: one terminal (`less -R +F <log>`: colours kept, follows like tail -f, Ctrl-C to scroll back, F to follow again, q to leave) in the same window
// as «Abrir terminal» (abrir.js `launch`). «Ver todos»: ONE floating window with the running jobs and agents in 2 columns (rows as needed, at most MAX_PANES);
// each item is the same live view embedded (trabajo/peek.js: label bar + the job's log / the subagent's stream). T18b: BY TYPE: left column JOBS n, right column AGENTES / WORKERS n,
// the items of a type stacked (one block each, own scroll, follows its tail); the heading of the last column carries ✕. A job's log is grouped in chunks (logChunks).
// T39 / S33 («Grilla de tarjetas compactas»): the window is now an EVEN MOSAIC of compact cards under one heading `JOBS n · AGENTES m` with ✕: every card the same
// size (columns by how many: 1 / 2 / 3), each = static state dot + name + kind chip (job / agente) + elapsed over its last CARD_LINES lines with level colours
// (error / warn / info) or, for an agent, its tool lines (`▸ Bash …`); the items with no output collapse to one-line rows at the bottom (gridSpec, cardLines).
// T42 / S35: the window is now TWO ROWS of side-by-side vertical columns under `JOBS n · WORKERS m` + ✕: row 1 one column per job, row 2 one per worker
// (the newest MAX_COLS of each, the rest `+n más`; both rows the same equal slots; a lone kind takes the whole height). Each column draws its source like
// Gentle Shell's agent viewer in the terminal (columnBlocks): «Thinking» / «Tool · bash · Complete» + the call / «Output» + indented code; a job «Output» +
// its log lines in level colours. An item without output is a compact «sin salida» header column (columnsSpec; a row of only those is the header strip).

export const MAX_PER_COL = 9; // T39: items of a type taken (the window shows at most MAX_CARDS cards, the rest counted in the heading)
export const MAX_PANES = 2 * MAX_PER_COL;
export const COLS = 2;
export const MAX_CARDS = 9; // T39: 3 x 3 cards at most
export const CARD_LINES = 8; // T39: the lines a card shows
export const MAX_QUIET = 8; // T39: one-line rows of items without output
export const QUIET_ROW_H = 26;
export const TILES_KEY = "es-ver-todos";
export const LOG_TAIL_LINES = 400;
export const PEEK_DELAY_MS = 1000; // a terminal just started with hc is peeked this much later (the host does not know it before)
const MAX_W = 0.9, MAX_H = 0.85; // T19: the largest «Ver todos» window, as shares of the Herdr window
const BAR_H = 34;
const HEAD_H = 30;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const dirOf = (p) => { const f = fwd(p); const i = f.lastIndexOf("/"); return i > 0 ? f.slice(0, i) : f; };

// ---- the path of a job ----

// text: the output of `grep -o '"gentleJobs":{[^}]*}'` over the session file (one match per line). -> Map jobId -> { path, label, status } (the last entry wins).
export function parseJobOutputs(text) {
  const out = new Map();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const id = /"jobId":"([^"]+)"/.exec(line)?.[1];
    const raw = /"outputPath":"((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
    if (!id || !raw) continue;
    let path = raw;
    try { path = JSON.parse(`"${raw}"`); } catch { /* keep it raw */ }
    const label = /"label":"((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? "";
    let nice = label;
    try { nice = JSON.parse(`"${label}"`); } catch { /* raw */ }
    out.set(id, { path: fwd(path), label: nice, status: /"status":"([^"]*)"/.exec(line)?.[1] ?? "" });
  }
  return out;
}

// ---- the terminal of «Ver salida» ----

const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

// What to run for a log: less -R +F (less: the resolved executable or null -> PowerShell's Get-Content -Wait, which follows too). { argv, cwd, name?, kind }
export function planJobLog({ path, less = null }) {
  const file = fwd(path);
  const argv = less ? [less, "-R", "+F", file] : ["powershell.exe", "-NoLogo", "-NoProfile", "-Command", `Get-Content -LiteralPath ${psq(file)} -Tail 200 -Wait`];
  return { argv, cwd: dirOf(file), kind: "job" };
}

// ---- the text of a log pane ----

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Za-z0-9]|\u001b[=>]/g;

// A log's tail as readable lines: ANSI escapes removed, a `\r` progress line shows its last state, control characters gone, the cut first line dropped when `cut`.
export function logLines(text, { cut = false, limit = LOG_TAIL_LINES } = {}) {
  let t = String(text ?? "").replace(ANSI, "");
  if (cut) { const nl = t.indexOf("\n"); t = nl >= 0 ? t.slice(nl + 1) : ""; }
  const lines = t.split(/\n/).map((l) => l.replace(/\r+$/, "")).map((l) => (l.includes("\r") ? l.slice(l.lastIndexOf("\r") + 1) : l)).map((l) => l.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""));
  while (lines.length && lines.at(-1) === "") lines.pop();
  return lines.slice(-limit);
}

// A log as chunks (T18b): the lines split at blank lines and, when obvious, before a test-run / build section marker (RUN, PASS, FAIL, Test Files, Tests:, ====, > pkg@x test,
// dotnet test…; consecutive markers stay together). -> [{ kind: "chunk", head: "", lines, more, before: true, error, running: false }], oldest first, the last maxChunks kept;
// a long chunk keeps its last perChunk lines (`more` = the lines before them). A chunk with FAIL / ERROR / ✕ is flagged `error`.
const SECTION = /^\s*(?:(?:RUN|PASS|FAIL)\b|Test (?:Files|Suites)\b|Tests:|={3,}|> \S+@\S+ |Running\b|npm (?:run|test)\b|dotnet (?:test|build)\b|Build (?:succeeded|FAILED)|Passed!|Failed!)/;
const FAILED = /\b(?:FAIL(?:ED)?|ERROR|Exception)\b|\bError:|[✕✖]/;
export function logChunks(lines, { maxChunks = 40, perChunk = 30 } = {}) {
  const chunks = [];
  let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  for (const l of lines ?? []) {
    if (!String(l).trim()) { flush(); continue; }
    if (SECTION.test(l) && cur.length && !SECTION.test(cur.at(-1))) flush();
    cur.push(l);
  }
  flush();
  return chunks.slice(-Math.max(1, maxChunks)).map((c) => ({ kind: "chunk", head: "", lines: c.slice(-perChunk), more: Math.max(0, c.length - perChunk), before: true, error: c.some((l) => FAILED.test(l)), running: false }));
}

// ---- «Ver todos» ----

// The items of the window from the Workers model (trabajo/workers.js buildWorkers), BY TYPE: running jobs (not batches) and agents, each at most MAX_PER_COL (the rest counted).
// logOf(job) -> path | null; fileOf(agent) -> session file | null; terminalOf(job) -> the job's own Herdr terminal | null (its block is that live terminal). An item without a source is
// kept (it says so). { jobs, agents (the shown ones), jobsTotal, agentsTotal, moreJobs, moreAgents, panes (jobs then agents), more }
// newest (T42): take the LAST perCol of each kind (the feed lists them in start order) instead of the first.
export function tilePanes(m, { logOf = () => null, fileOf = () => null, terminalOf = () => null, perCol = MAX_PER_COL, newest = false } = {}) {
  const jobsAll = (m?.jobs?.rows ?? []).filter((r) => r.type === "job").map((r) => ({ kind: "job", id: r.id, title: r.name, elapsed: r.elapsed ?? "", file: logOf(r) ?? "", terminal: terminalOf(r) ?? "", state: "running" }));
  const agentRows = (m?.agents?.rows ?? []).map((r) => ({ kind: "agent", id: r.id, title: r.name, elapsed: r.elapsed ?? "", file: fileOf(r) ?? "", terminal: "", state: r.state ?? "running" }));
  const agentsTotal = Math.max(agentRows.length, m?.agents?.count ?? 0);
  const take = (list) => (newest ? list.slice(-perCol) : list.slice(0, perCol));
  const jobs = take(jobsAll);
  const agents = take(agentRows);
  const moreJobs = Math.max(0, jobsAll.length - jobs.length);
  const moreAgents = Math.max(0, agentsTotal - agents.length);
  return { jobs, agents, jobsTotal: jobsAll.length, agentsTotal, moreJobs, moreAgents, panes: [...jobs, ...agents], more: moreJobs + moreAgents };
}

// The button of the Workers header is offered from two running things.
export const canVerTodos = (m) => (m?.running ?? 0) >= 2 && (m?.jobs?.rows?.some((r) => r.type === "job") || (m?.agents?.count ?? 0) > 0);

export const HEADINGS = { job: "JOBS", agent: "AGENTES / WORKERS" };

// ---- T39 / S33: the mosaic of compact cards ----

// The level of a log line: "err" (ERROR / FATAL / FAIL / Exception / Error: / ✕), "warn" (WARN / WARNING / ⚠), "info" (INFO), else "" (plain).
const LV_ERR = /\b(?:ERROR|ERR|FATAL|FAIL(?:ED)?|Exception)\b|\bError:|[✕✖]/i;
const LV_WARN = /\bWARN(?:ING)?\b|⚠/i;
const LV_INFO = /\bINFO\b/i;
export const levelOf = (line) => { const s = String(line ?? ""); return LV_ERR.test(s) ? "err" : LV_WARN.test(s) ? "warn" : LV_INFO.test(s) ? "info" : ""; };

// The tone of a subagent transcript line (transcript.js kinds): a tool call `▸ Bash …` info, an error red, a tool result muted, a thought faint, an answer text.
const AGENT_TONE = { call: "info", error: "err", result: "muted", thought: "faint", gap: "faint", say: "text" };

// What a card shows: the last `max` non-blank lines of a source as [{ text, tone }] (tone: err | warn | info | muted | faint | text). kind "job": `text` is the log's tail
// (ANSI removed, levels coloured); kind "agent": `lines` are transcriptLines() of its session (the prompt left out). Pure.
export function cardLines({ kind = "job", text = "", lines = null, max = CARD_LINES } = {}) {
  if (kind === "job") return logLines(text).filter((l) => l.trim()).slice(-max).map((l) => ({ text: l, tone: levelOf(l) || "text" }));
  return (lines ?? []).filter((l) => l && l.kind !== "user" && String(l.text ?? "").trim()).slice(-max).map((l) => ({ text: String(l.text), tone: l.kind === "say" && levelOf(l.text) === "err" ? "err" : AGENT_TONE[l.kind] ?? "text" }));
}

// The columns of the mosaic for n cards: 1 -> 1, 2..4 -> 2, 5+ -> 3; rows as needed. -> { cols, rows }
export function gridPlan(n) {
  const k = Math.max(0, Math.floor(Number(n) || 0));
  const cols = k <= 1 ? 1 : k <= 4 ? 2 : 3;
  return { cols, rows: k ? Math.ceil(k / cols) : 0 };
}

// The mosaic window (T39 / S33). t: tilePanes(); quiet: the ids of the items without output (they collapse to one-line rows at the bottom). Layout, top to bottom:
// the heading (part "head": `JOBS n · AGENTES m`, +N más, ✕; draggable), the rows of equal cards (part "card"; a job with its own Herdr terminal: its label bar over
// that terminal; an incomplete last row is padded with part "blank" so every card keeps the same size) and the quiet rows (part "quiet"). Never empty: with no
// card the quiet rows fill it. No `key` (T19: centered by the host), at most 90% x 85% of the Herdr window.
export function gridSpec(t, { quiet = [] } = {}) {
  const still = new Set((quiet ?? []).map(String));
  const all = [...(t?.jobs ?? []), ...(t?.agents ?? [])];
  const isQuiet = (p) => !p.terminal && still.has(String(p.id));
  const loud = all.filter((p) => !isQuiet(p));
  const cards = loud.slice(0, MAX_CARDS);
  const quietAll = all.filter(isQuiet);
  const rows = quietAll.slice(0, MAX_QUIET).map((p) => ({ kind: p.kind, title: p.title, elapsed: p.elapsed, state: p.state ?? "" }));
  const more = (t?.more ?? 0) + (loud.length - cards.length) + (quietAll.length - rows.length);
  const title = `JOBS ${t?.jobsTotal ?? 0} · AGENTES ${t?.agentsTotal ?? 0}`;
  const peek = (o) => ({ mod: "es-inspector", props: { peek: o } });
  const head = { type: "block", size: { px: HEAD_H }, window_drag: true, content: peek({ part: "head", kind: "grid", title, count: 0, more, closeAll: true }) };
  const card = (p) => {
    const base = { file: p.file, title: p.title, kind: p.kind, elapsed: p.elapsed, state: p.state ?? "" };
    if (p.terminal) return { type: "column", children: [{ type: "block", size: { px: BAR_H }, window_drag: true, content: peek({ ...base, part: "bar" }) }, { type: "block", content: { terminal: p.terminal } }] };
    return { type: "block", content: peek({ ...base, part: "card" }) };
  };
  const { cols, rows: nRows } = gridPlan(cards.length);
  const grid = [];
  for (let r = 0; r < nRows; r++) {
    const slice = cards.slice(r * cols, r * cols + cols).map(card);
    while (slice.length < cols) slice.push({ type: "block", content: peek({ part: "blank" }) });
    grid.push(cols === 1 ? slice[0] : { type: "row", divider: { width: 1, color: "border" }, children: slice });
  }
  const children = [head, ...grid];
  if (rows.length) children.push({ type: "block", size: { px: rows.length * QUIET_ROW_H + 8 }, content: peek({ part: "quiet", rows }) });
  const width = cols === 3 ? MAX_W : cols === 2 ? 0.75 : 0.55;
  const base = nRows === 0 ? 0.25 : nRows === 1 ? 0.42 : nRows === 2 ? 0.66 : MAX_H;
  const height = Math.min(MAX_H, Math.round((base + (nRows ? rows.length * 0.03 : rows.length * 0.02)) * 100) / 100);
  return { kind: "window", width, height, layout: { type: "column", divider: { width: 1, color: "border" }, children } };
}

// ---- T42 / S35: rows of job / worker columns, Gentle Shell terminal rendering ----

export const MAX_COLS = 4; // columns a row shows (≈4 at 90% width); the rest are counted in the heading
export const COL_HEAD_H = 30; // the header line of a column (a quiet column is only this)
export const COL_LOG_LINES = 200; // a job column: the newest log lines
export const COL_STEPS = 40; // an agent column: the newest steps

// The «Tool · <name>» of a call step: its tool (an MCP tool `mcp__server__tool` by its last part), else the head's first word; lower case.
const toolOf = (s) => {
  const raw = String(s?.tool ?? "").trim() || String(s?.head ?? "").trim().split(/\s+/)[0] || "tool";
  return (raw.includes("__") ? raw.split("__").filter(Boolean).pop() : raw).toLowerCase();
};
// What was called, without the tool word callLine() starts the head with (`Bash git status` -> `git status`, `codemode · x` -> `x`).
const callOf = (s) => {
  const head = String(s?.head ?? "").trim();
  const first = head.split(/\s+/)[0] ?? "";
  const name = String(s?.tool ?? "").toLowerCase();
  if (first && (first.toLowerCase() === name || first.toLowerCase() === toolOf(s))) return head.slice(first.length).replace(/^\s*·?\s*/, "");
  return head;
};

// What a column shows, as Gentle Shell's agent viewer draws a session in the terminal. -> [{ t, text, tone, indent? }], t: label (a section title) | text
// (prose, wraps) | code (monospace, one line) | note; tone: accent | accentSoft | err | warn | info | muted | faint | text; indent 1 = under its label.
// kind "agent": steps = transcriptSteps() of its session (Prompt, «Thinking», «Tool · <name> · Complete | Running | Error» + the call + «Output», the answer as text);
// kind "job": text = the log's tail («Output» + its lines with level colours). Pure.
export function columnBlocks({ kind = "job", text = "", steps = null } = {}) {
  if (kind === "job") {
    const lines = logLines(text, { limit: Number.MAX_SAFE_INTEGER }).filter((l) => l.trim()).slice(-COL_LOG_LINES);
    return lines.length ? [{ t: "label", text: "Output", tone: "muted" }, ...lines.map((l) => ({ t: "code", text: l, tone: levelOf(l) || "text", indent: 1 }))] : [];
  }
  const out = [];
  const more = (s) => { if (s.more > 0) out.push({ t: "note", text: `… ${s.more} líneas más`, tone: "faint", indent: 1 }); };
  for (const s of (steps ?? []).slice(-COL_STEPS)) {
    const lines = s?.lines ?? [];
    if (s?.kind === "user") { out.push({ t: "label", text: "Prompt", tone: "faint" }); lines.forEach((l) => out.push({ t: "text", text: l, tone: "muted", indent: 1 })); }
    else if (s?.kind === "thought") { out.push({ t: "label", text: "Thinking", tone: "accentSoft" }); lines.forEach((l) => out.push({ t: "text", text: l, tone: "muted", indent: 1 })); more(s); }
    else if (s?.kind === "call") {
      out.push({ t: "label", text: `Tool · ${toolOf(s)} · ${s.running ? "Running" : s.error ? "Error" : "Complete"}`, tone: s.error ? "err" : "accent" });
      const call = callOf(s);
      if (call) out.push({ t: "code", text: call, tone: "muted", indent: 1 });
      if (lines.length) { out.push({ t: "label", text: "Output", tone: "muted" }); lines.forEach((l) => out.push({ t: "code", text: l, tone: s.error ? "err" : "text", indent: 1 })); }
      more(s);
    } else if (s?.kind === "result") { out.push({ t: "label", text: "Output", tone: "muted" }); lines.forEach((l) => out.push({ t: "code", text: l, tone: s.error ? "err" : "text", indent: 1 })); more(s); }
    else { lines.forEach((l) => out.push({ t: "text", text: l, tone: "text", indent: 0 })); more(s); }
  }
  return out;
}

// The «Ver todos» window (T42 / S35). t: tilePanes(); quiet: the ids of the items without output. Top to bottom: the heading (part "head", kind "cols":
// `JOBS n · WORKERS m`, `+n más`, ✕; draggable), the JOBS row (one column per job) and the WORKERS row (one per worker). Each row shows the newest MAX_COLS of
// its kind; both rows have the same number of equal slots (blanks pad the shorter one) so the columns line up. A column is part "col" (header line + its
// Gentle Shell style body; `quiet` = only the «sin salida» header) or, for a job with its own Herdr terminal, its label bar over that terminal. A row whose
// items are all quiet is just the header strip (COL_HEAD_H); a lone kind takes the whole height. No `key` (T19: centered), at most 90% x 85%.
export function columnsSpec(t, { quiet = [] } = {}) {
  const still = new Set((quiet ?? []).map(String));
  const jobsAll = t?.jobs ?? [];
  const agentsAll = t?.agents ?? [];
  const jobs = jobsAll.slice(-MAX_COLS);
  const agents = agentsAll.slice(-MAX_COLS);
  const more = (t?.moreJobs ?? 0) + (t?.moreAgents ?? 0) + (jobsAll.length - jobs.length) + (agentsAll.length - agents.length);
  const slots = Math.max(1, jobs.length, agents.length);
  const isQuiet = (p) => !p.terminal && still.has(String(p.id));
  const peek = (o) => ({ mod: "es-inspector", props: { peek: o } });
  const head = { type: "block", size: { px: HEAD_H }, window_drag: true, content: peek({ part: "head", kind: "cols", title: `JOBS ${t?.jobsTotal ?? 0} · WORKERS ${t?.agentsTotal ?? 0}`, count: 0, more, closeAll: true }) };
  const column = (p) => {
    const base = { file: p.file, title: p.title, kind: p.kind, elapsed: p.elapsed, state: p.state ?? "" };
    if (p.terminal) return { type: "column", children: [{ type: "block", size: { px: BAR_H }, window_drag: true, content: peek({ ...base, part: "bar" }) }, { type: "block", content: { terminal: p.terminal } }] };
    return { type: "block", content: peek({ part: "col", ...base, quiet: isQuiet(p) }) };
  };
  const row = (items) => {
    const children = items.map(column);
    while (children.length < slots) children.push({ type: "block", content: peek({ part: "blank" }) });
    const node = { type: "row", divider: { width: 1, color: "border" }, children };
    if (items.every(isQuiet)) node.size = { px: COL_HEAD_H };
    return node;
  };
  const rows = [jobs, agents].filter((items) => items.length).map(row);
  const loud = rows.filter((r) => !r.size).length;
  const width = Math.min(MAX_W, Math.round((0.3 + 0.15 * slots) * 100) / 100);
  const height = loud >= 2 ? MAX_H : loud === 1 ? 0.6 : 0.25;
  return { kind: "window", width, height, layout: { type: "column", divider: { width: 1, color: "border" }, children: [head, ...rows] } };
}

// The overlay spec (t = tilePanes()): a row of one column per type that has items (JOBS left, AGENTES / WORKERS right; a lone type fills the window). A column is its heading block
// (part "head": the title + count + `+N más`, `window_drag` so the window moves by it; the LAST column's heading carries ✕, which closes everything) over its items stacked, each a
// column of its label bar (part "bar", draggable) and its live body (part "body": own scroll, follows its tail; or a job's own Herdr terminal).
export function tilesSpec(t) {
  const cols = [["job", t?.jobs ?? [], t?.jobsTotal ?? 0, t?.moreJobs ?? 0], ["agent", t?.agents ?? [], t?.agentsTotal ?? 0, t?.moreAgents ?? 0]].filter((c) => c[1].length);
  const item = (p) => {
    const base = { file: p.file, title: p.title, kind: p.kind, elapsed: p.elapsed };
    return { type: "column", children: [
      { type: "block", size: { px: BAR_H }, window_drag: true, content: { mod: "es-inspector", props: { peek: { ...base, part: "bar" } } } },
      { type: "block", content: p.terminal ? { terminal: p.terminal } : { mod: "es-inspector", props: { peek: { ...base, part: "body" } } } },
    ] };
  };
  const column = ([kind, items, total, more], n) => ({ type: "column", divider: { width: 1, color: "border" }, children: [
    { type: "block", size: { px: HEAD_H }, window_drag: true, content: { mod: "es-inspector", props: { peek: { part: "head", kind, title: HEADINGS[kind], count: total, more, closeAll: n === cols.length - 1 } } } },
    ...items.map(item),
  ] });
  const layout = cols.length === 1 ? column(cols[0], 0) : { type: "row", divider: { width: 1, color: "border" }, children: cols.map(column) };
  const most = Math.max(1, ...cols.map((c) => c[1].length));
  // T19 / S19: NO `key` — a keyed window remembers where it was dropped (windows.json "places") and reopened there (seen: top-left at y=178 with a 0.9 height -> it overflowed the bottom).
  // Without a key the host centers it; sizes are shares of the Herdr window and never above 90% x 85%, so it always fits. The previous one is closed by workers-tab (tilesId).
  const height = most <= 1 ? 0.5 : most === 2 ? 0.7 : MAX_H;
  return { kind: "window", width: cols.length === 1 ? 0.7 : MAX_W, height, layout };
}

// ---- «Ver salida» (T41 / S31: no stale terminals) ----

// The window of «Ver salida» for a job log followed in `less -R +F` in the Herdr terminal `terminal` (started by workers-tab with `hc run --bg --rm`): the job's
// label bar (part "bar": icon + name + elapsed + ✕; its ✕ KILLS that terminal, `kill`) over the live terminal block. The host closes a layout window by itself when
// its terminal ends (q in less), and `--rm` removes the finished terminal, so closing the window never leaves a `less.exe` behind. No key: centered.
export function salidaSpec({ terminal, title = "", elapsed = "", file = "" } = {}) {
  return { kind: "window", width: 0.7, height: 0.7, layout: { type: "column", children: [
    { type: "block", size: { px: BAR_H }, window_drag: true, content: { mod: "es-inspector", props: { peek: { part: "bar", kind: "job", title, elapsed, file, closeAll: true, kill: String(terminal ?? "") } } } },
    { type: "block", content: { terminal: String(terminal ?? "") } },
  ] } };
}

export { BAR_H, HEAD_H };
