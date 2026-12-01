// cliio.mjs: what the API tab's node helper shares (scan-cli.mjs; T38b). Plain node, no host.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const load = (name) => import(pathToFileURL(path.join(here, name)).href);

// The reader detect.js takes ({ read, list }), with size and mtime on the listed files (one stat per file, in parallel
// per folder) so the fingerprint can be made without reading any content.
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
  const { fingerprintLines } = await load("detect.js");
  const { hash53 } = await load("scancache.js");
  const lines = await fingerprintLines(root, nodeReader);
  const own = [];
  for (const name of (await fs.readdir(here)).filter((n) => /\.(js|mjs)$/.test(n)).sort()) {
    try { const s = await fs.stat(path.join(here, name)); own.push(`${name}:${s.size}:${Math.floor(s.mtimeMs)}`); } catch { /* gone */ }
  }
  return { fp: `${hash53(lines.join("\n")).toString(36)}${hash53(String(lines.length), 7).toString(36)}.${hash53(own.join("|")).toString(36)}`, files: lines.length };
}
