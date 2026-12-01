// proyecto/vista.js: small pure texts of the inspector's Proyecto tab (T38d / C36 item 18). No host imports.

// The tab strip's badge: `Nivel –` while no level is reached, else `Nivel 0` .. `Nivel 2` (the strip used `N–` / `N0`).
// `result`: checkCumplimiento's answer (cumplimiento.js keeps its own short `badge` for other consumers).
export const nivelBadge = (result) => (!result || result.level < 0 ? "Nivel –" : `Nivel ${result.level}`);
