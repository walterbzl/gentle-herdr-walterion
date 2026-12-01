// proyecto/cumplimiento.js (flujo-agentes S27 / C33): does a project follow the OpenSpec templates of the standard
// (Codely's `codely-spec-plan`) and, optionally, an OKF knowledge bundle? Three levels, each one needs the previous:
//   0  README.md and AGENTS.md at the project root
//   1  openspec/config.yaml with `schema: codely-spec-plan`, openspec/schemas/codely-spec-plan/{schema.yaml,
//      templates/spec.md, templates/plan.md} and the openspec/specs/ folder
//   2  (optional) an OKF bundle for the project in the OKF repository named by `okfRoot` of flujo/flujo.json
//      (<okfRoot>/contenido/proyectos/<slug>). An empty `okfRoot` switches level 2 off: the standard then has 2 levels.
// WARN ONLY: this module reads (existence, folder names, small files) and tells what is missing with the exact action
// to take; it has no way to write (`io` has no write function) and the project is never touched.
// Reusable: `checkCumplimiento` gives the data, `resumen` / `aviso` / `badge` the short texts a sidebar badge, a
// confirm dialog or the orchestrator's message can show as they are. Pure: no host module is imported.
//   io = { exists(path) -> bool, readText(path) -> string|null, readdir(path) -> names (rejects when not a folder) }

export const SCHEMA = "codely-spec-plan";
export const DEGIT = `npx degit CodelyTV/agent-harness/openspec/schemas/${SCHEMA} openspec/schemas/${SCHEMA}`;
export const MAX_LEVEL = 2;
export const LEVEL_TITLES = [
  "Base: README.md y AGENTS.md",
  `OpenSpec: ${SCHEMA}`,
  "OKF: bundle de conocimiento",
];

// Where the configuration lives (relative to the Herdr app folder) and the `okfRoot` key read from it.
export const CONFIG_FILE = "flujo/flujo.json";

// flujo.json's text -> the `okfRoot` it names, forward slashes, no trailing slash; "" (level 2 off) when it is empty,
// missing or the file does not parse.
export function okfRootOf(configText) {
  let j;
  try { j = JSON.parse(String(configText ?? "").replace(/^\uFEFF/, "")); } catch { return ""; }
  const v = typeof j?.okfRoot === "string" ? j.okfRoot.trim() : "";
  return v ? fwd(v) : "";
}

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leafOf = (p) => fwd(p).split("/").pop() ?? "";

// Project slug (C3): lowercase, runs of non [a-z0-9] -> "-", trimmed, at most 24 chars; `full` keeps all of it.
export function slugOf(root) {
  const full = norm(leafOf(root));
  return { slug: full.slice(0, 24).replace(/-+$/, ""), full };
}

// Lowercase, no accents, runs of non [a-z0-9] -> "-".
export function norm(text) {
  return String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const isDir = async (io, p) => { try { await io.readdir(p); return true; } catch { return false; } };
const has = async (io, p) => { try { return Boolean(await io.exists(p)); } catch { return false; } };

// The two actions the user asked for, as the exact text a person can follow.
export const ACTIONS = {
  readme: "crea README.md en la raíz del proyecto (qué es, cómo se levanta y cómo se prueba)",
  agents: "crea AGENTS.md en la raíz del proyecto (reglas para los agentes)",
  config: `crea openspec/config.yaml con la línea «schema: ${SCHEMA}»`,
  configSchema: `cambia openspec/config.yaml para que diga «schema: ${SCHEMA}»`,
  degit: DEGIT,
  specs: "crea la carpeta openspec/specs/",
  okf: (slug, name = "OKF") => `crea el bundle «${slug}» en ${name} (contenido/proyectos/${slug}) con la herramienta o skill OKF de tu equipo`,
  okfRoot: (path) => `no se encontró el repositorio OKF en ${path}: clónalo ahí o corrige okfRoot en flujo/flujo.json`,
};

const SCHEMA_LINE = new RegExp(`^\\s*schema\\s*:\\s*["']?${SCHEMA}["']?\\s*(#.*)?$`, "m");

// Looks for the project's bundle under <okfRoot>/contenido/proyectos. A folder counts as a bundle when it has an
// okf*.json (any name starting with `okf`) or a README.md. Matches, strongest first: folder name = slug; the okf*.json
// `titulo` = project name; a `codigo` path naming the project folder; `bundle` naming it.
// -> { dir, matchedBy } | null | undefined (no OKF repository).
export async function findBundle({ root, okfRoot, io }) {
  const base = `${fwd(okfRoot)}/contenido/proyectos`;
  let names;
  try { names = (await io.readdir(base)).map(String); } catch { return undefined; }
  const { slug, full } = slugOf(root);
  const leaf = norm(leafOf(root));
  const okfJson = async (d) => {
    try { return (await io.readdir(`${base}/${d}`)).map(String).find((f) => /^okf.*\.json$/i.test(f)) ?? null; } catch { return null; }
  };
  const isBundle = async (d) => (await okfJson(d)) !== null || (await has(io, `${base}/${d}/README.md`));
  const byName = names.find((n) => (norm(n) === full || norm(n) === slug));
  if (byName && (await isBundle(byName))) return { dir: `${base}/${byName}`, matchedBy: "carpeta" };
  for (const n of names) {
    let j = null;
    try {
      const f = await okfJson(n);
      j = f ? JSON.parse(String((await io.readText(`${base}/${n}/${f}`)) ?? "").replace(/^\uFEFF/, "")) : null;
    } catch { j = null; }
    if (!j || typeof j !== "object") continue;
    if (j.titulo && norm(j.titulo) === leaf) return { dir: `${base}/${n}`, matchedBy: "titulo" };
    if (Array.isArray(j.codigo) && j.codigo.some((g) => String(g).split(/[\\/]/).some((seg) => seg && norm(seg) === leaf))) return { dir: `${base}/${n}`, matchedBy: "codigo" };
    if (typeof j.bundle === "string" && j.bundle.replace(/[\\/.]/g, "") && norm(leafOf(j.bundle)) === leaf) return { dir: `${base}/${n}`, matchedBy: "bundle" };
  }
  return null;
}

// -> { root, slug, level, levelLabel, levels, missing, actions, okf, readOnly: true }
//   level: -1 (not even level 0) .. 2; levels[i] = { level, title, ok, items: [{ id, label, ok, action, unknown? }] }
//   missing: [{ level, id, label, action }] (every item not ok, in level order); actions: their unique action texts.
export async function checkCumplimiento({ root, okfRoot, io }) {
  const r = fwd(root);
  const { slug } = slugOf(r);
  const item = (id, label, ok, action, extra = {}) => ({ id, label, ok, action: ok ? null : action, ...extra });

  const l0 = [
    item("readme", "README.md", await has(io, `${r}/README.md`), ACTIONS.readme),
    item("agents", "AGENTS.md", await has(io, `${r}/AGENTS.md`), ACTIONS.agents),
  ];

  let cfgText = null;
  try { cfgText = await io.readText(`${r}/openspec/config.yaml`); } catch { cfgText = null; }
  const cfgExists = cfgText !== null && cfgText !== undefined;
  const cfgOk = cfgExists && SCHEMA_LINE.test(String(cfgText));
  const sdir = `${r}/openspec/schemas/${SCHEMA}`;
  const l1 = [
    item("config", `openspec/config.yaml (schema: ${SCHEMA})`, cfgOk, cfgExists ? ACTIONS.configSchema : ACTIONS.config),
    item("schema", `openspec/schemas/${SCHEMA}/schema.yaml`, await has(io, `${sdir}/schema.yaml`), ACTIONS.degit),
    item("spec", `openspec/schemas/${SCHEMA}/templates/spec.md`, await has(io, `${sdir}/templates/spec.md`), ACTIONS.degit),
    item("plan", `openspec/schemas/${SCHEMA}/templates/plan.md`, await has(io, `${sdir}/templates/plan.md`), ACTIONS.degit),
    item("specs", "openspec/specs/", await isDir(io, `${r}/openspec/specs`), ACTIONS.specs),
  ];

  // Level 2 is optional: an empty `okfRoot` switches it off (the standard then has levels 0 and 1 only).
  const okfBase = fwd(okfRoot);
  const okfName = leafOf(okfBase) || "OKF";
  let okf = null;
  let l2 = null;
  if (okfBase) {
    if (norm(leafOf(okfBase)) === norm(leafOf(r))) {
      l2 = [item("okf", `El proyecto es ${okfName}: no necesita un bundle propio`, true, null)];
    } else {
      const found = await findBundle({ root: r, okfRoot: okfBase, io });
      if (found === undefined) l2 = [item("okf", `${okfName} no encontrado (${okfBase})`, false, ACTIONS.okfRoot(okfBase), { unknown: true })];
      else if (found === null) l2 = [item("okf", `Bundle OKF «${slug}» en ${okfName}`, false, ACTIONS.okf(slug, okfName))];
      else { okf = found; l2 = [item("okf", `Bundle OKF en ${okfName} (${leafOf(found.dir)}, por ${found.matchedBy})`, true, null)]; }
    }
  }
  const maxLevel = l2 ? 2 : 1;

  const levels = (l2 ? [l0, l1, l2] : [l0, l1]).map((items, level) => ({ level, title: LEVEL_TITLES[level], ok: items.every((i) => i.ok), items }));
  let level = -1;
  for (const l of levels) { if (!l.ok) break; level = l.level; }
  const missing = levels.flatMap((l) => l.items.filter((i) => !i.ok).map((i) => ({ level: l.level, id: i.id, label: i.label, action: i.action })));
  return { root: r, slug, level, maxLevel, levelLabel: levelLabel(level, maxLevel), levels, missing, actions: [...new Set(missing.map((m) => m.action))], okf, readOnly: true };
}

export const levelLabel = (level, max = MAX_LEVEL) => (level < 0 ? "Sin nivel" : `Nivel ${level} de ${max}`);

// Short form for a tab count or a sidebar badge: "N1".
export const badge = (result) => (result.level < 0 ? "N–" : `N${result.level}`);

// One line: "Nivel 1 de 2 · falta: OKF" style, for dialogs and messages.
export function resumen(result) {
  if (!result.missing.length) return `${levelLabel(result.level, result.maxLevel)} · cumple todo`;
  const names = result.missing.map((m) => m.label.replace(/ \(.*\)$/, ""));
  return `${levelLabel(result.level, result.maxLevel)} · falta: ${names.join(", ")}`;
}

// A text to hand to a person or an agent: what is missing and what to do. "" when everything is in order.
export function aviso(result) {
  if (!result.missing.length) return "";
  const lines = [`El proyecto «${result.slug}» no cumple el estándar (${levelLabel(result.level, result.maxLevel).toLowerCase()}).`];
  for (const m of result.missing) lines.push(`- Nivel ${m.level}: falta ${m.label} → ${m.action}`);
  lines.push("Esto es solo un aviso: nada se crea automáticamente.");
  return lines.join("\n");
}
