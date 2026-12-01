// flujo-api/schema.js: what an endpoint expects and answers, read from the source text alone (flujo-agentes S20,
// contract C27). Pure: no host imports and no Node imports; it takes the same `reader` as detect.js
// ({ read(path) -> string|null, list(path) -> [{ name, dir }] }, both async). Nothing is ever executed.
//
// Public:
//  - createProject(reader, root)            files cache + import/declaration lookup for one backend.
//  - parseZod(text, project, file)          a SUBSET of Zod source -> field tree (z.object, string / number / int /
//                                           boolean / date / enum / literal / array / union / record, coerce, optional /
//                                           nullable / nullish / default, min / max / length / regex / email / uuid / url,
//                                           nested objects, .extend / .merge / .pick / .omit / .partial, spreads,
//                                           const schemas by name (also imported), helper functions that return a schema or
//                                           a `z.transform` (typed by a heuristic and flagged `heur`).
//  - analyzeEndpoint(project, endpoint, { errors })
//                                           { code, input, output } for one detected endpoint:
//                                           code   = snippets (handler with the route line, validators, schemas),
//                                           input  = path params / query / body fields, from Zod or `inferido`
//                                                    (req.query.x, c.req.query('x'), destructuring, whitelists),
//                                           output = the static envelopes (res.status(n).json({...}), c.json({...}),
//                                                    services followed) with file:line, plus the error envelopes.
//  - findErrorEnvelopes(project)            the error middleware / responder envelopes of the backend.
//  - exampleOf / exampleJson(fields)        an example body from the fields.
//  - shapeOfJson(value) / shapeLines(shape) the `Forma real` of a JSON response.
//  - flattenFields / typeText / highlightLines: display helpers.

import { prepare, scanBrackets, parseFile, resolveRel, dirOf, relPath, slash } from "./detect.js";

const SRC_EXT = [".ts", ".js", ".mjs", ".cjs", ".mts", ".cts", ".tsx", ".jsx"];
const IS_SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const IS_TEST = /\.(?:test|spec|integracion|e2e)\.[cm]?[jt]sx?$|\.d\.ts$/i;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".turbo", ".cache", "vendor", "test", "tests", "__tests__", "__mocks__"]);
const MAX_SNIPPET = 80;
const MAX_DEPTH = 8;
const esc = (s) => String(s).replace(/[$.*+?^{}()|[\]\\]/g, "\\$&");
const IDENT = "[A-Za-z_$][\\w$]*";
const KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "async", "new", "void", "delete", "throw", "else", "do", "case", "in", "of", "super", "import", "export", "const", "let", "var", "class", "yield", "this"]);
const GLOBAL_CALLEES = new Set(["res", "req", "c", "ctx", "response", "request", "console", "JSON", "Object", "Array", "Number", "String", "Math", "Promise", "Date", "z", "zod", "Boolean", "Set", "Map", "parseInt", "parseFloat", "require", "fetch", "next", "Error", "Symbol", "RegExp", "BigInt", "Buffer", "process", "logger", "app", "router"]);

// ---- small text helpers -------------------------------------------------------------------------------

const norm = (raw) => { const { clean, code } = prepare(String(raw ?? "").trim()); return { t: clean, c: code }; };

// "{ a, b: 1 }" / "[x, y]" / "(p, q)" at the start of `raw` -> its top-level pieces (trimmed) and where it ends.
function pieces(raw) {
  const { t, c } = norm(raw);
  if (!/^[[{(]/.test(c)) return null;
  const sb = scanBrackets(c, 0);
  if (!sb) return null;
  return { items: sb.args.map((a) => t.slice(a.s, a.e).trim()).filter(Boolean), end: sb.end, t, c };
}

function litOf(text) {
  const t = String(text ?? "").trim();
  let m = /^'((?:[^'\\]|\\.)*)'$/.exec(t) || /^"((?:[^"\\]|\\.)*)"$/.exec(t) || /^`([^`$\\]*)`$/.exec(t);
  if (m) return { v: m[1].replace(/\\(.)/g, "$1") };
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return { v: Number(t) };
  if (t === "true") return { v: true };
  if (t === "false") return { v: false };
  if (t === "null") return { v: null };
  return null;
}
const short = (s, n = 40) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// End (exclusive) of the expression that starts at code[from]: `;`, a closing bracket of the enclosing group, or a
// newline at depth 0 when the next line does not continue it.
function exprEnd(code, from) {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    const ch = code[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") { if (--depth < 0) return i; }
    else if (depth === 0 && ch === ";") return i;
    else if (depth === 0 && ch === "\n") {
      let p = i - 1;
      while (p >= from && /\s/.test(code[p])) p--;
      let q = i + 1;
      while (q < code.length && /\s/.test(code[q])) q++;
      const prev = p >= from ? code[p] : "";
      const next = q < code.length ? code[q] : "";
      if (!prev || "=>(,+-*/|&?:<".includes(prev) || ".?:|&+*/=,".includes(next) || /^(?:as|satisfies)\s/.test(code.slice(q, q + 12))) continue;
      return i;
    }
  }
  return code.length;
}

// ---- project: files, declarations, imports ----------------------------------------------------------------

function lineStarts(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return starts;
}

// A declaration by name in one parsed file: const / let / var / function (a function-valued const is a `func`).
// -> { name, file, kind: "func"|"expr", start, end, startLine, endLine, line, text, docText, init, params,
//      bodyBlock, bodyExpr } (offsets into the file text) or null.
function declOf(f, name) {
  if (f.decls.has(name)) return f.decls.get(name);
  const re = new RegExp(`(?:^|[^\\w$.])((?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?)(?:(const|let|var)\\s+${esc(name)}(?![\\w$])|function\\s*\\*?\\s*${esc(name)}(?![\\w$]))`, "g");
  const { code, clean, src } = f;
  let out = null;
  for (const m of code.matchAll(re)) {
    let s = m.index;
    if (!/^(?:export|const|let|var|function|async|default|declare)/.test(m[0])) s++;
    const after = m.index + m[0].length;
    const isFn = !m[2];
    const d = { name, file: f.path, kind: "expr", start: s, end: after, init: null, params: [], bodyBlock: null, bodyExpr: null };
    if (isFn) {
      let i = after;
      while (/\s/.test(code[i] ?? "")) i++;
      if (code[i] === "<") { let dep = 0; for (; i < code.length; i++) { if (code[i] === "<") dep++; else if (code[i] === ">" && --dep === 0) { i++; break; } } }
      while (/\s/.test(code[i] ?? "")) i++;
      if (code[i] !== "(") continue;
      fillFunction(d, f, i);
    } else {
      let i = after;
      let depth = 0;
      let eq = -1;
      for (; i < code.length; i++) {
        const ch = code[i];
        if (ch === "(" || ch === "[" || ch === "{") depth++;
        else if (ch === ")" || ch === "]" || ch === "}") depth--;
        else if (depth === 0 && ch === ";") break;
        else if (depth === 0 && ch === "=" && code[i + 1] !== ">" && code[i + 1] !== "=" && !"=!<>".includes(code[i - 1] ?? "")) { eq = i; break; }
      }
      if (eq < 0) continue;
      let is = eq + 1;
      while (/\s/.test(code[is] ?? "")) is++;
      const ie = exprEnd(code, is);
      d.init = { s: is, e: ie };
      d.end = ie;
      const ic = code.slice(is, ie);
      if (/^(?:async\s*)?(?:\(|[A-Za-z_$][\w$]*\s*=>|function\b)/.test(ic)) {
        const p = ic.search(/\(/);
        const arrowId = /^(?:async\s*)?([A-Za-z_$][\w$]*)\s*=>/.exec(ic);
        if (arrowId) fillArrowSingle(d, f, is, ie, arrowId);
        else if (p >= 0) fillFunction(d, f, is + p, ie);
      } else d.bodyExpr = { s: is, e: ie };
    }
    if (code[d.end] === ";") d.end++;
    // the comment lines right above belong to the snippet
    const lineOf = f.lineOf;
    let startLine = lineOf(d.start);
    while (startLine > 1 && /^\s*(?:\/\/|\/\*|\*)/.test(f.lines[startLine - 2] ?? "")) startLine--;
    d.startLine = startLine;
    d.line = lineOf(d.start);
    d.endLine = lineOf(Math.max(d.start, d.end - 1));
    d.text = src.slice(d.start, d.end);
    d.docText = src.slice(f.starts[startLine - 1], d.end);
    d.cleanText = clean.slice(d.start, d.end);
    out = d;
    break;
  }
  f.decls.set(name, out);
  return out;
}

const paramNames = (paramsText) => {
  const p = pieces(paramsText);
  return (p?.items ?? []).map((x) => (/^\s*(?:\.\.\.)?\s*([A-Za-z_$][\w$]*)/.exec(x) ?? [])[1] ?? null);
};

// d.init / function at `open` (the "(" of the parameter list): params, body block or body expression.
function fillFunction(d, f, open, limit = f.code.length) {
  const { code } = f;
  const sb = scanBrackets(code, open);
  if (!sb) return;
  d.kind = "func";
  d.params = paramNames(f.clean.slice(open, sb.end));
  let j = sb.end;
  let depth = 0;
  let arrow = false;
  for (; j < limit; j++) {
    const ch = code[j];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0 && ch === "{") break;
    else if (depth === 0 && ch === "=" && code[j + 1] === ">") { arrow = true; j += 2; break; }
  }
  while (/\s/.test(code[j] ?? "")) j++;
  if (code[j] === "{") {
    const body = scanBrackets(code, j);
    d.bodyBlock = { s: j, e: body ? body.end : limit };
    d.end = d.bodyBlock.e;
    d.bodyExpr = lastReturn(f, d.bodyBlock);
  } else if (arrow) {
    let e = exprEnd(code, j);
    if (e > limit || d.init) e = d.init ? d.init.e : e;
    let s = j;
    const w = /^\(/.test(code.slice(s, e)) ? scanBrackets(code, s) : null;
    if (w && w.end === e) { s++; e--; }
    d.bodyExpr = { s, e };
    d.end = Math.max(d.end, e);
  }
}

function fillArrowSingle(d, f, is, ie, m) {
  d.kind = "func";
  d.params = [m[1]];
  let j = is + m[0].length;
  while (/\s/.test(f.code[j] ?? "")) j++;
  if (f.code[j] === "{") {
    const body = scanBrackets(f.code, j);
    d.bodyBlock = { s: j, e: body ? body.end : ie };
    d.bodyExpr = lastReturn(f, d.bodyBlock);
  } else d.bodyExpr = { s: j, e: ie };
}

// The expression of the last `return` that sits directly in the block (not in a nested function).
function lastReturn(f, block) {
  const { code } = f;
  let depth = 0;
  let found = null;
  for (let i = block.s; i < block.e; i++) {
    const ch = code[i];
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (depth === 1 && ch === "r" && /^return(?![\w$])/.test(code.slice(i, i + 7)) && !/[\w$.]/.test(code[i - 1] ?? "")) {
      let s = i + 6;
      while (/[ \t]/.test(code[s] ?? "")) s++;
      if (code[s] === ";" || code[s] === "\n" || code[s] === "}") continue;
      found = { s, e: exprEnd(code, s), ret: i };
    }
  }
  return found;
}

export function createProject(reader, root) {
  const files = new Map();
  const missing = new Set();
  const project = {
    reader,
    root: slash(root).replace(/\/+$/, ""),
    rel(path) { return relPath(this.root, path); },
    async load(path) {
      path = slash(path);
      if (files.has(path)) return files.get(path);
      if (missing.has(path)) return null;
      let src = null;
      try { src = await reader.read(path); } catch { src = null; }
      if (src == null) { missing.add(path); return null; }
      let parsed;
      try { parsed = parseFile(path, src); } catch { missing.add(path); return null; }
      const f = { path, src, clean: parsed.clean, code: parsed.code, lineOf: parsed.lineOf, parsed, starts: lineStarts(src), lines: src.split("\n").map((l) => l.replace(/\r$/, "")), decls: new Map() };
      files.set(path, f);
      return f;
    },
    async resolveSpec(from, spec) {
      if (!spec.startsWith(".")) return null;
      const base = resolveRel(dirOf(from), spec);
      const stripped = base.replace(/\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i, "");
      const tries = [base, ...SRC_EXT.map((e) => `${base}${e}`), ...SRC_EXT.map((e) => `${stripped}${e}`), ...SRC_EXT.map((e) => `${base}/index${e}`)];
      for (const t of tries) {
        if (files.has(t)) return t;
        if (IS_SOURCE.test(t) && await this.load(t)) return t;
      }
      return null;
    },
    // A name as seen from `file`: its declaration there or in the file it is imported from (re-exports followed).
    async lookup(file, name, depth = 0) {
      if (depth > 6) return null;
      const f = await this.load(file);
      if (!f) return null;
      if (name.includes(".")) {
        const [head, ...rest] = name.split(".");
        const imp = f.parsed.imports.get(head);
        if (!imp || rest.length !== 1) return null;
        const t = await this.resolveSpec(file, imp.spec);
        return t ? this.lookupExport(t, rest[0], depth + 1) : null;
      }
      const d = declOf(f, name);
      if (d) return d;
      const imp = f.parsed.imports.get(name);
      if (!imp) return null;
      const t = await this.resolveSpec(file, imp.spec);
      return t ? this.lookupExport(t, imp.imported, depth + 1) : null;
    },
    async lookupExport(file, exported, depth = 0) {
      const f = await this.load(file);
      if (!f || depth > 6) return null;
      const e = f.parsed.exports.get(exported);
      if (e?.from) {
        const t = await this.resolveSpec(file, e.from);
        return t ? this.lookupExport(t, e.name, depth + 1) : null;
      }
      if (e?.local) return this.lookup(file, e.local, depth + 1);
      if (exported === "default" || exported === "*") return null;
      return this.lookup(file, exported, depth + 1);
    },
    // Text of a declaration piece (initializer / body expression) as { file, text }.
    textOf(d, range) { const f = files.get(d.file); return f ? f.clean.slice(range.s, range.e) : ""; },
    lines(file) { return files.get(slash(file))?.lines ?? null; },
  };
  return project;
}

// ---- Zod subset -------------------------------------------------------------------------------------------

const field = (type, extra = {}) => ({ type, required: true, nullable: false, constraints: [], ...extra });

// A callback text (z.transform(...)) or a helper's text -> a typed field by what the code does. Always `heur`.
export function inferFromText(text) {
  const t = String(text ?? "");
  const f = field("any", { heur: true });
  if (/\bnew Date\b|toISOString|Date\.parse/.test(t)) f.type = "date";
  else if (/parseInt|entero|\binteger\b|Number\.isInteger|\bint\b/i.test(t)) f.type = "integer";
  else if (/parseFloat|\bNumber\s*\(|\bn[uú]mero\b|\bnumber\b/i.test(t)) f.type = "number";
  else if (/booleano|\bboolean\b/i.test(t)) f.type = "boolean";
  else if (/typeof\s+\w+\s*[!=]==?\s*['"]string['"]|\.trim\s*\(\)|\btexto\b|\bstring\b/i.test(t)) f.type = "string";
  if (f.type === "string" && /EMAIL_REGEX|\bemail\b/i.test(t)) f.format = "email";
  const bin = /\b(\w+)\s*===\s*(\d+)\s*\|\|\s*\1\s*===\s*(\d+)/.exec(t);
  if (bin) { f.type = "integer"; f.values = [Number(bin[2]), Number(bin[3])]; }
  if (/\bundefined\b/.test(t)) f.required = false;
  if (/(?:return|\?|:)\s*null\b|===\s*null\b/.test(t) && /\bnull\b/.test(t)) f.nullable = true;
  if (/===\s*undefined\s*\?\s*undefined\s*:\s*fallar/.test(t)) f.forbidden = true;
  const max = /(?:superar|exceder|m[aá]ximo(?: de)?)\s+(?:los\s+)?(\d+)\s+caracteres/i.exec(t);
  if (max) f.constraints.push(`max ${max[1]}`);
  const msg = /(?:fallar|addIssue)\s*\([^)]*?['"`]([^'"`]{4,})['"`]/.exec(t);
  if (msg && f.forbidden) f.note = msg[1];
  return f;
}

const STRING_FORMATS = new Set(["email", "uuid", "url", "guid", "cuid", "cuid2", "ulid", "nanoid", "ipv4", "ipv6", "emoji", "cidr", "base64", "jwt", "e164"]);
const lit = (text) => { const l = litOf(text); return l ? l.v : undefined; };

async function resolveValue(raw, ctx) {
  const l = litOf(raw);
  if (l) return l.v;
  const t = String(raw ?? "").trim();
  if (new RegExp(`^${IDENT}$`).test(t)) {
    const d = await ctx.project.lookup(ctx.file, t);
    if (d?.init) { const x = litOf(ctx.project.textOf(d, d.init)); if (x) return x.v; }
  }
  return t;
}

async function listValues(raw, ctx) {
  const t = String(raw ?? "").trim();
  const arr = pieces(t);
  if (arr && t.startsWith("[")) return arr.items.map((x) => lit(x)).filter((v) => v !== undefined);
  if (new RegExp(`^${IDENT}$`).test(t)) {
    const d = await ctx.project.lookup(ctx.file, t);
    if (d?.init) return listValues(ctx.project.textOf(d, d.init), { ...ctx, file: d.file });
  }
  const ov = /^Object\.values\(\s*(\w+)\s*\)/.exec(t);
  if (ov) {
    const d = await ctx.project.lookup(ctx.file, ov[1]);
    if (d?.init) {
      const o = pieces(ctx.project.textOf(d, d.init));
      if (o) return o.items.map((x) => lit((/^[^:]+:\s*([\s\S]+)$/.exec(x) ?? [])[1])).filter((v) => v !== undefined);
    }
  }
  return [];
}

const mergeFields = (a, b) => {
  const out = [...a];
  for (const f of b) { const i = out.findIndex((x) => x.name === f.name); if (i >= 0) out[i] = f; else out.push(f); }
  return out;
};

async function objectFields(raw, ctx, depth) {
  const p = pieces(raw);
  if (!p || !p.t.startsWith("{")) return [];
  let out = [];
  for (const item of p.items) {
    if (item.startsWith("...")) {
      const ref = item.slice(3).trim();
      const z = await parseExpr(ref, ctx, depth + 1);
      if (z?.fields) out = mergeFields(out, z.fields);
      continue;
    }
    const m = /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*:\s*([\s\S]+)$/.exec(item);
    if (m) {
      const f = await parseExpr(m[4], ctx, depth + 1);
      out = mergeFields(out, [{ name: m[1] ?? m[2] ?? m[3], ...f }]);
    } else if (new RegExp(`^${IDENT}$`).test(item)) {
      const f = await parseExpr(item, ctx, depth + 1);
      out = mergeFields(out, [{ name: item, ...f }]);
    }
  }
  return out;
}

// -> field tree of a Zod expression (never throws; unknown pieces become type "any").
export async function parseZod(raw, project, file) {
  return parseExpr(raw, { project, file: slash(file) }, 0);
}

// Same as parseZod but keeps the context (used when a declaration lives in another file).
async function parseExpr(raw, ctx, depth) {
  if (depth > MAX_DEPTH) return field("any", { note: "demasiado anidado" });
  if (typeof raw !== "string") return field("any");
  const { t, c } = norm(raw);
  if (!t) return field("any");
  const x = ctx;
  let f;
  let i = 0;
  let m = /^(?:z|zod)\s*\.\s*(?:(coerce|iso)\s*\.\s*)?([A-Za-z]+)\s*(?:<[^()]*>)?\s*\(/.exec(t);
  if (m) {
    const open = m[0].length - 1;
    const sb = scanBrackets(c, open);
    if (!sb) return field("any");
    const args = sb.args.map((a) => t.slice(a.s, a.e).trim());
    f = await baseOf(m[2], args, m[1], x, depth);
    if (m[1] === "coerce") f.coerce = true;
    i = sb.end;
  } else if ((m = /^([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*\(/.exec(t)) && !/^(?:z|zod)$/.test(m[1])) {
    const open = m[0].length - 1;
    const sb = scanBrackets(c, open);
    if (!sb) return field("any");
    const args = sb.args.map((a) => t.slice(a.s, a.e).trim());
    f = await helperField(m[1], args, x, depth);
    i = sb.end;
  } else if ((m = new RegExp(`^(${IDENT})(?:\\s*\\.\\s*(shape)\\b)?`).exec(t))) {
    let name = m[1];
    i = m[0].length;
    let d = await x.project.lookup(x.file, name);
    const ns = !d && new RegExp(`^\\s*\\.\\s*(${IDENT})`).exec(t.slice(i)); // namespace.CONST
    if (ns) { const full = `${name}.${ns[1]}`; const dn = await x.project.lookup(x.file, full); if (dn) { d = dn; name = full; i += ns[0].length; } }
    const bare = name;
    if (d && d.kind === "expr" && d.init) f = await parseExpr(x.project.textOf(d, d.init), { ...x, file: d.file }, depth + 1);
    else if (d && d.kind === "func") f = await helperField(bare, [], x, depth);
    else f = field("any", { note: `${name}?` });
  } else if (t.startsWith("(")) {
    const sb = scanBrackets(c, 0);
    if (!sb) return field("any");
    f = await parseExpr(t.slice(1, sb.end - 1), x, depth + 1);
    i = sb.end;
  } else return field("any");
  // chained methods
  const CHAIN = new RegExp(`\\s*\\.\\s*(${IDENT})\\s*(?:<[^()]*>)?\\s*\\(`, "y");
  for (;;) {
    CHAIN.lastIndex = i;
    const cm = CHAIN.exec(t);
    if (!cm) break;
    const open = cm.index + cm[0].length - 1;
    const sb = scanBrackets(c, open);
    if (!sb) break;
    const args = sb.args.map((a) => t.slice(a.s, a.e).trim());
    f = await applyMethod(f, cm[1], args, x, depth);
    i = sb.end;
  }
  return f;
}

async function baseOf(name, args, flag, ctx, depth) {
  const nested = (a) => parseExpr(a, ctx, depth + 1);
  switch (name) {
    case "string": return field("string");
    case "number": case "float32": case "float64": return field("number");
    case "int": case "int32": case "uint32": case "int64": case "uint64": case "bigint": return field("integer");
    case "boolean": case "stringbool": return field("boolean");
    case "date": return flag === "iso" ? field("string", { format: "date" }) : field("date");
    case "datetime": case "time": case "duration": return field("string", { format: `iso-${name}` });
    case "enum": return field("enum", { values: await listValues(args[0] ?? "", ctx) });
    case "nativeEnum": return field("enum", { values: await listValues(args[0] ?? "", ctx) });
    case "literal": { const v = lit(args[0] ?? ""); return field("enum", { values: v === undefined ? [] : [v], literal: true }); }
    case "array": case "set": return field("array", { items: args[0] ? await nested(args[0]) : field("any") });
    case "tuple": return field("array", { items: field("any") });
    case "object": case "strictObject": case "looseObject": return field("object", { fields: await objectFields(args[0] ?? "", ctx, depth) });
    case "record": case "map": return field("object", { record: true, fields: [], items: args[1] ? await nested(args[1]) : undefined });
    case "union": case "discriminatedUnion": case "xor": {
      const list = pieces(args[name === "discriminatedUnion" ? 1 : 0] ?? "");
      const opts = list ? await Promise.all(list.items.map(nested)) : [];
      if (opts.length && opts.every((o) => o.type === "enum" && !o.nullable)) return field("enum", { values: opts.flatMap((o) => o.values ?? []) });
      return field("union", { options: opts });
    }
    case "optional": { const f = await nested(args[0] ?? ""); f.required = false; return f; }
    case "nullable": { const f = await nested(args[0] ?? ""); f.nullable = true; return f; }
    case "nullish": { const f = await nested(args[0] ?? ""); f.required = false; f.nullable = true; return f; }
    case "any": case "unknown": case "custom": case "instanceof": case "file": case "lazy": case "never": return field("any");
    case "null": return field("null");
    case "undefined": case "void": return field("any", { required: false });
    case "transform": return inferFromText(args.join(","));
    case "preprocess": { const inner = args[1] ? await nested(args[1]) : null; return inner && inner.type !== "any" ? inner : inferFromText(args[0] ?? ""); }
    case "pipe": return args[1] ? nested(args[1]) : args[0] ? nested(args[0]) : field("any");
    case "intersection": { const a = await nested(args[0] ?? ""); const b = await nested(args[1] ?? ""); return field("object", { fields: mergeFields(a.fields ?? [], b.fields ?? []) }); }
    default: return field("any", { note: `z.${name}` });
  }
}

// `helper('msg')`: a function that returns a schema (or a `z.transform`) -> its field.
async function helperField(name, args, ctx, depth) {
  const d = await ctx.project.lookup(ctx.file, name);
  const note = args.map((a) => litOf(a)).find((l) => l && typeof l.v === "string")?.v;
  if (!d || d.kind !== "func") {
    return field("any", { note: note ?? `${name}(…)`, heur: true });
  }
  const body = d.bodyExpr ? ctx.project.textOf(d, d.bodyExpr) : "";
  let f;
  if (/^\s*(?:z|zod)\s*\./.test(body)) f = await parseExpr(body, { ...ctx, file: d.file }, depth + 1);
  else f = inferFromText(d.docText ?? d.text);
  if (f.heur && !f.note && note) f.note = note;
  if (note && !f.forbidden) f.note = note;
  f.via = name;
  return f;
}

async function applyMethod(f, name, args, ctx, depth) {
  const val = async (i) => { const v = await resolveValue(args[i] ?? "", ctx); return typeof v === "string" ? short(v, 24) : v; };
  switch (name) {
    case "optional": f.required = false; break;
    case "nullable": f.nullable = true; break;
    case "nullish": f.required = false; f.nullable = true; break;
    case "default": case "prefault": f.required = false; f.default = short(args[0] ?? "", 30); break;
    case "catch": f.required = false; break;
    case "min": case "gte": f.constraints.push(`min ${await val(0)}`); break;
    case "max": case "lte": f.constraints.push(`max ${await val(0)}`); break;
    case "gt": f.constraints.push(`> ${await val(0)}`); break;
    case "lt": f.constraints.push(`< ${await val(0)}`); break;
    case "length": f.constraints.push(`length ${await val(0)}`); break;
    case "multipleOf": case "step": f.constraints.push(`múltiplo de ${await val(0)}`); break;
    case "int": if (f.type === "number") f.type = "integer"; break;
    case "positive": f.constraints.push("> 0"); break;
    case "negative": f.constraints.push("< 0"); break;
    case "nonnegative": f.constraints.push("min 0"); break;
    case "nonpositive": f.constraints.push("max 0"); break;
    case "regex": f.constraints.push(`regex ${short(args[0] ?? "", 36)}`); break;
    case "startsWith": case "endsWith": case "includes": f.constraints.push(`${name} ${short(args[0] ?? "", 20)}`); break;
    case "nonempty": f.constraints.push("min 1"); break;
    case "datetime": case "date": case "time": f.format = name === "datetime" ? "iso-datetime" : name; break;
    case "ip": f.format = "ip"; break;
    case "refine": case "superRefine": case "check": {
      const msg = [...args].reverse().map((a) => litOf(a)).find((l) => l && typeof l.v === "string");
      const inline = /message\s*:\s*['"`]([^'"`]+)['"`]/.exec(args.join(","));
      f.constraints.push(`validación propia${msg || inline ? `: ${short(msg?.v ?? inline[1], 50)}` : ""}`);
      break;
    }
    case "describe": { const d = lit(args[0] ?? ""); if (typeof d === "string") f.description = d; break; }
    case "array": return field("array", { items: f });
    case "or": { const o = await parseExpr(args[0] ?? "", ctx, depth + 1); return field("union", { options: [f, o] }); }
    case "and": { const o = await parseExpr(args[0] ?? "", ctx, depth + 1); f.fields = mergeFields(f.fields ?? [], o.fields ?? []); break; }
    case "extend": case "safeExtend": {
      const a = args[0] ?? "";
      let add = [];
      if (a.startsWith("{")) add = await objectFields(a, ctx, depth);
      else { const o = await parseExpr(a.replace(/\.shape$/, ""), ctx, depth + 1); add = o.fields ?? []; }
      f.fields = mergeFields(f.fields ?? [], add);
      break;
    }
    case "merge": { const o = await parseExpr(args[0] ?? "", ctx, depth + 1); f.fields = mergeFields(f.fields ?? [], o.fields ?? []); break; }
    case "pick": case "omit": {
      const raw = args[0] ?? "";
      const keys = raw.startsWith("[") ? (pieces(raw)?.items ?? []).map((k) => lit(k)) : [...raw.matchAll(/['"]?([A-Za-z_$][\w$]*)['"]?\s*:\s*true/g)].map((k) => k[1]);
      f.fields = (f.fields ?? []).filter((x) => (name === "pick" ? keys.includes(x.name) : !keys.includes(x.name)));
      break;
    }
    case "partial": f.fields = (f.fields ?? []).map((x) => ({ ...x, required: false })); break;
    case "required": f.fields = (f.fields ?? []).map((x) => ({ ...x, required: true })); break;
    default: // trim, toLowerCase, transform, pipe, strict, brand, readonly… do not change what is expected
      if (STRING_FORMATS.has(name) && f.type === "string") f.format = name;
      break;
  }
  return f;
}

// ---- display helpers for fields ---------------------------------------------------------------------------

export function typeText(f) {
  let t;
  if (f.type !== "enum" && f.values?.length) t = `${f.type} (${f.values.join(" | ")})`;
  else if (f.type === "enum") t = f.values?.length ? `enum(${f.values.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join(" | ")})` : "enum";
  else if (f.type === "array") t = `array<${f.items ? typeText(f.items) : "any"}>`;
  else if (f.type === "union") t = (f.options ?? []).map(typeText).join(" | ") || "union";
  else if (f.type === "object") t = f.record ? "record" : "object";
  else t = f.type === "any" ? "any" : f.type;
  if (f.format && f.type === "string") t += ` · ${f.format}`;
  if (f.nullable) t += " | null";
  return t;
}
export function fieldFlags(f) {
  if (f.forbidden) return "no enviar";
  if (f.required === null || f.required === undefined) return "?";
  return f.required ? "requerido" : "opcional";
}

// Nested fields flattened for a table: [{ depth, name, type, flag, constraints, note, inferred, heur }].
export function flattenFields(fields, depth = 0) {
  const out = [];
  for (const f of fields ?? []) {
    const cons = [...(f.constraints ?? []), ...(f.default ? [`default ${f.default}`] : [])];
    out.push({ depth, name: f.name, type: typeText(f), flag: fieldFlags(f), required: f.required, forbidden: Boolean(f.forbidden), constraints: cons.join(" · "), note: f.note ?? f.description ?? "", inferred: Boolean(f.inferred), heur: Boolean(f.heur) });
    if (f.type === "object" && f.fields?.length) out.push(...flattenFields(f.fields, depth + 1));
    else if (f.type === "array" && f.items?.type === "object" && f.items.fields?.length) out.push(...flattenFields(f.items.fields, depth + 1));
  }
  return out;
}

// ---- example JSON from fields -----------------------------------------------------------------------------

export function exampleValue(f, depth = 0) {
  if (depth > 5) return null;
  if (f.default !== undefined && f.default !== "") { const l = litOf(f.default); if (l) return l.v; }
  switch (f.type) {
    case "enum": return f.values?.length ? f.values[0] : "valor";
    case "boolean": return true;
    case "integer": case "number": {
      if (f.values?.length) return f.values.includes(1) ? 1 : f.values[0];
      const min = f.constraints?.map((c) => /^min (-?\d+(?:\.\d+)?)$/.exec(c)).find(Boolean);
      return min ? Number(min[1]) : 1;
    }
    case "date": return "2025-01-01T00:00:00.000Z";
    case "string": {
      const fmt = f.format;
      if (fmt === "email") return "usuario-ejemplo";
      if (fmt === "uuid" || fmt === "guid") return "00000000-0000-4000-8000-000000000000";
      if (fmt === "url") return "https://ejemplo.com";
      if (fmt === "iso-datetime") return "2025-01-01T00:00:00.000Z";
      if (fmt === "date") return "2025-01-01";
      const min = f.constraints?.map((c) => /^(?:min|length) (\d+)$/.exec(c)).find(Boolean);
      return min && Number(min[1]) > 5 ? "x".repeat(Math.min(Number(min[1]), 40)) : "texto";
    }
    case "array": return f.items ? [exampleValue(f.items, depth + 1)] : [];
    case "object": return f.record ? {} : exampleOf(f.fields ?? [], depth + 1);
    case "union": return f.options?.length ? exampleValue(f.options[0], depth + 1) : null;
    default: return f.nullable ? null : "";
  }
}
export function exampleOf(fields, depth = 0) {
  const out = {};
  for (const f of fields ?? []) {
    if (f.forbidden) continue;
    out[f.name] = exampleValue(f, depth);
  }
  return out;
}
export const exampleJson = (fields) => JSON.stringify(exampleOf(fields), null, 2);

// ---- shapes: static envelopes and the real response -------------------------------------------------------

const leaf = (type, extra = {}) => ({ type, ...extra });

// "{ a: 1, b, ...(x && { c }) }" -> { type: "object", children: [{ key, optional?, spread?, node }] }
export function objectShape(raw, depth = 0) {
  const p = pieces(raw);
  if (!p || !p.t.startsWith("{")) return leaf("expr", { text: short(raw, 60) });
  const children = [];
  const add = (c) => { if (!children.some((x) => x.key === c.key)) children.push(c); };
  for (const item of p.items) {
    if (item.startsWith("...")) {
      const inner = item.slice(3).trim();
      const { t, c } = norm(inner);
      const brace = c.indexOf("{");
      if (/&&|\?/.test(c.slice(0, brace < 0 ? c.length : brace)) && brace >= 0) {
        const sb = scanBrackets(c, brace);
        if (sb) { for (const ch of objectShape(t.slice(brace, sb.end), depth + 1).children ?? []) add({ ...ch, optional: true }); continue; }
      }
      if (c.startsWith("{")) { for (const ch of objectShape(t, depth + 1).children ?? []) add(ch); continue; }
      add({ key: `…${short(inner, 24)}`, spread: true, node: leaf("expr", { text: short(inner, 40) }) });
      continue;
    }
    const m = /^(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*:\s*([\s\S]+)$/.exec(item);
    if (m) add({ key: m[1] ?? m[2] ?? m[3], node: valueShape(m[4], depth + 1) });
    else if (new RegExp(`^${IDENT}$`).test(item)) add({ key: item, node: leaf("expr", { text: item }) });
  }
  return { type: "object", children };
}

export function valueShape(raw, depth = 0) {
  const t = String(raw ?? "").trim();
  if (depth > 4) return leaf("expr", { text: short(t, 40) });
  const l = litOf(t);
  if (l) return l.v === null ? leaf("null") : leaf(typeof l.v === "boolean" ? "boolean" : typeof l.v === "number" ? "number" : "string", { lit: l.v });
  if (t.startsWith("{")) return objectShape(t, depth);
  if (t.startsWith("[")) { const p = pieces(t); return leaf("array", { items: p?.items?.[0] ? valueShape(p.items[0], depth + 1) : null }); }
  return leaf("expr", { text: short(t.replace(/^await\s+/, ""), 48) });
}

// -> lines [{ depth, text }] for display ("key: type" / "key: {" ...).
export function shapeLines(node, depth = 0, key = null) {
  const out = [];
  const k = key == null ? "" : `${key}: `;
  if (!node) return out;
  if (node.type === "object") {
    if (!node.children?.length) { out.push({ depth, text: `${k}{ }` }); return out; }
    out.push({ depth, text: `${k}{` });
    for (const c of node.children) out.push(...shapeLines(c.node, depth + 1, `${c.key}${c.optional ? "?" : ""}`));
    out.push({ depth, text: "}" });
    return out;
  }
  if (node.type === "array") {
    if (node.items && (node.items.type === "object" || node.items.type === "array")) {
      const inner = shapeLines(node.items, depth + 1);
      out.push({ depth, text: `${k}[${node.count != null ? ` ${node.count} ítems de` : " ítems de"}` });
      out.push(...inner);
      out.push({ depth, text: "]" });
      return out;
    }
    out.push({ depth, text: `${k}${node.items ? `${leafText(node.items)}[]` : "[]"}${node.count != null ? ` (${node.count})` : ""}` });
    return out;
  }
  out.push({ depth, text: `${k}${leafText(node)}` });
  return out;
}
function leafText(n) {
  if (n.type === "expr") return n.text;
  if (n.type === "null") return "null";
  if (n.type === "string" && n.lit !== undefined) return JSON.stringify(n.lit);
  if (n.lit !== undefined) return String(n.lit);
  if (n.type === "array") return n.items ? `${leafText(n.items)}[]` : "[]";
  if (n.type === "object") return "{…}";
  return n.type;
}

// The real response: keys / types tree of a parsed JSON value (an array shows the shape of its first item).
export function shapeOfJson(value, depth = 0) {
  if (value === null) return leaf("null");
  if (Array.isArray(value)) {
    return { type: "array", count: value.length, items: value.length && depth < 6 ? shapeOfJson(value[0], depth + 1) : null };
  }
  const ty = typeof value;
  if (ty === "object") {
    if (depth >= 6) return leaf("object-deep", { text: "{…}" });
    return { type: "object", children: Object.keys(value).map((k) => ({ key: k, node: shapeOfJson(value[k], depth + 1) })) };
  }
  if (ty === "string") return leaf("string", { lit: undefined, sample: short(value, 24) });
  return leaf(ty);
}
export function keysOfShape(node) { return node?.type === "object" ? (node.children ?? []).map((c) => c.key) : []; }

// ---- code scanning of one scope (handler, validator, service) -----------------------------------------------

const METHODLIKE = new Set(["map", "forEach", "filter", "length", "toString", "hasOwnProperty", "keys", "values", "entries", "trim", "reduce", "some", "every", "includes", "join", "slice", "then", "catch", "push", "parse", "safeParse", "parseAsync", "safeParseAsync", "find", "concat", "split", "toLowerCase", "toUpperCase", "at", "flat", "indexOf"]);

export function classify(expr, aliases = new Map()) {
  const t = String(expr ?? "").trim().replace(/^await\s+/, "").replace(/\s+as\s+[\s\S]+$/, "").replace(/^\(([\s\S]*)\)$/, "$1").replace(/!$/, "").trim();
  let m = /^(?:req|request)\s*\.\s*(body|query|params)(?:\s*\??\.\s*([A-Za-z_$][\w$]*)|\s*\[\s*['"]([^'"]+)['"]\s*\])?$/.exec(t);
  if (m) return { role: m[1], key: m[2] ?? m[3] };
  m = /^(?:c|ctx)\s*\.\s*req\s*\.\s*(?:json|parseBody|formData)\s*\(\s*\)(?:\s*\??\.\s*([A-Za-z_$][\w$]*))?$/.exec(t);
  if (m) return { role: "body", key: m[1] };
  m = /^(?:c|ctx)\s*\.\s*req\s*\.\s*(query|queries)\s*\(\s*(?:['"]([^'"]+)['"])?\s*\)$/.exec(t);
  if (m) return { role: "query", key: m[2] };
  m = /^(?:c|ctx)\s*\.\s*req\s*\.\s*param\s*\(\s*(?:['"]([^'"]+)['"])?\s*\)$/.exec(t);
  if (m) return { role: "params", key: m[1] };
  m = /^(?:c|ctx)\s*\.\s*req\s*\.\s*valid\s*\(\s*['"](json|form|query|param)['"]\s*\)$/.exec(t);
  if (m) return { role: { json: "body", form: "body", query: "query", param: "params" }[m[1]] };
  m = new RegExp(`^(${IDENT})(?:\\s*\\??\\.\\s*(${IDENT})|\\s*\\[\\s*['"]([^'"]+)['"]\\s*\\])?$`).exec(t);
  if (m && aliases.has(m[1])) return { role: aliases.get(m[1]), key: m[2] ?? m[3] };
  return null;
}

// Synchronous scan of a text ({ t: clean, c: code }) -> keys read per role, aliases, calls with a role argument,
// loop variables (whitelists). `seed`: Map name -> role.
export function scanText(t, c, seed = new Map()) {
  const aliases = new Map(seed);
  const keys = { body: new Map(), query: new Map(), params: new Map() };
  const rest = { body: null, query: null, params: null };
  const add = (role, key) => { if (key && !keys[role].has(key)) keys[role].set(key, {}); };
  for (let pass = 0; pass < 2; pass++) {
    for (const m of t.matchAll(new RegExp(`(?:const|let|var)\\s+(${IDENT})\\s*(?::[^=;\\n]+)?=\\s*([^;\\n]+)`, "g"))) {
      const k = classify(m[2], aliases);
      if (k && !k.key) aliases.set(m[1], k.role);
    }
  }
  for (const m of t.matchAll(/\b(?:req|request)\s*\.\s*(body|query|params)\s*\??\.\s*([A-Za-z_$][\w$]*)/g)) if (!METHODLIKE.has(m[2])) add(m[1], m[2]);
  for (const m of t.matchAll(/\b(?:req|request)\s*\.\s*(body|query|params)\s*\[\s*['"]([^'"]+)['"]\s*\]/g)) add(m[1], m[2]);
  for (const m of t.matchAll(/\b(?:c|ctx)\s*\.\s*req\s*\.\s*query\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) add("query", m[1]);
  for (const m of t.matchAll(/\b(?:c|ctx)\s*\.\s*req\s*\.\s*param\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) add("params", m[1]);
  for (const [name, role] of aliases) {
    for (const m of t.matchAll(new RegExp(`(?<![\\w$.])${esc(name)}\\s*(?:\\??\\.\\s*(${IDENT})|\\[\\s*['"]([^'"]+)['"]\\s*\\])`, "g"))) {
      if (m[1] && METHODLIKE.has(m[1])) continue;
      add(role, m[1] ?? m[2]);
    }
  }
  for (const m of t.matchAll(/(?:const|let|var)\s*\{([^{}]*)\}\s*(?::[^=]+)?=\s*([^;\n]+)/g)) {
    const k = classify(m[2], aliases);
    if (!k || k.key) continue;
    for (const part of m[1].split(",")) {
      const p = part.trim();
      if (!p) continue;
      if (p.startsWith("...")) { rest[k.role] = p.slice(3).trim(); continue; }
      const id = /^([A-Za-z_$][\w$]*)/.exec(p);
      if (id) add(k.role, id[1]);
    }
  }
  // loops over a whitelist: for (const key of KEYS) query[key] / KEYS.forEach((key) => ... query[key])
  const loops = [];
  for (const m of t.matchAll(new RegExp(`for\\s*\\(\\s*(?:const|let|var)\\s+(${IDENT})\\s+of\\s+(${IDENT}(?:\\.${IDENT})*)\\s*\\)`, "g"))) loops.push({ v: m[1], arr: m[2] });
  for (const m of t.matchAll(new RegExp(`(${IDENT}(?:\\.${IDENT})*)\\s*\\.\\s*(?:forEach|map|filter|some|every|reduce)\\s*\\(\\s*(?:async\\s*)?\\(?\\s*(${IDENT})`, "g"))) loops.push({ v: m[2], arr: m[1] });
  const whitelists = [];
  for (const l of loops) {
    for (const [name, role] of aliases) if (new RegExp(`(?<![\\w$.])${esc(name)}\\s*\\??\\.?\\[\\s*${esc(l.v)}\\s*\\]`).test(t)) whitelists.push({ role, arr: l.arr });
    for (const m of t.matchAll(new RegExp(`\\b(?:req|request)\\s*\\.\\s*(body|query|params)\\s*\\[\\s*${esc(l.v)}\\s*\\]`, "g"))) whitelists.push({ role: m[1], arr: l.arr });
    for (const m of t.matchAll(new RegExp(`\\b(?:c|ctx)\\s*\\.\\s*req\\s*\\.\\s*query\\s*\\(\\s*${esc(l.v)}\\s*\\)`, "g"))) whitelists.push({ role: "query", arr: l.arr });
  }
  // calls with a role argument
  const calls = [];
  const CALL = new RegExp(`(?<![\\w$.])(${IDENT}(?:\\s*\\.\\s*${IDENT})?)\\s*(?:<[^()<>]*>)?\\s*\\(`, "g");
  for (const m of c.matchAll(CALL)) {
    const name = m[1].replace(/\s+/g, "");
    const head = name.split(".")[0];
    if (KEYWORDS.has(head) || GLOBAL_CALLEES.has(head)) continue;
    const open = m.index + m[0].length - 1;
    const sb = scanBrackets(c, open);
    if (!sb) continue;
    const args = sb.args.map((a) => t.slice(a.s, a.e).trim());
    args.forEach((a, argIndex) => {
      const k = classify(a, aliases);
      if (k) calls.push({ fn: name, argIndex, role: k.role, key: k.key, idx: m.index, args });
    });
  }
  return { aliases, keys, rest, calls, whitelists };
}

// A type from what the called function (and what it calls) says.
async function typeHint(project, d, depth = 0, seen = new Set()) {
  const key = `${d.file}:${d.start}`;
  if (seen.has(key)) return field("any");
  seen.add(key);
  const h = inferFromText(d.docText ?? d.text);
  if (h.type !== "any" || depth >= 3) return h;
  const names = [...new Set([...d.cleanText.matchAll(new RegExp(`(?<![\\w$.])(${IDENT})\\s*\\(`, "g"))].map((m) => m[1]))].filter((n) => !KEYWORDS.has(n) && !GLOBAL_CALLEES.has(n) && n !== d.name).slice(0, 10);
  for (const n of names) {
    const dd = await project.lookup(d.file, n);
    if (dd && dd.kind === "func") { const r = await typeHint(project, dd, depth + 1, seen); if (r.type !== "any") return r; }
  }
  return h;
}

// `const X = z...` or `const X = OTHER.extend(...)` where OTHER is a schema.
async function isZodDecl(project, d, depth = 0) {
  if (!d || d.kind !== "expr" || !d.init || depth > 5) return false;
  const init = project.textOf(d, d.init);
  if (/^\s*(?:z|zod)\s*\./.test(init)) return true;
  const m = new RegExp(`^\\s*(${IDENT})\\s*\\.\\s*(?:extend|safeExtend|merge|pick|omit|partial|required|strict|passthrough|strip|optional|nullable|array|and|or|refine|superRefine|transform|default)\\s*\\(`).exec(init);
  return m ? isZodDecl(project, await project.lookup(d.file, m[1]), depth + 1) : false;
}

// Schemas (const x = z...) referenced by a function's text.
async function schemaRefs(project, d) {
  const ids = [...new Set([...d.cleanText.matchAll(new RegExp(`(?<![\\w$.])(${IDENT})(?![\\w$]*\\s*:)`, "g"))].map((m) => m[1]))]
    .filter((n) => !KEYWORDS.has(n) && !GLOBAL_CALLEES.has(n) && n !== d.name && !d.params.includes(n)).slice(0, 60);
  const out = [];
  for (const id of ids) {
    const dd = await project.lookup(d.file, id);
    if (!(await isZodDecl(project, dd))) continue;
    const f = await parseExpr(project.textOf(dd, dd.init), { project, file: dd.file }, 0);
    out.push({ name: id, decl: dd, field: f });
  }
  return out;
}

const ROLE_OF_VALIDATOR = { json: "body", form: "body", query: "query", param: "params", header: null };

// ---- snippets ---------------------------------------------------------------------------------------------

function snippet(project, file, startLine, endLine, extra = {}) {
  const lines = project.lines(file) ?? [];
  const end = Math.min(endLine, lines.length);
  let n = end - startLine + 1;
  let truncated = false;
  let stop = end;
  if (n > MAX_SNIPPET) { stop = startLine + MAX_SNIPPET - 1; truncated = true; n = MAX_SNIPPET; }
  const body = lines.slice(startLine - 1, stop).map((l) => l.replace(/\t/g, "  "));
  return { file: project.rel(file), abs: file, startLine, endLine: stop, fullEndLine: end, lines: body, truncated, ...extra };
}
const rangeText = (s) => `${s.file}:${s.startLine}${s.endLine !== s.startLine ? `-${s.endLine}` : ""}`;
export const sourceText = rangeText;

// ---- route call -------------------------------------------------------------------------------------------

function findRouteCall(f, e) {
  const from = f.starts[e.line - 1];
  if (from == null) return null;
  const to = f.starts[e.line] ?? f.code.length;
  const seg = f.code.slice(from, to);
  const re = /\.\s*(get|post|put|patch|delete|all|options|head|on|route)\s*(?:<[^()]*>)?\s*\(/g;
  const want = String(e.method ?? "").toLowerCase();
  let pick = null;
  for (const m of seg.matchAll(re)) { if (m[1] === want || !pick) pick = m; if (m[1] === want) break; }
  if (!pick) return null;
  const open = from + pick.index + pick[0].length - 1;
  const sb = scanBrackets(f.code, open);
  if (!sb) return null;
  let end = sb.end;
  if (f.code[end] === ";") end++;
  return { open, end, from, args: sb.args.map((a) => ({ text: f.clean.slice(a.s, a.e).trim(), s: a.s, e: a.e })) };
}

// ---- output: responses ------------------------------------------------------------------------------------

const STATUS_NAMES = { OK: 200, CREATED: 201, ACCEPTED: 202, NO_CONTENT: 204, BAD_REQUEST: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, UNPROCESSABLE_ENTITY: 422, TOO_MANY_REQUESTS: 429, INTERNAL_SERVER_ERROR: 500 };
const statusOf = (raw) => {
  const t = String(raw ?? "").trim();
  if (/^\d{3}$/.test(t)) return Number(t);
  const m = /([A-Z_]{2,})\s*$/.exec(t);
  return m && STATUS_NAMES[m[1]] ? STATUS_NAMES[m[1]] : null;
};

// What an argument expression resolves to: { node, source } following a call into its function's return.
async function shapeOfArg(project, file, raw, scopeText, depth, at) {
  const t = String(raw ?? "").trim().replace(/^await\s+/, "");
  const here = () => (at ? { file: project.rel(file), abs: file, startLine: at.startLine, endLine: at.endLine } : null);
  if (!t) return { node: leaf("expr", { text: "" }), source: here() };
  if (t.startsWith("{")) return { node: objectShape(t), source: here() };
  if (t.startsWith("[")) return { node: valueShape(t), source: here() };
  const { c } = norm(t);
  const cm = new RegExp(`^(${IDENT}(?:\\s*\\.\\s*${IDENT})?)\\s*(?:<[^()]*>)?\\s*\\(`).exec(c);
  if (cm && depth < 3) {
    const sb = scanBrackets(c, cm[0].length - 1);
    if (sb && sb.end === c.length) {
      const name = cm[1].replace(/\s+/g, "");
      const d = await project.lookup(file, name);
      if (d && d.kind === "func" && d.bodyExpr) {
        const f = await project.load(d.file);
        const text = f.clean.slice(d.bodyExpr.s, d.bodyExpr.e);
        const sLine = f.lineOf(d.bodyExpr.ret ?? d.bodyExpr.s);
        const eLine = f.lineOf(Math.max(d.bodyExpr.s, d.bodyExpr.e - 1));
        const r = await shapeOfArg(project, d.file, text, "", depth + 1, { startLine: sLine, endLine: eLine });
        if (r.node.type !== "expr") return { ...r, via: name };
      }
    }
  }
  if (new RegExp(`^${IDENT}$`).test(t) && scopeText) {
    const m = new RegExp(`(?:const|let|var)\\s+${esc(t)}\\s*(?::[^=;\\n]+)?=\\s*([^;\\n]+)`).exec(scopeText);
    if (m && depth < 3) return shapeOfArg(project, file, m[1], scopeText, depth + 1, at);
  }
  return { node: leaf("expr", { text: short(t, 60) }), source: here() };
}

async function responsesOf(project, file, f, from, to) {
  const t = f.clean.slice(from, to);
  const c = f.code.slice(from, to);
  const out = [];
  const push = async (kind, status, argText, idx, argLen) => {
    const callLine = f.lineOf(from + idx);
    const endLine = f.lineOf(Math.min(f.src.length - 1, from + idx + argLen));
    const r = argText ? await shapeOfArg(project, file, argText, t, 0, { startLine: callLine, endLine }) : { node: null, source: null };
    out.push({ status, kind, node: r.node, source: r.source, via: r.via, line: callLine });
  };
  for (const m of c.matchAll(/\b(?:res|response)\s*\.\s*(?:status\s*\(\s*([^()]*?)\s*\)\s*\.\s*)?(json|send|end)\s*\(/g)) {
    const sb = scanBrackets(c, m.index + m[0].length - 1);
    if (!sb) continue;
    const arg = sb.args[0] ? t.slice(sb.args[0].s, sb.args[0].e).trim() : "";
    const status = m[1] != null ? statusOf(m[1]) : 200;
    const isText = m[2] === "send" && /^['"`]/.test(arg);
    await push(isText ? "text" : arg ? "json" : "empty", status, arg, m.index, sb.end - m.index);
  }
  for (const m of c.matchAll(/\bres\s*\.\s*sendStatus\s*\(\s*([^()]*?)\s*\)/g)) out.push({ status: statusOf(m[1]) ?? 200, kind: "empty", node: null, source: null, line: f.lineOf(from + m.index) });
  for (const m of c.matchAll(/\b(?:c|ctx)\s*\.\s*(json|text|html|body)\s*\(/g)) {
    const sb = scanBrackets(c, m.index + m[0].length - 1);
    if (!sb) continue;
    const arg = sb.args[0] ? t.slice(sb.args[0].s, sb.args[0].e).trim() : "";
    const second = sb.args[1] ? t.slice(sb.args[1].s, sb.args[1].e).trim() : "";
    const status = !second ? 200 : (statusOf(second) ?? statusOf((/status\s*:\s*([^,}]+)/.exec(second) ?? [])[1]));
    await push(m[1] === "json" ? "json" : m[1] === "body" && /^null$/.test(arg) ? "empty" : "text", status, m[1] === "json" ? arg : "", m.index, sb.end - m.index);
  }
  return out;
}

const isErrorResponse = (r) => r.status >= 400 || (r.node?.type === "object" && (r.node.children ?? []).some((ch) => (ch.key === "exito" || ch.key === "success") && ch.node?.lit === false));

const ERROR_FILE = /(?:error|errores|errors|exception|excepcion|manejador|responder|middleware)/i;
const ENTRY_FILE = /^(?:app|index|server|main|worker|handler)\.[cm]?[jt]s$/i;

// Where a file declares an error handler: Hono ".onError(...)" and Express "(err, req, res, next) => ..." -> [[from, to]].
function errorRegions(f) {
  const { code } = f;
  const out = [];
  for (const m of code.matchAll(/\.\s*onError\s*\(/g)) { const sb = scanBrackets(code, m.index + m[0].length - 1); if (sb) out.push([m.index, sb.end]); }
  const RE = /\(\s*(?:err|error|e)\b[^()]*,\s*_?(?:req|request)\b[^()]*,\s*_?(?:res|response)\b[^()]*,\s*_?next\b[^()]*\)|\(\s*(?:err|error)\b\s*(?::[^,)]+)?,\s*(?:c|ctx)\b\s*(?::[^)]+)?\)(?=\s*(?:=>|\{))/g;
  for (const m of code.matchAll(RE)) {
    const sb = scanBrackets(code, m.index);
    if (!sb) continue;
    let j = sb.end;
    while (j < code.length && code[j] !== "{" && !(code[j] === "=" && code[j + 1] === ">")) j++;
    if (code[j] === "=") { j += 2; while (/\s/.test(code[j] ?? "")) j++; }
    const body = code[j] === "{" ? scanBrackets(code, j) : null;
    out.push([m.index, body ? body.end : exprEnd(code, j)]);
  }
  return out;
}

// The error middleware / responder of the backend: [{ status, node, source, name }] (at most 4).
export async function findErrorEnvelopes(project) {
  const root = project.root;
  const reader = project.reader;
  const files = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && files.length < 80) {
    const { dir, depth } = stack.pop();
    let entries = [];
    try { entries = (await reader.list(dir)) ?? []; } catch { entries = []; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = `${dir}/${e.name}`;
      if (e.dir) { if (depth < 8 && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) stack.push({ dir: p, depth: depth + 1 }); continue; }
      if (!IS_SOURCE.test(e.name) || IS_TEST.test(e.name)) continue;
      if (ERROR_FILE.test(e.name)) files.push({ p, whole: true });
      else if (ENTRY_FILE.test(e.name) && depth <= 2) files.push({ p, whole: false });
    }
  }
  const strong = [];
  const weak = [];
  for (const { p, whole } of files) {
    const f = await project.load(p);
    if (!f) continue;
    const regions = errorRegions(f);
    const ranges = regions.length ? regions : whole ? [[0, f.code.length]] : [];
    for (const [from, to] of ranges) {
      const rs = await responsesOf(project, p, f, from, to);
      const useful = rs.filter((r) => r.node?.type === "object" && (r.node.children ?? []).some((ch) => /^(?:error|mensaje|message|codigo|code|exito|success|detalles|detail|errors?)$/i.test(ch.key)));
      (regions.length ? strong : weak).push(...useful.map((r) => ({ ...r, name: project.rel(p) })));
    }
  }
  const pool = strong.length ? strong : weak;
  const seen = new Set();
  const out = [];
  for (const r of pool) {
    const key = `${r.status}|${shapeLines(r.node).map((l) => l.text).join("")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ status: r.status, node: r.node, source: r.source, name: r.name });
    if (out.length >= 4) break;
  }
  return out;
}

// ---- analyze one endpoint ---------------------------------------------------------------------------------

const emptyRole = () => ({ source: "ninguno", fields: [], origin: null, via: [], rest: null });

// -> { code: [snippet], input: { params, query, body }, output: { success: [], errors: [] }, error? }
export async function analyzeEndpoint(project, e, { errors = [] } = {}) {
  if (!e || e.source === "postman" || !e.absFile) return { unsupported: true, code: [], input: null, output: null };
  const f = await project.load(e.absFile);
  if (!f) return { error: "No se pudo leer el archivo del endpoint", code: [], input: null, output: null };
  const call = findRouteCall(f, e);
  const code = [];
  const acc = {
    keys: { body: new Map(), query: new Map(), params: new Map() },
    hints: { body: new Map(), query: new Map(), params: new Map() },
    schemas: { body: [], query: [], params: [] },
    rest: { body: null, query: null, params: null },
    validators: [], // { fn, d, role }
    lists: [], // whitelist arrays that name the keys read
    seen: new Set(),
  };
  // 1. the handler snippet
  let scopes = [];
  if (call) {
    let startLine = e.line;
    while (startLine > 1 && /^\s*(?:\/\/|\/\*|\*)/.test(f.lines[startLine - 2] ?? "")) startLine--;
    const endLine = f.lineOf(Math.max(call.from, call.end - 1));
    code.push(snippet(project, e.absFile, startLine, Math.max(endLine, e.line), { kind: "handler", label: "Handler", highlight: e.line }));
    scopes.push({ file: e.absFile, from: call.from, to: call.end });
    // a handler that is a reference: follow it
    const last = call.args[call.args.length - 1]?.text ?? "";
    if (last && !/=>|\bfunction\b/.test(last) && new RegExp(`^${IDENT}(?:\\.${IDENT})?$`).test(last)) {
      const d = await project.lookup(e.absFile, last);
      if (d && d.kind === "func") {
        code.push(snippet(project, d.file, d.startLine, d.endLine, { kind: "handler", label: `Handler · ${last}`, highlight: d.line }));
        scopes.push({ file: d.file, from: d.start, to: d.end });
      }
    }
    // Hono validators in the middleware list: zValidator('json', schema)
    for (const a of call.args.slice(0, -1)) {
      const zv = /^(?:zValidator|validator|sValidator)\s*\(\s*['"](json|form|query|param|header)['"]\s*,\s*([\s\S]+?)\s*(?:,\s*[\s\S]*)?\)$/.exec(a.text);
      const role = zv ? ROLE_OF_VALIDATOR[zv[1]] : null;
      if (role) {
        const ref = new RegExp(`^${IDENT}$`).test(zv[2]) ? await project.lookup(e.absFile, zv[2]) : null;
        acc.schemas[role].push({ via: "zValidator", field: await parseExpr(zv[2], { project, file: e.absFile }, 0), decl: ref && ref.kind === "expr" ? ref : null, name: ref ? zv[2] : "zValidator" });
      }
    }
  } else {
    code.push(snippet(project, e.absFile, Math.max(1, e.line - 1), e.line + 3, { kind: "handler", label: "Handler", highlight: e.line }));
    scopes.push({ file: e.absFile, from: f.starts[e.line - 1] ?? 0, to: f.starts[e.line + 3] ?? f.code.length });
  }
  // 2. what the handler reads and validates
  for (const sc of scopes) {
    const sf = await project.load(sc.file);
    await collectInput(project, sc.file, sf.clean.slice(sc.from, sc.to), sf.code.slice(sc.from, sc.to), new Map(), 0, acc);
  }
  // 3. validator snippets: the function called with req.body / req.query / req.params and its schema
  const shown = new Set(code.map((s) => `${s.abs}:${s.startLine}`));
  for (const v of acc.validators) {
    const key = `${v.d.file}:${v.d.startLine}`;
    if (!shown.has(key)) {
      shown.add(key);
      code.push(snippet(project, v.d.file, v.d.startLine, v.d.endLine, { kind: "validator", label: `Validación · ${v.fn}`, highlight: v.d.line, role: v.role }));
    }
    for (const s of v.schemas ?? []) {
      const k2 = `${s.decl.file}:${s.decl.startLine}`;
      if (shown.has(k2)) continue;
      shown.add(k2);
      code.push(snippet(project, s.decl.file, s.decl.startLine, s.decl.endLine, { kind: "schema", label: `Esquema · ${s.name}`, highlight: s.decl.line, role: v.role }));
    }
  }
  for (const d of acc.lists) {
    const key = `${d.file}:${d.startLine}`;
    if (shown.has(key)) continue;
    shown.add(key);
    code.push(snippet(project, d.file, d.startLine, d.endLine, { kind: "whitelist", label: `Lista blanca · ${d.name}`, highlight: d.line }));
  }
  for (const [role, list] of Object.entries(acc.schemas)) {
    for (const s of list) {
      if (!s.decl) continue;
      const k2 = `${s.decl.file}:${s.decl.startLine}`;
      if (shown.has(k2)) continue;
      shown.add(k2);
      code.push(snippet(project, s.decl.file, s.decl.startLine, s.decl.endLine, { kind: "schema", label: `Esquema · ${s.name}`, highlight: s.decl.line, role }));
    }
  }
  // 4. input
  const input = { params: roleFields("params", acc, project, e), query: roleFields("query", acc, project, e), body: roleFields("body", acc, project, e) };
  const seenParam = new Set(input.params.fields.map((x) => x.name));
  for (const n of e.params ?? []) {
    if (seenParam.has(n)) continue;
    const hint = acc.hints.params.get(n);
    input.params.fields.push({ name: n, ...(hint ? { ...hint, required: true } : field("string")), required: true, inferred: false, fromPath: true });
  }
  if (input.params.fields.length && input.params.source === "ninguno") input.params.source = "ruta";
  // 5. output
  const success = [];
  const failures = [];
  for (const sc of scopes) {
    const sf = await project.load(sc.file);
    for (const r of await responsesOf(project, sc.file, sf, sc.from, sc.to)) (isErrorResponse(r) ? failures : success).push(r);
  }
  const output = {
    success: success.map((r) => ({ status: r.status, kind: r.kind, node: r.node, source: r.source ? rangeText(r.source) : null, via: r.via ?? null })),
    errors: failures.map((r) => ({ status: r.status, kind: r.kind, node: r.node, source: r.source ? rangeText(r.source) : null, scope: "handler" })),
    global: (errors ?? []).map((r) => ({ status: r.status, node: r.node, source: r.source ? rangeText(r.source) : r.name, scope: "global" })),
  };
  return { code, input, output };
}

async function collectInput(project, file, t, c, seed, depth, acc, top = null) {
  const sc = scanText(t, c, seed);
  for (const role of ["body", "query", "params"]) {
    for (const [k, v] of sc.keys[role]) if (!acc.keys[role].has(k)) acc.keys[role].set(k, { ...v });
    if (sc.rest[role] && !acc.rest[role]) acc.rest[role] = sc.rest[role];
  }
  for (const w of sc.whitelists) {
    const d = await project.lookup(file, w.arr);
    if (d?.init) {
      for (const v of await listValues(project.textOf(d, d.init), { project, file: d.file })) if (typeof v === "string" && !acc.keys[w.role].has(v)) acc.keys[w.role].set(v, { whitelist: true });
      if (!acc.lists.some((x) => x.file === d.file && x.start === d.start)) acc.lists.push(d);
    }
  }
  for (const call of sc.calls) {
    // Schema.parse(body) / Schema.safeParse(body)
    const zp = /^(.+)\.(?:parse|safeParse|parseAsync|safeParseAsync)$/.exec(call.fn);
    if (zp) {
      const d = await project.lookup(file, zp[1]);
      if (await isZodDecl(project, d)) {
        acc.schemas[call.role].push({ name: zp[1], decl: d, via: top ?? call.fn, field: await parseExpr(project.textOf(d, d.init), { project, file: d.file }, 0) });
      }
      continue;
    }
    // validate(Schema, req.body): another argument is a schema
    for (const [i, a] of call.args.entries()) {
      if (i === call.argIndex || !new RegExp(`^${IDENT}$`).test(a)) continue;
      const d = await project.lookup(file, a);
      if (!call.key && await isZodDecl(project, d)) {
        acc.schemas[call.role].push({ name: a, decl: d, via: top ?? call.fn, field: await parseExpr(project.textOf(d, d.init), { project, file: d.file }, 0) });
      }
    }
    if (depth >= 3) continue;
    const d = await project.lookup(file, call.fn);
    if (!d || d.kind !== "func") continue;
    const tag = `${d.file}:${d.start}:${call.role}:${call.key ?? ""}`;
    if (acc.seen.has(tag)) continue;
    acc.seen.add(tag);
    if (call.key) {
      const h = await typeHint(project, d);
      if (h.type !== "any" && !acc.hints[call.role].has(call.key)) acc.hints[call.role].set(call.key, h);
      if (depth === 0) acc.validators.push({ fn: call.fn, d, role: call.role, schemas: [] });
      if (!acc.keys[call.role].has(call.key)) acc.keys[call.role].set(call.key, {});
      continue;
    }
    const schemas = await schemaRefs(project, d);
    if (depth === 0) acc.validators.push({ fn: call.fn, d, role: call.role, schemas });
    for (const s of schemas) acc.schemas[call.role].push({ ...s, via: top ?? call.fn });
    const pname = d.params[call.argIndex];
    if (pname && d.bodyBlock || pname && d.bodyExpr) {
      const df = await project.load(d.file);
      await collectInput(project, d.file, df.clean.slice(d.start, d.end), df.code.slice(d.start, d.end), new Map([[pname, call.role]]), depth + 1, acc, top ?? call.fn);
    }
  }
}

function roleFields(role, acc, project, e) {
  const out = emptyRole();
  let zfields = [];
  const vias = [];
  let origin = null;
  for (const s of acc.schemas[role]) {
    const z = s.field;
    if (z.type === "object" && z.fields?.length) {
      zfields = mergeFields(zfields, z.fields);
      if (!vias.includes(s.via)) vias.push(s.via);
      if (!origin && s.decl) origin = rangeText({ file: project.rel(s.decl.file), startLine: s.decl.line, endLine: s.decl.endLine });
    } else if (role === "params" && z.type !== "any" && !zfields.length) {
      vias.push(s.via);
    }
  }
  const inferred = [];
  for (const [k, v] of acc.keys[role]) {
    if (zfields.some((x) => x.name === k)) continue;
    const hint = acc.hints[role].get(k);
    inferred.push({ ...(hint ?? field(role === "query" || role === "params" ? "string" : "any")), name: k, required: role === "query" || role === "params" ? (role === "params") : null, inferred: true, heur: Boolean(hint), whitelist: Boolean(v.whitelist), constraints: hint?.constraints ?? [] });
  }
  // Also the keys the code reads of a zod-described role: a key that is in the schema keeps the schema's type.
  out.fields = [...zfields, ...inferred];
  out.via = vias;
  out.origin = origin;
  out.rest = acc.rest[role];
  out.source = zfields.length ? "zod" : inferred.length ? "inferido" : "ninguno";
  return out;
}

// ---- code display: a tiny tokenizer -------------------------------------------------------------------------

const KW = new Set(["import", "export", "from", "const", "let", "var", "function", "return", "if", "else", "for", "while", "switch", "case", "break", "continue", "new", "class", "extends", "async", "await", "try", "catch", "finally", "throw", "typeof", "instanceof", "in", "of", "default", "as", "type", "interface", "enum", "void", "this", "null", "undefined", "true", "false"]);

// lines -> [[{ t, k }]] with k in kw | str | com | num | fn | type | txt
export function highlightLines(lines) {
  let inBlock = false;
  return lines.map((line) => {
    const out = [];
    const push = (t, k) => { if (!t) return; const last = out[out.length - 1]; if (last && last.k === k) last.t += t; else out.push({ t, k }); };
    let i = 0;
    while (i < line.length) {
      if (inBlock) {
        const j = line.indexOf("*/", i);
        if (j < 0) { push(line.slice(i), "com"); i = line.length; } else { push(line.slice(i, j + 2), "com"); inBlock = false; i = j + 2; }
        continue;
      }
      const ch = line[i];
      if (ch === "/" && line[i + 1] === "/") { push(line.slice(i), "com"); break; }
      if (ch === "/" && line[i + 1] === "*") {
        const j = line.indexOf("*/", i + 2);
        if (j < 0) { push(line.slice(i), "com"); inBlock = true; i = line.length; } else { push(line.slice(i, j + 2), "com"); i = j + 2; }
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        let j = i + 1;
        while (j < line.length && line[j] !== ch) { if (line[j] === "\\") j++; j++; }
        push(line.slice(i, Math.min(j + 1, line.length)), "str");
        i = j + 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i + 1;
        while (j < line.length && /[\w$]/.test(line[j])) j++;
        const w = line.slice(i, j);
        push(w, KW.has(w) ? "kw" : line[j] === "(" ? "fn" : /^[A-Z]/.test(w) ? "type" : "txt");
        i = j;
        continue;
      }
      if (/\d/.test(ch)) {
        let j = i + 1;
        while (j < line.length && /[\d._]/.test(line[j])) j++;
        push(line.slice(i, j), "num");
        i = j;
        continue;
      }
      push(ch, "txt");
      i++;
    }
    return out.length ? out : [{ t: "", k: "txt" }];
  });
}
