// es-inspector/core/modelo.js: the data of the CORE tab as pure functions (gentle-unico T20 / S20): parsers of what each tool prints and `buildCards`, which turns
// what was read into the five cards (Engram, GGA, Skill registry, Gentle AI, Gentle Shell): a tone (ok / warn / err / muted), 3-5 key lines and, when useful,
// one action. No host module, no I/O: core-tab.js reads (exec, files) and hands the results in; node tests check this file (flujo/tests/core/modelo.test.mjs).
// Anything that was not read is «no disponible»: nothing is invented.

export const NA = "no disponible";
export const REFRESH_MS = 60000; // the tab re-reads this often while it shows (and with ↻)

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
export const stripAnsi = (s) => String(s ?? "").replace(ANSI, "").replace(/\r/g, "");
const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

// 61000 -> «1 min»; the age of a timestamp: «hace 3 h».
export function ago(ms, now = Date.now()) {
  const t = num(ms);
  if (t === null || t <= 0) return null;
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "hace segundos";
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

// ---- parsers ---------------------------------------------------------------------------------------------------------

// `curl -s -m N -w "\n%{http_code} %{time_total}" <url>/health` -> { ok, ms, version, status, code } | { ok: false, error }. The body can carry a token: only status and
// version are kept.
export function parseEngramHealth(out) {
  const text = String(out ?? "").trim();
  const nl = text.lastIndexOf("\n");
  const tail = (nl >= 0 ? text.slice(nl + 1) : "").trim().split(/\s+/);
  const body = nl >= 0 ? text.slice(0, nl) : text;
  const code = Number(tail[0]);
  const secs = Number(tail[1]);
  if (!Number.isFinite(code) || code === 0) return { ok: false, error: "sin respuesta" };
  let j = null;
  try { j = JSON.parse(body); } catch { j = null; }
  const ok = code === 200 && (j?.status === "ok" || j === null);
  return { ok, code, ms: Number.isFinite(secs) ? Math.max(1, Math.round(secs * 1000)) : null, version: typeof j?.version === "string" ? j.version : null, status: j?.status ?? null, error: ok ? null : `HTTP ${code}` };
}

// GET /stats -> { observations, sessions, projects } | null.
export function parseEngramStats(text) {
  try {
    const j = JSON.parse(String(text ?? ""));
    const obs = num(j?.total_observations);
    if (obs === null) return null;
    return { observations: obs, sessions: num(j.total_sessions) ?? 0, projects: Array.isArray(j.projects) ? j.projects.length : 0 };
  } catch { return null; }
}

// GET /observations/recent -> the newest `created_at` (ms) | null.
export function parseEngramRecent(text) {
  try {
    const j = JSON.parse(String(text ?? ""));
    const list = Array.isArray(j) ? j : Array.isArray(j?.observations) ? j.observations : [];
    let best = null;
    for (const o of list) {
      const t = Date.parse(o?.created_at ?? o?.updated_at ?? "");
      if (Number.isFinite(t) && (best === null || t > best)) best = t;
    }
    return best;
  } catch { return null; }
}

// `gga version` -> «2.10.1».
export function parseGgaVersion(out) {
  const m = /v?(\d+\.\d+\.\d+[\w.-]*)/.exec(stripAnsi(out));
  return m ? m[1] : null;
}

// `gga config` -> { provider, rules, strict } (the Values block; «Not set» -> null).
export function parseGgaConfig(out) {
  const text = stripAnsi(out);
  const pick = (key) => {
    const m = new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, "m").exec(text);
    const v = m ? m[1].trim() : "";
    return v && !/^not set$/i.test(v) ? v : null;
  };
  return { provider: pick("PROVIDER"), rules: pick("RULES_FILE"), strict: pick("STRICT_MODE") };
}

// A git hook's text is the GGA one when it runs gga.
export const isGgaHook = (text) => /\bgga\b|gentleman[- ]guardian/i.test(String(text ?? ""));

// `gentle-ai skill-registry list --json` -> { count, scopes: { user, project }, paths: [..] } | null.
export function parseRegistryList(text) {
  try {
    const j = JSON.parse(String(text ?? ""));
    if (!Array.isArray(j)) return null;
    const scopes = {};
    for (const s of j) scopes[s?.scope ?? "otro"] = (scopes[s?.scope ?? "otro"] ?? 0) + 1;
    return { count: j.length, scopes, paths: j.map((s) => s?.path).filter((p) => typeof p === "string") };
  } catch { return null; }
}

// stale: the registry file is older than the newest skill file, or it does not exist. mtimes in ms; `skillTimes` = the skills' mtimes.
export function registryStale(registryMtime, skillTimes) {
  const r = num(registryMtime);
  if (r === null) return true;
  const newest = Math.max(0, ...(skillTimes ?? []).map(num).filter((t) => t !== null));
  return newest > r;
}

// `gentle-shell --version` -> { version, pi, home, isolated }.
export function parseShellVersion(out) {
  const text = stripAnsi(out);
  const v = /gentle-shell\s+v?(\S+)/i.exec(text);
  const pi = /^pi\s+v?(\S+)/im.exec(text);
  const hm = /^home\s+(?:(isolated|shared)\s+)?(.+?)\s*$/im.exec(text);
  return { version: v ? v[1] : null, pi: pi ? pi[1] : null, home: hm ? hm[2] : null, isolated: hm?.[1] === "isolated" };
}

// `gentle-ai --version` -> «5.1.0».
export function parseAiVersion(out) {
  const m = /gentle-ai\s+v?(\S+)/i.exec(stripAnsi(out));
  return m ? m[1] : null;
}

// `gentle-ai review mode status --json` -> { effective, source } | null.
export function parseRddStatus(text) {
  try {
    const st = JSON.parse(String(text ?? ""))?.status;
    return st?.effective ? { effective: String(st.effective), source: st.source ? String(st.source) : null } : null;
  } catch { return null; }
}

// `gentle-ai review status --cwd <repo>` (JSON) -> { lineages, status } | null.
export function parseReviewStatus(text) {
  try {
    const j = JSON.parse(String(text ?? ""));
    if (!j || typeof j !== "object") return null;
    return { lineages: Array.isArray(j.entries) ? j.entries.length : 0, status: typeof j.status === "string" ? j.status : null };
  } catch { return null; }
}

// ---- cards ---------------------------------------------------------------------------------------------------------------

const line = (k, v, tone = null, mono = true) => ({ k, v: v === null || v === undefined || v === "" ? NA : String(v), tone: v === null || v === undefined || v === "" ? "muted" : tone, mono });
const short = (p, home) => (p && home && String(p).startsWith(home) ? `~${String(p).slice(home.length)}` : String(p ?? ""));

// d = { engram, gga, registry, ai, shell, home, now }; each block is null (not read yet) or an object with `error` when the tool is missing / failed.
// -> [{ id, title, tone, loading, lines: [{ k, v, tone, mono }], action?: { id, label, tip } }] in the order of the tab.
export function buildCards(d = {}) {
  const now = d.now ?? Date.now();
  const cards = [];

  const e = d.engram;
  const eng = { id: "engram", title: "Engram", tone: "muted", loading: !e, lines: [] };
  if (e) {
    if (e.error && !e.ok) {
      eng.tone = "err";
      eng.lines.push(line("servidor", "no responde", "err"), line("detalle", e.error, "muted"));
      eng.lines.push(line("proyecto", e.project, "text"));
    } else {
      eng.tone = e.ms !== null && e.ms !== undefined && e.ms > 800 ? "warn" : "ok";
      eng.lines.push(line("servidor", `sí${e.version ? ` · v${e.version}` : ""}${e.ms ? ` · ${e.ms} ms` : ""}`, eng.tone === "ok" ? "ok" : "warn"));
      eng.lines.push(line("proyecto", e.project, "text"));
      eng.lines.push(line("observaciones", e.observations !== null && e.observations !== undefined ? String(e.observations) : null, "text"));
      eng.lines.push(line("último guardado", ago(e.lastAt, now) ?? (e.observations === 0 ? "nada guardado" : null), "muted"));
    }
  }
  cards.push(eng);

  const g = d.gga;
  const gga = { id: "gga", title: "GGA · Guardian Angel", tone: "muted", loading: !g, lines: [] };
  if (g) {
    if (!g.installed) {
      gga.tone = "warn";
      gga.lines.push(line("instalado", "no", "warn"), line("versión", null), line("hook", null), line("proveedor", null));
      if (g.error) gga.lines.push(line("detalle", g.error, "muted"));
    } else {
      gga.tone = g.hook && g.provider ? "ok" : "warn";
      gga.lines.push(line("instalado", `sí · v${g.version ?? "?"}`, "ok"));
      gga.lines.push(line("activo en el repo", g.hook === null || g.hook === undefined ? null : g.hook ? "sí · hook pre-commit" : "no · sin hook", g.hook ? "ok" : "warn"));
      gga.lines.push(line("proveedor", g.provider, g.provider ? "text" : "warn"));
      if (g.hook === false) gga.action = { id: "gga-copy", label: "Copiar instalar hook", tip: "Copia `gga install` (ejecútalo en la carpeta del repositorio)", text: "gga install" };
    }
  }
  cards.push(gga);

  const r = d.registry;
  const reg = { id: "registry", title: "Skill registry", tone: "muted", loading: !r, lines: [] };
  if (r) {
    if (r.error && r.count === null) {
      reg.tone = "warn";
      reg.lines.push(line("skills", null), line("actualizado", null), line("obsoleto", null));
    } else {
      reg.tone = r.stale === true ? "warn" : r.stale === null || r.stale === undefined ? "muted" : "ok";
      const sc = Object.entries(r.scopes ?? {}).map(([k, n]) => `${n} ${k}`).join(" · ");
      reg.lines.push(line("skills", `${r.count}${sc ? ` · ${sc}` : ""}`, "text"));
      reg.lines.push(line("actualizado", r.has === false ? "nunca" : ago(r.mtime, now), r.has === false ? "warn" : "muted"));
      reg.lines.push(line("obsoleto", r.stale === null || r.stale === undefined ? null : r.stale ? (r.has === false ? "sí · no hay registro" : "sí · hay skills más nuevas") : "no", r.stale ? "warn" : "ok"));
      if (r.path) reg.lines.push(line("archivo", short(r.path, d.home), "muted"));
    }
    reg.action = { id: "registry-refresh", label: "Refrescar registry", tip: "Ejecuta `gentle-ai skill-registry refresh` (regenera el archivo del registro)" };
  }
  cards.push(reg);

  const a = d.ai;
  const ai = { id: "ai", title: "Gentle AI", tone: "muted", loading: !a, lines: [] };
  if (a) {
    if (!a.version) {
      ai.tone = "warn";
      ai.lines.push(line("versión", null), line("modo RDD", null), line("revisiones abiertas", null));
    } else {
      ai.tone = a.rdd?.effective === "off" ? "warn" : "ok";
      ai.lines.push(line("versión", a.version, "text"));
      ai.lines.push(line("modo RDD", a.rdd?.effective ? `${a.rdd.effective}${a.rdd.source ? ` · ${a.rdd.source}` : ""}` : null, a.rdd?.effective === "on" ? "ok" : "warn"));
      ai.lines.push(line("revisiones abiertas", a.lineages === null || a.lineages === undefined ? null : String(a.lineages), a.lineages > 0 ? "warn" : "text"));
      if (a.repo) ai.lines.push(line("repositorio", short(a.repo, d.home), "muted"));
    }
  }
  cards.push(ai);

  const s = d.shell;
  const sh = { id: "shell", title: "Gentle Shell", tone: "muted", loading: !s, lines: [] };
  if (s) {
    if (!s.version && !s.session) {
      sh.tone = "warn";
      sh.lines.push(line("versión", null), line("perfil", null), line("modelo", null), line("permisos", null));
    } else {
      sh.tone = s.permission === "yolo" ? "warn" : "ok";
      sh.lines.push(line("versión", s.version ? `${s.version}${s.pi ? ` · pi ${s.pi}` : ""}` : null, "text"));
      sh.lines.push(line("perfil", s.profile, "text"));
      sh.lines.push(line("modelo", s.model ? `${s.model}${s.effort ? ` · ${s.effort}` : ""}` : null, "text"));
      sh.lines.push(line("permisos", s.permission, s.permission === "yolo" ? "warn" : "text"));
      sh.lines.push(line("home", s.home ? short(s.home, d.home) : null, "muted"));
    }
  }
  cards.push(sh);

  return cards;
}

// How many cards need attention (the strip's badge): err or warn.
export const issueCount = (cards) => (cards ?? []).filter((c) => !c.loading && (c.tone === "err" || c.tone === "warn")).length;
