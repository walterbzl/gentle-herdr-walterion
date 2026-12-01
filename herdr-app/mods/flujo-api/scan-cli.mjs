// scan-cli.mjs <project root> <cache file> [--force]: brings the API scan cache of a project up to date and prints one JSON
// line `{"status":"fresh"|"scanned","fp":"...","ms":N,"scanMs":N}` (T38b, C36 item 9).
//
// The same detect.js the tab runs, but in node (the host runs JS ~15x slower than node and has to hand the screen back):
// a ~100-endpoint backend takes ~2 s in the tab and ~0.15 s here. The tab calls it with `exec("node", ...)`, then reads the
// cache file (data/cache/api/<slug>.json). `fresh`: the fingerprint of the files the detector reads equals the stored one,
// nothing was scanned. The detector only reads source text (it never reads `.env*`, runs nothing, makes no request); the
// only thing written is the cache file. Exit 0 with a status line, 2 on usage, 1 on a scan failure.
import { fingerprintOf, nodeReader, load } from "./cliio.mjs";

const [root, file, ...flags] = process.argv.slice(2);
if (!root || !file) { console.error("uso: node scan-cli.mjs <carpeta del proyecto> <archivo de caché> [--force]"); process.exit(2); }

const t0 = Date.now();
try {
  const C = await load("scancache.js");
  const { detectProject } = await load("detect.js");
  const { fp } = await fingerprintOf(root);
  const existing = flags.includes("--force") ? null : await C.readCache(file, { kind: "api", root });
  if (existing && C.sameFingerprint(fp, existing.fingerprint)) {
    console.log(JSON.stringify({ status: "fresh", fp, ms: Date.now() - t0, scanMs: 0 }));
  } else {
    const t1 = Date.now();
    const data = await detectProject(root, nodeReader);
    const scanMs = Date.now() - t1;
    if (!(await C.writeCache(file, { kind: "api", root, fingerprint: fp, scannedAt: Date.now(), ms: scanMs, data }))) throw new Error(`no se pudo escribir ${file}`);
    console.log(JSON.stringify({ status: "scanned", fp, ms: Date.now() - t0, scanMs }));
  }
} catch (e) {
  console.error(`error: ${e?.stack ?? e}`);
  process.exit(1);
}
