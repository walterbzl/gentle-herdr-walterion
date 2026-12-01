// flujo-skills/scan.js: the pure part of the skills window (flujo-agentes S15, contract C21).
// No host imports, so node tests it (flujo/tests/skills/): frontmatter parsing (a YAML subset), trigger
// extraction, root scanning through an injected `io`, grouping by name with the "differs" flag, the search
// filter and the project root / active Gentle version helpers.
//
// io (injected; the mod wraps fs/promises, the tests wrap node:fs):
//   readdir(path)  -> Promise<{ name: string, isDirectory: boolean }[]>   (rejects when missing)
//   readFile(path) -> Promise<string>                                       (rejects when missing)
//   exists(path)   -> Promise<boolean>
// All paths use forward slashes here; the mod converts for display.

export const MAX_CONTENT = 600000; // chars kept of one file

export const norm = (p) => {
  const s = String(p ?? "").replace(/\\/g, "/");
  return s.length > 1 && !/^[A-Za-z]:\/$/.test(s) ? s.replace(/\/+$/, "") : s;
};
export const join = (...parts) => parts.filter((x) => x !== "" && x != null).map((x, i) => (i === 0 ? String(x).replace(/\/+$/, "") : String(x).replace(/^\/+|\/+$/g, ""))).join("/");
export const basename = (p) => norm(p).split("/").pop() ?? "";
export const dirname = (p) => {
  const parts = norm(p).split("/");
  parts.pop();
  return parts.join("/");
};

// A name pattern with `*` as its only wildcard, case-insensitive.
export function wildcard(pattern) {
  const re = String(pattern).split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${re}$`, "i");
}

// ---- Frontmatter ------------------------------------------------------------------------------------

const indentOf = (l) => /^[ \t]*/.exec(l)[0].length;

function unquote(s) {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, e) => {
      if (e[0] === "u" && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
      return { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\", "/": "/", 0: "\0" }[e] ?? e;
    });
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

// A scalar as text: quotes removed, `~` / `null` empty; numbers and booleans stay text.
export function scalar(s) {
  const t = String(s ?? "").trim();
  if (t === "~" || t === "null") return "";
  return unquote(t);
}

function splitFlow(inner) {
  const out = [];
  let cur = "";
  let q = "";
  for (const ch of inner) {
    if (q) { cur += ch; if (ch === q) q = ""; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === ",") { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map(scalar).filter((x) => x !== "");
}

const KEY = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_][A-Za-z0-9_.\- ]*?))\s*:(?:\s+(.*)|\s*)$/;

// Closed when the quote that opened `s` shows up again (a doubled single quote or a backslash-escaped
// double quote does not close it).
function closed(s) {
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    if (q === '"' && s[i] === "\\") { i++; continue; }
    if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") { i++; continue; }
      return true;
    }
  }
  return false;
}

function block(lines, style, chomp) {
  const body = [];
  for (const l of lines) body.push(l);
  while (body.length && !body[body.length - 1].trim()) body.pop();
  const ind = Math.min(...body.filter((l) => l.trim()).map(indentOf), Infinity);
  const cut = body.map((l) => (l.trim() ? l.slice(Number.isFinite(ind) ? ind : 0) : ""));
  let text;
  if (style === "|") text = cut.join("\n");
  else {
    // folded: lines join with a space, a blank line is a line break, more-indented lines stay as they are.
    text = "";
    for (let i = 0; i < cut.length; i++) {
      const l = cut[i];
      if (i === 0) { text = l; continue; }
      if (l === "") { text += "\n"; continue; }
      text += text.endsWith("\n") || cut[i - 1] === "" ? l : ` ${l}`;
    }
  }
  return chomp === "-" ? text : `${text}\n`;
}

// The YAML subset skills and agents use: `key: value`, quoted and plain scalars (multi-line too),
// `>` / `|` blocks, `[a, b]` lists, `- item` lists and one level of nested `k: v` (metadata).
export function parseYaml(src) {
  const lines = String(src ?? "").replace(/\r\n?/g, "\n").split("\n");
  const data = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#") || /^[ \t]/.test(line)) { i++; continue; }
    const m = KEY.exec(line.trimEnd());
    if (!m) { i++; continue; }
    const key = (m[1] ?? m[2] ?? m[3]).trim();
    const rest = (m[4] ?? "").trim();
    i++;
    // continuation lines: blank or indented (a `- ` list may also sit at the key's own indent)
    const takeIndented = (allowDash) => {
      const got = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim() || /^[ \t]/.test(l) || (allowDash && /^-(\s|$)/.test(l))) { got.push(l); i++; } else break;
      }
      while (got.length && !got[got.length - 1].trim()) { got.pop(); i--; }
      return got;
    };
    const bm = /^([>|])([+-]?)(\d?)([+-]?)\s*(?:#.*)?$/.exec(rest);
    if (bm) {
      data[key] = block(takeIndented(false), bm[1], bm[2] || bm[4]);
    } else if (rest === "") {
      const got = takeIndented(true).filter((l) => l.trim() && !l.trim().startsWith("#"));
      if (!got.length) data[key] = "";
      else if (/^\s*-(\s|$)/.test(got[0])) data[key] = got.filter((l) => /^\s*-(\s|$)/.test(l)).map((l) => scalar(l.replace(/^\s*-\s*/, ""))).filter((x) => x !== "");
      else if (KEY.test(got[0].trim())) {
        const obj = {};
        for (const l of got) {
          const mm = KEY.exec(l.trim());
          if (mm && indentOf(l) <= indentOf(got[0])) obj[(mm[1] ?? mm[2] ?? mm[3]).trim()] = scalar(mm[4] ?? "");
        }
        data[key] = obj;
      } else data[key] = got.map((l) => l.trim()).join(" ");
    } else if (rest[0] === '"' || rest[0] === "'") {
      let text = rest;
      while (!closed(text) && i < lines.length) { text += ` ${lines[i].trim()}`; i++; }
      data[key] = unquote(text);
    } else if (rest[0] === "[" && rest.endsWith("]")) {
      data[key] = splitFlow(rest.slice(1, -1));
    } else {
      // plain scalar, continued by indented lines
      const more = takeIndented(false).filter((l) => l.trim()).map((l) => l.trim());
      data[key] = scalar([rest, ...more].join(" "));
    }
  }
  return data;
}

// -> { data, body, has }: the leading `---` block as a map, and the text after it.
export function parseFrontmatter(text) {
  const t = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(t);
  if (!m) return { data: {}, body: t, has: false };
  return { data: parseYaml(m[1] ?? ""), body: t.slice(m[0].length), has: true };
}

// ---- Description, trigger, hash ---------------------------------------------------------------------

const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// The text after `Trigger:` (or `Triggers:`) in a description, "" when there is none.
export function extractTrigger(description) {
  const m = /\bTriggers?\s*:\s*([\s\S]*)$/i.exec(String(description ?? ""));
  return m ? flat(m[1]) : "";
}

// The description without its trigger, on one line (the list shows this).
export function shortDescription(description) {
  const d = String(description ?? "");
  const m = /\bTriggers?\s*:/i.exec(d);
  const head = flat(m ? d.slice(0, m.index) : d).replace(/[\s.;,:-]+$/, (s) => (s.includes(".") ? "." : ""));
  return head || extractTrigger(d);
}

// A 53-bit string hash (cyrb53) of the text with line endings and edge whitespace normalized, so two copies
// that differ only in CRLF/LF or a trailing newline count as the same. Not for security.
export function hashText(text) {
  const s = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

// Files this window never reads, even by accident (secrets).
const SENSITIVE = /(^|\/)(\.env[^/]*|auth\.json|credentials?[^/]*|.*\.pem|.*\.key|id_rsa[^/]*)$/i;
export const isSensitive = (p) => SENSITIVE.test(norm(p));

// ---- Paths and roots --------------------------------------------------------------------------------

// The version folder of the active Gentle Shell: <home>/versions/<contents of the `current` file>.
export async function resolveActiveGentle(cfg, home, io) {
  const g = cfg?.activeGentle;
  if (!g) return null;
  const base = expandHome(g.home ?? "~/AppData/Local/gentle-shell", home);
  try {
    const v = String(await io.readFile(join(base, g.currentFile ?? "current"))).trim().split(/\r?\n/)[0].trim();
    if (!/^[\w.+-]+$/.test(v)) return null;
    return join(base, g.versionsDir ?? "versions", v);
  } catch {
    return null;
  }
}

export const expandHome = (p, home) => {
  const s = norm(p);
  return s === "~" ? norm(home) : s.startsWith("~/") ? join(norm(home), s.slice(2)) : s;
};

// (The project root is decided by project.js, C30: the window never guesses it from a folder itself.)

async function safeReaddir(io, dir) {
  try { return await io.readdir(dir); } catch { return []; }
}

// Runs `fn` over `items` with at most `n` in flight; results keep the order.
export async function mapPool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  return out;
}

// A root's `path` to folders: ~, <active-gentle>, <project> filled in, `*` segments expanded to the
// subfolders. -> { dirs, skipped } (skipped: why it gave none when a placeholder had no value).
export async function expandRootPath(root, ctx, io, excludes) {
  let p = norm(root.path);
  if (p.includes("<project>")) {
    if (!ctx.project) return { dirs: [], skipped: "sin proyecto" };
    p = p.replace("<project>", norm(ctx.project));
  }
  if (p.includes("<active-gentle>")) {
    if (!ctx.activeGentle) return { dirs: [], skipped: "no se encontró la versión activa de Gentle Shell" };
    p = p.replace("<active-gentle>", norm(ctx.activeGentle));
  }
  p = expandHome(p, ctx.home);
  const segs = p.split("/");
  const unix = segs[0] === "";
  let dirs = [unix ? `/${segs[1] ?? ""}` : segs[0]];
  const skip = (name) => excludes.some((re) => re.test(name));
  for (const seg of segs.slice(unix ? 2 : 1)) {
    if (seg.includes("*")) {
      const re = wildcard(seg);
      const next = [];
      for (const d of dirs) {
        const items = await safeReaddir(io, d);
        for (const it of items) {
          if (it.isDirectory && re.test(it.name) && !skip(it.name) && !it.name.startsWith(".")) next.push(join(d, it.name));
        }
      }
      dirs = next.sort();
    } else {
      dirs = dirs.map((d) => join(d, seg));
    }
  }
  return { dirs, skipped: "" };
}

async function readEntry(file, fallback, root, io, hint, folder, fails) {
  if (isSensitive(file)) return null;
  let text;
  try { text = await io.readFile(file); } catch (e) { fails.push({ path: file, error: String(e?.message ?? e) }); return null; }
  text = String(text);
  const truncated = text.length > MAX_CONTENT;
  if (truncated) text = text.slice(0, MAX_CONTENT);
  const { data } = parseFrontmatter(text);
  const asText = (v) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "");
  const description = asText(data.description).trim();
  return {
    name: asText(data.name).trim() || fallback,
    description,
    short: shortDescription(description),
    trigger: extractTrigger(description),
    kind: root.kind === "agent" ? "agent" : "skill",
    source: root.source,
    rootId: root.id,
    rootLabel: root.label ?? root.id,
    path: file,
    dir: folder,
    hint: hint ?? "",
    content: text,
    hash: hashText(text),
    truncated,
    model: asText(data.model).trim(),
    tools: asText(data.tools).trim(),
    license: asText(data.license).trim(),
  };
}

// Scans one root. -> { rootId, entries, skipped, folders, failed, noSkill }. A missing folder is not an error (the
// root just gives nothing); an unreadable file is left out and listed in `failed`; `noSkill` names the folders of a
// non-recursive skill root that hold no SKILL.md.
export async function scanRoot(root, ctx, io, cfg) {
  const excludes = [...(cfg?.exclude ?? []), ...(root.exclude ?? [])].map(wildcard);
  const skip = (name) => excludes.some((re) => re.test(name));
  const { dirs, skipped } = await expandRootPath(root, ctx, io, excludes);
  const entries = [];
  const failed = [];
  const noSkill = [];
  const hintFor = (base) => (String(root.path).split("/").some((s) => s.includes("*")) ? basename(base).slice(0, 8) : "");
  const parentOk = root.parentName ? wildcard(root.parentName) : null;
  const maxDepth = Number.isFinite(root.maxDepth) ? root.maxDepth : 6;
  let folders = 0;

  for (const base of dirs) {
    const items = await safeReaddir(io, base);
    if (!items.length) continue;
    folders++;
    if (root.kind === "agent") {
      for (const it of items) {
        if (it.isDirectory || !/\.md$/i.test(it.name) || /^readme\.md$/i.test(it.name) || skip(it.name)) continue;
        const e = await readEntry(join(base, it.name), it.name.replace(/\.md$/i, ""), root, io, hintFor(base), base, failed);
        if (e) entries.push(e);
      }
    } else if (!root.recursive) {
      const found = await mapPool(items.filter((it) => !it.name.startsWith(".") && !skip(it.name)), 8, async (it) => {
        const dir = join(base, it.name);
        const file = join(dir, "SKILL.md");
        let ok = false;
        try { ok = await io.exists(file); } catch { ok = false; }
        if (!ok) { noSkill.push(it.name); return null; }
        return readEntry(file, it.name, root, io, hintFor(base), dir, failed);
      });
      for (const e of found) if (e) entries.push(e);
    } else {
      const walk = async (dir, depth, listing) => {
        const here = listing ?? (await safeReaddir(io, dir));
        const marker = here.find((it) => !it.isDirectory && it.name.toLowerCase() === "skill.md");
        if (marker) {
          if (!parentOk || parentOk.test(basename(dirname(dir)))) {
            const relParts = dirname(dir).slice(norm(base).length).split("/").filter(Boolean);
            const rel = (relParts.length > 2 ? relParts.slice(1) : relParts).join("/");
            const e = await readEntry(join(dir, marker.name), basename(dir), root, io, rel, dir, failed);
            if (e) entries.push(e);
          }
          return;
        }
        if (depth >= maxDepth) return;
        const subs = here.filter((it) => it.isDirectory && !skip(it.name));
        await mapPool(subs, 6, (it) => walk(join(dir, it.name), depth + 1));
      };
      await walk(base, 0, items);
    }
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { rootId: root.id, entries, skipped, folders, failed, noSkill };
}

// Scans the roots in `rootIds` (all when omitted). -> { entries, byRoot: { [id]: { count, skipped, folders } } }.
export async function scanAll(cfg, ctx, io, rootIds) {
  const roots = (cfg?.roots ?? []).filter((r) => !rootIds || rootIds.includes(r.id));
  const results = await mapPool(roots, 4, (r) => scanRoot(r, ctx, io, cfg));
  const byRoot = {};
  const entries = [];
  results.forEach((res, i) => {
    byRoot[roots[i].id] = { count: res.entries.length, skipped: res.skipped, folders: res.folders };
    entries.push(...res.entries);
  });
  return { entries, byRoot };
}

// ---- Grouping and search ----------------------------------------------------------------------------

// One row per name (case-insensitive), copies in the order of the roots in the config.
// -> { key, name, kinds, sources, copies, dup, differs, description, short, trigger }[], by name.
export function groupEntries(entries, cfg) {
  const order = new Map((cfg?.roots ?? []).map((r, i) => [r.id, i]));
  const sorted = [...entries].sort((a, b) => (order.get(a.rootId) ?? 99) - (order.get(b.rootId) ?? 99) || a.path.localeCompare(b.path));
  const by = new Map();
  for (const e of sorted) {
    const k = e.name.toLowerCase();
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(e);
  }
  const groups = [];
  for (const [key, copies] of by) {
    const first = copies.find((c) => c.description) ?? copies[0];
    groups.push({
      key,
      name: copies[0].name,
      kinds: [...new Set(copies.map((c) => c.kind))],
      sources: [...new Set(copies.map((c) => c.source))],
      copies,
      dup: copies.length,
      differs: new Set(copies.map((c) => c.hash)).size > 1,
      description: first.description,
      short: first.short,
      trigger: first.trigger || copies.find((c) => c.trigger)?.trigger || "",
    });
  }
  return groups.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

// Every word of the query in the name, description, trigger or source labels. Exact name first, then names
// that start with the query, then names that contain it, then the rest (each by name).
export function filterGroups(groups, query, cfg) {
  const q = String(query ?? "").toLowerCase().trim();
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return groups;
  const label = new Map((cfg?.sources ?? []).map((s) => [s.id, `${s.label} ${s.badge ?? ""}`]));
  const score = (g) => {
    const n = g.name.toLowerCase();
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
  };
  return groups
    .filter((g) => {
      const hay = `${g.name} ${g.description} ${g.trigger} ${g.sources.map((s) => label.get(s) ?? s).join(" ")} ${g.kinds.join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((g, i) => ({ g, i, k: score(g) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.g);
}

// Which sources start on: those with at least one enabled root.
export function defaultSources(cfg) {
  const on = new Set();
  for (const r of cfg?.roots ?? []) if (r.enabled !== false) on.add(r.source);
  return on;
}

// Entries per source (copies, not names), for the chips.
export function countBySource(entries) {
  const out = {};
  for (const e of entries) out[e.source] = (out[e.source] ?? 0) + 1;
  return out;
}

// The words on a copy's button in the copy selector.
export function copyLabel(entry, cfg) {
  const badge = (cfg?.sources ?? []).find((s) => s.id === entry.source)?.badge ?? entry.source;
  const tail = entry.source === "agente" ? entry.rootLabel.replace(/^Agente\s*/i, "") : entry.hint;
  return tail ? `${badge} · ${tail}` : badge;
}

// A config checked for the fields the window needs. -> { cfg, error }.
export function checkConfig(raw) {
  let cfg = raw;
  if (typeof raw === "string") {
    try { cfg = JSON.parse(raw); } catch (e) { return { cfg: null, error: `skills.json no es JSON válido: ${e.message}` }; }
  }
  if (!cfg || !Array.isArray(cfg.roots) || !cfg.roots.length) return { cfg: null, error: "skills.json no tiene `roots`" };
  const ids = new Set();
  for (const r of cfg.roots) {
    if (!r.id || !r.path || !r.source || !["skill", "agent"].includes(r.kind)) return { cfg: null, error: `skills.json: la fuente ${JSON.stringify(r.id ?? r.path ?? "?")} necesita id, path, source y kind (skill|agent)` };
    if (ids.has(r.id)) return { cfg: null, error: `skills.json: id repetido ${r.id}` };
    ids.add(r.id);
  }
  const known = new Set((cfg.sources ?? []).map((s) => s.id));
  cfg.sources = [...(cfg.sources ?? [])];
  for (const r of cfg.roots) if (!known.has(r.source)) { known.add(r.source); cfg.sources.push({ id: r.source, label: r.source, badge: r.source }); }
  return { cfg, error: "" };
}

// ---- Opening, selection and the scan cache (T38b, C36 items 9 and 20) -----------------------------------

// The key of a root's scan result in the in-memory cache. Only roots that depend on the project (`<project>/...`) carry it:
// every other root is the same for all projects, so a scan made without a window (the prewarm) or for another project still
// serves the first real open.
export function rootCacheKey(root, ctx) {
  const base = `${root.id}|${ctx?.home ?? ""}|${ctx?.activeGentle ?? ""}`;
  return String(root.path ?? "").includes("<project>") ? `${base}|${ctx?.project ?? ""}` : base;
}

// What is selected when the window opens: the last used row if it is still listed, else NOTHING (the window shows a hint;
// it never picks the first row by itself).
export const initialPick = (groups, lastId) => (lastId ? (groups ?? []).find((g) => g.id === lastId) ?? null : null);

// Arrow keys: the row `delta` rows from the selected one (clamped). With nothing selected, going down lands on the first row
// and going up on the last one.
export function stepPick(groups, selId, delta) {
  const list = groups ?? [];
  if (!list.length) return null;
  const i = list.findIndex((g) => g.id === selId);
  if (i < 0) return delta > 0 ? list[0] : list[list.length - 1];
  return list[Math.max(0, Math.min(list.length - 1, i + delta))];
}

// The last used row, as data/cache/skills/last.json keeps it (an id like `global|add-marketplace`).
export const packLast = (id) => JSON.stringify({ sel: String(id ?? "") });
export function parseLast(text) {
  try { const j = JSON.parse(String(text ?? "")); return typeof j?.sel === "string" ? j.sel : ""; } catch { return ""; }
}

// ---- Sections: Globales / Proyecto (flujo-agentes S22, contract C26) -------------------------------

// The source id of the active project's skill roots (`<project>/.claude/skills`, `<project>/.agents/skills`).
export const PROJECT_SOURCE = "proyecto";

// The entries whose source chip is on (`active`: Set of source ids).
export const onlySources = (entries, active) => entries.filter((e) => active.has(e.source));

// Splits entries (already limited to the active chips) in two sections, each grouped by name on its own and
// filtered by the same query: `global` (every non-project source) and `project` (source `proyecto`). A name held
// by both appears in both, each with the badges, copy count and `≠` of its own section.
// opts: { project: project root or null, projectOn: the Proyecto chip is on }.
// -> [{ id, title, groups, names, copies, hint }]; groups carry `section` and a unique `id` (`<section>|<key>`);
// `hint` is "" unless the section has no rows (then it says why).
export function groupSections(entries, cfg, query, opts = {}) {
  const project = opts.project ? basename(opts.project) : "";
  const q = String(query ?? "").trim();
  const make = (id, title, list, hint) => {
    const all = groupEntries(list, cfg);
    const groups = filterGroups(all, q, cfg).map((g) => ({ ...g, section: id, id: `${id}|${g.key}` }));
    return {
      id, title, groups,
      names: groups.length,
      copies: groups.reduce((n, g) => n + g.dup, 0),
      hint: groups.length ? "" : all.length && q ? `Ninguna skill coincide con «${q}»` : hint(),
    };
  };
  const isProject = (e) => e.source === PROJECT_SOURCE;
  return [
    make("global", "Globales", entries.filter((e) => !isProject(e)), () => "No hay skills globales en las fuentes activas"),
    make("project", project ? `Proyecto · ${project}` : "Proyecto", entries.filter(isProject), () =>
      opts.projectOn === false ? "Fuente oculta: activa el chip Proyecto para verla"
        : project ? "Este proyecto no tiene skills propias" : "Sin proyecto: abre una terminal dentro de un proyecto"),
  ];
}
