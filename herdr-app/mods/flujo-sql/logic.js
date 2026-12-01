// flujo-sql/logic.js: the pure part of the SQL tab (no host imports; node tests it: flujo/tests/sql/logic.test.mjs).
// The PROJECT of a tab comes from project.js (C30), not from here. The list items (groups, counts, `sin uso`), the filter, and small text helpers.

// ---- folders -----------------------------------------------------------------------------------------

export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
export function rootsRelate(a, b) {
  const x = normPath(a);
  const y = normPath(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

// The tab's name: "SQL · <project>".
export const tabName = (root) => `SQL · ${leaf(root) || "proyecto"}`;

// ---- list: groups, counts, `sin uso` -----------------------------------------------------------------

export const GROUPS = [
  { key: "function", label: "Funciones", badge: "fn" },
  { key: "procedure", label: "Procedimientos", badge: "spc" },
  { key: "view", label: "Vistas", badge: "vw" },
  { key: "trigger", label: "Triggers", badge: "trg" },
  { key: "undefined", label: "Sin definición local", badge: "?" },
];

// Usages that count: code (not test, not a comment) unless `tests` is on; comments never count.
export const countedUses = (uses, tests) => (uses ?? []).filter((u) => !u.comment && (tests || !u.test));
export const mentionUses = (uses, tests) => (uses ?? []).filter((u) => u.comment && (tests || !u.test));

// scan result -> items for the list. An item: { id, key, name, group, kind, desc, uses (counted), callers, sinUso, defined }.
// An undefined-here object appears only when something other than a test calls it (or `tests` is on).
export function listItems(scan, { tests = false } = {}) {
  const items = [];
  for (const o of scan?.objects ?? []) {
    const uses = countedUses(o.uses, tests).length;
    const callers = (o.calledBy ?? []).length;
    items.push({ id: `d:${o.key}`, key: o.key, name: o.name, group: o.kind, kind: o.kind, desc: o.description ?? "", uses, callers, sinUso: o.kind !== "trigger" && uses === 0 && callers === 0, defined: true, obj: o });
  }
  for (const u of scan?.undefined ?? []) {
    const uses = countedUses(u.uses, tests).length;
    if (!uses) continue;
    items.push({ id: `u:${u.key}`, key: u.key, name: u.name, group: "undefined", kind: u.kind, desc: "", uses, callers: 0, sinUso: false, defined: false, obj: u });
  }
  return items;
}

// Words that must all appear in "name kind description file used-in-files [sin uso]".
export function matchesFilter(item, query, tests = false) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const o = item.obj;
  const files = [...new Set(countedUses(o.uses, tests).map((u) => u.file))].join(" ");
  const hay = `${item.name} ${item.kind} ${item.group} ${item.desc} ${o.file ?? ""} ${files} ${item.sinUso ? "sin uso" : ""} ${item.defined ? "" : "sin definicion local"}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

// -> [{ key, label, badge, items }] with the empty groups left out (but each group keeps its total in `total`).
export function groupItems(items, query = "", tests = false) {
  const out = [];
  for (const g of GROUPS) {
    const all = items.filter((i) => i.group === g.key);
    if (!all.length) continue;
    out.push({ ...g, total: all.length, items: all.filter((i) => matchesFilter(i, query, tests)) });
  }
  return out;
}

export function summary(items) {
  const defined = items.filter((i) => i.defined);
  return { defined: defined.length, sinUso: defined.filter((i) => i.sinUso).length, undefinedCount: items.length - defined.length };
}

// "tickets/tickets.repositorio.ts" from a long project-relative path: the last three segments.
export function shortRel(rel, keep = 3) {
  const segs = String(rel ?? "").split("/");
  return segs.length <= keep ? segs.join("/") : `…/${segs.slice(-keep).join("/")}`;
}

export const countText = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function metaLine(o) {
  const bits = [];
  if (o.language) bits.push(o.language);
  if (o.volatility) bits.push(o.volatility);
  if (o.securityDefiner) bits.push("security definer");
  if (o.overloads?.length) bits.push(`${o.overloads.length + 1} sobrecargas (se muestra la última)`);
  if (o.versions > 1) bits.push(`${o.versions} versiones (gana la última)`);
  if (o.header?.ultimaEdicion) bits.push(`editada: ${o.header.ultimaEdicion}`);
  return bits.join(" · ");
}

// Editor height for `n` lines of text: 20 px a line plus the box padding, clamped.
export const editorHeight = (text, min = 44, max = 360) => Math.max(min, Math.min(max, String(text ?? "").split("\n").length * 20 + 18));
