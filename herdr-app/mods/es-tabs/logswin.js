// logswin.js: the full log viewer as a FLOATING window (gentle-unico T36 / S28 + S18): «Expandir» in the inspector's Servidores,
// Ctrl+Shift+G and the palette entry (`es-tabs.logs`) open mod flujo-logs in a terminal-look window over the layout (winchrome.js
// chrome: icon + «Logs · <proyecto>», ↗ keep, ✕). Never `tab.new`, never a tab / pane / space select: opening it does not move the
// focus (the host gives a window no keyboard when it opens). No `key` (a keyed window remembers where it was dropped, T19), so the host
// centers it at ≤ 90 % × 85 % of the Herdr window, like «Ver todos». Reopening closes the previous one first (its id in shared state, so
// the inspector's button and es-tabs' key replace the same window). Pure: the host functions are injected (tests: flujo/tests/tabs/logswin.test.mjs).
// CANONICAL COPY: es-tabs and es-inspector carry a byte-identical copy (a mod cannot import outside its folder).

export const LOGS_WIN_KEY = "flujo-logs.window"; // shared: the id of the open logs window
export const LOGS_WIN_W = 0.9;
export const LOGS_WIN_H = 0.85;

export function logsWindowSpec(root) {
  return { mod: "flujo-logs", kind: "window", width: LOGS_WIN_W, height: LOGS_WIN_H, props: { root: String(root ?? "") } };
}

// host: { openOverlay, closeOverlay?, shared?, setShared? } (the herdr functions). -> the new window's id, or null (no project: nothing opens).
export function openLogsWindow(root, host) {
  if (!String(root ?? "").trim() || typeof host?.openOverlay !== "function") return null;
  let prev = null;
  try { prev = host.shared?.(LOGS_WIN_KEY) ?? null; } catch { prev = null; }
  if (prev) { try { host.closeOverlay?.(String(prev)); } catch { /* already closed (✕) */ } }
  const id = host.openOverlay(logsWindowSpec(root)) ?? null;
  try { host.setShared?.(LOGS_WIN_KEY, id); } catch { /* the next open just adds a window */ }
  return id;
}
