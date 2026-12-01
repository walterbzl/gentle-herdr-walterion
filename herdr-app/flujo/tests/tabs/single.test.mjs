// Unit tests for mods/es-tabs/single.js (single API / SQL / Logs tab per project root, S20 / C25).
// Run:  node --test flujo/tests/tabs/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const S = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-tabs", "single.js")).href);

const HOME = "C:\\Users\\demo";
const VIGIA = "C:\\Users\\demo\\Desktop\\appsDemo\\AppAlfa";
const NOVA = "D:\\Work\\NOVA_Compras";

const space = (tabs, extra = {}) => ({ id: "sp1", active: true, folder: HOME, tabs, ...extra });
const tab = (id, name, active = false) => ({ id, name, named: true, active });
const term = (pane, tabId, address, cwd, name = null, title = "pwsh", extra = {}) => ({ pane, tab: tabId, terminal: address, cwd, name, title, focused: false, ...extra });

test("B-M2: single.js no longer carries its own (leaf-only) slug rule; the identity is project.js's", () => {
  assert.equal(S.slugOf, undefined);
});

test("gentle-unico S1: the 3-terminal flow's single-instance rule is gone (findFlowTab, roleOfText, ROLES)", () => {
  assert.equal(S.findFlowTab, undefined);
  assert.equal(S.roleOfText, undefined);
  assert.equal(S.ROLES, undefined);
  for (const f of ["findApiTab", "findLogsTab", "findSqlTab", "apiTabName", "logsTabName", "sqlTabName"]) assert.equal(typeof S[f], "function", f);
});

// ---- API ----

const apiPane = (id, tabId, props) => ({ pane: id, tab: tabId, terminal: null, mod: "flujo-api", name: null, title: "flujo-api", cwd: null, ...(props ? { props } : {}) });

test("api: an API tab is found by its name API · <proyecto> (case / slash insensitive root)", () => {
  const spaces = [space([tab("tb1", "1", true), tab("tb2", "API · AppAlfa")])];
  const panes = [apiPane("pa", "tb2")];
  for (const r of [VIGIA, VIGIA.toLowerCase() + "\\", "c:/users/demo/desktop/appsdemo/APPALFA"]) {
    const hit = S.findApiTab({ root: r, spaces, panes });
    assert.equal(hit.tab.id, "tb2", r);
    assert.equal(hit.proyecto, "AppAlfa");
  }
});

test("api: found by the pane's props.root when the host shows them", () => {
  const spaces = [space([tab("tb2", "API")])];
  const panes = [apiPane("pa", "tb2", { root: VIGIA.toUpperCase() })];
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes })?.tab.id, "tb2");
});

test("api: another project's API tab is not matched; a non-API tab named API · x is not either", () => {
  const spaces = [space([tab("tb1", "API · NOVA_Compras"), tab("tb2", "API · AppAlfa")])];
  const panes = [apiPane("pa", "tb1"), { pane: "pt", tab: "tb2", terminal: "t9", mod: undefined, name: null, title: "pwsh", cwd: VIGIA }];
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes }), null);
  assert.equal(S.findApiTab({ root: NOVA, spaces, panes })?.tab.id, "tb1");
  assert.equal(S.findApiTab({ root: "C:\\x\\AppAlfa2", spaces, panes }), null);
});

test("api: without a root, any API tab of the shown space; none -> null", () => {
  const spaces = [space([tab("tb1", "1", true), tab("tb2", "API · AppAlfa")]), { id: "sp2", active: false, tabs: [tab("tb9", "API · Otro")] }];
  const panes = [apiPane("pa", "tb2"), apiPane("pb", "tb9")];
  const hit = S.findApiTab({ root: "", spaces, panes, spaceId: "sp1" });
  assert.equal(hit.tab.id, "tb2");
  assert.equal(hit.proyecto, "AppAlfa");
  assert.equal(S.findApiTab({ root: "", spaces: [space([tab("tb1", "1", true)])], panes: [], spaceId: "sp1" }), null);
});

// CHANGED (C30 / S24): the apiRoot test encoded the old rules (flujo root, common ancestor, focused cwd, space folder). The
// project of the shown tab now comes from project.js (flujo/tests/project/); single.js only matches tabs to a root.
test("the old root rules are gone from single.js: no apiRoot, modTabRoot", () => {
  assert.equal(S.apiRoot, undefined);
  assert.equal(S.modTabRoot, undefined);
});

// C30: flujo/tabs.json {tabId: root} (written by the tool mods) decides which tab holds which project's tool.
test("tabs.json: a tab with an entry matches only its recorded root, whatever its name or props say", () => {
  const spaces = [space([tab("tb1", "API · AppAlfa"), tab("tb2", "API")])];
  const panes = [apiPane("pa", "tb1"), apiPane("pb", "tb2")];
  const tabsMap = { tb1: NOVA, tb2: VIGIA };
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes, tabsMap })?.tab.id, "tb2", "the registry says tb2 holds Vigia, though tb1 is named so");
  assert.equal(S.findApiTab({ root: NOVA, spaces, panes, tabsMap })?.tab.id, "tb1");
  assert.equal(S.findApiTab({ root: "C:\\x\\Otro", spaces, panes, tabsMap }), null);
  // a tab without an entry still matches by name / props (PRESERVE)
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes, tabsMap: {} })?.tab.id, "tb1");
  assert.equal(S.findSqlTab({ root: VIGIA, spaces: [space([tab("tq", "SQL · x")])], panes: [{ pane: "ps", tab: "tq", terminal: null, mod: "flujo-sql" }], tabsMap: { tq: VIGIA } })?.tab.id, "tq");
});

test("apiTabName matches flujo-api's tab name", () => {
  assert.equal(S.apiTabName(VIGIA + "\\"), "API · AppAlfa");
  assert.equal(S.apiTabName(""), "API · proyecto");
});
