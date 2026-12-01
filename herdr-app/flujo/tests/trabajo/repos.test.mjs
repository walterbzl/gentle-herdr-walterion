// gentle-unico T4 / T3 (S7, S6): the Cumplimiento report grouped repo -> component, the compliance badge of a task and the folders a task touches.
// Pure (mods/es-inspector/trabajo/repos.js). Fixtures use fictitious projects.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const R = await import(pathToFileURL(path.join(mod, "trabajo", "repos.js")).href);

const it_ = (key, status, group = "Pruebas mínimas", extra = {}) => ({ key, group, label: key, status, action: status === "ok" || status === "info" ? null : `haz ${key}`, ...extra });
const repos = () => [
  {
    name: "cursos", root: "C:/w/cursos",
    items: [{ key: "file:AGENTS.md", group: "Gentle Shell", label: "AGENTS.md", status: "ok" }, { key: "openspec:0:x", group: "OpenSpec", label: "openspec/", status: "fail", action: "npx degit ..." }, { key: "odd:a:ok", group: "ODD", label: "a", status: "ok" }],
    comps: [
      { key: "0:|backend", label: "backend", path: "C:/w/cursos/backend", role: "backend", headline: "Express 5 · PostgreSQL", tree: "", items: [it_("b1", "fail"), it_("b2", "warn"), it_("b3", "ok")] },
      { key: "0:|frontend", label: "frontend", path: "C:/w/cursos/frontend", role: "frontend", headline: "Vue 3", tree: "", items: [it_("f1", "ok"), it_("f2", "info")] },
    ],
  },
  { name: "otro-repo", root: "C:/w/otro", items: [{ key: "file:AGENTS.md", group: "Gentle Shell", label: "AGENTS.md", status: "ok" }], comps: [] },
];

test("buildCumplimiento: repo -> its groups (OpenSpec, ODD, Gentle Shell...) and its components; counts roll up (info is not counted); failing first with the action", () => {
  const r = R.buildCumplimiento({ sesion: [{ key: "gentle:perfil:sesion", group: "Gentle Shell", label: "perfil", status: "warn", action: "/gentle:profiles" }], repos: repos() });
  assert.deepEqual(r.repos.map((x) => x.name), ["cursos", "otro-repo"]);
  const cursos = r.repos[0];
  assert.deepEqual(cursos.groups.map((g) => g.id), ["openspec", "odd", "gentle"]);
  assert.deepEqual(cursos.comps.map((c) => [c.label, c.counts]), [["backend", { fail: 1, warn: 1, ok: 1 }], ["frontend", { fail: 0, warn: 0, ok: 1 }]]);
  assert.deepEqual(cursos.comps[0].bad.map((i) => [i.mark, i.key]), [["✕", "b1"], ["!", "b2"]]);
  assert.deepEqual(cursos.counts, { fail: 2, warn: 1, ok: 4 }, "repo items + its components");
  assert.deepEqual(r.sesion.counts, { fail: 0, warn: 1, ok: 0 });
  assert.deepEqual(r.counts, { fail: 2, warn: 2, ok: 5 });
});

test("buildCumplimiento: focusing on component keys keeps only those components (their repo stays, repo-level groups go) and says how many were hidden", () => {
  const r = R.buildCumplimiento({ sesion: [], repos: repos(), onlyComps: new Set(["0:|backend"]) });
  assert.deepEqual(r.repos.map((x) => x.name), ["cursos"]);
  assert.deepEqual(r.repos[0].comps.map((c) => c.label), ["backend"]);
  assert.deepEqual(r.repos[0].groups, []);
  assert.deepEqual(r.counts, { fail: 1, warn: 1, ok: 1 });
  assert.equal(r.hiddenComps, 1);
});

test("badgeFor: the worst of the components' items (fail / warn / ok) with the keys to focus; null when no component is known", () => {
  const r = R.buildCumplimiento({ sesion: [], repos: repos() });
  assert.deepEqual(R.badgeFor(r, ["0:|backend"]), { fail: 1, warn: 1, ok: 1, level: "fail", keys: ["0:|backend"] });
  assert.deepEqual(R.badgeFor(r, ["0:|frontend", "0:|backend"]).keys, ["0:|frontend", "0:|backend"]);
  assert.equal(R.badgeFor(r, ["0:|frontend"]).level, "ok");
  assert.equal(R.badgeFor(r, []), null);
  assert.equal(R.badgeFor(r, ["nope"]), null, "a component that is not in the report is no data");
});

test("touchedComps: changed files and edit surfaces -> the deepest component that holds them; a folder above several components touches all of them", () => {
  const rp = [{ root: "C:/w/cursos", comps: [{ key: "r", path: "C:/w/cursos" }, { key: "be", path: "C:/w/cursos/backend" }, { key: "fe", path: "C:/w/cursos/frontend" }] }, { root: "C:/w/otro", comps: [{ key: "o", path: "C:/w/otro" }] }];
  assert.deepEqual(R.touchedComps({ abs: ["C:/w/cursos/backend/src/a.ts", "C:/w/cursos/frontend/src/b.vue"], rel: [] }, rp), ["be", "fe"]);
  assert.deepEqual(R.touchedComps({ abs: ["C:/w/cursos/README.md"], rel: [] }, rp), ["r"], "a file outside every folder component belongs to the repo root component");
  assert.deepEqual(R.touchedComps({ abs: [], rel: ["backend/src"] }, rp), ["be"], "edit surfaces are repository-relative; the root component of ANOTHER repo is not guessed");
  assert.deepEqual(R.touchedComps({ abs: [], rel: ["docs/x.md"] }, rp), ["r"], "inside the first (primary) repo's root component");
  assert.deepEqual(R.touchedComps({ abs: [], rel: ["."] }, rp).sort(), ["be", "fe", "o", "r"].sort(), "a surface that is the repo folder touches every component at or under it, in every repo (repository-relative paths cannot tell the repo)");
  assert.deepEqual(R.touchedComps({ abs: ["c:\\W\\Cursos\\backend\\x.ts".replace(/\\/g, "/")], rel: [] }, rp), ["be"], "case-insensitive on Windows paths");
  assert.deepEqual(R.touchedComps({ abs: [], rel: [] }, rp), []);
});

test("the module is pure: sibling imports only, nothing written or run", () => {
  const text = fs.readFileSync(path.join(mod, "trabajo", "repos.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import\b(?!.*from "\.\/[a-z-]+\.js";)/m.test(text));
  assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text));
});
