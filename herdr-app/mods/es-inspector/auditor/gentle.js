// auditor/gentle.js: the Gentle Shell standard of the Cumplimiento tab (RB-12d / S5, RB-12g): the profile «Flujo» and its tier, the permission mode (the
// yolo / super-yolo flag: a warning, since running without confirmations can be a choice), AGENTS.md and the project's
// `.pi/gentle-ai/profile.json` pin (`gentleItems`), and RDD on plus the review each session waits on (`rddItems`, the RDD group).
// Every per-session item carries `owner` (the optional label of its session, null for the single session). Pure (no host module).
// What each Gentle Shell session says about itself comes from its desktop snapshot (`model.profile`, `permission`);
// the RDD switch from `gentle-ai review mode status`; the two files are read by the tab and handed in.
//   members  [{ short, feed }] the shown sessions (short = an optional label; null for the single session of a tab)
//   rdd      { effective: "on" | "off" | null } or null while unknown
//   files    { agents: string | null, pin: string | null }: the text of AGENTS.md / the pin file, null when missing;
//            null itself while the files are not read yet (their two items are left out, not reported as missing)

export const PIN_FILE = ".pi/gentle-ai/profile.json";
export const RDD_ENABLE = "gentle-ai review mode enable --scope global";
export const AGENTS_ACTION = "crea AGENTS.md en la raíz del proyecto (reglas para los agentes)"; // the same text as the OpenSpec level 0 item: one finding
export const PROFILE_ACTION = "elige el perfil de esta sesión con /gentle:profiles";
export const MODE_ACTION = "vuelve al modo normal de permisos con /gentle:mode normal";
export const EXPECTED_PROFILE = "Flujo"; // the team's Gentle Shell profile (flujo/LEEME.md)
export const profileAction = () => `/gentle:profiles → elige «${EXPECTED_PROFILE}» → Use in this session`;
export const reviewAction = () => "Responde el consentimiento de la revisión en esta sesión";

// The pin file's text -> { ok, name } (name: the profile it declares, "" when the file does not say).
export function parsePin(text) {
  try {
    const j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, name: "" };
    const name = [j.profile, j.name, j.profileName, j.active].find((v) => typeof v === "string" && v.trim());
    return { ok: true, name: name ? name.trim() : "" };
  } catch { return { ok: false, name: "" }; }
}

const who = (m) => (m.short ? `${m.short} · ` : "");

export function gentleItems({ members = [], files = null } = {}) {
  const base = { section: "cumplimiento", group: "Gentle Shell" };
  const out = [];
  for (const m of members) {
    const f = m.feed ?? {};
    const k = (x) => `gentle:${x}:${m.short ?? "sesion"}`;
    const p = f.model?.profile;
    const name = p?.name ?? f.profiles?.active ?? null;
    const own = { ...base, owner: m.short ?? null };
    if (name === EXPECTED_PROFILE) out.push({ ...own, key: k("perfil"), label: `${who(m)}perfil «${name}»${p?.tier ? ` · ${p.tier}` : ""}`, status: "ok" });
    else if (name) out.push({ ...own, key: k("perfil"), label: `${m.short ? `${m.short} · ` : ""}usa el perfil «${name}», se esperaba «${EXPECTED_PROFILE}»`, status: "warn", action: profileAction() }); // the session is told, not failed: another profile can be a choice
    else out.push({ ...own, key: k("perfil"), label: `${who(m)}sin perfil de modelos`, status: "warn", action: PROFILE_ACTION });
    const mode = f.permission?.mode;
    if (mode === "super-yolo") out.push({ ...own, key: k("modo"), label: `${who(m)}modo super-yolo (sin confirmaciones)`, status: "warn", action: MODE_ACTION });
    else if (mode === "yolo" || f.permission?.yolo === true) out.push({ ...own, key: k("modo"), label: `${who(m)}modo yolo`, status: "warn", action: MODE_ACTION });
    else if (mode) out.push({ ...own, key: k("modo"), label: `${who(m)}modo de permisos ${mode}`, status: "ok" });
  }
  if (!members.length) out.push({ ...base, key: "gentle:sesion", label: "Sin sesión en esta pestaña: no se revisan perfil ni modo", status: "info" });
  if (!files) return out;
  if (files.agents === null || files.agents === undefined) out.push({ ...base, key: "file:AGENTS.md", label: "AGENTS.md", status: "fail", action: AGENTS_ACTION });
  else if (!String(files.agents).trim()) out.push({ ...base, key: "file:AGENTS.md", label: "AGENTS.md está vacío", status: "warn", action: "escribe las reglas para los agentes en AGENTS.md" });
  else out.push({ ...base, key: "file:AGENTS.md", label: "AGENTS.md", status: "ok" });
  if (files.pin === null || files.pin === undefined) out.push({ ...base, key: "gentle:pin", label: `Perfil fijado en ${PIN_FILE}`, status: "warn", action: `fija el perfil del proyecto con /gentle:profiles publish ${EXPECTED_PROFILE} (crea ${PIN_FILE})` });
  else {
    const pin = parsePin(files.pin);
    out.push(pin.ok ? { ...base, key: "gentle:pin", label: `Perfil fijado${pin.name ? ` «${pin.name}»` : ""} en ${PIN_FILE}`, status: "ok" }
      : { ...base, key: "gentle:pin", label: `${PIN_FILE} no es un JSON válido`, status: "warn", action: `repara ${PIN_FILE} o vuelve a publicarlo con /gentle:profiles publish ${EXPECTED_PROFILE}` });
  }
  return out;
}

// The RDD group (RB-12g): the global review switch (`gentle-ai review mode status`) and the review each shown session is in (feed.review:
// consent / ready wait for your answer in that terminal; the rest are fine).
export function rddItems({ members = [], rdd = null } = {}) {
  const base = { section: "cumplimiento", group: "RDD" };
  const out = [];
  if (rdd?.effective === "on") out.push({ ...base, key: "gentle:rdd", label: "RDD activado", status: "ok" });
  else if (rdd?.effective === "off") out.push({ ...base, key: "gentle:rdd", label: "RDD desactivado", status: "warn", action: RDD_ENABLE });
  else out.push({ ...base, key: "gentle:rdd", label: "RDD: sin dato todavía", status: "info" });
  for (const m of members) {
    const r = m.feed?.review;
    if (!r) continue;
    const waits = r.state === "consent" || r.state === "ready";
    out.push({
      ...base, key: `rdd:review:${m.short ?? "sesion"}`, owner: m.short ?? null, status: waits ? "warn" : "ok",
      label: `${who(m)}revisión ${r.label || r.state}${r.scope ? ` · ${r.scope}` : ""}${waits ? " espera tu respuesta" : ""}`, ...(waits ? { action: reviewAction() } : {}),
    });
  }
  return out;
}
