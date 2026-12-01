// github/ver.mjs: `gh pr view` / `gh issue view` of one item as TEXT, for the floating window of the PRs and Issues tabs (gentle-unico T26 / S26). Read-only.
//   node ver.mjs <pr|issue> <number> <owner/repo>      (issues also pass --comments)
// gh prints a machine format when its output is not a terminal; GH_FORCE_TTY makes it print what a person reads (markdown rendered); the colours and hyperlinks are removed here.
// Runs with the ACTIVE gh account only (nothing is switched, no token is read). stdout: the text; exit 0, or the gh exit code with its message on stdout.
import { spawnSync } from "node:child_process";

const [kind, number, slug] = process.argv.slice(2);
const n = Number(number);
if (!["pr", "issue"].includes(kind) || !Number.isInteger(n) || n <= 0 || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(slug))) {
  process.stdout.write("uso: node ver.mjs <pr|issue> <número> <owner/repo>\n");
  process.exit(2);
}
const args = [kind, "view", String(n), "--repo", slug, ...(kind === "issue" ? ["--comments"] : [])];
const r = spawnSync("gh", args, { encoding: "utf8", env: { ...process.env, GH_FORCE_TTY: "100", GH_PAGER: "cat", GH_PROMPT_DISABLED: "1" }, maxBuffer: 8 * 1024 * 1024, timeout: 25000, windowsHide: true });
// OSC sequences (hyperlinks) first, then CSI (colours), then carriage returns
export const plain = (s) => String(s ?? "").replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "").replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "").replace(/[ \t]+$/gm, "");
if (r.error) { process.stdout.write(`gh no está disponible: ${r.error.code === "ENOENT" ? "no está instalado" : r.error.message}\n`); process.exit(1); }
const out = plain(r.stdout).trimEnd();
const err = plain(r.stderr).trim();
process.stdout.write(`${out || err || "(sin salida)"}\n`);
process.exit(r.status ?? 1);
