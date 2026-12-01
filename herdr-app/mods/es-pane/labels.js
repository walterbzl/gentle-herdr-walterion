// es-pane/labels.js: the header label of a mod pane (C36 item 7). A pane that hosts a mod (`panes()[i].mod`, no
// terminal) has no program title, so the header used to show the mod id (`flujo-api`). The tool mods get a Spanish
// label; any other mod keeps the pane's own name/title. Pure: flujo/tests/panel/pane-labels.test.mjs.

export const MOD_LABELS = {
  "flujo-api": "API",
  "flujo-sql": "SQL",
  "flujo-logs": "Logs",
  "flujo-notas": "Notas",
  "es-servers": "Servidor",
};

// -> the Spanish label of a mod id, or null for a terminal pane / an unknown mod.
export const modLabel = (mod) => (mod && Object.prototype.hasOwnProperty.call(MOD_LABELS, mod) ? MOD_LABELS[mod] : null);
