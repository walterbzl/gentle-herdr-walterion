// flujo-sql/scan.js: reads a project folder (through an injected `reader`, read-only) and assembles the SQL catalog:
// definitions (defs.js), where each one is used (uses.js), what is called without a local definition, and the psql
// target found in the README (calls.js). Never touches a database, never opens `.env*`. Tested in flujo/tests/sql/.
//
// reader: { read(path): Promise<string|null>, list(path): Promise<[{ name, dir, size?, mtime? }]> } (size/mtime only for the
//         fingerprint CLI; the host reader leaves them out)
// opts:   { onProgress?({ phase, done, total }), yieldFn?(): Promise<void>, maxDepth?, maxDirs?, maxFileBytes?,
//           budgetMs? (work between yields, default 8), concurrency? (files read ahead, default 8), now?() }
//
// T38b (C36 item 2): the screen is handed back by TIME BUDGET (~8 ms of work between yields; in the host one yield costs
// ~24 ms, so yielding after every parsed file made a large project take 6 s for ~150 ms of work) and files are read with a pool of 8
// (read ahead, handled in order, so the result is the same as with one at a time).

import { buildCatalog, classifyPath, parseSqlFile, stripComments } from "./defs.js";
import { createUsageScanner, sqlCallers, CODE_FILE, isTestFile } from "./uses.js";
import { psqlTargets } from "./calls.js";
import { hash53 } from "./scancache.js";

export const BUDGET_MS = 8;
export const READ_POOL = 8;

// -> async tick(): yields (through `yieldFn`) only when `budgetMs` has passed since the last yield (or the start).
// Resolves to true when it yielded.
export function budgetYielder(yieldFn, budgetMs = BUDGET_MS, now = Date.now) {
  let last = now();
  const tick = async () => {
    if (now() - last < budgetMs) return false;
    const t = now();
    await yieldFn();
    last = now();
    tick.yields++;
    tick.waited += last - t; // how long the screen kept the control: the cost of yielding, for the stats line
    return true;
  };
  tick.yields = 0;
  tick.waited = 0;
  return tick;
}

// Starts read(item) for up to `n` items ahead and hands every result to handle(item, value, index) strictly in order.
// A read that throws gives null.
export async function eachPrefetch(items, n, read, handle, meter) {
  const pending = [];
  let next = 0;
  const fill = () => {
    while (pending.length < n && next < items.length) {
      const item = items[next++];
      pending.push(Promise.resolve().then(() => read(item)).catch(() => null));
    }
  };
  fill();
  for (let i = 0; i < items.length; i++) {
    const t = meter ? Date.now() : 0;
    const value = await pending.shift();
    if (meter) meter.waited += Date.now() - t; // time spent waiting for a read that was not done yet
    fill();
    await handle(items[i], value, i);
  }
}

const SKIP_DIR = /^(?:node_modules|dist|build|out|coverage|vendor|target|bin|obj|uploads?|_?respaldos?|_?backups?|_?old|bak|tmp|temp|__pycache__|venv|env|bower_components|jspm_packages|storybook-static)$/i;
const PRIMARY_NAMES = ["main", "master", "trunk"];

const firstSeg = (rel) => (rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : "");
const baseName = (rel) => rel.slice(rel.lastIndexOf("/") + 1).toLowerCase();

// A project folder that holds one worktree per branch (`main/`, `QA/`, `desarrollo/`) has the same SQL files in each. When a
// top-level folder shares at least half of the smaller side's definition files (same file name) with the primary one
// (`main`, else the one with most files), it is a branch copy: -> { keep: Set(top-level names), dropped: [names] }.
export function pickTrees(sqlRels) {
  const groups = new Map();
  for (const rel of sqlRels) {
    if (classifyPath(rel).rank < 0) continue;
    const g = firstSeg(rel);
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, new Set());
    groups.get(g).add(baseName(rel));
  }
  const names = [...groups.keys()];
  if (names.length < 2) return { keep: new Set(names), dropped: [] };
  const primary = PRIMARY_NAMES.map((n) => names.find((x) => x.toLowerCase() === n)).find(Boolean)
    ?? names.sort((a, b) => groups.get(b).size - groups.get(a).size || (a < b ? -1 : 1))[0];
  const keep = new Set([primary]);
  const dropped = [];
  for (const n of names) {
    if (n === primary) continue;
    const mine = [...groups.get(n)];
    const shared = mine.filter((p) => groups.get(primary).has(p)).length;
    if (mine.length && shared / Math.min(mine.length, groups.get(primary).size) >= 0.5) dropped.push(n); else keep.add(n);
  }
  return { keep, dropped: dropped.sort() };
}
const join = (a, b) => `${String(a).replace(/[\\/]+$/, "")}/${b}`;
const dirOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");

const defaultYield = () => new Promise((r) => (typeof setImmediate === "function" ? setImmediate(r) : setTimeout(r, 0)));

// Walks `root`: .sql files anywhere, code files only under a `src` folder, README files. Hidden folders and
// `.env*` files are never entered / listed.
export async function listProject(root, reader, { maxDepth = 9, maxDirs = 6000, yieldFn = defaultYield, budgetMs = BUDGET_MS, now = Date.now } = {}) {
  const base = String(root).replace(/\\/g, "/").replace(/\/+$/, "");
  const sql = [];
  const code = [];
  const readmes = [];
  let meta; // rel -> "size:mtime", only when the reader reports them (the fingerprint CLI)
  const tick = budgetYielder(yieldFn, budgetMs, now);
  let dirs = 0;
  let truncated = false;
  const stack = [{ rel: "", depth: 0, inSrc: false }];
  while (stack.length) {
    const d = stack.pop();
    if (dirs >= maxDirs) { truncated = true; break; }
    dirs++;
    await tick();
    const entries = await reader.list(d.rel ? join(base, d.rel) : base);
    for (const e of entries) {
      const name = e.name;
      if (name.startsWith(".")) continue; // .git, .env*, .vscode, .agents ...
      const rel = d.rel ? `${d.rel}/${name}` : name;
      if (e.dir) {
        if (SKIP_DIR.test(name) || d.depth + 1 > maxDepth) continue;
        stack.push({ rel, depth: d.depth + 1, inSrc: d.inSrc || name === "src" });
      } else {
        const into = /\.sql$/i.test(name) ? sql
          : d.inSrc && CODE_FILE.test(name) && !/\.d\.ts$/i.test(name) ? code
            : /^readme(?:\.md|\.txt)?$/i.test(name) ? readmes : null;
        if (!into) continue;
        into.push(rel);
        if (e.mtime !== undefined) (meta ??= new Map()).set(rel, `${e.size ?? ""}:${e.mtime}`);
      }
    }
  }
  sql.sort();
  code.sort();
  return { base, sql, code, readmes, dirs, truncated, ...(meta ? { meta } : {}) };
}

// A short string that changes when any file the scan reads is added, removed, resized or touched (needs a list made with a
// reader that reports size/mtime). Not a content hash: it is the cheap check the cache is validated with.
export function fingerprintList(list) {
  const parts = [];
  for (const k of ["sql", "code", "readmes"]) for (const rel of list[k]) parts.push(`${k[0]}|${rel}|${list.meta?.get(rel) ?? ""}`);
  return hash53(parts.join("\n")).toString(36) + hash53(String(parts.length), 7).toString(36);
}

// -> { root, objects: [object + uses], undefined: [...], psql: [{host,port,db}], stats }
export async function scanProject(root, reader, opts = {}) {
  const t0 = Date.now();
  const progress = opts.onProgress ?? (() => {});
  const yieldFn = opts.yieldFn ?? defaultYield;
  const now = opts.now ?? Date.now;
  const pool = Math.max(1, opts.concurrency ?? READ_POOL);
  const tick = budgetYielder(yieldFn, opts.budgetMs ?? BUDGET_MS, now);
  const maxFileBytes = opts.maxFileBytes ?? 1_500_000;
  progress({ phase: "listando", done: 0, total: 0 });
  const list = await listProject(root, reader, { ...opts, yieldFn });
  const tList = Date.now() - t0;
  const abs = (rel) => join(list.base, rel);
  const trees = pickTrees(list.sql);
  const inDropped = (rel) => trees.dropped.includes(firstSeg(rel));
  list.sql = list.sql.filter((r) => !inDropped(r));
  list.code = list.code.filter((r) => !inDropped(r));

  // definitions
  const files = [];
  const defRels = list.sql.filter((rel) => classifyPath(rel).rank >= 0);
  const meter = { waited: 0 };
  await eachPrefetch(defRels, pool, (rel) => reader.read(abs(rel)), async (rel, text, n) => {
    if (text != null && text.length <= maxFileBytes && /\bCREATE\b|\bDROP\b/i.test(text)) files.push({ rel, ops: parseSqlFile(text) });
    if (await tick()) progress({ phase: "definiciones", done: n + 1, total: defRels.length, detail: rel });
  }, meter);
  const tDefs = Date.now() - t0 - tList;
  const cat = buildCatalog(files);

  // usages: the folders of the one-per-file definitions hold catalogs/orders of names, not code that uses them
  const defDirs = [...new Set(cat.objects.filter((o) => classifyPath(o.file).group === "definiciones").map((o) => dirOf(o.file)))];
  const names = new Map(cat.objects.map((o) => [o.key, o.name]));
  const scanner = createUsageScanner(names, { skipDirs: defDirs.map((d) => `${d}/`) });
  // Test files are most of the bytes and are hidden by default: with `deferTests` they are read after the result is out
  // (`result.finishTests()`), so the tab shows its list as soon as the application code is done.
  const testFiles = opts.deferTests ? list.code.filter((r) => isTestFile(r)) : [];
  const codeNow = opts.deferTests ? list.code.filter((r) => !isTestFile(r)) : list.code;
  const slow = [];
  const scanFiles = async (rels, phase) => {
    await eachPrefetch(rels, pool, (rel) => reader.read(abs(rel)), async (rel, text, k) => {
      if (text != null && text.length <= maxFileBytes) {
        const t1 = Date.now();
        scanner.add({ rel, text, test: isTestFile(rel) });
        const ms = Date.now() - t1;
        if (ms > 50) { slow.push({ rel, ms, bytes: text.length }); slow.sort((a, b) => b.ms - a.ms); slow.length = Math.min(slow.length, 3); }
      }
      if (await tick()) progress({ phase, done: k + 1, total: rels.length, detail: rel });
    }, meter);
  };
  await scanFiles(codeNow, "usos");
  const callers = sqlCallers(cat.objects, stripComments);
  const attach = () => {
    const found = scanner.result();
    for (const o of cat.objects) o.uses = found.uses.get(o.key) ?? [];
    return found;
  };
  for (const o of cat.objects) { o.calledBy = callers.get(o.key) ?? []; o.abs = abs(o.file); }
  const found = attach();

  // psql hint: the README of the root and of the folders above the definitions (host / port / database only)
  const ancestors = new Set([""]);
  for (const o of cat.objects) { let d = dirOf(o.file); while (d) { ancestors.add(d); d = dirOf(d); } }
  const readmeTexts = [];
  for (const rel of list.readmes.filter((r) => ancestors.has(dirOf(r))).slice(0, 8)) {
    const text = await reader.read(abs(rel));
    if (text) readmeTexts.push(text);
  }
  const result = {
    root: list.base,
    objects: cat.objects,
    undefined: found.undefined,
    psql: psqlTargets(readmeTexts),
    pendingTests: testFiles.length,
    stats: { sqlFiles: list.sql.length, definitionFiles: cat.files, codeFiles: found.filesScanned, dirs: list.dirs, truncated: list.truncated, branchCopies: trees.dropped, ms: Date.now() - t0, phases: { list: tList, definitions: tDefs, usages: Date.now() - t0 - tList - tDefs }, yields: tick.yields, yieldMs: tick.waited, readWaitMs: meter.waited, slow },
  };
  // reads the deferred test files and adds their usages (flagged `test`) to the same result
  result.finishTests = async () => {
    if (!testFiles.length) return result;
    await scanFiles(testFiles, "tests");
    const f = attach();
    result.undefined = f.undefined;
    result.pendingTests = 0;
    result.stats.codeFiles = f.filesScanned;
    return result;
  };
  return result;
}
