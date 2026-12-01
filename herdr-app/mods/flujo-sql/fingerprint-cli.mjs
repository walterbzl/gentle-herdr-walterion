// fingerprint-cli.mjs <project root>: prints one JSON line `{"fp":"...","files":N,"ms":N}` and exits 0 (T38b, C36 item 9).
// The fingerprint is a hash of path | size | mtime of every file the SQL scan reads (the same walk as scan.js: .sql files,
// code under src/, READMEs; no hidden folder, never `.env*`) plus the mod's own *.js files, so editing the detector also
// invalidates the cache. It reads no file CONTENT and touches no database. (scan-cli.mjs uses the same fingerprint.)
import { fingerprintOf } from "./cliio.mjs";

const root = process.argv[2];
if (!root) { console.error("uso: node fingerprint-cli.mjs <carpeta del proyecto>"); process.exit(2); }
const t0 = Date.now();
const { fp, files } = await fingerprintOf(root);
console.log(JSON.stringify({ fp, files, ms: Date.now() - t0 }));
