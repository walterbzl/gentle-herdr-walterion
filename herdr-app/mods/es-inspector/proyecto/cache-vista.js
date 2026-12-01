// proyecto/cache-vista.js (gentle-unico T46 / S31): what the Proyecto tab last drew for a project, kept so that opening the tab
// again draws it at once (before any manifest walk, registry read or analysis). Pure: no host imports, no file access; the tab
// keeps the text in memory and in data/proyecto/vista/<vistaFileName>.
//   stack   { at, data: { proyecto, manifests } }           components and technologies (proyecto/modelo.js)
//   deps    { at, sig, tables, oldest, ... }                 the analysed dependency tables, `sig` = manifestsSig of their manifests
//   skills  { at, byComp, siempre, error }                   suggested skills per component
//   tiempos { stack, skills, depsFirst, depsDone, ... }      ms of the last load (measured, read by whoever checks speed)
// The registry answers themselves stay in data/proyecto/registry with their own TTL (deps.js TTL_MS, 6 h).
import { TTL_MS, ageText } from "./deps.js";

export const VISTA_VERSION = 1;
export const VISTA_DIR = "data/proyecto/vista";
export const VISTA_TTL_MS = TTL_MS;

const norm = (root) => String(root ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const fnv8 = (text) => { let h = 0x811c9dc5; for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); };

// "C:/Users/x/Desktop/ProyectoAlfa" -> "proyectoalfa-1a2b3c4d.json": the leaf for people, a hash of the whole path so two folders named alike never share.
export function vistaFileName(root) {
  const n = norm(root);
  const leaf = (n.split("/").pop() || "proyecto").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "proyecto";
  return `${leaf}-${fnv8(n)}.json`;
}

// What the dependency tables depend on: every manifest and, per dependency, its name, range, installed version and local flag.
export function manifestsSig(manifests) {
  const parts = [];
  for (const m of manifests ?? []) {
    parts.push(`${m.key}|${m.eco}|${m.lock ?? ""}`);
    for (const d of m.deps ?? []) parts.push(`${d.name}|${d.spec}|${d.installed ?? ""}|${d.local ? 1 : 0}`);
  }
  return `${parts.length}-${fnv8(parts.join("\n"))}`;
}

// The cached tables can stand for a new check: same manifests, the last check reached the registry and is younger than its TTL.
export function depsReusable(deps, sig, now = Date.now(), ttl = VISTA_TTL_MS) {
  if (!deps || deps.loading || !Array.isArray(deps.tables) || deps.sig !== sig) return false;
  if (deps.error || deps.offline) return false; // a package the registry refused (404, private) is asked again after the TTL, like the rest
  return Number.isFinite(deps.at) && now - deps.at < ttl;
}

// «actualizado hace 3 min» (the line the tab shows instead of «consultando el registro…» when it has tables); "" without a date.
export const ageLine = (at, now = Date.now()) => (at ? `actualizado ${ageText(at, now)}` : "");

const depsPart = (d) => (d && Array.isArray(d.tables) ? { at: d.at, sig: d.sig ?? "", tables: d.tables, oldest: d.oldest ?? 0, ...(d.offline ? { offline: true } : {}), ...(d.failed ? { failed: d.failed } : {}), ...(d.error ? { error: d.error } : {}) } : null);

export function packVista({ root, stack, deps, skills, tiempos, now = Date.now() }) {
  return JSON.stringify({
    v: VISTA_VERSION, root: norm(root), at: now,
    stack: stack?.data ? { at: stack.at, data: stack.data } : null,
    deps: depsPart(deps),
    skills: skills && skills.byComp ? { at: skills.at, byComp: skills.byComp, siempre: skills.siempre ?? [], error: skills.error ?? "" } : null,
    tiempos: tiempos ?? {},
  });
}

// The text -> { at, stack, deps, skills, tiempos } of `root`, or null (another project, another version, broken or empty).
export function unpackVista(text, root) {
  let j;
  try { j = JSON.parse(String(text ?? "")); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j) || j.v !== VISTA_VERSION || j.root !== norm(root)) return null;
  if (!j.stack?.data?.proyecto) return null;
  return { at: j.at, stack: j.stack, deps: j.deps ?? null, skills: j.skills ?? null, tiempos: j.tiempos ?? {} };
}
