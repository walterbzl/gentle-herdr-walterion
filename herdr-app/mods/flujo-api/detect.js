// flujo-api/detect.js: the pure endpoint detector (flujo-agentes S16, contract C22).
// No host imports and no Node imports: it takes a `reader` ({ read(path) -> string|null, list(path) ->
// [{ name, dir }] }, both async), so Herdr (fs/promises) and node (the tests) share it.
//
// What it finds, from the source text alone (no code is run):
//  - Backends: folders with a package.json that depends on express or hono (findBackends).
//  - Express: `const r = express.Router()` / `express()` nodes, `r.get|post|put|patch|delete|all('/p', mw..., h)`,
//    `r.route('/p').get(..).post(..)`, `app.use('/prefix', mw.., router)` following imports (named, default,
//    namespace, require) to the file that declares the router, nested prefixes, `router.use(mw)` as a guard.
//  - Hono: `new Hono()` modules, `app.route('/prefix', mod)`, `app.get('/p', ...)`, `.basePath()`, chained calls,
//    `app.use('/api/*', cors())` as a guard for the paths it covers.
//  - Dynamic routes: template-string paths and mounts made by a factory (`app.use(`/api/${x.ruta}`, make(x))`)
//    come out with `dinamica: true` and `${expr}` written `{expr}`; a function that receives the app
//    (`montar(app)`) is followed, its `aplicacion.use(...)` calls become mounts of that app.
//  - Middleware names between the path and the handler (jwtAuth, soloAdministrador, upload.array) are `tags`.
//  - Routes that no mount reaches are kept: `sinMontar: true` (the extensions that get `router` as a parameter).
//  - A Postman v2.1 collection as a second source (parsePostman).
// Each endpoint: { id, source, framework, method, path, params, tags, file, line, dinamica, sinMontar?, group? ... }.

export const METHODS = ["get", "post", "put", "patch", "delete", "options", "head", "all"];
export const METHOD_ORDER = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "ALL"];
const CALL_METHODS = [...METHODS, "use", "route", "on"];

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".nuxt", ".turbo", ".cache", ".svelte-kit", "vendor", "test", "tests", "__tests__", "__mocks__", "testsprite_tests", "caracterizacion", ".bare", ".agents", ".claude", "respaldos", "backups", "backup", "pruebas"]);
const SRC_EXT = [".ts", ".js", ".mjs", ".cjs", ".mts", ".cts", ".tsx", ".jsx"];
const IS_SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const IS_TEST = /\.(?:test|spec|integracion|e2e)\.[cm]?[jt]sx?$|\.d\.ts$/i;
const MAX_FILES = 4000;
const MAX_BYTES = 600000;

// ---- paths (strings only; "C:/x/y" and "/x/y" both work) -----------------------------------------

export const slash = (p) => String(p ?? "").replace(/\\/g, "/").replace(/(?!^)\/{2,}/g, "/");
export const dirOf = (p) => {
  const n = slash(p).replace(/\/+$/, "");
  const i = n.lastIndexOf("/");
  return i < 0 ? "" : i === 0 ? "/" : n.slice(0, i);
};
export const baseOf = (p) => slash(p).replace(/\/+$/, "").split("/").pop() ?? "";
const DRIVE = /^[A-Za-z]:$/;
export function resolveRel(dir, rel) {
  const out = [];
  for (const part of `${slash(dir)}/${rel}`.split("/")) {
    if (part === "." || (part === "" && out.length)) continue;
    if (part === "..") { if (out.length && out[out.length - 1] !== "" && !DRIVE.test(out[out.length - 1])) out.pop(); continue; }
    out.push(part);
  }
  return out.join("/") || "/";
}
export const relPath = (root, file) => {
  const r = slash(root).replace(/\/+$/, "");
  const f = slash(file);
  return f.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? f.slice(r.length + 1) : f;
};

// ---- text preparation: comments out, string bodies blanked in the skeleton -------------------------

// End (exclusive) of the quoted text that starts at src[i] (' " or `). A template follows `${ ... }`.
function skipQuoted(src, i) {
  const q = src[i];
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") { j += 2; continue; }
    if (c === q) return j + 1;
    if (q !== "`" && c === "\n") return j;
    if (q === "`" && c === "$" && src[j + 1] === "{") { j = skipBraces(src, j + 1); continue; }
    j++;
  }
  return src.length;
}
function skipBraces(src, i) { // src[i] is "{"
  let depth = 0;
  let j = i;
  while (j < src.length) {
    const c = src[j];
    if (c === "'" || c === '"' || c === "`") { j = skipQuoted(src, j); continue; }
    if (c === "/" && src[j + 1] === "/") { while (j < src.length && src[j] !== "\n") j++; continue; }
    if (c === "/" && src[j + 1] === "*") { const e = src.indexOf("*/", j + 2); j = e < 0 ? src.length : e + 2; continue; }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return j + 1;
    j++;
  }
  return src.length;
}

const REGEX_AFTER_WORD = new Set(["return", "typeof", "case", "in", "of", "void", "delete", "throw", "new", "else", "do", "yield", "await"]);
function regexAllowed(code, i) {
  let j = i - 1;
  while (j >= 0 && /\s/.test(code[j])) j--;
  if (j < 0) return true;
  if ("(,=:[!&|?{};+-*%<>~^".includes(code[j])) return true;
  if (/[\w$]/.test(code[j])) {
    let k = j;
    while (k >= 0 && /[\w$]/.test(code[k])) k--;
    return REGEX_AFTER_WORD.has(code.slice(k + 1, j + 1).join(""));
  }
  return false;
}

// -> { clean, code }: same length as src. clean: comments replaced by spaces. code: also the inside of every
// string/template/regex replaced by spaces, so brackets and commas found in it are real ones.
export function prepare(src) {
  const n = src.length;
  const clean = new Array(n);
  const code = new Array(n);
  const blank = (k) => (src[k] === "\n" ? "\n" : " ");
  let i = 0;
  while (i < n) {
    const ch = src[i];
    const nx = src[i + 1];
    if (ch === "/" && nx === "/") {
      while (i < n && src[i] !== "\n") { clean[i] = " "; code[i] = " "; i++; }
      continue;
    }
    if (ch === "/" && nx === "*") {
      const e = src.indexOf("*/", i + 2);
      const end = e < 0 ? n : e + 2;
      for (; i < end; i++) { clean[i] = blank(i); code[i] = blank(i); }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = skipQuoted(src, i);
      const closed = end - 1 > i && src[end - 1] === ch;
      clean[i] = ch; code[i] = ch;
      for (let k = i + 1; k < end; k++) { clean[k] = src[k]; code[k] = blank(k); }
      if (closed) { code[end - 1] = ch; }
      i = end;
      continue;
    }
    if (ch === "/" && regexAllowed(code, i)) {
      let j = i + 1;
      let cls = false;
      let found = -1;
      while (j < n && src[j] !== "\n") {
        const c = src[j];
        if (c === "\\") { j += 2; continue; }
        if (c === "[") cls = true;
        else if (c === "]") cls = false;
        else if (c === "/" && !cls) { found = j; break; }
        j++;
      }
      if (found > i + 1) {
        clean[i] = "/"; code[i] = "/";
        for (let k = i + 1; k < found; k++) { clean[k] = src[k]; code[k] = " "; }
        clean[found] = "/"; code[found] = "/";
        i = found + 1;
        continue;
      }
    }
    clean[i] = ch; code[i] = ch; i++;
  }
  return { clean: clean.join(""), code: code.join("") };
}

// Matching close of the bracket at code[open]; { args: [{ s, e }], end } with end just past the ")" (or the "]").
export function scanBrackets(code, open) {
  const stack = [];
  const args = [];
  let start = open + 1;
  const close = { "(": ")", "[": "]", "{": "}" };
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") stack.push(c);
    else if (c === ")" || c === "]" || c === "}") {
      stack.pop();
      if (!stack.length) {
        if (close[code[open]] !== c) return null;
        if (code.slice(start, i).trim()) args.push({ s: start, e: i });
        return { args, end: i + 1 };
      }
    } else if (c === "," && stack.length === 1) {
      args.push({ s: start, e: i });
      start = i + 1;
    }
  }
  return null;
}

// ---- parsing one file -------------------------------------------------------------------------------

const IDENT = "[A-Za-z_$][\\w$]*";
const ident = (s) => new RegExp(`^${IDENT}$`).test(s);

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return (idx) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

// The text of an argument as a path: { value, dyn } or null. `${expr}` becomes `{expr}`; `:${name}` becomes `:name`.
function evalPath(text, consts, strict = false) {
  const t = text.trim();
  let m = /^'((?:[^'\\]|\\.)*)'$/.exec(t) || /^"((?:[^"\\]|\\.)*)"$/.exec(t);
  if (m) return { value: m[1].replace(/\\(.)/g, "$1"), dyn: false };
  m = /^`((?:[^`\\]|\\.)*)`$/.exec(t);
  if (m) {
    let dyn = false;
    const value = m[1].replace(/:\$\{\s*([^}]*?)\s*\}/g, (_x, e) => { dyn = true; return `:${e.replace(/[^\w$]+/g, "_").replace(/^_+|_+$/g, "") || "param"}`; })
      .replace(/\$\{\s*([^}]*?)\s*\}/g, (_x, e) => { dyn = true; return `{${e}}`; });
    return { value, dyn };
  }
  if (ident(t) && consts.has(t)) return { value: consts.get(t), dyn: false };
  if (strict) return null;
  if (/^[A-Za-z_$][\w$.]*$/.test(t)) return { value: `{${t}}`, dyn: true };
  return null;
}
const isPathLike = (r) => r && (r.dyn || /^[/*]/.test(r.value) || r.value === "");

// Joins two path pieces: one slash between, a leading slash, no trailing slash (except the root).
export function joinPaths(a, b) {
  const parts = [a, b].map((s) => String(s ?? "")).filter((s) => s && s !== "/");
  let p = parts.join("/").replace(/\/{2,}/g, "/");
  if (!p.startsWith("/")) p = `/${p}`;
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

// Parameter names of a path: `:id`, `:id?`, `:id(\d+)`, `{name}`.
export function paramsOf(path) {
  const out = [];
  const add = (n) => { if (n && !out.includes(n)) out.push(n); };
  for (const m of String(path).matchAll(/:([A-Za-z_$][\w$]*)/g)) add(m[1]);
  for (const m of String(path).matchAll(/\{([^{}]+)\}/g)) add(m[1].trim());
  return out;
}
const tidyPath = (p) => p.replace(/(:[A-Za-z_$][\w$]*)(?:\([^)]*\)|\{[^}]*\})/g, "$1");

// A middleware argument's tag: `jwtAuth`, `upload.array(...)` -> `upload.array`, an inline function -> null.
function tagOf(text) {
  const t = text.trim();
  if (!t || /^(?:async\b|function\b|\(|\.\.\.|\[|\{|['"`])/.test(t) || /=>/.test(t.split("(")[0])) return null;
  const m = /^([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*(?:\(|$)/.exec(t);
  return m ? m[1].replace(/\s+/g, "") : null;
}

function parseImports(clean, file) {
  const add = (local, from, imported) => file.imports.set(local, { spec: from, imported });
  for (const m of clean.matchAll(/(?:^|[;\s])import\s+(?:type\s+)?([^'"`;]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
    let clause = m[1].trim();
    const spec = m[2];
    const ns = /\*\s*as\s+([\w$]+)/.exec(clause);
    if (ns) { add(ns[1], spec, "*"); clause = clause.replace(ns[0], ""); }
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const part of named[1].split(",")) {
        const p = part.trim().replace(/^type\s+/, "");
        if (!p) continue;
        const am = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(p);
        if (am) add(am[2] ?? am[1], spec, am[1]);
      }
      clause = clause.replace(named[0], "");
    }
    const def = /^[\s,]*([\w$]+)[\s,]*$/.exec(clause);
    if (def) add(def[1], spec, "default");
  }
  for (const m of clean.matchAll(/(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (m[1].startsWith("{")) {
      for (const part of m[1].slice(1, -1).split(",")) {
        const am = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(part);
        if (am) add(am[2] ?? am[1], m[2], am[1]);
      }
    } else add(m[1], m[2], "default");
  }
}

function parseExports(clean, file) {
  const put = (name, v) => { if (!file.exports.has(name)) file.exports.set(name, v); };
  for (const m of clean.matchAll(/\bexport\s+(default\s+)?(?:async\s+)?(?:const|let|var|function\*?|class)\s+([\w$]+)/g)) {
    put(m[2], { local: m[2] });
    if (m[1]) put("default", { local: m[2] });
  }
  for (const m of clean.matchAll(/\bexport\s+default\s+(?!(?:async|function|class)\b)([A-Za-z_$][\w$]*)\s*;?/g)) put("default", { local: m[1] });
  for (const m of clean.matchAll(/\bexport\s*(?:type\s*)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/g)) {
    for (const part of m[1].split(",")) {
      const am = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (!am) continue;
      put(am[2] ?? am[1], m[2] ? { from: m[2], name: am[1] } : { local: am[1] });
    }
  }
  const cjs = /\bmodule\s*\.\s*exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/m.exec(clean);
  if (cjs) put("default", { local: cjs[1] });
  const cjsObj = /\bmodule\s*\.\s*exports\s*=\s*\{([^}]*)\}/.exec(clean);
  if (cjsObj) for (const part of cjsObj[1].split(",")) {
    const am = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(part);
    if (am) put(am[1], { local: am[2] ?? am[1] });
  }
  for (const m of clean.matchAll(/\bexports\s*\.\s*([\w$]+)\s*=\s*([A-Za-z_$][\w$]*)\s*;?/g)) put(m[1], { local: m[2] });
}

// Function declarations with the range of their body: name -> { start, bodyStart, bodyEnd }.
function parseFunctions(code, file) {
  const span = (start, parenIdx) => {
    const sb = scanBrackets(code, parenIdx);
    if (!sb) return null;
    let j = sb.end;
    while (j < code.length && code[j] !== "{" && !(code[j] === "=" && code[j + 1] === ">") && code[j] !== ";") j++;
    if (code[j] === "=" ) { j += 2; while (/\s/.test(code[j] ?? "")) j++; }
    if (code[j] !== "{") return { start, bodyStart: -1, bodyEnd: -1 };
    const body = scanBrackets(code, j);
    return { start, bodyStart: j, bodyEnd: body ? body.end : code.length };
  };
  for (const m of code.matchAll(/\bfunction\s*\*?\s*([\w$]+)\s*(?:<[^()]*>)?\s*\(/g)) {
    const s = span(m.index, m.index + m[0].length - 1);
    if (s) file.funcs.set(m[1], s);
  }
  for (const m of code.matchAll(/(?:const|let|var)\s+([\w$]+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:function\b[^(]*|(?=\())\(/g)) {
    const s = span(m.index, m.index + m[0].length - 1);
    if (s) file.funcs.set(m[1], s);
  }
}

// Reads one file into { imports, exports, nodes, funcs, consts, events }.
export function parseFile(path, src) {
  const { clean, code } = prepare(src);
  const lineOf = lineIndex(src);
  const file = { path, clean, code, lineOf, imports: new Map(), exports: new Map(), nodes: new Map(), funcs: new Map(), consts: new Map(), events: [], calls: [] };
  parseImports(clean, file);
  parseExports(clean, file);
  parseFunctions(code, file);
  for (const m of clean.matchAll(/(?:const|let|var)\s+([\w$]+)\s*(?::\s*string\s*)?=\s*(?:'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`$\\]*)`)/g)) {
    file.consts.set(m[1], m[2] ?? m[3] ?? m[4] ?? "");
  }
  // Router / app nodes.
  const DECL = /(?:^|[^\w$.])(?:const|let|var)\s+([\w$]+)\s*(?::[^=;\n]+?)?=\s*(?:(?:express\s*\.\s*)?(Router)\s*\(|(express)\s*\(\s*\)|new\s+(Hono|OpenAPIHono)\s*(?:<[^()]*>)?\s*\()/g;
  for (const m of code.matchAll(DECL)) {
    const name = m[1];
    const idx = m.index + m[0].search(/(?:const|let|var)/);
    let base = "";
    if (m[4]) {
      const tail = clean.slice(m.index + m[0].length - 1);
      const sb = scanBrackets(code, m.index + m[0].length - 1);
      const after = sb ? clean.slice(sb.end, sb.end + 200) : tail;
      const bp = /^\s*\.\s*basePath\s*\(\s*['"`]([^'"`]*)['"`]\s*\)/.exec(after);
      if (bp) base = bp[1];
    }
    file.nodes.set(name, { id: `${path}#${name}`, file: path, name, framework: m[4] ? "hono" : "express", isApp: Boolean(m[3] || m[4]), base, declIdx: idx, line: lineOf(idx), routes: [], uses: [], edges: [], parents: 0 });
  }
  // Calls: receiver.METHOD(...), including chains and Express' route('/p').get(...).
  const CALL = new RegExp(`(${IDENT})\\s*\\.\\s*(${CALL_METHODS.join("|")})\\s*(?:<[^()]*>)?\\s*\\(`, "g");
  const CHAIN = new RegExp(`\\s*\\.\\s*(${CALL_METHODS.join("|")})\\s*(?:<[^()]*>)?\\s*\\(`, "y");
  const argsOf = (sb) => sb.args.map((a) => ({ t: clean.slice(a.s, a.e).trim(), c: code.slice(a.s, a.e).trim() }));
  let from = 0;
  for (;;) {
    CALL.lastIndex = from;
    const m = CALL.exec(code);
    if (!m) break;
    from = m.index + m[1].length; // continue after the receiver (a nested call is found too)
    const before = m.index > 0 ? code[m.index - 1] : "";
    if (before === "." || /[\w$]/.test(before)) continue;
    const receiver = m[1];
    let method = m[2];
    let open = m.index + m[0].length - 1;
    let at = m.index;
    let sb = scanBrackets(code, open);
    if (!sb) continue;
    let args = argsOf(sb);
    let routePath = null;
    if (method === "route" && args.length === 1) routePath = args[0];
    file.events.push({ receiver, method, args, idx: at, line: lineOf(at), routePath });
    let end = sb.end;
    for (;;) { // chained calls on the same receiver
      CHAIN.lastIndex = end;
      const c = CHAIN.exec(code);
      if (!c) break;
      method = c[1];
      open = c.index + c[0].length - 1;
      at = c.index + c[0].search(/\./);
      sb = scanBrackets(code, open);
      if (!sb) break;
      args = argsOf(sb);
      if (method === "route" && args.length === 1) routePath = args[0];
      file.events.push({ receiver, method, args, idx: at, line: lineOf(at), routePath: method === "route" ? null : routePath });
      end = sb.end;
    }
  }
  // Calls that hand a node to a function: fn(app), fn(opts, router).
  if (file.nodes.size) {
    const names = [...file.nodes.keys()].map((k) => k.replace(/\$/g, "\\$")).join("|");
    const PASS = new RegExp(`(?:^|[^\\w$.])(${IDENT})\\s*\\(\\s*(?:[^()]*?,\\s*)?(${names})\\s*[,)]`, "g");
    for (const m of code.matchAll(PASS)) {
      if (CALL_METHODS.includes(m[1]) || ["if", "for", "while", "switch", "return", "function", "catch"].includes(m[1])) continue;
      const at = m.index + m[0].indexOf(m[1]);
      if (/\bfunction\s*\*?\s*$/.test(code.slice(Math.max(0, at - 24), at))) continue; // a declaration, not a call
      file.calls.push({ fn: m[1], node: m[2], idx: at });
    }
  }
  return file;
}

// ---- project model ----------------------------------------------------------------------------------

function resolveFile(files, fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = resolveRel(dirOf(fromFile), spec);
  const stripped = base.replace(/\.(?:[cm]?js|[cm]?ts|jsx|tsx)$/i, "");
  const tries = [base, ...SRC_EXT.map((e) => `${base}${e}`), ...SRC_EXT.map((e) => `${stripped}${e}`), ...SRC_EXT.map((e) => `${base}/index${e}`)];
  for (const t of tries) if (files.has(t)) return t;
  return null;
}

class Model {
  constructor(files) {
    this.files = files; // path -> parsed file
  }

  // The nodes a name refers to in `file`: local, or imported (default / named / namespace), through re-exports.
  nodeOf(file, name, depth = 0) {
    const f = this.files.get(file);
    if (!f || depth > 6) return null;
    if (f.nodes.has(name)) return f.nodes.get(name);
    const imp = f.imports.get(name);
    if (!imp) return null;
    const target = resolveFile(this.files, file, imp.spec);
    return target ? this.exported(target, imp.imported, depth + 1) : null;
  }

  exported(file, name, depth = 0) {
    const f = this.files.get(file);
    if (!f || depth > 6) return null;
    const e = f.exports.get(name);
    if (e?.from) {
      const t = resolveFile(this.files, file, e.from);
      return t ? this.exported(t, e.name, depth + 1) : null;
    }
    if (e?.local) return this.nodeOf(file, e.local, depth + 1);
    return f.nodes.get(name) ?? null;
  }

  // A function by name: local or imported -> { file, fn } or null.
  funcOf(file, name, depth = 0) {
    const f = this.files.get(file);
    if (!f || depth > 6) return null;
    if (f.funcs.has(name)) return { file, fn: f.funcs.get(name) };
    const imp = f.imports.get(name);
    if (!imp) return null;
    const target = resolveFile(this.files, file, imp.spec);
    if (!target) return null;
    const tf = this.files.get(target);
    const e = tf?.exports.get(imp.imported);
    const local = e?.local ?? (imp.imported === "default" ? null : imp.imported);
    if (e?.from) {
      const t2 = resolveFile(this.files, target, e.from);
      return t2 ? this.funcOf(t2, e.name, depth + 1) : null;
    }
    return local ? this.funcOf(target, local, depth + 1) : null;
  }

  // What an argument text mounts: { nodes, dyn } or null. A call `make(x)` follows the factory `make`.
  target(file, text) {
    const t = text.trim();
    if (ident(t)) {
      const n = this.nodeOf(file, t);
      return n ? { nodes: [n], dyn: false } : null;
    }
    let m = /^([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)$/.exec(t);
    if (m) {
      const imp = this.files.get(file)?.imports.get(m[1]);
      const target = imp && resolveFile(this.files, file, imp.spec);
      const n = target ? this.exported(target, m[2]) : null;
      return n ? { nodes: [n], dyn: false } : null;
    }
    m = /^require\(\s*['"]([^'"]+)['"]\s*\)(?:\s*\.\s*([A-Za-z_$][\w$]*))?$/.exec(t);
    if (m) {
      const target = resolveFile(this.files, file, m[1]);
      const n = target ? this.exported(target, m[2] ?? "default") : null;
      return n ? { nodes: [n], dyn: false } : null;
    }
    m = /^([A-Za-z_$][\w$]*)\s*\(/.exec(t);
    if (m) {
      const hit = this.funcOf(file, m[1]);
      if (!hit || hit.fn.bodyStart < 0) return null;
      const nodes = [...this.files.get(hit.file).nodes.values()].filter((n) => n.declIdx > hit.fn.bodyStart && n.declIdx < hit.fn.bodyEnd);
      return nodes.length ? { nodes, dyn: true } : null;
    }
    return null;
  }
}

// Fills the nodes of every file with routes, guards (uses) and mounts (edges).
function link(model) {
  const consumed = new Set(); // events handled as part of a function that received a node
  const handle = (file, ev, node, extra = {}) => {
    const f = model.files.get(file);
    const { method, args } = ev;
    const pos = extra.pos ?? ev.idx;
    if (METHODS.includes(method) || method === "on") {
      let pathArg;
      let rest;
      let verbs = [method.toUpperCase()];
      if (method === "on") {
        const ms = args[0] ? [...args[0].t.matchAll(/['"`]([A-Za-z]+)['"`]/g)].map((x) => x[1].toUpperCase()) : [];
        if (!ms.length) return;
        verbs = ms;
        pathArg = args[1];
        rest = args.slice(2);
      } else if (ev.routePath) { pathArg = ev.routePath; rest = args; }
      else { pathArg = args[0]; rest = args.slice(1); }
      const p = pathArg ? evalPath(pathArg.t, f.consts) : null;
      if (!p) return;
      if (!isPathLike(p) && !ev.routePath) return;
      const tags = rest.slice(0, -1).map((a) => tagOf(a.t)).filter(Boolean);
      for (const v of verbs) node.routes.push({ method: v, path: tidyPath(p.value), dyn: p.dyn || Boolean(extra.dyn), tags, pos, line: ev.line, file });
      return;
    }
    if (method === "use" || method === "route") {
      if (method === "route" && args.length === 1) return; // express route('/p'): its verbs are the next events
      const p0 = args[0] ? evalPath(args[0].t, f.consts, true) : null;
      const hasPath = Boolean(isPathLike(p0));
      let prefix = hasPath ? p0.value : "";
      let pdyn = hasPath ? p0.dyn : false;
      const body = args.slice(hasPath ? 1 : 0);
      if (method === "route") { // Hono: route(prefix, target)
        const t = body[0] ? model.target(file, body[0].t) : null;
        if (t) node.edges.push({ children: t.nodes, prefix: tidyPath(prefix), dyn: pdyn || t.dyn, mws: [], pos, line: ev.line });
        return;
      }
      let found = null;
      let at = -1;
      for (let k = body.length - 1; k >= 0 && !found; k--) {
        const t = model.target(file, body[k].t);
        if (t) { found = t; at = k; }
      }
      if (found) {
        const mws = body.slice(0, at).map((a) => tagOf(a.t)).filter(Boolean);
        node.edges.push({ children: found.nodes, prefix: tidyPath(prefix), dyn: pdyn || found.dyn, mws, pos, line: ev.line });
      } else {
        const tags = body.map((a) => tagOf(a.t)).filter(Boolean);
        if (tags.length) node.uses.push({ prefix: hasPath ? tidyPath(prefix) : "", tags, pos, line: ev.line });
      }
    }
  };

  // A function parameter with the node's name (`function registrar(router)`) is another variable.
  const shadowed = (f, node, ev) => {
    const re = new RegExp(`(?:^|[^\\w$.])${ev.receiver.replace(/\$/g, "\\$")}(?![\\w$])`);
    for (const fn of f.funcs.values()) {
      if (fn.bodyStart < 0 || ev.idx <= fn.bodyStart || ev.idx >= fn.bodyEnd) continue;
      if (node.declIdx > fn.bodyStart && node.declIdx < fn.bodyEnd) continue;
      if (re.test(f.code.slice(fn.start, fn.bodyStart))) return true;
    }
    return false;
  };
  const ORPHAN_RECV = /^(?:router|app|r|api|route|routes|server|\w*(?:Rutas|Routes|Router|Routers))$/;
  const orphans = []; // { file, ev }
  for (const [path, f] of model.files) {
    for (const ev of f.events) {
      const node = f.nodes.get(ev.receiver);
      if (node && !shadowed(f, node, ev)) { handle(path, ev, node); continue; }
      if (METHODS.includes(ev.method) || ev.method === "use" || ev.method === "route") orphans.push({ file: path, ev });
    }
  }
  // A function that receives a node: its calls on a parameter belong to that node (montarCatalogos(app)).
  for (const [path, f] of model.files) {
    for (const call of f.calls) {
      const hit = model.funcOf(path, call.fn);
      const node = f.nodes.get(call.node);
      if (!hit || !node || hit.fn.bodyStart < 0) continue;
      for (const o of orphans) {
        if (o.file !== hit.file || consumed.has(o.ev) || o.ev.idx < hit.fn.bodyStart || o.ev.idx > hit.fn.bodyEnd) continue;
        const params = model.files.get(hit.file).code.slice(hit.fn.start, hit.fn.bodyStart);
        if (!new RegExp(`(?:^|[^\\w$.])${o.ev.receiver.replace(/\$/g, "\\$")}(?![\\w$])`).test(params)) continue;
        consumed.add(o.ev);
        handle(o.file, o.ev, node, { pos: call.idx, dyn: false });
      }
    }
  }
  return orphans.filter((o) => !consumed.has(o.ev) && ORPHAN_RECV.test(o.ev.receiver));
}

const ORDER = (m) => { const i = METHOD_ORDER.indexOf(m); return i < 0 ? 99 : i; };
const GLOBAL = new Set(["", "*", "/*"]);
// Segment by segment; a fixed segment comes before a parameter (`/tickets/anios` before `/tickets/:id`).
export function comparePaths(a, b) {
  const x = String(a).split("/");
  const y = String(b).split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const px = /^[:{]/.test(x[i]);
    const py = /^[:{]/.test(y[i]);
    if (px !== py) return px ? 1 : -1;
    const c = x[i].localeCompare(y[i]);
    if (c) return c;
  }
  return x.length - y.length;
}
const guardApplies = (guardPrefix, full) => {
  const gp = guardPrefix.replace(/\/?\*+$/, "").replace(/\/+$/, "");
  return !gp || full === gp || full.startsWith(`${gp}/`);
};

function emit(model, orphans, root) {
  const out = [];
  const nodes = [...model.files.values()].flatMap((f) => [...f.nodes.values()]);
  for (const n of nodes) for (const e of n.edges) for (const c of e.children) c.parents++;
  const seen = new Set();
  const push = (node, route, prefix, pdyn, guards, extra = {}) => {
    const path = joinPaths(joinPaths(prefix, node.base), route.path);
    const tags = [...route.tags];
    const applicable = [
      ...guards,
      ...node.uses.filter((u) => u.pos < route.pos && !(GLOBAL.has(u.prefix) && node.isApp && node.parents === 0)).map((u) => ({ prefix: joinPaths(joinPaths(prefix, node.base), u.prefix), tags: u.tags })),
    ];
    const own = [];
    for (const g of applicable) if (guardApplies(g.prefix, path)) own.push(...g.tags);
    const all = [];
    for (const t of [...own, ...tags]) if (!all.includes(t)) all.push(t);
    const key = `${route.method} ${path} ${route.file}:${route.line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      source: "backend", framework: node.framework, method: route.method, path, params: paramsOf(path), tags: all,
      file: route.file, line: route.line, dinamica: Boolean(pdyn || route.dyn || /\{[^}]*\}/.test(path)), ...extra,
    });
  };
  const visit = (node, prefix, pdyn, guards, stack) => {
    for (const r of node.routes) push(node, r, prefix, pdyn, guards, node.parents === 0 && !node.isApp ? { sinMontar: true } : {});
    for (const e of node.edges) {
      const base = joinPaths(prefix, node.base);
      const next = [
        ...guards,
        ...node.uses.filter((u) => u.pos < e.pos && !(GLOBAL.has(u.prefix) && node.isApp && node.parents === 0)).map((u) => ({ prefix: joinPaths(base, u.prefix), tags: u.tags })),
        ...(e.mws.length ? [{ prefix: joinPaths(base, e.prefix), tags: e.mws }] : []),
      ];
      for (const c of e.children) {
        if (stack.has(c.id)) continue;
        visit(c, joinPaths(base, e.prefix), pdyn || e.dyn, next, new Set([...stack, c.id]));
      }
    }
  };
  for (const n of nodes) if (n.parents === 0) visit(n, "", false, [], new Set([n.id]));
  // Nodes only reachable in a cycle are skipped; routes no mount reaches:
  for (const o of orphans) {
    const f = model.files.get(o.file);
    if (!METHODS.includes(o.ev.method)) continue;
    const { args } = o.ev;
    const p = args[0] ? evalPath(args[0].t, f.consts) : null;
    if (!p || !isPathLike(p)) continue;
    const tags = args.slice(1, -1).map((a) => tagOf(a.t)).filter(Boolean);
    const path = joinPaths("", tidyPath(p.value));
    const key = `${o.ev.method.toUpperCase()} ${path} ${o.file}:${o.ev.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: "backend", framework: "express", method: o.ev.method.toUpperCase(), path, params: paramsOf(path), tags, file: o.file, line: o.ev.line, dinamica: true, sinMontar: true });
  }
  out.sort((a, b) => (a.sinMontar ? 1 : 0) - (b.sinMontar ? 1 : 0) || comparePaths(a.path, b.path) || ORDER(a.method) - ORDER(b.method) || a.file.localeCompare(b.file) || a.line - b.line);
  return out.map((e, i) => ({ ...e, id: `backend:${i}`, file: relPath(root, e.file), absFile: e.file }));
}

// Port a backend listens on by default, from its sources and package.json scripts (never an .env file).
export function detectPort(texts, scripts = {}) {
  const pats = [
    [/\.listen\(\s*(\d{2,5})\b/, "listen"],
    [/\bPORT\b\s*[:=][^\n]*?(?:\|\||\?\?)\s*['"`]?(\d{2,5})\b/, "PORT"],
    [/\bPORT\b\s*:[^\n]*?\.default\(\s*['"`]?(\d{2,5})\b/, "PORT"],
    [/\bport\s*:\s*(\d{2,5})\b/, "port"],
  ];
  for (const [re, src] of pats) for (const t of texts) { const m = re.exec(t); if (m) return { port: Number(m[1]), source: src }; }
  for (const s of Object.values(scripts ?? {})) {
    const m = /(?:--port[ =]|\bPORT=)(\d{2,5})\b/.exec(String(s));
    if (m) return { port: Number(m[1]), source: "script" };
  }
  return null;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function walk(root, reader, { maxDepth, keepDir, onFile }) {
  const stack = [{ dir: slash(root).replace(/\/+$/, ""), depth: 0 }];
  let count = 0;
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries = [];
    try { entries = (await reader.list(dir)) ?? []; } catch { entries = []; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = `${dir}/${e.name}`;
      if (e.dir) {
        if (depth < maxDepth && (!keepDir || keepDir(e.name, depth))) stack.push({ dir: p, depth: depth + 1 });
      } else if (onFile(p, e.name, e) === false) return count;
      if (++count > 200000) return count;
    }
  }
  return count;
}

// ---- public: backends, one backend, the whole project ------------------------------------------------

const frameworkOf = (pkg) => {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.peerDependencies };
  if (deps.hono) return "hono";
  if (deps.express) return "express";
  return null;
};

async function packageAt(dir, reader) {
  const text = await reader.read(`${dir}/package.json`);
  if (!text) return null;
  try { return JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return null; }
}

// Folders under `root` (depth <= 4; or its ancestors when none) whose package.json depends on express or hono.
// -> [{ root, name, framework }]
export async function findBackends(root, reader, { maxDepth = 4 } = {}) {
  const base = slash(root).replace(/\/+$/, "");
  const found = [];
  const queue = [{ dir: base, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    const pkg = await packageAt(dir, reader);
    const fw = pkg ? frameworkOf(pkg) : null;
    if (fw) { found.push({ root: dir, name: baseOf(dir), framework: fw, pkg }); continue; }
    if (depth >= maxDepth) continue;
    let entries = [];
    try { entries = (await reader.list(dir)) ?? []; } catch { entries = []; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.dir && !(SKIP_DIRS.has(e.name) || e.name.startsWith("."))) queue.push({ dir: `${dir}/${e.name}`, depth: depth + 1 });
    }
  }
  if (!found.length) { // the folder may sit inside the backend (src/, routes/)
    let dir = base;
    for (let i = 0; i < 3; i++) {
      dir = dirOf(dir);
      if (!dir || dir === "/" || DRIVE.test(dir)) break;
      const pkg = await packageAt(dir, reader);
      const fw = pkg ? frameworkOf(pkg) : null;
      if (fw) { found.push({ root: dir, name: baseOf(dir), framework: fw, pkg }); break; }
    }
  }
  return found.map(({ pkg, ...b }) => ({ ...b, scripts: pkg?.scripts ?? {} }));
}

// Endpoints of one backend: { root, name, framework, port, portSource, endpoints, files, truncated }.
export async function detectBackend(backend, reader) {
  const root = slash(backend.root).replace(/\/+$/, "");
  const paths = [];
  await walk(root, reader, {
    maxDepth: 8,
    keepDir: (name) => !SKIP_DIRS.has(name) && !name.startsWith("."),
    onFile: (p, name) => {
      if (IS_SOURCE.test(name) && !IS_TEST.test(name) && !/^\.env/i.test(name)) paths.push(p);
      return paths.length < MAX_FILES;
    },
  });
  const files = new Map();
  await mapLimit(paths, 16, async (p) => {
    let src = null;
    try { src = await reader.read(p); } catch { src = null; }
    if (src == null || src.length > MAX_BYTES) return;
    files.set(p, parseFile(p, src));
  });
  const model = new Model(files);
  const orphans = link(model);
  const endpoints = emit(model, orphans, root);
  const port = detectPort([...files.values()].map((f) => f.clean), backend.scripts);
  return { root, name: backend.name ?? baseOf(root), framework: backend.framework, port: port?.port ?? 3000, portSource: port?.source ?? "default", endpoints, files: files.size, truncated: paths.length >= MAX_FILES };
}

// ---- Postman v2.1 -----------------------------------------------------------------------------------

const fromVars = (s) => String(s ?? "").replace(/\{\{\s*([^}]+?)\s*\}\}/g, "{$1}");

// Collection text -> { name, endpoints, error }: one endpoint per request, group = the folder names joined by " / ".
export function parsePostman(text, file = "") {
  let json;
  try { json = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch (e) { return { name: baseOf(file), endpoints: [], error: "JSON no válido" }; }
  if (!json || !Array.isArray(json.item)) return { name: baseOf(file), endpoints: [], error: "No es una colección Postman v2.1" };
  const endpoints = [];
  const visit = (items, folders) => {
    for (const it of items ?? []) {
      if (Array.isArray(it.item)) { visit(it.item, [...folders, String(it.name ?? "")]); continue; }
      const r = it.request;
      if (!r || typeof r !== "object") continue;
      const url = r.url;
      let path = "";
      let query = [];
      let base = "";
      if (url && typeof url === "object") {
        const segs = Array.isArray(url.path) ? url.path.map((s) => (typeof s === "string" ? s : String(s?.value ?? ""))) : null;
        base = Array.isArray(url.host) ? url.host.join(".") : String(url.host ?? "");
        if (segs) path = `/${segs.join("/")}`;
        else if (url.raw) path = `/${String(url.raw).replace(/\?.*$/, "").replace(/^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/]*/i, "").replace(/^\/+/, "")}`;
        query = (url.query ?? []).filter((q) => q && q.key != null).map((q) => ({ key: String(q.key), value: String(q.value ?? ""), disabled: Boolean(q.disabled) }));
      } else if (typeof url === "string") {
        path = `/${url.replace(/\?.*$/, "").replace(/^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/]*/i, "").replace(/^\/+/, "")}`;
        base = (/^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/]*)/i.exec(url) ?? [])[1] ?? "";
      }
      path = fromVars(path).replace(/\/{2,}/g, "/");
      if (path.length > 1) path = path.replace(/\/+$/, "");
      const method = String(r.method ?? "GET").toUpperCase();
      const body = r.body && r.body.mode === "raw" ? String(r.body.raw ?? "") : null;
      const headers = (Array.isArray(r.header) ? r.header : []).filter((h) => h && h.key && !h.disabled).map((h) => ({ name: String(h.key), value: String(h.value ?? "") }));
      endpoints.push({
        source: "postman", framework: "postman", method, path: path || "/", params: paramsOf(path), tags: [], file: file, line: 0,
        dinamica: false, group: folders.filter(Boolean).join(" / "), name: String(it.name ?? ""), body, headers, query, baseVar: fromVars(base),
      });
    }
  };
  visit(json.item, []);
  return { name: String(json.info?.name ?? baseOf(file)), endpoints: endpoints.map((e, i) => ({ ...e, id: `postman:${file}:${i}` })), error: null };
}

// Postman collections under `root` (depth <= 4): [{ file, rel, name, endpoints, error }].
export async function findPostman(root, reader, { maxDepth = 4 } = {}) {
  const base = slash(root).replace(/\/+$/, "");
  const hits = [];
  await walk(base, reader, {
    maxDepth,
    keepDir: (name) => !SKIP_DIRS.has(name) && !name.startsWith("."),
    onFile: (p, name) => { if (/(?:^|\.)postman[_-]collection\.json$/i.test(name)) hits.push(p); },
  });
  const out = [];
  for (const file of hits.sort()) {
    const text = await reader.read(file);
    const parsed = parsePostman(text, file);
    const rel = relPath(base, file);
    out.push({ file, rel, name: parsed.name, endpoints: parsed.endpoints.map((e) => ({ ...e, file: rel, absFile: file })), error: parsed.error });
  }
  return out;
}

// The lines a fingerprint is made of (T38b, C36 item 9; the node helper hashes them): `path|size|mtime` of the package.json
// files that can decide which folders are backends, of the source files of each backend (same filters and limit as
// detectBackend) and of the Postman collections, sorted. Needs a reader whose list() reports size and mtime (the node scan
// helper); it reads no file content except what findBackends reads of the package.json files. Any change to what
// detectProject reads changes these lines.
const POSTMAN_FILE = /(?:^|\.)postman[_-]collection\.json$/i;
export async function fingerprintLines(root, reader) {
  const base = slash(root).replace(/\/+$/, "");
  const lines = [];
  const stat = (p, e) => lines.push(`${p}|${e?.size ?? ""}|${e?.mtime ?? ""}`);
  const keepDir = (name) => !SKIP_DIRS.has(name) && !name.startsWith(".");
  await walk(base, reader, { maxDepth: 4, keepDir, onFile: (p, name, e) => { if (name === "package.json" || POSTMAN_FILE.test(name)) stat(p, e); } });
  const found = await findBackends(base, reader);
  for (const b of found) {
    let sources = 0;
    await walk(slash(b.root).replace(/\/+$/, ""), reader, {
      maxDepth: 8,
      keepDir,
      onFile: (p, name, e) => {
        if (name === "package.json" || POSTMAN_FILE.test(name)) { stat(p, e); return true; }
        if (IS_SOURCE.test(name) && !IS_TEST.test(name)) { stat(p, e); sources++; }
        return sources < MAX_FILES;
      },
    });
  }
  return lines.sort();
}

// Everything for a project root: { root, backends: [...], postman: [...] }.
export async function detectProject(root, reader) {
  const found = await findBackends(root, reader);
  const backends = [];
  for (const b of found) backends.push(await detectBackend(b, reader));
  const postman = await findPostman(root, reader);
  // A backend folder found above `root` (a pane inside src/): look there for collections too.
  for (const b of found) {
    if (relPath(root, b.root) === slash(b.root)) {
      for (const p of await findPostman(b.root, reader)) if (!postman.some((x) => x.file === p.file)) postman.push(p);
    }
  }
  return { root: slash(root), backends, postman };
}
