// notasio.js: the host's file system as the `io` notas.js works with (flujo-agentes S26 / C32). Kept out of main.js like
// projectio.js: it is the only place of this mod that writes files (always under ~/.config/herdr-app/data/notas).
// The host's fs has no stat or rename, so a note's modified time comes from the folder's .notas.json (notas.js) and,
// for notes made elsewhere, from one PowerShell call (`mtimes`) that only runs when the meta does not know them.
import * as fs from "fs/promises";
import { exec, readTextFile, writeTextFile } from "herdr";

const dirOf = (p) => String(p).replace(/\/[^/]*$/, "");

export const notasIo = {
  exists: (p) => fs.exists(p),
  readdir: async (p) => (await fs.readdir(p)).map(String),
  readText: (p) => readTextFile(p), // null when absent; up to 1 MiB, which a note never reaches
  writeText: async (p, text, expected) => {
    await fs.mkdir(dirOf(p), { recursive: true });
    return writeTextFile(p, text, expected); // atomic; rejects when the file no longer holds `expected`
  },
  mkdirp: (p) => fs.mkdir(p, { recursive: true }),
  remove: (p) => fs.unlink(p),
  async mtimes(dir) {
    const q = String(dir).replace(/\//g, "\\").replace(/'/g, "''");
    const script = `Get-ChildItem -LiteralPath '${q}' -Filter *.md -File -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + '|' + ([DateTimeOffset]$_.LastWriteTimeUtc).ToUnixTimeMilliseconds() }`;
    const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 15000 });
    const out = {};
    for (const line of String(r.stdout ?? "").split(/\r?\n/)) {
      const i = line.lastIndexOf("|");
      if (i > 0) out[line.slice(0, i)] = Number(line.slice(i + 1)) || 0;
    }
    return out;
  },
};
