// consumos.mjs: lists the native review "terminal consumption" records of a repository, read-only, as JSON on stdout:
//   node consumos.mjs <git-common-dir>     (run with the repository as the working folder; the dir may be relative, as `git rev-parse
//                                           --git-common-dir` prints it)
//   -> [{ "target": "sha256:…", "lineage": "review-…", "at": <file time in ms> }, …]  oldest first; [] when there is nothing to read.
// gentle-ai writes one `<sha256>.json` ({ schema, repository, target, lineage }) under
// <git-common-dir>/gentle-ai/review-transactions/terminal-consumption/v1/ when an approved review is consumed by a commit; the file's own
// time is the only time it carries (Herdr's mod fs has no stat, so this small node process reads it). Never writes anything.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = process.argv[2];
const out = [];
if (dir) {
  const base = join(resolve(process.cwd(), dir), "gentle-ai", "review-transactions", "terminal-consumption", "v1");
  let names = [];
  try { names = readdirSync(base).filter((n) => n.endsWith(".json")).slice(0, 2000); } catch { names = []; }
  for (const name of names) {
    try {
      const file = join(base, name);
      const rec = JSON.parse(readFileSync(file, "utf8"));
      if (!rec || typeof rec.lineage !== "string") continue;
      out.push({ target: String(rec.target ?? ""), lineage: rec.lineage, at: Math.floor(statSync(file).mtimeMs) });
    } catch { /* an unreadable or half-written record is skipped */ }
  }
}
out.sort((a, b) => a.at - b.at);
process.stdout.write(JSON.stringify(out));
