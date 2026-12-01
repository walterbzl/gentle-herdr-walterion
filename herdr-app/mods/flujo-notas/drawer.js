// Pure show / hide logic of the notes panel (flujo-agentes S31 / C34; RB-12f / S5: it is no longer a 22 px column at the far right
// of the window but the fifth tab of the right panel): no Herdr imports, tested in flujo/tests/notas.
// The right column of the layout is a `stack` node (`panel-views`) with two children: the inspector and this mod
// (`notas`, props {part:"panel"}). The inspector's fifth tab (Notas) and the mod command `flujo-notas.toggle|open|close` (key
// ctrl-shift-m, palette `Notas`) run `layout.select {stack, child}`; the notes header's `‹` goes back to the inspector. The
// shown state is the stack's own `active` child (layouts/.state keeps it across restarts). The file keeps its old name (drawer.js).

export const STACK_ID = "panel-views";
export const NOTAS_ID = "notas";
export const INSPECTOR_ID = "inspector";
export const TAB_TIP = "Volver al inspector (Ctrl+Shift+M)";

// The layout node with this id (depth first), or null.
export function findNode(tree, id = STACK_ID) {
  if (!tree || typeof tree !== "object") return null;
  if (tree.id === id) return tree;
  for (const c of tree.children ?? []) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

// The id of the stack's shown child as the layout reports it, or null when unknown (no such node / no `active`).
export function activeChild(tree, stack = STACK_ID) {
  const n = findNode(tree, stack);
  return typeof n?.active === "string" && n.active ? n.active : null;
}

// Is the notes panel the stack's shown child? Unknown = not shown.
export const isOpen = (active) => active === NOTAS_ID;

// What a mod command asks for: toggle | open | close (anything else: null).
export function wanted(command) {
  const c = String(command ?? "").trim().toLowerCase();
  return c === "toggle" || c === "open" || c === "close" ? c : null;
}

// The app commands that carry out `command` given the stack's active child (null = unknown): [{ name, args }...], [] when it is
// already as asked. Closing goes back to the inspector.
export function plan(command, active) {
  const want = wanted(command);
  if (!want) return [];
  const open = isOpen(active);
  const target = want === "open" ? true : want === "close" ? false : !open;
  if (target === open && active !== null) return [];
  return [{ name: "layout.select", args: { stack: STACK_ID, child: target ? NOTAS_ID : INSPECTOR_ID } }];
}
