// Unit tests for the registry side of mods/es-inspector/proyecto/deps.js: .npmrc registry lines (never credentials),
// urls and cache names, and RegistryClient (cache, TTL, stale-while-revalidate, concurrency cap, timeout, offline,
// private registries) over recorded packuments. No network: `fetch` is a fake.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "proyecto", "deps.js")).href);
const fixture = (name) => fs.readFileSync(path.join(here, "fixtures", `${name}.json`), "utf8");

const NPMRC = [
  "; a comment",
  "registry=https://registry.example.com/npm/",
  "@acme:registry=https://user:p4ss" + "@npm.acme.dev/",
  "//npm.acme.dev/:_authToken=SECRET-TOKEN-123",
  "_auth=c2VjcmV0",
  "always-auth=true",
  "@env:registry=https://${NPM_HOST}/",
  "save-exact=true",
].join("\n");

test("registryLines keeps only registry= lines: credentials never survive", () => {
  const lines = D.registryLines(NPMRC);
  assert.equal(lines.length, 3, "registry=, @acme:registry=, @env:registry= (the placeholder one is refused later by parseNpmrc)");
  assert.ok(lines.every((l) => /registry\s*=/.test(l)));
  assert.equal(lines.join("\n").includes("SECRET"), false);
  assert.equal(lines.join("\n").includes("c2VjcmV0"), false);
});

test("parseNpmrc: default and scoped registries, user info stripped, env placeholders refused", () => {
  const rc = D.parseNpmrc(NPMRC);
  assert.equal(rc.registry, "https://registry.example.com/npm");
  assert.deepEqual(rc.scopes, { "@acme": "https://npm.acme.dev" });
  assert.equal(JSON.stringify(rc).includes("p4ss"), false);
  assert.equal(JSON.stringify(rc).includes("SECRET"), false);
  assert.deepEqual(D.parseNpmrc(""), { registry: null, scopes: {} });
  assert.deepEqual(D.parseNpmrc("registry=ftp://x/y"), { registry: null, scopes: {} });
});

test("mergeNpmrc: later layers win; registryFor picks the scope's registry, else the default, else npmjs", () => {
  const user = D.parseNpmrc("registry=https://user.example");
  const project = D.parseNpmrc("@acme:registry=https://acme.example");
  const merged = D.mergeNpmrc(user, project, null);
  assert.equal(D.registryFor("left-pad", merged), "https://user.example");
  assert.equal(D.registryFor("@acme/ui", merged), "https://acme.example");
  assert.equal(D.registryFor("@other/ui", merged), "https://user.example");
  assert.equal(D.registryFor("vite", D.mergeNpmrc()), "https://registry.npmjs.org");
  assert.equal(D.isPublicRegistry("https://registry.npmjs.org/"), true);
  assert.equal(D.isPublicRegistry("https://npm.acme.dev"), false);
});

test("urls and cache names encode scoped packages", () => {
  assert.equal(D.packumentUrl("https://registry.npmjs.org", "vite"), "https://registry.npmjs.org/vite");
  assert.equal(D.packumentUrl("https://registry.npmjs.org/", "@prisma/client"), "https://registry.npmjs.org/@prisma%2fclient");
  assert.equal(D.cacheFileName("vite"), "vite.json");
  assert.equal(D.cacheFileName("@prisma/client"), "@prisma+client.json");
});

// ---- RegistryClient ----

const T0 = 1_800_000_000_000;
function setup({ files = {}, responses = {}, ttl, now = { t: T0 }, hang = new Set(), fail = new Set(), sleepMs = 5 } = {}) {
  const calls = [];
  let inflight = 0;
  let maxInflight = 0;
  const writes = {};
  const store = { ...files };
  const client = new D.RegistryClient({
    now: () => now.t,
    ttl,
    sleep: (ms) => new Promise((res) => setTimeout(res, Math.min(ms, sleepMs))),
    fetch: async (url, opts) => {
      calls.push({ url, headers: opts?.headers });
      inflight++;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        const name = decodeURIComponent(url.replace(/^https?:\/\/[^/]+\//, ""));
        if (hang.has(name)) return await new Promise(() => {}); // never answers
        await new Promise((res) => setTimeout(res, 2));
        if (fail.has(name)) throw new Error("getaddrinfo ENOTFOUND");
        const r = responses[name];
        if (r === undefined) return { status: 404, ok: false, text: async () => "{}" };
        if (typeof r === "number") return { status: r, ok: r >= 200 && r < 300, text: async () => "{}" };
        return { status: 200, ok: true, text: async () => r };
      } finally { inflight--; }
    },
    cache: {
      read: async (f) => { if (!(f in store)) throw new Error("ENOENT"); return store[f]; },
      write: async (f, text) => { store[f] = text; writes[f] = text; },
    },
  });
  return { client, calls, writes, store, now, get maxInflight() { return maxInflight; } };
}
const cached = (name, registry, fetchedAt, fixtureName) => JSON.stringify({ v: 1, name, registry, fetchedAt, data: D.reducePackument(JSON.parse(fixture(fixtureName))) });
const REG = "https://registry.npmjs.org";

test("fetch sends the abbreviated packument header and only the package name in the url", async () => {
  const s = setup({ responses: { vite: fixture("vite") } });
  const res = await s.client.resolve([{ name: "vite", registry: REG }]);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, "https://registry.npmjs.org/vite");
  assert.deepEqual(s.calls[0].headers, { accept: "application/vnd.npm.install-v1+json" });
  const r = res.results.get("vite");
  assert.equal(r.source, "red");
  assert.equal(r.data.latest, "8.4.0");
  assert.equal(res.offline, false);
  assert.equal(res.fetched, 1);
  assert.ok(s.writes["vite.json"], "the reduced packument is cached");
  const saved = JSON.parse(s.writes["vite.json"]);
  assert.equal(saved.fetchedAt, T0);
  assert.equal(saved.registry, REG);
});

test("a scoped package is requested as @scope%2fname and cached as @scope+name.json", async () => {
  const s = setup({ responses: { "@prisma/client": fixture("@prisma+client") } });
  await s.client.resolve([{ name: "@prisma/client", registry: REG }]);
  assert.equal(s.calls[0].url, "https://registry.npmjs.org/@prisma%2fclient");
  assert.ok(s.writes["@prisma+client.json"]);
});

test("a fresh cache entry is used without touching the network", async () => {
  const s = setup({ files: { "vite.json": cached("vite", REG, T0 - 60_000, "vite") } });
  const res = await s.client.resolve([{ name: "vite", registry: REG }]);
  assert.equal(s.calls.length, 0);
  assert.equal(res.results.get("vite").source, "caché");
  assert.equal(res.results.get("vite").fetchedAt, T0 - 60_000);
  assert.equal(res.offline, false);
});

test("stale-while-revalidate: a stale entry is shown first, then replaced by the fresh answer", async () => {
  const s = setup({ files: { "vite.json": cached("vite", REG, T0 - 7 * 3600_000, "vite") }, responses: { vite: fixture("vite") } });
  const seen = [];
  const res = await s.client.resolve([{ name: "vite", registry: REG }], { onUpdate: (m) => seen.push(m.get("vite")?.source) });
  assert.equal(seen[0], "caché vencida", "the stale copy is emitted before the request finishes");
  assert.equal(seen.at(-1), "red");
  assert.equal(s.calls.length, 1);
  assert.equal(res.results.get("vite").source, "red");
  assert.equal(JSON.parse(s.store["vite.json"]).fetchedAt, T0);
});

test("TTL is 6 h by default: 5 h 59 min is fresh, 6 h 1 min is stale", async () => {
  assert.equal(D.TTL_MS, 6 * 3600_000);
  const fresh = setup({ files: { "vite.json": cached("vite", REG, T0 - (5 * 60 + 59) * 60_000, "vite") } });
  await fresh.client.resolve([{ name: "vite", registry: REG }]);
  assert.equal(fresh.calls.length, 0);
  const stale = setup({ files: { "vite.json": cached("vite", REG, T0 - (6 * 60 + 1) * 60_000, "vite") }, responses: { vite: fixture("vite") } });
  await stale.client.resolve([{ name: "vite", registry: REG }]);
  assert.equal(stale.calls.length, 1);
});

test("force asks the registry again even for a fresh entry", async () => {
  const s = setup({ files: { "vite.json": cached("vite", REG, T0 - 1000, "vite") }, responses: { vite: fixture("vite") } });
  await s.client.resolve([{ name: "vite", registry: REG }], { force: true });
  assert.equal(s.calls.length, 1);
});

test("a cache entry written for another registry, or a corrupt one, is ignored", async () => {
  const s = setup({
    files: { "vite.json": cached("vite", "https://other.example", T0, "vite"), "zod.json": "{not json" },
    responses: { vite: fixture("vite"), zod: fixture("zod") },
  });
  await s.client.resolve([{ name: "vite", registry: REG }, { name: "zod", registry: REG }]);
  assert.equal(s.calls.length, 2);
});

test("offline: every request fails to connect -> cached data stays, offline is reported, and it does not wait one timeout per package", async () => {
  const names = Array.from({ length: 30 }, (_, i) => `pkg-${i}`);
  const fail = new Set(names);
  const files = { "pkg-0.json": cached("pkg-0", REG, T0 - 9 * 3600_000, "zod") };
  const s = setup({ fail, files });
  const res = await s.client.resolve(names.map((name) => ({ name, registry: REG })));
  assert.equal(res.offline, true);
  assert.equal(res.fetched, 0);
  assert.equal(res.results.get("pkg-0").data.latest, "4.6.7", "the stale copy is still shown");
  assert.equal(res.results.get("pkg-0").error, "sin conexión");
  assert.equal(res.results.get("pkg-5").data, null);
  assert.equal(res.results.get("pkg-5").error, "sin conexión");
  assert.ok(s.calls.length <= 8 + D.OFFLINE_AFTER, `only the first wave is attempted (${s.calls.length} calls)`);
});

test("a request that never answers is cut at the timeout and counts as offline", async () => {
  const s = setup({ hang: new Set(["slow"]) });
  const res = await s.client.resolve([{ name: "slow", registry: REG }]);
  assert.equal(D.TIMEOUT_MS, 3000);
  assert.equal(res.results.get("slow").error, "sin respuesta en 3 s");
  assert.equal(res.offline, true);
});

test("concurrency never exceeds 8", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `p${i}`);
  const responses = Object.fromEntries(names.map((n) => [n, fixture("zod")]));
  const s = setup({ responses });
  const res = await s.client.resolve(names.map((name) => ({ name, registry: REG })));
  assert.equal(D.CONCURRENCY, 8);
  assert.equal(res.fetched, 40);
  assert.ok(s.maxInflight <= 8, `max in flight ${s.maxInflight}`);
  assert.ok(s.maxInflight >= 4, "and it does run in parallel");
});

test("HTTP errors: 404 not found, 401/403 private registry (no retry, not offline), 500", async () => {
  const s = setup({ responses: { gone: 404, secret: 401, locked: 403, boom: 500, vite: fixture("vite") } });
  const res = await s.client.resolve(["gone", "secret", "locked", "boom", "vite"].map((name) => ({ name, registry: REG })));
  assert.equal(res.results.get("gone").error, "no encontrada");
  assert.match(res.results.get("secret").error, /privado/);
  assert.equal(res.results.get("secret").private, true);
  assert.equal(res.results.get("locked").private, true);
  assert.equal(res.results.get("boom").error, "HTTP 500");
  assert.equal(res.offline, false);
  assert.equal(res.fetched, 1);
  assert.equal(res.failed, 4);
  assert.equal(Object.keys(s.writes).join(), "vite.json", "failures are never cached");
});

test("a private registry that answers 404 says so; no credential header is ever sent", async () => {
  const s = setup({ responses: {} });
  const res = await s.client.resolve([{ name: "@acme/ui", registry: "https://npm.acme.dev" }]);
  assert.match(res.results.get("@acme/ui").error, /registro privado/);
  assert.deepEqual(Object.keys(s.calls[0].headers), ["accept"]);
});

test("the same package asked twice is fetched once", async () => {
  const s = setup({ responses: { vite: fixture("vite") } });
  await s.client.resolve([{ name: "vite", registry: REG }, { name: "vite", registry: REG }]);
  assert.equal(s.calls.length, 1);
});

test("an answer without versions is an error, not a cache entry", async () => {
  const s = setup({ responses: { odd: JSON.stringify({ name: "odd", versions: {} }) } });
  const res = await s.client.resolve([{ name: "odd", registry: REG }]);
  assert.equal(res.results.get("odd").error, "respuesta sin versiones");
  assert.deepEqual(s.writes, {});
});

// ---- packuments over Herdr's 8 MiB fetch limit (prisma, typescript): fall back to the dist-tags ----

const TOO_BIG = (url) => new Error(`response body from ${url} exceeded the 8388608 byte limit`);
function bigSetup({ tagsBody, tagsStatus = 200, failOn = "fetch", tagsError } = {}) {
  const calls = [];
  const writes = {};
  const client = new D.RegistryClient({
    now: () => T0,
    sleep: (ms) => new Promise((res) => setTimeout(res, Math.min(ms, 5))),
    fetch: async (url) => {
      calls.push(url);
      if (url.includes("/-/package/")) {
        if (tagsError) throw tagsError;
        return { status: tagsStatus, ok: tagsStatus === 200, text: async () => tagsBody };
      }
      if (failOn === "fetch") throw TOO_BIG(url);
      return { status: 200, ok: true, text: async () => { throw TOO_BIG(url); } };
    },
    cache: { read: async () => { throw new Error("ENOENT"); }, write: async (f, text) => { writes[f] = text; } },
  });
  return { client, calls, writes };
}
const TAGS = JSON.stringify({ latest: "7.10.1", next: "8.0.0-rc.10", prev: "6.19.3", dev: "7.11.0-dev.4", weird: "not-a-version" });

test("dist-tags url encodes scoped names", () => {
  assert.equal(D.distTagsUrl("https://registry.npmjs.org/", "prisma"), "https://registry.npmjs.org/-/package/prisma/dist-tags");
  assert.equal(D.distTagsUrl(REG, "@prisma/client"), "https://registry.npmjs.org/-/package/@prisma%2fclient/dist-tags");
  assert.equal(D.isTooBig(TOO_BIG("x")), true);
  assert.equal(D.isTooBig(new Error("getaddrinfo ENOTFOUND")), false);
});

for (const failOn of ["fetch", "body"]) {
  test(`a packument over the fetch size limit (refused at ${failOn}) falls back to the dist-tags, is cached, and is not offline`, async () => {
    const s = bigSetup({ tagsBody: TAGS, failOn });
    const res = await s.client.resolve([{ name: "prisma", registry: REG }]);
    assert.deepEqual(s.calls, ["https://registry.npmjs.org/prisma", "https://registry.npmjs.org/-/package/prisma/dist-tags"]);
    const r = res.results.get("prisma");
    assert.equal(r.source, "red");
    assert.equal(r.data.partial, true);
    assert.equal(r.data.latest, "7.10.1");
    assert.deepEqual(r.data.versions, []);
    assert.equal(r.data.tags.weird, undefined, "tags that are not versions are dropped");
    assert.equal(res.offline, false);
    assert.equal(res.fetched, 1);
    assert.ok(s.writes["prisma.json"]);
  });
}

test("analyze over a partial packument: the highest tagged version in range, latest, prerelease tag", () => {
  const data = D.packumentFromTags("prisma", JSON.parse(TAGS));
  const a = D.analyze({ name: "prisma", spec: "^7.0.0" }, data);
  assert.equal(a.partial, true);
  assert.equal(a.satisfying, "7.10.1");
  assert.equal(a.latest, "7.10.1");
  assert.equal(a.badge, "al día");
  assert.equal(a.prerelease, "8.0.0-rc.10");
  assert.equal(a.prereleaseTag, "next");
  const old = D.analyze({ name: "prisma", spec: "^6.0.0" }, data);
  assert.equal(old.satisfying, "6.19.3", "a tag that points inside the range");
  assert.equal(old.badge, "major");
  const none = D.analyze({ name: "prisma", spec: "^5.0.0" }, data);
  assert.equal(none.satisfying, null);
  assert.equal(none.current, "5.0.0");
  assert.equal(none.badge, "major");
});

test("too big and the dist-tags fail too: an explicit error, not offline, nothing cached", async () => {
  const bad = bigSetup({ tagsBody: "{}", tagsStatus: 500 });
  const res = await bad.client.resolve([{ name: "typescript", registry: REG }]);
  assert.equal(res.results.get("typescript").error, "demasiado grande para consultarlo");
  assert.equal(res.offline, false);
  assert.deepEqual(bad.writes, {});
  const empty = bigSetup({ tagsBody: JSON.stringify({ junk: "x" }) });
  assert.equal((await empty.client.resolve([{ name: "typescript", registry: REG }])).results.get("typescript").error, "demasiado grande para consultarlo");
  const offline = bigSetup({ tagsError: new Error("getaddrinfo ENOTFOUND") });
  const r3 = await offline.client.resolve([{ name: "typescript", registry: REG }]);
  assert.equal(r3.offline, true, "a connection failure on the dist-tags request still counts as offline");
});

test("a package whose last answer was dist-tags only (too big) is refreshed through the dist-tags, without trying the big download again", async () => {
  const calls = [];
  const old = JSON.stringify({ v: 1, name: "prisma", registry: REG, fetchedAt: T0 - 7 * 3600_000, data: D.packumentFromTags("prisma", JSON.parse(TAGS)) });
  const client = new D.RegistryClient({
    now: () => T0,
    sleep: (ms) => new Promise((res) => setTimeout(res, Math.min(ms, 5))),
    fetch: async (url) => { calls.push(url); return { status: 200, ok: true, text: async () => JSON.stringify({ latest: "7.10.2" }) }; },
    cache: { read: async () => old, write: async () => {} },
  });
  const res = await client.resolve([{ name: "prisma", registry: REG }]);
  assert.deepEqual(calls, ["https://registry.npmjs.org/-/package/prisma/dist-tags"]);
  assert.equal(res.results.get("prisma").data.latest, "7.10.2");
  assert.equal(res.results.get("prisma").source, "red");
});
