// Unit tests for mods/es-inspector/servers-logic.js (pure logic of the server panel).
// Run:  node --test flujo/tests/panel/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const L = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "servers-logic.js")).href);

test("stripAnsi removes colours, cursor moves, OSC titles/links, charset selects and carriage returns", () => {
  assert.equal(L.stripAnsi("\u001b[31mERROR\u001b[0m boom"), "ERROR boom");
  assert.equal(L.stripAnsi("\u001b[1;38;5;196mred\u001b[39;49m"), "red");
  assert.equal(L.stripAnsi("a\u001b[2K\u001b[1Gb"), "ab");
  assert.equal(L.stripAnsi("\u001b]0;title\u0007text"), "text");
  assert.equal(L.stripAnsi("\u001b]8;;http://x\u001b\\link\u001b]8;;\u001b\\"), "link");
  assert.equal(L.stripAnsi("\u001b(Bplain"), "plain");
  assert.equal(L.stripAnsi("50%\r60%"), "50%60%");
  assert.equal(L.stripAnsi("keep\ttab\nline"), "keep\ttab\nline");
  assert.equal(L.stripAnsi(null), "");
  assert.equal(L.stripAnsi("sin escapes ñ ó"), "sin escapes ñ ó");
});

test("levelOf detects ERROR / WARN / INFO / DEBUG / OTRO", () => {
  assert.equal(L.levelOf("ERROR boom 1"), "ERROR");
  assert.equal(L.levelOf("npm ERR! code ELIFECYCLE"), "ERROR");
  assert.equal(L.levelOf("[vite] Internal server error: x"), "ERROR");
  assert.equal(L.levelOf("TypeError: x is not a function\n"), "OTRO"); // no keyword: not guessed
  assert.equal(L.levelOf("Uncaught exception in handler"), "ERROR");
  assert.equal(L.levelOf("Error: listen EADDRINUSE :::3000"), "ERROR");
  assert.equal(L.levelOf("WARN slow 2"), "WARN");
  assert.equal(L.levelOf("(node:1) DeprecationWarning: x"), "OTRO"); // glued words are not split
  assert.equal(L.levelOf("warning: deprecated api"), "WARN");
  assert.equal(L.levelOf("INFO tick 3"), "INFO");
  assert.equal(L.levelOf("[info] ready"), "INFO");
  assert.equal(L.levelOf("DEBUG cache hit"), "DEBUG");
  assert.equal(L.levelOf("trace: x"), "TRACE"); // C36 item 17: its own level
  assert.equal(L.levelOf("FATAL: out of memory"), "FATAL");
  assert.equal(L.levelOf("panic: runtime error"), "FATAL");
  assert.equal(L.levelOf("Traceback (most recent call last):"), "ERROR"); // not the word trace
  assert.equal(L.levelOf("  VITE v5 ready in 300 ms"), "OTRO");
  assert.equal(L.levelOf(""), "OTRO");
});

test("levelOf: severity wins and '0 errors' is not an error", () => {
  assert.equal(L.levelOf("INFO retry after ERROR"), "ERROR");
  assert.equal(L.levelOf("WARN and DEBUG"), "WARN");
  assert.equal(L.levelOf("Found 0 errors. Watching for file changes."), "OTRO");
  assert.equal(L.levelOf("Found 2 errors."), "ERROR");
  assert.equal(L.levelOf("errorHandler.js loaded"), "OTRO");
});

test("parseLog strips ANSI, drops trailing blank lines, keeps the last N and tags levels", () => {
  const text = "\u001b[32mINFO\u001b[0m a\nWARN b\n\nERROR c   \n\n\n";
  assert.deepEqual(L.parseLog(text), [
    { text: "INFO a", level: "INFO" },
    { text: "WARN b", level: "WARN" },
    { text: "", level: "OTRO" },
    { text: "ERROR c", level: "ERROR" },
  ]);
  const many = Array.from({ length: 300 }, (_, i) => `INFO ${i}`).join("\n");
  const out = L.parseLog(many);
  assert.equal(out.length, 200);
  assert.equal(out[0].text, "INFO 100");
  assert.equal(out.at(-1).text, "INFO 299");
  assert.equal(L.parseLog(many, 5).length, 5);
  assert.deepEqual(L.parseLog(""), []);
  assert.deepEqual(L.parseLog("\r\n\r\n"), []);
  assert.deepEqual(L.parseLog(null), []);
});

test("filterLines keeps only the enabled levels; countLevels counts all", () => {
  const lines = L.parseLog("INFO a\nWARN b\nERROR c\nDEBUG d\nplain\nERROR e");
  assert.deepEqual(L.filterLines(lines, new Set(["ERROR"])).map((l) => l.text), ["ERROR c", "ERROR e"]);
  assert.deepEqual(L.filterLines(lines, ["WARN", "OTRO"]).map((l) => l.text), ["WARN b", "plain"]);
  assert.equal(L.filterLines(lines, new Set()).length, 0);
  assert.equal(L.filterLines(lines, null).length, 6);
  assert.deepEqual(L.countLevels(lines), { ERROR: 2, WARN: 1, INFO: 1, DEBUG: 1, TRACE: 0, FATAL: 0, OTRO: 1 });
});

test("rootsRelate: containment either way, case-insensitive, slashes normalised", () => {
  const root = "C:\\Users\\demo\\Desktop\\Proyectos_Acme\\NOVA_Compras";
  assert.ok(L.rootsRelate(root, "c:/users/demo/desktop/proyectos_acme/nova_compras"));
  assert.ok(L.rootsRelate(root, "C:/Users/demo/Desktop/Proyectos_Acme/NOVA_Compras/main/Compras_backend"));
  assert.ok(L.rootsRelate(`${root}\\main\\Compras_backend`, root));
  assert.ok(L.rootsRelate(`${root}\\`, root));
  assert.ok(!L.rootsRelate(root, "C:/Users/demo/Desktop/Proyectos_Acme/NOVA_Compras2"));
  assert.ok(!L.rootsRelate(root, "C:/Users/demo/Desktop/Proyectos_Acme/OkfHub-OKF"));
  assert.ok(!L.rootsRelate(root, ""));
  assert.ok(!L.rootsRelate(null, root));
});

const term = (name, role, root, extra = {}) => ({ address: `t-${name}`, name, state: "live", labels: { "flujo.role": role, "flujo.root": root }, ...extra });

// C17 (revises C10): pickServers never falls back to "all servers". CHANGED vs the first version of
// these tests: an unrelated or empty folder returns [] (it used to return every server), and a folder
// that relates to several roots now picks ONE root (it used to show all of them).
const HOME = "C:\\Users\\demo";
const NOVA = "C:\\Users\\demo\\Desktop\\Proyectos_Acme\\NOVA_Compras";
const NOVA_BE = `${NOVA}\\main\\Compras_backend`;
const NOVA_FE = `${NOVA}\\main\\Compras_frontend`;
const OKFHUB = "C:\\Users\\demo\\Desktop\\Proyectos_Acme\\OkfHub-OKF";
const TC = "C:\\Users\\demo\\Desktop\\appsDemo\\AppAlfa";
const TC_BE = `${TC}\\backend`;
const fwd = (p) => p.replace(/\\/g, "/");

test("pickServers: only the servers of the related root; ignores non-flujo terminals; BE before FE", () => {
  const a = "C:\\p\\alpha";
  const b = "C:\\p\\beta";
  const terms = [
    term("beta-fe", "FE", b), term("alpha-fe", "FE", a), term("alpha-be", "BE", a), term("beta-be", "be", b),
    { address: "t9", name: "shell", state: "live", labels: {} }, { address: "t10", name: "x", state: "live" },
  ];
  assert.deepEqual(L.pickServers(terms, "C:/p/alpha/backend").map((s) => s.term.name), ["alpha-be", "alpha-fe"]);
  assert.deepEqual(L.pickServers(terms, "c:\\P\\BETA\\").map((s) => s.term.name), ["beta-be", "beta-fe"]);
  assert.deepEqual(L.pickServers(terms, ["C:/p/beta", "C:/p/alpha"]).map((s) => s.term.name), ["beta-be", "beta-fe"]); // first candidate wins
  assert.deepEqual(L.pickServers(terms, "C:/p").map((s) => s.term.name), ["alpha-be", "alpha-fe"]); // both related, a tie: by name
  assert.deepEqual(L.pickServers([], "C:/p"), []);
  assert.deepEqual(L.pickServers(undefined, "C:/p"), []);
});

test("pickServers never falls back to all projects: unrelated or no cwd gives an empty list", () => {
  const terms = [term("tc-be", "BE", TC), term("tc-fe", "FE", TC)];
  assert.deepEqual(L.pickServers(terms, NOVA), []);
  assert.deepEqual(L.pickServers(terms, [NOVA, OKFHUB]), []);
  assert.deepEqual(L.pickServers(terms, `${TC}2`), []);
  assert.deepEqual(L.pickServers(terms, ""), []);
  assert.deepEqual(L.pickServers(terms, []), []);
  assert.deepEqual(L.pickServers(terms, null), []);
  assert.equal(L.pickServers(terms, `${fwd(TC).toLowerCase()}/`).length, 2); // case and slashes do not matter
});

test("pickRoot: any candidate relates; the focused (first) candidate's root wins", () => {
  const terms = [term("tc-be", "BE", TC), term("s-be", "BE", NOVA), term("g-be", "BE", OKFHUB)];
  assert.equal(L.pickRoot(terms, [NOVA_BE, TC_BE]), NOVA);
  assert.equal(L.pickRoot(terms, [TC_BE, NOVA_BE]), TC);
  assert.equal(L.pickRoot(terms, [`${HOME}\\Desktop\\other`, NOVA_FE]), NOVA); // the first candidate relates to nothing
  assert.equal(L.pickRoot(terms, [`${HOME}\\Desktop\\other`]), "");
});

test("pickRoot: a tie between roots goes to the live one, then the name", () => {
  const dead = term("a-be", "BE", "C:\\p\\a", { state: "finished", exit_code: 1 });
  const live = term("b-be", "BE", "C:\\p\\b");
  assert.equal(L.pickRoot([dead, live], "C:/p"), "C:\\p\\b");
  assert.equal(L.pickRoot([term("a-be", "BE", "C:\\p\\a"), live], "C:/p"), "C:\\p\\a");
  assert.equal(L.pickRoot([live], ""), "");
});

// C30 (S24, supersedes C17b): the project of the active tab comes from project.js (tested in flujo/tests/project/); the
// panel only turns that ONE root into servers / title / "also running". CHANGED vs the C17b tests: candidateCwds,
// commonAncestor and projectFolder (the common-ancestor / focused-cwd / space-folder fallback chain) are gone, and the
// scenario tests start from the resolved project root instead of from a space and its pane cwds.
test("the old per-mod root rules are gone from the panel logic", () => {
  assert.equal(L.candidateCwds, undefined);
  assert.equal(L.commonAncestor, undefined);
  assert.equal(L.projectFolder, undefined);
});

// What the panel does end to end (main.js resolve + title + others), given the resolved project root ("" = Sin proyecto).
function panel(projectRoot, terms) {
  const root = projectRoot ? L.pickRoot(terms, projectRoot) : "";
  return { servers: projectRoot ? L.pickServers(terms, projectRoot).map((s) => s.term.name) : [], title: L.titleText(projectRoot), others: projectRoot ? L.othersText(L.otherProjects(terms, root || projectRoot)) : "" };
}
const tcTerms = [term("appalfa-be", "BE", TC), term("appalfa-fe", "FE", TC)];

test("NOVA project: no NOVA servers -> empty, the Vigia ones only as 'también corriendo'; never OkfHub", () => {
  const r = panel(NOVA, tcTerms);
  assert.equal(r.title, "Servidores NOVA_Compras");
  assert.deepEqual(r.servers, []);
  assert.equal(r.others, "También corriendo: AppAlfa (BE, FE)");
});

test("NOVA project with NOVA servers running: they show, vigia is the other project", () => {
  const terms = [...tcTerms, term("nova-be", "BE", NOVA), term("nova-fe", "FE", NOVA)];
  const r = panel(NOVA, terms);
  assert.deepEqual(r.servers, ["nova-be", "nova-fe"]);
  assert.equal(r.title, "Servidores NOVA_Compras");
  assert.equal(r.others, "También corriendo: AppAlfa (BE, FE)");
});

test("Vigia project shows the vigia servers; a flow root nested below the project still relates", () => {
  const r = panel(TC, tcTerms);
  assert.deepEqual(r.servers, ["appalfa-be", "appalfa-fe"]);
  assert.equal(r.title, "Servidores AppAlfa");
  assert.equal(r.others, "");
  assert.deepEqual(panel(TC, [term("nested-be", "BE", TC_BE)]).servers, ["nested-be"]);
});

test("two projects with servers: each project sees only its own, the other is listed as also running", () => {
  const terms = [...tcTerms, term("nova-be", "BE", NOVA)];
  const nova = panel(NOVA, terms);
  assert.deepEqual(nova.servers, ["nova-be"]);
  assert.equal(nova.others, "También corriendo: AppAlfa (BE, FE)");
  const tc = panel(TC, terms);
  assert.deepEqual(tc.servers, ["appalfa-be", "appalfa-fe"]);
  assert.equal(tc.others, "También corriendo: NOVA_Compras (BE)");
});

test("Sin proyecto: no servers, no 'también corriendo', the bare title", () => {
  const r = panel("", tcTerms);
  assert.deepEqual(r, { servers: [], title: "Servidores", others: "" });
  // a project with no servers at all (OkfHub): empty, and the Vigia servers are not shown for it
  assert.deepEqual(panel(OKFHUB, tcTerms).servers, []);
});

test("otherProjects: live servers of other projects, one entry per project, BE before FE, ordered by name", () => {
  const terms = [
    term("zeta-fe", "FE", "C:\\p\\Zeta"), term("tc-fe", "FE", TC), term("tc-be", "BE", TC),
    term("alpha-be", "BE", "C:\\p\\alpha\\"), term("mine-be", "BE", NOVA),
    term("old-be", "BE", "C:\\p\\Old", { state: "finished", exit_code: 0 }),
    { address: "t9", name: "shell", state: "live", labels: {} },
  ];
  assert.deepEqual(L.otherProjects(terms, NOVA), [
    { project: "alpha", roles: ["BE"] },
    { project: "AppAlfa", roles: ["BE", "FE"] },
    { project: "Zeta", roles: ["FE"] },
  ]);
  assert.equal(L.othersText(L.otherProjects(terms, NOVA)), "También corriendo: alpha (BE), AppAlfa (BE, FE), Zeta (FE)");
  // the current project (any spelling) is not "other"; a subfolder of it neither
  assert.deepEqual(L.otherProjects(terms, TC.toLowerCase().replace(/\\/g, "/")).map((o) => o.project), ["alpha", "NOVA_Compras", "Zeta"]);
  // no current project: every live project is "other"
  assert.equal(L.otherProjects(terms, "").length, 4);
});

test("otherProjects / othersText: omitted when there is none", () => {
  const terms = [term("mine-be", "BE", NOVA), term("mine-fe", "FE", NOVA)];
  assert.deepEqual(L.otherProjects(terms, NOVA), []);
  assert.deepEqual(L.otherProjects([], NOVA), []);
  assert.deepEqual(L.otherProjects(undefined, NOVA), []);
  assert.equal(L.othersText([]), "");
  assert.equal(L.othersText(undefined), "");
  assert.equal(L.othersText([{ project: "AppAlfa", roles: ["BE", "FE"] }]), "También corriendo: AppAlfa (BE, FE)");
});

test("titleText: 'Servidores <leaf of the project>'", () => {
  assert.equal(L.titleText(NOVA), "Servidores NOVA_Compras");
  assert.equal(L.titleText(NOVA + "\\"), "Servidores NOVA_Compras");
  assert.equal(L.titleText("C:/a/b/"), "Servidores b");
  assert.equal(L.titleText(""), "Servidores");
  assert.equal(L.titleText(null), "Servidores");
});

test("the flow-era empty-state helpers are gone (T9, S1): no AGENT_OF, emptyText or EMPTY_ALL, and the stop tooltip names no orchestrator", () => {
  assert.equal(L.AGENT_OF, undefined);
  assert.equal(L.emptyText, undefined);
  assert.equal(L.EMPTY_ALL, undefined);
  assert.doesNotMatch(L.stopDetail("BE", { name: "t" }), /orquestador|AGENTE_/i);
});

test("stateInfo: live, finished ok, finished with code", () => {
  assert.deepEqual(L.stateInfo({ state: "live" }), { kind: "work", word: "Corriendo" });
  assert.deepEqual(L.stateInfo({ state: "finished", exit_code: 0 }), { kind: "done", word: "Terminado" });
  assert.deepEqual(L.stateInfo({ state: "finished", exit_code: 3 }), { kind: "fail", word: "Terminado · salida 3" });
  assert.deepEqual(L.stateInfo({ state: "finished", exit_code: null }), { kind: "fail", word: "Terminado" });
});

// ---- C18 / S12: servers running outside the flujo ----

const extEntry = (role, port, pid, process, root) => ({ role, port, pid, process, cwd: `${root}\\x`, detectedAt: "2026-11-28T03:40:32-03:00", ...(root ? { root } : {}) });
const VIGIA = "C:\\x\\AppAlfa";

test("legacySlugOf mirrors the old flujo-server.ps1 leaf slug (C3); slugOf = leaf slug + root hash (B-M2)", () => {
  assert.equal(L.legacySlugOf(NOVA), "nova-compras");
  assert.equal(L.legacySlugOf(`${NOVA}\\`), "nova-compras");
  assert.equal(L.legacySlugOf("C:/x/AppAlfa"), "appalfa");
  assert.equal(L.legacySlugOf("C:/x/Mi  Proyecto_ñandú!"), "mi-proyecto-and"); // runs of non [a-z0-9] -> one dash, trimmed
  assert.equal(L.legacySlugOf("C:/x/OkfHub-OKF"), "okfhub-okf");
  assert.equal(L.legacySlugOf("C:/x/abcdefghijklmnopqrstuvwxyz0123"), "abcdefghijklmnopqrstuvwx"); // max 24
  assert.equal(L.legacySlugOf("C:/x/abcdefghijklmnopqrstuvw-yz"), "abcdefghijklmnopqrstuvw"); // 24 chars end in "-": trimmed again
  assert.equal(L.legacySlugOf("C:/x/___"), "proyecto");
  assert.match(L.slugOf(NOVA), /^nova-compras-[0-9a-f]{8}$/);
  assert.equal(L.slugOf(`${NOVA}\\`), L.slugOf(NOVA));
  assert.notEqual(L.slugOf("C:/a/main"), L.slugOf("C:/b/main"));
});

test("external texts are exact", () => {
  const e = extEntry("FE", 3003, 39848, "node", NOVA);
  assert.equal(L.externalTitle(e), "Corriendo fuera del flujo · puerto 3003");
  assert.equal(L.externalDetail(e), "pid 39848 · node");
  assert.equal(L.EXTERNAL_NOTE, "Sus logs están en la ventana que lo lanzó.");
  assert.equal(L.EXTERNAL_RECHECK_MS, 5000);
});

// CHANGED (C30): externalFolders(root, home) looks only at the project root (it used to add the cwds and all their
// ancestors, which could pick the externals of a container or of another project).
test("externalFolders: only the project root; never home, above home, a drive root or nothing", () => {
  assert.deepEqual(L.externalFolders(NOVA, HOME), [{ slug: L.slugOf(NOVA), legacySlug: "nova-compras", folder: NOVA }]);
  assert.deepEqual(L.externalFolders(HOME, HOME), []);
  assert.deepEqual(L.externalFolders("C:\\Users", HOME), []);
  assert.deepEqual(L.externalFolders("C:\\", HOME), []);
  assert.deepEqual(L.externalFolders("", HOME), []);
  assert.deepEqual(L.externalFolders(null, HOME), []);
});

test("parseExternos: keeps well-formed entries by role, ignores a BOM and garbage", () => {
  const json = JSON.stringify({ FE: extEntry("FE", 3003, 39848, "node", NOVA), BE: { role: "BE", port: "x", pid: 1, process: "bun" } });
  const p = L.parseExternos(`\uFEFF${json}`);
  assert.deepEqual(Object.keys(p), ["FE"]); // the BE entry has no valid port
  assert.equal(p.FE.port, 3003);
  assert.equal(p.FE.pid, 39848);
  assert.equal(p.FE.process, "node");
  assert.equal(p.FE.root, NOVA);
  assert.deepEqual(L.parseExternos("{}"), {});
  assert.deepEqual(L.parseExternos("no json"), {});
  assert.deepEqual(L.parseExternos(""), {});
  assert.deepEqual(L.parseExternos(null), {});
  assert.deepEqual(L.parseExternos("[1,2]"), {});
  assert.deepEqual(Object.keys(L.parseExternos(JSON.stringify({ XX: extEntry("BE", 1, 2, "a") }))), []);
});

test("pickExternals: only the chosen project's external entries", () => {
  const files = [
    { folder: NOVA, data: { FE: extEntry("FE", 3003, 39848, "node", NOVA) } },
    { folder: "C:/x/AppAlfa", data: { BE: extEntry("BE", 3010, 111, "bun", VIGIA) } },
  ];
  // from the project's root, from a subfolder of it, and from a pane of the other project
  const a = L.pickExternals(files, [NOVA], "");
  assert.equal(a.root, NOVA);
  assert.deepEqual(Object.keys(a.byRole), ["FE"]);
  const b = L.pickExternals(files, [`${NOVA}\\main\\Compras_frontend`], "");
  assert.equal(b.root, NOVA);
  const c = L.pickExternals(files, ["C:\\x\\AppAlfa\\be"], "");
  assert.equal(c.root, VIGIA);
  assert.deepEqual(Object.keys(c.byRole), ["BE"]);
  // an unrelated project, no cwds: nothing (never "all of them")
  assert.equal(L.pickExternals(files, ["C:\\otro\\proyecto"], ""), null);
  assert.equal(L.pickExternals(files, [], ""), null);
  assert.equal(L.pickExternals([], [NOVA], ""), null);
});

test("pickExternals: a chosen flujo root limits it; the focused pane's project wins; an entry without root uses its file's folder", () => {
  const files = [
    { folder: NOVA, data: { FE: extEntry("FE", 3003, 39848, "node", NOVA) } },
    { folder: "C:/x/AppAlfa", data: { BE: extEntry("BE", 3010, 111, "bun", VIGIA) } },
  ];
  assert.equal(L.pickExternals(files, [NOVA], VIGIA).root, VIGIA); // the chosen flujo root decides: NOVA's is not shown
  assert.equal(L.pickExternals(files, [NOVA], "C:\\y\\Otro"), null); // a root with no external entries of its own: nothing
  assert.equal(L.pickExternals(files, [NOVA, VIGIA], VIGIA).root, VIGIA);
  assert.equal(L.pickExternals(files, [VIGIA, NOVA], "").root, VIGIA); // focused first
  assert.equal(L.pickExternals(files, [NOVA, VIGIA], "").root, NOVA);
  const noRoot = [{ folder: "C:/p/Proj", data: L.parseExternos(JSON.stringify({ BE: { role: "BE", port: 3000, pid: 5, process: "node" } })) }];
  const got = L.pickExternals(noRoot, ["C:\\p\\Proj\\api"], "");
  assert.equal(got.root, "C:/p/Proj");
  assert.equal(got.byRole.BE.port, 3000);
});

test("pidAlive: tasklist row with the same process name, else dead", () => {
  assert.equal(L.pidAlive('"node.exe","39848","Console","1","85.000 KB"\r\n', 39848, "node"), true);
  assert.equal(L.pidAlive('"Node.exe","39848","Console","1","85.000 KB"', 39848, "node.exe"), true);
  assert.equal(L.pidAlive('"chrome.exe","39848","Console","1","85.000 KB"', 39848, "node"), false); // pid reused
  assert.equal(L.pidAlive('"node.exe","1","Console","1","85.000 KB"', 39848, "node"), false); // other pid
  assert.equal(L.pidAlive("INFORMACIÓN: no hay tareas en ejecución que coincidan con los criterios especificados.\r\n", 39848, "node"), false);
  assert.equal(L.pidAlive("", 39848, "node"), false);
  assert.equal(L.pidAlive(null, 39848, "node"), false);
});
