// trabajo/descripcion.js: how the expanded Todos row words a spec (gentle-unico S14 / L36). Pure: no host module, no file access.
// A spec of an ODD document is one long paragraph (`User: "…" Decision: "…" — Módulos: a; b. Escenarios (…): …`). The tab shows it as a SPEC S# block:
// the spec's own title (semibold), the user's request apart in a muted line (`Pedido del usuario`), and the rest as short paragraphs / bullets.
// formatSpec(spec) -> { id, title, user: string | "", blocks: [{ type: "p" | "li" | "label", text }] }; clip(blocks, max) -> { shown, hidden }.

const USER_LABEL = /^\s*(?:usuario|user|pedido|petici[oó]n|request)(?:\s*\((?:verbatim|textual|literal)\))?\s*:\s*/i;
const OPEN_Q = { "«": "»", "\"": "\"", "“": "”", "'": "'", "‘": "’" };
const LABEL = /(?=(?:M[oó]dulos|Escenarios?[^:.;]{0,40}|Decisi[oó]n|Decision|Criterios?(?: de aceptaci[oó]n)?|Alcance|Reglas?|Requisitos?|Notas?|Riesgos?)\s*:)/g;
const LINE_CHARS = 52; // a 13 px line of the panel holds about this many characters
export const MAX_LINES = 8;

const squash = (s) => String(s ?? "").replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();
// «…» / "…" / “…” around the whole text -> the inside.
export function unquote(s) {
  let t = squash(s);
  for (;;) {
    const close = OPEN_Q[t[0]];
    if (close && t.length > 2 && t.endsWith(close)) t = t.slice(1, -1).trim();
    else return t;
  }
}

// The first quoted run after the label, and what follows it.
function takeQuote(text) {
  const t = text.trim();
  const close = OPEN_Q[t[0]];
  if (close) {
    const end = t.indexOf(close, 1);
    if (end > 0) return [t.slice(1, end).trim(), t.slice(end + 1).trim()];
  }
  const m = /^(.*?[.!?])(?:\s+|$)(.*)$/s.exec(t);
  return m ? [m[1].trim(), m[2].trim()] : [t, ""];
}

// Split on `sep` only outside (…), «…» and "…" (a `;` inside a remark is not a new item).
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of s) {
    if (ch === "(" || ch === "«") depth++;
    else if ((ch === ")" || ch === "»") && depth > 0) depth--;
    else if (ch === '"') quote = !quote;
    if (ch === sep && depth === 0 && !quote) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

const sentences = (s) => s.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡«"“(])/).map((x) => x.trim()).filter(Boolean);

// One piece of the body (optionally starting with `Label:`) -> blocks. A `;` list under a label becomes bullets; a long sentence run becomes paragraphs.
function blocksOf(piece) {
  const m = /^((?:M[oó]dulos|Escenarios?[^:.;]{0,40}|Decisi[oó]n|Decision|Criterios?(?: de aceptaci[oó]n)?|Alcance|Reglas?|Requisitos?|Notas?|Riesgos?))\s*:\s*(.*)$/is.exec(piece);
  const out = [];
  let body = piece;
  if (m) { out.push({ type: "label", text: squash(m[1]) }); body = m[2]; }
  const parts = splitTop(body, ";");
  if (parts.length > 1) {
    for (const it of parts) out.push({ type: "li", text: unquote(it.replace(/[.\s]+$/, "")) });
  } else for (const s of sentences(body)) out.push({ type: "p", text: unquote(s) });
  return out;
}

export function formatSpec(spec) {
  const id = String(spec?.id ?? "");
  let title = squash(spec?.title);
  let text = squash(spec?.text).replace(/^[:.\-–—\s]+/, "");
  let user = "";
  const lab = USER_LABEL.exec(text);
  if (lab) {
    const [q, rest] = takeQuote(text.slice(lab[0].length));
    user = unquote(q);
    text = rest.replace(/^[.\-–—\s]+/, "");
  }
  if (!title && text) { // `**S1** — Title. text`: the title is the first sentence
    const [first, rest] = takeQuote(text);
    title = first.replace(/[.\s]+$/, "");
    text = rest;
  }
  const blocks = text ? text.split(LABEL).map((p) => p.trim()).filter(Boolean).flatMap(blocksOf) : [];
  return { id, title, user, blocks };
}

// Estimated lines of one block (a bullet loses a little width for its marker).
export const linesOf = (b) => Math.max(1, Math.ceil(String(b.text).length / (b.type === "li" ? LINE_CHARS - 4 : LINE_CHARS)));

// The blocks that fit in `max` lines (at least one), and how many are left.
export function clip(blocks, max = MAX_LINES) {
  const shown = [];
  let used = 0;
  for (const b of blocks) {
    const n = linesOf(b);
    if (shown.length && used + n > max) break;
    shown.push(b);
    used += n;
  }
  return { shown, hidden: blocks.length - shown.length };
}
