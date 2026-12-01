// sql/carga.js (T44, S18 + S31): the loading line of the SQL window. Pure, tested in flujo/tests/sql/carga.test.mjs.
// The window is drawn at once; the scan runs in node (scan-cli.mjs) off the open path and is cached per project root with a
// fingerprint of path | size | mtime (scancache.js), so only the FIRST open of a project waits for a full read (ProyectoAlfa cold:
// 3 s listing 801 folders). That wait now says so instead of a bare «listando archivos…».
// phase: "cache" (looking for the cached result) | "first" (no cache yet: node reads the whole project) | other -> as given.
export function loadingNote(phase, detail = "") {
  if (phase === "cache") return "buscando el resultado guardado…";
  if (phase === "first") return "primera lectura de este proyecto (sin caché): node recorre los .sql y src/ · unos segundos; las próximas aperturas salen al instante";
  return String(detail ?? "");
}
