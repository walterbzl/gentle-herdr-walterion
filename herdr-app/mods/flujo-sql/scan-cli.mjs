// scan-cli.mjs <project root> <cache file> [--force]: brings the SQL scan cache of a project up to date and prints one JSON
// line `{"status":"fresh"|"scanned","fp":"...","ms":N,"scanMs":N}` (T38b, C36 items 2 and 9).
//
// The same scan.js the tab runs, but in node: the host runs JS ~15x slower than node and has to hand the screen back every
// few ms, so a large project takes 3-10 s in the tab and ~0.2 s here. The tab calls it with `exec("node", ...)`, then reads the cache
// file (data/cache/sql/<slug>.json) it just wrote. `fresh`: the fingerprint of the project's files equals the one stored,
// nothing was scanned. Read-only over the project (only .sql, code under src/ and READMEs are read, never `.env*`), writes
// only the cache file, never connects to a database. Exit 0 with a status line, 2 on usage, 1 on a scan failure.
import { fingerprintOf, nodeReader, load } from "./cliio.mjs";

const [root, file, ...flags] = process.argv.slice(2);
if (!root || !file) { console.error("uso: node scan-cli.mjs <carpeta del proyecto> <archivo de caché> [--force]"); process.exit(2); }

const t0 = Date.now();
try {
  const C = await load("scancache.js");
  const { scanProject } = await load("scan.js");
  const { fp } = await fingerprintOf(root);
  const existing = flags.includes("--force") ? null : await C.readCache(file, { kind: "sql", root });
  if (existing && C.sameFingerprint(fp, existing.fingerprint)) {
    console.log(JSON.stringify({ status: "fresh", fp, ms: Date.now() - t0, scanMs: 0 }));
  } else {
    const t1 = Date.now();
    const data = await scanProject(root, nodeReader, { yieldFn: async () => {} }); // no deferred tests: node is fast enough
    const scanMs = Date.now() - t1;
    if (!(await C.writeCache(file, { kind: "sql", root, fingerprint: fp, scannedAt: Date.now(), ms: scanMs, data }))) throw new Error(`no se pudo escribir ${file}`);
    console.log(JSON.stringify({ status: "scanned", fp, ms: Date.now() - t0, scanMs }));
  }
} catch (e) {
  console.error(`error: ${e?.stack ?? e}`);
  process.exit(1);
}
