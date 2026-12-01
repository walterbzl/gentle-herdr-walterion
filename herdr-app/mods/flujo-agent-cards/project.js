// project.js: ONE rule for "which project is the person in" (flujo-agentes S24, contract C30). Pure: no host
// imports; the file system is injected (`io`), so node tests it (flujo/tests/project/). The SAME file lives in
// every mod that needs a project (es-servers, flujo-api, flujo-sql, flujo-logs, es-inspector, flujo-skills,
// es-tabs); flujo/tests/project/copies.test.mjs asserts the copies are byte-identical.
//
// The rule (a Herdr space's own `folder` is NEVER used: it does not follow the space's name):
//   1. A tool tab (a pane of the mods flujo-api / flujo-sql / flujo-logs): the root the tab was opened with. From
//      outside the mod it is read from the registry flujo/tabs.json {tabId: root} (written by those mods), else
//      from the tab name `API|SQL|Logs · <leaf>` matched against KNOWN roots only.
//   2. A terminal tab: start from the FOCUSED terminal pane's cwd (else the tab's first terminal pane), and look
//      at its folders up to home (exclusive):
//        a. a known root (flujo/sesiones/*.json roots, `flujo.root` of live flujo servers) containing the cwd;
//        b. else the OUTERMOST folder below home that carries a project marker (.git dir or file, .bare, .agents,
//           odd, REGLAS_AGENTES.md, CLAUDE.md, AGENTS.md), skipping a CONTAINER (a folder with no repo marker
//           whose children include two or more repos: it only groups projects);
//           A WORKTREE GROUP (T23 / S23): when that folder is a repo whose parent holds two or more repos that are ALL named like a
//           branch (main, master, develop, dev, desarrollo, QA, staging, prod ...), the parent is the project and the folder is just
//           its worktree (`Proyecto\main`, `Proyecto\QA`): a session in `ProyectoAlfa\main` belongs to ProyectoAlfa, not to «main». A plain repo
//           called main (alone, or next to repos not named like a branch) stays the project; a `.bare` layout is already the parent;
//        c. else the nearest folder with package.json;
//        d. else none (the consumer says `Sin proyecto` and shows no data).
//   Known roots nested inside another known root are dropped first: a flow started from a sub-folder (its registry
//   says `...\Proyecto\proyecto-frontend`) must not make a sub-folder the project.
//
// Project IDENTITY (B-M2): every per-project file or name (flujo/api, flujo/logs, data/notas, flujo/sesiones registry and
// `-externos`, server terminals `<slug>-be|fe`) uses `slugOf(root)` = `<leaf slug>-<hash8>` so two projects with the same
// folder name (`A\main`, `B\main`) never share data. Same algorithm in PowerShell (the `project-identity` block of
// flujo-server.ps1); flujo/tests/project/identity.test.mjs compares both. Files written under the
// old leaf-only name are adopted once by `migrateProjectData` / `adoptLegacy` (further down).

export const NO_PROJECT = "Sin proyecto";
export const TOOL_MODS = { "flujo-api": "API", "flujo-sql": "SQL", "flujo-logs": "Logs" };
export const MARKERS = [".git", ".bare", ".agents", "odd", "REGLAS_AGENTES.md", "CLAUDE.md", "AGENTS.md"];
export const REPO_MARKERS = [".git", ".bare"];
export const TOOL_TAB_NAME = /^(API|SQL|Logs)\s*·\s*(.+)$/i;
const CONTAINER_CHILD_LIMIT = 120;

// ---- paths ---------------------------------------------------------------------------------------------------

// Slashes forward, no trailing slash, lower case: how two folders are compared.
export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
export const inside = (child, root) => {
  const c = normPath(child);
  const r = normPath(root);
  return Boolean(c && r) && (c === r || c.startsWith(`${r}/`));
};
const isDriveRoot = (p) => { const n = normPath(p); return !n || /^[a-z]:$/.test(n); };
const isHome = (p, home) => { const n = normPath(p); return !n || n === normPath(home); };
// A folder can be a project root: not home, not above home, not a drive / filesystem root.
export const usableRoot = (p, home) => {
  const n = normPath(p);
  if (!n || isDriveRoot(p) || n === "/") return false;
  const h = normPath(home);
  return !(h && (n === h || h.startsWith(`${n}/`)));
};
const joinPath = (folder, name) => `${String(folder).replace(/[\\/]+$/, "")}${String(folder).includes("\\") ? "\\" : "/"}${name}`;

// The folders from `cwd` upward that may be a project: below home (exclusive), never a drive root. cwd first.
export function foldersUp(cwd, home) {
  if (!usableRoot(cwd, home)) return [];
  const sep = String(cwd).includes("\\") ? "\\" : "/";
  const parts = String(cwd).replace(/[\\/]+$/, "").split(/[\\/]+/);
  const out = [];
  for (let i = parts.length; i >= 1; i--) {
    const folder = parts.slice(0, i).join(sep);
    if (!usableRoot(folder, home)) break;
    out.push(folder);
  }
  return out;
}

// ---- project identity (B-M2) ---------------------------------------------------------------------------------

// The normalized root every identity is computed from: `/` -> `\`, runs of `\` collapsed (a leading `\\` of a UNC
// path kept), no trailing `\`, ASCII A-Z lower-cased. Non-ASCII characters are kept as they are, so JS and PowerShell
// (which lower-case non-ASCII differently) agree byte for byte.
export function rootKey(root) {
  let s = String(root ?? "").replace(/\//g, "\\");
  const unc = s.startsWith("\\\\");
  s = s.replace(/\\+/g, "\\");
  if (unc) s = `\\${s}`;
  return s.replace(/\\+$/, "").replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

// UTF-8 bytes of a string (written out so it needs no TextEncoder in the host).
function utf8Bytes(str) {
  const out = [];
  for (const ch of String(str)) {
    let c = ch.codePointAt(0);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // a lone surrogate
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

// FNV-1a 32 bit over the UTF-8 bytes of the root key, 8 lower-case hex digits.
export function rootHash(root) {
  let h = 0x811c9dc5;
  for (const b of utf8Bytes(rootKey(root))) h = Math.imul(h ^ b, 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// The readable leaf slug: leaf of the folder, runs of non [a-z0-9] -> "-", trimmed, at most `max` chars (trimmed again),
// `proyecto` when nothing is left.
function leafSlug(root, max) {
  const key = rootKey(root);
  const name = key.split("\\").pop() || key;
  let s = name.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (s.length > max) s = s.slice(0, max).replace(/-+$/g, "");
  return s || "proyecto";
}

// The OLD leaf-only slug (what files were named before B-M2, 24 chars max). Kept for the migration and the logger name.
export const legacySlugOf = (root) => leafSlug(root, 24);

// The identity: `<leaf slug, 20 chars max>-<hash8>`, e.g. `main-150a1e94` for `C:\A\main`. The leaf is cut at 20 so
// the server terminal name `<identity>-be` fits the 32 characters hc allows in a terminal name.
export const slugOf = (root) => `${leafSlug(root, 20)}-${rootHash(root)}`;

// ---- migration of the old leaf-only files (B-M2) ---------------------------------------------------------------
//   io: { exists, readdir, readText, writeText(p, text, expected), mkdirp, unlink, rmdir, isDir } (projectio.js)
// Rules, so data is never lost and never given to another project: on first access for a root, when the new-name
// file/folder is absent and the old leaf-slug one exists, it is adopted (copied to the new name, the original kept as
// `<old>.bak`, the old name removed) only when it belongs to that root: a file that declares a root (registry,
// externos) must declare THIS root; one that does not (api / logs / notas) is adopted only when exactly one known
// project root maps to that old slug. Anything else is left untouched and logged.

const defaultLog = (m) => { try { console.warn(`[project-id] ${m}`); } catch { /* no console */ } };
const sameRoot = (a, b) => Boolean(normPath(a)) && normPath(a) === normPath(b);
const parentOf = (p) => String(p).replace(/[\\/][^\\/]*$/, "");
const slashes = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// Every project root this machine knows: flujo registries, externos entries, flujo/tabs.json, the API / SQL scan
// caches (data/cache/<api|sql>/*.json carry `root`), live flujo terminals' `flujo.root`, plus `extra`. -> string[]
export async function knownProjectRoots({ io, appHome, terms = [], extra = [] }) {
  const base = slashes(appHome);
  const out = [];
  const seen = new Set();
  const add = (r) => { const n = normPath(r); if (typeof r !== "string" || !n || seen.has(n)) return; seen.add(n); out.push(r); };
  const json = async (p) => { try { return JSON.parse(String((await io.readText(p)) ?? "").replace(/^\uFEFF/, "")); } catch { return null; } };
  const names = async (p) => { try { return ((await io.readdir(p)) ?? []).map(String); } catch { return []; } };
  for (const r of extra ?? []) add(r);
  for (const t of terms ?? []) add(t?.labels?.["flujo.root"]);
  for (const f of await names(`${base}/flujo/sesiones`)) {
    if (!/\.json$/i.test(f)) continue;
    const j = await json(`${base}/flujo/sesiones/${f}`);
    if (/-externos\.json$/i.test(f)) { for (const e of Object.values(j && typeof j === "object" ? j : {})) add(e?.root); } else add(j?.root);
  }
  try { for (const r of Object.values(parseTabsMap(await io.readText(`${base}/flujo/tabs.json`)))) add(r); } catch { /* no registry */ }
  for (const kind of ["api", "sql"]) {
    for (const f of await names(`${base}/data/cache/${kind}`)) if (/\.json$/i.test(f)) add((await json(`${base}/data/cache/${kind}/${f}`))?.root);
  }
  return out;
}

// `<path>.bak`, or `.bak-2`, `.bak-3`... when that exists already.
async function freeBak(io, path) {
  let p = `${path}.bak`;
  for (let n = 2; await io.exists(p); n++) p = `${path}.bak-${n}`;
  return p;
}

const inflight = new Map();

// Adopts `legacy` as `target` when allowed. `declaredRoot`: the root the legacy file declares ("" / undefined = none);
// `known`: knownProjectRoots(). `dir`: legacy and target are folders of plain files.
// -> { status: "present"|"none"|"foreign"|"ambiguous"|"skipped"|"adopted"|"error", detail? }
export async function adoptLegacy({ io, root, legacy, target, dir = false, declaredRoot = "", known = [], log = defaultLog }) {
  if (!normPath(root) || !legacy || !target || normPath(legacy) === normPath(target)) return { status: "none" };
  const key = normPath(target);
  if (inflight.has(key)) return inflight.get(key);
  const job = (async () => {
    try {
      if (await io.exists(target)) return { status: "present" };
      if (!(await io.exists(legacy))) return { status: "none" };
      if (normPath(declaredRoot)) {
        if (!sameRoot(declaredRoot, root)) { log(`${legacy} belongs to ${declaredRoot}, not to ${root}: left as it is`); return { status: "foreign" }; }
      } else {
        const mine = legacySlugOf(root);
        const cands = [];
        for (const r of [root, ...(known ?? [])]) if (legacySlugOf(r) === mine && !cands.some((c) => sameRoot(c, r))) cands.push(r);
        if (cands.length !== 1) { log(`${legacy} could belong to ${cands.length} projects (${cands.join(", ")}): left as it is`); return { status: "ambiguous" }; }
      }
      if (!dir) {
        const text = await io.readText(legacy);
        if (text === null || text === undefined) return { status: "error", detail: "unreadable" };
        await io.mkdirp(parentOf(target));
        await io.writeText(target, text, null);
        if ((await io.readText(target)) !== text) return { status: "error", detail: "copy does not match" };
        await io.writeText(await freeBak(io, legacy), text, null);
        await io.unlink(legacy);
        return { status: "adopted" };
      }
      const names = ((await io.readdir(legacy)) ?? []).map(String);
      for (const n of names) if (await io.isDir(`${legacy}/${n}`)) { log(`${legacy} has a sub-folder (${n}): left as it is`); return { status: "skipped" }; }
      const texts = [];
      for (const n of names) {
        const text = await io.readText(`${legacy}/${n}`);
        if (text === null || text === undefined) return { status: "error", detail: `${n} unreadable` };
        texts.push([n, text]);
      }
      await io.mkdirp(target);
      for (const [n, text] of texts) {
        await io.writeText(`${target}/${n}`, text, null);
        if ((await io.readText(`${target}/${n}`)) !== text) return { status: "error", detail: `${n}: copy does not match` };
      }
      const bak = await freeBak(io, legacy);
      await io.mkdirp(bak);
      for (const [n, text] of texts) await io.writeText(`${bak}/${n}`, text, null);
      for (const n of names) await io.unlink(`${legacy}/${n}`);
      await io.rmdir(legacy);
      return { status: "adopted" };
    } catch (e) {
      return { status: "error", detail: String(e?.message ?? e) };
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

const AREAS = {
  api: { sub: "flujo/api", ext: ".json", dir: false },
  logs: { sub: "flujo/logs", ext: ".json", dir: false },
  notas: { sub: "data/notas", ext: "", dir: true },
};

// First access of a project's data in `area` ("api" | "logs" | "notas"): adopts the old leaf-slug file/folder when it
// is this root's (see the rules above). Never throws. -> the adoptLegacy answer.
export async function migrateProjectData({ io, appHome, root, area, terms = [], log = defaultLog }) {
  try {
    const a = AREAS[area];
    if (!a || !normPath(root)) return { status: "none" };
    const base = `${slashes(appHome)}/${a.sub}`;
    const legacy = `${base}/${legacySlugOf(root)}${a.ext}`;
    const target = `${base}/${slugOf(root)}${a.ext}`;
    if ((await io.exists(target)) || !(await io.exists(legacy))) return { status: (await io.exists(target)) ? "present" : "none" };
    const known = await knownProjectRoots({ io, appHome, terms, extra: [root] });
    const r = await adoptLegacy({ io, root, legacy, target, dir: a.dir, known, log });
    if (r.status === "error") log(`could not adopt ${legacy}: ${r.detail}`);
    return r;
  } catch (e) {
    return { status: "error", detail: String(e?.message ?? e) };
  }
}

// ---- known roots ---------------------------------------------------------------------------------------------

const roleOf = (t) => {
  const r = String(t?.labels?.["flujo.role"] ?? "").toUpperCase();
  return r === "BE" || r === "FE" ? r : null;
};

// The roots of the flujo registries (`flujo/sesiones/*.json`: objects with `root`, or plain strings) and of the LIVE
// flujo servers (`flujo.root` label), unusable ones left out, without repeats. -> string[]
export function flowRoots({ sessions = [], terms = [], home = "" }) {
  const out = [];
  const seen = new Set();
  const add = (root) => {
    const r = typeof root === "string" ? root : root?.root;
    const n = normPath(r);
    if (!n || seen.has(n) || !usableRoot(r, home)) return;
    seen.add(n);
    out.push(String(r));
  };
  for (const s of sessions) add(s);
  for (const t of terms) if (roleOf(t) && t.state === "live") add(t.labels?.["flujo.root"]);
  return out;
}

// Drops every root that lies inside another one of the list (a sub-folder is never its own project).
export function outermostRoots(roots) {
  const list = (roots ?? []).filter((r) => normPath(r));
  return list.filter((r, i) => !list.some((o, j) => j !== i && normPath(o) !== normPath(r) && inside(r, o)));
}

// The known root that contains `cwd`: the deepest one among the (outermost-only) known roots; "" when none.
export function knownRootFor(cwd, roots, home) {
  let best = "";
  for (const r of outermostRoots((roots ?? []).filter((x) => usableRoot(x, home)))) {
    if (!inside(cwd, r)) continue;
    if (!best || normPath(r).length > normPath(best).length) best = String(r);
  }
  return best;
}

// ---- tool tabs and the registry flujo/tabs.json ---------------------------------------------------------------

// Text -> { tabId: root }; {} for anything unreadable. A UTF-8 BOM is ignored.
export function parseTabsMap(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return {}; }
  const src = j && typeof j === "object" && !Array.isArray(j) ? (j.tabs && typeof j.tabs === "object" ? j.tabs : j) : {};
  const out = {};
  for (const [id, root] of Object.entries(src)) if (typeof root === "string" && root.trim() && id) out[id] = root;
  return out;
}

export const tabsMapText = (map) => `${JSON.stringify(map, null, 2)}\n`;

// The map with `tabId -> root` set and the entries of tabs that no longer exist dropped (`liveTabIds`: every tab id
// of every space). -> { map, changed }
export function nextTabsMap(map, { tabId, root, liveTabIds }) {
  const live = new Set(liveTabIds ?? []);
  const out = {};
  for (const [id, r] of Object.entries(map ?? {})) if (live.has(id)) out[id] = r;
  if (tabId && root && live.has(tabId)) out[tabId] = String(root);
  const changed = JSON.stringify(out) !== JSON.stringify(map ?? {});
  return { map: out, changed };
}

// The tool mod pane of a tab, or null: { mod, prefix }.
export function toolPaneOf(tabId, panes) {
  const p = (panes ?? []).find((x) => x.tab === tabId && x.mod && TOOL_MODS[x.mod]);
  return p ? { mod: p.mod, prefix: TOOL_MODS[p.mod], pane: p } : null;
}

// Tab `API · X`: the ONE known root whose folder is called X (none, or more than one with that name: ""). Only known
// roots count: a name is never turned into a folder by looking around.
export function rootFromTabName(name, knownRoots) {
  const m = TOOL_TAB_NAME.exec(String(name ?? "").trim());
  if (!m) return "";
  const want = m[2].trim().toLowerCase();
  const hits = [];
  for (const r of knownRoots ?? []) if (leaf(r).toLowerCase() === want && !hits.some((h) => normPath(h) === normPath(r))) hits.push(String(r));
  return hits.length === 1 ? hits[0] : "";
}

// C30 (1): the root of a tool tab. `propsRoot` (the tab's own mod passes the root it was opened with) wins, then the
// registry entry of the tab, then the tab name against known roots. -> { root, source } | { root: "", source: "none" }
export function toolRoot({ tab, propsRoot, tabsMap, known, home }) {
  if (normPath(propsRoot) && usableRoot(propsRoot, home)) return { root: String(propsRoot), source: "tool" };
  const reg = tabsMap?.[tab?.id];
  if (reg && usableRoot(reg, home)) return { root: String(reg), source: "tool" };
  const named = rootFromTabName(tab?.name, known);
  if (named && usableRoot(named, home)) return { root: named, source: "tool-name" };
  return { root: "", source: "none" };
}

// ---- terminal tabs --------------------------------------------------------------------------------------------

// The cwd C30 starts from: the focused terminal pane of the tab, else its first terminal pane. "" when the tab has none.
export function startCwd(tabId, panes) {
  const mine = (panes ?? []).filter((p) => p.tab === tabId && p.terminal !== null && p.terminal !== undefined);
  const pane = mine.find((p) => p.focused) ?? mine[0];
  return pane?.cwd ? String(pane.cwd) : "";
}

// Remembers `exists` answers for ttl ms (a probe is cheap, but a render may ask hundreds of times). `memo`: a Map.
function probe(io, memo, now, ttl) {
  return async (path) => {
    const key = `e:${normPath(path)}`;
    const hit = memo?.get(key);
    if (hit && now() - hit.at < ttl) return hit.v;
    let v = false;
    try { v = Boolean(await io.exists(path)); } catch { v = false; }
    memo?.set(key, { at: now(), v });
    return v;
  };
}

// Is `folder` a container: no repo marker of its own, and two or more child folders that are repos (.git / .bare)?
export async function isContainer(folder, io, has) {
  for (const m of REPO_MARKERS) if (await has(joinPath(folder, m))) return false;
  let names = [];
  try { names = (await io.readdir(folder)) ?? []; } catch { return false; }
  let repos = 0;
  for (const name of names.slice(0, CONTAINER_CHILD_LIMIT)) {
    const n = String(name);
    if (n === ".git" || n === "node_modules" || n === ".bare") continue;
    for (const m of REPO_MARKERS) {
      if (await has(joinPath(joinPath(folder, n), m))) { repos++; break; }
    }
    if (repos >= 2) return true;
  }
  return false;
}

// T23 (S23): the leaves a worktree / branch folder is called (what a `git worktree add <branch>` or a clone per environment gets).
export const BRANCH_LEAF = /^(?:main|master|trunk|develop|development|dev|desarrollo|qa|test|testing|staging|stage|uat|preprod|prod|production|produccion|release|hotfix)$/i;

const isRepoAt = async (folder, has) => { for (const m of REPO_MARKERS) if (await has(joinPath(folder, m))) return true; return false; };

// Is `folder` a worktree group: no repo marker of its own, two or more child repos, every one of them named like a branch?
export async function isWorktreeGroup(folder, io, has) {
  if (await isRepoAt(folder, has)) return false;
  let names = [];
  try { names = (await io.readdir(folder)) ?? []; } catch { return false; }
  let repos = 0;
  for (const name of names.slice(0, CONTAINER_CHILD_LIMIT)) {
    const n = String(name);
    if (n === ".git" || n === "node_modules" || n === ".bare") continue;
    if (!(await isRepoAt(joinPath(folder, n), has))) continue;
    if (!BRANCH_LEAF.test(n)) return false;
    repos++;
  }
  return repos >= 2;
}

// The project folder when the repo `repo` is a worktree of a group (its parent, below home), else "".
export async function worktreeGroupOf(repo, home, io, has) {
  const parent = parentOf(repo);
  if (!parent || !usableRoot(parent, home) || sameRoot(parent, repo)) return "";
  if (!(await isRepoAt(repo, has))) return "";
  return (await isWorktreeGroup(parent, io, has)) ? parent : "";
}

// C30 (2): the project root of a terminal cwd. -> { root, source: "known"|"marker"|"worktree"|"package"|"none" }
export async function projectOfCwd({ cwd, home, known = [], io, memo = new Map(), now = Date.now, ttl = 20000 }) {
  const chain = foldersUp(cwd, home); // cwd first
  if (!chain.length) return { root: "", source: "none" };
  const k = knownRootFor(cwd, known, home);
  if (k) return { root: k, source: "known" };
  const has = probe(io, memo, now, ttl);
  for (const folder of [...chain].reverse()) { // outermost first
    let marked = false;
    for (const m of MARKERS) if (await has(joinPath(folder, m))) { marked = true; break; }
    if (!marked) continue;
    if (await isContainer(folder, io, has)) continue;
    const group = await worktreeGroupOf(folder, home, io, has);
    return group ? { root: group, source: "worktree" } : { root: folder, source: "marker" };
  }
  if (await isWorktreeGroup(chain[0], io, has)) return { root: chain[0], source: "worktree" }; // the project folder itself
  for (const folder of chain) if (await has(joinPath(folder, "package.json"))) return { root: folder, source: "package" };
  return { root: "", source: "none" };
}

// ---- the whole rule for the active tab --------------------------------------------------------------------------

export const noProject = (extra = {}) => ({ root: "", project: "", source: "none", cwd: "", ...extra });
const done = (root, source, cwd) => ({ root: String(root), project: leaf(root), source, cwd: String(cwd ?? "") });

// The project of one tab. `tab`: its TabInfo; `panes`: panes(); `tabsMap`: flujo/tabs.json; `known`: flowRoots(...).
// `propsRoot`: only a tool mod looking at its own tab passes it.
export async function resolveTab({ tab, panes, home, tabsMap = {}, known = [], propsRoot = "", io, memo, now, ttl }) {
  if (!tab) return noProject();
  if (toolPaneOf(tab.id, panes)) {
    const t = toolRoot({ tab, propsRoot, tabsMap, known: [...known, ...Object.values(tabsMap)], home });
    return t.root ? done(t.root, t.source, "") : noProject();
  }
  const cwd = startCwd(tab.id, panes);
  if (!cwd) return noProject();
  const r = await projectOfCwd({ cwd, home, known, io, memo, now, ttl });
  return r.root ? done(r.root, r.source, cwd) : noProject({ cwd });
}

// ---- the watcher: the synchronous face the views use ------------------------------------------------------------
// Views render synchronously but probing folders is async. `get(snap, notify)` answers at once from a cache keyed by
// what the rule depends on (the active tab, its start cwd, the known flow roots, the registry) and refreshes it in
// the background; when the answer changes it calls `notify()` so the view redraws. A key never seen answers
// { pending: true, root: "" } (consumers show no data, not another project's).
//   io: { exists(p), readdir(p) -> names, readText(p) -> string|null, writeText(p, text, expected) }
export class ProjectWatcher {
  constructor({ io, appHome, home, now = () => Date.now(), ttl = 4000 }) {
    this.io = io;
    this.dir = `${String(appHome).replace(/\\/g, "/").replace(/\/+$/, "")}/flujo`;
    this.home = String(home ?? "");
    this.now = now;
    this.ttl = ttl;
    this.cache = new Map(); // key -> { at, result }
    this.memo = new Map(); // folder probes
    this.reg = null; // { at, sessions, tabsMap }
    this.flying = new Set();
    this.wrote = new Map(); // tabId -> { root, at }
  }

  // The active space's active tab.
  static activeTab(spaces) {
    const space = (spaces ?? []).find((s) => s.active);
    return { space, tab: space?.tabs?.find((t) => t.active) ?? null };
  }

  async registries() {
    if (this.reg && this.now() - this.reg.at < this.ttl) return this.reg;
    const sessions = [];
    try {
      for (const f of (await this.io.readdir(`${this.dir}/sesiones`)) ?? []) {
        if (!/\.json$/i.test(String(f)) || /-externos\.json$/i.test(String(f))) continue;
        try { const j = JSON.parse(String((await this.io.readText(`${this.dir}/sesiones/${f}`)) ?? "").replace(/^\uFEFF/, "")); if (j?.root) sessions.push(String(j.root)); } catch { /* a broken registry is ignored */ }
      }
    } catch { /* no registries */ }
    let tabsMap = {};
    try { tabsMap = parseTabsMap(await this.io.readText(`${this.dir}/tabs.json`)); } catch { tabsMap = {}; }
    this.reg = { at: this.now(), sessions, tabsMap };
    return this.reg;
  }

  // The inputs the answer depends on, as a string.
  keyOf(snap, home, tab, propsRoot) {
    const known = flowRoots({ terms: snap.terms, home });
    const tool = toolPaneOf(tab?.id, snap.panes);
    return JSON.stringify([tab?.id ?? "", tab?.name ?? "", tool ? tool.mod : "", tool ? "" : startCwd(tab?.id, snap.panes), known, propsRoot ?? ""]);
  }

  // -> { root, project, source, cwd, pending }. `propsRoot`: a tool mod's own root (its own tab only).
  get(snap, notify, { propsRoot = "" } = {}) {
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    const key = this.keyOf(snap, this.home, tab, propsRoot);
    const hit = this.cache.get(key);
    const fresh = hit && this.now() - hit.at < this.ttl;
    if (!fresh && !this.flying.has(key)) {
      this.flying.add(key);
      this.refresh(snap, tab, propsRoot, key).then((changed) => { this.flying.delete(key); if (changed) try { notify?.(); } catch { /* the view is gone */ } }, () => { this.flying.delete(key); });
    }
    return hit ? hit.result : { ...noProject(), pending: true };
  }

  // The answer now (awaited): for commands that act on the current project (open API / SQL / Logs, single instance).
  async resolveNow(snap, { propsRoot = "" } = {}) {
    const { tab } = ProjectWatcher.activeTab(snap.spaces);
    const key = this.keyOf(snap, this.home, tab, propsRoot);
    await this.refresh(snap, tab, propsRoot, key);
    return this.cache.get(key).result;
  }

  async refresh(snap, tab, propsRoot, key) {
    const reg = await this.registries();
    const known = flowRoots({ sessions: reg.sessions, terms: snap.terms, home: this.home });
    const result = await resolveTab({ tab, panes: snap.panes, home: this.home, tabsMap: reg.tabsMap, known, propsRoot, io: this.io, memo: this.memo, now: this.now });
    const before = this.cache.get(key)?.result;
    this.cache.set(key, { at: this.now(), result });
    if (this.cache.size > 60) for (const k of [...this.cache.keys()].slice(0, 20)) this.cache.delete(k);
    return !before || before.root !== result.root;
  }

  // A tool mod records the root of ITS tab in flujo/tabs.json (and drops the entries of tabs that are gone). Only from
  // a render of the mod (it renders only while its tab shows, so the active tab is its own); a tab whose name says
  // another project is another instance's and is left alone. Failures are ignored (the name fallback still works).
  async registerTool(snap, mod, root) {
    try {
      if (!root || !usableRoot(root, this.home)) return false;
      const { tab } = ProjectWatcher.activeTab(snap.spaces);
      if (!tab || !(snap.panes ?? []).some((p) => p.tab === tab.id && p.mod === mod)) return false;
      const m = TOOL_TAB_NAME.exec(String(tab.name ?? "").trim());
      if (m && m[2].trim().toLowerCase() !== leaf(root).toLowerCase()) return false;
      const last = this.wrote.get(tab.id);
      if (last && normPath(last.root) === normPath(root) && this.now() - last.at < 60000) return false;
      const liveTabIds = (snap.spaces ?? []).flatMap((s) => (s.tabs ?? []).map((t) => t.id));
      const file = `${this.dir}/tabs.json`;
      const current = await this.io.readText(file);
      const { map, changed } = nextTabsMap(parseTabsMap(current), { tabId: tab.id, root, liveTabIds });
      this.wrote.set(tab.id, { root: String(root), at: this.now() });
      if (!changed) return false;
      await this.io.writeText(file, tabsMapText(map), current ?? null);
      this.reg = null;
      return true;
    } catch {
      return false;
    }
  }
}
