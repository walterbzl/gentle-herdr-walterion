// origen.js (flujo-agentes S25 / C31): the short note each panel shows under `ⓘ Origen de los datos`: where its data
// comes from, what is saved and where, and the credential rules. One copy per consumer mod (mods cannot import each
// other); a test (flujo/tests/origen) asserts all copies are byte-identical and holds the exact texts.
// Consumers: es-servers (servidores), es-inspector Logs tab + flujo-logs (logs), flujo-api (api), flujo-sql (sql),
// flujo-skills (skills). Source copy: es-servers.

export const ORIGEN_LABEL = "ⓘ Origen de los datos";
export const ORIGEN_HIDE_TIP = "Ocultar la nota de origen de los datos";
export const ORIGEN_SHOW_TIP = "De dónde salen los datos de este panel y qué credenciales usa";

const SERVIDORES = [
  "Los logs son la salida de las terminales que levantó flujo-server, leída a través de Herdr (hc read). No hay red.",
  "Los servidores cargan su propio .env al arrancar; este panel nunca lo lee.",
  "El panel no guarda nada.",
];

const LOGS = [
  "Los servidores son la salida de las terminales que levantó flujo-server, leída a través de Herdr (hc read). No hay red.",
  "Archivos: solo los que tú abres, en modo solo lectura; de ellos solo se guarda la ruta, por proyecto.",
  "Los servidores cargan su propio .env al arrancar; este panel nunca lo lee.",
];

const API = [
  "El detector, Código y Formatos leen solo el código fuente del backend, nunca los archivos .env*.",
  "El probador envía HTTP desde Herdr a la URL base (por defecto localhost y el puerto que muestra el log del backend).",
  "El token lo escribes tú, vive solo en memoria y nunca se guarda; «Copiar como curl» lo excluye salvo que marques «incluir token».",
  "Se guarda por proyecto la URL base y los encabezados sin Authorization, en flujo/api/<proyecto>.json.",
];

const SQL = [
  "Nunca se conecta a una base de datos. Lee los archivos de definición .sql y el código que los usa.",
  "La línea psql sale del README (host, puerto y base de datos), sin usuario ni contraseña.",
  "Cuando ejecutas psql, la autenticación la maneja psql (pregunta, PGPASSWORD o pgpass); el panel no lee nada de eso.",
];

const SKILLS = [
  "Lee los archivos de skills que están bajo tu carpeta de usuario, en solo lectura, y omite .env y los secretos.",
];

export const ORIGEN = { servidores: SERVIDORES, logs: LOGS, api: API, sql: SQL, skills: SKILLS };

// The note's lines for a panel key; unknown key -> [].
export function origenLines(key) {
  return ORIGEN[key] ?? [];
}

// UI helper. `kit` = { div, v_flex } from gpui-kit / gpui-base (passed in so this file stays importable by node
// tests); `c` = the mod's tokens(). `open`: whether the note is expanded (collapsed by default); `onToggle(_e, cx)`
// flips it. Returns one element: a muted one-line toggle that expands to a short note under it. Takes no more room
// than a text line while collapsed.
export function origenBlock(kit, c, key, open, onToggle) {
  const { div, v_flex } = kit;
  const toggle = div().id(`origen-${key}`).flex_none().self_start().cursor_pointer().whitespace_nowrap().text_size(11).line_height("16px")
    .text_color(open ? c.text : c.muted).hover((s) => s.text_color(c.text))
    .tooltip(open ? ORIGEN_HIDE_TIP : ORIGEN_SHOW_TIP)
    .on_click(onToggle)
    .child(ORIGEN_LABEL);
  const col = v_flex().flex_none().min_w(0).gap(3).child(toggle);
  if (!open) return col;
  return col.child(v_flex().flex_none().min_w(0).gap(3).px(8).py(6).rounded(0).border(1).border_color(c.line).bg(c.canvas)
    .children(origenLines(key).map((line, i) => div().id(`origen-${key}-${i}`).min_w(0).text_size(11).line_height("16px").text_color(c.muted).child(line))));
}
