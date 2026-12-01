// Unit tests for mods/es-inspector/proyecto/deps.js: the semver subset (ranges, prerelease ordering, latest satisfying,
// diff kind) and the comparison of a package.json spec against a registry packument. No network.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "proyecto", "deps.js")).href);
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", `${name}.json`), "utf8"));

test("parseVersion reads releases, prereleases and ignores build metadata; garbage is null", () => {
  assert.deepEqual(D.parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3, pre: [] });
  assert.deepEqual(D.parseVersion("v2.0.0-beta.1+build.5"), { major: 2, minor: 0, patch: 0, pre: ["beta", "1"] });
  assert.equal(D.parseVersion("1.2"), null);
  assert.equal(D.parseVersion("latest"), null);
  assert.equal(D.parseVersion(""), null);
});

test("prerelease ordering follows semver", () => {
  const order = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.1.0", "2.0.0"];
  for (let i = 0; i < order.length - 1; i++) {
    assert.equal(D.compareVersions(order[i], order[i + 1]), -1, `${order[i]} < ${order[i + 1]}`);
    assert.equal(D.compareVersions(order[i + 1], order[i]), 1);
  }
  assert.equal(D.compareVersions("1.2.3", "1.2.3+other"), 0);
  assert.equal(D.compareVersions("1.10.0", "1.9.0"), 1);
  assert.equal(D.isPrerelease("1.0.0-rc.1"), true);
  assert.equal(D.isPrerelease("1.0.0"), false);
});

const SAT = [
  // caret
  ["^1.2.3", "1.2.3", true], ["^1.2.3", "1.9.0", true], ["^1.2.3", "2.0.0", false], ["^1.2.3", "1.2.2", false],
  ["^0.2.3", "0.2.9", true], ["^0.2.3", "0.3.0", false], ["^0.0.3", "0.0.3", true], ["^0.0.3", "0.0.4", false],
  ["^1.2", "1.9.9", true], ["^0.0", "0.0.9", true], ["^0.0", "0.1.0", false], ["^1", "1.9.9", true], ["^0", "0.9.9", true], ["^0", "1.0.0", false],
  // tilde
  ["~1.2.3", "1.2.9", true], ["~1.2.3", "1.3.0", false], ["~1.2", "1.2.9", true], ["~1", "1.9.9", true], ["~1", "2.0.0", false], ["~>1.2.3", "1.2.4", true],
  // x-ranges and wildcards
  ["1.x", "1.5.0", true], ["1.x", "2.0.0", false], ["1.2.x", "1.2.7", true], ["1.2.x", "1.3.0", false], ["1.2.*", "1.2.0", true],
  ["*", "9.9.9", true], ["", "1.0.0", true], ["x", "1.0.0", true], ["1", "1.4.2", true], ["1.2", "1.2.9", true], ["1.2", "1.3.0", false],
  // comparators
  [">=1.2.3 <2.0.0", "1.5.0", true], [">=1.2.3 <2.0.0", "2.0.0", false], [">1.2.3", "1.2.3", false], [">1.2.3", "1.2.4", true],
  [">1.2", "1.2.9", false], [">1.2", "1.3.0", true], [">1", "1.9.9", false], [">1", "2.0.0", true], ["<=1.2", "1.2.9", true], ["<=1.2", "1.3.0", false],
  ["<2", "1.9.9", true], ["<2", "2.0.0", false], [">= 1.2.3", "1.2.3", true], ["=1.2.3", "1.2.3", true], ["1.2.3", "1.2.4", false], ["v1.2.3", "1.2.3", true],
  // hyphen and unions
  ["1.2.3 - 2.3.4", "2.3.4", true], ["1.2.3 - 2.3.4", "2.3.5", false], ["1.2.3 - 2.3.4", "1.2.2", false], ["1.2 - 2.3", "2.3.9", true], ["1.2 - 2.3", "2.4.0", false],
  ["^1.0.0 || ^2.0.0", "2.5.0", true], ["^1.0.0 || ^2.0.0", "3.0.0", false], ["^1.0.0 || ^2.0.0", "1.0.0", true], ["<1.0.0 || >=2.0.0", "1.5.0", false],
  // prerelease rule
  ["^1.2.3-beta.2", "1.2.3-beta.4", true], ["^1.2.3-beta.2", "1.2.3-beta.1", false], ["^1.2.3-beta.2", "1.2.3", true],
  ["^1.2.3-beta.2", "1.2.4-beta.1", false], ["^1.2.3", "1.3.0-beta.1", false], ["*", "1.0.0-beta.1", false], [">=1.0.0-beta.1", "1.0.0-beta.3", true],
];
for (const [range, version, expected] of SAT) {
  test(`satisfies(${version}, "${range}") = ${expected}`, () => {
    assert.equal(D.satisfies(version, range), expected);
  });
}

test("specs that are not registry versions are skipped, dist-tags are tags", () => {
  for (const s of ["workspace:*", "workspace:^1.0.0", "file:../shared", "link:../x", "npm:other@^1.0.0", "github:user/repo", "user/repo", "https://host/x.tgz", "git+https://github.com/a/b.git", "git" + "@github.com:a/b.git"]) {
    assert.equal(D.parseRange(s).kind, "skip", s);
  }
  assert.deepEqual(D.parseRange("latest"), { kind: "tag", tag: "latest" });
  assert.deepEqual(D.parseRange("next"), { kind: "tag", tag: "next" });
  assert.equal(D.parseRange("^1.0.0").kind, "range");
  assert.equal(D.parseRange("not a range at all ???").kind, "skip");
  assert.equal(D.satisfies("1.0.0", "workspace:*"), false);
});

test("maxSatisfying returns the highest version in the range, honoring the prerelease rule", () => {
  const list = ["1.0.0", "1.2.0", "1.10.0", "1.3.0-beta.1", "2.0.0", "2.1.0-rc.1"];
  assert.equal(D.maxSatisfying(list, "^1.0.0"), "1.10.0");
  assert.equal(D.maxSatisfying(list, "~1.2.0"), "1.2.0");
  assert.equal(D.maxSatisfying(list, "^1.3.0-beta.0"), "1.10.0");
  assert.equal(D.maxSatisfying(["1.3.0-beta.1", "1.3.0-beta.2"], "^1.3.0-beta.0"), "1.3.0-beta.2");
  assert.equal(D.maxSatisfying(list, "*"), "2.0.0");
  assert.equal(D.maxSatisfying(list, "^3.0.0"), null);
  assert.equal(D.maxSatisfying(list, "workspace:*"), null);
});

test("minVersion is the floor of a range", () => {
  assert.equal(D.minVersion("^1.2.3"), "1.2.3");
  assert.equal(D.minVersion("~1.2"), "1.2.0");
  assert.equal(D.minVersion(">1.2.3"), "1.2.4");
  assert.equal(D.minVersion("1.x"), "1.0.0");
  assert.equal(D.minVersion("*"), "0.0.0");
  assert.equal(D.minVersion(">=2.0.0 <3.0.0 || >=1.5.0 <2.0.0"), "1.5.0");
  assert.equal(D.minVersion("workspace:*"), null);
});

test("diffKind tells how far a version is behind another", () => {
  assert.equal(D.diffKind("1.2.3", "2.0.0"), "major");
  assert.equal(D.diffKind("1.2.3", "1.3.0"), "minor");
  assert.equal(D.diffKind("1.2.3", "1.2.4"), "patch");
  assert.equal(D.diffKind("1.2.3-beta.1", "1.2.3"), "prerelease");
  assert.equal(D.diffKind("1.2.3", "1.2.3"), null);
  assert.equal(D.diffKind("2.0.0", "1.0.0"), null);
});

test("depsOf lists dependencies, optional ones and devDependencies once each", () => {
  const rows = D.depsOf({ dependencies: { a: "^1.0.0", b: "2.x" }, devDependencies: { a: "^9.0.0", c: "~3.1.0" }, optionalDependencies: { d: "*" } });
  assert.deepEqual(rows.map((r) => `${r.name}:${r.spec}:${r.dev}`), ["a:^1.0.0:false", "b:2.x:false", "d:*:false", "c:~3.1.0:true"]);
  assert.deepEqual(D.depsOf({}), []);
  assert.deepEqual(D.depsOf(null), []);
});

// ---- registry packument vs spec (recorded fixtures) ----

test("reducePackument keeps names, tags, versions and the deprecation message of recorded packuments", () => {
  const r = D.reducePackument(fixture("request"));
  assert.equal(r.v, 1);
  assert.equal(r.name, "request");
  assert.equal(r.latest, "2.88.2");
  assert.ok(r.versions.includes("2.88.0"));
  assert.match(r.deprecated["2.88.2"], /deprecated/);
  const z = D.reducePackument(fixture("zod"));
  assert.equal(z.latest, "4.6.7");
  assert.deepEqual(z.deprecated, {});
  assert.equal(JSON.stringify(z).includes("dependencies"), false, "per-version metadata is dropped");
});

test("analyze: vite ^8.0.0 resolves to the latest satisfying and is up to date", () => {
  const a = D.analyze({ name: "vite", spec: "^8.0.0" }, D.reducePackument(fixture("vite")));
  assert.equal(a.state, "ok");
  assert.equal(a.current, "8.0.0");
  assert.equal(a.satisfying, "8.4.0");
  assert.equal(a.latest, "8.4.0");
  assert.equal(a.badge, "al día");
  assert.equal(a.prerelease, null, "vite's beta tag (8.4.0-beta.2) is older than latest 8.4.0");
  assert.equal(a.deprecated, null);
});

test("analyze: an old range is major/minor/patch behind and keeps the latest satisfying", () => {
  const data = D.reducePackument(fixture("vite"));
  const major = D.analyze({ name: "vite", spec: "^6.0.0" }, data);
  assert.equal(major.satisfying, "6.4.6");
  assert.equal(major.latest, "8.4.0");
  assert.equal(major.badge, "major");
  const minor = D.analyze({ name: "zod", spec: "^4.1.0" }, D.reducePackument(fixture("zod")));
  assert.equal(minor.satisfying, "4.6.7");
  assert.equal(minor.badge, "al día");
  const pinned = D.analyze({ name: "zod", spec: "4.5.2" }, D.reducePackument(fixture("zod")));
  assert.equal(pinned.satisfying, "4.5.2");
  assert.equal(pinned.badge, "minor");
  const patch = D.analyze({ name: "zod", spec: "~4.6.1" }, D.reducePackument(fixture("zod")));
  assert.equal(patch.satisfying, "4.6.7");
  assert.equal(patch.badge, "al día");
  const patchBehind = D.analyze({ name: "zod", spec: "4.6.5" }, D.reducePackument(fixture("zod")));
  assert.equal(patchBehind.badge, "patch");
});

test("analyze: prisma's newest prerelease tag ahead of latest is reported with its tag", () => {
  const a = D.analyze({ name: "@prisma/client", spec: "^7.0.0" }, D.reducePackument(fixture("@prisma+client")));
  assert.equal(a.latest, "7.10.1");
  assert.equal(a.prerelease, "7.11.0-dev.4");
  assert.equal(a.prereleaseTag, "dev");
  assert.equal(a.badge, "al día");
});

test("analyze: deprecated packages are flagged with the registry's message", () => {
  const a = D.analyze({ name: "request", spec: "^2.88.0" }, D.reducePackument(fixture("request")));
  assert.match(a.deprecated, /request has been deprecated/);
  assert.equal(a.latest, "2.88.2");
});

test("analyze: tags, skipped specs and missing data", () => {
  const data = D.reducePackument(fixture("vite"));
  const tag = D.analyze({ name: "vite", spec: "beta" }, data);
  assert.equal(tag.satisfying, "8.4.0-beta.2");
  assert.equal(tag.badge, "patch", "a prerelease tag whose release is out counts as a patch behind");
  const skip = D.analyze({ name: "@app/shared", spec: "workspace:*" }, null);
  assert.equal(skip.state, "omitida");
  assert.equal(skip.note, "workspace");
  assert.equal(D.analyze({ name: "x", spec: "^1.0.0" }, null).state, "sin-datos");
  const none = D.analyze({ name: "vite", spec: "^99.0.0" }, data);
  assert.equal(none.satisfying, null);
  assert.equal(none.current, "99.0.0");
});

test("analyze: a package of the project itself (workspace sibling) is skipped even when the registry knows the name", () => {
  const a = D.analyze({ name: "okf-acme", spec: "*" }, D.reducePackument(fixture("zod")), true);
  assert.equal(a.state, "omitida");
  assert.equal(a.note, "workspace");
  assert.equal(a.badge, null);
});

test("sortRows puts deprecated first, then the farthest behind; countBadges sums them", () => {
  const rows = [
    { name: "b", badge: "al día", state: "ok" }, { name: "a", badge: "major", state: "ok" }, { name: "c", badge: "patch", state: "ok" },
    { name: "d", badge: "minor", state: "ok", deprecated: "x" }, { name: "e", state: "omitida" }, { name: "f", state: "sin-datos" },
  ];
  assert.deepEqual(D.sortRows(rows).map((r) => r.name), ["d", "a", "c", "f", "b", "e"], "rows without data come before the up-to-date ones");
  const c = D.countBadges(rows);
  assert.equal(c.major, 1); assert.equal(c.minor, 1); assert.equal(c.patch, 1); assert.equal(c["al día"], 1);
  assert.equal(c.deprecada, 1); assert.equal(c.omitida, 1); assert.equal(c["sin datos"], 1);
});

test("ageText", () => {
  assert.equal(D.ageText(0), "");
  assert.equal(D.ageText(1000, 1000), "ahora");
  assert.equal(D.ageText(0 + 1, 31001), "hace 31 s");
  assert.equal(D.ageText(1, 180001), "hace 3 min");
  assert.equal(D.ageText(1, 7200001), "hace 2 h");
  assert.equal(D.ageText(1, 172800001), "hace 2 d");
});
