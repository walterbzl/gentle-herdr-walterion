// Unit tests for mods/es-inspector/proyecto/stack.js (local stack detection) and skills.js (✓ installed / falta),
// over in-memory project trees that mimic the real ones (NOVA, Vigia, a monorepo, Python/Java/.NET/Go/PHP).
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "es-inspector", "proyecto");
const S = await import(pathToFileURL(path.join(mods, "stack.js")).href);
const K = await import(pathToFileURL(path.join(mods, "skills.js")).href);

// An in-memory tree: { "rel/path/file": "text" } -> io, plus the list of files read (to prove what is never opened).
function tree(files, base = "C:/p/proj") {
  const reads = [];
  const lists = [];
  const dirs = new Map([[base, new Map()]]);
  for (const rel of Object.keys(files)) {
    const parts = rel.split("/");
    let cur = base;
    for (let i = 0; i < parts.length; i++) {
      const isFile = i === parts.length - 1;
      if (!dirs.has(cur)) dirs.set(cur, new Map());
      dirs.get(cur).set(parts[i], isFile ? "file" : "dir");
      cur = `${cur}/${parts[i]}`;
      if (!isFile && !dirs.has(cur)) dirs.set(cur, new Map());
    }
  }
  const io = {
    list: async (p) => {
      lists.push(p);
      const d = dirs.get(p);
      if (!d) throw new Error("ENOENT");
      return [...d].map(([name, kind]) => ({ name, dir: kind === "dir" }));
    },
    readText: async (p) => { reads.push(p); const rel = p.slice(base.length + 1); return rel in files ? files[rel] : null; },
  };
  return { io, reads, lists, base };
}
const pj = (o) => JSON.stringify(o);
const byId = (stack) => Object.fromEntries(stack.techs.map((t) => [t.id, t]));

const NOVA = {
  "REGLAS_AGENTES.md": "x",
  "main/Compras_backend/package.json": pj({ name: "compras-backend", engines: { node: ">=22" }, dependencies: { express: "^5.1.0", "@prisma/client": "^7.0.0", "@prisma/adapter-pg": "^7.0.0", pg: "^8.13.0", zod: "^4.1.0" }, devDependencies: { vitest: "^3.2.0", oxlint: "^1.0.0", prisma: "^7.0.0", typescript: "^5.9.0" } }),
  "main/Compras_backend/tsconfig.json": "{}",
  "main/Compras_backend/prisma/schema.prisma": 'generator client {\n provider = "prisma-client"\n}\ndatasource db {\n  provider = "postgresql"\n}\n',
  "main/Compras_backend/.env": "DATABASE_URL=postgres://user:SECRET@host/db",
  "main/Compras_backend/node_modules/express/package.json": pj({ name: "express", dependencies: { "should-not-be-read": "1" } }),
  "main/Compras_frontend/package.json": pj({ name: "compras-frontend", dependencies: { vue: "^3.5.13", pinia: "^3.0.0", primevue: "^4.3.0", "vue-router": "^4.5.0" }, devDependencies: { vite: "^8.0.0", "@playwright/test": "^1.50.0", typescript: "~5.8.0" } }),
  "main/Compras_frontend/vite.config.ts": "",
  "main/Compras_frontend/playwright.config.ts": "",
  "main/Compras_frontend/.env.local": "SECRET=1",
  "odd/tasks/x.md": "",
};

test("NOVA-like project: backend and frontend technologies with their ranges, from nested package.json files", async () => {
  const t = tree(NOVA);
  const st = await S.detectStack(t.base, t.io);
  const id = byId(st);
  for (const k of ["node", "express", "prisma", "postgres", "zod", "vitest", "oxlint", "typescript", "vue", "pinia", "primevue", "vue-router", "vite", "playwright"]) assert.ok(id[k], `detected ${k}`);
  assert.equal(id.express.version, "^5.1.0");
  assert.equal(id.vue.version, "^3.5.13");
  assert.equal(id.vite.version, "^8.0.0");
  assert.equal(id.zod.version, "^4.1.0");
  assert.equal(id.postgres.version, null, "the pg driver version is not the database version");
  assert.equal(id.node.version, ">=22");
  assert.deepEqual(id.express.dirs, ["main/Compras_backend"]);
  assert.deepEqual(id.vue.dirs, ["main/Compras_frontend"]);
  assert.deepEqual(id.typescript.dirs.sort(), ["main/Compras_backend", "main/Compras_frontend"]);
  assert.equal(id.postgres.via.includes("schema.prisma") || id.postgres.via.includes("dependencies"), true);
  assert.deepEqual(st.packages.map((p) => p.dir), ["main/Compras_backend", "main/Compras_frontend"]);
  assert.equal(st.packages[0].deps.find((d) => d.name === "express").spec, "^5.1.0");
  assert.equal(st.packages[0].deps.find((d) => d.name === "vitest").dev, true);
});

test("never opens .env files, never lists dot folders or node_modules, and reads no source file", async () => {
  const t = tree({ ...NOVA, ".git/config": "[remote]", ".claude/skills/x/SKILL.md": "" });
  await S.detectStack(t.base, t.io);
  assert.equal(t.reads.some((p) => /\.env/i.test(p)), false, t.reads.join("\n"));
  assert.equal(t.lists.some((p) => /node_modules|\/\.git|\/\.claude/.test(p)), false);
  assert.equal(t.reads.some((p) => /node_modules/.test(p)), false);
  assert.ok(t.reads.every((p) => /package\.json$|schema\.prisma$|\.toml$|\.txt$|pom\.xml$|\.gradle|go\.mod$|composer\.json$|\.csproj$|Pipfile$/.test(p)), t.reads.join("\n"));
});

test("config files alone are enough: vite.config, tailwind.config, tsconfig, docker-compose, bun lock, prisma schema provider", async () => {
  const t = tree({
    "package.json": pj({ name: "x", packageManager: "bun@1.2.3+sha512.abc" }),
    "vite.config.js": "", "tailwind.config.ts": "", "tsconfig.app.json": "{}", "docker-compose.yml": "", "bun.lock": "", "Dockerfile": "",
    "prisma/schema.prisma": 'datasource db {\n  provider = "mysql"\n  url = env("X")\n}',
  });
  const id = byId(await S.detectStack(t.base, t.io));
  for (const k of ["vite", "tailwind", "typescript", "docker", "bun", "prisma", "mysql"]) assert.ok(id[k], k);
  assert.equal(id.bun.version, "1.2.3");
  assert.equal(id.vite.version, null);
});

test("Vigia-like project: bun + Hono + Prisma + Zod, frontend Vue/Vite (names with scope and devDependencies)", async () => {
  const t = tree({
    "beta-backend/package.json": pj({ name: "beta-backend", dependencies: { hono: "^4.6.0", "@prisma/client": "^7.1.0", zod: "^3.24.0" }, devDependencies: { "@types/bun": "latest", prisma: "^7.1.0" } }),
    "beta-backend/bun.lock": "",
    "beta-frontend/package.json": pj({ name: "beta-frontend", dependencies: { vue: "^3.5.0" }, devDependencies: { vite: "^7.0.0", "@tailwindcss/vite": "^4.0.0" } }),
    "docs/README.md": "",
  });
  const id = byId(await S.detectStack(t.base, t.io));
  assert.equal(id.hono.version, "^4.6.0");
  assert.ok(id.bun && id.prisma && id.zod && id.vue && id.vite);
  assert.equal(id.tailwind.version, "^4.0.0");
  assert.equal(id.zod.version, "^3.24.0");
});

test("monorepo: workspaces are noted and nested packages up to depth 5 (RB-12c: was 3) are read, deeper ones are not", async () => {
  const t = tree({
    "package.json": pj({ name: "root", workspaces: ["apps/*", "packages/*"], dependencies: {} }),
    "apps/cli/package.json": pj({ name: "cli", dependencies: { zod: "^4.0.0" } }),
    "apps/web/ui/package.json": pj({ name: "ui", dependencies: { react: "^19.0.0" } }),
    "a/b/c/d/e/f/package.json": pj({ name: "too-deep", dependencies: { vue: "^3.0.0" } }),
  });
  const st = await S.detectStack(t.base, t.io);
  const id = byId(st);
  assert.equal(id.workspaces.version, "apps/*, packages/*");
  assert.ok(id.zod && id.react);
  assert.equal(id.vue, undefined, "a package.json 6 folders down is out of reach");
  assert.deepEqual(st.packages.map((p) => p.dir), ["", "apps/cli", "apps/web/ui"]);
});

test("Python, Java, .NET, Go and PHP manifests", async () => {
  const py = tree({
    "pyproject.toml": 'requires-python = ">=3.12"\ndependencies = ["django>=5.0", "djangorestframework", "psycopg2-binary"]\n',
    "requirements-dev.txt": "pytest==8.3.0\n",
  });
  let id = byId(await S.detectStack(py.base, py.io));
  assert.ok(id.python && id.django && id.pytest && id.postgres);
  assert.equal(id.python.version, ">=3.12");
  assert.equal(id.pytest.version, "==8.3.0");

  const java = tree({ "pom.xml": "<project><parent><artifactId>spring-boot-starter-parent</artifactId><version>3.3.2</version></parent><properties><java.version>21</java.version></properties></project>" });
  id = byId(await S.detectStack(java.base, java.io));
  assert.equal(id.java.version, "21");
  assert.equal(id["spring-boot"].version, "3.3.2");

  const net = tree({ "src/App/App.csproj": "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>" });
  id = byId(await S.detectStack(net.base, net.io));
  assert.equal(id.dotnet.version, "net8.0");

  const go = tree({ "go.mod": "module x\n\ngo 1.23.1\n" });
  id = byId(await S.detectStack(go.base, go.io));
  assert.equal(id.go.version, "1.23.1");

  const php = tree({ "composer.json": pj({ require: { php: "^8.3", "laravel/framework": "^11.0" } }) });
  id = byId(await S.detectStack(php.base, php.io));
  assert.ok(id.php && id.laravel);
});

test("chips are ordered by category, an empty or unreadable project gives no technologies, a broken package.json is skipped", async () => {
  const t = tree(NOVA);
  const st = await S.detectStack(t.base, t.io);
  const cats = st.techs.map((x) => x.cat);
  const rank = (c) => S.CATEGORIES.findIndex(([id]) => id === c);
  assert.deepEqual(cats, [...cats].sort((a, b) => rank(a) - rank(b)));
  const empty = await S.detectStack("C:/nope", tree({}).io);
  assert.deepEqual(empty.techs, []);
  const bad = tree({ "package.json": "{ not json", "ok/package.json": pj({ dependencies: { vue: "^3.0.0" } }) });
  const st2 = await S.detectStack(bad.base, bad.io);
  assert.equal(st2.packages.length, 1);
  assert.ok(byId(st2).vue);
});

test("detectStack reports timing through the injected clock", async () => {
  let n = 0;
  const t = tree(NOVA);
  const st = await S.detectStack(t.base, t.io, () => (n += 7));
  assert.equal(st.ms, 7);
  assert.ok(st.dirs >= 5);
});

// ---- skills ----

const SHIPPED = K.parseMap(fs.readFileSync(path.join(here, "..", "..", "proyecto", "skills-map.json"), "utf8"));
// A personal overlay (flujo/proyecto/skills-map.local.json, never shipped) is added key by key, as proyecto-tab.js does.
const LOCAL = K.parseMap(JSON.stringify({ map: { postgres: ["auditar-sql-acme"], prisma: ["auditar-sql-acme"] }, siempre: ["estandar-acme"] }));
const MAP = { map: { ...SHIPPED.map }, siempre: [...new Set([...SHIPPED.siempre, ...LOCAL.siempre])] };
for (const [k, v] of Object.entries(LOCAL.map)) MAP.map[k] = [...new Set([...(MAP.map[k] ?? []), ...v])];

test("the shipped skills-map.json parses and holds the user's real skill names", () => {
  assert.equal(SHIPPED.error, undefined);
  const all = new Set([...Object.values(SHIPPED.map).flat(), ...SHIPPED.siempre]);
  for (const s of ["vue", "vue-best-practices", "vue-pinia-best-practices", "vite", "vitest", "playwright", "playwright-best-practices", "tailwind-4", "tailwind-css-patterns", "typescript", "zod", "zod-4", "nodejs-backend-patterns", "nodejs-best-practices", "oxlint", "nuxt", "react-19", "nextjs-15", "pytest", "django-drf", "angular-*", "spring-boot-3", "java-21", "electron", "estandar-logs"]) assert.ok(all.has(s), s);
  for (const s of ["estandar-acme", "auditar-sql-acme", "wiki-okf"]) assert.equal(all.has(s), false, `${s} is company-only: not in the shipped map`);
  assert.equal(SHIPPED.map.postgres, undefined);
  assert.equal(SHIPPED.map.prisma, undefined);
});

test("parseMap: keys, alternatives, siempre; invalid JSON reports an error and suggests nothing", () => {
  const m = K.parseMap('\ufeff{"map":{"a":["x","y|z"],"b":"w","c":[]},"siempre":["s",""]}');
  assert.deepEqual(m.map, { a: ["x", "y|z"], b: ["w"] });
  assert.deepEqual(m.siempre, ["s"]);
  const bad = K.parseMap("{nope");
  assert.match(bad.error, /no es JSON válido/);
  assert.deepEqual(K.suggest([{ id: "a", label: "A", version: null }], bad, new Map()), []);
});

test("suggest: ✓ installed with where, falta when missing, missing first, wildcards, alternatives, version keys", () => {
  const techs = [
    { id: "vue", label: "Vue", version: "^3.5.13" },
    { id: "tailwind", label: "Tailwind CSS", version: "^4.0.0" },
    { id: "angular", label: "Angular", version: "^19.0.0" },
    { id: "react", label: "React", version: "^18.3.0" },
    { id: "postgres", label: "PostgreSQL", version: null },
    { id: "prisma", label: "Prisma", version: null },
  ];
  const installed = new Map([
    ["vue", ["Claude", "Agents"]], ["tailwind-css-patterns", ["Agents"]], ["angular-core", ["Claude"]], ["angular-forms", ["Claude"]],
    ["estandar-acme", ["Claude"]], ["react-19", ["Claude"]],
  ]);
  const rows = K.suggest(techs, MAP, installed);
  const get = (spec) => rows.find((r) => r.spec === spec);
  assert.equal(get("vue").ok, true);
  assert.deepEqual(get("vue").where, ["Claude", "Agents"]);
  assert.equal(get("vue-best-practices").ok, false);
  assert.equal(get("tailwind-4").ok, false, "tailwind@4 key applies to ^4.0.0");
  assert.equal(get("tailwind-css-patterns").ok, true);
  assert.equal(get("angular-*").ok, true);
  assert.deepEqual(get("angular-*").names, ["angular-core", "angular-forms"]);
  assert.equal(get("react-19"), undefined, "react@19 key does not apply to ^18");
  assert.equal(get("vercel-react-best-practices").ok, false);
  assert.deepEqual(get("auditar-sql-acme").techs, ["PostgreSQL", "Prisma"], "one row for a skill two technologies ask for");
  assert.deepEqual(get("estandar-logs").techs, ["estándar"]);
  const firstOk = rows.findIndex((r) => r.ok);
  assert.ok(rows.slice(0, firstOk).every((r) => !r.ok) && rows.slice(firstOk).every((r) => r.ok), "missing ones first");
  assert.equal(K.rowName(get("vue")), "vue");
  assert.equal(K.rowName(get("vue-best-practices")), "vue-best-practices");
});

test("suggest: a|b alternatives are satisfied by either one", () => {
  const rows = K.suggest([{ id: "x", label: "X", version: null }], { map: { x: ["one|two"] }, siempre: [] }, new Map([["two", ["Agents"]]]));
  assert.equal(rows[0].ok, true);
  assert.deepEqual(rows[0].names, ["two"]);
  assert.equal(K.rowName({ ...rows[0], ok: false }), "one");
});

test("scanInstalled finds skills in ~/.claude, ~/.agents and the project's own folders, only with a SKILL.md", async () => {
  const fsMap = {
    "C:/h/.claude/skills": ["vue", "synced", "_shared", "no-skill-md"],
    "C:/h/.agents/skills": ["vue", "vite"],
    "C:/proj/.claude/skills": ["mine"],
    "C:/proj/.agents/skills": ["vue"],
  };
  const files = new Set(["C:/h/.claude/skills/vue/SKILL.md", "C:/h/.agents/skills/vue/SKILL.md", "C:/h/.agents/skills/vite/SKILL.md", "C:/proj/.claude/skills/mine/SKILL.md", "C:/proj/.agents/skills/vue/SKILL.md", "C:/h/.claude/skills/synced/SKILL.md"]);
  const io = { readdir: async (p) => { if (!(p in fsMap)) throw new Error("ENOENT"); return fsMap[p]; }, exists: async (p) => files.has(p) };
  const got = await K.scanInstalled({ home: "C:\\h", root: "C:\\proj", io });
  assert.deepEqual([...got.keys()].sort(), ["mine", "vite", "vue"]);
  assert.deepEqual(got.get("vue").sort(), ["Agents", "Claude", "Proyecto"]);
  assert.deepEqual(got.get("mine"), ["Proyecto"]);
  const none = await K.scanInstalled({ home: "", root: "", io });
  assert.equal(none.size, 0);
});
