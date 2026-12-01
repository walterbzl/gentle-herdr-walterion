// proyecto/skills.js (flujo-agentes S29 / C33): the "Skills sugeridas" block of the inspector's Proyecto tab. An
// editable map (flujo/proyecto/skills-map.json: technology -> skill names) turned into a checklist: each suggested
// skill shows ✓ when it is installed (~/.claude/skills, ~/.agents/skills or the project's own .claude/skills and
// .agents/skills) and `falta` when it is not. It only suggests: it never installs anything.
// Pure: the file system is `io` = { readdir(path) -> names, exists(path) -> bool }.

import { majorOf } from "./stack.js";

export const MAP_FILE = "flujo/proyecto/skills-map.json";

// The map file's text -> { map: { key: [spec] }, siempre: [spec], error? }. A key is a tech id ("vue") or a tech id
// with a major version ("react@19", used when the project's range starts with that major). A spec is a skill name;
// `a|b` = any of them, `angular-*` = a prefix.
export function parseMap(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch (e) { return { map: {}, siempre: [], error: `skills-map.json no es JSON válido: ${String(e?.message ?? e)}` }; }
  const map = {};
  for (const [k, v] of Object.entries(j?.map ?? {})) {
    const list = (Array.isArray(v) ? v : [v]).filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim());
    if (list.length) map[k] = list;
  }
  const siempre = (Array.isArray(j?.siempre) ? j.siempre : []).filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim());
  return { map, siempre };
}

// Where the skills of a spec's family are installed: -> Map(name -> ["Claude" | "Agents" | "Proyecto"]).
export async function scanInstalled({ home, root, io }) {
  const h = String(home ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const r = String(root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const dirs = [];
  if (h) dirs.push([`${h}/.claude/skills`, "Claude"], [`${h}/.agents/skills`, "Agents"]);
  if (r) dirs.push([`${r}/.claude/skills`, "Proyecto"], [`${r}/.agents/skills`, "Proyecto"]);
  const out = new Map();
  await Promise.all(dirs.map(async ([dir, place]) => {
    let names = [];
    try { names = (await io.readdir(dir)) ?? []; } catch { return; }
    await Promise.all(names.filter((n) => !/^[_.]/.test(n) && n !== "synced").map(async (n) => {
      let ok = false;
      try { ok = await io.exists(`${dir}/${n}/SKILL.md`); } catch { ok = false; }
      if (!ok) return;
      const list = out.get(n) ?? [];
      if (!list.includes(place)) list.push(place);
      out.set(n, list);
    }));
  }));
  return out;
}

const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
function specMatcher(spec) {
  const alts = spec.split("|").map((s) => s.trim()).filter(Boolean);
  const res = alts.map((a) => new RegExp(`^${esc(a).replace(/\*/g, ".*")}$`, "i"));
  return (name) => res.some((re) => re.test(name));
}

// Map keys that apply to a technology: its id and, with a known major, `<id>@<major>`.
export function keysFor(tech) {
  const keys = [tech.id];
  const major = majorOf(tech.version);
  if (major !== null) keys.push(`${tech.id}@${major}`);
  return keys;
}

// techs: [{ id, label, version }]; mapping: parseMap's result; installed: scanInstalled's Map.
// -> [{ spec, ok, names, where, techs }] with the missing ones first (each group keeps the map's order).
export function suggest(techs, mapping, installed) {
  const rows = new Map();
  const put = (spec, label) => {
    let row = rows.get(spec);
    if (!row) { row = { spec, ok: false, names: [], where: [], techs: [] }; rows.set(spec, row); }
    if (!row.techs.includes(label)) row.techs.push(label);
  };
  for (const t of techs) for (const k of keysFor(t)) for (const spec of mapping.map?.[k] ?? []) put(spec, t.label);
  for (const spec of mapping.siempre ?? []) put(spec, "estándar");
  for (const row of rows.values()) {
    const match = specMatcher(row.spec);
    for (const [name, places] of installed) {
      if (!match(name)) continue;
      row.ok = true;
      row.names.push(name);
      for (const p of places) if (!row.where.includes(p)) row.where.push(p);
    }
    row.names.sort();
  }
  const all = [...rows.values()];
  return [...all.filter((r) => !r.ok), ...all.filter((r) => r.ok)];
}

// What a row shows as the skill's name: the installed name, else the spec itself.
export const rowName = (row) => (row.ok ? row.names[0] : row.spec.split("|")[0]);
