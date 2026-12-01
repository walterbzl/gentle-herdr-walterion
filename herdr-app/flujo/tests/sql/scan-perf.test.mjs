// flujo-sql/scan.js, T38b (C36 item 2): the scan yields by TIME BUDGET (not after every file), reads files with a pool of 8
// (results identical and in order), and records a fingerprint (path | size | mtime) of the files it reads. Read-only.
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

// a project with `n` definition files and `m` code files, in memory; `delay(path)` -> ms a read takes
function bigTree(n, m) {
  const files = {};
  for (let i = 0; i < n; i++) files[`db/definiciones/f${i}.sql`] = `/* f${i}\nDescripción: x\n*/\nCREATE OR REPLACE FUNCTION f${i}(a int) RETURNS int LANGUAGE sql AS $$ SELECT a $$;\n`;
  for (let i = 0; i < m; i++) files[`src/c${i}.ts`] = `export const q${i} = "SELECT * FROM f${i % n}(1)";\n`;
  return files;
}
function memReader(files, { delay = () => 0, stats } = {}) {
  let inFlight = 0;
  let maxInFlight = 0;
  const order = [];
  return {
    get maxInFlight() { return maxInFlight; },
    order,
    async read(p) {
      const rel = p.replace(/^\/root\//, "");
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(rel);
      await new Promise((r) => setTimeout(r, delay(rel)));
      inFlight--;
      return files[rel] ?? null;
    },
    async list(p) {
      const dir = p.replace(/^\/root\/?/, "");
      const seen = new Map();
      for (const f of Object.keys(files)) {
        if (dir && !f.startsWith(`${dir}/`)) continue;
        const rest = dir ? f.slice(dir.length + 1) : f;
        const [head, ...tail] = rest.split("/");
        const rel = dir ? `${dir}/${head}` : head;
        seen.set(head, { name: head, dir: tail.length > 0, ...(stats && !tail.length ? stats(rel) : {}) });
      }
      return [...seen.values()];
    },
  };
}
const strip = (r) => JSON.parse(JSON.stringify({ ...r, stats: { ...r.stats, ms: 0, phases: 0, slow: [], yields: 0, yieldMs: 0, readWaitMs: 0 } }));

test("budgetYielder: yields only once the time budget is spent, then starts a new budget", async () => {
  let t = 0;
  let yields = 0;
  const tick = S.budgetYielder(async () => { yields++; }, 8, () => t);
  for (let i = 0; i < 20; i++) { t += 1; await tick(); } // 20 ms of "work" in 1 ms steps
  assert.equal(yields, 2, "8 ms budget: yields at 8 and 16 ms, not at every step");
  t += 100;
  assert.equal(await tick(), true, "a long gap yields at once");
  assert.equal(yields, 3);
  assert.equal(await tick(), false, "and the budget restarts after a yield");
});

test("scanProject: no yield per parsed file any more (fast clock = no yield at all)", async () => {
  let yields = 0;
  const r = await S.scanProject(FIX, diskReader, { yieldFn: async () => { yields++; }, now: () => 0 });
  assert.equal(yields, 0, "the fixture scan fits in one budget slice");
  assert.ok(r.objects.length >= 8);
});

test("scanProject: with a slow clock it yields about once per budget slice, never per file", async () => {
  const files = bigTree(60, 60);
  let clock = 0;
  let yields = 0;
  const r = await S.scanProject("/root", memReader(files), { yieldFn: async () => { yields++; }, now: () => (clock += 1), budgetMs: 8 });
  assert.equal(r.objects.length, 60);
  assert.ok(yields >= 1, "it does hand the screen back");
  const calls = clock; // the clock advances 1 per reading, so `calls / 8` bounds the slices
  assert.ok(yields <= Math.ceil(calls / 8) + 1, `${yields} yields for ${calls} clock reads`);
  assert.ok(yields < 60 + 60, "far fewer than one per file");
});

test("scanProject: files are read with a pool of 8 (several reads in flight, never more than 8)", async () => {
  const files = bigTree(40, 40);
  const reader = memReader(files, { delay: () => 3 });
  await S.scanProject("/root", reader, { yieldFn: async () => {} });
  assert.ok(reader.maxInFlight > 1, `reads overlapped (max ${reader.maxInFlight})`);
  assert.ok(reader.maxInFlight <= 8, `at most 8 in flight (max ${reader.maxInFlight})`);
});

test("scanProject: the pool changes nothing in the result, whatever order the reads finish in", async () => {
  const files = bigTree(30, 30);
  const base = strip(await S.scanProject("/root", memReader(files), { concurrency: 1, yieldFn: async () => {} }));
  const wild = strip(await S.scanProject("/root", memReader(files, { delay: (rel) => (rel.length * 7) % 11 }), { yieldFn: async () => {} }));
  assert.deepEqual(wild, base);
});

test("scanProject: a read that fails (null) is skipped like before; the rest is intact", async () => {
  const files = bigTree(6, 6);
  const reader = memReader(files);
  const flaky = { ...reader, async read(p) { if (p.endsWith("f2.sql")) throw new Error("boom"); return reader.read(p); }, list: reader.list };
  const r = await S.scanProject("/root", flaky, { yieldFn: async () => {} });
  assert.equal(r.objects.length, 5);
});

test("eachPrefetch: handles in order, at most n reads ahead", async () => {
  const seen = [];
  let ahead = 0;
  let maxAhead = 0;
  await S.eachPrefetch([1, 2, 3, 4, 5, 6, 7], 3, async (x) => { ahead++; maxAhead = Math.max(maxAhead, ahead); await new Promise((r) => setTimeout(r, 10 - x)); return x * 10; },
    async (x, v) => { ahead--; seen.push([x, v]); });
  assert.deepEqual(seen.map((s) => s[0]), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(seen.map((s) => s[1]), [10, 20, 30, 40, 50, 60, 70]);
  assert.ok(maxAhead <= 3);
});

test("fingerprint: the same for the same files, different when a relevant file changes, grows, appears or goes", async () => {
  const files = { "db/a.sql": "CREATE VIEW a AS SELECT 1;", "src/x.ts": "1", "README.md": "r", "logo.png": "x" };
  const meta = { "db/a.sql": { size: 10, mtime: 1000 }, "src/x.ts": { size: 1, mtime: 2000 }, "README.md": { size: 1, mtime: 3000 }, "logo.png": { size: 9, mtime: 4000 } };
  const fp = async (f, m) => S.fingerprintList(await S.listProject("/root", memReader(f, { stats: (rel) => m[rel] ?? { size: 0, mtime: 0 } }), { yieldFn: async () => {} }));
  const base = await fp(files, meta);
  assert.match(base, /^[0-9a-z]+$/);
  assert.equal(await fp(files, meta), base, "deterministic");
  assert.notEqual(await fp(files, { ...meta, "db/a.sql": { size: 10, mtime: 1001 } }), base, "mtime of a .sql");
  assert.notEqual(await fp(files, { ...meta, "src/x.ts": { size: 2, mtime: 2000 } }), base, "size of a code file");
  assert.notEqual(await fp({ ...files, "db/b.sql": "x" }, { ...meta, "db/b.sql": { size: 1, mtime: 1 } }), base, "a new .sql");
  assert.notEqual(await fp({ "db/a.sql": files["db/a.sql"], "src/x.ts": "1", "logo.png": "x" }, meta), base, "a file that goes (README.md)");
  assert.equal(await fp(files, { ...meta, "logo.png": { size: 99, mtime: 9 } }), base, "an irrelevant file (png) does not matter");
});

test("fingerprint: a reader without size/mtime (the host reader) still lists, and gives no meta", async () => {
  const list = await S.listProject(FIX, diskReader, { yieldFn: async () => {} });
  assert.equal(list.meta, undefined);
  assert.ok(list.sql.length > 0);
});

test("the result survives JSON (it is what the cache stores): same objects, uses and stats after a round trip", async () => {
  const r = await S.scanProject(FIX, diskReader, { yieldFn: async () => {} });
  const back = JSON.parse(JSON.stringify(r));
  const { finishTests, ...rest } = r;
  assert.deepEqual(back, JSON.parse(JSON.stringify(rest)));
  assert.equal(typeof finishTests, "function");
  assert.ok(back.objects.every((o) => Array.isArray(o.uses) && Array.isArray(o.calledBy)));
});
