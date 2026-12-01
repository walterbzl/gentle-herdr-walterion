// auditor/rules.js: the organisation's own rules, loaded ONLY from a local rule-pack file that is never shipped
// (RB-12d / S5): `flujo/auditor-reglas.local.json` under the Herdr home. Pure (no host module); the tab reads the file and
// hands its text and a read-only `io` in (node tests: flujo/tests/inspector/auditor.test.mjs). Nothing of any
// organisation's rules lives in this repository: without the file the Auditor says `sin paquete local`.
//
// File format (JSON):
//   { "nombre": "Estándar de mi equipo", "version": "1",
//     "reglas": [ { "id": "dockerfile", "titulo": "Dockerfile en la raíz", "tipo": "existe", "ruta": "Dockerfile",
//                   "gravedad": "warn", "accion": "crea un Dockerfile en la raíz" } ] }
// tipo: `existe` (the path exists), `no-existe` (it must not), `contiene` / `no-contiene` (the file's text matches / does
// not match the regular expression `patron`). `ruta` is relative to the project root. `gravedad`: `fail` or `warn`
// (default `warn`). `accion`: the text a click copies (a default is built when it is missing).
// Safety: a path with `..`, an absolute path or an environment file (`.env*`) is refused (the rule is skipped and
// reported); text rules read at most MAX_TEXT characters.

export const RULES_FILE = "flujo/auditor-reglas.local.json";
export const MAX_RULES = 100;
export const MAX_TEXT = 200000;
const TYPES = new Set(["existe", "no-existe", "contiene", "no-contiene"]);

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// Why a rule path is not allowed, or "".
export function badPath(ruta) {
  const p = String(ruta ?? "").trim().replace(/\\/g, "/");
  if (!p) return "sin ruta";
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return "ruta absoluta";
  if (p.split("/").some((s) => s === "..")) return "ruta con «..»";
  if (p.split("/").some((s) => /^\.env/i.test(s))) return "archivo de entorno";
  return "";
}

// text -> { ok: true, name, version, rules, skipped: [{ id, why }] } | { ok: false, error }
export function parseRulePack(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return { ok: false, error: "no es JSON válido" }; }
  if (!j || typeof j !== "object" || Array.isArray(j) || !Array.isArray(j.reglas)) return { ok: false, error: "falta la lista «reglas»" };
  const rules = [];
  const skipped = [];
  const seen = new Set();
  for (const [i, r] of j.reglas.slice(0, MAX_RULES).entries()) {
    const id = typeof r?.id === "string" && r.id.trim() ? r.id.trim() : `regla-${i + 1}`;
    const skip = (why) => skipped.push({ id, why });
    if (!r || typeof r !== "object") { skip("no es un objeto"); continue; }
    if (seen.has(id)) { skip("id repetido"); continue; }
    if (!TYPES.has(r.tipo)) { skip(`tipo «${r.tipo ?? ""}» desconocido`); continue; }
    const why = badPath(r.ruta);
    if (why) { skip(why); continue; }
    let re = null;
    if (r.tipo.endsWith("contiene")) {
      try { re = new RegExp(String(r.patron ?? ""), "m"); } catch { skip("patrón inválido"); continue; }
      if (!String(r.patron ?? "")) { skip("sin patrón"); continue; }
    }
    seen.add(id);
    const ruta = String(r.ruta).trim().replace(/\\/g, "/");
    rules.push({
      id, titulo: typeof r.titulo === "string" && r.titulo.trim() ? r.titulo.trim() : id, tipo: r.tipo, ruta, patron: re ? String(r.patron) : null,
      gravedad: r.gravedad === "fail" ? "fail" : "warn", accion: typeof r.accion === "string" && r.accion.trim() ? r.accion.trim() : defaultAction(r.tipo, ruta, r.patron),
    });
  }
  return { ok: true, name: typeof j.nombre === "string" && j.nombre.trim() ? j.nombre.trim() : "Reglas locales", version: j.version == null ? "" : String(j.version), rules, skipped };
}

function defaultAction(tipo, ruta, patron) {
  if (tipo === "existe") return `crea ${ruta}`;
  if (tipo === "no-existe") return `elimina ${ruta} (la regla pide que no exista)`;
  if (tipo === "contiene") return `haz que ${ruta} contenga «${patron}»`;
  return `quita de ${ruta} lo que coincide con «${patron}»`;
}

// pack (parseRulePack ok) + { root, io: { exists(path), readText(path) -> string | null } } -> check items (verdict.js shape).
export async function evaluateRules(pack, { root, io }) {
  const r = fwd(root);
  const out = [];
  for (const rule of pack.rules) {
    const path = `${r}/${rule.ruta}`;
    let ok = false;
    let unknown = false;
    try {
      if (rule.tipo === "existe") ok = Boolean(await io.exists(path));
      else if (rule.tipo === "no-existe") ok = !(await io.exists(path));
      else {
        const text = await io.readText(path);
        if (text === null || text === undefined) { ok = rule.tipo === "no-contiene"; unknown = rule.tipo === "contiene"; } // a missing file cannot contain anything
        else {
          const hit = new RegExp(rule.patron, "m").test(String(text).slice(0, MAX_TEXT));
          ok = rule.tipo === "contiene" ? hit : !hit;
        }
      }
    } catch { ok = false; unknown = true; }
    out.push({ key: `reglas:${rule.id}`, section: "cumplimiento", group: pack.name, label: rule.titulo, status: ok ? "ok" : rule.gravedad, action: ok ? null : rule.accion, detail: unknown ? "no se pudo leer" : undefined });
  }
  return out;
}

// What the section shows when there is no usable pack: { missing: true } for no file, { error } for a broken one.
export const NO_PACK = "sin paquete local";
