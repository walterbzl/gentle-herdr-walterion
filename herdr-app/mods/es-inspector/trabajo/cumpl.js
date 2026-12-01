// trabajo/cumpl.js: the Cumplimiento tab's groups as DATA (RB-12g / S5). Pure (no host module). The check items come from the Auditor's
// pure modules (auditor/verdict.js openspecItems, odd.js oddItems, gentle.js gentleItems + rddItems, rules.js evaluateRules), already
// deduplicated and ordered by verdict.js; this only groups them for the tab in this order:
//   OpenSpec (and OKF) · Documento ODD · RDD · Estándar Gentle Shell · Reglas de la organización (the local rule pack)

export const GROUPS = [
  { id: "openspec", title: "OpenSpec" },
  { id: "odd", title: "Documento ODD" },
  { id: "rdd", title: "RDD" },
  { id: "gentle", title: "Estándar Gentle Shell" },
  { id: "org", title: "Reglas de la organización" },
];
export const MARK = { fail: "✕", warn: "!", ok: "✓" };
export const NO_PACK = "sin paquete local"; // the same text as auditor/rules.js (a test checks it)
const RANK = { fail: 0, warn: 1 };

// The group an item belongs to.
export function groupId(item) {
  const g = String(item?.group ?? "");
  if (g === "OpenSpec" || g === "OKF") return "openspec";
  if (g === "ODD") return "odd";
  if (g === "RDD") return "rdd";
  if (g === "Gentle Shell") return "gentle";
  return "org";
}

// items: verdict items; opts: { levels: { <group id>: text }, pack: { state: none | error | ok, name } }.
// -> { groups: [{ id, title, level, bad, good, counts: { fail, warn, ok }, empty }], counts }
export function complianceGroups(items, { levels = {}, pack = null } = {}) {
  const counted = (items ?? []).filter((i) => i.status === "ok" || i.status === "warn" || i.status === "fail");
  const groups = [];
  for (const g of GROUPS) {
    const mine = counted.filter((i) => groupId(i) === g.id);
    const level = levels[g.id] ?? (g.id === "org" && pack?.state === "ok" ? pack.name ?? "" : "");
    if (!mine.length) {
      if (g.id === "org" && pack?.state === "none") groups.push({ ...g, level: "", bad: [], good: [], counts: { fail: 0, warn: 0, ok: 0 }, empty: NO_PACK });
      continue;
    }
    const bad = mine.filter((i) => i.status !== "ok").map((i, n) => [i, n]).sort(([a, x], [b, y]) => RANK[a.status] - RANK[b.status] || x - y).map(([i]) => ({ ...i, mark: MARK[i.status] }));
    const good = mine.filter((i) => i.status === "ok").map((i) => ({ ...i, mark: MARK.ok }));
    groups.push({ ...g, level, bad, good, counts: { fail: bad.filter((i) => i.status === "fail").length, warn: bad.filter((i) => i.status === "warn").length, ok: good.length }, empty: null });
  }
  const n = (s) => counted.filter((i) => i.status === s).length;
  return { groups, counts: { fail: n("fail"), warn: n("warn"), ok: n("ok") } };
}
