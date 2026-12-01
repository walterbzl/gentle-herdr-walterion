// projectio.js: the file system the project rule (project.js, C30) probes: existence, folder names, text read/write.
// The same file lives in every consumer mod (flujo/tests/project/copies.test.mjs asserts it). Kept out of the mods'
// main.js on purpose: flujo-api's static guard forbids any writeTextFile in main.js (the token is never persisted). Written
// through here: the registry flujo/tabs.json ({tabId: root}) and, for the one-time migration of the old leaf-only
// per-project files (project.js `migrateProjectData`, B-M2), the copies and removals it needs (mkdirp, unlink, rmdir, isDir).
import * as fs from "fs/promises";
import { writeTextFile } from "herdr";

export const projectIo = {
  exists: (p) => fs.exists(p),
  readdir: async (p) => (await fs.readdir(p)).map(String),
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  writeText: async (p, text, expected) => {
    if (expected === null) await fs.mkdir(String(p).replace(/[\\/][^\\/]*$/, ""), { recursive: true }); // a new file: its folder may not exist yet
    return writeTextFile(p, text, expected);
  },
  mkdirp: (p) => fs.mkdir(p, { recursive: true }),
  unlink: (p) => fs.unlink(p),
  rmdir: (p) => fs.rmdir(p),
  isDir: async (p) => {
    try {
      const parent = String(p).replace(/[\\/][^\\/]*$/, "");
      const name = String(p).split(/[\\/]/).pop();
      return Boolean((await fs.readdir(parent, { withFileTypes: true })).find((d) => d.name === name)?.isDirectory());
    } catch { return false; }
  },
};
