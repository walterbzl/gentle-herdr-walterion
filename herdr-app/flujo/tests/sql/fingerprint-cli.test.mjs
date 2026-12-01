// flujo-sql/fingerprint-cli.mjs, T38b (C36 item 9): the cheap fingerprint the SQL cache is validated with. Runs the real CLI
// over a scratch project in the system temp folder (removed at the end). Read-only over the project; no content is read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const CLI = path.join(mods, "flujo-sql", "fingerprint-cli.mjs");
const C = await import(pathToFileURL(path.join(mods, "flujo-sql", "scancache.js")).href);
const run = promisify(execFile);

const fp = async (root) => {
  const { stdout } = await run(process.execPath, [CLI, root], { timeout: 30000 });
  return { out: C.parseFingerprintOutput(stdout), json: JSON.parse(stdout.trim().split(/\r?\n/).pop()) };
};

test("CLI: stable for an untouched project; changes with a .sql, a src file or a README; ignores other files and .env", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "t38b-fp-"));
  try {
    await fs.mkdir(path.join(dir, "db"), { recursive: true });
    await fs.mkdir(path.join(dir, "src"), { recursive: true });
    await fs.writeFile(path.join(dir, "db", "a.sql"), "CREATE VIEW a AS SELECT 1;");
    await fs.writeFile(path.join(dir, "src", "x.ts"), "export const x = 1;");
    await fs.writeFile(path.join(dir, "README.md"), "# demo");
    const a = await fp(dir);
    assert.ok(a.out, "prints a fingerprint");
    assert.equal(a.json.files, 3);
    assert.equal((await fp(dir)).out, a.out, "same project, same fingerprint");

    await fs.writeFile(path.join(dir, "logo.png"), "x");
    await fs.writeFile(path.join(dir, ".env"), "SECRET=1");
    assert.equal((await fp(dir)).out, a.out, "a png and a .env are not part of the scan");

    await fs.writeFile(path.join(dir, "db", "a.sql"), "CREATE VIEW a AS SELECT 22;"); // bigger file
    const b = await fp(dir);
    assert.notEqual(b.out, a.out, "edited .sql");
    await fs.writeFile(path.join(dir, "src", "y.ts"), "export const y = 2;");
    const c = await fp(dir);
    assert.notEqual(c.out, b.out, "new code file");
    await fs.writeFile(path.join(dir, "README.md"), "# demo changed");
    assert.notEqual((await fp(dir)).out, c.out, "README");
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("CLI: no argument -> exit 2 with a Spanish usage line; unknown folder -> a fingerprint of nothing, exit 0", async () => {
  await assert.rejects(run(process.execPath, [CLI]), (e) => e.code === 2 && /uso:/.test(e.stderr));
  const r = await fp(path.join(os.tmpdir(), "t38b-no-existe-" + Date.now()));
  assert.ok(r.out);
  assert.equal(r.json.files, 0);
});
