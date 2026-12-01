// T20 / S20: the CORE tab's pure data (mods/es-inspector/core/modelo.js) and its wiring contract.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
const M = await import(pathToFileURL(path.join(mod, "core", "modelo.js")).href);
const read = (f) => fs.readFileSync(path.join(mod, f), "utf8");
const NOW = Date.parse("2026-11-30T20:00:00Z");

test("parseEngramHealth: status ok + latency; never keeps the token; errors", () => {
  const out = '{"status":"ok","version":"3.7.2","daemon_token":"SECRET"}\n200 0.024102';
  const h = M.parseEngramHealth(out);
  assert.deepEqual(h, { ok: true, code: 200, ms: 24, version: "3.7.2", status: "ok", error: null });
  assert.ok(!JSON.stringify(h).includes("SECRET"));
  assert.equal(M.parseEngramHealth("\n000 0").ok, false);
  assert.equal(M.parseEngramHealth("").ok, false);
  const bad = M.parseEngramHealth("oops\n500 0.01");
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "HTTP 500");
});

test("engram stats / recent parsers", () => {
  assert.deepEqual(M.parseEngramStats('{"total_sessions":2,"total_observations":41,"projects":["a","b"]}'), { observations: 41, sessions: 2, projects: 2 });
  assert.equal(M.parseEngramStats("nope"), null);
  assert.equal(M.parseEngramRecent('[{"created_at":"2026-11-30T19:00:00Z"},{"created_at":"2026-11-30T19:30:00Z"}]'), Date.parse("2026-11-30T19:30:00Z"));
  assert.equal(M.parseEngramRecent("[]"), null);
});

test("gga: version, config (ANSI stripped, `Not set` -> null), hook text", () => {
  assert.equal(M.parseGgaVersion("gga v2.10.1\n\u001b[0m\n"), "2.10.1");
  assert.equal(M.parseGgaVersion("nada"), null);
  const cfg = M.parseGgaConfig("\u001b[1mValues:\u001b[0m\n  PROVIDER:          \u001b[0;32mclaude\u001b[0m\n  RULES_FILE:        \u001b[0;36mAGENTS.md\u001b[0m\n  OPENCODE_VARIANT:  \u001b[1;33mNot set\u001b[0m\n");
  assert.equal(cfg.provider, "claude");
  assert.equal(cfg.rules, "AGENTS.md");
  assert.equal(M.parseGgaConfig("PROVIDER:   Not set").provider, null);
  assert.equal(M.isGgaHook("#!/bin/sh\ngga run || exit 1\n"), true);
  assert.equal(M.isGgaHook("#!/bin/sh\nnpx lint-staged\n"), false);
  assert.equal(M.isGgaHook(null), false);
});

test("registry: list parse, stale = a skill newer than the registry or no registry", () => {
  const l = M.parseRegistryList(JSON.stringify([{ name: "a", scope: "user", path: "C:/a/SKILL.md" }, { name: "b", scope: "project", path: "C:/b/SKILL.md" }, { name: "c", scope: "user", path: "C:/c/SKILL.md" }]));
  assert.deepEqual(l.scopes, { user: 2, project: 1 });
  assert.equal(l.count, 3);
  assert.equal(M.parseRegistryList("not json"), null);
  assert.equal(M.registryStale(1000, [500, 900]), false);
  assert.equal(M.registryStale(1000, [500, 1500]), true);
  assert.equal(M.registryStale(null, [1]), true);
});

test("versions, RDD and review status parsers", () => {
  assert.deepEqual(M.parseShellVersion("gentle-shell 5.1.0\npi 1.6.0\nhome isolated C:\\Users\\u\\.gentle-shell\\agent\n"), { version: "5.1.0", pi: "1.6.0", home: "C:\\Users\\u\\.gentle-shell\\agent", isolated: true });
  assert.equal(M.parseAiVersion("gentle-ai 5.1.0"), "5.1.0");
  assert.equal(M.parseAiVersion(""), null);
  assert.deepEqual(M.parseRddStatus('{"status":{"effective":"on","source":"global"}}'), { effective: "on", source: "global" });
  assert.equal(M.parseRddStatus("x"), null);
  assert.deepEqual(M.parseReviewStatus('{"status":"clean","entries":[{},{}]}'), { lineages: 2, status: "clean" });
  assert.equal(M.parseReviewStatus("Error: bare repository"), null);
});

test("ago: relative age in Spanish", () => {
  assert.equal(M.ago(NOW - 5000, NOW), "hace segundos");
  assert.equal(M.ago(NOW - 5 * 60000, NOW), "hace 5 min");
  assert.equal(M.ago(NOW - 3 * 3600000, NOW), "hace 3 h");
  assert.equal(M.ago(NOW - 72 * 3600000, NOW), "hace 3 d");
  assert.equal(M.ago(null, NOW), null);
});

const full = {
  now: NOW, home: "C:/Users/u",
  engram: { ok: true, ms: 24, version: "3.7.2", project: "demo", observations: 41, lastAt: NOW - 3600000 },
  gga: { installed: true, version: "2.10.1", hook: true, provider: "claude" },
  registry: { count: 70, scopes: { user: 70 }, mtime: NOW - 3600000, stale: false, has: true, path: "C:/Users/u/.atl/skill-registry.md" },
  ai: { version: "5.1.0", rdd: { effective: "on", source: "global" }, lineages: 0, repo: "C:/Users/u/repo" },
  shell: { version: "5.1.0", pi: "1.6.0", session: true, profile: "Flujo", model: "opus-5-5", effort: "high", permission: "default", home: "C:/Users/u/.gentle-shell/agent" },
};

test("buildCards: five cards in order, each ok with 3-5 lines when everything is fine", () => {
  const cards = M.buildCards(full);
  assert.deepEqual(cards.map((c) => c.id), ["engram", "gga", "registry", "ai", "shell"]);
  for (const c of cards) { assert.equal(c.tone, "ok", c.id); assert.ok(c.lines.length >= 3 && c.lines.length <= 5, `${c.id} lines ${c.lines.length}`); assert.equal(c.loading, false); }
  assert.equal(cards[0].lines[0].v, "sí · v3.7.2 · 24 ms");
  assert.equal(cards[0].lines[1].v, "demo");
  assert.equal(cards[0].lines[2].v, "41");
  assert.equal(cards[0].lines[3].v, "hace 1 h");
  assert.equal(cards[2].action.id, "registry-refresh");
  assert.equal(cards[2].action.label, "Refrescar registry");
  assert.equal(cards[4].lines.find((l) => l.k === "home").v, "~/.gentle-shell/agent");
  assert.equal(M.issueCount(cards), 0);
});

test("buildCards: nothing read yet = loading, no lines; missing tools say «no disponible» (never an error text)", () => {
  const loading = M.buildCards({});
  assert.ok(loading.every((c) => c.loading && c.lines.length === 0 && c.tone === "muted"));
  assert.equal(M.issueCount(loading), 0);
  const gone = M.buildCards({ now: NOW, engram: { ok: false, error: "sin respuesta", project: null }, gga: { installed: false }, registry: { count: null, scopes: {}, error: "x" }, ai: { version: null }, shell: { version: null } });
  assert.equal(gone[0].tone, "err");
  assert.equal(gone[0].lines[0].v, "no responde");
  for (const c of gone.slice(1)) assert.equal(c.tone, "warn", c.id);
  assert.ok(gone[1].lines.some((l) => l.v === M.NA && l.tone === "muted"));
  assert.ok(gone[4].lines.every((l) => l.v === M.NA));
  assert.equal(M.issueCount(gone), 5);
});

test("buildCards: warnings (GGA without hook offers `gga install`; stale registry; RDD off; yolo permission)", () => {
  const cards = M.buildCards({ ...full, gga: { installed: true, version: "2.10.1", hook: false, provider: "claude" }, registry: { ...full.registry, stale: true }, ai: { ...full.ai, rdd: { effective: "off", source: "clone_local" } }, shell: { ...full.shell, permission: "yolo" } });
  assert.equal(cards[1].tone, "warn");
  assert.equal(cards[1].action.text, "gga install");
  assert.equal(cards[2].tone, "warn");
  assert.equal(cards[2].lines.find((l) => l.k === "obsoleto").v, "sí · hay skills más nuevas");
  assert.equal(cards[3].tone, "warn");
  assert.equal(cards[4].tone, "warn");
  const unknown = M.buildCards({ ...full, registry: { ...full.registry, stale: null, mtime: null } });
  assert.equal(unknown[2].lines.find((l) => l.k === "obsoleto").v, M.NA, "no stat -> «no disponible», not a guess");
  assert.equal(unknown[2].tone, "muted");
  const slow = M.buildCards({ ...full, engram: { ...full.engram, ms: 1500 } });
  assert.equal(slow[0].tone, "warn");
});

test("wiring: Core is the ninth tab (last of the secondary group), keys 9, overflow, command prefix, icon, square borders", () => {
  const src = read("main.js");
  assert.match(src, /import \{ CoreTab \} from "\.\/core-tab\.js"/);
  assert.match(src, /new CoreTab\(this\)/);
  assert.match(src, /core: \["core-"\]/);
  const keys = JSON.parse(fs.readFileSync(path.join(home, "keys.json"), "utf8"))["layout:herdr-funky-es"];
  assert.equal(keys["ctrl-shift-8"], "es-inspector.tab-core");
  assert.equal(keys["cmd-alt-8"], "es-inspector.tab-core");
  for (let i = 1; i <= 8; i++) assert.ok(String(keys[`ctrl-shift-${i}`]).startsWith("es-inspector.tab-"), `ctrl-shift-${i} kept`);
  assert.ok(fs.existsSync(path.join(mod, "icons", "core.svg")));
  const tab = read("core-tab.js");
  const code = tab.replace(/\/\/.*$/gm, "");
  assert.ok(!/\.rounded\((?!0\))/.test(code), "square borders: only rounded(0)");
  assert.ok(!/toLocale(Time|Date)String/.test(code), "24 h clock helper, no locale clock");
  assert.ok(!/"(?:install|uninstall|delete|remove|reset)"|store-reset|--apply/.test(code), "only read-only commands, plus the registry refresh");
  assert.match(code, /"skill-registry", "refresh"/);
});

test("T19: the orphan guard and the keyless Ver todos window are wired", () => {
  const main = read("main.js");
  assert.match(main, /this\.orphan = true/);
  assert.match(main, /herdrNs\.closeOverlay\(overlayId\)/);
  const salida = read(path.join("trabajo", "salida.js"));
  assert.ok(!/key: TILES_KEY/.test(salida), "no window key: a keyed window remembers where it was dropped");
  const w = read("workers-tab.js");
  assert.match(w, /herdrNs\.closeOverlay\(tilesId\)/);
});

test("CoreTab: not read until it renders; one 60 s timer while shown; ↻ forces a read; a missing tool never throws", async () => {
  const { installHostStubs } = await import(pathToFileURL(path.join(home, "flujo", "tests", "tabs", "_host-stub.mjs")).href);
  installHostStubs();
  const execs = [];
  globalThis.__host = { checking: () => false, home: () => "C:/u", appHome: () => home, theme: () => ({}), fonts: () => [], exec: async (cmd, args) => { execs.push([cmd, ...args].join(" ")); throw new Error("not installed"); } };
  const { CoreTab } = await import(pathToFileURL(path.join(mod, "core-tab.js")).href);
  const tab = new CoreTab({ tab: "core", root: "", touchedRoots: [], feed: null });
  assert.equal(tab.count(), "", "nothing read -> no badge");
  assert.equal(execs.length, 0, "construct reads nothing");
  const timers = [];
  let spawned = null;
  const cx = { timer: { after: (ms) => timers.push(ms) }, spawn: (f) => { spawned = f(cx); }, notify() {} };
  tab.sync(cx);
  tab.sync(cx);
  assert.deepEqual(timers, [60000], "ONE 60 s timer while shown");
  await spawned;
  assert.equal(tab.loading, false);
  for (const k of ["engram", "gga", "registry", "ai", "shell"]) assert.ok(tab.data[k], k);
  assert.equal(tab.data.engram.ok, false);
  assert.equal(tab.data.gga.installed, false);
  const cards = M.buildCards({ ...tab.data, home: "C:/u" });
  assert.equal(cards.length, 5);
  assert.ok(cards.every((c) => !c.loading));
  const before = execs.length;
  tab.load(cx);
  assert.equal(execs.length, before, "a read inside the 60 s window is cached");
  tab.command("refresh", cx);
  await spawned;
  assert.ok(execs.length > before, "↻ reads again");
});
