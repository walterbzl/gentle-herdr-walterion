// auditor/verdict.js: the Auditor's semáforo (RB-12d / S5). Pure (no host module).
// A check item is { key, section, group?, label, status: "ok" | "warn" | "fail" | "info", action?, detail? }:
//   key      identity of the finding; two sources that find the same thing (the OpenSpec level 0 and the Gentle Shell
//            standard both ask for AGENTS.md) share a key and show once
//   status   fail = does not comply, warn = should be fixed, ok = complies, info = not counted (no data yet)
//   action   the exact text a click copies (items that are not ok)
// The verdict is one word for the whole project: the worst status wins; failing items come first.

export const WORD = { ok: "Cumple", warn: "Con avisos", fail: "No cumple", none: "Sin datos" };
const RANK = { fail: 0, warn: 1, ok: 2, info: 3 };

// The first item of each key stays; the rest are dropped.
export function dedupe(items) {
  const seen = new Set();
  return (items ?? []).filter((it) => { if (!it?.key || seen.has(it.key)) return false; seen.add(it.key); return true; });
}

// Failing items first (fail, then warn), the rest after, each group in the order given.
export function order(items) {
  return items.map((it, i) => [it, i]).sort(([a, i], [b, j]) => (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3) || i - j).map(([it]) => it);
}

// items -> { level, word, fails, warns, oks, total, items (ordered), failing (fail + warn) }
export function verdict(rawItems) {
  const items = order(dedupe(rawItems));
  const count = (s) => items.filter((i) => i.status === s).length;
  const fails = count("fail");
  const warns = count("warn");
  const oks = count("ok");
  const level = fails ? "fail" : warns ? "warn" : oks ? "ok" : "none";
  return { level, word: WORD[level], fails, warns, oks, total: fails + warns + oks, items, failing: items.filter((i) => i.status === "fail" || i.status === "warn") };
}

// The tab strip's badge: [text, tone] (tone: a token name or null).
export function badge(v) {
  if (v.level === "fail") return [`${v.fails} fallan`, "err"];
  if (v.level === "warn") return [`${v.warns} avisos`, "warn"];
  if (v.level === "ok") return ["Cumple", "ok"];
  return ["", null];
}

// The OpenSpec / OKF result of proyecto/cumplimiento.js as check items: level 0 (base) fails, the higher levels warn; an
// OKF repository that cannot be found is not counted (`unknown`).
export function openspecItems(r) {
  if (!r || !Array.isArray(r.levels)) return [];
  const out = [];
  for (const l of r.levels) {
    for (const i of l.items) {
      const file = /^(README|AGENTS)\.md$/.exec(i.label);
      out.push({
        key: file ? `file:${file[0]}` : `openspec:${l.level}:${i.id}`, section: "cumplimiento", group: l.level === 2 ? "OKF" : "OpenSpec", label: i.label,
        status: i.ok ? "ok" : i.unknown ? "info" : l.level === 0 ? "fail" : "warn", action: i.ok ? null : i.action ?? null,
      });
    }
  }
  return out;
}
