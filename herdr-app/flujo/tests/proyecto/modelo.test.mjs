// gentle-unico T2 (S3, S9, S12): the project model (mods/es-inspector/proyecto/modelo.js), pure.
//   Proyecto = 1..N repos; repo = git root (or worktree layout); componente = folder with its own manifest, with a role
//   backend | frontend | otro detected from its stack. Two shapes: a monorepo (one repo, several component folders) and
//   separate repos grouped by an optional `herdr-proyecto.json` ({ "nombre", "repos": [paths] }) at the root of any member repo.
// Run:  node --test flujo/tests/proyecto/ flujo/tests/project/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "es-inspector");
const M = await import(pathToFileURL(path.join(mods, "proyecto", "modelo.js")).href);
const S = await import(pathToFileURL(path.join(mods, "proyecto", "stack.js")).href);
const P = await import(pathToFileURL(path.join(mods, "project.js")).href);

// An in-memory file system with several roots: { "C:/w/repo/file": "text" } (full forward-slash paths) -> io.
function fsOf(files) {
  const dirs = new Map();
  for (const full of Object.keys(files)) {
    const parts = full.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!dirs.has(dir)) dirs.set(dir, new Map());
      dirs.get(dir).set(parts[i], i === parts.length - 1 ? "file" : "dir");
    }
  }
  const reads = [];
  return {
    reads,
    io: {
      list: async (p) => { const d = dirs.get(String(p).replace(/\/+$/, "")); if (!d) throw new Error("ENOENT"); return [...d].map(([name, kind]) => ({ name, dir: kind === "dir" })); },
      readText: async (p) => { reads.push(p); return Object.hasOwn(files, p) ? files[p] : null; },
    },
  };
}
const pj = (o) => JSON.stringify(o);
const repo = (base, extra = {}) => ({ [`${base}/.git/HEAD`]: "ref", ...extra });

// ---- paths ---------------------------------------------------------------------------------------------------------

test("resolveRepoPath: relative paths are resolved against the file's repo, absolute ones are kept; slashes forward, no trailing slash", () => {
  assert.equal(M.resolveRepoPath("C:\\w\\cursos-frontend", "../cursos-backend"), "C:/w/cursos-backend");
  assert.equal(M.resolveRepoPath("C:/w/cursos-frontend/", "./../x/../cursos-backend/"), "C:/w/cursos-backend");
  assert.equal(M.resolveRepoPath("C:/w/a", "D:\\otro\\repo"), "D:/otro/repo");
  assert.equal(M.resolveRepoPath("/srv/repos/a", "../b"), "/srv/repos/b");
  assert.equal(M.resolveRepoPath("/srv/repos/a", "/srv/b"), "/srv/b");
  assert.equal(M.resolveRepoPath("C:/w/a", "sub/dir"), "C:/w/a/sub/dir");
});

// ---- herdr-proyecto.json -------------------------------------------------------------------------------------------

test("the file is named herdr-proyecto.json", () => assert.equal(M.PROYECTO_FILE, "herdr-proyecto.json"));

test("parseProyectoFile: a valid file gives nombre and repos; a BOM is ignored", () => {
  const r = M.parseProyectoFile(`\uFEFF${pj({ nombre: "Cursos", repos: ["../cursos-backend", "D:\\x\\y"] })}`);
  assert.deepEqual([r.ok, r.nombre, r.repos, r.warnings], [true, "Cursos", ["../cursos-backend", "D:\\x\\y"], []]);
  const nameless = M.parseProyectoFile(pj({ repos: ["../a"] }));
  assert.deepEqual([nameless.ok, nameless.nombre], [true, ""]);
});

test("parseProyectoFile: invalid JSON, a non-object and a missing/non-list `repos` are errors with a readable message (never a throw)", () => {
  const bad = M.parseProyectoFile("{ nope");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^herdr-proyecto\.json no es JSON válido: /);
  const arr = M.parseProyectoFile("[1]");
  assert.deepEqual([arr.ok, arr.error], [false, "herdr-proyecto.json debe ser un objeto { \"nombre\": \"…\", \"repos\": [\"ruta\", …] }"]);
  const none = M.parseProyectoFile(pj({ nombre: "X" }));
  assert.deepEqual([none.ok, none.error], [false, "herdr-proyecto.json: \"repos\" debe ser una lista de rutas"]);
  const str = M.parseProyectoFile(pj({ repos: "../a" }));
  assert.equal(str.ok, false);
  for (const t of [null, undefined, "", 5]) assert.equal(M.parseProyectoFile(t).ok, false);
});

test("parseProyectoFile: entries that are not a path are dropped with a warning; an empty list and a wrong nombre warn; more than 12 repos are cut", () => {
  const r = M.parseProyectoFile(pj({ nombre: 7, repos: ["../a", 3, "", "  ", null, "../b"] }));
  assert.deepEqual([r.ok, r.nombre, r.repos], [true, "", ["../a", "../b"]]);
  assert.equal(r.warnings.length, 5, "nombre + 4 entries");
  assert.match(r.warnings.join("\n"), /herdr-proyecto\.json: "nombre" debe ser texto/);
  assert.match(r.warnings.join("\n"), /repos\[1\]: se esperaba una ruta/);
  const empty = M.parseProyectoFile(pj({ repos: [] }));
  assert.deepEqual([empty.ok, empty.repos, empty.warnings], [true, [], ["herdr-proyecto.json: \"repos\" está vacío"]]);
  const many = M.parseProyectoFile(pj({ repos: Array.from({ length: 15 }, (_, i) => `../r${i}`) }));
  assert.equal(many.repos.length, 12);
  assert.match(many.warnings.join("\n"), /solo se usan los primeros 12/);
});

// ---- resolveProyecto -----------------------------------------------------------------------------------------------

test("without the file every repo is its own project; identity is the existing <leaf>-<hash8> of its root", async () => {
  const { io } = fsOf(repo("C:/w/cursos-backend", { "C:/w/cursos-backend/package.json": "{}" }));
  const p = await M.resolveProyecto({ root: "C:\\w\\cursos-backend", io, slugOf: P.slugOf });
  assert.deepEqual([p.shape, p.nombre, p.holder, p.file, p.warnings], ["repo", "cursos-backend", "C:/w/cursos-backend", null, []]);
  assert.equal(p.id, P.slugOf("C:\\w\\cursos-backend"));
  assert.match(p.id, /^cursos-backend-[0-9a-f]{8}$/);
  assert.deepEqual(p.repos.map((r) => [r.root, r.name, r.exists, r.holder]), [["C:/w/cursos-backend", "cursos-backend", true, true]]);
});

test("separate repos grouped by herdr-proyecto.json at the root: relative and absolute paths, name from the file, holder first, identity = holder's", async () => {
  const files = {
    ...repo("C:/w/cursos-frontend", { "C:/w/cursos-frontend/herdr-proyecto.json": pj({ nombre: "Cursos", repos: ["../cursos-backend", "D:\\otro\\cursos-docs"] }) }),
    ...repo("C:/w/cursos-backend"),
    ...repo("D:/otro/cursos-docs"),
  };
  const { io } = fsOf(files);
  const p = await M.resolveProyecto({ root: "C:/w/cursos-frontend", io, slugOf: P.slugOf });
  assert.deepEqual([p.shape, p.nombre, p.holder, p.warnings], ["repos", "Cursos", "C:/w/cursos-frontend", []]);
  assert.equal(p.file, "C:/w/cursos-frontend/herdr-proyecto.json");
  assert.deepEqual(p.repos.map((r) => r.root), ["C:/w/cursos-frontend", "C:/w/cursos-backend", "D:/otro/cursos-docs"]);
  assert.ok(p.repos.every((r) => r.exists));
  assert.equal(p.id, P.slugOf("C:/w/cursos-frontend"), "the root of the repo that holds the file");
});

test("opened from ANOTHER member repo (no file there): the sibling repo that lists it holds the file and gives the identity", async () => {
  const files = {
    ...repo("C:/w/cursos-frontend"),
    ...repo("C:/w/cursos-backend", { "C:/w/cursos-backend/herdr-proyecto.json": pj({ nombre: "Cursos", repos: ["../cursos-frontend"] }) }),
    ...repo("C:/w/otro-repo", { "C:/w/otro-repo/herdr-proyecto.json": pj({ repos: ["../nada"] }) }),
  };
  const { io } = fsOf(files);
  const p = await M.resolveProyecto({ root: "C:/w/cursos-frontend", io, slugOf: P.slugOf });
  assert.deepEqual([p.shape, p.nombre, p.holder], ["repos", "Cursos", "C:/w/cursos-backend"]);
  assert.equal(p.id, P.slugOf("C:/w/cursos-backend"));
  assert.deepEqual(p.repos.map((r) => r.root), ["C:/w/cursos-backend", "C:/w/cursos-frontend"]);
  // a sibling's file that does not list this repo changes nothing
  const alone = await M.resolveProyecto({ root: "C:/w/cursos-frontend", io: fsOf({ ...repo("C:/w/cursos-frontend"), ...repo("C:/w/otro-repo", { "C:/w/otro-repo/herdr-proyecto.json": pj({ repos: ["../x"] }) }) }).io, slugOf: P.slugOf });
  assert.deepEqual([alone.shape, alone.holder, alone.file], ["repo", "C:/w/cursos-frontend", null]);
});

test("a path that does not exist is shown as a warning and kept in the list (exists: false), never a crash; the others still load", async () => {
  const files = { ...repo("C:/w/a", { "C:/w/a/herdr-proyecto.json": pj({ repos: ["../falta", "../b"] }) }), ...repo("C:/w/b") };
  const p = await M.resolveProyecto({ root: "C:/w/a", io: fsOf(files).io, slugOf: P.slugOf });
  assert.deepEqual(p.repos.map((r) => [r.name, r.exists]), [["a", true], ["falta", false], ["b", true]]);
  assert.deepEqual(p.warnings, ["No existe C:/w/falta (de herdr-proyecto.json): se omite."]);
  assert.equal(p.shape, "repos");
});

test("an existing folder without .git or .bare is kept with a warning", async () => {
  const files = { ...repo("C:/w/a", { "C:/w/a/herdr-proyecto.json": pj({ repos: ["../b"] }) }), "C:/w/b/package.json": "{}" };
  const p = await M.resolveProyecto({ root: "C:/w/a", io: fsOf(files).io, slugOf: P.slugOf });
  assert.deepEqual(p.repos.map((r) => [r.name, r.exists]), [["a", true], ["b", true]]);
  assert.deepEqual(p.warnings, ["b no parece un repositorio (sin .git): se muestra igual."]);
});

test("an invalid file is a warning and the repo is its own project; nothing throws", async () => {
  for (const text of ["{ nope", "[]", pj({ nombre: "X" })]) {
    const files = repo("C:/w/a", { "C:/w/a/herdr-proyecto.json": text });
    const p = await M.resolveProyecto({ root: "C:/w/a", io: fsOf(files).io, slugOf: P.slugOf });
    assert.deepEqual([p.shape, p.holder, p.nombre], ["repo", "C:/w/a", "a"], text);
    assert.equal(p.warnings.length, 1, text);
    assert.match(p.warnings[0], /^herdr-proyecto\.json/);
    assert.equal(p.repos.length, 1);
  }
});

test("repeated, differently-cased or self-referencing entries count once; the holder is always the first repo", async () => {
  const files = { ...repo("C:/w/a", { "C:/w/a/herdr-proyecto.json": pj({ repos: ["../b", "../B/", "C:\\w\\b", ".", "../a"] }) }), ...repo("C:/w/b") };
  const p = await M.resolveProyecto({ root: "C:/w/a", io: fsOf(files).io, slugOf: P.slugOf });
  assert.deepEqual(p.repos.map((r) => r.root), ["C:/w/a", "C:/w/b"]);
});

test("a file system that fails everywhere gives a single repo and no throw", async () => {
  const io = { list: async () => { throw new Error("boom"); }, readText: async () => { throw new Error("boom"); } };
  const p = await M.resolveProyecto({ root: "C:/w/a", io, slugOf: P.slugOf });
  assert.deepEqual([p.shape, p.holder, p.repos.length], ["repo", "C:/w/a", 1]);
});

test("the group file is the only thing read for grouping (never an env or credentials file)", async () => {
  const files = { ...repo("C:/w/a", { "C:/w/a/.env": "SECRET=1", "C:/w/a/herdr-proyecto.json": pj({ repos: ["../b"] }) }), ...repo("C:/w/b", { "C:/w/b/.env": "X=1" }) };
  const fx = fsOf(files);
  await M.resolveProyecto({ root: "C:/w/a", io: fx.io, slugOf: P.slugOf });
  assert.ok(fx.reads.every((r) => r.endsWith("herdr-proyecto.json")), fx.reads.join(", "));
});

// ---- roles ---------------------------------------------------------------------------------------------------------

const stackOf = async (files, base = "C:/p/x") => {
  const full = Object.fromEntries(Object.entries(files).map(([k, v]) => [`${base}/${k}`, v]));
  return S.detectStack(base, fsOf(full).io);
};
const roleOfFiles = async (files) => M.componentsOf(await stackOf(files)).map((c) => c.role);

test("role detection table: backend stacks", async () => {
  const table = {
    ".NET": { "Api.csproj": "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>" },
    Express: { "package.json": pj({ dependencies: { express: "^5.0.0" } }) },
    Fastify: { "package.json": pj({ dependencies: { fastify: "^5.0.0" } }) },
    NestJS: { "package.json": pj({ dependencies: { "@nestjs/core": "^10.0.0" } }) },
    Hono: { "package.json": pj({ dependencies: { hono: "^4.0.0" } }) },
    Django: { "requirements.txt": "django==5.0\n" },
    FastAPI: { "pyproject.toml": "[project]\nname=\"x\"\ndependencies=[\"fastapi>=0.110\"]\n" },
    Flask: { "requirements.txt": "flask\n" },
    "Spring Boot": { "pom.xml": "<project><parent><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version></parent></project>" },
    Go: { "go.mod": "module x\n\ngo 1.22\n" },
    Laravel: { "composer.json": pj({ require: { "laravel/framework": "^11.0" } }) },
    "SQL (Prisma + PostgreSQL)": { "package.json": pj({ dependencies: { "@prisma/client": "^6.0.0", pg: "^8.0.0" } }) },
  };
  for (const [name, files] of Object.entries(table)) assert.deepEqual(await roleOfFiles(files), ["backend"], name);
});

test("role detection table: frontend stacks", async () => {
  const table = {
    Vue: { "package.json": pj({ dependencies: { vue: "^3.4.0" } }) },
    "Vue + Vite + Pinia": { "package.json": pj({ dependencies: { vue: "^3.4.0", pinia: "^2.0.0" }, devDependencies: { vite: "^5.0.0" } }) },
    React: { "package.json": pj({ dependencies: { react: "^19.0.0" } }) },
    Angular: { "package.json": pj({ dependencies: { "@angular/core": "^18.0.0" } }) },
    Svelte: { "package.json": pj({ devDependencies: { svelte: "^5.0.0" } }) },
    "Next (app)": { "package.json": pj({ dependencies: { next: "^15.0.0", react: "^19.0.0", pg: "^8.0.0" } }) },
    Nuxt: { "package.json": pj({ dependencies: { nuxt: "^3.0.0" } }) },
    "Vite only": { "package.json": pj({ devDependencies: { vite: "^5.0.0", tailwindcss: "^4.0.0" } }) },
  };
  for (const [name, files] of Object.entries(table)) assert.deepEqual(await roleOfFiles(files), ["frontend"], name);
});

test("role detection table: otro (nothing recognised, a library, or a tie between a backend and a frontend framework)", async () => {
  const table = {
    "plain node lib": { "package.json": pj({ devDependencies: { typescript: "^5.0.0", vitest: "^3.0.0" } }) },
    "python scripts": { "requirements.txt": "requests\n" },
    "java without spring": { "pom.xml": "<project><dependencies><dependency><groupId>a</groupId><artifactId>b</artifactId><version>1</version></dependency></dependencies></project>" },
    "express + vue in one folder": { "package.json": pj({ dependencies: { express: "^5.0.0", vue: "^3.0.0" } }) },
  };
  for (const [name, files] of Object.entries(table)) assert.deepEqual(await roleOfFiles(files), ["otro"], name);
});

test("ROLE_RULES documents what counts: strong frameworks and weak signals per role", () => {
  assert.ok(M.ROLE_RULES.backend.strong.includes("dotnet") && M.ROLE_RULES.backend.strong.includes("fastapi"));
  assert.ok(M.ROLE_RULES.frontend.strong.includes("vue") && M.ROLE_RULES.frontend.strong.includes("nextjs"));
  assert.ok(M.ROLE_RULES.backend.weak.includes("postgres") && M.ROLE_RULES.frontend.weak.includes("vite"));
  assert.equal(M.roleOf([]), "otro");
  assert.equal(M.roleOf([{ id: "vue" }, { id: "express" }]), "otro");
  assert.equal(M.roleOf([{ id: "vue" }, { id: "postgres" }]), "frontend");
});

// ---- components ----------------------------------------------------------------------------------------------------

const MONO = {
  ".git/HEAD": "ref",
  "package.json": pj({ name: "cursos", private: true, workspaces: ["backend", "frontend"] }),
  "backend/Cursos.Api.csproj": "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include=\"Npgsql.EntityFrameworkCore.PostgreSQL\" Version=\"8.0.4\" /></ItemGroup></Project>",
  "frontend/package.json": pj({ name: "cursos-web", dependencies: { vue: "^3.4.0", pinia: "^2.1.0" }, devDependencies: { vite: "^5.2.0", typescript: "^5.4.0" } }),
  "frontend/vite.config.ts": "",
  "frontend/tsconfig.json": "{}",
};

test("monorepo: one repo, one component per folder with its own manifest, each with its own role, techs and headline; a bare workspace root is not a component", async () => {
  const st = await stackOf(MONO);
  const comps = M.componentsOf(st);
  assert.deepEqual(comps.map((c) => [c.label, c.role]), [["backend", "backend"], ["frontend", "frontend"]]);
  const [be, fe] = comps;
  assert.equal(be.headline, ".NET 8 · PostgreSQL");
  assert.ok(be.techs.some((t) => t.id === "postgres"), "PostgreSQL from the Npgsql package");
  assert.ok(!be.techs.some((t) => t.id === "vue"), "no tech of another folder leaks in");
  assert.equal(fe.headline, "Vue 3 · TypeScript");
  assert.ok(fe.techs.some((t) => t.id === "pinia") && !fe.techs.some((t) => t.id === "dotnet"));
  assert.deepEqual([be.manifests.map((m) => m.file), fe.manifests.map((m) => m.file)], [["Cursos.Api.csproj"], ["package.json"]]);
  assert.equal(be.key !== fe.key, true);
});

test("components sort backend, frontend, otro, then by folder; a worktree layout (main/…) is shown without the main/ prefix", async () => {
  const st = await stackOf({
    "main/zeta-lib/package.json": pj({ devDependencies: { typescript: "^5" } }),
    "main/web/package.json": pj({ dependencies: { react: "^19" } }),
    "main/api/package.json": pj({ dependencies: { express: "^5" } }),
  });
  assert.deepEqual(M.componentsOf(st).map((c) => [c.label, c.role, c.tree]), [["api", "backend", "main"], ["web", "frontend", "main"], ["zeta-lib", "otro", "main"]]);
});

test("a single-folder project is one component labelled (raíz)", async () => {
  const st = await stackOf({ "package.json": pj({ dependencies: { vue: "^3.4.0" } }) });
  const comps = M.componentsOf(st);
  assert.deepEqual(comps.map((c) => [c.dir, c.label, c.role]), [["", "(raíz)", "frontend"]]);
});

test("headline: framework + database + TypeScript, at most three parts; versions are majors (Go keeps major.minor)", async () => {
  const exp = M.componentsOf(await stackOf({ "package.json": pj({ dependencies: { express: "^5.1.0", pg: "^8.0.0" }, devDependencies: { typescript: "^5.9.0" } }) }))[0];
  assert.equal(exp.headline, "Express 5 · PostgreSQL · TypeScript");
  const go = M.componentsOf(await stackOf({ "go.mod": "module x\n\ngo 1.22.1\n" }))[0];
  assert.equal(go.headline, "Go 1.22");
  const none = M.componentsOf(await stackOf({ "requirements.txt": "requests\n" }))[0];
  assert.equal(none.headline, "Python");
});

test("buildProyecto: shape monorepo / repos / simple, components per repo, a repo that could not be read keeps its error", async () => {
  const mono = await M.resolveProyecto({ root: "C:/p/x", io: fsOf(Object.fromEntries(Object.entries(MONO).map(([k, v]) => [`C:/p/x/${k}`, v]))).io, slugOf: P.slugOf });
  const st = await stackOf(MONO);
  const b = M.buildProyecto(mono, [{ root: "C:/p/x", stack: st }]);
  assert.equal(b.shape, "monorepo");
  assert.deepEqual(b.repos[0].components.map((c) => c.role), ["backend", "frontend"]);
  assert.equal(b.componentes, 2);

  const grupo = { ...mono, shape: "repos", repos: [{ root: "C:/w/b", name: "b", exists: true, holder: true }, { root: "C:/w/f", name: "f", exists: true }, { root: "C:/w/zz", name: "zz", exists: false }] };
  const fe = await stackOf({ "package.json": pj({ dependencies: { vue: "^3" } }) });
  const be = await stackOf({ "Api.csproj": "<Project/>" });
  const g = M.buildProyecto(grupo, [{ root: "C:/w/b", stack: be }, { root: "C:/w/f", stack: fe }, { root: "C:/w/zz", stack: null }]);
  assert.equal(g.shape, "repos");
  assert.deepEqual(g.repos.map((r) => [r.name, r.components.map((c) => c.role)]), [["b", ["backend"]], ["f", ["frontend"]], ["zz", []]]);
  assert.equal(g.componentes, 2);

  const simple = M.buildProyecto({ ...mono, shape: "repo" }, [{ root: "C:/p/x", stack: fe }]);
  assert.equal(simple.shape, "simple");
  const failed = M.buildProyecto({ ...mono, shape: "repo" }, [{ root: "C:/p/x", error: "no se pudo leer" }]);
  assert.deepEqual([failed.repos[0].error, failed.repos[0].components], ["no se pudo leer", []]);
});
