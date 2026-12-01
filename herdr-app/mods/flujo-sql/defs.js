// flujo-sql/defs.js: the SQL definition parser (flujo-agentes S21, contract C28). Pure: no host imports, no I/O;
// node tests it (flujo/tests/sql/defs.test.mjs).
//
// Reads SQL text and finds only FUNCTION, PROCEDURE, VIEW, MATERIALIZED VIEW and TRIGGER definitions (never tables):
//  * one object per file with a header block `/* nombre / Descripción / Creado / Última edición / Prueba */`
//    (`**/bd/definiciones/*.sql`, the usual layout),
//  * several objects per file, redefined by later migrations (`db/migrations/NNN_*.sql`, `prisma/migrations/*/migration.sql`,
//    any other `*.sql`): statements are applied in file order, the latest `CREATE` wins and a `DROP` removes the object.
// Nothing here runs SQL or touches a database.

export const KIND_LABEL = { function: "Función", procedure: "Procedimiento", view: "Vista", trigger: "Trigger" };

// ---- scanner: comments, strings and statements ------------------------------------------------------

const TOKEN = /--[^\n]*|\/\*[\s\S]*?\*\/|[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$|;/g;
const blank = (s) => s.replace(/[^\r\n]/g, " ");

// -> { m, nc, semis }: `m` = text with comments AND string/dollar-quoted contents blanked (structure only),
// `nc` = text with only the comments blanked (strings kept: default values), `semis` = offsets of the top-level `;`.
export function scanSql(text) {
  const t = String(text ?? "");
  const m = [];
  const nc = [];
  const semis = [];
  let last = 0;
  const re = new RegExp(TOKEN.source, "g");
  let x;
  while ((x = re.exec(t))) {
    const tok = x[0];
    const i = x.index;
    if (tok === ";") { semis.push(i); continue; }
    const head = t.slice(last, i);
    m.push(head);
    nc.push(head);
    if (tok.startsWith("--") || tok.startsWith("/*")) {
      m.push(blank(tok));
      nc.push(blank(tok));
      last = i + tok.length;
    } else if (tok[0] === "$") {
      const close = t.indexOf(tok, i + tok.length);
      const end = close < 0 ? t.length : close + tok.length;
      const body = t.slice(i + tok.length, close < 0 ? t.length : close);
      m.push(tok + blank(body) + (close < 0 ? "" : tok));
      nc.push(t.slice(i, end));
      last = end;
      re.lastIndex = end;
    } else if (tok[0] === '"') {
      m.push(tok);
      nc.push(tok);
      last = i + tok.length;
    } else {
      const q = tok.indexOf("'");
      m.push(tok.slice(0, q + 1) + blank(tok.slice(q + 1, -1)) + "'");
      nc.push(tok);
      last = i + tok.length;
    }
  }
  const tail = t.slice(last);
  m.push(tail);
  nc.push(tail);
  return { m: m.join(""), nc: nc.join(""), semis };
}

// The text with its comments blanked, INCLUDING the `--` / `/* */` comments inside dollar-quoted bodies (strings kept).
const COMMENT_OR_STRING = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"/g;
export const stripComments = (text) => String(text ?? "").replace(COMMENT_OR_STRING, (t) => (t.startsWith("--") || t.startsWith("/*") ? blank(t) : t));

// Offsets of every line start, to turn an offset into a 1-based line number.
function lineStarts(text) {
  const out = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}
function lineAt(starts, pos) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

// ---- header block ------------------------------------------------------------------------------------

const FIELD = /^(Descripci[oó]n|Creado|[ÚU]ltima edici[oó]n|Prueba)\s*:\s*(.*)$/i;
const FIELD_KEY = (k) => {
  const n = k.toLowerCase();
  return n.startsWith("descr") ? "descripcion" : n.startsWith("creado") ? "creado" : n.startsWith("prueba") ? "prueba" : "ultimaEdicion";
};

const commentLines = (block) => block.replace(/^\s*\/\*/, "").replace(/\*\/\s*$/, "").split(/\r?\n/).map((l) => l.replace(/^\s*\*\s?/, "").trim()).filter(Boolean);

// A `/* nombre / Descripción: ... / Prueba: ... */` block -> { nombre, descripcion?, creado?, ultimaEdicion?, prueba? }
// (continuation lines are appended to the last field); null when the block has none of those fields.
export function parseHeader(block) {
  const lines = commentLines(String(block ?? ""));
  if (!lines.length) return null;
  const [first, ...rest] = lines;
  if (FIELD.test(first)) return null;
  const h = { nombre: first };
  let cur = null;
  let any = false;
  for (const line of rest) {
    const f = FIELD.exec(line);
    if (f) { cur = FIELD_KEY(f[1]); h[cur] = f[2]; any = true; } else if (cur) h[cur] = `${h[cur]} ${line}`;
  }
  return any ? h : null;
}

// The comment right above a statement: its text (`/* */` block or the adjacent `--` lines).
function leadingComment(leading) {
  const s = String(leading ?? "");
  const trimmed = s.replace(/\s+$/, "");
  if (trimmed.endsWith("*/")) {
    const i = trimmed.lastIndexOf("/*");
    return i >= 0 ? { block: trimmed.slice(i) } : null;
  }
  // an empty line between the comment and the statement breaks the link
  if (/\r?\n[ \t]*\r?\n[ \t]*$/.test(s)) return null;
  const lines = trimmed.split(/\r?\n/);
  const out = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim();
    if (l.startsWith("--")) out.unshift(l.replace(/^-+\s?/, ""));
    else break;
  }
  return out.length ? { lines: out } : null;
}

// ---- names and parameters ------------------------------------------------------------------------------

const IDENT = '(?:"(?:[^"]|"")+"|[A-Za-z_\\u0080-\\uffff][\\w$\\u0080-\\uffff]*)';
const QNAME = new RegExp(`^\\s*(${IDENT}(?:\\s*\\.\\s*${IDENT})*)`);
const unq = (id) => (id.startsWith('"') ? id.slice(1, -1).replace(/""/g, '"') : id);

function readQName(m, pos) {
  const x = QNAME.exec(m.slice(pos));
  if (!x) return null;
  const parts = x[1].match(new RegExp(IDENT, "g")).map(unq);
  return { name: parts[parts.length - 1], schema: parts.length > 1 ? parts[parts.length - 2] : null, end: pos + x[0].length };
}

// Index of the `)` that closes the `(` at `open` (in the masked text); -1 when unbalanced.
function matchParen(m, open) {
  let depth = 0;
  for (let i = open; i < m.length; i++) {
    const c = m[i];
    if (c === '"') { const j = m.indexOf('"', i + 1); if (j < 0) return -1; i = j; continue; }
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// Ranges [a, b) of the top-level comma separated parts of m[from, to).
function splitTop(m, from, to) {
  const out = [];
  let depth = 0;
  let a = from;
  for (let i = from; i < to; i++) {
    const c = m[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { out.push([a, i]); a = i + 1; }
  }
  out.push([a, to]);
  return out.filter(([x, y]) => m.slice(x, y).trim());
}

const collapse = (s) => String(s).replace(/\s+/g, " ").trim();

// `double precision`, `character varying(10)`, `timestamp without time zone`, `integer[]`, `numeric(10, 2)`: a param with only this is unnamed.
const TYPE_ONLY = /^(?:double precision|(?:character|char|bit|national character|national char) varying(?:\s*\(\s*\d+\s*\))?|(?:timestamp|time)(?:\s*\(\s*\d+\s*\))?(?:\s+with(?:out)?\s+time\s+zone)?|interval(?:\s.*)?|[\w."]+(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\s*\[\s*\d*\s*\])*)$/i;

// One parameter: { mode: IN|OUT|INOUT|VARIADIC, name|null, type, default|null }.
function parseParam(nn, mm) {
  const di = mm.search(/\bDEFAULT\b|=/i);
  const left = di >= 0 ? nn.slice(0, di) : nn;
  const def = di >= 0 ? collapse(nn.slice(di).replace(/^\s*(?:DEFAULT\b|=)\s*/i, "")) : null;
  let rest = collapse(left);
  let mode = "IN";
  const md = /^(INOUT|IN|OUT|VARIADIC)\s+/i.exec(rest);
  if (md) { mode = md[1].toUpperCase(); rest = rest.slice(md[0].length); }
  let name = null;
  let type = rest;
  if (!TYPE_ONLY.test(rest)) {
    const q = /^("(?:[^"]|"")+")\s+(.*)$/.exec(rest);
    const w = q ?? /^(\S+)\s+(.*)$/.exec(rest);
    if (w) { name = unq(w[1]); type = w[2]; }
  }
  return { mode, name, type, default: def };
}

// Replaces what is inside parentheses by spaces, so a keyword search only sees depth 0.
// (Built from slices, never char by char: `out += c` is quadratic in the host's JS engine and froze the scan.)
function flatten(m) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (c === "(") {
      if (depth === 0) { parts.push(m.slice(from, i + 1)); from = i + 1; }
      depth++;
    } else if (c === ")" && depth > 0) {
      depth--;
      if (depth === 0) { parts.push(blank(m.slice(from, i))); from = i; }
    }
  }
  parts.push(depth > 0 ? blank(m.slice(from)) : m.slice(from));
  return parts.join("");
}

const ATTR = "LANGUAGE|AS|IMMUTABLE|STABLE|VOLATILE|STRICT|CALLED|RETURNS|SECURITY|COST|ROWS|PARALLEL|LEAKPROOF|NOT|WINDOW|SET|TRANSFORM|SUPPORT";

// ---- one statement -------------------------------------------------------------------------------------

const CREATE = /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|RECURSIVE)\s+)?(?:CONSTRAINT\s+)?(FUNCTION|PROCEDURE|MATERIALIZED\s+VIEW|VIEW|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?/i;
const DROP = /^DROP\s+(FUNCTION|PROCEDURE|MATERIALIZED\s+VIEW|VIEW|TRIGGER)\s+(?:IF\s+EXISTS\s+)?/i;

function parseRoutine(kind, mm, nn, nameEnd) {
  const open = mm.indexOf("(", nameEnd);
  const between = open < 0 ? "x" : mm.slice(nameEnd, open);
  if (open < 0 || /\S/.test(between)) return { params: [], returns: null, language: null, volatility: null };
  const close = matchParen(mm, open);
  if (close < 0) return { params: [], returns: null, language: null, volatility: null };
  const params = splitTop(mm, open + 1, close).map(([a, b]) => parseParam(nn.slice(a, b), mm.slice(a, b)));
  const flat = flatten(mm.slice(close + 1));
  const rest = nn.slice(close + 1);
  let returns = null;
  const r = /\bRETURNS\s+/i.exec(flat);
  if (r && kind === "function") {
    const from = r.index + r[0].length;
    const stop = new RegExp(`\\s(?:${ATTR})\\b`, "i").exec(flat.slice(from));
    returns = collapse(rest.slice(from, stop ? from + stop.index : undefined));
  }
  const lang = /\bLANGUAGE\s+(\w+)/i.exec(flat);
  const vol = /\b(IMMUTABLE|STABLE|VOLATILE)\b/i.exec(flat);
  return { params, returns, language: lang ? lang[1].toLowerCase() : null, volatility: vol ? vol[1].toLowerCase() : null, securityDefiner: /\bSECURITY\s+DEFINER\b/i.test(flat) };
}

function parseTrigger(mm, nn, nameEnd) {
  const after = mm.slice(nameEnd);
  const t = /^\s*(BEFORE|AFTER|INSTEAD\s+OF)\s+/i.exec(after);
  const flat = flatten(after);
  const on = /\sON\s+/i.exec(flat);
  const ev = { timing: t ? collapse(t[1]).toUpperCase() : "", events: "", table: null, tableSchema: null, forEach: null, fn: null, when: null };
  if (t && on) ev.events = collapse(nn.slice(nameEnd).slice(t[0].length, on.index)).replace(/\b(?:insert|update|delete|truncate|or|of)\b/gi, (w) => w.toUpperCase());
  if (on) {
    const q = readQName(after, on.index + on[0].length);
    if (q) { ev.table = q.name; ev.tableSchema = q.schema; }
  }
  const fe = /\bFOR\s+(?:EACH\s+)?(ROW|STATEMENT)\b/i.exec(flat);
  if (fe) ev.forEach = fe[1].toUpperCase();
  const wh = /\bWHEN\s*\(/i.exec(flat);
  if (wh) { const p = flat.indexOf("(", wh.index); const c = matchParen(after, p); if (c > 0) ev.when = collapse(nn.slice(nameEnd).slice(p + 1, c)); }
  const ex = /\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+/i.exec(flat);
  if (ex) { const q = readQName(after, ex.index + ex[0].length); if (q) ev.fn = q.name; }
  return ev;
}

// Statement (masked mm, comment-free nn, original tt) -> an operation or null.
// { op:"create", kind, name, schema, ... } | { op:"drop", kind, name } | { op:"trigger-create", ... } | { op:"trigger-drop", ... }
export function parseStatement(mm, nn, tt) {
  const head = mm.trimStart();
  const off = mm.length - head.length;
  const c = CREATE.exec(head);
  if (c) {
    const k = c[1].replace(/\s+/g, " ").toLowerCase();
    const q = readQName(mm, off + c[0].length);
    if (!q) return null;
    if (k === "trigger") {
      const ev = parseTrigger(mm, nn, q.end);
      return { op: "trigger-create", name: q.name, schema: q.schema, ...ev, text: nl(tt.trim()) };
    }
    const base = { op: "create", name: q.name, schema: q.schema, definition: tt.trim(), materialized: k === "materialized view" };
    if (k === "view" || k === "materialized view") return { ...base, kind: "view", params: [], returns: null, language: null, volatility: null };
    const r = parseRoutine(k, mm, nn, q.end);
    const trig = k === "function" && /^(?:event_)?trigger$/i.test(r.returns ?? "");
    return { ...base, kind: trig ? "trigger" : k, triggerFunction: trig, ...r };
  }
  const d = DROP.exec(head);
  if (d) {
    const k = d[1].replace(/\s+/g, " ").toLowerCase();
    const kind = k === "materialized view" ? "view" : k;
    const ops = [];
    let pos = off + d[0].length;
    for (;;) {
      const q = readQName(mm, pos);
      if (!q) break;
      pos = q.end;
      let table = null;
      let args = null; // the argument types written after the name: which overload goes away
      const rest = mm.slice(pos);
      const par = /^\s*\(/.exec(rest);
      if (par) {
        const open = pos + par[0].length - 1;
        const cl = matchParen(mm, open);
        if (cl > 0) args = splitTop(mm, open + 1, cl).map(([a, b]) => parseParam(nn.slice(a, b), mm.slice(a, b)));
        pos = cl < 0 ? mm.length : cl + 1;
      }
      const on = /^\s+ON\s+/i.exec(mm.slice(pos));
      if (on) { const tq = readQName(mm, pos + on[0].length); if (tq) { table = tq.name; pos = tq.end; } }
      ops.push(kind === "trigger" ? { op: "trigger-drop", name: q.name, table } : { op: "drop", kind, name: q.name, schema: q.schema, args });
      const comma = /^\s*,/.exec(mm.slice(pos));
      if (!comma) break;
      pos += comma[0].length;
    }
    return ops.length ? (ops.length === 1 ? ops[0] : { op: "multi", ops }) : null;
  }
  return null;
}

// ---- one file -------------------------------------------------------------------------------------------

// SQL text -> [{ ...operation, header, comment, line }] in statement order. `header` = the parsed
// `/* nombre / Descripción ... */` block above the statement; `comment` = free comment text above it.
export function parseSqlFile(text) {
  const t = String(text ?? "");
  const { m, nc, semis } = scanSql(t);
  const starts = lineStarts(t);
  const out = [];
  let s = 0;
  const bounds = [...semis.map((i) => i + 1), t.length];
  for (const e of bounds) {
    if (e <= s) continue;
    const mseg = m.slice(s, e);
    const sig = mseg.search(/\S/);
    if (sig >= 0) {
      const a = s + sig;
      const mm = m.slice(a, e);
      if (/^(?:CREATE|DROP)\b/i.test(mm)) {
        const op = parseStatement(mm, nc.slice(a, e), t.slice(a, e));
        if (op) {
          const leadText = t.slice(s, a);
          const lead = leadingComment(leadText);
          let header = null;
          let comment = "";
          if (lead?.block) { header = parseHeader(lead.block); if (!header) comment = commentLines(lead.block).join(" "); } else if (lead?.lines) comment = lead.lines.join(" ");
          // the header block may be followed by `--` comment lines before the CREATE: the last header-looking block above wins
          if (!header) for (const b of leadText.match(/\/\*[\s\S]*?\*\//g) ?? []) header = parseHeader(b) ?? header;
          if (header) comment = "";
          const line = lineAt(starts, a);
          for (const o of op.op === "multi" ? op.ops : [op]) out.push({ ...o, header, comment: collapse(comment), line });
        }
      }
    }
    s = e;
  }
  return out;
}

// ---- the catalog (all files) ---------------------------------------------------------------------------

// Order of application: loose `*.sql` first, then migrations (`db/migrations`, `prisma/migrations/<ts>/migration.sql`),
// then the one-object-per-file `bd/definiciones` folders, which are the source of truth when a project has several.
// Backups (`_respaldo_x.sql`, `respaldos/`, `*.bak.sql`) are never definitions.
export function classifyPath(rel) {
  const p = String(rel).replace(/\\/g, "/");
  if (/(^|\/)(?:_|)(?:respaldos?|backups?|bak)(?:[_./-]|$)|(^|\/)_[^/]*\.sql$/i.test(p)) return { rank: -1, group: "backup" };
  // reference copies and fixtures of the test suites (src/bd/pruebas/*.sql, test/fixtures/...) define nothing of the project
  if (/(^|\/)(?:pruebas?|tests?|__tests__|e2e|fixtures?|mocks?|ejemplos?|examples?)\//i.test(p)) return { rank: -1, group: "pruebas" };
  if (/(^|\/)bd\/definiciones\/[^/]+\.sql$/i.test(p)) return { rank: 2, group: "definiciones" };
  if (/(^|\/)migrations\/.+\.sql$/i.test(p)) return { rank: 1, group: "migrations" };
  return { rank: 0, group: "sql" };
}

const nl = (x) => String(x).replace(/\r\n?/g, "\n");
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// files: [{ rel, text }] (or { rel, ops } already parsed with parseSqlFile: the scanner parses one file at a time so the screen can breathe) -> { objects: [...], files: n, ignored: [rel] }
// An object: { key, name, schema, kind: function|procedure|view|trigger, materialized, triggerFunction, params, returns,
// language, volatility, header, description, prueba, file, line, definition, versions, fires: [trigger events], standalone }.
export function buildCatalog(files) {
  const ignored = [];
  const used = [];
  for (const f of files) {
    const c = classifyPath(f.rel);
    if (c.rank < 0) ignored.push(f.rel); else used.push({ ...f, rank: c.rank });
  }
  used.sort((a, b) => a.rank - b.rank || cmp(migrationKey(a.rel), migrationKey(b.rel)));
  // name -> Map(signature -> object): overloads of a routine live side by side; the latest created one is the one shown
  const variants = new Map();
  const versions = new Map();
  const tops = [];
  let seq = 0;
  for (const f of used) {
    for (const op of f.ops ?? parseSqlFile(f.text)) {
      const key = String(op.name).toLowerCase();
      if (op.op === "create") {
        versions.set(key, (versions.get(key) ?? 0) + 1);
        if (!variants.has(key)) variants.set(key, new Map());
        const sig = signatureKey(op.kind, op.params);
        const prev = variants.get(key).get(sig);
        variants.get(key).set(sig, {
          key, name: op.name, schema: op.schema, kind: op.kind, materialized: op.materialized, triggerFunction: Boolean(op.triggerFunction),
          params: op.params, returns: op.returns, language: op.language, volatility: op.volatility, securityDefiner: Boolean(op.securityDefiner),
          header: op.header, description: op.header?.descripcion ?? op.comment ?? "", prueba: op.header?.prueba ?? "",
          file: f.rel, line: op.line, definition: nl(op.definition), versions: versions.get(key), fires: [], replaces: prev ? { file: prev.file, line: prev.line } : null,
          signature: sig, seq: ++seq,
        });
      } else if (op.op === "drop") {
        const vs = variants.get(key);
        if (!vs) continue;
        // DROP name(types) removes that overload; DROP name alone removes the routine
        if (op.args && (op.kind === "function" || op.kind === "procedure")) { vs.delete(signatureKey(op.kind, op.args)); if (!vs.size) variants.delete(key); } else variants.delete(key);
      } else if (op.op === "trigger-create" || op.op === "trigger-drop") {
        tops.push({ ...op, file: f.rel });
      }
    }
  }
  const map = new Map();
  for (const [key, vs] of variants) {
    const all = [...vs.values()].sort((a, b) => b.seq - a.seq);
    const [top, ...others] = all;
    map.set(key, { ...top, overloads: others.map((o) => ({ signature: o.signature, params: o.params, file: o.file, line: o.line })) });
  }
  // triggers, in order: attach to their (local) function, else stand alone
  for (const t of tops) {
    if (t.op === "trigger-drop") {
      for (const [key, o] of [...map]) {
        o.fires = o.fires.filter((e) => !(e.name.toLowerCase() === String(t.name).toLowerCase() && (!t.table || !e.table || e.table.toLowerCase() === t.table.toLowerCase())));
        if (o.standalone === true && !o.fires.length) map.delete(key);
      }
      continue;
    }
    const ev = { name: t.name, timing: t.timing, events: t.events, table: t.table, tableSchema: t.tableSchema, forEach: t.forEach, fn: t.fn, when: t.when, file: t.file, line: t.line, text: t.text };
    const fnKey = String(t.fn ?? t.name).toLowerCase();
    const target = map.get(fnKey);
    if (target && (target.triggerFunction || target.kind === "trigger")) {
      target.fires.push(ev);
      target.definition = `${target.definition}\n\n${t.text}`;
    } else {
      const tkey = String(t.name).toLowerCase();
      const own = map.get(tkey);
      if (own && own.standalone === true) { own.fires.push(ev); own.definition = `${own.definition}\n\n${t.text}`; continue; }
      map.set(tkey, {
        key: tkey, name: t.name, schema: t.schema, kind: "trigger", materialized: false, triggerFunction: false, params: [], returns: null, language: null,
        volatility: null, securityDefiner: false, header: null, description: t.fn ? `dispara ${t.fn}` : "", prueba: "", file: t.file, line: t.line,
        definition: t.text, versions: 1, fires: [ev], replaces: null, standalone: true, fnName: t.fn, overloads: [],
      });
    }
  }
  const objects = [...map.values()].sort((a, b) => cmp(a.key, b.key));
  return { objects, files: used.length, ignored };
}

// Types that identify an overload: the input params' types, lower case, without schema or length, common aliases unified.
const TYPE_ALIAS = { int: "integer", int4: "integer", int8: "bigint", int2: "smallint", varchar: "character varying", bool: "boolean", timestamp: "timestamp without time zone", timestamptz: "timestamp with time zone", float8: "double precision", float4: "real", decimal: "numeric", char: "character" };
export function signatureKey(kind, params) {
  if (kind !== "function" && kind !== "procedure" && kind !== "trigger") return "";
  return (params ?? []).filter((p) => p.mode !== "OUT").map((p) => {
    let t = String(p.type ?? "").toLowerCase().replace(/\s+/g, " ").replace(/\b(?:public|pg_catalog)\./g, "").replace(/\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)/g, "");
    const arr = (/(?:\s*\[\s*\d*\s*\])+$/.exec(t) ?? [""])[0].replace(/\s+/g, "");
    t = t.replace(/(?:\s*\[\s*\d*\s*\])+$/, "").trim();
    return `${TYPE_ALIAS[t] ?? t}${arr}`;
  }).join(",");
}

// Migration files sort by their own name (001_x.sql, 20260721135348_y/migration.sql): the folder of a prisma `migration.sql`.
function migrationKey(rel) {
  const p = String(rel).replace(/\\/g, "/");
  const m = /(?:^|\/)([^/]+)\/migration\.sql$/i.exec(p);
  return (m ? m[1] : p.split("/").pop()).toLowerCase() + "\u0000" + p.toLowerCase();
}

export const typeLabel = (o) => (o.kind === "view" && o.materialized ? "Vista materializada" : KIND_LABEL[o.kind] ?? o.kind);
