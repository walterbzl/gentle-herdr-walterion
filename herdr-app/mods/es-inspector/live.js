// es-inspector/live.js (herdr-funky-es, S7): the Agents tab as LIVE ORCHESTRATION, not history or cost.
// Each running subagent is one compact card:
//   ROLE  task label                                  [Detener]
//   ● the action it runs now (tool · argument) / "Pensando…"
//     its latest thought, one or two short lines
// Finished subagents collapse into one "N terminados" line. No model, spend or token clutter.
//
// Where the data comes from. The desktop feed (docs/desktop-feed.md) only carries, per subagent, `name`,
// `state`, a closed `step` word, `model`, `thinking` (a level) and `spend`: no task label, no tool, no
// thought. The rest is read from the files Gentle Shell keeps under the session's agent dir
// (`feed.identity.agentDir`), read-only, and only while the Agents tab shows and a subagent runs (at most
// once per MIN_MS):
//   <agentDir>/gentle-agents/tasks/<id>.json     the launch record { task: { label, prompt, createdAt,
//                                                sessionPath, ... } }, written when the child starts
//                                                (read until it exists, then remembered)
//   task.sessionPath, else the child's pi session  <agentDir>/gentle-agents/sessions/<time>_<uuid>.jsonl.
//                                                A fresh subagent's launch record has no sessionPath (pi
//                                                names the file when the child starts and Gentle Shell only
//                                                records it when the task ends), so the file is found ONCE
//                                                per subagent: a flat folder listing (names only), the
//                                                files created after the launch, the one whose first user
//                                                message is the task's prompt; then it is remembered.
// pi appends a session entry when a message ends (an assistant message) or a tool ends (its result), so
// "the action now" is the last tool call without a result and "the thought" the latest thinking block (else
// text): as live as pi's own persistence, not token by token.
//
// Reads. fs/promises has no stat and no ranged read, so the file is read whole while it is small and only
// the lines added since the last read are parsed; past BIG_CHARS the end is taken with `tail -c` (falling
// back to a whole read). The last MAX_MSGS entries are all that is kept.
// When a step fails the card says which one ("sin detalle · …") and the reason is logged once, so a
// permission or format problem is visible instead of a silent fallback to the feed's step word.

import * as fsp from "fs/promises";
import { exec } from "herdr";
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { btn, state, agentRole } from "./tokens.js";

const ICON = (name) => `mods/es-inspector/icons/${name}.svg`;
const MIN_MS = 2000; // never read more often than this, and never while the tab is hidden
const TAIL_BYTES = 262144; // the end of a big session file is all the summary needs
const BIG_CHARS = 600000; // past this a session file is read with `tail -c` instead of whole
const MAX_MSGS = 80; // entries kept per subagent (the summary looks at the last 8 assistant messages)
const MAX_CANDIDATES = 12; // files created after a known launch that are looked at
const MAX_RECENT = 24; // without a launch time: the newest files (the sessions folder holds hundreds of old ones)
const PREFIX = 160; // the old match length: the fallback when the child's message is not the task's prompt
const MAX_PROMPT = 20000; // the whole prompt is compared, up to here
export const MAX_KEPT = 200; // RB-12d / A-L8: first prompts and file assignments kept for subagents that are gone (the newest)
const SAFE_ID = /^[A-Za-z0-9-]+$/;
const LIVE = new Set(["queued", "running", "waiting"]);
const FAILED = new Set(["failed", "timed_out"]);
const isLive = (a) => LIVE.has(a?.state);

// The closed words of a feed `step` (what the owner publishes instead of its raw step text).
const STEP = {
  starting: "Iniciando", "pi ready": "Iniciando", "prompt accepted": "Empezando", writing: "Escribiendo",
  "generating tool arguments": "Preparando una herramienta", "cleaning up": "Limpiando", answered: "Trabajando",
  "question dismissed": "Trabajando", running: "Trabajando",
};
const ORCHESTRATOR = { working: "Orquestador trabajando", waiting: "Esperando a los agentes", blocked: "Te espera en la terminal", idle: "Orquestador inactivo" };

const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const errText = (e) => cut(clean(e?.message ?? e), 120);
const textOf = (content) => (typeof content === "string"
  ? content
  : Array.isArray(content) ? content.filter((p) => p && p.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n") : "");

// "one-line" version of a tool's arguments: the first thing a person would recognise (a path, a command, …).
const ARG_KEYS = ["command", "path", "file_path", "filePath", "pattern", "query", "url", "description", "prompt", "name"];
function argSummary(args) {
  let value = "";
  if (typeof args === "string") value = args;
  else if (args && typeof args === "object") {
    value = ARG_KEYS.map((k) => args[k]).find((v) => typeof v === "string" && v.trim()) ?? Object.values(args).find((v) => typeof v === "string" && v.trim()) ?? "";
  }
  value = clean(value);
  // A long path keeps its end (the file), anything else its start.
  return value.length > 70 ? (/^[\w.:~\\/-]+$/.test(value) ? `…${value.slice(-68)}` : cut(value, 70)) : value;
}

// The last paragraph of a thought, cut to two short lines.
function thoughtLines(text) {
  const paragraphs = String(text ?? "").split(/\n\s*\n/).map(clean).filter(Boolean);
  const last = paragraphs.at(-1) ?? "";
  if (!last) return [];
  const flat = cut(last, 200);
  if (flat.length <= 100) return [flat];
  const at = flat.lastIndexOf(" ", 100);
  const first = flat.slice(0, at > 40 ? at : 100);
  return [first, cut(flat.slice(first.length).trim(), 100)];
}

// The session entries of `text` that are messages, in order (a cut or foreign line is skipped).
export function parseMessages(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e?.type === "message" && e.message && typeof e.message === "object") out.push(e.message);
    } catch { /* a cut or foreign line */ }
  }
  return out;
}

// What the last messages say (pure): { tool, idle, thought }.
//   tool      { name, arg } of the last tool call without a result yet, else null
//   idle      "thinking" (the model is generating) | "answering" (its last message has no tool call)
//   thought   the lines of the latest thinking block, else of the latest assistant text
export function summarizeMessages(messages) {
  const results = new Set();
  let tool = null;
  let thinking = null;
  let said = null;
  let lastRole = null;
  let seen = 0;
  for (let i = messages.length - 1; i >= 0 && seen < 8; i--) {
    const m = messages[i];
    if (m.role === "toolResult") { if (typeof m.toolCallId === "string") results.add(m.toolCallId); lastRole ??= "toolResult"; continue; }
    if (m.role === "user") { lastRole ??= "user"; continue; }
    if (m.role !== "assistant") continue;
    lastRole ??= "assistant";
    seen++;
    const parts = Array.isArray(m.content) ? m.content : [];
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      if (p?.type === "toolCall" && !tool && !results.has(p.id)) tool = { name: clean(p.name) || "herramienta", arg: argSummary(p.arguments) };
      else if (p?.type === "thinking" && !thinking && clean(p.thinking)) thinking = p.thinking;
      else if (p?.type === "text" && !said && clean(p.text)) said = p.text;
    }
    if (thinking && tool) break;
  }
  return { tool, idle: tool ? null : lastRole === "assistant" ? "answering" : "thinking", thought: thoughtLines(thinking ?? said) };
}
export const summarize = (text) => summarizeMessages(parseMessages(text));

// A session file's name starts with its creation time: 2024-12-03T14-00-00-000Z_<id>.jsonl.
const FILE_TIME = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z_/;
const fileTime = (name) => {
  const m = FILE_TIME.exec(name);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]) : null;
};

// The first user message of a session file, as one clean line (its whole prompt, up to MAX_PROMPT), or null.
function firstPrompt(text) {
  for (const line of text.split("\n")) {
    if (!line.includes('"user"')) continue;
    try {
      const e = JSON.parse(line);
      if (e?.type === "message" && e.message?.role === "user") return clean(textOf(e.message.content)).slice(0, MAX_PROMPT);
    } catch { /* a cut line */ }
  }
  return null;
}

const slash = (p) => String(p).replace(/\\/g, "/");

// The complete lines of `text` from `from` on, and where they end: a half-written last line waits.
function newLines(text, from) {
  const end = text.lastIndexOf("\n") + 1;
  return end > from ? { chunk: text.slice(from, end), end } : { chunk: "", end: from };
}

export class LiveAgents {
  constructor() {
    this.byId = new Map(); // subagent id -> { meta, file, read, msgs, view, big, why }
    this.heads = new Map(); // session file -> its first prompt
    this.assigned = new Map(); // session file -> the subagent id it was given to: never given to another
    this.at = 0;
    this.loading = false;
    this.timer = false;
    this.logged = new Map(); // subagent id -> the last reason logged
    this.labels = new Map(); // fixvis: finished subagent id -> { label, since, full } | null (its launch record, read once; the live ones are in byId)
  }

  // fixvis: the launch record of a subagent, live or finished: its task label / first line of its launch.
  labelOf(id) { return this.byId.get(id)?.meta ?? this.labels.get(id) ?? null; }

  // Called from render. Reads only while the Agents tab shows and a subagent runs; the next read is
  // always at least MIN_MS after the last one, scheduled with one timer that is not renewed while hidden.
  sync(cx, feed, visible) { this.syncAll(cx, [feed], visible); }

  // T47 (S42): the same for every session of a flow tab: one group (agent dir + its live subagents) per feed.
  syncAll(cx, feeds, visible) {
    if (!visible || this.loading) return;
    const groups = [];
    for (const feed of feeds ?? []) {
      const dir = feed?.identity?.agentDir;
      const live = (feed?.agents?.items ?? []).filter(isLive);
      const done = (feed?.agents?.items ?? []).filter((a) => !isLive(a) && typeof a?.id === "string" && SAFE_ID.test(a.id) && !this.labels.has(a.id)).slice(0, MAX_KEPT);
      if (typeof dir === "string" && dir && (live.length || done.length)) groups.push({ dir: dir.replace(/[\\/]+$/, ""), live, done });
    }
    if (!groups.length) return;
    const wait = MIN_MS - (Date.now() - this.at);
    if (wait <= 0) { this.load(cx, groups); return; }
    if (this.timer) return;
    this.timer = true;
    try {
      cx.timer.after(wait, (cx) => { this.timer = false; cx.notify(); });
    } catch {
      this.timer = false;
    }
  }

  load(cx, groups) {
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        for (const g of groups) await this.pass(g.dir, g.live);
        for (const g of groups) await this.passDone(g.dir, g.done ?? []);
        this.prune(new Set(groups.flatMap((g) => g.live.map((a) => a.id))));
      } catch { /* the cards keep what they had */ }
      this.at = Date.now();
      this.loading = false;
      cx.notify();
    });
  }

  // RB-12d / A-L8: forgets what belongs to subagents that are gone. The per-subagent entries and logged reasons go with them;
  // the session files given to a live subagent are never dropped (an assignment never changes while it runs), and the heads and
  // assignments of finished ones are kept only up to MAX_KEPT, oldest first out, so a long-lived inspector does not grow.
  prune(ids) {
    for (const id of [...this.byId.keys()]) if (!ids.has(id)) this.byId.delete(id);
    for (const id of [...this.logged.keys()]) if (!ids.has(id)) this.logged.delete(id);
    const cap = (map, keep) => {
      let over = map.size - MAX_KEPT;
      for (const k of [...map.keys()]) { if (over <= 0) break; if (!keep(k, map.get(k))) { map.delete(k); over--; } }
    };
    cap(this.assigned, (_file, id) => ids.has(id));
    const held = new Set([...this.byId.values()].map((e) => e.file).filter(Boolean));
    cap(this.heads, (file) => this.assigned.has(file) || held.has(file));
  }

  // One read of every live subagent: all the launch records first (so a session file is matched knowing
  // which other subagents still wait for one), then each one's session.
  async pass(dir, live) {
    for (const a of live) {
      try { await this.entry(dir, a); } catch (e) { this.fail(a.id, "lectura", e); }
    }
    for (const a of live) {
      try { await this.one(dir, a); } catch (e) { this.fail(a.id, "lectura", e); }
    }
  }

  // fixvis: the launch records of the finished subagents (small json files, read once each, a missing one is remembered as null): their real label.
  async passDone(dir, done) {
    for (const a of done) {
      let meta = null;
      try {
        const t = JSON.parse(await fsp.readFile(`${dir}/gentle-agents/tasks/${a.id}.json`, "utf8"))?.task;
        if (t && typeof t === "object") {
          const raw = String(t.prompt ?? "");
          const first = clean(raw.split(/\r?\n/).find((l) => l.trim()) ?? "").slice(0, MAX_PROMPT);
          const full = clean(raw).slice(0, MAX_PROMPT);
          meta = { label: clean(t.label) || first, full, since: [t.createdAt, t.startedAt].map(Number).find((n) => Number.isFinite(n) && n > 0) ?? 0 };
        }
      } catch { meta = null; }
      this.labels.set(a.id, meta);
    }
    let over = this.labels.size - MAX_KEPT;
    for (const k of [...this.labels.keys()]) { if (over <= 0) break; this.labels.delete(k); over--; }
  }

  // Remembers why a card has no detail (shown on it) and logs the reason once per change.
  fail(id, step, e) {
    const entry = this.byId.get(id);
    if (!entry) return;
    entry.why = `${step}: ${typeof e === "string" ? e : errText(e)}`;
    if (this.logged.get(id) !== entry.why) { this.logged.set(id, entry.why); try { console.log(`es-inspector live agents ${id}: ${entry.why}`); } catch { /* no console */ } }
  }

  // The subagent's entry with its launch record (read until it exists, then remembered), or null.
  async entry(dir, a) {
    if (typeof a.id !== "string" || !SAFE_ID.test(a.id)) return null;
    let e = this.byId.get(a.id);
    if (!e) { e = { meta: null, file: null, read: 0, msgs: [], view: null, big: false, why: null }; this.byId.set(a.id, e); }
    if (!e.meta) {
      let text = null;
      try { text = await fsp.readFile(`${dir}/gentle-agents/tasks/${a.id}.json`, "utf8"); } catch (err) { this.fail(a.id, "registro de la tarea", err); return null; }
      try {
        const t = JSON.parse(text)?.task;
        if (t && typeof t === "object") {
          const full = clean(t.prompt).slice(0, MAX_PROMPT);
          // Launch time: createdAt, else startedAt; none (or a nonsense one) = unknown, see find().
          const at = [t.createdAt, t.startedAt].map(Number).find((n) => Number.isFinite(n) && n > 0 && n < Date.now() + 60000) ?? 0;
          e.meta = { label: clean(t.label) || full, full, prefix: full.slice(0, PREFIX), since: at, sessionPath: typeof t.sessionPath === "string" && t.sessionPath ? t.sessionPath : null };
        }
      } catch { this.fail(a.id, "registro de la tarea", "ilegible"); return null; }
    }
    return e.meta ? e : null;
  }

  async one(dir, a) {
    const e = await this.entry(dir, a);
    if (!e) return;
    if (!e.file) {
      const file = e.meta.sessionPath || (await this.find(dir, e, a.id));
      if (!file) return;
      e.file = file;
      this.assigned.set(slash(file), a.id);
    }
    await this.read(a.id, e);
  }

  // Updates e.msgs / e.view from the session file: a whole read parsed from where the last one ended, or
  // (a big file) the tail window.
  async read(id, e) {
    let text = null;
    let tailed = false;
    if (e.big) {
      try {
        const r = await exec("tail", ["-c", String(TAIL_BYTES), e.file], { timeout: 8000 });
        if (r.code === 0) { text = r.stdout; tailed = true; }
      } catch { /* no tail: a whole read below */ }
    }
    if (text === null) {
      try { text = await fsp.readFile(e.file, "utf8"); } catch (err) { return this.fail(id, "sesión del subagente", err); }
    }
    e.why = null;
    if (e.big || text.length > BIG_CHARS) {
      // Only the end matters. Its first line is cut: drop it, then parse the window (small) each time.
      e.big = true;
      let win = text;
      const cutStart = tailed || win.length > TAIL_BYTES;
      if (win.length > TAIL_BYTES) win = win.slice(-TAIL_BYTES);
      if (cutStart) { const nl = win.indexOf("\n"); win = nl >= 0 ? win.slice(nl + 1) : ""; }
      if (win === e.window) return; // unchanged
      e.window = win;
      e.msgs = parseMessages(newLines(win, 0).chunk).slice(-MAX_MSGS);
    } else {
      if (text.length < e.read) { e.read = 0; e.msgs = []; } // the file was replaced
      if (text.length === e.read && e.view) return; // nothing new
      const { chunk, end } = newLines(text, e.read);
      e.read = end;
      if (chunk) e.msgs = e.msgs.concat(parseMessages(chunk)).slice(-MAX_MSGS);
    }
    e.view = summarizeMessages(e.msgs);
  }

  // The child's session file. Needs one flat listing of the sessions folder (names only), once per subagent
  // until found. Rules, so one subagent never gets another's session:
  //  - a file already given to a subagent (this.assigned) is never a candidate again;
  //  - the file's first user message must START WITH the task's whole prompt (it may add a context after
  //    it); only when no candidate does, the first PREFIX characters are the fallback;
  //  - a file whose message starts with the whole prompt of ANOTHER waiting subagent, one that is a longer
  //    version of this one's, belongs to that one;
  //  - among the rest, launch order decides: files are taken oldest first from the launch (createdAt, else
  //    startedAt), and a subagent with the very same prompt launched earlier takes the earlier file;
  //  - without a launch time the window is the newest MAX_RECENT files instead (the oldest hundreds of a
  //    long-lived folder are never the child), and the newest match wins.
  async find(dir, e, id) {
    const meta = e.meta;
    const sdir = `${slash(dir)}/gentle-agents/sessions`;
    let names = [];
    try { names = await fsp.readdir(sdir); } catch (err) { this.fail(id, "carpeta de sesiones", err); return null; }
    const known = meta.since > 0;
    const free = names.filter((n) => n.endsWith(".jsonl")).map((n) => ({ n, t: fileTime(n) }))
      .filter((x) => x.t !== null && !this.assigned.has(`${sdir}/${x.n}`));
    const pool = known
      ? free.filter((x) => x.t >= meta.since - 5000).sort((x, y) => x.t - y.t).slice(0, MAX_CANDIDATES)
      : free.sort((x, y) => y.t - x.t).slice(0, MAX_RECENT);
    if (!pool.length) { this.fail(id, "sesión del subagente", "aún no existe"); return null; }
    const waiting = [...this.byId].filter(([k, v]) => k !== id && v.meta && !v.file).map(([k, v]) => ({ id: k, ...v.meta }));
    const longer = waiting.filter((p) => meta.full && p.full.length > meta.full.length && p.full.startsWith(meta.full));
    // The PREFIX fallback is unsafe while another waiting subagent shares that prefix with a different
    // prompt: its file could be taken here before this one's exists, and an assignment never changes.
    const sharedPrefix = Boolean(meta.prefix) && waiting.some((p) => p.full !== meta.full && p.prefix === meta.prefix);
    const rival = (head) => waiting.some((p) => p.full && p.full !== meta.full && head.startsWith(p.full));
    const earlier = known ? waiting.filter((p) => p.full === meta.full && p.since > 0 && (p.since < meta.since || (p.since === meta.since && p.id < id))).length : 0;
    const matches = [];
    for (const c of pool) {
      const file = `${sdir}/${c.n}`;
      let head = this.heads.get(file);
      if (head === undefined) {
        let text = null;
        try { text = await fsp.readFile(file, "utf8"); } catch (err) { this.fail(id, "sesión del subagente", err); continue; }
        head = firstPrompt(text);
        if (head !== null) this.heads.set(file, head);
      }
      if (!head) continue;
      let rank = meta.full && head.startsWith(meta.full) ? 2 : meta.prefix && head.startsWith(meta.prefix) ? 1 : 0;
      if (rank === 1 && (sharedPrefix || rival(head))) rank = 0;
      if (rank && !longer.some((p) => head.startsWith(p.full))) matches.push({ file, rank });
    }
    const best = Math.max(0, ...matches.map((m) => m.rank));
    const chosen = matches.filter((m) => m.rank === best)[earlier];
    if (!chosen || this.assigned.has(chosen.file)) {
      this.fail(id, "sesión del subagente", matches.length ? "aún no existe" : `ninguna de ${pool.length} coincide con la tarea`);
      return null;
    }
    return chosen.file;
  }
}

// ---- The panel ----

// `view`: the inspector (its h2, note, owner, busy); `c`: tokens; `f`: the feed.
export function liveAgentsPanel(view, c, f) {
  const items = f.agents?.items ?? [];
  const live = items.filter(isLive);
  const done = items.filter((a) => !isLive(a));
  const failed = done.filter((a) => FAILED.has(a.state)).length;
  // RB-12d: no per-agent state rows in a flow tab: they repeated the sidebar's agent cards. Only the Gentle Shell subagents
  // (the part nothing else shows) with their Detener; the Auditor draws this under its Estado section.
  const word = f.flow ? null : ORCHESTRATOR[f.activity?.state];
  const head = view.h2(c, "Subagentes", word ? div().font_weight(400).text_color(c.muted).child(word) : null);
  const cards = live.map((a, i) => card(view, c, a, i));
  const finished = done.length
    ? h_flex().id("ag-done").mt(live.length ? 10 : 0).gap(6).text_size(12).line_height("18px").text_color(c.muted)
      .child(div().child(done.length === 1 ? "1 terminado" : `${done.length} terminados`))
      .when(failed > 0, (el) => el.child(div().text_color(c.err).child(`· ${failed} con error`)))
    : null;
  if (!live.length) return [head, view.note(c, "No hay subagentes en curso"), ...(finished ? [finished] : [])];
  return [head, v_flex().children(cards), ...(finished ? [finished] : [])];
}

function card(view, c, a, i) {
  const e = view.live.byId.get(a.id);
  const v = e?.view ?? null;
  const label = e?.meta?.label ?? "";
  const kind = a.state === "queued" ? "queue" : a.state === "waiting" ? "need" : "work";
  let action;
  if (a.state === "queued") action = "En cola";
  else if (a.state === "waiting") action = "Esperando una respuesta";
  else if (v?.tool) action = v.tool.arg ? `${v.tool.name} · ${v.tool.arg}` : v.tool.name;
  else if (v) action = v.idle === "answering" ? "Redactando el informe" : "Pensando…";
  else action = STEP[a.step] ?? "Trabajando";
  const stopping = view.busy === `agent-${a.id}`;
  const why = !v && e?.why ? `sin detalle · ${e.why}` : null;
  return v_flex().id(`ag-${a.id ?? i}`).when(i > 0, (el) => el.mt(6)).p(8).gap(3).rounded(0).border(1).border_color(c.line)
    .child(h_flex().gap(6).items_center().min_w(0).overflow_hidden().whitespace_nowrap()
      .when(Boolean(a.short), (el) => el.child(view.tag(c, a.short))) // T47: the agent of the flow that owns this subagent
      .child(div().flex_none().font_family(c.mono).font_weight(600).text_size(10.5).line_height("16.8px").text_color(c.accent)
        .child((a.role ? String(a.role) : agentRole(a.name)).toUpperCase()))
      .child(div().flex_1().min_w(0).truncate().font_weight(600).text_color(c.text).child(label))
      .when(Boolean(a.id), (el) => el.child(btn(c, `ag-stop-${i}`, stopping ? "Deteniendo…" : "Detener", {
        danger: true, icon: ICON("stop"), onClick: (_e, cx) => view.owner(`agent-${a.id}`, "cancel_subagent", { id: a.id }, cx, a.owner),
      }).tooltip("Detener este subagente"))))
    .child(h_flex().gap(6).items_center().min_w(0).overflow_hidden().whitespace_nowrap().text_size(12).line_height("18px").text_color(c.text)
      .child(state(c, kind, null))
      .child(div().flex_1().min_w(0).truncate().font_family(v?.tool ? c.mono : c.sans).child(action)))
    .children((v?.thought ?? []).map((line, n) => div().id(`ag-${a.id ?? i}-t${n}`).min_w(0).truncate().text_size(12).line_height("17px").italic().text_color(c.muted).child(line)))
    .when(Boolean(why), (el) => el.child(div().min_w(0).truncate().text_size(10.5).line_height("15px").text_color(c.faint).child(why)));
}
