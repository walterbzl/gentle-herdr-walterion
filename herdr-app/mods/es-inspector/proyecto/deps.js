// proyecto/deps.js (flujo-agentes S29 / C33): the "Dependencias" block of the inspector's Proyecto tab, VersionLens
// style and with our own code: a small semver subset, the abbreviated registry packument reduced to what the table
// needs, the comparison of a package.json range against the registry, and a cache with stale-while-revalidate.
// Pure: no host module is imported (node tests run it). The only things that leave the machine are PACKAGE NAMES
// (the GET url); no token, no file, no project data is ever sent, and `.npmrc` is only read for its registry lines.
//
// Semver subset (the part of npm's rules that package.json ranges use): exact, = > >= < <=, ^ ~ ~>, x / * / partial
// versions (1, 1.2, 1.x, 1.2.*), hyphen ranges, space (AND) and || (OR), prerelease ordering and the rule that a
// prerelease only satisfies a range that names a prerelease of the same major.minor.patch. Aliases (npm:), workspace:,
// file:, link:, git and url specs are not registry versions: they are skipped, never queried.

export const REGISTRY_DEFAULT = "https://registry.npmjs.org";
export const ABBREVIATED = "application/vnd.npm.install-v1+json";
export const TTL_MS = 6 * 60 * 60 * 1000;
export const CONCURRENCY = 8;
export const TIMEOUT_MS = 3000;
export const OFFLINE_AFTER = 3; // connection failures, with no success yet, after which the remaining packages are not tried

// ---------- versions ----------

const VERSION_RE = /^\s*[v=]*\s*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/;

// "1.2.3-beta.1" -> { major, minor, patch, pre: ["beta", "1"] }; anything else -> null.
export function parseVersion(text) {
  const m = VERSION_RE.exec(String(text ?? ""));
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split(".") : [] };
}

const isNum = (s) => /^\d+$/.test(s);

function comparePre(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1; // a release is newer than any of its prereleases
  if (!b.length) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    if (a[i] === b[i]) continue;
    const an = isNum(a[i]);
    const bn = isNum(b[i]);
    if (an && bn) return Number(a[i]) < Number(b[i]) ? -1 : 1;
    if (an) return -1; // numeric identifiers are lower than alphanumeric ones
    if (bn) return 1;
    return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function cmpParsed(a, b) {
  for (const k of ["major", "minor", "patch"]) {
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  }
  return comparePre(a.pre, b.pre);
}

// Semver order of two version strings (-1, 0, 1). An invalid version sorts lowest.
export function compareVersions(x, y) {
  const a = parseVersion(x);
  const b = parseVersion(y);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  return cmpParsed(a, b);
}

export const isPrerelease = (v) => (parseVersion(v)?.pre.length ?? 0) > 0;

// ---------- ranges ----------

const V = (major, minor, patch, pre = []) => ({ major, minor, patch, pre });
const PARTIAL_RE = /^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const wild = (s) => s === undefined || s === "" || /^[xX*]$/.test(s);

function partial(text) {
  const m = PARTIAL_RE.exec(text);
  if (!m) return null;
  return {
    major: wild(m[1]) ? null : Number(m[1]),
    minor: wild(m[2]) ? null : Number(m[2]),
    patch: wild(m[3]) ? null : Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
  };
}

const ANY = [{ op: ">=", v: V(0, 0, 0) }];
const lowerOf = (p) => V(p.major ?? 0, p.minor ?? 0, p.patch ?? 0, p.pre);

// One token (operator + partial version) -> its comparators, or null when it is not a version token.
function expand(token) {
  const m = /^(~>|\^|~|>=|<=|>|<|=)?(.*)$/.exec(token);
  const op = m[1] ?? "";
  const p = partial(m[2]);
  if (!p) return null;
  const { major, minor, patch } = p;
  if (major === null) return op === "<" ? [{ op: "<", v: V(0, 0, 0) }] : ANY;
  const lo = lowerOf(p);
  if (op === "" || op === "=") {
    if (minor === null) return [{ op: ">=", v: lo }, { op: "<", v: V(major + 1, 0, 0) }];
    if (patch === null) return [{ op: ">=", v: lo }, { op: "<", v: V(major, minor + 1, 0) }];
    return [{ op: "=", v: lo }];
  }
  if (op === "^") {
    if (minor === null) return [{ op: ">=", v: lo }, { op: "<", v: V(major + 1, 0, 0) }];
    if (patch === null) return [{ op: ">=", v: lo }, { op: "<", v: major > 0 ? V(major + 1, 0, 0) : V(0, minor + 1, 0) }];
    if (major > 0) return [{ op: ">=", v: lo }, { op: "<", v: V(major + 1, 0, 0) }];
    if (minor > 0) return [{ op: ">=", v: lo }, { op: "<", v: V(0, minor + 1, 0) }];
    return [{ op: ">=", v: lo }, { op: "<", v: V(0, 0, patch + 1) }];
  }
  if (op === "~" || op === "~>") {
    if (minor === null) return [{ op: ">=", v: lo }, { op: "<", v: V(major + 1, 0, 0) }];
    return [{ op: ">=", v: lo }, { op: "<", v: V(major, minor + 1, 0) }];
  }
  if (op === ">") {
    if (minor === null) return [{ op: ">=", v: V(major + 1, 0, 0) }];
    if (patch === null) return [{ op: ">=", v: V(major, minor + 1, 0) }];
    return [{ op: ">", v: lo }];
  }
  if (op === ">=") return [{ op: ">=", v: lo }];
  if (op === "<") return [{ op: "<", v: lo }];
  // "<="
  if (minor === null) return [{ op: "<", v: V(major + 1, 0, 0) }];
  if (patch === null) return [{ op: "<", v: V(major, minor + 1, 0) }];
  return [{ op: "<=", v: lo }];
}

const SKIP_RE = /^(workspace:|catalog:|file:|link:|portal:|npm:|git[+:@]|github:|gitlab:|bitbucket:|https?:|ssh:|[\w.-]+\/[\w.-]+$|\.{0,2}\/|~\/)/i;

// What a package.json spec is: { kind: "range", sets } | { kind: "tag", tag } | { kind: "skip", reason }.
export function parseRange(spec) {
  const text = String(spec ?? "").trim().replace(/(^|[\s~^<>=|])v(?=\d)/gi, "$1");
  if (SKIP_RE.test(text)) return { kind: "skip", reason: text.split(":")[0].replace(/[+@].*$/, "") || "externa" };
  if (/^[A-Za-z][\w.-]*$/.test(text) && !/^[xX]$/.test(text)) return { kind: "tag", tag: text };
  let s = text.replace(/\s+-\s+/g, " @@ ").replace(/(~>|\^|~|>=|<=|>|<|=)\s+/g, "$1");
  const sets = [];
  for (const part of s.split("||")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) { sets.push(ANY); continue; }
    const comps = [];
    let ok = true;
    for (let i = 0; i < tokens.length && ok; i++) {
      if (tokens[i] === "@@") continue; // hyphen range: "A @@ B" = ">=A <=B"
      let t = tokens[i];
      if (tokens[i + 1] === "@@" && tokens[i + 2] !== undefined) {
        const lo = expand(`>=${t}`);
        const hi = expand(`<=${tokens[i + 2]}`);
        if (!lo || !hi) { ok = false; break; }
        comps.push(...lo, ...hi);
        i += 2;
        continue;
      }
      const c = expand(t);
      if (!c) { ok = false; break; }
      comps.push(...c);
    }
    if (!ok) return { kind: "skip", reason: "no es un rango semver" };
    sets.push(comps);
  }
  return { kind: "range", sets };
}

function passes(v, c) {
  const k = cmpParsed(v, c.v);
  switch (c.op) {
    case "=": return k === 0;
    case ">": return k > 0;
    case ">=": return k >= 0;
    case "<": return k < 0;
    case "<=": return k <= 0;
    default: return false;
  }
}

function inSet(v, comps) {
  if (!comps.every((c) => passes(v, c))) return false;
  if (!v.pre.length) return true;
  // a prerelease only counts when the set itself names a prerelease of the same major.minor.patch
  return comps.some((c) => c.v.pre.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
}

export function satisfies(version, spec) {
  const v = parseVersion(version);
  const r = typeof spec === "string" ? parseRange(spec) : spec;
  if (!v || r.kind !== "range") return false;
  return r.sets.some((comps) => inSet(v, comps));
}

// The highest version of `versions` inside the range, or null.
export function maxSatisfying(versions, spec) {
  const r = typeof spec === "string" ? parseRange(spec) : spec;
  if (r.kind !== "range") return null;
  let best = null;
  let bestParsed = null;
  for (const text of versions) {
    const v = parseVersion(text);
    if (!v || !r.sets.some((comps) => inSet(v, comps))) continue;
    if (!best || cmpParsed(v, bestParsed) > 0) { best = text; bestParsed = v; }
  }
  return best;
}

// The lowest version a range can name (its floor), as text; null when it has none.
export function minVersion(spec) {
  const r = typeof spec === "string" ? parseRange(spec) : spec;
  if (r.kind !== "range") return null;
  let best = null;
  for (const comps of r.sets) {
    const lows = comps.filter((c) => c.op === ">=" || c.op === "=" || c.op === ">");
    let low = V(0, 0, 0);
    for (const c of lows) {
      const cand = c.op === ">" ? V(c.v.major, c.v.minor, c.v.patch + 1) : c.v;
      if (cmpParsed(cand, low) > 0) low = cand;
    }
    if (!best || cmpParsed(low, best) < 0) best = low;
  }
  return best ? `${best.major}.${best.minor}.${best.patch}${best.pre.length ? `-${best.pre.join(".")}` : ""}` : null;
}

// How far `to` is ahead of `from`: "major" | "minor" | "patch" | "prerelease" | null (not ahead).
export function diffKind(from, to) {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b || cmpParsed(a, b) >= 0) return null;
  if (a.major !== b.major) return "major";
  if (a.minor !== b.minor) return "minor";
  if (a.patch !== b.patch) return "patch";
  return "prerelease";
}

// ---------- package.json ----------

// Direct dependencies of one package.json: [{ name, spec, dev, kind }] in this order: dependencies, optionalDependencies,
// devDependencies, peerDependencies, then the pins that are not dependencies of the package itself (overrides,
// resolutions, pnpm.overrides). One row per name (the first kind wins). `kind` is the field the row came from.
const PIN_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
export function depsOf(json) {
  const out = [];
  const seen = new Set();
  const take = (obj, dev, kind, pins = false) => {
    if (!obj || typeof obj !== "object") return;
    for (const [name, spec] of Object.entries(obj)) {
      if (seen.has(name) || typeof spec !== "string") continue;
      if (pins && (!PIN_NAME.test(name) || spec.startsWith("$"))) continue; // nested overrides, "a>b" selectors, "$ref"
      seen.add(name);
      out.push({ name, spec, dev, kind });
    }
  };
  take(json?.dependencies, false, "dependencies");
  take(json?.optionalDependencies, false, "optionalDependencies");
  take(json?.devDependencies, true, "devDependencies");
  take(json?.peerDependencies, false, "peerDependencies");
  take(json?.overrides, false, "overrides", true);
  take(json?.resolutions, false, "resolutions", true);
  take(json?.pnpm?.overrides, false, "overrides", true);
  return out;
}

// ---------- registry (.npmrc, urls, packument) ----------

const NPMRC_LINE = /^\s*(@[A-Za-z0-9._~-]+:)?registry\s*=\s*(\S+)\s*$/;

// The only lines of an .npmrc this module keeps: `registry=` and `@scope:registry=`. Everything else (credentials
// included) is dropped here, before any parsing, and is never stored or shown.
export function registryLines(text) {
  return String(text ?? "").split(/\r?\n/).filter((l) => !/^\s*[;#]/.test(l) && NPMRC_LINE.test(l));
}

// A registry url made safe to keep: http(s) only, no user info, no env placeholder, no trailing slash. Else null.
export function safeRegistry(url) {
  let s = String(url ?? "").trim().replace(/^["']|["']$/g, "");
  if (!/^https?:\/\//i.test(s) || /\$\{/.test(s)) return null;
  s = s.replace(/^(https?:\/\/)[^/@]*@/i, "$1");
  return s.replace(/\/+$/, "");
}

// -> { registry: string|null, scopes: { "@scope": url } } from registry lines only.
export function parseNpmrc(text) {
  const out = { registry: null, scopes: {} };
  for (const line of registryLines(text)) {
    const m = NPMRC_LINE.exec(line);
    const url = safeRegistry(m[2]);
    if (!url) continue;
    if (m[1]) out.scopes[m[1].slice(0, -1)] = url;
    else out.registry = url;
  }
  return out;
}

// Later layers win: mergeNpmrc(user, project, folder).
export function mergeNpmrc(...layers) {
  const out = { registry: null, scopes: {} };
  for (const l of layers) {
    if (!l) continue;
    if (l.registry) out.registry = l.registry;
    Object.assign(out.scopes, l.scopes ?? {});
  }
  return out;
}

// "a/b" -> ["", "a", "a/b"]: the project root and every folder down to a package folder.
export function ancestorDirs(dir) {
  const parts = String(dir ?? "").split("/").filter(Boolean);
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
}

// The .npmrc layers that apply to a package: the user's, then every folder from the project root down to the package
// folder (the closest one wins). `read(rel)` -> a parsed .npmrc (parseNpmrc) or null for the folder `rel` ("" = root).
export async function resolveNpmrc({ user = null, dir = "", read }) {
  const layers = [user];
  for (const rel of ancestorDirs(dir)) layers.push(await read(rel));
  return mergeNpmrc(...layers);
}

export function registryFor(name, npmrc) {
  const scope = String(name).startsWith("@") ? String(name).split("/")[0] : null;
  return (scope && npmrc?.scopes?.[scope]) || npmrc?.registry || REGISTRY_DEFAULT;
}

export const isPublicRegistry = (url) => /^https?:\/\/registry\.npmjs\.org$/i.test(String(url).replace(/\/+$/, ""));

// "@scope/name" -> "@scope%2fname" (the form the registry answers to).
export const packumentUrl = (registry, name) => `${String(registry).replace(/\/+$/, "")}/${String(name).replace("/", "%2f")}`;

// The registry's small answer for a package: its dist-tags only (used when the whole packument is too big to download:
// Herdr's fetch refuses bodies over 8 MiB, and prisma / typescript are bigger).
export const distTagsUrl = (registry, name) => `${String(registry).replace(/\/+$/, "")}/-/package/${String(name).replace("/", "%2f")}/dist-tags`;

// Does a fetch failure mean "the body was too big" (and not "no connection")?
export const isTooBig = (e) => /byte limit|too (large|big)|exceeded/i.test(String(e?.message ?? e ?? ""));

// A reduced packument made of dist-tags alone: no version list, so `partial` is set.
export function packumentFromTags(name, tags) {
  const clean = {};
  for (const [k, v] of Object.entries(tags && typeof tags === "object" ? tags : {})) if (typeof v === "string" && parseVersion(v)) clean[k] = v;
  return { v: 1, name: String(name), latest: clean.latest ?? null, tags: clean, versions: [], deprecated: {}, partial: true };
}

const fnv8 = (text) => { let h = 0x811c9dc5; for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); };

// Every (name, registry) pair the packages ask for, once each, with the cache key it is stored under. A name asked of one
// registry (or of the public one) keeps its plain name as key; the same name behind a second registry gets
// `<name>+r<hash of the registry>`, so two packages that resolve a name through different registries never share (or
// overwrite) one cache entry. -> { items: [{ name, registry, key }], keyOf(name, registry) }.
export function planRegistry(entries) {
  const pairs = new Map();
  const regsOf = new Map();
  for (const e of entries) {
    const registry = String(e.registry).replace(/\/+$/, "");
    const id = `${e.name}\u0000${registry}`;
    if (pairs.has(id)) continue;
    pairs.set(id, { name: e.name, registry });
    if (!regsOf.has(e.name)) regsOf.set(e.name, new Set());
    regsOf.get(e.name).add(registry);
  }
  const keyFor = (name, registry) => (regsOf.get(name)?.size > 1 && !isPublicRegistry(registry) ? `${name}+r${fnv8(registry)}` : name);
  const items = [...pairs.values()].map((p) => ({ ...p, key: keyFor(p.name, p.registry) }));
  return { items, keyOf: (name, registry) => keyFor(name, String(registry).replace(/\/+$/, "")) };
}

// Cache file name: "<name>.json", the scoped slash written as "+" (npm names never contain "+").
// What an item is cached under: its name, or `key` when the same name is asked of more than one registry (planRegistry).
export const itemKey = (it) => it.key ?? it.name;
export const cacheFileName = (name) => `${String(name).replace("/", "+")}.json`;

// The abbreviated packument reduced to what the table needs: { v, name, latest, tags, versions, deprecated }.
export function reducePackument(json) {
  const tags = json?.["dist-tags"] && typeof json["dist-tags"] === "object" ? json["dist-tags"] : {};
  const versions = [];
  const deprecated = {};
  for (const [ver, meta] of Object.entries(json?.versions ?? {})) {
    if (!parseVersion(ver)) continue;
    versions.push(ver);
    if (meta && meta.deprecated) deprecated[ver] = String(meta.deprecated === true ? "deprecada" : meta.deprecated).slice(0, 200);
  }
  return { v: 1, name: String(json?.name ?? ""), latest: typeof tags.latest === "string" ? tags.latest : null, tags, versions, deprecated };
}

// One dependency against its reduced packument ->
// { name, spec, state, current, satisfying, latest, prerelease, prereleaseTag, badge, deprecated, note }.
//   state: "ok" | "omitida" | "sin-datos"; badge: "al día" | "major" | "minor" | "patch" | null.
export function analyze({ name, spec }, data, local = false, installed = null) {
  const inst = installed && parseVersion(installed) ? String(installed) : null; // from a lockfile: what is really installed
  const base = { name, spec, state: "ok", installed: inst, current: null, satisfying: null, latest: null, prerelease: null, prereleaseTag: null, badge: null, deprecated: null, note: "" };
  if (local) return { ...base, state: "omitida", note: "workspace" }; // a package of the project itself
  const r = parseRange(spec);
  if (r.kind === "skip") return { ...base, state: "omitida", note: r.reason };
  if (!data || !Array.isArray(data.versions)) return { ...base, state: "sin-datos" };
  // a partial packument (dist-tags only) can only offer the versions the tags point at
  const versions = data.partial ? [...new Set(Object.values(data.tags ?? {}))] : data.versions;
  const stable = versions.filter((v) => !isPrerelease(v));
  let latest = data.latest;
  if (!latest) latest = stable.reduce((a, b) => (a === null || compareVersions(b, a) > 0 ? b : a), null);
  let satisfying;
  if (r.kind === "tag") satisfying = data.tags?.[r.tag] ?? null;
  else satisfying = maxSatisfying(versions, r);
  const current = inst ?? (r.kind === "tag" ? satisfying : minVersion(r));
  const floor = inst ?? satisfying ?? current;
  // the newest prerelease a dist-tag points at (next, beta, rc, ...) when it is ahead of latest; nightly builds
  // without a tag are not offered
  let prerelease = null;
  let prereleaseTag = null;
  for (const [tag, v] of Object.entries(data.tags ?? {})) {
    if (tag !== "latest" && isPrerelease(v) && latest && compareVersions(v, latest) > 0 && (!prerelease || compareVersions(v, prerelease) > 0)) { prerelease = v; prereleaseTag = tag; }
  }
  let badge = null;
  if (floor && latest) badge = diffKind(floor, latest) ?? "al día";
  if (badge === "prerelease") badge = "patch";
  const dep = (satisfying && data.deprecated?.[satisfying]) || (!satisfying && latest && data.deprecated?.[latest]) || null;
  return { ...base, current, satisfying, latest, prerelease, prereleaseTag, badge, deprecated: dep, partial: Boolean(data.partial) };
}

// A dependency of an ecosystem the registry client does not query (Python, .NET, Java, Go, PHP): no network, so only
// the version installed (lockfile) or pinned (manifest) is shown, labelled `sin consulta`.
export function analyzeLocal({ name, spec, installed = null, installedFrom = null }) {
  return { name, spec, state: "sin-consulta", current: installed ?? null, installed: installed ?? null, installedFrom, satisfying: null, latest: null, prerelease: null, prereleaseTag: null, badge: null, deprecated: null, note: "sin consulta" };
}

export const BADGE_ORDER = { major: 0, minor: 1, patch: 2, "al día": 4 };

// Table order: deprecated first, then the farthest behind, then the ones without data (they need a look), up to date,
// skipped; ties by name.
export function sortRows(rows) {
  const rank = (r) => (r.deprecated ? -1 : r.state === "omitida" ? 5 : r.state === "sin-consulta" ? 4.5 : r.state === "sin-datos" ? 3 : BADGE_ORDER[r.badge] ?? 3);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function countBadges(rows) {
  const out = { major: 0, minor: 0, patch: 0, "al día": 0, deprecada: 0, omitida: 0, "sin datos": 0, "sin consulta": 0 };
  for (const r of rows) {
    if (r.state === "omitida") out.omitida++;
    else if (r.state === "sin-consulta") out["sin consulta"]++;
    else if (r.state === "sin-datos") out["sin datos"]++;
    else if (r.badge) out[r.badge]++;
    if (r.deprecated) out.deprecada++;
  }
  return out;
}

// ---------- the registry client: cache + stale-while-revalidate ----------

const wait = (sleep, ms) => sleep(ms).then(() => TIMEOUT);
const TIMEOUT = Symbol("timeout");

async function pool(tasks, limit) {
  let next = 0;
  const run = async () => {
    for (;;) {
      const i = next++;
      if (i >= tasks.length) return;
      await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, run));
}

// deps: { fetch(url, {headers}), cache: { read(file) -> text|null, write(file, text) }, sleep(ms) -> Promise,
//         now(), ttl, concurrency, timeoutMs }
export class RegistryClient {
  constructor({ fetch, cache, sleep, now = () => Date.now(), ttl = TTL_MS, concurrency = CONCURRENCY, timeoutMs = TIMEOUT_MS }) {
    this.fetch = fetch;
    this.cache = cache;
    this.sleep = sleep;
    this.now = now;
    this.ttl = ttl;
    this.concurrency = concurrency;
    this.timeoutMs = timeoutMs;
  }

  async readCache(key, registry) {
    try {
      const j = JSON.parse(String((await this.cache.read(cacheFileName(key))) ?? ""));
      if (j?.v !== 1 || j.registry !== registry || !j.data || !Array.isArray(j.data.versions) || !Number.isFinite(j.fetchedAt)) return null;
      return { data: j.data, fetchedAt: j.fetchedAt };
    } catch { return null; }
  }

  // -> { ok: true, data } | { ok: false, error, network }
  // `knownBig`: its last answer was already a dist-tags-only one, so the 8 MiB download is not tried again.
  async fetchOne(name, registry, knownBig = false) {
    if (knownBig) return this.fetchTags(name, registry);
    let r;
    try {
      r = await Promise.race([this.fetch(packumentUrl(registry, name), { headers: { accept: ABBREVIATED } }), wait(this.sleep, this.timeoutMs)]);
    } catch (e) {
      if (isTooBig(e)) return this.fetchTags(name, registry);
      return { ok: false, error: "sin conexión", network: true };
    }
    if (r === TIMEOUT) return { ok: false, error: `sin respuesta en ${this.timeoutMs / 1000} s`, network: true };
    return this.readPackument(name, registry, r);
  }

  // The packument is too big for Herdr's fetch (8 MiB): ask for the dist-tags alone.
  async fetchTags(name, registry) {
    let r;
    try {
      r = await Promise.race([this.fetch(distTagsUrl(registry, name), { headers: { accept: "application/json" } }), wait(this.sleep, this.timeoutMs)]);
    } catch (e) { return { ok: false, error: "demasiado grande para consultarlo", network: !isTooBig(e) }; }
    if (r === TIMEOUT || !r.ok) return { ok: false, error: "demasiado grande para consultarlo", network: false };
    try {
      const data = packumentFromTags(name, JSON.parse(await r.text()));
      return data.latest || Object.keys(data.tags).length ? { ok: true, data } : { ok: false, error: "demasiado grande para consultarlo", network: false };
    } catch { return { ok: false, error: "demasiado grande para consultarlo", network: false }; }
  }

  async readPackument(name, registry, r) {
    if (r.status === 404) return { ok: false, error: isPublicRegistry(registry) ? "no encontrada" : "registro privado: no encontrada", network: false };
    if (r.status === 401 || r.status === 403) return { ok: false, error: "registro privado (requiere acceso)", network: false, private: true };
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}`, network: false };
    try {
      const data = reducePackument(JSON.parse(await r.text()));
      if (!data.versions.length) return { ok: false, error: "respuesta sin versiones", network: false };
      return { ok: true, data };
    } catch (e) {
      if (isTooBig(e)) return this.fetchTags(name, registry); // the body is read here, and may be the part that is refused
      return { ok: false, error: "respuesta no válida", network: false };
    }
  }

  // T38d / C36 item 4: the cache alone, no network at all (the inspector shows this at once and again after the
  // out-of-host refresh process wrote it). -> { results: Map(name -> { name, data, fetchedAt, source }), stale: [item] }
  // where `stale` are the items the registry should be asked about: no entry, an expired one, or every item with `force`.
  async cacheOnly(items, { force = false } = {}) {
    const uniq = new Map();
    for (const it of items) if (!uniq.has(itemKey(it))) uniq.set(itemKey(it), it);
    const results = new Map();
    const stale = [];
    await pool([...uniq.values()].map((it) => async () => {
      const hit = await this.readCache(itemKey(it), it.registry);
      const fresh = hit && this.now() - hit.fetchedAt < this.ttl;
      if (hit) results.set(itemKey(it), { name: it.name, data: hit.data, fetchedAt: hit.fetchedAt, source: fresh ? "caché" : "caché vencida" });
      if (!hit || !fresh || force) stale.push(it);
    }), this.concurrency);
    return { results, stale };
  }

  // items: [{ name, registry }]. Reads every cache first (onUpdate right away with what is there: stale entries show
  // at once), then fetches the missing and the stale ones (all of them with force), `concurrency` at a time.
  // -> { results: Map(name -> { name, data, fetchedAt, source: "red"|"caché"|"caché vencida", error? }),
  //      offline, fetched, failed }
  async resolve(items, { force = false, onUpdate } = {}) {
    const uniq = new Map();
    for (const it of items) if (!uniq.has(itemKey(it))) uniq.set(itemKey(it), it);
    const results = new Map();
    const todo = [];
    const emit = () => { try { onUpdate?.(results); } catch { /* the view is gone */ } };
    await pool([...uniq.values()].map((it) => async () => {
      const hit = await this.readCache(itemKey(it), it.registry);
      const fresh = hit && this.now() - hit.fetchedAt < this.ttl;
      if (hit) results.set(itemKey(it), { name: it.name, data: hit.data, fetchedAt: hit.fetchedAt, source: fresh ? "caché" : "caché vencida" });
      if (!hit || !fresh || force) todo.push(it);
    }), this.concurrency);
    emit();
    let fetched = 0;
    let failed = 0;
    let netFail = 0;
    let streak = 0;
    await pool(todo.map((it) => async () => {
      // the first requests all failed to connect (none succeeded): we are offline, do not wait 3 s per remaining package
      const cached = results.get(itemKey(it));
      if (fetched === 0 && streak >= OFFLINE_AFTER) {
        netFail++;
        results.set(itemKey(it), { ...(cached ?? { name: it.name, data: null, fetchedAt: 0, source: "caché" }), error: "sin conexión" });
        return;
      }
      const r = await this.fetchOne(it.name, it.registry, Boolean(cached?.data?.partial));
      if (r.ok) {
        fetched++;
        streak = 0;
        const fetchedAt = this.now();
        results.set(itemKey(it), { name: it.name, data: r.data, fetchedAt, source: "red" });
        try { await this.cache.write(cacheFileName(itemKey(it)), JSON.stringify({ v: 1, name: it.name, registry: it.registry, fetchedAt, data: r.data })); } catch { /* no cache is not an error */ }
      } else {
        failed++;
        if (r.network) { netFail++; streak++; }
        results.set(itemKey(it), { ...(cached ?? { name: it.name, data: null, fetchedAt: 0, source: "caché" }), error: r.error, private: Boolean(r.private) });
      }
      emit();
    }), this.concurrency);
    emit();
    return { results, offline: netFail > 0 && fetched === 0, fetched, failed };
  }
}

// "hace 5 s" / "hace 3 min" / "hace 2 h" / "hace 4 d".
export function ageText(at, now = Date.now()) {
  if (!at) return "";
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 5) return "ahora";
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86400)} d`;
}

// ---------- out-of-host refresh (T38d / C36 item 4) ----------
// The inspector never fetches from the host thread: it writes a request file (package names + registry urls + the cache
// folder, nothing else) and runs `node flujo/proyecto/deps-refresh.mjs <request>`, which asks the registry and writes
// the same cache files RegistryClient reads. The tab shows the cache at once and reads it again when the process ends.

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
export const isPackageName = (name) => typeof name === "string" && name.length <= 214 && NPM_NAME.test(name);

// -> the request text the tab writes. Only names and registry urls travel; `.npmrc` credentials never get here.
export const refreshRequestText = ({ cacheDir, force = false, items }) => JSON.stringify({
  v: 1, cacheDir: String(cacheDir), force: Boolean(force), items: (items ?? []).map((i) => (i.key && i.key !== i.name ? { name: i.name, registry: i.registry, key: i.key } : { name: i.name, registry: i.registry })),
});

// The request text -> { cacheDir, force, items, skipped } with every invalid item (a name that is not an npm name, a
// registry that is not a safe http(s) url) dropped and counted; null for an unusable request.
export function parseRefreshRequest(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return null; }
  if (!j || j.v !== 1 || typeof j.cacheDir !== "string" || !j.cacheDir || !Array.isArray(j.items)) return null;
  const items = [];
  let skipped = 0;
  for (const it of j.items) {
    const registry = safeRegistry(it?.registry);
    if (!isPackageName(it?.name) || !registry) { skipped++; continue; }
    // a cache key other than the name only when it is the name plus the registry suffix planRegistry makes
    const ck = typeof it.key === "string" && it.key !== it.name && it.key.startsWith(`${it.name}+r`) && /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~+-]*$/i.test(it.key) ? it.key : null;
    items.push(ck ? { name: it.name, registry, key: ck } : { name: it.name, registry });
  }
  return { cacheDir: j.cacheDir, force: Boolean(j.force), items, skipped };
}

// What the refresh process prints (one JSON line) and the tab reads: { ok, fetched, failed, offline, skipped, errors: { name: text }, ms }.
export function refreshSummaryText(r) {
  return JSON.stringify({ ok: true, fetched: r.fetched ?? 0, failed: r.failed ?? 0, offline: Boolean(r.offline), skipped: r.skipped ?? 0, errors: r.errors ?? {}, ms: r.ms ?? 0 });
}

export function parseRefreshSummary(stdout) {
  const line = String(stdout ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
  if (!line) return null;
  try {
    const j = JSON.parse(line);
    if (!j || j.ok !== true) return null;
    return { ok: true, fetched: Number(j.fetched) || 0, failed: Number(j.failed) || 0, offline: Boolean(j.offline), skipped: Number(j.skipped) || 0, errors: j.errors && typeof j.errors === "object" ? j.errors : {}, ms: Number(j.ms) || 0 };
  } catch { return null; }
}

// The results read from the cache after a refresh + the errors the process reported (a package it could not fetch keeps
// its cached data, if any, and shows why).
export function withRefreshErrors(results, summary) {
  const out = new Map(results);
  for (const [name, error] of Object.entries(summary?.errors ?? {})) {
    const cur = out.get(name) ?? { name, data: null, fetchedAt: 0, source: "caché" };
    out.set(name, { ...cur, error: String(error) });
  }
  return out;
}
