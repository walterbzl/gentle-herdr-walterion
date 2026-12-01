// flujo-api/logic.js: the pure part of the API tester (no host imports; node tests it:
// flujo/tests/api/logic.test.mjs). The live BE port,
// tree grouping and filter, the request (URL, headers, token), `curl`, the per-project memory file.
// The memory file `flujo/api/<slug>.json` holds ONLY { baseUrl, headers } and never an Authorization value.

export const METHOD_LIST = ["GET", "POST", "PUT", "PATCH", "DELETE"];
// A header is a credential (never written to flujo/api/<slug>.json, left out of curl copies by default) when its name is
// authorization / cookie / set-cookie or contains key, token, secret, auth, session, jwt, signature, credential, password,
// passwd, apim or subscription (Ocp-Apim-Subscription-Key, X-Auth, X-Session-Id, jwt, ...). Case-insensitive.
export const SECRET_HEADER = /^(?:authorization|cookie|set-cookie)$|key|token|secret|auth|session|jwt|signature|credential|passw(?:or)?d|apim|subscription/i;

// The same project root written in another style (slashes, trailing slash, case) is the same root.
export const sameRoot = (a, b) => normPath(a) === normPath(b);

// B-L5: the per-project memory may be written only for the root whose memory was loaded, and only when the save was
// scheduled for the root that is still current (a debounced save of project A never lands in project B).
export function canSaveMemory({ loadedRoot, root, scheduledRoot }) {
  return Boolean(normPath(root)) && Boolean(normPath(loadedRoot)) && sameRoot(loadedRoot, root) && sameRoot(scheduledRoot, root);
}

// ---- folders (the PROJECT of a tab comes from project.js, C30; nothing here decides it) ------------------

export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
export function rootsRelate(a, b) {
  const x = normPath(a);
  const y = normPath(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
const isHome = (p, home) => { const n = normPath(p); return !n || n === normPath(home); };

// B-M2 project identity: `<leaf slug>-<hash8>` of the whole root (project.js, the same rule as the PowerShell scripts);
// `legacySlugOf` is the old leaf-only slug (only for finding files named before B-M2).
export { slugOf, legacySlugOf } from "./project.js";

export const roleOf = (t) => { const r = String(t?.labels?.["flujo.role"] ?? "").toUpperCase(); return r === "BE" || r === "FE" ? r : null; };

// ---- live BE server port -----------------------------------------------------------------------------

export const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;

// The port a dev server announced in its log: `port: "3010"`, `port=3010`, `listening on :3010`,
// `http://localhost:3010`. The last announcement wins; null when none.
export function portFromLogs(text) {
  const t = String(text ?? "").replace(ANSI, "");
  const pats = [
    /\bport["']?\s*[:=]\s*["']?(\d{2,5})\b/gi,
    /\b(?:listening|running|started|escuchando)\b[^\n]*?(?:port|puerto|:)\s*(\d{2,5})\b/gi,
    /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{2,5}))\b/gi,
  ];
  let best = null;
  for (const re of pats) for (const m of t.matchAll(re)) {
    const n = Number(m[1]);
    if (n >= 80 && n <= 65535 && (!best || m.index >= best.at)) best = { port: n, at: m.index };
  }
  return best ? best.port : null;
}

// The live BE server terminal of the project (the flujo.root related to `root`, role BE, live): its address or null.
export function liveBeTerminal(terms, root) {
  const mine = (terms ?? []).filter((t) => roleOf(t) === "BE" && t.state === "live" && rootsRelate(t.labels?.["flujo.root"], root));
  return mine.length ? String(mine[0].address) : null;
}

// Base URL to start with: what the person saved, else the live BE port, else the detected default port.
export function defaultBase({ remembered, livePort, detectedPort }) {
  if (remembered) return { url: remembered, from: "memoria" };
  if (livePort) return { url: `http://localhost:${livePort}`, from: "servidor BE en vivo" };
  return { url: `http://localhost:${detectedPort ?? 3000}`, from: "puerto detectado" };
}

// ---- tree: groups and filter -------------------------------------------------------------------------

// Group of an endpoint: its first two fixed segments ("/api/tickets"); a Postman folder; an unmounted file's folder.
export function groupOf(e) {
  if (e.source === "postman") return e.group || "(sin carpeta)";
  if (e.sinMontar) return `(sin montar) ${String(e.file ?? "").replace(/[^/]*$/, "").replace(/\/$/, "") || "."}`;
  const segs = String(e.path).split("/").filter(Boolean);
  const fixed = [];
  for (const s of segs) { if (/^[:{]/.test(s) || fixed.length === 2) break; fixed.push(s); }
  return fixed.length ? `/${fixed.join("/")}` : "/";
}

// Words that must all appear in "METHOD path tags file group name".
export function matchesFilter(e, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${e.method} ${e.path} ${(e.tags ?? []).join(" ")} ${e.file ?? ""} ${e.group ?? ""} ${e.name ?? ""} ${e.dinamica ? "dinamica dinámica" : ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

// -> [{ key, items: [endpoint] }] keeping the endpoints' order; groups ordered: unmounted last, then by key.
export function groupEndpoints(endpoints, query = "") {
  const map = new Map();
  for (const e of endpoints ?? []) {
    if (!matchesFilter(e, query)) continue;
    const key = groupOf(e);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()].map(([key, items]) => ({ key, items })).sort((a, b) => Number(a.key.startsWith("(sin montar)")) - Number(b.key.startsWith("(sin montar)")) || a.key.localeCompare(b.key));
}

// The path shown under its group header: what follows the group's fixed prefix, "/" when nothing.
export function shortPath(e, key) {
  if (e.source === "postman" || e.sinMontar || !String(e.path).startsWith(key)) return e.path;
  return e.path.slice(key.length) || "/";
}

// ---- the request -------------------------------------------------------------------------------------

// Placeholders of a path: ":id" and "{name}" -> names (a name may repeat).
export const placeholders = (path) => {
  const out = [];
  const add = (n) => { if (n && !out.includes(n)) out.push(n); };
  for (const m of String(path).matchAll(/:([A-Za-z_$][\w$]*)\??/g)) add(m[1]);
  for (const m of String(path).matchAll(/\{([^{}]+)\}/g)) add(m[1].trim());
  return out;
};

// baseUrl + path with the values put in. -> { url, missing: [names without a value] }
export function buildUrl(baseUrl, path, values = {}, query = "") {
  const missing = [];
  const put = (name) => {
    const v = String(values[name] ?? "").trim();
    if (!v) { missing.push(name); return null; }
    return encodeURIComponent(v);
  };
  let p = String(path ?? "").replace(/\{([^{}]+)\}/g, (m, n) => put(n.trim()) ?? m);
  p = p.replace(/:([A-Za-z_$][\w$]*)\??/g, (m, n) => put(n) ?? m);
  const base = String(baseUrl ?? "").trim().replace(/\/+$/, "");
  let url = `${base}${p.startsWith("/") ? p : `/${p}`}`;
  const q = String(query ?? "").trim().replace(/^\?/, "");
  if (q) url += `${url.includes("?") ? "&" : "?"}${q}`;
  return { url, missing: [...new Set(missing)] };
}

// "Name: value" lines -> [{ name, value }] (blank lines and # comments skipped).
export function parseHeaders(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf(":");
    if (i < 1) continue;
    out.push({ name: t.slice(0, i).trim(), value: t.slice(i + 1).trim() });
  }
  return out;
}
export const headersText = (list) => (list ?? []).map((h) => `${h.name}: ${h.value}`).join("\n");

// The Authorization value for what was typed in the token field: "Bearer x" as is, a bare token gets "Bearer ".
export function authValue(token) {
  const t = String(token ?? "").trim();
  if (!t) return null;
  return /^(?:bearer|basic|token|digest)\s+\S/i.test(t) ? t : `Bearer ${t}`;
}

const hasBody = (method) => !["GET", "HEAD"].includes(String(method).toUpperCase());

// Everything fetch needs. headers: the editor's list (a secret-looking header there is sent as written), the token
// field wins for Authorization; Content-Type: application/json is added for a body that has none.
// -> { method, url, missing, headers: [{name,value,secret}], body }
export function buildRequest({ method, baseUrl, path, values, query, headersTextValue, token, body }) {
  const m = String(method ?? "GET").toUpperCase();
  const { url, missing } = buildUrl(baseUrl, path, values, query);
  const headers = parseHeaders(headersTextValue).filter((h) => h.name.toLowerCase() !== "authorization" || !authValue(token));
  const auth = authValue(token);
  if (auth) headers.push({ name: "Authorization", value: auth });
  const text = hasBody(m) ? String(body ?? "") : "";
  if (text.trim() && !headers.some((h) => h.name.toLowerCase() === "content-type")) headers.push({ name: "Content-Type", value: "application/json" });
  return { method: m, url, missing, headers: headers.map((h) => ({ ...h, secret: SECRET_HEADER.test(h.name) })), body: text.trim() ? text : null };
}

const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// A curl command. The value of Authorization (and of any secret-looking header) is left out
// (`<token>`) unless `includeToken`.
export function curlOf(req, { includeToken = false } = {}) {
  const parts = ["curl"];
  if (req.method !== "GET") parts.push("-X", req.method);
  parts.push(sq(req.url));
  for (const h of req.headers) {
    const value = h.secret && !includeToken ? (/^authorization$/i.test(h.name) ? (/^\S+\s/.test(h.value) ? `${h.value.split(/\s/)[0]} <token>` : "<token>") : "<secreto>") : h.value;
    parts.push("-H", sq(`${h.name}: ${value}`));
  }
  if (req.body != null) parts.push("--data-raw", sq(req.body));
  return parts.join(" ");
}

// Response text -> { text, json }: pretty-printed with 2 spaces when it is JSON.
export function prettyBody(text) {
  const raw = String(text ?? "");
  const t = raw.trim();
  if (t && (t[0] === "{" || t[0] === "[" || t[0] === '"')) {
    try { return { text: JSON.stringify(JSON.parse(t), null, 2), json: true }; } catch { /* not JSON */ }
  }
  return { text: raw, json: false };
}

export const statusTone = (status) => (status >= 200 && status < 300 ? "ok" : status >= 300 && status < 400 ? "info" : status >= 400 && status < 500 ? "warn" : status >= 500 ? "err" : "muted");
export const methodTone = (m) => ({ GET: "info", POST: "ok", PUT: "warn", PATCH: "accentSoft", DELETE: "err" }[String(m).toUpperCase()] ?? "muted");
export const elapsedText = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);
export const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// A body to start with: Postman's raw body; "{}" for a method that sends one; "" otherwise.
export function defaultBody(e, method) {
  if (e?.body) return e.body;
  return hasBody(method ?? e?.method) ? "{}" : "";
}

// ---- the per-project memory (flujo/api/<slug>.json): NO secrets ---------------------------------------

// What is written to disk: the base URL and the headers that are not secrets.
export function memoryOf({ baseUrl, headersTextValue }) {
  const headers = parseHeaders(headersTextValue).filter((h) => !SECRET_HEADER.test(h.name));
  return { baseUrl: String(baseUrl ?? "").trim(), headers };
}
export const memoryText = (m) => `${JSON.stringify(memoryOf(m), null, 2)}\n`;

// File text -> { baseUrl, headers } (never trusts a secret header that someone put there by hand).
export function parseMemory(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return { baseUrl: "", headers: [] }; }
  const baseUrl = typeof j?.baseUrl === "string" ? j.baseUrl.trim() : "";
  const headers = (Array.isArray(j?.headers) ? j.headers : [])
    .filter((h) => h && typeof h.name === "string" && h.name.trim() && !SECRET_HEADER.test(h.name))
    .map((h) => ({ name: h.name.trim(), value: String(h.value ?? "") }));
  return { baseUrl, headers };
}

// The tab's name: "API · <project>".
export const tabName = (root) => `API · ${leaf(root) || "proyecto"}`;
