// api/vista.js (T44, S18 + S31): what the API window's sub-tabs and endpoint tree show. Pure (no host imports), tested in
// flujo/tests/api/vista.test.mjs.
//  - sourceLabels: a project can hold several copies of one backend (ProyectoAlfa: main / QA / _respaldo/main / _respaldo/QA, all
//    `alfa_servidor`), so chips with the same name also say the folder that tells them apart.
//  - groupKey / groupEndpoints: like logic.js groupOf, but a mount behind a placeholder prefix (`${entorno.API_PREFIX}/auth`)
//    groups by its first real segment instead of falling into one «/» group.
import { groupOf, matchesFilter } from "../logic.js";

const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "");
const kindName = (s) => (s.kind === "postman" ? "Postman" : s.framework === "hono" ? "Hono" : "Express");

// The folder of a source, relative to the project root when it is inside it (Postman: the collection file's folder).
function folderOf(s, projectRoot) {
  if (s.kind === "postman") return norm(s.rel).split("/").slice(0, -1).join("/");
  const root = norm(s.root);
  const base = norm(projectRoot);
  return base && root.toLowerCase().startsWith(`${base.toLowerCase()}/`) ? root.slice(base.length + 1) : root;
}

// sources (main.js `this.sources`), project root -> Map(id -> { text: "Express · name[ · where] (n)", tip }).
export function sourceLabels(sources, projectRoot) {
  const list = sources ?? [];
  const head = (s) => `${kindName(s)} · ${s.label}`;
  const byHead = new Map();
  for (const s of list) { const h = head(s); if (!byHead.has(h)) byHead.set(h, []); byHead.get(h).push(s); }
  const out = new Map();
  for (const [h, same] of byHead) {
    const where = new Map();
    if (same.length > 1) {
      const parts = same.map((s) => folderOf(s, projectRoot).split("/").filter(Boolean));
      // drop the trailing folders every copy shares (the backend's own folder): what is left tells them apart
      let common = 0;
      while (parts.every((p) => p.length > common && p[p.length - 1 - common] === parts[0][parts[0].length - 1 - common])) common++;
      const rest = parts.map((p) => p.slice(0, p.length - common).join("/"));
      const unique = rest.every((r) => r) && new Set(rest).size === rest.length;
      same.forEach((s, i) => where.set(s.id, unique ? rest[i] : `#${i + 1}`));
    }
    for (const s of same) {
      const w = where.get(s.id);
      const tip = s.kind === "postman" ? norm(s.rel) || s.label : norm(s.root) || s.label;
      out.set(s.id, { text: `${h}${w ? ` · ${w}` : ""} (${(s.endpoints ?? []).length})`, tip });
    }
  }
  return out;
}

const isPlaceholder = (seg) => /^[:{]/.test(seg);

// The group of an endpoint. Backend routes: leading `{…}` segments (a `${prefix}` mount; a leading :param is not one) plus the fixed segments after
// them, up to two segments in all with at least one fixed ("/api/tickets", "/{entorno.API_PREFIX}/auth"); "/" when nothing
// fixed comes first. Postman folders and unmounted files: logic.js groupOf.
export function groupKey(e) {
  if (e?.source === "postman" || e?.sinMontar) return groupOf(e);
  const segs = String(e?.path ?? "").split("/").filter(Boolean);
  const lead = [];
  let i = 0;
  while (i < segs.length && /^\{/.test(segs[i])) lead.push(segs[i++]);
  const fixed = [];
  while (i < segs.length && !isPlaceholder(segs[i]) && lead.length + fixed.length < Math.max(2, lead.length + 1)) fixed.push(segs[i++]);
  return fixed.length ? `/${[...lead, ...fixed].join("/")}` : "/";
}

// The header text of a group: `{entorno.API_PREFIX}` shortened to `{API_PREFIX}` (the key stays the real prefix).
export const groupLabel = (key) => String(key).replace(/\{([^{}]*\.)([^{}.]+)\}/g, "{$2}");

// -> [{ key, label, items }] keeping the endpoints' order; unmounted groups last, then by key (as logic.js groupEndpoints).
export function groupEndpoints(endpoints, query = "") {
  const map = new Map();
  for (const e of endpoints ?? []) {
    if (!matchesFilter(e, query)) continue;
    const key = groupKey(e);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()].map(([key, items]) => ({ key, label: groupLabel(key), items }))
    .sort((a, b) => Number(a.key.startsWith("(sin montar)")) - Number(b.key.startsWith("(sin montar)")) || a.key.localeCompare(b.key));
}
