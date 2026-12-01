// flujo-sql/uses.js: where the SQL objects are used (flujo-agentes S21, contract C28). Pure: no host imports, no I/O;
// node tests it (flujo/tests/sql/uses.test.mjs).
//
// For every code file (`src/**/*.{ts,js,mjs,cjs}`) it finds each DEFINED name as a whole word (that covers SQL strings,
// config strings such as `sql: { listar: 'adq_fn_listar_estados_oc' }` and Prisma / pg tagged templates) and, separately, the
// objects the code calls with NO local definition (`CALL x(`, `SELECT x(`, `FROM x(`, and `FROM vista_x` for view-looking names).

export const CODE_FILE = /\.(?:ts|js|mjs|cjs)$/i;
export const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|e2e)\/|\.(?:test|spec)\.[cm]?[jt]s$|(?:^|\/)(?:vitest|jest)[^/]*\.[cm]?[jt]s$/i;

export const isTestFile = (rel) => TEST_FILE.test(String(rel).replace(/\\/g, "/"));

// Postgres built-ins and common functions: never reported as "sin definición local".
const BUILTIN = new Set(`now current_timestamp current_date current_time localtime localtimestamp clock_timestamp statement_timestamp timeofday transaction_timestamp
count sum avg min max coalesce nullif greatest least exists any all some in not and or cast extract date_part date_trunc to_char to_date to_timestamp to_number to_json to_jsonb
json_build_object jsonb_build_object json_build_array jsonb_build_array json_agg jsonb_agg json_object_agg jsonb_object_agg json_array_elements jsonb_array_elements
json_array_elements_text jsonb_array_elements_text json_each jsonb_each json_each_text jsonb_each_text jsonb_set jsonb_insert jsonb_path_query jsonb_typeof jsonb_object_keys
json_object_keys jsonb_populate_record jsonb_populate_recordset json_populate_record json_to_record jsonb_to_record jsonb_to_recordset json_to_recordset jsonb_strip_nulls
jsonb_pretty jsonb_array_length json_array_length row_to_json to_regclass to_regproc to_regprocedure generate_series generate_subscripts unnest array_agg array_length
array_append array_cat array_to_string array_position array_remove array_replace string_agg string_to_array string_to_table regexp_replace regexp_match regexp_matches
regexp_split_to_table regexp_split_to_array lower upper initcap trim ltrim rtrim btrim lpad rpad length char_length octet_length substring substr position replace concat concat_ws
format left right repeat reverse split_part translate md5 encode decode gen_random_uuid uuid_generate_v4 random setseed floor ceil ceiling round trunc abs mod power sqrt sign
pg_sleep pg_advisory_lock pg_advisory_xact_lock pg_try_advisory_lock pg_advisory_unlock pg_get_serial_sequence pg_catalog set_config current_setting nextval currval setval lastval
row_number rank dense_rank lag lead first_value last_value ntile percentile_cont percentile_disc age make_date make_timestamp make_interval date_bin isfinite bool_and bool_or every
bit_and bit_or xmlagg unnest ordinality lateral values select with only table version current_user session_user current_schema current_database txid_current inet_server_addr
information_schema format_type has_table_privilege has_schema_privilege has_function_privilege obj_description col_description pg_stat_activity pg_tables pg_class pg_proc pg_namespace pg_trigger pg_views pg_indexes pg_constraint pg_attribute pg_type pg_extension`.split(/\s+/));
const BUILTIN_PREFIX = /^(?:has_|pg_|jsonb?_|to_|array_|string_|regexp_|current_|information_schema|date_|make_|xml)/i;

// A bare `FROM name` is a view only when the name says so (vista_x, vw_x, v_x, x_vw_y); tables are never listed.
const VIEW_NAME = /^(?:vw|v|vista|view)_|_(?:vw|vista|view)(?:_|$)/i;

const TRIM = 220;
const lineText = (t, i) => {
  const a = t.lastIndexOf("\n", i - 1) + 1;
  let b = t.indexOf("\n", i);
  if (b < 0) b = t.length;
  return t.slice(a, b);
};
const isCommentLine = (l) => /^\s*(?:\/\/|\/\*|\*(?!\w)|\*\/|#)/.test(l);
const cut = (l) => { const s = l.trim().replace(/\s+/g, " "); return s.length > TRIM ? `${s.slice(0, TRIM - 1)}…` : s; };

// Counts the lines up to each ascending offset without re-reading the text.
function lineCounter(t) {
  let pos = 0;
  let line = 1;
  return (i) => {
    for (let j = t.indexOf("\n", pos); j >= 0 && j < i; j = t.indexOf("\n", pos)) { line++; pos = j + 1; }
    return line;
  };
}

// One case-insensitive whole-word regex for all the names, built as a prefix trie (adq_(?:fn_(?:listar|...)|spc_...)): the engine
// walks each file once at native speed and only the hits reach JavaScript (the host's JS is ~30x slower than node's).
export function nameRegex(keys) {
  const root = { kids: new Map(), end: false };
  for (const k of keys) {
    let n = root;
    for (const ch of String(k)) {
      if (!n.kids.has(ch)) n.kids.set(ch, { kids: new Map(), end: false });
      n = n.kids.get(ch);
    }
    n.end = true;
  }
  const esc = (ch) => (/\w/.test(ch) ? ch : `\\${ch}`);
  const walk = (n) => {
    const alts = [...n.kids].map(([ch, kid]) => `${esc(ch)}${walk(kid)}`);
    if (!alts.length) return "";
    return alts.length === 1 && !n.end ? alts[0] : `(?:${alts.join("|")}${n.end ? "|" : ""})`;
  };
  return new RegExp(`\\b${walk(root)}\\b`, "gi");
}

// names: Map(lowercase name -> display name). -> a scanner: add({ rel, text, test? }), result().
export function createUsageScanner(names, { skipDirs = [] } = {}) {
  const uses = new Map();
  const undef = new Map();
  const skip = skipDirs.map((d) => String(d).replace(/\\/g, "/").replace(/\/?$/, "/"));
  const NAMES = names.size ? nameRegex([...names.keys()]) : null;
  const SUFFIXED = /\$\{[^}\n]*\}(_[A-Za-z][A-Za-z0-9_]*)/g;
  const CALLS = /\b(CALL|SELECT|FROM|JOIN)\s+((?:"?[A-Za-z_]\w*"?\s*\.\s*)?)("?[A-Za-z_]\w*"?)(\s*\()?/gi;
  let filesScanned = 0;

  const add = ({ rel, text, test }) => {
    const r = String(rel).replace(/\\/g, "/");
    if (skip.some((d) => r.includes(d) || r.startsWith(d))) return false;
    const t = String(text ?? "");
    const isTest = test ?? isTestFile(r);
    filesScanned++;
    const seen = new Set();
    const lineOf = lineCounter(t);
    let x;
    if (NAMES) NAMES.lastIndex = 0;
    while (NAMES && (x = NAMES.exec(t))) {
      const key = x[0].toLowerCase();
      if (!names.has(key)) continue;
      const l = lineText(t, x.index);
      const comment = isCommentLine(l);
      const line = lineOf(x.index);
      const id = `${key}@${line}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (!uses.has(key)) uses.set(key, []);
      uses.get(key).push({ file: r, line, text: cut(l), test: isTest, comment, sql: !comment && /\b(?:SELECT|FROM|CALL|JOIN|EXECUTE|LATERAL)\b/i.test(l) });
    }
    // a name built at run time: `${FUNCION_POR_MODULO[modulo]}_json(` reaches `<base>_json` when <base> is named in the same file
    if (t.includes("${")) {
      const lineOf3 = lineCounter(t);
      SUFFIXED.lastIndex = 0;
      while ((x = SUFFIXED.exec(t))) {
        const suffix = x[1].toLowerCase();
        for (const key of names.keys()) {
          if (!key.endsWith(suffix) || key.length <= suffix.length + 3) continue;
          const base = key.slice(0, -suffix.length);
          if (/\W/.test(base)) continue;
          if (!new RegExp(`\\b${base}\\b`, "i").test(t)) continue;
          const l = lineText(t, x.index);
          const line = lineOf3(x.index);
          const id = `${key}@${line}`;
          if (seen.has(id)) continue;
          seen.add(id);
          if (!uses.has(key)) uses.set(key, []);
          uses.get(key).push({ file: r, line, text: cut(l), test: isTest, comment: isCommentLine(l), sql: true, dynamic: true });
        }
      }
    }
    // calls to objects that are not defined here
    const lineOf2 = lineCounter(t);
    CALLS.lastIndex = 0;
    while ((x = CALLS.exec(t))) {
      const kw = x[1].toUpperCase();
      const raw = x[3].replace(/"/g, "");
      const key = raw.toLowerCase();
      const call = Boolean(x[4]);
      if (names.has(key) || BUILTIN.has(key) || BUILTIN_PREFIX.test(raw)) continue;
      let kind = null;
      if (kw === "CALL" && call) kind = "procedure";
      else if (call && raw.includes("_") && (kw === "SELECT" || kw === "FROM" || kw === "JOIN")) kind = "function";
      else if (!call && (kw === "FROM" || kw === "JOIN") && VIEW_NAME.test(raw)) kind = "view";
      if (!kind) continue;
      const l = lineText(t, x.index);
      if (isCommentLine(l)) continue;
      const line = lineOf2(x.index);
      let u = undef.get(key);
      if (!u) { u = { key, name: raw, kind, uses: [], ids: new Set() }; undef.set(key, u); }
      const id = `${r}@${line}`;
      if (u.ids.has(id)) continue;
      u.ids.add(id);
      u.uses.push({ file: r, line, text: cut(l), test: isTest, sql: true });
    }
    return true;
  };

  const result = () => ({
    uses,
    undefined: [...undef.values()].map(({ ids, ...u }) => u).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    filesScanned,
  });
  return { add, result };
}

// Convenience for tests: every file at once. files: [{ rel, text }], objects: [{ key, name }].
export function scanUsages(files, objects, opts) {
  const names = new Map(objects.map((o) => [o.key, o.name]));
  const s = createUsageScanner(names, opts);
  for (const f of files) s.add(f);
  return s.result();
}

// A few lines of `text` around `line` (1-based): { from, lines: [{ n, text }], hit }.
export function snippetOf(text, line, before = 5, after = 9) {
  const all = String(text ?? "").split(/\r?\n/);
  const from = Math.max(1, line - before);
  const to = Math.min(all.length, line + after);
  const lines = [];
  for (let n = from; n <= to; n++) lines.push({ n, text: all[n - 1] });
  return { from, to, hit: line, lines };
}

// Which defined objects call which: the definition text (comments removed, strings kept) searched for the other names.
// objects: [{ key, name, kind, definition }] -> Map(key -> [{ key, name, kind }]) of the objects whose definition mentions it.
export function sqlCallers(objects, strip) {
  const names = new Map(objects.map((o) => [o.key, o]));
  const callers = new Map();
  const IDENTS = /[A-Za-z_][A-Za-z0-9_]*/g;
  for (const o of objects) {
    const text = strip ? strip(o.definition) : o.definition;
    const seen = new Set();
    IDENTS.lastIndex = 0;
    let x;
    while ((x = IDENTS.exec(text))) {
      const k = x[0].toLowerCase();
      if (k === o.key || seen.has(k) || !names.has(k)) continue;
      seen.add(k);
      if (!callers.has(k)) callers.set(k, []);
      callers.get(k).push({ key: o.key, name: o.name, kind: o.kind });
    }
  }
  return callers;
}
