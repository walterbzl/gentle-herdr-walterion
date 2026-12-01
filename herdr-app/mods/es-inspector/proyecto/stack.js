// proyecto/stack.js (flujo-agentes S29 / C33): the "Stack" block of the inspector's Proyecto tab. A local detector of
// our own (no autoskills, no network). Since RB-12c the walk is the unified manifest scanner (./manifests.js: depth 5, main/
// and .worktrees/*, every ecosystem, lockfiles); this module turns what it found into technology chips: the package.json
// files (dependencies, devDependencies, workspaces, packageManager), the small manifests (prisma/schema.prisma,
// pyproject.toml, requirements*.txt, *.csproj, pom.xml, build.gradle, go.mod, composer.json) and the NAMES of config files
// (vite.config.*, tailwind.config.*, tsconfig*.json, docker-compose*, ...). Read-only. Dot folders are never listed and no
// dotfile is ever opened.
// Pure: the file system is `io` = { list(path), readText(path), stat?(path) } (see manifests.js).

import { depsOf } from "./deps.js";
import { scanManifests, ecosystemCounts, MAX_DEPTH } from "./manifests.js";

export { MAX_DEPTH };

// Category order of the chips.
export const CATEGORIES = [
  ["lenguaje", "Lenguaje y entorno"], ["backend", "Backend"], ["frontend", "Frontend"], ["datos", "Datos"],
  ["pruebas", "Pruebas"], ["herramientas", "Herramientas"], ["infra", "Infraestructura"],
];
const CAT_RANK = Object.fromEntries(CATEGORIES.map(([id], i) => [id, i]));

// npm package -> [tech id, label, category]. The first package of a tech that a project has gives its version.
const NPM = {
  express: ["express", "Express", "backend"], hono: ["hono", "Hono", "backend"], fastify: ["fastify", "Fastify", "backend"],
  koa: ["koa", "Koa", "backend"], "@nestjs/core": ["nestjs", "NestJS", "backend"],
  vue: ["vue", "Vue", "frontend"], react: ["react", "React", "frontend"], nuxt: ["nuxt", "Nuxt", "frontend"],
  next: ["nextjs", "Next.js", "frontend"], "@angular/core": ["angular", "Angular", "frontend"], svelte: ["svelte", "Svelte", "frontend"],
  "solid-js": ["solid", "Solid", "frontend"], pinia: ["pinia", "Pinia", "frontend"], "vue-router": ["vue-router", "Vue Router", "frontend"],
  primevue: ["primevue", "PrimeVue", "frontend"], zustand: ["zustand", "Zustand", "frontend"],
  tailwindcss: ["tailwind", "Tailwind CSS", "frontend"], "@tailwindcss/vite": ["tailwind", "Tailwind CSS", "frontend"],
  "@tailwindcss/postcss": ["tailwind", "Tailwind CSS", "frontend"], electron: ["electron", "Electron", "frontend"],
  "electron-builder": ["electron", "Electron", "frontend"],
  prisma: ["prisma", "Prisma", "datos"], "@prisma/client": ["prisma", "Prisma", "datos"], "drizzle-orm": ["drizzle", "Drizzle", "datos"],
  typeorm: ["typeorm", "TypeORM", "datos"], sequelize: ["sequelize", "Sequelize", "datos"], mongoose: ["mongodb", "MongoDB", "datos"],
  mongodb: ["mongodb", "MongoDB", "datos"], pg: ["postgres", "PostgreSQL", "datos"], "@prisma/adapter-pg": ["postgres", "PostgreSQL", "datos"],
  postgres: ["postgres", "PostgreSQL", "datos"], mysql2: ["mysql", "MySQL", "datos"], mssql: ["sqlserver", "SQL Server", "datos"],
  tedious: ["sqlserver", "SQL Server", "datos"], redis: ["redis", "Redis", "datos"], ioredis: ["redis", "Redis", "datos"],
  zod: ["zod", "Zod", "datos"],
  vitest: ["vitest", "Vitest", "pruebas"], jest: ["jest", "Jest", "pruebas"], "@playwright/test": ["playwright", "Playwright", "pruebas"],
  playwright: ["playwright", "Playwright", "pruebas"], cypress: ["cypress", "Cypress", "pruebas"],
  vite: ["vite", "Vite", "herramientas"], typescript: ["typescript", "TypeScript", "lenguaje"], oxlint: ["oxlint", "Oxlint", "herramientas"],
  eslint: ["eslint", "ESLint", "herramientas"], "@biomejs/biome": ["biome", "Biome", "herramientas"], prettier: ["prettier", "Prettier", "herramientas"],
  "@types/bun": ["bun", "Bun", "lenguaje"], "bun-types": ["bun", "Bun", "lenguaje"],
};

// Config file name -> [tech id, label, category].
const FILES = [
  [/^vite\.config\.[cm]?[jt]s$/, ["vite", "Vite", "herramientas"]],
  [/^vitest\.config\.[cm]?[jt]s$/, ["vitest", "Vitest", "pruebas"]],
  [/^tailwind\.config\.[cm]?[jt]s$/, ["tailwind", "Tailwind CSS", "frontend"]],
  [/^tsconfig(\..+)?\.json$/, ["typescript", "TypeScript", "lenguaje"]],
  [/^nuxt\.config\.[cm]?[jt]s$/, ["nuxt", "Nuxt", "frontend"]],
  [/^next\.config\.[cm]?[jt]s$/, ["nextjs", "Next.js", "frontend"]],
  [/^angular\.json$/, ["angular", "Angular", "frontend"]],
  [/^playwright\.config\.[cm]?[jt]s$/, ["playwright", "Playwright", "pruebas"]],
  [/^jest\.config\.[cm]?[jt]s$/, ["jest", "Jest", "pruebas"]],
  [/^cypress\.config\.[cm]?[jt]s$/, ["cypress", "Cypress", "pruebas"]],
  [/^eslint\.config\.[cm]?[jt]s$|^\.eslintrc(\..+)?$/, ["eslint", "ESLint", "herramientas"]],
  [/^\.?oxlintrc\.json$/, ["oxlint", "Oxlint", "herramientas"]],
  [/^electron-builder\.(ya?ml|json|[cm]?[jt]s)$/, ["electron", "Electron", "frontend"]],
  [/^(docker-compose|compose)(\..+)?\.ya?ml$|^Dockerfile(\..+)?$/, ["docker", "Docker", "infra"]],
  [/^bun\.lockb?$|^bunfig\.toml$/, ["bun", "Bun", "lenguaje"]],
  [/^pnpm-(lock|workspace)\.yaml$/, ["pnpm", "pnpm", "herramientas"]],
  [/^yarn\.lock$/, ["yarn", "Yarn", "herramientas"]],
];

const PY = {
  django: ["django", "Django", "backend"], djangorestframework: ["django", "Django", "backend"], fastapi: ["fastapi", "FastAPI", "backend"],
  flask: ["flask", "Flask", "backend"], pytest: ["pytest", "pytest", "pruebas"], sqlalchemy: ["sqlalchemy", "SQLAlchemy", "datos"],
  "psycopg2": ["postgres", "PostgreSQL", "datos"], "psycopg2-binary": ["postgres", "PostgreSQL", "datos"], psycopg: ["postgres", "PostgreSQL", "datos"],
};

// database drivers and clients: their own version says nothing about the database, so the chip shows none
const DRIVERS = new Set(["pg", "@prisma/adapter-pg", "postgres", "mysql2", "mssql", "tedious", "redis", "ioredis", "mongodb", "psycopg2"]);

const clean = (v) => String(v ?? "").trim();
const join = (a, b) => (a ? `${a}/${b}` : b);

// The raw scan (manifests.js): { packages: [{ dir, name, json }], files: [{ dir, name }], texts: { "<dir>/<name>": text },
// manifests, dirs, truncated, ... }. Kept under its old name for callers that only want the scan.
export const scanProject = (root, io, opts) => scanManifests(root, io, opts);

// ---------- technologies from a scan ----------

function add(map, [id, label, cat], version, dir, via) {
  let t = map.get(id);
  if (!t) { t = { id, label, cat, version: null, dirs: [], via: [] }; map.set(id, t); }
  if (version && !t.version) t.version = version;
  if (!t.dirs.includes(dir)) t.dirs.push(dir);
  if (via && !t.via.includes(via)) t.via.push(via);
}

function pyVersion(text, name) {
  const re = new RegExp(`(?:^|[^\\w.-])${name.replace(/[-.]/g, "[-_.]")}(?:\\[[^\\]]*\\])?\\s*(?:=\\s*["'])?["']?\\s*([=<>~!^]{0,2}\\s*[\\w.*]+)?`, "im");
  const m = re.exec(text);
  return m && m[1] && /\d/.test(m[1]) ? m[1].replace(/\s+/g, "") : null;
}

// -> [{ id, label, cat, version, dirs, via }] sorted by category then label.
export function techsOf(scan) {
  const map = new Map();
  const fileNames = new Map();
  for (const f of scan.files) { if (!fileNames.has(f.dir)) fileNames.set(f.dir, []); fileNames.get(f.dir).push(f.name); }
  for (const p of scan.packages) {
    const j = p.json;
    const where = p.dir;
    add(map, ["node", "Node.js", "lenguaje"], clean(j.engines?.node) || null, where, "package.json");
    for (const d of depsOf(j)) {
      if (d.kind === "overrides" || d.kind === "resolutions") continue; // a pin of a transitive package is not a technology of the project
      const t = NPM[d.name];
      if (t) add(map, t, DRIVERS.has(d.name) ? null : d.spec, where, d.dev ? "devDependencies" : "dependencies");
    }
    const pm = /^([a-z]+)@(.+)$/.exec(clean(j.packageManager));
    if (pm && ["pnpm", "yarn", "bun"].includes(pm[1])) add(map, [pm[1], pm[1] === "bun" ? "Bun" : pm[1] === "pnpm" ? "pnpm" : "Yarn", pm[1] === "bun" ? "lenguaje" : "herramientas"], pm[2].replace(/\+.*$/, ""), where, "packageManager");
    const ws = Array.isArray(j.workspaces) ? j.workspaces : j.workspaces?.packages;
    if (Array.isArray(ws) && ws.length) add(map, ["workspaces", "Workspaces", "herramientas"], ws.filter((w) => typeof w === "string").join(", ") || null, where, "workspaces");
  }
  for (const [dir, names] of fileNames) {
    for (const name of names) {
      for (const [re, t] of FILES) if (re.test(name)) add(map, t, null, dir, name);
      if (/^pnpm-workspace\.yaml$/.test(name)) add(map, ["workspaces", "Workspaces", "herramientas"], null, dir, name);
      if (/\.csproj$/i.test(name)) {
        const text = scan.texts[join(dir, name)] ?? "";
        const fw = /<TargetFramework[s]?>\s*(net[\w.]+?)[;<]/i.exec(text);
        add(map, ["dotnet", ".NET", "lenguaje"], fw ? fw[1] : null, dir, name);
      }
      if (name === "go.mod") add(map, ["go", "Go", "lenguaje"], /^go\s+(\S+)/m.exec(scan.texts[join(dir, name)] ?? "")?.[1] ?? null, dir, name);
      if (name === "composer.json") {
        let j = null;
        try { j = JSON.parse(scan.texts[join(dir, name)] ?? ""); } catch { j = null; }
        add(map, ["php", "PHP", "lenguaje"], clean(j?.require?.php) || null, dir, name);
        if (j?.require?.["laravel/framework"]) add(map, ["laravel", "Laravel", "backend"], clean(j.require["laravel/framework"]), dir, name);
      }
      if (name === "pom.xml" || /^build\.gradle(\.kts)?$/.test(name)) {
        const text = scan.texts[join(dir, name)] ?? "";
        const jv = /<(?:java\.version|maven\.compiler\.(?:release|source))>\s*([\d.]+)\s*</.exec(text)?.[1] ?? /(?:JavaVersion\.VERSION_|JavaLanguageVersion\.of\()\s*(\d+)/.exec(text)?.[1] ?? null;
        add(map, ["java", "Java", "lenguaje"], jv, dir, name);
        if (/spring-boot|org\.springframework\.boot/.test(text)) {
          const sv = /<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>([\w.-]+)</.exec(text)?.[1] ?? /org\.springframework\.boot['"]?\)?\s*version\s*['"]([\w.-]+)/.exec(text)?.[1] ?? null;
          add(map, ["spring-boot", "Spring Boot", "backend"], sv, dir, name);
        }
      }
      if (/^(pyproject\.toml|requirements[\w.-]*\.txt|Pipfile)$/i.test(name)) {
        const text = scan.texts[join(dir, name)] ?? "";
        add(map, ["python", "Python", "lenguaje"], /requires-python\s*=\s*["']([^"']+)/.exec(text)?.[1]?.replace(/\s+/g, "") ?? null, dir, name);
        for (const [pkg, t] of Object.entries(PY)) {
          const re = new RegExp(`(?:^|[^\\w.-])${pkg.replace(/[-.]/g, "[-_.]")}(?![\\w.-])`, "im");
          if (re.test(text)) add(map, t, pyVersion(text, pkg), dir, name);
        }
      }
      if (name === "schema.prisma" && /(^|\/)prisma$/.test(dir)) {
        const text = scan.texts[join(dir, name)] ?? "";
        add(map, ["prisma", "Prisma", "datos"], null, dir.replace(/\/?prisma$/, ""), name);
        const prov = /datasource\s+\w+\s*\{[^}]*provider\s*=\s*"(\w+)"/s.exec(text)?.[1];
        const db = { postgresql: ["postgres", "PostgreSQL", "datos"], mysql: ["mysql", "MySQL", "datos"], sqlserver: ["sqlserver", "SQL Server", "datos"], mongodb: ["mongodb", "MongoDB", "datos"], sqlite: ["sqlite", "SQLite", "datos"] }[prov];
        if (db) add(map, db, null, dir.replace(/\/?prisma$/, ""), "schema.prisma");
      }
    }
  }
  return [...map.values()].sort((a, b) => CAT_RANK[a.cat] - CAT_RANK[b.cat] || a.label.localeCompare(b.label));
}

// -> { root, techs, packages: [{ dir, name, tree, label, deps }] (the npm ones), manifests (every ecosystem, with deps and
// installed versions), ecosystems: { eco: { manifests, deps } }, trees, dirs, files, truncated, fromCache, ms }.
// `now` for timing (tests pass a fake); `cache`: a createScanCache() so a later call over an unchanged tree reads nothing.
export async function detectStack(root, io, now = () => Date.now(), { cache } = {}) {
  const t0 = now();
  const scan = await scanManifests(root, io, { cache });
  return {
    root: String(root),
    techs: techsOf(scan),
    packages: scan.packages.map((p) => ({ dir: p.dir, name: p.name, tree: p.tree, label: p.label, deps: depsOf(p.json) })),
    manifests: scan.manifests,
    ecosystems: ecosystemCounts(scan.manifests),
    trees: scan.trees,
    dirs: scan.dirs,
    files: scan.files.length,
    truncated: scan.truncated,
    fromCache: scan.fromCache,
    ms: now() - t0,
  };
}

// The first number of a range or version text: "^5.1.0" -> 5, "net8.0" -> 8, "" -> null.
export function majorOf(text) {
  const m = /(\d+)/.exec(String(text ?? ""));
  return m ? Number(m[1]) : null;
}

export const dirLabel = (dir) => (dir ? dir : "(raíz)");
