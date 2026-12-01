// Unit tests for the log viewer's single-instance rule in mods/es-tabs/single.js (S23 / C29: one `Logs · <proyecto>` tab
// per project root, found by es-tabs.logs). Run:  node --test flujo/tests/tabs/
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
const modPane = (id, tabId, mod, props) => ({ pane: id, tab: tabId, terminal: null, mod, name: null, title: mod, cwd: null, ...(props ? { props } : {}) });

test("logsTabName matches flujo-logs' tab name", () => {
  assert.equal(S.logsTabName(VIGIA + "\\"), "Logs · AppAlfa");
  assert.equal(S.logsTabName(""), "Logs · proyecto");
});

test("logs: a Logs tab is found by its name Logs · <proyecto> (case / slash insensitive root)", () => {
  const spaces = [space([tab("tb1", "1", true), tab("tb2", "Logs · AppAlfa")])];
  const panes = [modPane("pl", "tb2", "flujo-logs")];
  for (const r of [VIGIA, VIGIA.toLowerCase() + "\\", "c:/users/demo/desktop/appsdemo/APPALFA"]) {
    const hit = S.findLogsTab({ root: r, spaces, panes });
    assert.equal(hit.tab.id, "tb2", r);
    assert.equal(hit.proyecto, "AppAlfa");
  }
});

test("logs: found by the pane's props.root when the host shows them", () => {
  const spaces = [space([tab("tb2", "Logs")])];
  const panes = [modPane("pl", "tb2", "flujo-logs", { root: VIGIA.toUpperCase() })];
  assert.equal(S.findLogsTab({ root: VIGIA, spaces, panes })?.tab.id, "tb2");
});

test("logs: another project's tab, a non-logs pane named Logs · x, and API tabs are not matched", () => {
  const spaces = [space([tab("tb1", "Logs · NOVA_Compras"), tab("tb2", "Logs · AppAlfa"), tab("tb3", "API · AppAlfa")])];
  const panes = [modPane("pa", "tb1", "flujo-logs"), { pane: "pt", tab: "tb2", terminal: "t9", mod: undefined, name: null, title: "pwsh", cwd: VIGIA }, modPane("pi", "tb3", "flujo-api")];
  assert.equal(S.findLogsTab({ root: VIGIA, spaces, panes }), null);
  assert.equal(S.findLogsTab({ root: NOVA, spaces, panes })?.tab.id, "tb1");
  assert.equal(S.findLogsTab({ root: "C:\\x\\AppAlfa2", spaces, panes }), null);
});

test("logs: without a root, any Logs tab of the shown space; none -> null", () => {
  const spaces = [space([tab("tb1", "1", true), tab("tb2", "Logs · AppAlfa")]), { id: "sp2", active: false, tabs: [tab("tb9", "Logs · Otro")] }];
  const panes = [modPane("pa", "tb2", "flujo-logs"), modPane("pb", "tb9", "flujo-logs")];
  const hit = S.findLogsTab({ root: "", spaces, panes, spaceId: "sp1" });
  assert.equal(hit.tab.id, "tb2");
  assert.equal(hit.proyecto, "AppAlfa");
  assert.equal(S.findLogsTab({ root: "", spaces: [space([tab("tb1", "1", true)])], panes: [], spaceId: "sp1" }), null);
});

// CHANGED (C30 / S24): modTabRoot looked the tab name up in terminal cwds (any folder called X); a name now resolves only
// against KNOWN roots in project.js (tested in flujo/tests/project/).
test("logs: tabs.json decides a Logs tab's project", () => {
  const spaces = [space([tab("tb1", "Logs · AppAlfa")])];
  const panes = [modPane("pl", "tb1", "flujo-logs")];
  assert.equal(S.findLogsTab({ root: VIGIA, spaces, panes, tabsMap: { tb1: VIGIA } })?.tab.id, "tb1");
  assert.equal(S.findLogsTab({ root: VIGIA, spaces, panes, tabsMap: { tb1: NOVA } }), null);
});

test("preserve: findApiTab still finds only flujo-api tabs and ignores Logs tabs", () => {
  const spaces = [space([tab("tb1", "Logs · AppAlfa"), tab("tb2", "API · AppAlfa")])];
  const panes = [modPane("pl", "tb1", "flujo-logs"), modPane("pa", "tb2", "flujo-api")];
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes })?.tab.id, "tb2");
  assert.equal(S.findApiTab({ root: VIGIA, spaces, panes })?.proyecto, "AppAlfa");
  assert.equal(S.findApiTab({ root: VIGIA, spaces: [spaces[0]].map((s) => ({ ...s, tabs: [s.tabs[0]] })), panes }), null);
  assert.equal(S.apiTabName(VIGIA), "API · AppAlfa");
});
