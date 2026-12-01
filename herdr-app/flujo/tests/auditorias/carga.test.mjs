// gentle-unico T10d: loading agentes/auditorias/ of every repo (auditorias/carga.js) over an in-memory io, and the prompts (auditorias/prompts.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "..", "..", "mods", "es-inspector", "auditorias");
const C = await import(pathToFileURL(path.join(dir, "carga.js")).href);
const Q = await import(pathToFileURL(path.join(dir, "prompts.js")).href);
const fx = (name) => fs.readFileSync(path.join(here, "fixtures", name), "utf8");

const world = {
  "C:/p/api/agentes/auditorias": [["backend_001_20261110.md", fx("backend_001_20261110.md")], ["cerrado_002_20261111.md", fx("cerrado_002_20261111.md")], ["notas.txt", "x"]],
  "C:/p/web/agentes/auditorias": [["libre.md", fx("libre.md")], ["mal.md", null]],
};
const mtimes = { "C:/p/web/agentes/auditorias/libre.md": 1700000000000 };
const io = {
  list: async (d) => (world[d] ? [...world[d].map(([name]) => ({ name, dir: false })), { name: "sub", dir: true }] : null),
  readText: async (p) => { const d = path.posix.dirname(p); const f = path.posix.basename(p); return world[d]?.find(([n]) => n === f)?.[1] ?? null; },
  stat: async (p) => (mtimes[p] ? { mtimeMs: mtimes[p] } : null),
};

test("loads every *.md of agentes/auditorias/ of each repo, newest first, with repo and path; folders and unreadable files are reported", async () => {
  const repos = [{ name: "api", root: "C:\\p\\api" }, { name: "web", root: "C:/p/web/" }, { name: "dup", root: "C:/p/api/" }];
  const r = await C.loadReports({ repos, io });
  assert.deepEqual(r.reports.map((x) => [x.file, x.repo]), [["cerrado_002_20261111.md", "api"], ["backend_001_20261110.md", "api"], ["libre.md", "web"]]);
  assert.equal(r.reports[0].path, "C:/p/api/agentes/auditorias/cerrado_002_20261111.md");
  assert.equal(r.reports[2].ageAt, 1700000000000, "mtime when the name has no date");
  assert.deepEqual(r.folders.map((f) => [f.repo, f.exists, f.count]), [["api", true, 2], ["web", true, 2]], "a repeated root is read once");
  assert.deepEqual(r.errors, ["No se pudo leer mal.md"]);
  assert.equal(C.pendingCount(r.reports), 1);
});

test("no folder: empty list, folder marked missing, no error", async () => {
  const r = await C.loadReports({ repos: [{ name: "x", root: "C:/nada" }], io });
  assert.deepEqual([r.reports, r.errors, r.folders.map((f) => f.exists)], [[], [], [false]]);
  assert.deepEqual((await C.loadReports({ repos: [], io })).reports, []);
  assert.equal(C.pendingCount([]), 0);
});

test("an io that throws does not break the load", async () => {
  const bad = { list: async () => { throw new Error("denied"); }, readText: async () => { throw new Error("x"); } };
  const r = await C.loadReports({ repos: [{ name: "x", root: "C:/p" }], io: bad });
  assert.deepEqual([r.reports.length, r.folders[0].exists], [0, false]);
  const half = { list: async () => [{ name: "a_001_20261101.md", dir: false }], readText: async () => { throw new Error("boom"); } };
  assert.deepEqual((await C.loadReports({ repos: [{ name: "x", root: "C:/p" }], io: half })).errors, ["a_001_20261101.md: boom"]);
});

test("selection: a string or an object from the Workers tab; nothing -> null", () => {
  assert.deepEqual(Q.selectionOf("worker-3"), { name: "worker-3", branch: "", root: "" });
  assert.deepEqual(Q.selectionOf({ worker: "worker-3", branch: "feat/T18", worktree: "C:/w/3" }), { name: "worker-3", branch: "feat/T18", root: "C:/w/3" });
  for (const v of [undefined, null, "", {}, 5, { branch: "x" }]) assert.equal(Q.selectionOf(v), null);
});

test("scope options: project, repos, worker diff and branch; the last two are disabled with a hint until they exist", () => {
  const base = { projectName: "Pedidos", repos: [{ name: "api", root: "C:\\p\\api" }, { name: "web", root: "C:/p/web" }] };
  const none = Q.scopeOptions(base);
  assert.deepEqual(none.map((o) => [o.kind, o.label, Boolean(o.disabled)]), [["project", "Proyecto completo", false], ["repo", "api", false], ["repo", "web", false], ["worker", "diff del worker", true], ["branch", "rama actual", true]]);
  assert.match(none.find((o) => o.kind === "worker").hint, /Workers/);
  const all = Q.scopeOptions({ ...base, selection: { name: "worker-3", branch: "feat/T18", root: "C:/w/3" }, branch: "feat/T18" });
  assert.deepEqual(all.map((o) => [o.label, Boolean(o.disabled)]).slice(-2), [["diff worker-3", false], ["rama feat/T18", false]]);
  assert.match(all[0].text, /todo el proyecto Pedidos/);
  assert.match(all[1].text, /C:\/p\/api/);
});

test("prompts name the skill, the scope and the report; the auditor never asks to fix, the revisor never to change code", () => {
  const scope = { text: "solo el diff del worker worker-3" };
  const a = Q.auditorPrompt(scope);
  assert.match(a, /skill auditor \(\/skill auditor\)/);
  assert.match(a, /solo el diff del worker worker-3/);
  assert.match(a, /agentes\/auditorias\/<nombre>_<NNN>_<AAAAMMDD>\.md/);
  assert.match(a, /no corrijas nada hasta que yo lo pida/);
  const r = Q.revisorPrompt({ report: { file: "backend_001_20261110.md", root: "C:\\p\\api" } });
  assert.match(r, /skill revisor \(\/skill revisor\)/);
  assert.match(r, /agentes\/auditorias\/backend_001_20261110\.md \(repositorio C:\/p\/api\)/);
  assert.match(r, /No cambies código ni hagas commit/);
  assert.match(Q.revisorPrompt({ scope }), /el informe más reciente de agentes\/auditorias\/, alcance: solo el diff/);
  assert.match(Q.auditorPrompt(null), /el repositorio actual/);
  const reports = [{ file: "a", status: "closed" }, { file: "b", status: "pending" }, { file: "c", status: "pending" }];
  assert.equal(Q.reportToReview(reports).file, "b");
  assert.equal(Q.reportToReview([{ file: "a", status: "closed" }]).file, "a");
  assert.equal(Q.reportToReview([]), null);
});
