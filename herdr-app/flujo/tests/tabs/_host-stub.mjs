// Test helper (T40): loads a mod's main.js under node with the host modules stubbed. `herdr` delegates every function to
// `globalThis.__host[name]` (set by the test; a missing one answers undefined); `gpui-kit` / `gpui-base` answer inert
// chainable stand-ins; `fs/promises` is node's plus the host's `exists`. Used by flujo/tests/tabs/flujo-dedupe.test.mjs and flujo/tests/panel/readat.test.mjs.
import { register } from "node:module";

const HERDR = ["spaces", "agents", "terminals", "panes", "focused", "home", "appHome", "run", "notify", "openOverlay", "window", "layout", "settings", "nextCommand", "exec", "hc", "setShared", "shared", "checking", "watchFolder", "writeTextFile", "readTextFile", "pickFiles", "props", "theme", "fonts"];

const hooks = `
const HERDR = ${JSON.stringify(HERDR)};
export async function resolve(spec, ctx, next) {
  if (spec === "herdr" || spec === "gpui-kit" || spec === "gpui-base" || spec === "fs/promises") return { url: "stub:" + spec, shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith("stub:")) return next(url, ctx);
  const name = url.slice(5);
  const chain = "const chain = () => new Proxy(function () {}, { get: (_t, k) => (k === 'new' ? () => chain() : chain()), apply: () => chain(), construct: () => chain() });";
  let source;
  if (name === "herdr") source = HERDR.map((n) => "export const " + n + " = (...a) => globalThis.__host?.['" + n + "']?.(...a);").join(" ");
  else if (name === "gpui-kit") source = chain + " export class View {} export const div = chain(), svg = chain(), image = chain();";
  else if (name === "fs/promises") source = "export * from 'node:fs/promises'; import { access } from 'node:fs/promises'; export const exists = async (p) => access(p).then(() => true, () => false);";
  else source = chain + " export const h_flex = chain(), v_flex = chain(), ScrollHandle = chain(), Input = chain(), InputState = chain(), EditorState = chain(), Editor = chain();";
  return { format: "module", source, shortCircuit: true };
}
`;

let installed = false;
export function installHostStubs() {
  if (installed) return;
  installed = true;
  register("data:text/javascript," + encodeURIComponent(hooks));
}
