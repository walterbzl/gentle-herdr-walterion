// flujo-sql/scan.js over the fixture project (flujo/tests/sql/fixtures/proj) and in-memory trees. Read-only.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const S = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-sql", "scan.js")).href);
const FIX = path.join(here, "fixtures", "proj");

const diskReader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};
// an in-memory tree: { "a/b.sql": "text" } -> reader (also records every path it was asked to read in `reads`)
function memReader(files) {
  const reads = [];
  return {
    reads,
    async read(p) { reads.push(p); return files[p.replace(/^\/root\//, "")] ?? null; },
    async list(p) {
      const dir = p.replace(/^\/root\/?/, "");
      const seen = new Map();
      for (const f of Object.keys(files)) {
        if (dir && !f.startsWith(`${dir}/`)) continue;
        const rest = dir ? f.slice(dir.length + 1) : f;
        const [head, ...tail] = rest.split("/");
        seen.set(head, tail.length > 0);
      }
      return [...seen].map(([name, isDir]) => ({ name, dir: isDir }));
    },
  };
}
const get = (r, name) => r.objects.find((o) => o.name === name);

test("fixture project: objects by type, usages, calledBy, undefined-local, psql target", async () => {
  const r = await S.scanProject(FIX, diskReader);
  const kinds = {};
  for (const o of r.objects) kinds[o.kind] = (kinds[o.kind] || 0) + 1;
  assert.deepEqual(kinds, { function: 2, procedure: 1, view: 3, trigger: 2 });
  assert.deepEqual(r.objects.map((o) => o.name).sort(), [
    "adq_fn_listar_cosas", "adq_spc_crear_cosa", "adq_trg_sincronizar_cosa", "adq_vw_cosa", "mv_resumen", "rc_proc_c_get_algo", "trg_auditar_algo", "vista_algo",
  ].sort());

  const listar = get(r, "adq_fn_listar_cosas");
  const code = listar.uses.filter((u) => !u.comment && !u.test);
  assert.deepEqual(code.map((u) => [u.file, u.line]), [["back/src/repo.ts", 4]]);
  assert.deepEqual(listar.uses.filter((u) => u.comment).map((u) => [u.file, u.line]), [["back/src/repo.ts", 3]]);
  assert.deepEqual(listar.calledBy.map((k) => k.name), ["adq_spc_crear_cosa"], "the procedure's body calls it");

  const vista = get(r, "adq_vw_cosa");
  assert.deepEqual(vista.uses.map((u) => [u.file, u.test]), [["back/src/repo.test.ts", true]], "only used in a test");
  assert.deepEqual(vista.calledBy.map((k) => k.name), ["adq_fn_listar_cosas"], "a view is called by the function that reads it");

  const algo = get(r, "rc_proc_c_get_algo");
  assert.deepEqual(algo.uses.map((u) => [u.file, u.line, u.sql]), [["back/src/repo.ts", 8, false]], "config string");
  assert.equal(get(r, "vista_algo").uses[0].line, 8);

  assert.deepEqual(r.undefined.map((u) => [u.name, u.kind, u.uses.map((x) => [x.file, x.line, x.test])]), [
    ["fn_externa_sola", "function", [["back/src/repo.ts", 15, false]]],
    ["rc_proc_c_get_otro", "function", [["back/src/repo.ts", 11, false]]],
    ["spc_externo", "procedure", [["back/src/repo.ts", 14, false]]],
    ["spc_solo_en_tests", "procedure", [["back/src/repo.test.ts", 7, true]]],
    ["vw_externa", "view", [["back/src/repo.ts", 16, false]]],
  ]);

  assert.deepEqual(r.psql, [{ host: "localhost", port: "5433", db: "MiBase" }]);
  assert.equal(r.stats.truncated, false);
  assert.equal(r.stats.codeFiles, 2);
  assert.equal(r.objects.every((o) => o.abs.endsWith(o.file)), true);
});

test("the files under bd/definiciones are not scanned for usage; hidden dirs, node_modules and .env* are never entered or read", async () => {
  const files = {
    "src/bd/definiciones/f_a.sql": "CREATE FUNCTION f_a() RETURNS int LANGUAGE sql AS 'select 1';",
    "src/bd/definiciones/orden.ts": "export const ORDEN = ['f_a'];",
    "src/x.ts": "q('SELECT f_a()')",
    "node_modules/pkg/src/y.js": "q('SELECT f_a()')",
    ".git/src/z.js": "q('SELECT f_a()')",
    ".env": "SECRETO=1",
    ".env.local": "SECRETO=2",
    "src/.env.ts": "SECRETO=3",
    ".hidden/src/h.ts": "q('SELECT f_a()')",
    "dist/src/d.js": "q('SELECT f_a()')",
  };
  const rd = memReader(files);
  const r = await S.scanProject("/root", rd);
  assert.deepEqual(get(r, "f_a").uses.map((u) => u.file), ["src/x.ts"]);
  assert.equal(rd.reads.some((p) => /\.env|node_modules|\.git|\.hidden|dist/.test(p)), false, `never read: ${rd.reads.join(", ")}`);
});

test("branch copies: a top-level folder that repeats the SQL files of main/ is ignored (and its code too)", async () => {
  const fn = (n) => `CREATE FUNCTION ${n}() RETURNS int LANGUAGE sql AS 'select 1';`;
  const mk = (top) => ({
    [`${top}/db/migrations/001_a.sql`]: fn("fa"),
    [`${top}/db/migrations/002_b.sql`]: fn("fb"),
    [`${top}/src/x.ts`]: `q('SELECT fa() /* ${top} */')`,
  });
  const r = await S.scanProject("/root", memReader({ ...mk("main"), ...mk("QA"), ...mk("desarrollo") }));
  assert.deepEqual(r.stats.branchCopies, ["QA", "desarrollo"]);
  assert.deepEqual(r.objects.map((o) => [o.name, o.file]), [["fa", "main/db/migrations/001_a.sql"], ["fb", "main/db/migrations/002_b.sql"]]);
  assert.deepEqual(get(r, "fa").uses.map((u) => u.file), ["main/src/x.ts"]);
  // different projects side by side are kept
  const two = await S.scanProject("/root", memReader({ "api/db/migrations/001.sql": fn("fa"), "otro/db/migrations/009.sql": fn("fz") }));
  assert.deepEqual(two.stats.branchCopies, []);
  assert.equal(two.objects.length, 2);
});

test("pickTrees: main wins over larger copies; otherwise the folder with most files", () => {
  assert.deepEqual(S.pickTrees(["QA/a.sql", "QA/b.sql", "QA/c.sql", "main/a.sql"]), { keep: new Set(["main"]), dropped: ["QA"] });
  const t = S.pickTrees(["x/a.sql", "x/b.sql", "y/a.sql"]);
  assert.deepEqual([...t.keep], ["x"]);
  assert.deepEqual(t.dropped, ["y"]);
  assert.deepEqual(S.pickTrees(["a.sql", "b.sql"]).dropped, []);
});

test("an empty project (no SQL anywhere) scans to an empty catalog; progress is reported and the yield hook is used", async () => {
  const steps = [];
  let yields = 0;
  const files = {};
  for (let i = 0; i < 40; i++) files[`src/f${i}.ts`] = "export const a = 1;";
  // T38b: the yield is by time budget (8 ms), not every 12 files: a clock that moves 1 ms per reading makes ~5 slices
  let clock = 0;
  const r = await S.scanProject("/root", memReader(files), { onProgress: (p) => steps.push(p.phase), yieldFn: async () => { yields++; }, now: () => (clock += 1) });
  assert.deepEqual(r.objects, []);
  assert.deepEqual(r.undefined, []);
  assert.deepEqual(r.psql, []);
  assert.ok(steps.includes("listando") && steps.includes("usos"));
  assert.ok(yields >= 3, `yielded ${yields} times while scanning 40 files`);
});

test("a huge .sql (dump) is skipped; a .sql without CREATE/DROP is not parsed", async () => {
  const big = `CREATE FUNCTION f_grande() RETURNS int LANGUAGE sql AS 'select 1';${" ".repeat(200)}`;
  const r = await S.scanProject("/root", memReader({ "a/001.sql": big, "a/002.sql": "INSERT INTO t VALUES (1);" }), { maxFileBytes: 100 });
  assert.deepEqual(r.objects, []);
  assert.equal(r.stats.definitionFiles, 0);
});

test("deferTests: the first result has no test usages; finishTests() adds them and the result equals a normal scan", async () => {
  const first = await S.scanProject(FIX, diskReader, { deferTests: true });
  const vista = () => first.objects.find((o) => o.name === "adq_vw_cosa");
  assert.equal(first.pendingTests, 1);
  assert.deepEqual(vista().uses, [], "the only usage is in repo.test.ts: not read yet");
  assert.equal(first.undefined.some((u) => u.name === "spc_solo_en_tests"), false);
  assert.equal(first.stats.codeFiles, 1);
  assert.equal(await first.finishTests(), first);
  assert.equal(first.pendingTests, 0);
  const full = await S.scanProject(FIX, diskReader);
  const strip = (r) => JSON.stringify({ o: r.objects.map((o) => [o.name, o.uses]), u: r.undefined, n: r.stats.codeFiles });
  assert.equal(strip(first), strip(full));
  assert.equal((await S.scanProject(FIX, diskReader, { deferTests: true })).pendingTests, 1);
  const none = await S.scanProject("/root", memReader({ "src/a.ts": "export const a = 1;" }), { deferTests: true });
  assert.equal(none.pendingTests, 0);
  assert.equal(await none.finishTests(), none, "nothing deferred: finishTests is a no-op");
});
