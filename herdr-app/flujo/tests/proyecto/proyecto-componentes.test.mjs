// gentle-unico T2 (S9, S12): the Proyecto tab lists the project BY COMPONENT (folder), each with its role, technologies, dependencies with
// version lens (collapsed by default: `N · M desactualizadas`) and suggested skills. The model is proyecto/modelo.js (modelo.test.mjs);
// this file checks the tab's wiring (static) and its loads over real temp folders (host stubs; no network: exec answers "no").
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const read = (...p) => fs.readFileSync(path.join(mod, ...p), "utf8");
const code = (text) => text.replace(/\/\/.*$/gm, "");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "gu2-tab-"));
process.on("exit", () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* temp */ } });
const w = (rel, text) => { const p = path.join(scratch, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const fwd = (p) => p.replaceAll("\\", "/");
const appHome = fwd(path.join(scratch, "herdr"));
const home = fwd(path.join(scratch, "home"));
w("herdr/flujo/proyecto/skills-map.json", JSON.stringify({ map: { vue: ["vue-best-practices"], dotnet: ["dotnet-clean"] }, siempre: [] }));
fs.mkdirSync(path.join(scratch, "home"), { recursive: true });

installHostStubs();
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.__host = { checking: () => false, appHome: () => appHome, home: () => home, theme: () => ({}), fonts: () => [], exec: async () => ({ stdout: "", stderr: "", code: 1 }), spaces: () => [], panes: () => [], terminals: () => [], shared: () => undefined };
const { ProyectoTab } = await import(pathToFileURL(path.join(mod, "proyecto-tab.js")).href);
const colors = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `#${String(k)}`) });
const fakeCx = () => { const c = { pending: [], notified: 0, notify() { c.notified++; }, spawn(fn) { c.pending.push(fn(c)); }, write_to_clipboard() {}, timer: { after() {}, every() {} } }; return c; };
async function settle(cx) { let n = -1; while (n !== cx.pending.length) { n = cx.pending.length; await Promise.all(cx.pending); } }
async function load(root) {
  const tab = new ProyectoTab();
  tab.homeDir = home;
  tab.root = root;
  const cx = fakeCx();
  tab.loadAll(cx, true);
  await settle(cx);
  return { tab, cx };
}

const pj = (o) => JSON.stringify(o);
w("mono/.git/HEAD", "ref");
w("mono/package.json", pj({ name: "cursos", private: true, workspaces: ["frontend"] }));
w("mono/backend/Cursos.Api.csproj", "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include=\"Npgsql\" Version=\"8.0.4\" /></ItemGroup></Project>");
w("mono/frontend/package.json", pj({ name: "cursos-web", dependencies: { vue: "^3.4.0" }, devDependencies: { typescript: "^5.4.0" } }));
const MONO = fwd(path.join(scratch, "mono"));

w("grupo/cursos-frontend/.git/HEAD", "ref");
w("grupo/cursos-frontend/package.json", pj({ name: "web", dependencies: { vue: "^3.4.0" } }));
w("grupo/cursos-frontend/herdr-proyecto.json", pj({ nombre: "Cursos", repos: ["../cursos-backend", "../no-existe"] }));
w("grupo/cursos-backend/.git/HEAD", "ref");
w("grupo/cursos-backend/Api.csproj", "<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>");
const GRUPO = fwd(path.join(scratch, "grupo", "cursos-frontend"));

test("static: the tab draws one section per component (Tecnologías · Dependencias · Skills sugeridas) from the model; the three global blocks are gone", () => {
  const src = code(read("proyecto-tab.js"));
  assert.match(src, /from "\.\/proyecto\/modelo\.js"/);
  assert.match(src, /resolveProyecto\(/);
  assert.match(src, /buildProyecto\(/);
  assert.match(src, /componentSection\(/);
  assert.ok(!/this\.block\(c, "(stack|skills|deps)"/.test(src), "no global Stack / Skills / Dependencias block");
  for (const label of ["Tecnologías", "Dependencias", "Skills sugeridas"]) assert.ok(src.includes(`"${label}"`), label);
  assert.match(src, /desactualizadas/);
  assert.match(src, /depsOpen/);
});

test("static: version lens colours are calm: amber for outdated, red for deprecated (vulnerable if known), everything else neutral", () => {
  const src = code(read("proyecto-tab.js"));
  const lens = /lensCell\([^]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(lens.length > 100, "lensCell found");
  assert.ok(lens.includes("c.warn") && lens.includes("c.err"));
  assert.ok(!/c\.ok|c\.info/.test(lens), "no green / blue semver colours in the lens");
});

test("monorepo: a component per folder with role, headline, own techs and own suggested skills; deps are collapsed by default", async () => {
  const { tab } = await load(MONO);
  const p = tab.st.stack.data.proyecto;
  assert.equal(p.shape, "monorepo");
  assert.equal(p.id.startsWith("mono-"), true);
  const comps = p.repos[0].components;
  assert.deepEqual(comps.map((c) => [c.label, c.role, c.headline]), [["backend", "backend", ".NET 8 · PostgreSQL"], ["frontend", "frontend", "Vue 3 · TypeScript"]]);
  const names = (key) => tab.st.skills.byComp[key].map((r) => r.spec);
  assert.deepEqual(names(comps[0].key), ["dotnet-clean"]);
  assert.deepEqual(names(comps[1].key), ["vue-best-practices"]);
  assert.deepEqual(tab.depsOpen, {}, "collapsed by default");
  // the dependencies tables are keyed like the component's manifests; non-npm shows `sin consulta`
  const keys = comps.flatMap((c) => c.manifests.map((m) => m.key));
  assert.deepEqual(tab.st.deps.tables.map((t) => t.key).sort(), keys.sort());
  const be = tab.st.deps.tables.find((t) => t.eco === "dotnet");
  assert.equal(be.rows[0].state, "sin-consulta");
  assert.equal(tab.st.deps.loading, false);
});

test("separate repos: herdr-proyecto.json groups them, a missing repo is a warning, each repo's components load", async () => {
  const { tab } = await load(GRUPO);
  const p = tab.st.stack.data.proyecto;
  assert.deepEqual([p.shape, p.nombre, p.repos.map((r) => r.name)], ["repos", "Cursos", ["cursos-frontend", "cursos-backend", "no-existe"]]);
  assert.deepEqual(p.repos.map((r) => r.components.map((c) => c.role)), [["frontend"], ["backend"], []]);
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /No existe .*no-existe/);
  // keys are unique across repos (two repos can both have a root package.json)
  const keys = p.repos.flatMap((r) => r.components.flatMap((c) => c.manifests.map((m) => m.key)));
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keys.map((k) => k.split(":")[0]), ["0", "1"]);
});

test("a folder that cannot be read leaves the tab with an error text, not an exception", async () => {
  const { tab } = await load(fwd(path.join(scratch, "no-such-folder")));
  const p = tab.st.stack.data?.proyecto;
  assert.ok(p, "the project is still described");
  assert.equal(p.componentes, 0);
});

test("the panel draws in every state (nothing loaded, loading, loaded monorepo, loaded group, no project) without throwing", async () => {
  const cx = fakeCx();
  const empty = new ProyectoTab();
  assert.doesNotThrow(() => empty.panel(colors, cx));
  for (const root of [MONO, GRUPO]) {
    const { tab } = await load(root);
    assert.doesNotThrow(() => tab.panel(colors, cx));
    tab.command("toggle-deps", cx);
    assert.ok(Object.keys(tab.depsOpen).length >= 1 && Object.values(tab.depsOpen).every(Boolean), "the key binding opens every component's dependencies");
    assert.doesNotThrow(() => tab.panel(colors, cx));
    tab.command("toggle-deps", cx);
    assert.ok(Object.values(tab.depsOpen).every((v) => !v), "and closes them again");
  }
  const loading = new ProyectoTab();
  loading.root = MONO;
  loading.st = { stack: { loading: true } };
  assert.doesNotThrow(() => loading.panel(colors, cx));
});

test("PRESERVE: the registry refresh stays out of the host (one node process, one request file, names only) and the commands refresh / refresh-deps still work", async () => {
  const src = code(read("proyecto-tab.js"));
  assert.equal((src.match(/(?<![.\w])exec\([^)]*\)/g) ?? []).length, 1);
  const { tab } = await load(MONO);
  const cx = fakeCx();
  tab.command("refresh-deps", cx);
  await settle(cx);
  assert.equal(tab.st.deps.loading, false);
  const before = tab.gen;
  tab.command("refresh", cx);
  await settle(cx);
  assert.equal(tab.gen, before + 1);
  assert.equal(tab.st.stack.data.proyecto.shape, "monorepo");
});

test("rowsOf analyses a (package, range, installed) once even when several components share it (the host is slow: a QA copy must not cost double)", () => {
  const tab = new ProyectoTab();
  let reads = 0;
  const data = { latest: "2.0.0", tags: { latest: "2.0.0" }, deprecated: {}, get versions() { reads++; return ["1.0.0", "1.5.0", "2.0.0"]; } };
  const dep = { name: "left-pad", spec: "^1.0.0", dev: false, kind: "dependencies", local: false, installed: "1.0.0", cacheKey: "left-pad" };
  const groups = ["a", "b", "c"].map((k) => ({ key: k, dir: k, label: k, tree: "", eco: "npm", file: "package.json", name: "", lock: null, deps: [dep] }));
  const { tables } = tab.rowsOf(groups, new Map([["left-pad", { data, fetchedAt: 1 }]]));
  const three = reads;
  assert.deepEqual(tables.map((t) => t.rows[0].badge), ["major", "major", "major"]);
  assert.deepEqual(tables.map((t) => t.rows[0].latest), ["2.0.0", "2.0.0", "2.0.0"]);
  const one = (() => { let r = 0; const d2 = { ...data, get versions() { r++; return ["1.0.0", "1.5.0", "2.0.0"]; } }; new ProyectoTab().rowsOf([groups[0]], new Map([["left-pad", { data: d2, fetchedAt: 1 }]])); return r; })();
  assert.equal(three, one, "three components cost the same as one");
});
