// es-tabs: pure matching for the single-instance rule (S20 duplicates / C25). No imports: the node tests in
// flujo/tests/tabs/ load this file directly.
// gentle-unico (S1): findFlowTab / roleOfText (the 3-terminal flow) moved to respaldos/flujo-3-terminales/.
//   findApiTab: is an API tab (mod flujo-api) already open for a project root?
//   findLogsTab: the same for the log viewer tab (mod flujo-logs, `Logs · <proyecto>`, S23 / C29).
// The project of the shown tab (what an API / SQL / Logs tab opens for) is NOT decided here any more: project.js (C30).

const API_MOD = "flujo-api";
const LOGS_MOD = "flujo-logs";

// Case-insensitive, slash-normalised, no trailing slash: how two folders are compared.
export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
export const apiTabName = (root) => `API · ${leaf(root) || "proyecto"}`;
export const logsTabName = (root) => `Logs · ${leaf(root) || "proyecto"}`;
export const sqlTabName = (root) => `SQL · ${leaf(root) || "proyecto"}`;

// (B-M2: the project slug / identity lives in project.js `slugOf`; this file had a leaf-only copy of it that nothing used.)

const tabsOf = (spaces) => (spaces ?? []).flatMap((s) => (s.tabs ?? []).map((t) => ({ tab: t, space: s })));

// ---- API ---------------------------------------------------------------------------------------------

// The tab that holds a pane of `mod` for `root` (C30): by the root the tab recorded in flujo/tabs.json (`tabsMap`; when
// the tab has an entry it alone decides), else by the pane's props.root when the host shows them, else by the tab name
// `<Prefix> · <proyecto>` (the mod names its tab so). With no root, any such tab of `spaceId`'s space.
// -> { tab, space, proyecto } | null
function findModTab({ root, spaces, panes, spaceId, mod, nameOf, prefix, tabsMap }) {
  const tabs = tabsOf(spaces);
  const mine = (panes ?? []).filter((p) => p.mod === mod);
  const want = normPath(root) ? nameOf(root).toLowerCase() : "";
  const named = new RegExp(`^${prefix}\\s*·\\s*(.+)$`, "i");
  for (const p of mine) {
    const info = tabs.find((x) => x.tab.id === p.tab);
    if (!info) continue;
    const propRoot = p.props?.root;
    const reg = tabsMap?.[info.tab.id];
    if (want) {
      const match = reg ? normPath(reg) === normPath(root) : (propRoot && normPath(propRoot) === normPath(root)) || String(info.tab.name ?? "").trim().toLowerCase() === want;
      if (match) {
        const m = named.exec(String(info.tab.name ?? "").trim());
        return { ...info, proyecto: m ? m[1] : leaf(root) };
      }
    } else if (!spaceId || info.space.id === spaceId) {
      return { ...info, proyecto: String(info.tab.name ?? "").replace(new RegExp(`^${prefix}\\s*·\\s*`, "i"), "") || "proyecto" };
    }
  }
  return null;
}

// The tab that holds a flujo-api pane for `root` (see findModTab; tab name `API · <proyecto>`).
export const findApiTab = ({ root, spaces, panes, spaceId, tabsMap }) => findModTab({ root, spaces, panes, spaceId, tabsMap, mod: API_MOD, nameOf: apiTabName, prefix: "API" });

// S23 / C29: the tab that holds a flujo-logs pane for `root` (tab name `Logs · <proyecto>`).
export const findLogsTab = ({ root, spaces, panes, spaceId, tabsMap }) => findModTab({ root, spaces, panes, spaceId, tabsMap, mod: LOGS_MOD, nameOf: logsTabName, prefix: "Logs" });
export const findSqlTab = ({ root, spaces, panes, spaceId, tabsMap }) => findModTab({ root, spaces, panes, spaceId, tabsMap, mod: "flujo-sql", nameOf: sqlTabName, prefix: "SQL" });
