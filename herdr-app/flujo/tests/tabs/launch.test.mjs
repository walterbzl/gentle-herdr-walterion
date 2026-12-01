// gentle-unico (L19/L20): launch requests of the es-tabs bar buttons (mods/es-tabs/launch.js) and their wiring in main.js.
// Root cause fixed here: the bare `gentle-shell` name resolves, inside a Herdr terminal, to %LOCALAPPDATA%\\Microsoft\\WindowsApps\\gentle-shell.cmd
// (a separate install: no models, stock theme) before %LOCALAPPDATA%\\gentle-shell\\bin\\gentle-shell.cmd (the user's real entry).
// Run:  node --test flujo/tests/tabs/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const read = (rel) => fs.readFileSync(path.join(home, rel), "utf8");
const L = await import(pathToFileURL(path.join(home, "mods", "es-tabs", "launch.js")).href);

const HOME = "C:\\Users\\demo";
const LOCAL = "C:\\Users\\demo\\AppData\\Local";
const REAL = LOCAL + "\\gentle-shell\\bin\\gentle-shell.cmd";
const PROJECT = "C:\\Users\\demo\\Desktop\\Proyectos\\AppAlfa";

test("launch: Gentle Shell runs the absolute real entry %LOCALAPPDATA%\\gentle-shell\\bin\\gentle-shell.cmd, never the bare name", () => {
  const r = L.launchRequest({ kind: "gentle", platform: "windows", localAppData: LOCAL, home: HOME, project: PROJECT, spaceId: "sp1" });
  assert.deepEqual(r, { argv: [REAL], folder: PROJECT, space: "sp1" });
  assert.notEqual(r.argv[0], "gentle-shell");
});

test("launch: the local app data folder is normalised (trailing slash, forward slashes) and falls back to <home>\\AppData\\Local", () => {
  assert.equal(L.gentleEntry({ platform: "windows", localAppData: LOCAL + "\\", home: HOME }), REAL);
  assert.equal(L.gentleEntry({ platform: "windows", localAppData: "C:/Users/demo/AppData/Local/", home: HOME }), REAL);
  assert.equal(L.gentleEntry({ platform: "windows", localAppData: "", home: HOME }), REAL);
  assert.equal(L.gentleEntry({ platform: "windows", localAppData: "%LOCALAPPDATA%", home: HOME }), REAL);
});

test("launch: other platforms keep the plain gentle-shell command", () => {
  assert.deepEqual(L.launchRequest({ kind: "gentle", platform: "linux", home: "/srv/repos", project: "/srv/repos/p" }).argv, ["gentle-shell"]);
});

test("launch: Claude Code runs claude in the project folder", () => {
  assert.deepEqual(L.launchRequest({ kind: "claude", platform: "windows", localAppData: LOCAL, home: HOME, project: PROJECT, spaceId: "sp1" }), { argv: ["claude"], folder: PROJECT, space: "sp1" });
});

test("launch: the plain + terminal has no argv (the core's default shell: PowerShell)", () => {
  const r = L.launchRequest({ kind: "shell", platform: "windows", localAppData: LOCAL, home: HOME, project: PROJECT, spaceId: "sp1" });
  assert.deepEqual(r, { folder: PROJECT, space: "sp1" });
  assert.equal("argv" in r, false);
});

test("launch (C30): no project -> no folder key (never the space folder); no space -> no space key", () => {
  for (const kind of ["gentle", "claude", "shell"]) {
    const r = L.launchRequest({ kind, platform: "windows", localAppData: LOCAL, home: HOME, project: "", spaceId: undefined, spaceFolder: "C:\\Users\\demo\\other" });
    assert.equal("folder" in r, false, kind);
    assert.equal("space" in r, false, kind);
    assert.ok(!JSON.stringify(r).includes("other"), kind);
  }
});

test("launch: an unknown kind is a programming error", () => {
  assert.throws(() => L.launchRequest({ kind: "zsh", platform: "windows", home: HOME }));
});

test("localAppData: asked of the user's real environment through exec, trimmed", async () => {
  const calls = [];
  const exec = async (cmd, args) => { calls.push([cmd, args]); return { code: 0, stdout: "  C:\\Users\\demo\\AppData\\Local \r\n", stderr: "" }; };
  assert.equal(await L.resolveLocalAppData({ exec, home: HOME, platform: "windows" }), LOCAL);
  assert.equal(calls.length, 1);
  assert.match(calls[0][1].join(" "), /%LOCALAPPDATA%/);
});

test("localAppData: exec failing, non-zero, empty or unexpanded falls back to <home>\\AppData\\Local; non-Windows asks nothing", async () => {
  const bad = [async () => { throw new Error("no cmd"); }, async () => ({ code: 1, stdout: "x", stderr: "" }), async () => ({ code: 0, stdout: "\r\n", stderr: "" }), async () => ({ code: 0, stdout: "%LOCALAPPDATA%\r\n", stderr: "" })];
  for (const exec of bad) assert.equal(await L.resolveLocalAppData({ exec, home: HOME, platform: "windows" }), LOCAL);
  let asked = false;
  assert.equal(await L.resolveLocalAppData({ exec: async () => { asked = true; return { code: 0, stdout: "x", stderr: "" }; }, home: "/srv/repos", platform: "linux" }), "");
  assert.equal(asked, false);
});

// ---- wiring in main.js ----

test("main.js: three buttons (+ PowerShell, Gentle Shell, Claude Code) with the requested tooltips, built through launch.js", () => {
  const main = read("mods/es-tabs/main.js");
  assert.match(main, /from "\.\/launch\.js"/);
  assert.match(main, /id\("tab-new"\)/);
  assert.match(main, /id\("tab-gentle"\)/);
  assert.match(main, /id\("tab-claude"\)/);
  assert.match(main, /tooltip\("Nueva sesión de Gentle Shell"\)/);
  assert.match(main, /tooltip\("Nueva sesión de Claude Code"\)/);
  assert.match(main, /icons\/gentle\.svg/);
  assert.match(main, /icons\/claude\.svg/);
  assert.match(main, /this\.launch\("gentle"/);
  assert.match(main, /this\.launch\("claude"/);
  assert.match(main, /this\.launch\("shell"/);
});

test("main.js (C30): the launch never reads space.folder and never runs the bare gentle-shell name", () => {
  const main = read("mods/es-tabs/main.js");
  assert.doesNotMatch(main, /space\??\.folder/);
  assert.doesNotMatch(main, /argv: \["gentle-shell"\]/);
  assert.match(main, /currentProject\(\)/);
});

test("icons: gentle.svg and claude.svg ship in mods/es-tabs/icons", () => {
  for (const f of ["gentle.svg", "claude.svg"]) assert.match(read("mods/es-tabs/icons/" + f), /<svg/);
});

test("preserve: the window buttons and the tab bar's other controls are still there", () => {
  const main = read("mods/es-tabs/main.js");
  for (const id of ["minimize", "maximize", "close-window", "tab-scroll"]) assert.match(main, new RegExp('id\\("' + id + '"|control\\("' + id + '"'));
  assert.match(main, /plus\.svg/);
});
