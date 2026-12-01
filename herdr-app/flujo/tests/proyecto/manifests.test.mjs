// RB-12c / S5 item (b): the unified manifest scanner (mods/es-inspector/proyecto/manifests.js) and the dependency detection
// built on it. One test per weakness of the old detection, over temp-like in-memory project trees:
//   non-npm manifests become dependency tables, lockfiles give the installed version, depth 5 + main/ + .worktrees/*,
//   generated folders skipped only at their role, peer/overrides/resolutions/catalog, workspace-local per workspace,
//   .npmrc walk up, registry keyed by (name, registry), mtime-fingerprint scan cache, concurrent refresh guard.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "es-inspector", "proyecto");
const M = await import(pathToFileURL(path.join(mods, "manifests.js")).href);
const D = await import(pathToFileURL(path.join(mods, "deps.js")).href);
const S = await import(pathToFileURL(path.join(mods, "stack.js")).href);
const home = path.join(here, "..", "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rb12c-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// In-memory tree: { "rel/file": "text" } -> io { list, readText, stat }. `mtimes` is mutable (path -> number).
function tree(files, base = "C:/p/proj") {
  const reads = [];
  const lists = [];
  const stats = [];
  const dirs = new Map([[base, new Map()]]);
  const mtimes = new Map();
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
    list: async (p) => { lists.push(p); const d = dirs.get(p); if (!d) throw new Error("ENOENT"); return [...d].map(([name, kind]) => ({ name, dir: kind === "dir" })); },
    readText: async (p) => { reads.push(p); const rel = p.slice(base.length + 1); return rel in files ? files[rel] : null; },
    stat: async (p) => { stats.push(p); return dirs.has(p) || p.slice(base.length + 1) in files ? { mtimeMs: mtimes.get(p) ?? 1000 } : null; },
  };
  return { io, reads, lists, stats, mtimes, base, dirs, files };
}
const pj = (o) => JSON.stringify(o);
const scan = (files, opts) => { const t = tree(files); return M.scanManifests(t.base, t.io, opts).then((r) => ({ ...r, t })); };
const find = (r, pred) => r.manifests.find(pred);
const dep = (m, name) => m.deps.find((d) => d.name === name);
const pkgAt = (r, dir) => find(r, (m) => m.eco === "npm" && m.dir === dir);

// ---- weakness 1: only package.json became a table (the other ecosystems fed chips only) ----------------------------

test("W1 pyproject / requirements / poetry.lock: a Python manifest with its dependencies, installed version from the lock or an exact pin", async () => {
  const r = await scan({
    "svc/pyproject.toml": '[project]\nname = "svc"\nrequires-python = ">=3.11"\ndependencies = [\n  "django>=5.0",\n  "requests[socks]==2.31.0",\n  "mylib @ file:///c/x",\n]\n[project.optional-dependencies]\ndev = ["pytest>=8"]\n',
    "svc/requirements.txt": "flask==3.0.0\n# comment\n-r base.txt\nnumpy>=1.26 ; python_version > '3'\n",
    "svc/poetry.lock": '[[package]]\nname = "Django"\nversion = "5.0.4"\n\n[[package]]\nname = "pytest"\nversion = "8.1.1"\n',
  });
  const m = find(r, (x) => x.eco === "python" && x.dir === "svc");
  assert.ok(m, "a python manifest");
  assert.equal(dep(m, "django").spec, ">=5.0");
  assert.equal(dep(m, "django").installed, "5.0.4");
  assert.equal(dep(m, "django").installedFrom, "lock");
  assert.equal(dep(m, "requests").spec, "==2.31.0");
  assert.equal(dep(m, "requests").installed, "2.31.0");
  assert.equal(dep(m, "requests").installedFrom, "manifest");
  assert.equal(dep(m, "pytest").dev, true);
  assert.equal(dep(m, "pytest").installed, "8.1.1");
  assert.equal(dep(m, "mylib").local, true);
  assert.equal(dep(m, "flask").installed, "3.0.0");
  assert.equal(dep(m, "numpy").spec, ">=1.26");
  assert.equal(dep(m, "base"), undefined, "-r includes are not packages");
});

test("W1 poetry-style pyproject and Pipfile", async () => {
  const r = await scan({
    "a/pyproject.toml": '[tool.poetry.dependencies]\npython = "^3.11"\nfastapi = "^0.110.0"\nhttpx = { version = "^0.27", extras = ["http2"] }\n[tool.poetry.group.dev.dependencies]\nruff = "^0.4"\n',
    "b/Pipfile": '[packages]\nrequests = "*"\nflask = {version = "==3.0.0"}\n[dev-packages]\npytest = ">=8"\n',
  });
  const a = find(r, (x) => x.eco === "python" && x.dir === "a");
  assert.deepEqual(a.deps.map((d) => d.name).sort(), ["fastapi", "httpx", "ruff"], "python itself is not a dependency");
  assert.equal(dep(a, "httpx").spec, "^0.27");
  assert.equal(dep(a, "ruff").dev, true);
  const b = find(r, (x) => x.eco === "python" && x.dir === "b");
  assert.equal(dep(b, "requests").spec, "*");
  assert.equal(dep(b, "flask").installed, "3.0.0");
  assert.equal(dep(b, "pytest").dev, true);
});

test("W1 .NET csproj PackageReference (attribute, nested Version, central Directory.Packages.props, floating)", async () => {
  const r = await scan({
    "Directory.Packages.props": '<Project><ItemGroup><PackageVersion Include="Central.Pkg" Version="2.0.0" /></ItemGroup></Project>',
    "src/App/App.csproj": '<Project Sdk="x"><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" />\n<PackageReference Include="Serilog"><Version>3.1.1</Version></PackageReference>\n<PackageReference Include="Central.Pkg" />\n<PackageReference Include="Float" Version="1.*" />\n<PackageReference Include="Analyzer" Version="4.0.0" PrivateAssets="all" /></ItemGroup></Project>',
  });
  const m = find(r, (x) => x.eco === "dotnet");
  assert.equal(m.dir, "src/App");
  assert.equal(dep(m, "Newtonsoft.Json").spec, "13.0.3");
  assert.equal(dep(m, "Newtonsoft.Json").installed, "13.0.3");
  assert.equal(dep(m, "Serilog").spec, "3.1.1");
  assert.equal(dep(m, "Central.Pkg").spec, "2.0.0");
  assert.equal(dep(m, "Float").installed, null);
  assert.equal(dep(m, "Analyzer").dev, true);
});

test("W1 Java pom.xml (properties, dependencyManagement, test scope) and build.gradle (basic)", async () => {
  const r = await scan({
    "pom.xml": "<project><properties><spring.version>6.1.0</spring.version></properties><dependencyManagement><dependencies><dependency><groupId>org.x</groupId><artifactId>managed</artifactId><version>9.9.9</version></dependency></dependencies></dependencyManagement><dependencies>\n<dependency><groupId>org.springframework</groupId><artifactId>spring-core</artifactId><version>${spring.version}</version></dependency>\n<dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>\n<dependency><groupId>org.x</groupId><artifactId>managed</artifactId></dependency></dependencies><build><plugins><plugin><dependencies><dependency><groupId>p</groupId><artifactId>plugin-dep</artifactId><version>1</version></dependency></dependencies></plugin></plugins></build></project>",
    "svc/build.gradle": "dependencies {\n  implementation 'org.slf4j:slf4j-api:2.0.9'\n  testImplementation(\"org.junit.jupiter:junit-jupiter:5.10.0\")\n  implementation \"com.google.guava:guava\"\n}\n",
  });
  const pom = find(r, (x) => x.eco === "java" && x.file === "pom.xml");
  assert.equal(dep(pom, "org.springframework:spring-core").spec, "6.1.0");
  assert.equal(dep(pom, "org.springframework:spring-core").installed, "6.1.0");
  assert.equal(dep(pom, "junit:junit").dev, true);
  assert.equal(dep(pom, "org.x:managed").spec, "9.9.9", "version from dependencyManagement");
  assert.equal(dep(pom, "p:plugin-dep"), undefined, "plugin dependencies are not project dependencies");
  const gr = find(r, (x) => x.eco === "java" && x.dir === "svc");
  assert.equal(dep(gr, "org.slf4j:slf4j-api").spec, "2.0.9");
  assert.equal(dep(gr, "org.junit.jupiter:junit-jupiter").dev, true);
  assert.equal(dep(gr, "com.google.guava:guava").spec, "");
});

test("W1 Go go.mod / go.sum and PHP composer.json / composer.lock", async () => {
  const r = await scan({
    "go.mod": "module x\n\ngo 1.23\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgolang.org/x/sys v0.15.0 // indirect\n\tgithub.com/foo/bar v0.0.0\n)\nrequire github.com/lib/pq v1.10.9\nreplace github.com/foo/bar => ../bar\n",
    "go.sum": "github.com/gin-gonic/gin v1.9.0 h1:a\ngithub.com/gin-gonic/gin v1.9.1 h1:b\ngithub.com/gin-gonic/gin v1.9.1/go.mod h1:c\n",
    "web/composer.json": pj({ require: { php: ">=8.1", "ext-json": "*", "laravel/framework": "^11.0" }, "require-dev": { "phpunit/phpunit": "^10.0" } }),
    "web/composer.lock": pj({ packages: [{ name: "laravel/framework", version: "v11.9.2" }], "packages-dev": [{ name: "phpunit/phpunit", version: "10.5.1" }] }),
  });
  const go = find(r, (x) => x.eco === "go");
  assert.deepEqual(go.deps.map((d) => d.name).sort(), ["github.com/foo/bar", "github.com/gin-gonic/gin", "github.com/lib/pq"], "indirect requirements are not listed");
  assert.equal(dep(go, "github.com/gin-gonic/gin").installed, "v1.9.1");
  assert.equal(dep(go, "github.com/foo/bar").local, true, "replace => ../path");
  const php = find(r, (x) => x.eco === "php");
  assert.deepEqual(php.deps.map((d) => d.name).sort(), ["laravel/framework", "phpunit/phpunit"], "php and ext-* are not packages");
  assert.equal(dep(php, "laravel/framework").installed, "11.9.2");
  assert.equal(dep(php, "phpunit/phpunit").dev, true);
});

test("W1 every ecosystem is counted: ecosystemCounts", async () => {
  const r = await scan({ "package.json": pj({ name: "a", dependencies: { x: "1.0.0" } }), "go.mod": "module m\nrequire a.b/c v1.0.0\n", "p/pyproject.toml": '[project]\ndependencies = ["a>=1","b>=2"]\n' });
  assert.deepEqual(M.ecosystemCounts(r.manifests), { npm: { manifests: 1, deps: 1 }, python: { manifests: 1, deps: 2 }, go: { manifests: 1, deps: 1 } });
});

// ---- weakness 2: `current` was the range floor; lockfiles give the installed version -------------------------------

test("W2 package-lock.json v3 (workspace-nested entry wins over the hoisted one) and v1", async () => {
  const r = await scan({
    "package.json": pj({ name: "root", workspaces: ["packages/*"], dependencies: { vue: "^3.5.0" } }),
    "packages/a/package.json": pj({ name: "a", dependencies: { zod: "^3.20.0", vue: "^3.0.0" } }),
    "package-lock.json": pj({ lockfileVersion: 3, packages: { "": {}, "node_modules/vue": { version: "3.5.13" }, "node_modules/zod": { version: "4.1.8" }, "packages/a/node_modules/zod": { version: "3.22.4" } } }),
    "old/package.json": pj({ name: "old", dependencies: { "left-pad": "^1.0.0" } }),
    "old/package-lock.json": pj({ lockfileVersion: 1, dependencies: { "left-pad": { version: "1.3.0" } } }),
  });
  assert.equal(dep(pkgAt(r, ""), "vue").installed, "3.5.13");
  assert.equal(dep(pkgAt(r, "packages/a"), "zod").installed, "3.22.4");
  assert.equal(dep(pkgAt(r, "packages/a"), "vue").installed, "3.5.13");
  assert.equal(dep(pkgAt(r, "packages/a"), "vue").installedFrom, "lock");
  assert.equal(dep(pkgAt(r, "old"), "left-pad").installed, "1.3.0");
  assert.equal(pkgAt(r, "").lock, "package-lock.json");
});

test("W2 pnpm-lock.yaml v9 (importers, peer suffix, link:) and v5 (top-level)", async () => {
  const v9 = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      vue:\n        specifier: ^3.5.0\n        version: 3.5.13(typescript@5.8.3)\n    devDependencies:\n      vite:\n        specifier: ^6.0.0\n        version: 6.3.5(@types/node@22.0.0)\n\n  packages/b:\n    dependencies:\n      '@acme/util':\n        specifier: workspace:*\n        version: link:../util\n      zod:\n        specifier: ^3.0.0\n        version: 3.24.1\n\npackages:\n\n  vue@3.5.13:\n    resolution: {integrity: x}\n";
  const v5 = "lockfileVersion: 5.4\n\nspecifiers:\n  left-pad: ^1.0.0\n\ndependencies:\n  left-pad: 1.3.0_peer\n\npackages:\n\n  /left-pad/1.3.0:\n    resolution: {integrity: x}\n";
  const r = await scan({
    "package.json": pj({ name: "root", dependencies: { vue: "^3.5.0" }, devDependencies: { vite: "^6.0.0" } }), "pnpm-lock.yaml": v9,
    "packages/b/package.json": pj({ name: "b", dependencies: { zod: "^3.0.0", "@acme/util": "workspace:*" } }),
    "old/package.json": pj({ name: "old", dependencies: { "left-pad": "^1.0.0" } }), "old/pnpm-lock.yaml": v5,
  });
  assert.equal(dep(pkgAt(r, ""), "vue").installed, "3.5.13");
  assert.equal(dep(pkgAt(r, ""), "vite").installed, "6.3.5");
  assert.equal(dep(pkgAt(r, "packages/b"), "zod").installed, "3.24.1");
  assert.equal(dep(pkgAt(r, "packages/b"), "@acme/util").local, true);
  assert.equal(dep(pkgAt(r, "old"), "left-pad").installed, "1.3.0");
  assert.equal(pkgAt(r, "").lock, "pnpm-lock.yaml");
});

test("W2 yarn.lock classic and berry", async () => {
  const classic = '# yarn lockfile v1\n\n"@scope/x@^1.0.0", "@scope/x@^1.2.0":\n  version "1.4.2"\n  resolved "https://r/x"\n\nlodash@^4.17.0:\n  version "4.17.21"\n';
  const berry = '__metadata:\n  version: 6\n\n"lodash@npm:^4.17.0":\n  version: 4.17.20\n  resolution: "lodash@npm:4.17.20"\n';
  const r = await scan({
    "c/package.json": pj({ name: "c", dependencies: { "@scope/x": "^1.0.0", lodash: "^4.17.0" } }), "c/yarn.lock": classic,
    "b/package.json": pj({ name: "b", dependencies: { lodash: "^4.17.0" } }), "b/yarn.lock": berry,
  });
  assert.equal(dep(pkgAt(r, "c"), "@scope/x").installed, "1.4.2");
  assert.equal(dep(pkgAt(r, "c"), "lodash").installed, "4.17.21");
  assert.equal(dep(pkgAt(r, "b"), "lodash").installed, "4.17.20");
});

test("W2 analyze with an installed version: the badge compares the INSTALLED one, not the range floor; without it nothing changes", () => {
  const data = { versions: ["1.0.0", "1.2.0", "1.5.0", "2.0.0"], tags: { latest: "2.0.0" }, latest: "2.0.0", deprecated: {} };
  const floor = D.analyze({ name: "x", spec: "^1.0.0" }, data);
  assert.equal(floor.current, "1.0.0");
  const a = D.analyze({ name: "x", spec: "^1.0.0" }, data, false, "1.5.0");
  assert.equal(a.current, "1.5.0");
  assert.equal(a.installed, "1.5.0");
  assert.equal(a.satisfying, "1.5.0");
  assert.equal(a.badge, "major");
  const upToDate = D.analyze({ name: "x", spec: "^2.0.0" }, data, false, "2.0.0");
  assert.equal(upToDate.badge, "al día");
  const behind = D.analyze({ name: "x", spec: "^1.0.0" }, data, false, "1.0.0");
  assert.equal(behind.current, "1.0.0");
});

test("W2 non-npm ecosystems are not asked to the registry: analyzeLocal shows the installed version, labelled `sin consulta`", () => {
  const row = D.analyzeLocal({ name: "django", spec: ">=5.0", installed: "5.0.4", installedFrom: "lock" });
  assert.equal(row.state, "sin-consulta");
  assert.equal(row.current, "5.0.4");
  assert.equal(row.installed, "5.0.4");
  assert.equal(row.badge, null);
  const none = D.analyzeLocal({ name: "x", spec: "*", installed: null });
  assert.equal(none.current, null);
  const counts = D.countBadges([row, none, { state: "ok", badge: "major" }]);
  assert.equal(counts["sin consulta"], 2);
  assert.equal(counts.major, 1);
  assert.equal(D.sortRows([row, { name: "a", state: "ok", badge: "major" }])[0].name, "a");
});

// ---- weakness 3: depth 3 missed main/<be>/packages/x --------------------------------------------------------------

test("W3 depth is 5: main/<be>/packages/x (4 deep) and a 5-deep package are found, a 6-deep one is not", async () => {
  const r = await scan({
    "main/be/packages/x/package.json": pj({ name: "x", dependencies: { zod: "^4.0.0" } }),
    "a/b/c/d/e/package.json": pj({ name: "five", dependencies: { vue: "^3.0.0" } }),
    "a/b/c/d/e/f/package.json": pj({ name: "six", dependencies: { react: "^19.0.0" } }),
  });
  assert.deepEqual(r.manifests.map((m) => m.dir).sort(), ["a/b/c/d/e", "main/be/packages/x"]);
  assert.equal(M.MAX_DEPTH, 5);
});

// ---- weakness 4: SKIP_DIRS skipped real package folders named bin/env/build/out/temp/logs/vendor everywhere ---------

test("W4 a folder named bin / env / build / out / temp / logs / vendor / dist that holds a real package is scanned when its parent is not a project", async () => {
  const names = ["bin", "env", "build", "out", "temp", "logs", "vendor", "dist", "tmp", "obj", "target", "venv"];
  const files = {};
  for (const n of names) files[`tools/${n}/package.json`] = pj({ name: `pkg-${n}`, dependencies: { a: "1.0.0" } });
  const r = await scan(files);
  assert.deepEqual(r.manifests.map((m) => m.dir).sort(), names.map((n) => `tools/${n}`).sort());
});

test("W4 generated folders ARE skipped at their role: next to the manifest that produces them; node_modules / a venv never", async () => {
  const r = await scan({
    "app/package.json": pj({ name: "app", dependencies: { a: "1.0.0" } }),
    "app/dist/package.json": pj({ name: "built-copy" }),
    "app/build/package.json": pj({ name: "built-copy2" }),
    "app/coverage/package.json": pj({ name: "cov" }),
    "app/node_modules/x/package.json": pj({ name: "nm" }),
    "dn/App.csproj": '<Project><ItemGroup><PackageReference Include="A" Version="1.0.0" /></ItemGroup></Project>',
    "dn/bin/Debug/package.json": pj({ name: "bin-out" }),
    "dn/obj/package.json": pj({ name: "obj-out" }),
    "py/pyproject.toml": '[project]\ndependencies = ["a>=1"]\n',
    "py/env/pyvenv.cfg": "home = x",
    "py/env/lib/package.json": pj({ name: "venv-js" }),
    "loose/venvlike/pyvenv.cfg": "home = x",
    "loose/venvlike/package.json": pj({ name: "in-a-venv" }),
    "go/go.mod": "module g\n", "go/vendor/package.json": pj({ name: "vendored" }),
    "__pycache__/package.json": pj({ name: "cache" }),
  });
  assert.deepEqual(r.manifests.map((m) => `${m.eco}:${m.dir}`).sort(), ["dotnet:dn", "go:go", "npm:app", "python:py"]);
});

test("W4 dot folders are still never listed (.git, .claude, .env* are never read)", async () => {
  const t = tree({ "package.json": pj({ name: "r" }), ".git/config": "x", ".claude/skills/a/SKILL.md": "", ".hidden/package.json": pj({ name: "h" }), ".env": "S=1", "a/.env.local": "S=2" });
  await M.scanManifests(t.base, t.io);
  assert.equal(t.lists.some((p) => /\/\.(git|claude|hidden)/.test(p)), false);
  assert.equal(t.reads.some((p) => /\.env/.test(p)), false);
});

// ---- weakness 5: .worktrees/* never scanned; rows labelled main / wt:<name> ---------------------------------------

test("W5 main/ layout is labelled `main`, .worktrees/<name>/ packages `wt:<name>` (scanned with their own depth budget), plain trees have no label", async () => {
  const r = await scan({
    "main/be/package.json": pj({ name: "be", dependencies: { hono: "^4.0.0" } }),
    "main/fe/package.json": pj({ name: "fe", dependencies: { vue: "^3.0.0" } }),
    ".worktrees/feat-x/be/package.json": pj({ name: "be", dependencies: { hono: "^4.2.0" } }),
    ".worktrees/feat-x/be/a/b/c/d/package.json": pj({ name: "deep", dependencies: { zod: "^4.0.0" } }),
    ".worktrees/fix-y/fe/package.json": pj({ name: "fe", dependencies: { vue: "^3.4.0" } }),
    "tools/package.json": pj({ name: "t", dependencies: { a: "1.0.0" } }),
  });
  const by = Object.fromEntries(r.manifests.map((m) => [m.dir, m]));
  assert.equal(by["main/be"].tree, "main");
  assert.equal(by["main/be"].label, "be");
  assert.equal(by[".worktrees/feat-x/be"].tree, "wt:feat-x");
  assert.equal(by[".worktrees/feat-x/be"].label, "be");
  assert.equal(by[".worktrees/fix-y/fe"].tree, "wt:fix-y");
  assert.ok(by[".worktrees/feat-x/be/a/b/c/d"], "5 deep from the worktree root, not from the project root");
  assert.equal(by.tools.tree, "");
  assert.equal(by.tools.label, "tools");
  assert.deepEqual(r.trees.sort(), ["", "main", "wt:feat-x", "wt:fix-y"]);
});

// ---- weakness 6: depsOf omitted peer / overrides / resolutions / pnpm catalog -------------------------------------

test("W6 depsOf adds peerDependencies, overrides, resolutions and pnpm.overrides (once per name, with its kind); the old order and flags stay", () => {
  const rows = D.depsOf({
    dependencies: { a: "1.0.0" }, devDependencies: { d: "^2.0.0" }, peerDependencies: { p: "^1 || ^2", a: "1.0.0", d: "^2" },
    overrides: { o: "1.2.3", nested: { x: "1" }, ref: "$a" }, resolutions: { r: "2.0.0" }, pnpm: { overrides: { q: "3.0.0", "a>b": "1" } },
  });
  assert.deepEqual(rows.map((r) => `${r.name}:${r.kind}`), ["a:dependencies", "d:devDependencies", "p:peerDependencies", "o:overrides", "r:resolutions", "q:overrides"]);
  assert.equal(rows.find((r) => r.name === "d").dev, true);
  assert.equal(rows.find((r) => r.name === "p").dev, false);
});

test("W6 pnpm catalog: `catalog:` and `catalog:<name>` specs resolve through pnpm-workspace.yaml (and parseRange never treats them as a tag)", async () => {
  const r = await scan({
    "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - '!apps/legacy'\ncatalog:\n  react: ^18.3.0\n  '@types/node': ^20.0.0\ncatalogs:\n  legacy:\n    react: ^17.0.2\n",
    "package.json": pj({ name: "root" }),
    "apps/web/package.json": pj({ name: "web", dependencies: { react: "catalog:", "@types/node": "catalog:default", vue: "catalog:" }, devDependencies: {} }),
    "apps/old/package.json": pj({ name: "old", dependencies: { react: "catalog:legacy" } }),
  });
  const web = pkgAt(r, "apps/web");
  assert.equal(dep(web, "react").spec, "^18.3.0");
  assert.equal(dep(web, "react").catalog, "default");
  assert.equal(dep(web, "@types/node").spec, "^20.0.0");
  assert.equal(dep(web, "vue").spec, "catalog:", "a name the catalog does not list stays unresolved");
  assert.equal(dep(pkgAt(r, "apps/old"), "react").spec, "^17.0.2");
  assert.equal(D.parseRange("catalog:").kind, "skip");
  assert.equal(D.analyze({ name: "vue", spec: "catalog:" }, null).state, "omitida");
});

// ---- weakness 7: one workspace-name set marked registry deps `omitida` when an unrelated package shared the name ----

test("W7 workspace-local is decided per workspace: protocol specs, or a member of the SAME workspace whose version fits; never by bare name", async () => {
  const r = await scan({
    "package.json": pj({ name: "root", workspaces: ["apps/*"] }),
    "apps/web/package.json": pj({ name: "@acme/web", dependencies: { "@acme/ui": "*", "@acme/util": "workspace:^", "@acme/lib": "^9.0.0", react: "^18.0.0" } }),
    "apps/ui/package.json": pj({ name: "@acme/ui", version: "1.0.0" }),
    "apps/util/package.json": pj({ name: "@acme/util", version: "1.0.0" }),
    "apps/lib/package.json": pj({ name: "@acme/lib", version: "1.0.0" }),
    "other/package.json": pj({ name: "other", dependencies: { "@acme/ui": "^1.0.0" } }),
    ".worktrees/f/apps/web/package.json": pj({ name: "@acme/web", dependencies: { "@acme/ui": "*" } }),
    ".worktrees/f/apps/ui/package.json": pj({ name: "@acme/ui", version: "1.0.0" }),
  });
  const web = pkgAt(r, "apps/web");
  assert.equal(dep(web, "@acme/ui").local, true, "member of the same workspace, `*`");
  assert.equal(dep(web, "@acme/util").local, true, "workspace: protocol");
  assert.equal(dep(web, "@acme/lib").local, false, "member name but ^9 does not fit its 1.0.0: it comes from the registry");
  assert.equal(dep(web, "react").local, false);
  assert.equal(dep(pkgAt(r, "other"), "@acme/ui").local, false, "`other` is not a member of the workspace: same name, registry package");
  assert.equal(dep(pkgAt(r, ".worktrees/f/apps/web"), "@acme/ui").local, false, "the worktree has no workspace root of its own: it is not the main tree's member");
});

test("W7 a pnpm-workspace.yaml without a workspaces field defines the workspace too", async () => {
  const r = await scan({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n", "package.json": pj({ name: "root" }),
    "packages/a/package.json": pj({ name: "a", dependencies: { b: "*", c: "*" } }), "packages/b/package.json": pj({ name: "b", version: "2.0.0" }),
  });
  assert.equal(dep(pkgAt(r, "packages/a"), "b").local, true);
  assert.equal(dep(pkgAt(r, "packages/a"), "c").local, false);
});

// ---- weakness 8: .npmrc only at user / root / package dir ----------------------------------------------------------

test("W8 resolveNpmrc reads every folder from the project root down to the package folder (closest wins), then the user's", async () => {
  const asked = [];
  const rc = (text) => D.parseNpmrc(text);
  const files = { "": rc("registry=https://root.example.com\n@acme:registry=https://acme.example.com"), "main": null, "main/be": rc("@acme:registry=https://be.example.com"), "main/be/packages/x": null };
  const out = await D.resolveNpmrc({ user: rc("registry=https://user.example.com"), dir: "main/be/packages/x", read: async (rel) => { asked.push(rel); return files[rel] ?? null; } });
  assert.deepEqual(asked, ["", "main", "main/be", "main/be/packages", "main/be/packages/x"]);
  assert.equal(D.registryFor("left-pad", out), "https://root.example.com");
  assert.equal(D.registryFor("@acme/x", out), "https://be.example.com");
  assert.equal(D.registryFor("@other/x", out), "https://root.example.com");
  assert.deepEqual(D.ancestorDirs(""), [""]);
  assert.deepEqual(D.ancestorDirs("a/b"), ["", "a", "a/b"]);
});

// ---- weakness 9: registry deduped by name across packages ----------------------------------------------------------

test("W9 the same package name behind two registries is two registry items with distinct cache keys; the public one keeps the plain name", async () => {
  const PUB = "https://registry.npmjs.org";
  const PRIV = "https://npm.acme.example.com";
  const plan = D.planRegistry([{ name: "vue", registry: PUB }, { name: "@acme/x", registry: PRIV }, { name: "@acme/x", registry: PUB }, { name: "vue", registry: PUB }, { name: "solo", registry: PRIV }]);
  assert.equal(plan.items.length, 4, "(name, registry) pairs once each");
  assert.equal(plan.keyOf("vue", PUB), "vue");
  assert.equal(plan.keyOf("@acme/x", PUB), "@acme/x");
  assert.match(plan.keyOf("@acme/x", PRIV), /^@acme\/x\+r[0-9a-f]{8}$/);
  assert.equal(plan.keyOf("solo", PRIV), "solo", "a name with a single registry keeps the plain key");
  assert.notEqual(D.cacheFileName(plan.keyOf("@acme/x", PRIV)), D.cacheFileName(plan.keyOf("@acme/x", PUB)));
  // the client: both entries are looked up, keyed, and found
  const files = {};
  const client = new D.RegistryClient({
    now: () => 5, sleep: () => new Promise(() => {}),
    fetch: async (url) => ({ status: 200, ok: true, text: async () => JSON.stringify({ name: "@acme/x", "dist-tags": { latest: url.startsWith(PRIV) ? "9.0.0" : "1.0.0" }, versions: { [url.startsWith(PRIV) ? "9.0.0" : "1.0.0"]: {} } }) }),
    cache: { read: async (f) => { if (!(f in files)) throw new Error("miss"); return files[f]; }, write: async (f, t) => { files[f] = t; } },
  });
  const res = await client.resolve(plan.items.filter((i) => i.name === "@acme/x"));
  assert.equal(res.results.size, 2);
  assert.equal(res.results.get(plan.keyOf("@acme/x", PRIV)).data.latest, "9.0.0");
  assert.equal(res.results.get(plan.keyOf("@acme/x", PUB)).data.latest, "1.0.0");
  assert.equal(Object.keys(files).length, 2);
  const back = await client.cacheOnly(plan.items.filter((i) => i.name === "@acme/x"));
  assert.equal(back.stale.length, 0);
  assert.equal(back.results.size, 2);
});

test("W9 the refresh request carries the key (only when it differs from the name) and the node process writes the cache file by key", async () => {
  const PRIV = "https://npm.acme.example.com";
  const text = D.refreshRequestText({ cacheDir: path.join(tmp, "c"), items: [{ name: "a", registry: "https://registry.npmjs.org" }, { name: "a", registry: PRIV, key: "a+r12345678" }] });
  const req = D.parseRefreshRequest(text);
  assert.deepEqual(req.items, [{ name: "a", registry: "https://registry.npmjs.org" }, { name: "a", registry: PRIV, key: "a+r12345678" }]);
  const bad = D.parseRefreshRequest(D.refreshRequestText({ cacheDir: "x", items: [{ name: "a", registry: PRIV, key: "../evil" }, { name: "b", registry: PRIV, key: "a/b" }] }));
  assert.deepEqual(bad.items, [{ name: "a", registry: PRIV }, { name: "b", registry: PRIV }], "an unsafe key falls back to the name");
  const R = await import(pathToFileURL(path.join(home, "flujo", "proyecto", "deps-refresh.mjs")).href);
  const seen = [];
  const summary = await R.runRefresh({ ...req, cacheDir: path.join(tmp, "c"), force: false }, {
    fetch: async (url) => { seen.push(url); return { status: 200, ok: true, text: async () => JSON.stringify({ name: "a", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": {} } }) }; },
  });
  assert.equal(summary.fetched, 2);
  assert.deepEqual(fs.readdirSync(path.join(tmp, "c")).sort(), ["a+r12345678.json", "a.json"]);
  assert.equal(seen.length, 2);
});

// ---- weakness 10: every re-show re-walked the whole tree -----------------------------------------------------------

test("W10 the walk is cached with an mtime fingerprint: an unchanged tree is not listed or read again; a changed file or folder is", async () => {
  const t = tree({ "main/be/package.json": pj({ name: "be", dependencies: { a: "^1.0.0" } }), "main/be/package-lock.json": pj({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.2.3" } } }), "main/fe/package.json": pj({ name: "fe" }) });
  const cache = M.createScanCache();
  const first = await M.scanManifests(t.base, t.io, { cache });
  assert.equal(first.fromCache, false);
  const lists = t.lists.length;
  const reads = t.reads.length;
  assert.ok(lists > 0 && reads > 0);
  const second = await M.scanManifests(t.base, t.io, { cache });
  assert.equal(second.fromCache, true);
  assert.equal(t.lists.length, lists, "no folder listed again");
  assert.equal(t.reads.length, reads, "no file read again");
  assert.ok(t.stats.length > 0, "only stats");
  assert.deepEqual(second.manifests, first.manifests);
  t.mtimes.set(`${t.base}/main/be/package.json`, 5000);
  const third = await M.scanManifests(t.base, t.io, { cache });
  assert.equal(third.fromCache, false, "an edited manifest invalidates the entry");
  assert.ok(t.lists.length > lists);
  const fourth = await M.scanManifests(t.base, t.io, { cache });
  assert.equal(fourth.fromCache, true);
  t.mtimes.set(`${t.base}/main`, 9000);
  assert.equal((await M.scanManifests(t.base, t.io, { cache })).fromCache, false, "a changed folder (entry added or removed) invalidates it");
  // no stat in the io: never cached, never an error
  const t2 = tree({ "package.json": pj({ name: "x" }) });
  const noStat = { list: t2.io.list, readText: t2.io.readText };
  assert.equal((await M.scanManifests(t2.base, noStat, { cache })).fromCache, false);
  assert.equal((await M.scanManifests(t2.base, noStat, { cache })).fromCache, false);
});

// ---- stack integration ---------------------------------------------------------------------------------------------

test("detectStack exposes the manifests (all ecosystems) and keeps `packages` as the npm ones; the Stack chips still come from the same scan", async () => {
  const t = tree({
    "main/be/package.json": pj({ name: "be", engines: { node: ">=22" }, dependencies: { express: "^5.1.0" } }),
    "svc/pyproject.toml": '[project]\nrequires-python = ">=3.12"\ndependencies = ["django>=5.0"]\n',
    ".worktrees/w/fe/package.json": pj({ name: "fe", dependencies: { vue: "^3.5.0" } }),
  });
  const st = await S.detectStack(t.base, t.io);
  assert.deepEqual(st.manifests.map((m) => `${m.eco}:${m.dir}`).sort(), ["npm:.worktrees/w/fe", "npm:main/be", "python:svc"]);
  assert.deepEqual(st.packages.map((p) => p.dir).sort(), [".worktrees/w/fe", "main/be"]);
  assert.deepEqual(st.ecosystems.npm, { manifests: 2, deps: 2 });
  const ids = st.techs.map((x) => x.id);
  for (const k of ["express", "django", "python", "vue"]) assert.ok(ids.includes(k), k);
  assert.equal(S.MAX_DEPTH, 5);
});

test("PRESERVE: an override / resolution pin is a dependency row but never a Stack chip; a peer dependency still is one", async () => {
  const t = tree({ "package.json": pj({ name: "x", peerDependencies: { vue: "^3.0.0" }, overrides: { express: "5.0.0" }, resolutions: { vite: "6.0.0" } }) });
  const st = await S.detectStack(t.base, t.io);
  const ids = st.techs.map((x) => x.id);
  assert.ok(ids.includes("vue"));
  assert.ok(!ids.includes("express") && !ids.includes("vite"));
  assert.deepEqual(st.manifests[0].deps.map((d) => d.name).sort(), ["express", "vite", "vue"]);
});

// ---- A-M4: concurrent refresh shared one request file ---------------------------------------------------------------

test("A-M4 the deps refresh is keyed by project root and each run writes its own request file (static guard on the tab)", () => {
  const src = fs.readFileSync(path.join(home, "mods", "es-inspector", "proyecto-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.match(src, /this\.depsBusy\s*=\s*new Map\(\)|this\.depsBusy\s*\?\?=\s*new Map\(\)/, "depsBusy is a map keyed by root");
  assert.ok(!/this\.depsBusy\s*===\s*gen/.test(src), "no single-slot busy flag");
  assert.match(src, /depsBusy\.(get|has)\(/);
  assert.match(src, /reqFile\s*=\s*`[^`]*\$\{runId\}[^`]*`/, "a unique request file per run");
  assert.match(src, /runId\s*=\s*`[^`]*Date\.now\(\)[^`]*Math\.random\(\)/);
  assert.match(src, /resolveNpmrc\(/);
  assert.match(src, /planRegistry\(/);
  assert.match(src, /createScanCache\(/);
  assert.match(src, /detectStack\(.*\{ cache: scanCache \}\)/, "the walk goes through the scan cache");
  assert.match(src, /scanCache\.delete\(/, "the refresh buttons force a new walk");
});
