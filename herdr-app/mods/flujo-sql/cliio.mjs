// cliio.mjs: what the SQL tab's node helpers share (fingerprint-cli.mjs, scan-cli.mjs; T38b). Plain node, no host.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const load = (name) => import(pathToFileURL(path.join(here, name)).href);

// A directory reader for scan.js that also reports size and mtime (one stat per file, in parallel per folder) and can read
// text. Same shape as the host reader in main.js, so the scan code is the very same one.
export const nodeReader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) {
    let ents = [];
    try { ents = await fs.readdir(p, { withFileTypes: true }); } catch { return []; }
    return Promise.all(ents.map(async (e) => {
      if (e.isDirectory()) return { name: e.name, dir: true };
      try { const s = await fs.stat(path.join(p, e.name)); return { name: e.name, dir: false, size: s.size, mtime: Math.floor(s.mtimeMs) }; } catch { return { name: e.name, dir: false, size: 0, mtime: 0 }; }
    }));
  },
};

// "<project files>.<this mod's own js>": editing the detector invalidates the cache too.
export async function fingerprintOf(root) {
  const { listProject, fingerprintList } = await load("scan.js");
  const { hash53 } = await load("scancache.js");
  const list = await listProject(root, nodeReader, { yieldFn: async () => {} });
  const own = [];
  for (const name of (await fs.readdir(here)).filter((n) => /\.(js|mjs)$/.test(n)).sort()) {
    try { const s = await fs.stat(path.join(here, name)); own.push(`${name}:${s.size}:${Math.floor(s.mtimeMs)}`); } catch { /* gone */ }
  }
  return { fp: `${fingerprintList(list)}.${hash53(own.join("|")).toString(36)}`, files: list.sql.length + list.code.length + list.readmes.length };
}
