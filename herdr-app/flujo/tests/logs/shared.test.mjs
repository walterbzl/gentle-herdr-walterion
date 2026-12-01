// T38d / C36 items 5, 13, 14, 15, 17: shared state consumers (flujo.logs, flujo.proyecto), own-tab polling rule, the
// retry rule of an empty project on a tool tab, the model reading the shared lines, and the level vocabulary.
// Run:  node --test flujo/tests/logs/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const mod = (f, m = "flujo-logs") => import(pathToFileURL(path.join(mods, m, f)).href);
const Sh = await mod("shared.js");
const M = await mod("model.js");
const L = await mod("logs.js");

const NOW = 1_800_000_000_000;
const ROOT = "C:\\Users\\x\\Proyectos\\Vigia";
const pub = (over = {}) => ({ [ROOT]: { BE: { name: "vigia-be", state: "live", lines: ["[10:00:00] INFO: uno", "[10:00:01] ERROR: dos"], ts: NOW - 1000 }, FE: { name: "vigia-fe", state: "live", lines: "> vite\nready", ts: NOW - 500 }, ...over } });

// ---- flujo.logs (item 13) --------------------------------------------------------------------------------------

test("sharedServerLog: fresh lines of the project's server (array or text); stale, missing, other terminal or bad shapes -> null", () => {
  const r = Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW });
  assert.deepEqual(r, { text: "[10:00:00] INFO: uno\n[10:00:01] ERROR: dos", name: "vigia-be", state: "live" });
  assert.equal(Sh.sharedServerLog(pub(), ROOT, "FE", { now: NOW }).text, "> vite\nready");
  assert.equal(Sh.sharedServerLog(pub(), "c:/users/x/proyectos/vigia/", "be", { now: NOW }).name, "vigia-be", "slashes, case, role case");
  assert.equal(Sh.sharedServerLog(pub(), "C:\\Users\\x\\Proyectos\\Vigia\\backend", "BE", { now: NOW }).name, "vigia-be", "a root that relates to the key");
  assert.equal(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW + 5000 }), null, "5 s old is stale");
  assert.notEqual(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW + 3999 }), null, "just under 5 s is fresh");
  assert.equal(Sh.sharedServerLog(pub(), "C:\\Otro\\Proyecto", "BE", { now: NOW }), null, "never another project's lines");
  assert.equal(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW, name: "vigia-be-2" }), null, "another (restarted) terminal");
  assert.notEqual(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW, name: "VIGIA-BE" }), null);
  assert.equal(Sh.sharedServerLog(pub({ FE: undefined }), ROOT, "FE", { now: NOW }), null);
  assert.equal(Sh.sharedServerLog(pub({ BE: { name: "x", lines: [], ts: "no" } }), ROOT, "BE", { now: NOW }), null, "no timestamp");
  assert.equal(Sh.sharedServerLog(pub({ BE: { name: "x", lines: 5, ts: NOW } }), ROOT, "BE", { now: NOW }), null, "lines of an unknown shape");
  assert.equal(Sh.sharedServerLog(pub({ BE: { name: "x", lines: [], ts: NOW } }), ROOT, "BE", { now: NOW }).text, "", "a server with no output yet is fresh and empty");
  for (const bad of [null, undefined, "x", 3, [], {}]) assert.equal(Sh.sharedServerLog(bad, ROOT, "BE", { now: NOW }), null);
  assert.equal(Sh.sharedServerLog(pub(), "", "BE", { now: NOW }), null);
  assert.equal(Sh.LOGS_KEY, "flujo.logs");
});

const term = (address, name) => ({ address, state: "live", name });
const fakeModel = (shared, calls) => new M.LogModel({
  now: () => NOW,
  hcRead: async (address, lines) => { calls.push([address, lines]); return "[10:00:09] INFO: de hc"; },
  sharedLog: shared,
});

test("model reads the shared lines (no hc read) while fresh and falls back to hc read when they are stale or absent", async () => {
  const calls = [];
  let value = pub();
  let clock = NOW;
  const m = fakeModel((role, name) => Sh.sharedServerLog(value, ROOT, role, { now: clock, name })?.text ?? null, calls);
  m.setServers({ BE: term("t1", "vigia-be"), FE: term("t2", "vigia-fe") });
  assert.equal(await m.refresh(["sv:BE", "sv:FE"]), true);
  assert.deepEqual(calls, [], "no hc read for flujo servers while es-servers publishes");
  assert.deepEqual(m.entries("sv:BE").map((e) => e.message), ["uno", "dos"]);
  assert.equal(m.entries("sv:BE")[1].level, "ERROR");
  assert.equal(m.info("sv:BE").loaded, true);
  assert.equal(await m.refresh(["sv:BE"]), false, "an unchanged shared text is no change");
  value = pub({ BE: { name: "vigia-be", state: "live", lines: ["[10:00:00] INFO: uno", "[10:00:01] ERROR: dos", "[10:00:02] INFO: tres"], ts: clock } });
  assert.equal(await m.refresh(["sv:BE"]), true);
  assert.equal(m.entries("sv:BE").length, 3);
  clock += 6000; // es-servers stopped publishing
  await m.refresh(["sv:BE"]);
  assert.deepEqual(calls, [["t1", 2000]], "falls back to its own hc read");
  assert.deepEqual(m.entries("sv:BE").map((e) => e.message), ["de hc"]);
});

test("a widened window (Cargar más antiguas) reads with hc read even when fresh lines are published; a throwing sharedLog is ignored", async () => {
  const calls = [];
  const m = fakeModel(() => "[10:00:00] INFO: compartido\n".repeat(M.SHARED_FULL), calls);
  m.setServers({ BE: term("t1", "vigia-be"), FE: null });
  await m.refresh(["sv:BE"]);
  assert.equal(calls.length, 0);
  assert.equal(m.get("sv:BE").more, true, "as many lines as the published window: older ones may exist");
  assert.equal(await m.loadMore("sv:BE"), true);
  assert.deepEqual(calls.at(-1), ["t1", 4000]);
  const m2 = fakeModel(() => { throw new Error("shared roto"); }, calls);
  m2.setServers({ BE: term("t9", "x"), FE: null });
  await m2.refresh(["sv:BE"]);
  assert.equal(m2.info("sv:BE").error, null);
  assert.equal(m2.entries("sv:BE").length, 1);
  const small = fakeModel(() => "[10:00:00] INFO: una", []);
  small.setServers({ BE: term("t1", "x"), FE: null });
  await small.refresh(["sv:BE"]);
  assert.equal(small.get("sv:BE").more, false);
});

// ---- flujo.proyecto (item 14) ----------------------------------------------------------------------------------

test("sharedProject: the published root only for the tab it was published for", () => {
  const v = { tabId: "tb1", root: "C:\\p\\Vigia", ts: 5 };
  assert.equal(Sh.sharedProject(v, "tb1"), "C:\\p\\Vigia");
  assert.equal(Sh.sharedProject(v, "tb2"), "", "another tab: fall back to the watcher");
  assert.equal(Sh.sharedProject({ tabId: "tb1", root: "", ts: 1 }, "tb1"), "", "published as no project: the watcher decides");
  assert.equal(Sh.sharedProject({ tabId: "tb1", root: "  " }, "tb1"), "");
  for (const bad of [null, undefined, "x", 4, []]) assert.equal(Sh.sharedProject(bad, "tb1"), "");
  assert.equal(Sh.sharedProject(v, ""), "");
  assert.equal(Sh.sharedProject(v, undefined), "");
  assert.equal(Sh.PROYECTO_KEY, "flujo.proyecto");
});

// ---- own tab shown (item 15) -----------------------------------------------------------------------------------

const spaces = (activeTab) => [{ id: "s1", active: true, tabs: [{ id: "tbA", active: activeTab === "tbA" }, { id: "tbB", active: activeTab === "tbB" }, { id: "tbC", active: activeTab === "tbC" }] }, { id: "s2", active: false, tabs: [{ id: "tbD", active: true }] }];
const logsPane = (tab) => ({ pane: `p-${tab}`, mod: "flujo-logs", tab, terminal: null });
const termPane = (tab) => ({ pane: `q-${tab}`, tab, terminal: "t1", cwd: "C:\\x" });

test("ownTabShown: polls only while a flujo-logs pane is in the shown tab", () => {
  const panes = [logsPane("tbB"), termPane("tbA")];
  assert.equal(Sh.ownTabShown({ spaces: spaces("tbB"), panes }), true);
  assert.equal(Sh.ownTabShown({ spaces: spaces("tbA"), panes }), false, "another tab is shown");
  assert.equal(Sh.ownTabShown({ spaces: [{ id: "s", active: false, tabs: [{ id: "tbB", active: true }] }], panes }), false, "its space is not the shown one");
  assert.equal(Sh.ownTabShown({ spaces: [], panes }), false);
  assert.equal(Sh.ownTabShown({ spaces: spaces("tbB"), panes: [termPane("tbB")] }), false, "no flujo-logs pane there");
  assert.equal(Sh.ownTabShown({ spaces: spaces("tbB"), panes: undefined }), false);
});

test("ownTabShown: with several flujo-logs tabs the project tells them apart", () => {
  const panes = [logsPane("tbB"), logsPane("tbC")];
  const base = { spaces: spaces("tbB"), panes, root: "C:\\p\\Vigia" };
  assert.equal(Sh.ownTabShown({ ...base, resolvedRoot: "c:/p/vigia/" }), true, "same project");
  assert.equal(Sh.ownTabShown({ ...base, resolvedRoot: "C:\\p\\Nova" }), false, "the shown tab is another project's");
  assert.equal(Sh.ownTabShown({ ...base, resolvedRoot: "" }), false, "unknown: wait for the project, do not poll blindly");
  assert.equal(Sh.ownTabShown({ ...base, spaces: spaces("tbA"), resolvedRoot: "c:/p/vigia" }), false);
});

// ---- empty project on a tool tab (item 5) ----------------------------------------------------------------------

test("toolTabNoProject: only a tool tab with no project asks for a retry", () => {
  const tab = { id: "tbB" };
  assert.equal(Sh.toolTabNoProject({ root: "", tab, panes: [logsPane("tbB")] }), true);
  for (const mod of ["flujo-api", "flujo-sql", "flujo-logs"]) assert.equal(Sh.toolTabNoProject({ root: "", tab, panes: [{ pane: "p", mod, tab: "tbB", terminal: null }] }), true, mod);
  assert.equal(Sh.toolTabNoProject({ root: "C:\\p", tab, panes: [logsPane("tbB")] }), false, "resolved");
  assert.equal(Sh.toolTabNoProject({ root: "", tab, panes: [termPane("tbB")] }), false, "a terminal tab with no project is just `Sin proyecto`");
  assert.equal(Sh.toolTabNoProject({ root: "", tab, panes: [logsPane("tbC")] }), false, "the tool pane is in another tab");
  assert.equal(Sh.toolTabNoProject({ root: "", tab: null, panes: [logsPane("tbB")] }), false);
  assert.equal(Sh.RETRY_MS, 1000);
});

test("retryDelay (RB-12d / A-L1): 1 s, 2 s, 4 s … capped at 30 s; a bad attempt counts as the first", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, 1000].map(Sh.retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.deepEqual([-3, NaN, undefined, "x"].map(Sh.retryDelay), [1000, 1000, 1000, 1000]);
  assert.equal(Sh.RETRY_MAX_MS, 30000);
});

// ---- level vocabulary and 24 h clock (item 17) ----------------------------------------------------------------

test("level vocabulary: chips are the full words ERROR WARN INFO DEBUG TRACE FATAL OTRO; internal ids and the parser are unchanged", () => {
  assert.deepEqual(L.LEVEL_CHIPS.map((l) => L.levelLabel(l)), ["ERROR", "WARN", "INFO", "DEBUG", "TRACE", "FATAL", "OTRO"]);
  assert.deepEqual([...L.LEVEL_CHIPS].sort(), [...L.LEVELS].sort(), "every level has a chip");
  assert.equal(L.levelLabel("UNKNOWN"), "OTRO");
  assert.equal(L.levelLabel("nada"), "OTRO");
  assert.equal(L.levelLabel("WARN"), "WARN");
  assert.equal(L.levelFrom("wat"), "UNKNOWN");
  for (const w of Object.values(L.LEVEL_LABEL)) assert.ok(w.length >= 4, `${w} is not an abbreviation`);
});

test("24 h clock: 12-hour Vite times become 24 h; no view formats a 12-hour clock", () => {
  const parse = (t) => L.parseText(t, { now: new Date(2026, 10, 28, 12, 0, 0).getTime() }).entries[0].time;
  assert.equal(parse("3:42:49 p. m. [vite] hmr update"), "15:42:49");
  assert.equal(parse("12:05:00 a. m. [vite] x"), "00:05:00");
  assert.equal(parse("12:30:00 p. m. [vite] x"), "12:30:00");
  assert.equal(parse("11:59:59 PM [vite] x"), "23:59:59");
  for (const m of ["es-inspector", "flujo-logs"]) {
    for (const f of fs.readdirSync(path.join(mods, m)).filter((x) => x.endsWith(".js"))) {
      const src = fs.readFileSync(path.join(mods, m, f), "utf8");
      assert.ok(!/toLocaleTimeString|hour12|hourCycle/.test(src), `${m}/${f} formats a locale clock`);
    }
  }
});

test("the log views draw their level chips and cells with the shared words (no abbreviations)", () => {
  for (const f of [["es-inspector", "logs-tab.js"], ["flujo-logs", "main.js"]]) {
    const src = fs.readFileSync(path.join(mods, ...f), "utf8");
    assert.ok(/LEVEL_CHIPS/.test(src), `${f.join("/")} builds the chips from LEVEL_CHIPS`);
    assert.ok(/levelLabel\(/.test(src), `${f.join("/")} shows levelLabel`);
    assert.ok(!/LEVEL_SHORT/.test(src), `${f.join("/")} still uses the abbreviations`);
  }
});

// ---- T38e: flujo.logs.readAt heartbeat (a quiet server is still fresh) ---------------------------------------------
test("T38e/T40: a quiet server (old ts) is fresh while readAt[root] is < 10 s old; stale readAt -> null (hc read)", () => {
  const quiet = pub({ BE: { name: "vigia-be", state: "live", lines: ["x"], ts: NOW - 600000 } });
  assert.equal(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW }), null, "no readAt: old ts rule, stale");
  const ok = Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 1000 } });
  assert.deepEqual(ok, { text: "x", name: "vigia-be", state: "live" });
  assert.notEqual(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 5000 } }), null, "T40: 5 s old (a heartbeat every 5 s) is still fresh");
  assert.notEqual(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 9999 } }), null, "just under 10 s is fresh");
  assert.equal(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 10000 } }), null, "10 s old is stale");
  assert.equal(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 12000 } }), null, "stale readAt wins over a fresh ts");
  assert.equal(Sh.READ_AT_FRESH_MS, 10000);
  assert.equal(Sh.LOGS_FRESH_MS, 5000, "the ts rule (no heartbeat) keeps its 5 s window");
  assert.equal(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 5000 }, maxAge: 5000 }), null, "an explicit maxAge overrides the window");
  assert.notEqual(Sh.sharedServerLog(quiet, "c:/users/x/proyectos/vigia/", "be", { now: NOW, readAt: { [ROOT]: NOW - 100 } }), null, "root matching like the lines");
  assert.equal(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW - 100 }, name: "otro" }), null, "still never another terminal");
  assert.equal(Sh.sharedServerLog(quiet, ROOT, "BE", { now: NOW, readAt: { [ROOT]: NOW + 3000 } }), null, "a future stamp is not trusted");
});

test("T38e: missing readAt (or none for this root, or a bad shape) falls back to the old ts rule", () => {
  for (const bad of [null, undefined, {}, [], "x", 5, { "C:/Otro": NOW }, { [ROOT]: "no" }]) {
    assert.notEqual(Sh.sharedServerLog(pub(), ROOT, "BE", { now: NOW, readAt: bad }), null, `fresh ts, readAt ${JSON.stringify(bad)}`);
    assert.equal(Sh.sharedServerLog(pub({ BE: { name: "vigia-be", state: "live", lines: [], ts: NOW - 60000 } }), ROOT, "BE", { now: NOW, readAt: bad }), null, `stale ts, readAt ${JSON.stringify(bad)}`);
  }
  assert.equal(Sh.READ_AT_KEY, "flujo.logs.readAt");
  assert.equal(Sh.readAtOf({ [ROOT]: 7 }, ROOT), 7);
  assert.equal(Sh.readAtOf(null, ROOT), null);
});

test("T38e: both consumers pass shared(\"flujo.logs.readAt\") to sharedServerLog", () => {
  for (const f of ["es-inspector/logs-tab.js", "flujo-logs/main.js"]) {
    const s = fs.readFileSync(path.join(mods, f), "utf8");
    assert.match(s, /sharedServerLog\(shared\(LOGS_KEY\), getRoot\(\), role, \{ name, readAt: shared\(READ_AT_KEY\) \}\)/, f);
  }
});

// T36: the job servers the inspector publishes for the floating logs window.
test("T36: sharedJobs: only the jobs published for this project (normalised root), with a log path; anything else -> null", () => {
  const value = { root: ROOT + "\\", name: "Vigia", jobs: [{ id: "job-4", path: "C:/t/job-4.log", role: "BE", title: "servidor dev" }, { id: "job-5", path: "C:/t/job-5.log", role: "x" }, { id: "job-6" }, null] };
  const got = Sh.sharedJobs(value, ROOT.toLowerCase());
  assert.deepEqual(got, { name: "Vigia", jobs: [{ id: "job-4", path: "C:/t/job-4.log", role: "BE", title: "servidor dev" }, { id: "job-5", path: "C:/t/job-5.log", role: null, title: "job-5" }] });
  assert.equal(Sh.sharedJobs(value, "D:\Otro\Proyecto"), null);
  for (const bad of [null, undefined, "x", [], {}, { root: "", jobs: [] }]) assert.equal(Sh.sharedJobs(bad, ROOT), null, JSON.stringify(bad));
  assert.deepEqual(Sh.sharedJobs({ root: ROOT, jobs: "no" }, ROOT), { name: "", jobs: [] });
  assert.equal(Sh.JOBS_KEY, "flujo.logs.jobs");
});

test("T36: the model takes the shared jobs as job:<id> sources inside the BE segment", () => {
  const m = new M.LogModel({ now: () => NOW, hcRead: async () => null, readText: async () => null, runPs: async () => "" });
  m.setJobs(Sh.sharedJobs({ root: ROOT, jobs: [{ id: "job-4", path: "C:/t/job-4.log", role: "BE" }] }, ROOT).jobs);
  assert.deepEqual(m.segmentIds(M.serverId("BE")), ["sv:BE", "job:job-4"]);
  assert.equal(m.segmentInfo(M.serverId("BE")).jobs, 1);
});
