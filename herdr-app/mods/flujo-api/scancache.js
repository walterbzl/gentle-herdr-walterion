// scancache.js: the scan cache of the API and SQL tabs (flujo-agentes T38b, C36 items 8 and 9) and the small time helpers
// they share. The same file lives in mods/flujo-api and mods/flujo-sql (mods cannot import each other;
// flujo/tests/{api,sql}/cache.test.mjs assert the copies are identical).
//
// A scan result is stored per project root in `data/cache/<api|sql>/<slug>.json`, keyed by a cheap FINGERPRINT of the
// files the scan reads (path | size | mtime, hashed by the fingerprint CLI of each mod, plus the mod's own *.js so a
// changed detector invalidates the entries). The tab shows the cached result at once, marked `en caché · revalidando…`,
// then compares a fresh fingerprint with the stored one in the background: equal -> nothing to redo, different -> it scans
// again and replaces the entry. A corrupt, foreign or old-version file is simply ignored (a normal scan runs).
// Only project-relative scan data is stored: no secrets, no file contents beyond what the tab already shows.
import * as fs from "fs/promises";

export const CACHE_VERSION = 1;

export const normRoot = (root) => String(root ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "");

// cyrb53: a small, fast 53-bit string hash (not cryptographic; only used to tell "same" from "different").
export function hash53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

// `<leaf>-<hash of the whole root>`: readable, and two projects with the same folder name never share a file.
export function slugOf(root) {
  const n = normRoot(root);
  const leaf = n.split("/").pop() ?? "";
  const s = leaf.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "proyecto";
  return `${s}-${hash53(n.toLowerCase()).toString(36)}`;
}

export const cacheFile = (appHome, kind, root) => `${normRoot(appHome)}/data/cache/${kind}/${slugOf(root)}.json`;

// The file system the cache uses (fs/promises exists both in the host and in node, so the tests run the real thing).
export const hostIo = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async write(p, text) {
    await fs.mkdir(String(p).replace(/[\\/][^\\/]*$/, ""), { recursive: true });
    await fs.writeFile(p, text);
  },
};

export function packEntry({ kind, root, fingerprint, scannedAt, ms, data }) {
  return JSON.stringify({ version: CACHE_VERSION, kind, root: normRoot(root), fingerprint: fingerprint ?? null, scannedAt, ms: ms ?? null, data });
}

// text -> the entry, or null when it is not one this module wrote for this kind and root.
export function parseEntry(text, { kind, root }) {
  if (!text) return null;
  let e;
  try { e = JSON.parse(text); } catch { return null; }
  if (!e || typeof e !== "object" || e.version !== CACHE_VERSION || e.kind !== kind) return null;
  if (normRoot(e.root).toLowerCase() !== normRoot(root).toLowerCase()) return null;
  if (!e.data || typeof e.data !== "object" || !Number.isFinite(e.scannedAt)) return null;
  return e;
}

export async function readCache(file, expect, io = hostIo) {
  try { return parseEntry(await io.read(file), expect); } catch { return null; }
}

// -> true when written; a failure (read-only disk, ...) never breaks the tab.
export async function writeCache(file, entry, io = hostIo) {
  try { await io.write(file, packEntry(entry)); return true; } catch { return false; }
}

// The cached result is current when both fingerprints exist and are equal (a missing one can never confirm anything).
export const sameFingerprint = (a, b) => Boolean(a) && Boolean(b) && a === b;

// What the fingerprint CLI printed (its last line is `{"fp":"...","files":N,"ms":N}`) -> the fingerprint or null.
export function parseFingerprintOutput(stdout) {
  const last = String(stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
  try { const j = JSON.parse(last); return typeof j?.fp === "string" && j.fp ? j.fp : null; } catch { return null; }
}

// What scan-cli.mjs printed (its last line is `{"status":"fresh"|"scanned","fp":"...","ms":N,"scanMs":N}`) -> that object or null.
export function parseScanStatus(stdout) {
  const last = String(stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
  try {
    const j = JSON.parse(last);
    return j && (j.status === "fresh" || j.status === "scanned") && typeof j.fp === "string" && j.fp ? { status: j.status, fp: j.fp, ms: Number(j.ms) || 0, scanMs: Number(j.scanMs) || 0 } : null;
  } catch { return null; }
}

// ---- `escaneado hace N` ------------------------------------------------------------------------------

export function ageText(ms) {
  const m = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
  if (m < 1) return "menos de 1 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}
export const scannedLabel = (at, now) => `escaneado hace ${ageText(now - at)}`;

export const REVALIDATE_AFTER_MS = 60000;
// Shown again after more than a minute since the last scan (and nothing already running) -> revalidate.
export const needsRevalidation = ({ scannedAt, now, busy }) => !busy && scannedAt > 0 && now - scannedAt > REVALIDATE_AFTER_MS;
