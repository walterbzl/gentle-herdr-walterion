// Unit tests for mods/flujo-logs/sources.js (project / servers, opened-files store, PowerShell scripts, rotation: S23 / C29).
// Run:  node --test flujo/tests/logs/
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const S = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-logs", "sources.js")).href);

const HOME = "C:\\Users\\demo";
const VIGIA = "C:\\Users\\demo\\Desktop\\appsDemo\\AppAlfa";

const space = (tabs, extra = {}) => ({ id: "sp1", active: true, folder: HOME, tabs, ...extra });
const tab = (id, active = false) => ({ id, name: id, active });
const pane = (id, tabId, cwd, extra = {}) => ({ pane: id, tab: tabId, terminal: `t${id}`, cwd, focused: false, ...extra });
const term = (address, role, root, state = "live", name = `${role}-${address}`) => ({ address, name, state, labels: { "flujo.role": role, "flujo.root": root } });

test("legacySlugOf follows C3 (the leaf-only name of before B-M2); slugOf adds the root hash", () => {
  assert.equal(S.legacySlugOf(VIGIA), "appalfa");
  assert.equal(S.legacySlugOf("C:\\x\\NOVA_Compras\\"), "nova-compras");
  assert.equal(S.legacySlugOf("C:\\x\\" + "a".repeat(40)).length, 24);
  assert.equal(S.legacySlugOf(""), "proyecto");
  assert.match(S.slugOf(VIGIA), /^appalfa-[0-9a-f]{8}$/);
  assert.notEqual(S.slugOf("C:\\a\\main"), S.slugOf("C:\\b\\main"));
});

// CHANGED (C30 / S24): the three resolveProject tests encoded the old fallbacks (common ancestor, focused cwd, space folder,
// tab name looked up in terminal cwds). The project now comes from project.js (flujo/tests/project/); sources.js only
// keeps the server lookup for a root.
test("the old project rules are gone from sources.js: no resolveProject, candidateCwds, pickRoot, commonAncestor, rootFromTabName", () => {
  for (const name of ["resolveProject", "candidateCwds", "pickRoot", "commonAncestor", "rootFromTabName"]) assert.equal(S[name], undefined, name);
});

test("serversByRole: one terminal per role for the root, live first", () => {
  const terms = [term("t1", "BE", VIGIA, "exited"), term("t2", "BE", VIGIA.toLowerCase() + "\\", "live"), term("t3", "FE", VIGIA), term("t4", "FE", "D:\\Work\\Otro"), { address: "t9", labels: {} }];
  const r = S.serversByRole(terms, VIGIA);
  assert.equal(r.BE.address, "t2");
  assert.equal(r.FE.address, "t3");
  assert.deepEqual(S.serversByRole(terms, "D:\\nada"), { BE: null, FE: null });
  assert.deepEqual(S.serversByRole([], VIGIA), { BE: null, FE: null });
});

test("store: only paths are persisted; parse is tolerant", () => {
  const files = ["C:\\logs\\app.log", "D:\\x\\err.log"];
  const text = S.storeText(files);
  assert.deepEqual(JSON.parse(text), { version: 1, files });
  assert.deepEqual(S.parseStore(text), files);
  assert.deepEqual(S.parseStore("\uFEFF" + text), files);
  for (const bad of ["", "not json", "null", "{}", '{"files":"x"}', '{"files":[1,null,{"a":1}]}']) assert.deepEqual(S.parseStore(bad), [], bad);
  // junk entries are dropped, paths are unique case-insensitively, quotes trimmed, control characters refused
  assert.deepEqual(S.parseStore(JSON.stringify({ files: ["C:\\a.log", "c:/A.LOG".replace("/", "\\"), '"C:\\b.log"', "", "bad\u0001path", 7] })), ["C:\\a.log", "C:\\b.log"]);
  // nothing but paths: extra fields (a token someone pasted) never reach the file
  assert.deepEqual(Object.keys(JSON.parse(S.storeText(["C:\\a.log"]))), ["version", "files"]);
});

test("addPaths / removePath keep order, uniqueness and the cap", () => {
  assert.deepEqual(S.addPaths(["C:\\a.log"], ["C:\\B.log", "c:\\a.log"]), ["C:\\a.log", "C:\\B.log"]);
  assert.deepEqual(S.addPaths([], "C:\\one.log"), ["C:\\one.log"]);
  assert.deepEqual(S.removePath(["C:\\a.log", "C:\\b.log"], "c:\\A.log"), ["C:\\b.log"]);
  const many = Array.from({ length: 30 }, (_, i) => `C:\\f${i}.log`);
  assert.equal(S.addPaths([], many).length, S.MAX_FILES);
});

test("fileLabels: the file name, with its folder when a name repeats", () => {
  assert.deepEqual(S.fileLabels(["C:\\a\\app.log", "C:\\b\\err.log"]), ["app.log", "err.log"]);
  assert.deepEqual(S.fileLabels(["C:\\a\\app.log", "C:\\b\\APP.log"]), ["a/app.log", "b/APP.log"]);
  assert.equal(S.baseName("C:\\x\\y\\z.log"), "z.log");
  assert.equal(S.baseName("/x/y.log"), "y.log");
});

test("psEncode is UTF-16LE base64 (what -EncodedCommand wants) and psArgs never exposes the script text", () => {
  for (const s of ["Get-Date", "ñandú 'x' \"y\" 日本語 \u{1F4CA}", ""]) assert.equal(S.psEncode(s), Buffer.from(s, "utf16le").toString("base64"), s);
  const a = S.psArgs("Write-Output 'hola'");
  assert.deepEqual(a.slice(0, 5), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"]);
  assert.ok(!a.join(" ").includes("hola"));
});

test("tailScript reads the end read-only, quotes the path, shares the file with its writer", () => {
  const s = S.tailScript("C:\\logs\\o'brien.log", 4096);
  assert.ok(s.includes("$p = 'C:\\logs\\o''brien.log'"));
  assert.ok(s.includes("[IO.FileAccess]::Read"));
  assert.ok(s.includes("[IO.FileShare]::ReadWrite"));
  assert.ok(s.includes("[Math]::Min($len, 4096)"));
  assert.ok(!/Set-Content|Add-Content|Out-File|Remove-Item|\[IO\.File\]::(Write|Delete|Append)/.test(s)); // never writes
  assert.ok(S.tailScript("x", 1).includes("[Math]::Min($len, 1024)")); // a floor
});

test("parseTail: whole file, partial tail drops the cut first line, missing, error, BOM", () => {
  const whole = S.parseTail("SIZE=20\r\nMTIME=639\r\nREAD=20\r\n---\r\nline one\r\nline two\r\n");
  assert.deepEqual([whole.size, whole.mtime, whole.read, whole.partial], [20, 639, 20, false]);
  assert.equal(whole.text, "line one\nline two\n");
  const part = S.parseTail("SIZE=9000\nMTIME=1\nREAD=40\n---\nrtial cut line\nfull line A\nfull line B");
  assert.equal(part.partial, true);
  assert.equal(part.text, "full line A\nfull line B");
  assert.equal(S.parseTail("SIZE=9000\nMTIME=1\nREAD=40\n---\nonly a cut line").text, "");
  assert.deepEqual(S.parseTail("MISSING\r\n"), { missing: true });
  assert.deepEqual(S.parseTail("ERROR=Acceso denegado\n"), { error: "Acceso denegado" });
  assert.match(S.parseTail("garbage").error, /inesperada/);
  assert.equal(S.parseTail("SIZE=3\nMTIME=1\nREAD=3\n---\n\uFEFFabc").text, "abc");
});

test("searchScript: literal by default, regex when asked, quoted, read-only, capped", () => {
  const lit = S.searchScript("C:\\l\\a.log", "it's [x]", { max: 200 });
  assert.ok(lit.includes("$q = 'it''s [x]'"));
  assert.ok(lit.includes("-SimpleMatch"));
  assert.ok(lit.includes("-le 200"));
  assert.ok(lit.includes("-LiteralPath $p"));
  assert.ok(!S.searchScript("p", "x", { regex: true }).includes("-SimpleMatch"));
  assert.ok(!/Set-Content|Add-Content|Out-File|Remove-Item/.test(lit));
});

test("parseSearch: hits with line numbers, the total, missing and error", () => {
  const r = S.parseSearch("12|2026-11-28 ERROR boom | with pipe\r\n4001|otra\r\nCOUNT=3\r\n");
  assert.deepEqual(r.hits, [{ line: 12, text: "2026-11-28 ERROR boom | with pipe" }, { line: 4001, text: "otra" }]);
  assert.equal(r.total, 3);
  assert.deepEqual(S.parseSearch("COUNT=0\n"), { hits: [], total: 0 });
  assert.deepEqual(S.parseSearch("\nMISSING\n"), { missing: true });
  assert.deepEqual(S.parseSearch("ERROR=El patrón no es válido\n"), { error: "El patrón no es válido" });
  assert.deepEqual(S.parseSearch(""), { hits: [], total: 0 });
});

test("detectRotation: smaller size = truncated; other beginning = rotated; growth is neither", () => {
  const head = "a".repeat(200);
  const full = (size, h = head) => ({ mode: "full", size, head: h, mtime: 0 });
  assert.equal(S.detectRotation(full(500), full(800)), null);
  assert.equal(S.detectRotation(full(500), full(500)), null);
  assert.equal(S.detectRotation(full(500), full(100)), "truncated");
  assert.equal(S.detectRotation(full(500), full(900, "b".repeat(200))), "rotated");
  assert.equal(S.detectRotation(full(50, "x"), full(80, "y")), null); // too short to compare beginnings
  assert.equal(S.detectRotation(null, full(1)), null);
  const tail = (size, mtime, h = head) => ({ mode: "tail", size, mtime, head: h });
  assert.equal(S.detectRotation(tail(9e6, 1), tail(9.5e6, 2, "zzz")), null); // a growing big file: its tail window slides
  assert.equal(S.detectRotation(tail(9e6, 1), tail(1e6, 2)), "truncated");
  assert.equal(S.detectRotation(tail(9e6, 1), tail(9e6, 2, "other")), "rotated");
  assert.equal(S.detectRotation(tail(9e6, 1), tail(9e6, 1)), null);
  assert.match(S.ROTATION_NOTICE.truncated, /truncó/);
  assert.match(S.ROTATION_NOTICE.rotated, /rotó/);
  assert.equal(S.headOf("x".repeat(500)).length, 200);
});

test("emptyServerText (T9, S1): the neutral single-session hint (the same one servers-section shows), no orchestrator and no AGENTE_* role names", () => {
  assert.equal(S.emptyServerText("BE"), "Sin servidor BE: la sesión lo inicia cuando haga falta.");
  assert.equal(S.emptyServerText("FE"), "Sin servidor FE: la sesión lo inicia cuando haga falta.");
  assert.equal(S.AGENT_OF, undefined, "the AGENTE_* role table is gone");
  const sec = fs.readFileSync(path.join(here, "..", "..", "..", "mods", "es-inspector", "servers-section.js"), "utf8");
  assert.match(sec, /export const emptyServerText = \(role\) => `Sin servidor \$\{role\}: la sesión lo inicia cuando haga falta\.`;/, "servers-section.js says the same text");
});

// ---- T12b (A-L4 / A-M3) --------------------------------------------------------------------------------------------
test("addPathsInfo: how many paths did not fit in MAX_FILES (the 13th file is said, not dropped silently)", () => {
  const many = Array.from({ length: S.MAX_FILES + 3 }, (_, i) => `C:\\f${i}.log`);
  const r = S.addPathsInfo([], many);
  assert.equal(r.files.length, S.MAX_FILES);
  assert.deepEqual(r.files, S.addPaths([], many));
  assert.equal(r.dropped, 3);
  assert.equal(S.addPathsInfo(r.files, [many[0].toLowerCase()]).dropped, 0, "a file already open is not a drop");
  assert.equal(S.addPathsInfo([], ["C:\\a.log", "bad\u0001"]).dropped, 0, "an invalid path is not a drop");
  assert.match(S.filesLimitText(1), new RegExp(`${S.MAX_FILES}.*1 archivo`));
  assert.match(S.filesLimitText(3), new RegExp(`${S.MAX_FILES}.*3 archivos`));
});

test("filePollIds: the active file every tick; the others only under Todos and at most every FILE_SLOW_MS; unread ones once", () => {
  const now = 1_000_000;
  const files = [{ id: "file:a", loaded: true }, { id: "file:b", loaded: true }, { id: "file:c", loaded: false }];
  const plan = (o) => S.filePollIds({ files, active: null, showingAll: false, force: false, tail: true, now, lastAt: new Map(), ...o });
  assert.equal(S.FILE_SLOW_MS, 15000);
  assert.deepEqual(plan({ active: "file:a" }), ["file:a", "file:c"], "active + the never-read one");
  assert.deepEqual(plan({ showingAll: true, lastAt: new Map([["file:a", now - 1000], ["file:b", now - 1000]]) }), ["file:c"]);
  assert.deepEqual(plan({ showingAll: true, lastAt: new Map([["file:a", now - 15000], ["file:b", now - 14999]]) }), ["file:a", "file:c"]);
  assert.deepEqual(plan({ active: "sv:BE" }), ["file:c"], "a server shown: files are not read");
  assert.deepEqual(plan({ active: "file:a", tail: false }), ["file:c"], "tail off: nothing is re-read");
  assert.deepEqual(plan({ active: "file:a", tail: false, force: true }), ["file:a", "file:c"], "forced (a click) reads the active one");
});
