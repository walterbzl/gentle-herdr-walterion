// flujo-sql/calls.js: how to try an object out (flujo-agentes S21, contract C28). Pure: no host imports, no I/O;
// node tests it (flujo/tests/sql/calls.test.mjs). It only BUILDS text to copy: nothing here connects to a database.

// A sample literal for a Postgres type; `NULL::type` when the type is not one we know.
export function sampleFor(type) {
  const t = String(type ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const arr = /\[\s*\d*\s*\]$/.test(t);
  const base = t.replace(/\s*\[\s*\d*\s*\]$/, "").replace(/^(?:public|pg_catalog)\./, "").replace(/\(.*\)$/, "").trim();
  const lit = (() => {
    if (/^(?:int|int2|int4|int8|integer|smallint|bigint|serial|bigserial|smallserial)$/.test(base)) return "1";
    if (/^(?:numeric|decimal|real|float|float4|float8|double precision|money)$/.test(base)) return "1";
    if (/^(?:text|varchar|character varying|char|character|bpchar|citext|name)$/.test(base)) return "'texto'";
    if (/^(?:bool|boolean)$/.test(base)) return "true";
    if (base === "date") return "'2026-01-01'";
    if (/^(?:timestamp|timestamp without time zone)$/.test(base)) return "'2026-01-01 00:00:00'";
    if (/^(?:timestamptz|timestamp with time zone)$/.test(base)) return "'2026-01-01 00:00:00+00'";
    if (/^(?:time|time without time zone|timetz|time with time zone)$/.test(base)) return "'00:00:00'";
    if (base === "interval") return "'1 day'";
    if (/^(?:json|jsonb)$/.test(base)) return `'{}'::${base}`;
    if (base === "uuid") return "'00000000-0000-0000-0000-000000000000'";
    return null;
  })();
  if (lit === null) return `NULL::${String(type ?? "").trim() || "unknown"}`;
  return arr ? `ARRAY[${lit}]` : lit;
}

const quoteIdent = (n) => (/^[a-z_][a-z0-9_$]*$/.test(n) ? n : `"${String(n).replace(/"/g, '""')}"`);
export const qualified = (o) => `${o.schema && !/^public$/i.test(o.schema) ? `${quoteIdent(o.schema)}.` : ""}${quoteIdent(o.name)}`;

const isNullDefault = (d) => d == null || /^NULL(?:::[\w\s."]+)?$/i.test(String(d).trim());

// RETURNS TABLE (a int, b text, ...): one column a line once there are more than three, so the signature does not run off the box.
function returnsText(returns) {
  const m = /^TABLE\s*\(([\s\S]*)\)$/i.exec(String(returns).trim());
  if (!m) return returns;
  const cols = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < m[1].length; i++) {
    const c = m[1][i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { cols.push(m[1].slice(from, i).trim()); from = i + 1; }
  }
  cols.push(m[1].slice(from).trim());
  return cols.length > 3 ? `TABLE (\n${cols.map((c) => `  ${c}`).join(",\n")}\n)` : returns;
}

// `name(p_a integer, p_b text DEFAULT 'x')` for the header of the detail.
export function signatureOf(o) {
  if (o.kind === "view") return `${o.materialized ? "MATERIALIZED VIEW" : "VIEW"} ${qualified(o)}`;
  if (o.standalone) return `TRIGGER ${qualified(o)}${o.fnName ? ` → ${o.fnName}()` : ""}`;
  const ps = (o.params ?? []).map((p) => `${p.mode !== "IN" ? `${p.mode} ` : ""}${p.name ? `${p.name} ` : ""}${p.type}${p.default != null ? ` DEFAULT ${p.default}` : ""}`);
  const word = o.kind === "procedure" ? "PROCEDURE" : "FUNCTION";
  // one parameter a line from the second on, so a long list stays readable
  const head = ps.length > 1 ? `${word} ${qualified(o)}(\n${ps.map((p) => `  ${p}`).join(",\n")}\n)` : `${word} ${qualified(o)}(${ps.join(", ")})`;
  return o.returns ? `${head}\nRETURNS ${returnsText(o.returns)}` : head;
}

// The call to copy.
//  function:  SELECT * FROM name(<required args>, named => default, ...);   (OUT params are not arguments)
//  procedure: CALL name(<every arg in order>);   INOUT / OUT as NULL, defaults as written
//  view:      SELECT * FROM name LIMIT 50;
//  trigger:   null (the explanation says which table / event fires it)
export function generatedCall(o) {
  if (!o) return null;
  if (o.kind === "view") return `SELECT * FROM ${qualified(o)} LIMIT 50;`;
  if (o.kind === "trigger") return null;
  const name = qualified(o);
  const ps = o.params ?? [];
  if (o.kind === "procedure") {
    const args = ps.map((p) => (p.mode === "INOUT" || p.mode === "OUT" ? "NULL" : p.default != null ? p.default : sampleFor(p.type)));
    return `CALL ${name}(${args.join(", ")});`;
  }
  const ins = ps.filter((p) => p.mode !== "OUT");
  const required = ins.filter((p) => p.default == null);
  const optional = ins.filter((p) => p.default != null);
  const pos = [];
  const named = [];
  for (const p of required) pos.push(sampleFor(p.type));
  for (const p of optional) {
    if (isNullDefault(p.default)) continue;
    if (p.name) named.push(`${quoteIdent(p.name)} => ${p.default}`);
    else pos.push(p.default);
  }
  return `SELECT * FROM ${name}(${[...pos, ...named].join(", ")});`;
}

// What the detail's "Cómo probarlo" shows: { header: <the Prueba: line or null>, generated: <call or null>, note }.
export function testCall(o) {
  const header = o?.prueba ? String(o.prueba).trim() : null;
  const generated = generatedCall(o);
  let note = "";
  if (o?.kind === "trigger") note = triggerText(o);
  else if (o?.kind === "procedure" && (o.params ?? []).some((p) => p.mode === "INOUT" || p.mode === "OUT")) note = "Los parámetros INOUT / OUT van como NULL y el procedimiento devuelve su valor en una fila.";
  return { header, generated: header && generated && normSql(header) === normSql(generated) ? null : generated, note };
}

const normSql = (s) => String(s).replace(/\s+/g, " ").replace(/;$/, "").trim().toLowerCase();

export function triggerText(o) {
  const fires = o?.fires ?? [];
  if (!fires.length) return "Función de trigger: este proyecto no trae el CREATE TRIGGER que la enlaza a una tabla.";
  return fires.map((e) => `${e.timing} ${e.events} ON ${e.tableSchema ? `${e.tableSchema}.` : ""}${e.table ?? "?"}${e.forEach ? ` FOR EACH ${e.forEach}` : ""}${e.when ? ` WHEN (${e.when})` : ""}${e.fn ? ` → ${e.fn}()` : ""}`.replace(/\s+/g, " ").trim()).join("\n");
}

// For an object that is called but not defined here: a call to start from.
export function undefinedCall(u) {
  const name = quoteIdent(u.name);
  if (u.kind === "view") return `SELECT * FROM ${name} LIMIT 50;`;
  if (u.kind === "procedure") return `CALL ${name}(/* argumentos */);`;
  return `SELECT * FROM ${name}(/* argumentos */);`;
}

// ---- psql hint from the non-secret docs ---------------------------------------------------------------

// README text(s) -> [{ host, port, db }] (host/port/database only; never a user or password, never an .env).
//  1. `localhost:5433/MiBase`            (a URL without credentials)
//  2. `` `MiBase` en el puerto `5433` `` / `` `MiBase` en `localhost:5433` ``
export function psqlTargets(texts) {
  const out = [];
  const seen = new Set();
  const push = (host, port, db) => {
    const key = `${host}:${port}/${db}`.toLowerCase();
    if (!/^\d{2,5}$/.test(port) || !/^[A-Za-z_][\w-]{1,62}$/.test(db) || seen.has(key)) return;
    seen.add(key);
    out.push({ host, port, db });
  };
  for (const text of texts ?? []) {
    const t = String(text ?? "");
    const hostIn = /\b(localhost|127\.0\.0\.1)\b/.exec(t)?.[1];
    // 1. a URL form; a port that is not a Postgres one (5432-5440) only counts with the postgres:// scheme
    for (const m of t.matchAll(/(postgres(?:ql)?:\/\/(?:[^@\s/]*@)?)?\b(localhost|127\.0\.0\.1)(?:\|127\.0\.0\.1)?:(\d{2,5})\/([A-Za-z_][\w-]*)/g)) {
      if (m[1] || (Number(m[3]) >= 5432 && Number(m[3]) <= 5440)) push(m[2], m[3], m[4]);
    }
    for (const m of t.matchAll(/`([A-Za-z_][\w-]*)`\s+(?:en|on)\s+(?:el\s+)?(?:puerto\s+`?(\d{2,5})`?|`?(localhost|127\.0\.0\.1):(\d{2,5})`?)/g)) {
      const host = m[3] ?? hostIn;
      if (host) push(host, m[2] ?? m[4], m[1]);
    }
  }
  return out;
}

export const psqlLine = (t) => `psql -h ${t.host} -p ${t.port} -d ${t.db}`;
