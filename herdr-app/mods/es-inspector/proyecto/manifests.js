// proyecto/manifests.js (RB-12c / S5 item b): ONE pure scanner of a project's dependency manifests, used by the Stack block
// (stack.js) and by the Dependencias block (proyecto-tab.js). It replaces the package.json-only walk:
//   ecosystems  npm (package.json + package-lock.json / pnpm-lock.yaml / yarn.lock, pnpm catalogs), Python (pyproject.toml,
//               Pipfile, requirements*.txt + poetry.lock / uv.lock / Pipfile.lock), .NET (*.csproj PackageReference, central
//               Directory.Packages.props), Java (pom.xml, build.gradle[.kts] basic), Go (go.mod + go.sum), PHP (composer.json +
//               composer.lock)
//   layout      depth 5; `main/` (worktree layout) and `.worktrees/<name>/` (each scanned with its own depth budget); every
//               manifest is labelled with its tree: "" | "main" | "wt:<name>"
//   skipping    node_modules / __pycache__ / respaldos always, dot folders never listed; build-output folders (dist, build, out,
//               bin, obj, target, vendor, venv, env, tmp, temp, logs, ...) only AT THEIR ROLE: next to the manifest that
//               produces them, so a real package that happens to live in `tools/bin` or `libs/build` is found; a folder with a
//               pyvenv.cfg is a virtualenv
//   versions    the INSTALLED version comes from the lockfile of the nearest folder that has one (npm / pnpm / yarn / poetry / uv /
//               go.sum / composer), or from an exact pin in the manifest; node_modules is never listed or read
//   workspaces  "local" (not a registry package) is decided per workspace: `workspace:` / `file:` / `link:` / `portal:` specs,
//               or a member of the SAME workspace (package.json `workspaces`, pnpm-workspace.yaml) whose version fits
//   cache       scanManifests(root, io, { cache }): the walk is kept with an mtime fingerprint (every listed folder and every read
//               file); a later call whose stats are all unchanged lists and reads nothing
// Pure: no host module is imported (node tests run it). The file system is `io` = { list(path) -> [{ name, dir }],
// readText(path) -> string|null, stat?(path) -> { mtimeMs }|null }. Read-only; it never lists a dot folder or opens a dotfile,
// so no secrets file is ever read.

import { depsOf, compareVersions, satisfies } from "./deps.js";

export const MAX_DEPTH = 5;
export const MAX_MANIFESTS = 120;
export const MAX_TEXT = 200000; // a manifest
export const MAX_LOCK = 20_000_000; // a lockfile
export const ECOSYSTEMS = ["npm", "python", "dotnet", "java", "go", "php"];
export const ECO_LABEL = { npm: "npm", python: "Python", dotnet: ".NET", java: "Java", go: "Go", php: "PHP" };

const clean = (v) => String(v ?? "").trim();
const join = (a, b) => (a ? `${a}/${b}` : b);
const unq = (s) => String(s ?? "").trim().replace(/^["']|["']$/g, "");

// ---------- which files matter ----------

const MANIFEST_FILE = /^(package\.json|pyproject\.toml|Pipfile|requirements[\w.-]*\.txt|pom\.xml|build\.gradle(\.kts)?|go\.mod|composer\.json)$|\.csproj$/i;
const LOCK_FILE = {
  npm: /^(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/,
  python: /^(poetry\.lock|uv\.lock|Pipfile\.lock)$/,
  go: /^go\.sum$/,
  php: /^composer\.lock$/,
};
const AUX_FILE = /^(pnpm-workspace\.yaml|Directory\.Packages\.props)$/;
const ecoOfFile = (name, dir) => {
  if (/^package\.json$/.test(name)) return "npm";
  if (/^(pyproject\.toml|Pipfile)$/i.test(name) || /^requirements[\w.-]*\.txt$/i.test(name) || (/\.txt$/i.test(name) && /(^|\/)requirements$/.test(dir))) return "python";
  if (/\.csproj$/i.test(name)) return "dotnet";
  if (/^(pom\.xml|build\.gradle(\.kts)?)$/.test(name)) return "java";
  if (name === "go.mod") return "go";
  if (name === "composer.json") return "php";
  return null;
};

// Folders that are build output / environments, and the sibling files that make them so. Anywhere else they are ordinary
// folders (a package named `bin`, `env`, `build`, `vendor`, ... is a real package).
const ALWAYS_SKIP = new Set(["node_modules", "__pycache__", "respaldos"]);
const ANY_MANIFEST = (files) => files.some((f) => MANIFEST_FILE.test(f));
const GENERATED = {
  dist: ANY_MANIFEST, build: ANY_MANIFEST, out: ANY_MANIFEST, coverage: ANY_MANIFEST, "storybook-static": ANY_MANIFEST,
  tmp: ANY_MANIFEST, temp: ANY_MANIFEST, logs: ANY_MANIFEST,
  target: (f) => f.some((n) => /^(pom\.xml|build\.gradle(\.kts)?|Cargo\.toml)$/.test(n)),
  bin: (f) => f.some((n) => /\.(cs|fs|vb)proj$|\.sln$/i.test(n)),
  obj: (f) => f.some((n) => /\.(cs|fs|vb)proj$|\.sln$/i.test(n)),
  vendor: (f) => f.some((n) => /^(composer\.json|go\.mod)$/.test(n)),
  venv: (f) => f.some((n) => /^(pyproject\.toml|Pipfile|requirements[\w.-]*\.txt|setup\.(py|cfg))$/i.test(n)),
  env: (f) => f.some((n) => /^(pyproject\.toml|Pipfile|requirements[\w.-]*\.txt|setup\.(py|cfg))$/i.test(n)),
};
function skipDir(name, files) {
  if (name.startsWith(".")) return true;
  const n = name.toLowerCase();
  if (ALWAYS_SKIP.has(n)) return true;
  const rule = GENERATED[n];
  return rule ? rule(files) : false;
}

// ---------- the walk ----------

function treeOf(dir, wt) {
  if (wt) return { tree: `wt:${wt}`, label: dir.slice(`.worktrees/${wt}`.length).replace(/^\//, "") };
  if (dir === "main" || dir.startsWith("main/")) return { tree: "main", label: dir.slice(5) };
  return { tree: "", label: dir };
}

// One walk root (the project, or `.worktrees/<name>`): breadth first, `maxDepth` folders down. Fills `out`.
async function walk(base, startRel, wt, io, o, out) {
  let level = [startRel];
  for (let depth = 0; depth <= o.maxDepth && level.length; depth++) {
    const next = [];
    const listed = await Promise.all(level.map(async (rel) => {
      try { return [rel, (await io.list(rel ? `${base}/${rel}` : base)) ?? []]; } catch { return [rel, null]; }
    }));
    const reads = [];
    for (const [rel, entries] of listed) {
      if (!entries) continue;
      out.fingerprintPaths.add(rel);
      const names = entries.map((e) => String(e.name));
      if (names.includes("pyvenv.cfg")) continue; // a virtualenv: nothing of ours in there
      out.dirs++;
      const files = entries.filter((e) => !e.dir).map((e) => String(e.name));
      for (const e of [...entries].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
        const name = String(e.name);
        if (e.dir) {
          if (skipDir(name, files)) continue;
          next.push(join(rel, name));
          continue;
        }
        out.files.push({ dir: rel, name });
        const path = join(rel, name);
        const eco = ecoOfFile(name, rel);
        const ctx = { wt, root: startRel };
        if (eco) {
          if (out.manifestCount >= o.maxManifests) { out.truncated = true; continue; }
          out.manifestCount++;
          reads.push(async () => {
            const text = await io.readText(`${base}/${path}`);
            out.fingerprintPaths.add(path);
            if (text == null) return;
            if (name === "package.json") {
              let json = null;
              try { json = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { json = null; }
              if (json && typeof json === "object") out.raw.push({ eco, file: name, dir: rel, json, ...ctx });
            } else {
              const t = String(text).slice(0, MAX_TEXT);
              out.texts[path] = t;
              out.raw.push({ eco, file: name, dir: rel, text: t, ...ctx });
            }
          });
        } else if (AUX_FILE.test(name)) {
          reads.push(async () => {
            const text = await io.readText(`${base}/${path}`);
            out.fingerprintPaths.add(path);
            if (text != null) out.aux.push({ file: name, dir: rel, text: String(text).slice(0, MAX_TEXT), ...ctx });
          });
        } else if (name === "schema.prisma" && /(^|\/)prisma$/.test(rel)) {
          reads.push(async () => { const t = await io.readText(`${base}/${path}`); out.fingerprintPaths.add(path); if (t != null) out.texts[path] = String(t).slice(0, MAX_TEXT); });
        } else {
          const lockEco = Object.keys(LOCK_FILE).find((k) => LOCK_FILE[k].test(name));
          // a lockfile only when a manifest of its family sits in the same folder
          if (lockEco && files.some((f) => ecoOfFile(f, rel) === lockEco)) {
            reads.push(async () => {
              const text = await io.readText(`${base}/${path}`);
              out.fingerprintPaths.add(path);
              if (text == null) return;
              const lock = parseLock(name, String(text).slice(0, MAX_LOCK));
              if (lock) out.locks.push({ dir: rel, file: name, lock, ...ctx });
            });
          }
        }
      }
    }
    await Promise.all(reads.map((f) => f()));
    level = next;
  }
}

export function createScanCache() { return new Map(); }

const POOL = 16;
async function statAll(paths, io) {
  const stamps = new Map();
  let i = 0;
  const list = [...paths];
  const run = async () => {
    for (;;) {
      const k = i++;
      if (k >= list.length) return;
      let s = null;
      try { s = await io.stat(list[k]); } catch { s = null; }
      stamps.set(list[k], s ? s.mtimeMs : null);
    }
  };
  await Promise.all(Array.from({ length: Math.min(POOL, list.length) }, run));
  return stamps;
}

// -> { manifests, packages, files, texts, aux, dirs, truncated, trees, fromCache }
//   manifests: [{ eco, file, dir, tree, label, key, name, deps: [{ name, spec, dev, kind, installed, installedFrom, local }], lock }]
//   packages:  the npm ones with their parsed package.json: [{ dir, name, json, tree, label }]  (what the Stack chips read)
export async function scanManifests(root, io, { maxDepth = MAX_DEPTH, maxManifests = MAX_MANIFESTS, cache } = {}) {
  const base = String(root).replace(/\\/g, "/").replace(/\/+$/, "");
  if (cache && typeof io.stat === "function") {
    const hit = cache.get(base);
    if (hit) {
      const now = await statAll(hit.stamps.keys(), io);
      let same = true;
      for (const [p, m] of hit.stamps) if (now.get(p) == null || now.get(p) !== m) { same = false; break; }
      if (same) return { ...hit.result, fromCache: true };
    }
  }
  const out = { raw: [], aux: [], locks: [], files: [], texts: {}, dirs: 0, truncated: false, manifestCount: 0, fingerprintPaths: new Set() };
  const o = { maxDepth, maxManifests };
  await walk(base, "", null, io, o, out);
  // `.worktrees/<name>/`: each worktree is a project of its own with its own depth budget
  let wts = [];
  try { wts = ((await io.list(`${base}/.worktrees`)) ?? []).filter((e) => e.dir && !String(e.name).startsWith(".")).map((e) => String(e.name)).sort(); out.fingerprintPaths.add(".worktrees"); } catch { wts = []; }
  for (const w of wts) await walk(base, `.worktrees/${w}`, w, io, o, out);
  const result = build(out);
  if (cache && typeof io.stat === "function") {
    const abs = (p) => (p ? `${base}/${p}` : base);
    const stamps = await statAll([...out.fingerprintPaths].map(abs), io);
    if ([...stamps.values()].every((m) => m != null)) cache.set(base, { stamps, result });
  }
  return { ...result, fromCache: false };
}

// ---------- assembling ----------

function build(out) {
  const r = { manifests: [], packages: [], files: out.files, texts: out.texts, aux: out.aux, dirs: out.dirs, truncated: out.truncated };
  const byDirNpm = out.raw.filter((m) => m.eco === "npm");
  const ws = workspacesOf(byDirNpm, out.aux);
  const lockAt = (eco, m) => lockFor(out.locks, eco, m);
  const sortKey = (a, b) => a.dir.split("/").length - b.dir.split("/").length || a.dir.localeCompare(b.dir);

  for (const m of [...byDirNpm].sort(sortKey)) {
    const j = m.json;
    const { tree, label } = treeOf(m.dir, m.wt);
    r.packages.push({ dir: m.dir, name: clean(j.name), json: j, tree, label });
    const locks = lockAt("npm", m);
    const deps = depsOf(j).map((d) => resolveCatalog({ ...d, installed: null, installedFrom: null, local: false }, m, out.aux));
    for (const d of deps) {
      const link = /^(workspace:|file:|link:|portal:)/i.test(d.spec);
      if (link) { d.local = true; d.localWhy = "protocol"; continue; }
      const found = npmInstalled(locks, m, d);
      if (found.version) { d.installed = found.version; d.installedFrom = "lock"; }
      if (found.link) { d.local = true; d.localWhy = "link"; }
    }
    markWorkspaceLocal(deps, m, ws, byDirNpm);
    r.manifests.push({ eco: "npm", file: "package.json", dir: m.dir, tree, label, key: `${m.dir}|package.json`, name: clean(j.name), version: clean(j.version), deps, lock: locks[0]?.file ?? null });
  }

  // Python: every manifest of one folder is one table
  const pyDirs = new Map();
  for (const m of out.raw.filter((x) => x.eco === "python")) { const k = `${m.wt ?? ""}|${m.dir}`; if (!pyDirs.has(k)) pyDirs.set(k, []); pyDirs.get(k).push(m); }
  const pyRank = (f) => (/^pyproject/i.test(f) ? 0 : /^Pipfile/i.test(f) ? 1 : 2);
  for (const group of pyDirs.values()) {
    group.sort((a, b) => pyRank(a.file) - pyRank(b.file) || a.file.localeCompare(b.file));
    const first = group[0];
    const { tree, label } = treeOf(first.dir, first.wt);
    const locks = lockAt("python", first);
    const deps = [];
    const seen = new Set();
    for (const m of group) for (const d of pyDepsOf(m.file, m.text, first.dir)) { const n = normPy(d.name); if (seen.has(n)) continue; seen.add(n); deps.push({ ...d, installed: null, installedFrom: null }); }
    for (const d of deps) {
      const hit = pyLock(locks, d.name);
      if (hit) { d.installed = hit; d.installedFrom = "lock"; } else { const pin = /^===?\s*([\w.+!-]+)$/.exec(d.spec); if (pin) { d.installed = pin[1]; d.installedFrom = "manifest"; } }
    }
    r.manifests.push({ eco: "python", file: group.map((g) => g.file).join("+"), dir: first.dir, tree, label, key: `${first.dir}|python`, name: "", deps, lock: locks[0]?.file ?? null });
  }

  for (const m of out.raw.filter((x) => x.eco === "dotnet" || x.eco === "java" || x.eco === "go" || x.eco === "php")) {
    const { tree, label } = treeOf(m.dir, m.wt);
    let deps = [];
    const locks = lockAt(m.eco, m);
    if (m.eco === "dotnet") deps = dotnetDepsOf(m.text, centralVersions(out.aux, m));
    else if (m.eco === "java") deps = /^pom\.xml$/.test(m.file) ? pomDepsOf(m.text) : gradleDepsOf(m.text);
    else if (m.eco === "go") deps = goDepsOf(m.text);
    else deps = composerDepsOf(m.text);
    for (const d of deps) {
      d.installed = d.installed ?? null;
      d.installedFrom = d.installedFrom ?? null;
      if (m.eco === "go") { const hit = locks.map((l) => l.lock.versions?.get(d.name)).find(Boolean); if (hit && (!d.installed || compareVersions(hit, d.installed) > 0)) { d.installed = hit; d.installedFrom = "lock"; } }
      else if (m.eco === "php") { const hit = locks.map((l) => l.lock.versions?.get(d.name)).find(Boolean); if (hit) { d.installed = hit; d.installedFrom = "lock"; } }
      else if (!d.installed && d.spec && /^v?\d+(\.\d+){1,3}([-.][\w.+-]+)?$/.test(d.spec)) { d.installed = d.spec; d.installedFrom = "manifest"; }
    }
    r.manifests.push({ eco: m.eco, file: m.file, dir: m.dir, tree, label, key: `${m.dir}|${m.file}`, name: "", deps, lock: locks[0]?.file ?? null });
  }

  r.manifests.sort((a, b) => ECOSYSTEMS.indexOf(a.eco) - ECOSYSTEMS.indexOf(b.eco) || sortKey(a, b) || a.file.localeCompare(b.file));
  r.packages.sort(sortKey);
  r.trees = [...new Set(r.manifests.map((m) => m.tree))];
  return r;
}

// { eco: { manifests, deps } } for the ecosystems present.
export function ecosystemCounts(manifests) {
  const out = {};
  for (const m of manifests) {
    const c = (out[m.eco] ??= { manifests: 0, deps: 0 });
    c.manifests++;
    c.deps += m.deps.length;
  }
  return out;
}

// ---------- lockfile lookup ----------

// Locks that apply to a manifest: the ones in its nearest ancestor-or-self folder (inside its own walk root) that has any
// of the family, ordered by what the package.json asks for (packageManager), then pnpm, yarn, npm.
function lockFor(locks, eco, m) {
  const family = locks.filter((l) => (l.wt ?? null) === (m.wt ?? null) && LOCK_FILE[eco].test(l.file));
  if (!family.length) return [];
  const floor = m.root ?? "";
  for (let d = m.dir; ; d = d.includes("/") ? d.slice(0, d.lastIndexOf("/")) : "") {
    if (d.length < floor.length) break;
    const here = family.filter((l) => l.dir === d);
    if (here.length) {
      const pref = (f) => (/^pnpm/.test(f) ? 0 : /^yarn/.test(f) ? 1 : 2);
      const pm = /^([a-z]+)@/.exec(clean(m.json?.packageManager))?.[1];
      const rank = (l) => (pm && l.file.startsWith(pm) ? -1 : pref(l.file));
      return [...here].sort((a, b) => rank(a) - rank(b));
    }
    if (d === floor || d === "") break;
  }
  return [];
}

const relTo = (dir, lockDir) => (lockDir ? dir.slice(lockDir.length).replace(/^\//, "") : dir);

function npmInstalled(locks, m, d) {
  for (const l of locks) {
    const rel = relTo(m.dir, l.dir);
    const lk = l.lock;
    let v = null;
    if (lk.kind === "package-lock") {
      if (rel) v = lk.paths.get(`${rel}/node_modules/${d.name}`) ?? null;
      v = v ?? lk.paths.get(`node_modules/${d.name}`) ?? lk.flat?.get(d.name) ?? null;
    } else if (lk.kind === "pnpm") {
      const e = lk.importers.get(rel || ".")?.get(d.name);
      if (e?.link) return { version: null, link: true };
      v = e?.version ?? null;
    } else if (lk.kind === "yarn") {
      v = lk.bySpec.get(`${d.name}@${d.spec}`) ?? lk.bySpec.get(`${d.name}@npm:${d.spec}`) ?? lk.byName.get(d.name) ?? null;
    }
    if (v) return { version: v, link: false };
  }
  return { version: null, link: false };
}

function pyLock(locks, name) {
  for (const l of locks) { const v = l.lock.versions?.get(normPy(name)); if (v) return v; }
  return null;
}
const normPy = (n) => String(n).toLowerCase().replace(/[-_.]+/g, "-");

// ---------- lockfile parsers ----------

function parseLock(file, text) {
  try {
    if (file === "package-lock.json" || file === "npm-shrinkwrap.json") return parsePackageLock(text);
    if (file === "pnpm-lock.yaml") return parsePnpmLock(text);
    if (file === "yarn.lock") return parseYarnLock(text);
    if (file === "poetry.lock" || file === "uv.lock") return { kind: "toml-lock", versions: parseTomlLock(text) };
    if (file === "Pipfile.lock") return { kind: "pipfile-lock", versions: parsePipfileLock(text) };
    if (file === "go.sum") return { kind: "go-sum", versions: parseGoSum(text) };
    if (file === "composer.lock") return { kind: "composer-lock", versions: parseComposerLock(text) };
  } catch { /* an unreadable lock gives no versions */ }
  return null;
}

export function parsePackageLock(text) {
  const j = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  const paths = new Map();
  for (const [p, v] of Object.entries(j?.packages ?? {})) if (p && v && typeof v.version === "string") paths.set(p, v.version);
  const flat = new Map();
  for (const [n, v] of Object.entries(j?.dependencies ?? {})) if (v && typeof v.version === "string") flat.set(n, v.version);
  return { kind: "package-lock", paths, flat };
}

// A small YAML subset (mappings, scalar lists, quotes, comments): enough for pnpm-lock.yaml and pnpm-workspace.yaml.
// `stopAtTop`: a top-level line matching it ends the parse (the huge `packages:` / `snapshots:` sections are never read).
export function miniYaml(text, { stopAtTop } = {}) {
  const root = {};
  const stack = [{ indent: -1, obj: root, parent: null, key: null }];
  const scalar = (v) => { let s = v.replace(/\s+#.*$/, "").trim(); if (/^["'].*["']$/.test(s)) s = s.slice(1, -1); return s; };
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0 && stopAtTop && stopAtTop.test(line)) break;
    const item = line.startsWith("- ");
    // a list may sit at the same indent as its key (`packages:` / `- a`)
    const sameIndentList = (t) => item && indent === t.indent && t.parent && (Array.isArray(t.obj) || Object.keys(t.obj).length === 0);
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent && !sameIndentList(stack[stack.length - 1])) stack.pop();
    const top = stack[stack.length - 1];
    if (item) {
      if (!Array.isArray(top.obj)) {
        if (!top.parent || Object.keys(top.obj).length) continue;
        top.obj = []; top.parent[top.key] = top.obj;
      }
      top.obj.push(scalar(line.slice(2)));
      continue;
    }
    if (Array.isArray(top.obj)) continue;
    let key;
    let rest;
    if (line[0] === '"' || line[0] === "'") {
      const end = line.indexOf(line[0], 1);
      if (end < 0) continue;
      key = line.slice(1, end);
      rest = line.slice(end + 1);
      if (!rest.startsWith(":")) continue;
      rest = rest.slice(1);
    } else {
      const m = /^(.*?):(?:\s+|$)(.*)$/.exec(line);
      if (!m) continue;
      key = m[1]; rest = m[2];
    }
    const value = scalar(rest);
    if (value === "" ) { const child = {}; top.obj[key] = child; stack.push({ indent, obj: child, parent: top.obj, key }); }
    else top.obj[key] = value;
  }
  return root;
}

const pnpmVersion = (v) => {
  const s = String(v ?? "").trim();
  if (!s) return { version: null, link: false };
  if (/^(link|file|workspace|portal):/i.test(s)) return { version: null, link: true };
  return { version: s.replace(/\(.*$/, "").replace(/_.*$/, "").replace(/^\//, "").replace(/^[^@]*@(?=\d)/, ""), link: false };
};

export function parsePnpmLock(text) {
  const y = miniYaml(text, { stopAtTop: /^(packages|snapshots):/ });
  const importers = new Map();
  const readImporter = (obj) => {
    const out = new Map();
    for (const sec of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const s = obj?.[sec];
      if (!s || typeof s !== "object") continue;
      for (const [n, v] of Object.entries(s)) {
        const raw = typeof v === "string" ? v : v?.version;
        out.set(n, pnpmVersion(raw));
      }
    }
    return out;
  };
  if (y.importers && typeof y.importers === "object") for (const [k, v] of Object.entries(y.importers)) importers.set(k, readImporter(v));
  else importers.set(".", readImporter(y));
  return { kind: "pnpm", importers };
}

export function parseYarnLock(text) {
  const bySpec = new Map();
  const byName = new Map();
  let keys = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!/^\s/.test(line) && line.trimEnd().endsWith(":")) {
      keys = line.trimEnd().slice(0, -1).split(",").map((k) => unq(k)).filter(Boolean);
      continue;
    }
    const m = keys && /^\s+version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (!m) continue;
    for (const key of keys) {
      const i = key.lastIndexOf("@");
      if (i <= 0) continue;
      const name = key.slice(0, i);
      const spec = key.slice(i + 1);
      bySpec.set(`${name}@${spec}`, m[1]);
      if (spec.startsWith("npm:")) bySpec.set(`${name}@${spec.slice(4)}`, m[1]);
      const cur = byName.get(name);
      if (!cur || compareVersions(m[1], cur) > 0) byName.set(name, m[1]);
    }
    keys = null;
  }
  return { kind: "yarn", bySpec, byName };
}

// poetry.lock and uv.lock: `[[package]]` blocks with `name = "x"` / `version = "y"`.
function parseTomlLock(text) {
  const versions = new Map();
  let name = null;
  let version = null;
  const flush = () => { if (name && version) versions.set(normPy(name), version); name = null; version = null; };
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*\[\[package\]\]/.test(line)) { flush(); continue; }
    if (/^\s*\[/.test(line)) { flush(); continue; }
    const n = /^name\s*=\s*"([^"]+)"/.exec(line);
    if (n) name = n[1];
    const v = /^version\s*=\s*"([^"]+)"/.exec(line);
    if (v && name) version = v[1];
  }
  flush();
  return versions;
}

function parsePipfileLock(text) {
  const j = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  const versions = new Map();
  for (const sec of ["default", "develop"]) for (const [n, v] of Object.entries(j?.[sec] ?? {})) if (typeof v?.version === "string") versions.set(normPy(n), v.version.replace(/^==/, ""));
  return versions;
}

// go.sum: the highest version of each module it mentions (a `/go.mod` line counts).
function parseGoSum(text) {
  const versions = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(\S+)\s+(v\S+?)(?:\/go\.mod)?\s+h1:/.exec(line);
    if (!m) continue;
    const cur = versions.get(m[1]);
    if (!cur || compareVersions(m[2], cur) > 0) versions.set(m[1], m[2]);
  }
  return versions;
}

function parseComposerLock(text) {
  const j = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  const versions = new Map();
  for (const sec of ["packages", "packages-dev"]) for (const p of j?.[sec] ?? []) if (p?.name && typeof p.version === "string") versions.set(p.name, p.version.replace(/^v(?=\d)/, ""));
  return versions;
}

// ---------- workspaces and catalogs (npm) ----------

export function parseWorkspaceYaml(text) {
  const y = miniYaml(text);
  const catalog = y.catalog && typeof y.catalog === "object" ? y.catalog : {};
  const catalogs = y.catalogs && typeof y.catalogs === "object" ? y.catalogs : {};
  return { packages: Array.isArray(y.packages) ? y.packages : [], catalog, catalogs };
}

// glob subset used by workspaces: `a/*`, `a/**`, `a/b`, `**/x`, negation with a leading `!`.
function globRe(g) {
  const s = String(g).replace(/^\.\//, "").replace(/\/+$/, "");
  const re = s.split("/").map((seg) => (seg === "**" ? ".*" : seg.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))).join("/");
  return new RegExp(`^${re}$`);
}
const inGlobs = (rel, globs) => {
  let ok = false;
  for (const g of globs) {
    if (typeof g !== "string") continue;
    if (g.startsWith("!")) { if (globRe(g.slice(1)).test(rel)) ok = false; } else if (globRe(g).test(rel)) ok = true;
  }
  return ok;
};

// -> [{ dir, wt, globs, members: Set(dir) }] the workspace roots: package.json `workspaces`, or a pnpm-workspace.yaml next to one.
function workspacesOf(pkgs, aux) {
  const out = [];
  for (const p of pkgs) {
    let globs = Array.isArray(p.json.workspaces) ? p.json.workspaces : p.json.workspaces?.packages;
    const y = aux.find((a) => a.file === "pnpm-workspace.yaml" && a.dir === p.dir && (a.wt ?? null) === (p.wt ?? null));
    if (y) globs = [...(Array.isArray(globs) ? globs : []), ...parseWorkspaceYaml(y.text).packages];
    if (!Array.isArray(globs) || !globs.length) continue;
    const members = pkgs.filter((q) => (q.wt ?? null) === (p.wt ?? null) && q !== p && (p.dir === "" || q.dir.startsWith(`${p.dir}/`)) && inGlobs(relTo(q.dir, p.dir), globs));
    out.push({ dir: p.dir, wt: p.wt ?? null, root: p, members });
  }
  return out;
}

// A dependency is local when its spec is a link protocol (already set by the caller) or when it names a member of the
// workspace this package belongs to, and the member's version fits (or the spec is a wildcard).
function markWorkspaceLocal(deps, m, workspaces, pkgs) {
  const mine = workspaces.filter((w) => (w.wt ?? null) === (m.wt ?? null) && (w.root === m || w.members.includes(m))).sort((a, b) => b.dir.length - a.dir.length)[0];
  if (!mine) return;
  const byName = new Map(mine.members.map((q) => [clean(q.json.name), q]));
  for (const d of deps) {
    if (d.local) continue;
    const member = byName.get(d.name);
    if (!member || member === m) continue;
    const v = clean(member.json.version);
    if (/^(\*|x|latest|)$/i.test(d.spec.trim()) || (v && satisfies(v, d.spec)) || !v) { d.local = true; d.localWhy = "workspace"; }
  }
}

function resolveCatalog(d, m, aux) {
  const mm = /^catalog:(.*)$/.exec(d.spec);
  if (!mm) return d;
  const ref = mm[1].trim() || "default";
  // the nearest pnpm-workspace.yaml above (or in) the package's folder, in the same worktree
  const yamls = aux.filter((a) => a.file === "pnpm-workspace.yaml" && (a.wt ?? null) === (m.wt ?? null) && (a.dir === "" || m.dir === a.dir || m.dir.startsWith(`${a.dir}/`))).sort((a, b) => b.dir.length - a.dir.length);
  for (const y of yamls) {
    const c = parseWorkspaceYaml(y.text);
    const table = ref === "default" ? { ...c.catalog, ...(c.catalogs.default ?? {}) } : c.catalogs[ref];
    const spec = table?.[d.name];
    if (typeof spec === "string" && spec) return { ...d, spec, catalog: ref };
  }
  return d;
}

// ---------- Python ----------

const PEP508 = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(@\s*\S+|[^;@#]*)?(?:;.*)?$/;
function pyReq(text, dev) {
  const s = String(text).trim();
  if (!s || /^(-|git\+|https?:|\.|\/)/.test(s)) return null;
  const m = PEP508.exec(s);
  if (!m) return null;
  const rest = clean(m[2]);
  if (rest.startsWith("@")) return { name: m[1], spec: rest.slice(1).trim(), dev, kind: "dependencies", local: true, localWhy: "url" };
  return { name: m[1], spec: rest.replace(/\s+/g, "") || "*", dev, kind: "dependencies", local: false };
}

// Every quoted string inside a (possibly multi-line) TOML array that starts at `lines[i]`; -> [strings, next index].
function tomlArray(lines, i) {
  let text = lines[i].slice(lines[i].indexOf("[") );
  let depth = 0;
  const count = (t) => { for (const ch of t.replace(/"[^"]*"|'[^']*'/g, "")) { if (ch === "[") depth++; else if (ch === "]") depth--; } };
  count(text);
  while (depth > 0 && i + 1 < lines.length) { i++; text += `\n${lines[i]}`; count(lines[i]); }
  return [[...text.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]), i];
}

const DEV_GROUP = /dev|test|lint|doc|type|check|bench/i;
function pyprojectDeps(text) {
  const out = [];
  const lines = String(text).split(/\r?\n/);
  let section = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+#.*$/, "");
    const h = /^\s*\[+([^\]]+)\]+\s*$/.exec(line);
    if (h) { section = h[1].trim(); continue; }
    const kv = /^\s*("[^"]+"|'[^']+'|[\w.-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = unq(kv[1]);
    if (section === "project" && key === "dependencies") { const [arr, j] = tomlArray(lines, i); i = j; for (const r of arr) { const d = pyReq(r, false); if (d) out.push(d); } continue; }
    if (section === "project.optional-dependencies") { const [arr, j] = tomlArray(lines, i); i = j; for (const r of arr) { const d = pyReq(r, DEV_GROUP.test(key)); if (d) out.push({ ...d, kind: "optional-dependencies" }); } continue; }
    if (section === "dependency-groups") { const [arr, j] = tomlArray(lines, i); i = j; for (const r of arr) { const d = typeof r === "string" ? pyReq(r, true) : null; if (d) out.push({ ...d, kind: "dependency-groups" }); } continue; }
    const poetry = /^tool\.poetry\.((?:group\.[^.]+\.)?(?:dev-)?dependencies)$/.exec(section);
    if (poetry) {
      if (key === "python") continue;
      const dev = /dev|group\./.test(poetry[1]) && !/^group\.(main)\./.test(poetry[1]);
      let spec = unq(kv[2].trim());
      let local = false;
      if (kv[2].trim().startsWith("{")) { spec = /version\s*=\s*["']([^"']+)["']/.exec(kv[2])?.[1] ?? "*"; local = /\b(path|git|url)\s*=/.test(kv[2]) && !/version\s*=/.test(kv[2]); }
      out.push({ name: key, spec: spec.replace(/\s+/g, "") || "*", dev, kind: "poetry", local });
    }
    if (section === "packages" || section === "dev-packages") continue;
  }
  return out;
}

function pipfileDeps(text) {
  const out = [];
  let section = "";
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    const h = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (h) { section = h[1].trim(); continue; }
    if (section !== "packages" && section !== "dev-packages") continue;
    const kv = /^\s*("[^"]+"|'[^']+'|[\w.-]+)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    let spec = unq(kv[2].trim());
    if (kv[2].trim().startsWith("{")) spec = /version\s*=\s*["']([^"']+)["']/.exec(kv[2])?.[1] ?? "*";
    out.push({ name: unq(kv[1]), spec: spec.replace(/\s+/g, "") || "*", dev: section === "dev-packages", kind: "Pipfile", local: false });
  }
  return out;
}

function requirementsDeps(text, file, dir) {
  const dev = /dev|test|lint|doc|type/i.test(file) || /(^|\/)requirements$/.test(dir) && DEV_GROUP.test(file);
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const d = pyReq(line, dev);
    if (d) out.push({ ...d, kind: "requirements" });
  }
  return out;
}

function pyDepsOf(file, text, dir) {
  if (/^pyproject\.toml$/i.test(file)) return pyprojectDeps(text);
  if (/^Pipfile$/i.test(file)) return pipfileDeps(text);
  return requirementsDeps(text, file, dir);
}

// ---------- .NET ----------

function centralVersions(aux, m) {
  const out = new Map();
  const files = aux.filter((a) => a.file === "Directory.Packages.props" && (a.wt ?? null) === (m.wt ?? null) && (a.dir === "" || m.dir === a.dir || m.dir.startsWith(`${a.dir}/`))).sort((a, b) => a.dir.length - b.dir.length);
  for (const f of files) for (const t of f.text.matchAll(/<PackageVersion\b([^>]*)>/gi)) { const at = attrs(t[1]); if (at.Include && at.Version) out.set(at.Include, at.Version); }
  return out;
}
const attrs = (s) => Object.fromEntries([...String(s).matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]));

function dotnetDepsOf(text, central) {
  const out = [];
  const src = String(text).replace(/<!--[\s\S]*?-->/g, "");
  const A = '((?:"[^"]*"|[^>"/])*)'; // the attributes of a tag (quoted values may hold a slash)
  const refs = [...[...src.matchAll(new RegExp(`<PackageReference\\b${A}/>`, "gi"))].map((m) => [m[1], ""]), ...[...src.matchAll(new RegExp(`<PackageReference\\b${A}>([\\s\\S]*?)</PackageReference>`, "gi"))].map((m) => [m[1], m[2]])];
  for (const [attrText, inner] of refs) {
    const at = attrs(attrText);
    const name = at.Include ?? at.Update;
    if (!name) continue;
    let spec = at.Version ?? at.VersionOverride ?? "";
    if (!spec) spec = /<Version>\s*([^<\s]+)\s*<\/Version>/i.exec(inner)?.[1] ?? "";
    if (!spec) spec = central.get(name) ?? "";
    const exact = /^\d+(\.\d+){1,3}(-[\w.]+)?$/.test(spec);
    out.push({ name, spec, dev: /^all$/i.test(at.PrivateAssets ?? ""), kind: "PackageReference", installed: exact ? spec : null, installedFrom: exact ? "manifest" : null, local: false });
  }
  return out;
}

// ---------- Java ----------

function pomDepsOf(text) {
  let src = String(text).replace(/<!--[\s\S]*?-->/g, "");
  const props = {};
  for (const m of (/<properties>([\s\S]*?)<\/properties>/.exec(src)?.[1] ?? "").matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) props[m[1]] = m[2];
  const managed = new Map();
  const mgmt = /<dependencyManagement>([\s\S]*?)<\/dependencyManagement>/.exec(src)?.[1] ?? "";
  const sub = (v) => String(v ?? "").replace(/\$\{([^}]+)\}/g, (all, k) => props[k] ?? all);
  for (const m of mgmt.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const g = /<groupId>\s*([^<\s]+)/.exec(m[1])?.[1]; const a = /<artifactId>\s*([^<\s]+)/.exec(m[1])?.[1]; const v = /<version>\s*([^<\s]+)/.exec(m[1])?.[1];
    if (g && a && v) managed.set(`${g}:${a}`, sub(v));
  }
  src = src.replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, "").replace(/<build>[\s\S]*?<\/build>/g, "").replace(/<profiles>[\s\S]*?<\/profiles>/g, "");
  const out = [];
  for (const m of src.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const g = /<groupId>\s*([^<\s]+)/.exec(m[1])?.[1]; const a = /<artifactId>\s*([^<\s]+)/.exec(m[1])?.[1];
    if (!g || !a) continue;
    const spec = sub(/<version>\s*([^<\s]+)/.exec(m[1])?.[1] ?? managed.get(`${g}:${a}`) ?? "");
    const scope = /<scope>\s*([^<\s]+)/.exec(m[1])?.[1] ?? "";
    const exact = /^\d+(\.\d+)*([-.][\w.]+)?$/.test(spec);
    out.push({ name: `${g}:${a}`, spec, dev: scope === "test", kind: scope || "compile", installed: exact ? spec : null, installedFrom: exact ? "manifest" : null, local: false });
  }
  return out;
}

function gradleDepsOf(text) {
  const out = [];
  const src = String(text).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  const re = /\b(implementation|api|compileOnly|runtimeOnly|testImplementation|testCompileOnly|testRuntimeOnly|annotationProcessor|kapt|developmentOnly|compile|testCompile|providedCompile)\s*\(?\s*["']([^:"'\s]+):([^:"'\s]+)(?::([^:"'@\s]+))?[^"']*["']/g;
  for (const m of src.matchAll(re)) {
    const spec = m[4] ?? "";
    const exact = /^\d+(\.\d+)*([-.][\w.]+)?$/.test(spec);
    out.push({ name: `${m[2]}:${m[3]}`, spec, dev: /^test/.test(m[1]), kind: m[1], installed: exact ? spec : null, installedFrom: exact ? "manifest" : null, local: false });
  }
  return out;
}

// ---------- Go and PHP ----------

function goDepsOf(text) {
  const out = [];
  const replaced = new Set();
  const src = String(text);
  for (const m of src.matchAll(/^\s*replace\s+(?:\(\s*([\s\S]*?)\)|(.+))$/gm)) {
    for (const line of String(m[1] ?? m[2]).split(/\r?\n/)) { const r = /^\s*(\S+)(?:\s+\S+)?\s*=>\s*([./\\]\S*)/.exec(line); if (r) replaced.add(r[1]); }
  }
  const take = (line) => {
    if (/\/\/\s*indirect/.test(line)) return;
    const m = /^\s*(\S+)\s+(v\S+)/.exec(line);
    if (m) out.push({ name: m[1], spec: m[2], dev: false, kind: "require", installed: m[2], installedFrom: "manifest", local: replaced.has(m[1]), ...(replaced.has(m[1]) ? { localWhy: "replace" } : {}) });
  };
  for (const m of src.matchAll(/^\s*require\s*\(([\s\S]*?)\)/gm)) for (const line of m[1].split(/\r?\n/)) take(line);
  for (const m of src.matchAll(/^\s*require\s+(?!\()(.+)$/gm)) take(m[1]);
  return out;
}

function composerDepsOf(text) {
  let j = null;
  try { j = JSON.parse(String(text).replace(/^\uFEFF/, "")); } catch { return []; }
  const out = [];
  const take = (obj, dev) => {
    for (const [name, spec] of Object.entries(obj && typeof obj === "object" ? obj : {})) {
      if (name === "php" || /^(ext|lib)-/.test(name) || typeof spec !== "string") continue;
      out.push({ name, spec, dev, kind: dev ? "require-dev" : "require", local: false });
    }
  };
  take(j?.require, false);
  take(j?.["require-dev"], true);
  return out;
}
