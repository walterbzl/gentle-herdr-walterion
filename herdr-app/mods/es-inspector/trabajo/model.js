// trabajo/model.js: the blocks of the Gentle Shell panel as DATA (RB-12g / S5; one session since gentle-unico T3): built from the focused
// session's desktop snapshot (docs/desktop-feed.md, schema `gentle-shell.desktop-feed/v1`; the owner is lib/desktop-feed.ts). Pure: no host module, no
// file access (node tests: flujo/tests/inspector/trabajo.test.mjs). sesion.js assembles them into the node the tab draws.
//   TODOS    todo.items[] (state, note = the reason) + todo.progress          -> ✓ N done, ◐ ⊘ ○ items, └ reason, T# on the right
//   AGENTS   agents.items[] (name, state, spend.tokens) + agents.spend.runs   -> subagents; their task label, tool and start time are not in the
//            feed: the caller hands them in from the launch record (live.js) through `info(id)`
//   CHANGES  changes.files[] (path, status, added, deleted), changes.worktrees[0].root, changes.summary
//   STATS    stats {turns, toolCalls, toolErrors, input, output, cacheRead, cacheHitRate, durationMs, models[]}, cost, agents.spend,
//            model {id, effort, profile {name, tier}}, context {percent, tokens, window}
// What is not there is shown as «—»: nothing is invented.

export const DASH = "—";
export const EXPECTED_PROFILE = "Flujo";
export const GLYPH = { done: "✓", active: "◐", blocked: "⊘", pending: "○", failed: "✕" };
// The same text as auditor/gentle.js (a test checks it): what to do about a profile that is not the standard's.
export const profileAction = () => `/gentle:profiles → elige «${EXPECTED_PROFILE}» → Use in this session`;

const MAX_ROWS = 8; // live subagents drawn before `… N más`
const MAX_FINISHED = 3; // finished subagents drawn after them: the newest of a long session are noise

const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many ?? `${one}s`}`;

// ---- formats ----------------------------------------------------------------------------------------------------------------

// 312, 1.5k, 71k, 41M.
export function fmtTokens(n) {
  const v = num(n);
  if (v === null) return DASH;
  const scaled = (x, unit) => `${x < 10 ? String(Math.round(x * 10) / 10) : Math.round(x)}${unit}`;
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return scaled(v / 1e3, "k");
  return scaled(v / 1e6, "M");
}

// $9.80 from a dollar, $0.247 below (the TUI footer's own rule).
export function fmtCost(n) {
  const v = num(n);
  if (v === null) return DASH;
  return `$${v >= 1 ? v.toFixed(2) : v.toFixed(3)}`;
}

// 0m18s, 1m25s, 2h10m.
export function fmtElapsed(ms) {
  const v = num(ms);
  if (v === null) return DASH;
  const s = Math.max(0, Math.round(v / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

// "claude-bridge/claude-opus-5-5" + "high" -> "opus-5-5 · high".
export function shortModel(id, effort) {
  if (typeof id !== "string" || !id) return DASH;
  const bare = id.slice(id.lastIndexOf("/") + 1).replace(/^claude-/, "");
  return effort ? `${bare} · ${effort}` : bare;
}
const bareModel = (id) => String(id ?? "").slice(String(id ?? "").lastIndexOf("/") + 1);

// ---- to-dos -------------------------------------------------------------------------------------------------------------------

// The first T# (with its letter suffix: T12g) a title names, or null.
export function taskRef(title) {
  const m = /\bT\d+[a-z]*\b/.exec(String(title ?? ""));
  return m ? m[0] : null;
}

// The feed's to-do states -> done | active | blocked | pending.
export function todoKind(state) {
  if (state === "done" || state === "dropped") return "done";
  if (state === "in_progress") return "active";
  if (state === "blocked") return "blocked";
  return "pending";
}

export function todosBlock(feed) {
  const td = feed?.todo;
  if (!td) return { id: "todos", present: false, done: null, total: null, items: [], summary: DASH, warn: false };
  const list = Array.isArray(td.items) ? td.items : [];
  const done = num(td.progress?.done) ?? list.filter((t) => todoKind(t.state) === "done").length;
  const total = num(td.progress?.total) ?? list.length;
  let marked = false;
  const items = list.filter((t) => todoKind(t.state) !== "done").map((t) => {
    const kind = todoKind(t.state);
    const current = kind === "active" && !marked;
    if (current) marked = true;
    return { kind, glyph: GLYPH[kind], title: clean(t.title), ref: taskRef(t.title), reason: t.note ? clean(t.note) : null, current };
  });
  return { id: "todos", present: true, done, total, items, truncated: Boolean(td.truncated), summary: `${done}/${total}`, warn: false };
}

// ---- subagents ------------------------------------------------------------------------------------------------------------------

const AGENT_KIND = { queued: "pending", running: "active", waiting: "blocked", failed: "failed", timed_out: "failed" };
const LIVE = new Set(["queued", "running", "waiting"]);
const roleOfAgent = (name) => String(name ?? "agente").replace(/^gentle-ai-/, "").replace(/^gentle-/, "");

// info(id) -> { label, tool: { name, arg } | null, since: ms epoch } | null (the launch record and the session file, live.js).
export function agentsBlock(feed, info, now = Date.now()) {
  const ag = feed?.agents;
  if (!ag) return { id: "agents", present: false, rows: [], more: 0, running: 0, summary: DASH, warn: false };
  const items = Array.isArray(ag.items) ? ag.items : [];
  const running = num(ag.active) ?? items.filter((a) => LIVE.has(a.state)).length;
  const picked = [...items.filter((a) => LIVE.has(a.state)).slice(0, MAX_ROWS), ...items.filter((a) => !LIVE.has(a.state)).slice(0, MAX_FINISHED)];
  const rows = picked.map((a) => {
    const kind = AGENT_KIND[a.state] ?? "done";
    const extra = LIVE.has(a.state) ? info?.(a.id) ?? null : null;
    const role = roleOfAgent(a.name);
    const t = extra?.tool;
    return {
      id: a.id, kind, glyph: GLYPH[kind], label: clean(extra?.label) || role, role, tokens: fmtTokens(a.spend?.tokens),
      time: extra?.since ? fmtElapsed(now - extra.since) : DASH, tool: t ? (t.arg ? `${t.name} ${t.arg}` : t.name) : null, stoppable: LIVE.has(a.state),
    };
  });
  const runs = num(ag.spend?.runs) ?? items.length;
  return { id: "agents", present: true, rows, more: Math.max(0, items.length - picked.length), running, summary: running ? `${running} running` : `idle · ${runs} run`, warn: false };
}

// ---- changes -----------------------------------------------------------------------------------------------------------------------

const FST = { modified: ["M", "muted"], added: ["A", "ok"], untracked: ["A", "ok"], deleted: ["D", "err"], renamed: ["R", "muted"] };

export function changesBlock(feed) {
  const ch = feed?.changes;
  if (!ch) return { id: "changes", present: false, files: [], root: null, summary: DASH, warn: false };
  const files = (Array.isArray(ch.files) ? ch.files : []).map((f) => {
    const [letter, kind] = FST[f.status] ?? ["?", "muted"];
    const p = String(f.path ?? "");
    return { letter, kind, path: p, name: p.slice(p.lastIndexOf("/") + 1), added: num(f.added), deleted: num(f.deleted) };
  });
  const s = ch.summary ?? {};
  const n = num(s.files) ?? files.length;
  const sum = n ? `${plural(n, "file")} · +${num(s.added) ?? files.reduce((a, f) => a + (f.added ?? 0), 0)} −${num(s.deleted) ?? files.reduce((a, f) => a + (f.deleted ?? 0), 0)}` : plural(0, "file");
  return { id: "changes", present: true, files, root: ch.worktrees?.[0]?.root ?? null, truncated: Boolean(ch.truncated), summary: sum, warn: false };
}

// ---- stats ----------------------------------------------------------------------------------------------------------------------------

const seg = (t, o = {}) => ({ t, ...o });
const dashRow = (key) => ({ key, segs: [seg(DASH, { muted: true })] });

// opts: { expected }. Rows: { key, segs: [{ t, mono?, muted?, warn? }], sub?, action? }.
export function statsBlock(feed, { expected = EXPECTED_PROFILE } = {}) {
  const st = feed?.stats;
  const rows = [];
  const pname = feed?.model?.profile?.name ?? feed?.profiles?.active ?? null;
  const tier = feed?.model?.profile?.tier;
  const bad = Boolean(pname) && pname !== expected;
  if (!pname) rows.push(dashRow("profile"));
  else if (bad) rows.push({ key: "profile", segs: [seg(pname, { warn: true }), seg(` · se esperaba ${expected}`, { muted: true })], action: profileAction() });
  else rows.push({ key: "profile", segs: [seg(pname), ...(tier ? [seg(` · ${tier}`, { muted: true })] : [])] });
  const cost = num(feed?.cost?.total) ?? num(st?.cost);
  const sub = feed?.cost?.subscription ? " sub" : "";
  if (cost === null) rows.push(dashRow("spent"));
  else rows.push({ key: "spent", segs: [seg(`${fmtCost(cost)}${sub}`, { mono: true }), ...(st ? [seg(` · ${plural(st.turns ?? 0, "turn")} · ${fmtElapsed(st.durationMs)}`, { muted: true })] : [])] });
  if (!st) rows.push(dashRow("tokens"));
  else rows.push({ key: "tokens", segs: [seg("in "), seg(fmtTokens(st.input), { mono: true }), seg(" · ", { muted: true }), seg("out "), seg(fmtTokens(st.output), { mono: true })] });
  const rate = num(st?.cacheHitRate);
  if (rate === null) rows.push(dashRow("cache"));
  else rows.push({ key: "cache", segs: [seg(`${Math.round(rate * 100)}%`, { mono: true }), seg(" hit"), seg(` · ${fmtTokens(st.cacheRead)} read`, { muted: true })] });
  if (!st) rows.push(dashRow("tools"));
  else {
    const failed = num(st.toolErrors) ?? 0;
    rows.push({ key: "tools", segs: [seg(plural(st.toolCalls ?? 0, "call")), seg(" · ", { muted: true }), failed > 0 ? seg(`${failed} failed`, { warn: true }) : seg("0 failed", { muted: true })] });
  }
  const sp = feed?.agents?.spend;
  if (!sp) rows.push(dashRow("agents"));
  else rows.push({ key: "agents", segs: [seg(plural(sp.runs ?? 0, "run")), seg(` · ${fmtTokens(sp.tokens)} · ${fmtCost(sp.cost)}`, { muted: true })] });
  const mid = feed?.model?.id;
  if (!mid) rows.push(dashRow("model"));
  else {
    const bare = bareModel(mid);
    const m = (st?.models ?? []).find((x) => x.model === bare);
    rows.push({ key: "model", segs: [seg(bare, { mono: true })], ...(m ? { sub: [seg(`${plural(m.turns ?? 0, "turn")} · ${fmtTokens(m.tokens)} · ${fmtCost(m.cost)}`, { muted: true })] } : {}) });
  }
  const cx = feed?.context;
  const pct = num(cx?.percent);
  if (pct === null) rows.push(dashRow("context"));
  else rows.push({ key: "context", segs: [seg(`${Math.round(pct)}%`, { mono: true }), seg(" usado"), ...(num(cx.tokens) !== null && num(cx.window) !== null ? [seg(` · ${fmtTokens(cx.tokens)}/${fmtTokens(cx.window)}`, { muted: true })] : [])] });
  const parts = [];
  if (cost !== null) parts.push(`${fmtCost(cost)}${sub}`);
  if (bad) parts.push(`profile ${pname}`);
  else if (rate !== null) parts.push(`cache ${Math.round(rate * 100)}%`);
  return { id: "stats", rows, warn: bad, summary: parts.length ? parts.join(" · ") : DASH };
}

// ---- the node ---------------------------------------------------------------------------------------------------------------------------

const WORDS = { blocked: "te necesita", working: "trabajando", waiting: "esperando", idle: "inactivo" };
const DOT = { blocked: "need", working: "work", waiting: "need", idle: "idle" };

// The state of a session in one word (the design's STW) and the dot kind of tokens.js `state()`.
export function statusOf(feed) {
  const a = feed?.activity ?? {};
  const agents = Number.isInteger(a.agents) ? a.agents : Number(feed?.agents?.active) || 0;
  const jobs = Number.isInteger(a.jobs) ? a.jobs : Array.isArray(feed?.jobs?.running) ? feed.jobs.running.length : 0;
  const status = feed?.pendingQuestion || a.state === "blocked" ? "blocked" : a.state === "working" || a.streaming ? "working" : a.state === "waiting" || agents > 0 || jobs > 0 ? "waiting" : "idle";
  return { status, word: WORDS[status], kind: DOT[status] };
}

const leaf = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";

// A session's own name: its session name without `π - ` and ` · <project>`, else the project folder.
export function sessionLabel(feed) {
  const raw = String(feed?.identity?.sessionName ?? "").replace(/^π\s*[-–—]\s*/u, "").replace(/\s*[·•]\s*[^·•]*$/u, "").trim();
  return raw || leaf(feed?.identity?.realCwd || feed?.identity?.cwd || feed?.project?.cwd) || "Sesión";
}
