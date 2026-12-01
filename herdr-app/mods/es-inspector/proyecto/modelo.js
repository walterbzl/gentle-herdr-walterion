// proyecto/modelo.js (gentle-unico T2 / S3, S9, S12): the PROJECT MODEL behind the inspector's Proyecto tab. Pure: no host module is
// imported (node tests it, flujo/tests/proyecto/modelo.test.mjs); the file system is `io` = { list(path) -> [{ name, dir }] (throws
// when the folder is missing), readText(path) -> string|null } (the same shape manifests.js uses).
//
//   Proyecto    1..N repos. Two shapes: a MONOREPO (one repo whose folders hold the backend and the frontend) and SEPARATE REPOS
//               (one repo per part) grouped by an optional `herdr-proyecto.json` at the root of any member repo:
//                 { "nombre": "Cursos", "repos": ["../cursos-backend", "../cursos-frontend"] }
//               Paths are relative to the repo that holds the file, or absolute. Without the file every repo is its own project.
//   Repo        a git root (or a `main/` + `.worktrees/` layout: manifests.js scans both).
//   Componente  a folder with its own manifest (package.json, *.csproj, pom.xml, go.mod, pyproject.toml, ...) found by manifests.js,
//               with a role backend | frontend | otro detected from its technologies (ROLE_RULES below).
//
// Identity (C30 / B-M2 unchanged): data of a project is keyed by `slugOf(root)` = `<leaf>-<hash8>`; for a grouped project the root is the
// one of the repo that HOLDS herdr-proyecto.json (`holder`). `slugOf` is injected (project.js is shared byte for byte and is not imported
// from the pure modules).

import { majorOf } from "./stack.js";

export const PROYECTO_FILE = "herdr-proyecto.json";
// T23 (S23): the folder names of a WORKTREE GROUP's members (`Proyecto/main`, `Proyecto/QA`). The SAME expression as BRANCH_LEAF in project.js (which is
// shared byte for byte and not imported here; flujo/tests/proyecto/worktree-grupo.test.mjs compares the two).
export const BRANCH_LEAF = /^(?:main|master|trunk|develop|development|dev|desarrollo|qa|test|testing|staging|stage|uat|preprod|prod|production|produccion|release|hotfix)$/i;
const PRIMARY_LEAF = /^(?:main|master|trunk)$/i;
export const MAX_REPOS = 12;
const MAX_SIBLINGS = 150;

// ---------- paths ----------

const fw = (s) => String(s ?? "").trim().replace(/\\/g, "/");
const key = (p) => fw(p).replace(/\/+$/, "").toLowerCase();
export const leafOf = (p) => fw(p).replace(/\/+$/, "").split("/").pop() ?? "";
const parentOf = (p) => { const s = fw(p).replace(/\/+$/, ""); const i = s.lastIndexOf("/"); return i > 0 ? s.slice(0, i) : ""; };

function splitPath(p) {
  const m = /^(\/\/[^/]+\/[^/]+|[A-Za-z]:|)(\/?)(.*)$/.exec(p);
  return { prefix: m[1], abs: Boolean(m[2]) || m[1].startsWith("//"), parts: m[3].split("/") };
}

// `rel` against the folder `base` (absolute `rel` kept): slashes forward, `.` / `..` collapsed, no trailing slash.
export function resolveRepoPath(base, rel) {
  const r = splitPath(fw(rel));
  const start = r.abs ? r : splitPath(fw(base));
  const parts = r.abs ? [] : start.parts.filter(Boolean);
  for (const seg of r.parts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop(); else parts.push(seg);
  }
  const out = r.abs ? r : start;
  return `${out.prefix}${out.abs ? "/" : ""}${parts.filter(Boolean).join("/")}`;
}

// ---------- herdr-proyecto.json ----------

// Text -> { ok, nombre, repos: [string], warnings: [string], error? }. Never throws.
export function parseProyectoFile(text) {
  const fail = (error) => ({ ok: false, nombre: "", repos: [], warnings: [], error });
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch (e) { return fail(`${PROYECTO_FILE} no es JSON válido: ${String(e?.message ?? e).split("\n")[0]}`); }
  if (!j || typeof j !== "object" || Array.isArray(j)) return fail(`${PROYECTO_FILE} debe ser un objeto { "nombre": "…", "repos": ["ruta", …] }`);
  if (!Array.isArray(j.repos)) return fail(`${PROYECTO_FILE}: "repos" debe ser una lista de rutas`);
  const warnings = [];
  let nombre = "";
  if (j.nombre !== undefined) {
    if (typeof j.nombre === "string") nombre = j.nombre.trim().slice(0, 60); else warnings.push(`${PROYECTO_FILE}: "nombre" debe ser texto`);
  }
  let repos = [];
  j.repos.forEach((p, i) => {
    if (typeof p === "string" && p.trim()) repos.push(p.trim()); else warnings.push(`${PROYECTO_FILE}: repos[${i}]: se esperaba una ruta`);
  });
  if (!repos.length && !warnings.length) warnings.push(`${PROYECTO_FILE}: "repos" está vacío`);
  if (repos.length > MAX_REPOS) { warnings.push(`${PROYECTO_FILE}: hay ${repos.length} repos, solo se usan los primeros ${MAX_REPOS}`); repos = repos.slice(0, MAX_REPOS); }
  return { ok: true, nombre, repos, warnings };
}

const readAt = async (io, dir) => { try { const t = await io.readText(`${dir}/${PROYECTO_FILE}`); return t == null ? null : String(t); } catch { return null; } };
const listAt = async (io, dir) => { try { return (await io.list(dir)) ?? null; } catch { return null; } };

// T23 (S23): the worktrees of a WORKTREE GROUP `base` (no .git / .bare of its own, two or more child repos, all named like a branch):
// [{ root, name: <folder> }], main / master first, else null. The project is `base`; each member is just a worktree of it.
async function worktreesOf(io, base) {
  const entries = await listAt(io, base);
  if (!entries || entries.some((e) => e.name === ".git" || e.name === ".bare")) return null;
  const found = [];
  for (const e of entries.filter((x) => x.dir && !String(x.name).startsWith(".") && x.name !== "node_modules").slice(0, MAX_SIBLINGS)) {
    const kids = await listAt(io, `${base}/${e.name}`);
    if (!kids || !kids.some((k) => k.name === ".git" || k.name === ".bare")) continue;
    if (!BRANCH_LEAF.test(e.name)) return null;
    found.push(String(e.name));
  }
  if (found.length < 2) return null;
  found.sort((a, b) => Number(PRIMARY_LEAF.test(b)) - Number(PRIMARY_LEAF.test(a)) || a.localeCompare(b));
  return found.map((name) => ({ root: `${base}/${name}`, name }));
}

// The project of the repo `root` (the folder the C30 rule resolved): the group file at its root, else a sibling repo's file that lists
// it, else the repo alone. -> { shape: "repo" | "repos", id, nombre, holder, file, repos: [{ root, name, exists, holder? }], warnings }.
// Missing paths and an invalid file are WARNINGS (never a throw).
export async function resolveProyecto({ root, io, slugOf }) {
  const base = resolveRepoPath("", fw(root));
  let holder = base;
  let parsed = null;
  let file = null;
  const warnings = [];
  const own = await readAt(io, base);
  if (own !== null) {
    parsed = parseProyectoFile(own);
    file = `${base}/${PROYECTO_FILE}`;
    if (!parsed.ok) { warnings.push(parsed.error); parsed = null; file = null; }
  } else {
    const parent = parentOf(base);
    const kids = parent ? ((await listAt(io, parent)) ?? []).filter((e) => e.dir && !String(e.name).startsWith(".") && key(`${parent}/${e.name}`) !== key(base)).slice(0, MAX_SIBLINGS) : [];
    const found = await Promise.all(kids.map(async (e) => {
      const dir = `${parent}/${e.name}`;
      const text = await readAt(io, dir);
      if (text === null) return null;
      const p = parseProyectoFile(text);
      return p.ok && p.repos.some((r) => key(resolveRepoPath(dir, r)) === key(base)) ? { dir, p } : null;
    }));
    const hit = found.find(Boolean);
    if (hit) { holder = hit.dir; parsed = hit.p; file = `${hit.dir}/${PROYECTO_FILE}`; }
  }
  if (parsed) warnings.push(...parsed.warnings);
  const seen = new Set();
  const repos = [];
  for (const [i, r] of [holder, ...(parsed?.repos ?? []).map((p) => resolveRepoPath(holder, p))].entries()) {
    const k = key(r);
    if (seen.has(k)) continue;
    seen.add(k);
    const entries = await listAt(io, r);
    const exists = entries !== null || i === 0;
    const name = leafOf(r);
    if (i > 0 && entries === null) warnings.push(`No existe ${r} (de ${PROYECTO_FILE}): se omite.`);
    else if (i > 0 && !entries.some((e) => e.name === ".git" || e.name === ".bare")) warnings.push(`${name} no parece un repositorio (sin .git): se muestra igual.`);
    repos.push({ root: r, name, exists, ...(i === 0 ? { holder: true } : {}) });
  }
  // A worktree group root (and no herdr-proyecto.json): its repos are its worktrees, named after the project.
  const group = !parsed && repos.length === 1 ? await worktreesOf(io, base) : null;
  if (group) {
    const project = leafOf(base);
    repos.length = 0;
    group.forEach((w, i) => repos.push({ root: w.root, name: i === 0 ? project : `${project} · ${w.name}`, exists: true, worktree: w.name, ...(i === 0 ? { holder: true } : {}) }));
  }
  return {
    shape: group ? "worktrees" : repos.length > 1 ? "repos" : "repo",
    id: typeof slugOf === "function" ? slugOf(holder) : "",
    nombre: parsed?.nombre || leafOf(holder),
    holder,
    file,
    repos,
    warnings,
  };
}

// ---------- roles ----------

// What decides the role of a component (technology ids of stack.js). A strong signal weighs 3, a weak one 1; the higher total wins;
// a tie (or nothing) is `otro`. Roles: backend | frontend | otro.
export const ROLE_RULES = {
  backend: {
    strong: ["express", "hono", "fastify", "koa", "nestjs", "django", "fastapi", "flask", "spring-boot", "laravel", "dotnet", "go"],
    weak: ["postgres", "mysql", "sqlserver", "mongodb", "redis", "sqlite", "prisma", "drizzle", "typeorm", "sequelize", "sqlalchemy"],
  },
  frontend: {
    strong: ["vue", "react", "nuxt", "nextjs", "angular", "svelte", "solid", "electron"],
    weak: ["vite", "tailwind", "pinia", "vue-router", "primevue", "zustand"],
  },
};
export const ROLES = ["backend", "frontend", "otro"];
const STRONG = new Set([...ROLE_RULES.backend.strong, ...ROLE_RULES.frontend.strong]);

export function roleOf(techs) {
  const score = (r) => (techs ?? []).reduce((n, t) => n + (ROLE_RULES[r].strong.includes(t.id) ? 3 : ROLE_RULES[r].weak.includes(t.id) ? 1 : 0), 0);
  const b = score("backend");
  const f = score("frontend");
  return b > f ? "backend" : f > b ? "frontend" : "otro";
}

// ---------- components ----------

// Database drivers that a manifest names but stack.js does not know (NuGet, Maven / Gradle, Go modules) -> technology chips.
const DB = { postgres: "PostgreSQL", mysql: "MySQL", sqlserver: "SQL Server", sqlite: "SQLite", mongodb: "MongoDB", redis: "Redis" };
const DB_DEPS = {
  dotnet: [[/^Npgsql/i, "postgres"], [/SqlServer|Microsoft\.Data\.SqlClient|System\.Data\.SqlClient/i, "sqlserver"], [/MySql|Pomelo/i, "mysql"], [/Sqlite/i, "sqlite"], [/^MongoDB/i, "mongodb"], [/StackExchange\.Redis/i, "redis"]],
  java: [[/^org\.postgresql:/i, "postgres"], [/^(com\.mysql|mysql):/i, "mysql"], [/^com\.microsoft\.sqlserver:/i, "sqlserver"], [/^org\.xerial:sqlite/i, "sqlite"], [/^org\.mongodb:/i, "mongodb"]],
  go: [[/lib\/pq|jackc\/pgx|driver\/postgres/i, "postgres"], [/go-sql-driver\/mysql|driver\/mysql/i, "mysql"], [/go-mssqldb|driver\/sqlserver/i, "sqlserver"], [/mongo-driver/i, "mongodb"], [/go-redis/i, "redis"]],
};
function dbTechsOf(manifests) {
  const out = new Map();
  for (const m of manifests) {
    for (const [re, id] of DB_DEPS[m.eco] ?? []) {
      if (!m.deps.some((d) => re.test(d.name))) continue;
      if (!out.has(id)) out.set(id, { id, label: DB[id], cat: "datos", version: null, dirs: [m.dir], via: [m.file] });
    }
  }
  return [...out.values()];
}

const verOf = (t) => {
  const v = String(t.version ?? "");
  if (t.id === "go" || t.id === "python") return /(\d+\.\d+)/.exec(v)?.[1] ?? "";
  const m = majorOf(v);
  return m === null ? "" : String(m);
};
const shown = (t) => [t.label, verOf(t)].filter(Boolean).join(" ");

// "Express 5 · PostgreSQL · TypeScript": up to two main frameworks / runtimes, one database, TypeScript; at most three parts.
function headlineOf(techs) {
  const strong = techs.filter((t) => STRONG.has(t.id)).slice(0, 2);
  const parts = strong.map(shown);
  if (!strong.length) {
    const lang = ["python", "java", "php", "node"].map((id) => techs.find((t) => t.id === id)).find(Boolean);
    if (lang) parts.push(shown(lang));
  }
  const db = techs.find((t) => DB[t.id]);
  if (db && parts.length < 3) parts.push(db.label);
  const ts = techs.find((t) => t.id === "typescript");
  if (ts && parts.length < 3) parts.push(ts.label);
  return parts.join(" · ");
}

// detectStack's answer -> [{ key, tree, dir, label, name, role, techs, headline, manifests }]: one component per folder (per tree) that
// has a manifest, sorted backend, frontend, otro, then by folder. `prefix` is put in front of the component and manifest keys (several
// repos in one project); `repoRoot` is stamped on each manifest (the registry / .npmrc lookups need it).
export function componentsOf(stack, { prefix = "", repoRoot = "" } = {}) {
  const groups = new Map();
  for (const m of stack?.manifests ?? []) {
    const k = `${m.tree}|${m.dir}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(m);
  }
  const comps = [];
  for (const [k, list] of groups) {
    const first = list[0];
    const techs = [...(stack.techs ?? []).filter((t) => t.dirs.includes(first.dir)), ...dbTechsOf(list)];
    comps.push({
      key: `${prefix}${k}`,
      tree: first.tree,
      dir: first.dir,
      label: first.label || "(raíz)",
      name: first.name || "",
      role: roleOf(techs),
      techs,
      headline: headlineOf(techs),
      manifests: list.map((m) => ({ ...m, key: `${prefix}${m.key}`, repo: repoRoot })),
    });
  }
  // a folder that only holds the workspace (no dependencies, nothing recognised) is the container, not a component
  const kept = comps.length > 1 ? comps.filter((c) => c.role !== "otro" || c.manifests.some((m) => m.deps.length)) : comps;
  return kept.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.tree.localeCompare(b.tree) || a.label.localeCompare(b.label));
}

// resolveProyecto's answer + what was scanned per repo ([{ root, stack } | { root, error }]) -> the project the tab draws:
// { ...resolved, shape: "monorepo" | "repos" | "simple", componentes, repos: [{ ..., components, error }] }.
export function buildProyecto(resolved, results) {
  const repos = resolved.repos.map((r, i) => {
    const res = (results ?? []).find((x) => key(x.root) === key(r.root));
    const components = res?.stack ? componentsOf(res.stack, { prefix: `${i}:`, repoRoot: r.root }) : [];
    return { ...r, components, error: res?.error ?? "" };
  });
  const componentes = repos.reduce((n, r) => n + r.components.length, 0);
  const shape = resolved.shape === "worktrees" && repos.length > 1 ? "worktrees" : resolved.shape === "repos" && repos.length > 1 ? "repos" : componentes >= 2 ? "monorepo" : "simple";
  return { ...resolved, shape, componentes, repos };
}
