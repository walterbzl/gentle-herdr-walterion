// trabajo/repos.js: the Cumplimiento tab as DATA, grouped repo -> component (gentle-unico T4 / S7) and the link Tareas -> Cumplimiento (T3 / S6).
// Pure: sibling imports only, no host module, no file access (node tests: flujo/tests/trabajo/repos.test.mjs). The check items come from the
// pure auditor modules (openspec, odd, gentle, rules, pruebas), already built by the tab; this groups them:
//   SESIÓN         the Gentle Shell session's own checks (model profile, permission mode, RDD)
//   <repo>         OpenSpec (Codely layout) · Documento ODD · Estándar Gentle Shell (AGENTS.md, profile pin) · the local rule pack
//     <component>  Pruebas mínimas (1 unit, 2 repository integration, 3 API acceptance) · Vitest checks
// `info` items are not counted. Failing first, each with its exact action. A component is a folder with its own manifest (proyecto/modelo.js).

import { complianceGroups, MARK } from "./cumpl.js";

const RANK = { fail: 0, warn: 1 };
const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const norm = (p) => fwd(p).toLowerCase();

const count = (items) => ({ fail: items.filter((i) => i.status === "fail").length, warn: items.filter((i) => i.status === "warn").length, ok: items.filter((i) => i.status === "ok").length });
const sum = (...c) => c.reduce((a, x) => ({ fail: a.fail + x.fail, warn: a.warn + x.warn, ok: a.ok + x.ok }), { fail: 0, warn: 0, ok: 0 });

// Items -> { bad (fail first, then warn, in the given order), good, counts }; `info` items are dropped.
export function split(items) {
  const counted = (items ?? []).filter((i) => i.status === "ok" || i.status === "warn" || i.status === "fail");
  const bad = counted.filter((i) => i.status !== "ok").map((i, n) => [i, n]).sort(([a, x], [b, y]) => RANK[a.status] - RANK[b.status] || x - y).map(([i]) => ({ ...i, mark: MARK[i.status] }));
  const good = counted.filter((i) => i.status === "ok").map((i) => ({ ...i, mark: MARK.ok }));
  return { bad, good, counts: count(counted) };
}

// opts:
//   sesion      [item]                          the session's checks
//   repos       [{ name, root, items, levels?, pack?, comps: [{ key, label, path, role, headline, tree, items }] }]
//   onlyComps   Set(component key) | null       focus: only those components (the repo-level groups and the session go)
// -> { sesion: { bad, good, counts }, repos: [{ name, root, groups, comps: [{ ...comp, bad, good, counts }], counts }], counts, hiddenComps }
export function buildCumplimiento({ sesion = [], repos = [], onlyComps = null }) {
  const focus = onlyComps instanceof Set && onlyComps.size ? onlyComps : null;
  let hidden = 0;
  const out = [];
  repos.forEach((r, i) => {
    const comps = [];
    for (const c of r.comps ?? []) {
      if (focus && !focus.has(c.key)) { hidden++; continue; }
      comps.push({ ...c, ...split(c.items) });
    }
    if (focus && !comps.length) return;
    const g = focus ? { groups: [], counts: { fail: 0, warn: 0, ok: 0 } } : complianceGroups(r.items ?? [], { levels: r.levels ?? {}, pack: i === 0 ? r.pack ?? null : null });
    out.push({ name: r.name, root: r.root, groups: g.groups, comps, counts: sum(g.counts, ...comps.map((c) => c.counts)) });
  });
  const ses = focus ? { bad: [], good: [], counts: { fail: 0, warn: 0, ok: 0 } } : split(sesion);
  return { sesion: ses, repos: out, counts: sum(ses.counts, ...out.map((r) => r.counts)), hiddenComps: hidden };
}

// The compliance badge of a task: the sum of the counts of the components it touches (looked up in an UNFILTERED report), the worst level
// and the keys to focus Cumplimiento on; null when none of them is in the report (no data, never a made-up ✓).
export function badgeFor(report, keys) {
  const comps = (report?.repos ?? []).flatMap((r) => r.comps);
  const found = (keys ?? []).filter((k, i, a) => a.indexOf(k) === i && comps.some((c) => c.key === k));
  if (!found.length) return null;
  const c = sum(...found.map((k) => comps.find((x) => x.key === k).counts));
  return { ...c, level: c.fail ? "fail" : c.warn ? "warn" : "ok", keys: found };
}

const inside = (child, parent) => child === parent || child.startsWith(`${parent}/`);

// The components a task touches, from what is known: `abs` (absolute paths: the session's changed files) and `rel` (repository-relative
// paths: a subagent's edit surfaces). A file belongs to the deepest component that holds it; a folder above components touches all of
// them. A relative path cannot tell its repo: it is tried in every repo, and falling inside the root component of a repo other than the
// first (the session's own) is not guessed. repos: [{ root, comps: [{ key, path }] }] -> [component key] (first seen first).
export function touchedComps({ abs = [], rel = [] } = {}, repos = []) {
  const out = [];
  const add = (k) => { if (!out.includes(k)) out.push(k); };
  const all = repos.flatMap((r) => r.comps ?? []);
  const deepest = (p, list) => list.filter((c) => inside(p, norm(c.path))).sort((a, b) => norm(b.path).length - norm(a.path).length)[0] ?? null;
  for (const a of abs) { const c = deepest(norm(a), all); if (c) add(c.key); }
  for (const raw of rel) {
    const r = fwd(raw).replace(/^\.\//, "").replace(/^\.$/, "");
    repos.forEach((repo, i) => {
      const target = norm(r ? `${repo.root}/${r}` : repo.root);
      const below = (repo.comps ?? []).filter((c) => inside(norm(c.path), target));
      if (below.length) { below.forEach((c) => add(c.key)); return; }
      const c = deepest(target, repo.comps ?? []);
      if (c && (i === 0 || norm(c.path) !== norm(repo.root))) add(c.key);
    });
  }
  return out;
}
