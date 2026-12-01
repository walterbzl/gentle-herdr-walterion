// Test helper (T45): loads mods under node with the host modules stubbed and the gpui elements RECORDED (each call kept with its arguments,
// children collected, `.when(c, f)` applied), so a test can look at what a row really draws. `herdr` exports every name the given files import
// (each delegates to globalThis.__host[name]). Usage: await installRecorder([file, …]); then import the mod.
import { register } from "node:module";
import fs from "node:fs";

const BASE = ["spaces", "agents", "terminals", "panes", "focused", "home", "appHome", "run", "notify", "openOverlay", "closeOverlay", "window", "layout", "settings", "nextCommand", "exec", "hc", "setShared", "shared", "checking", "watchFolder", "writeTextFile", "readTextFile", "pickFiles", "props", "theme", "fonts", "setAgentOrder"];

let installed = false;
export function installRecorder(files = []) {
  if (installed) return;
  installed = true;
  const names = new Set(BASE);
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"herdr"/g)) for (const n of m[1].split(",")) { const k = n.trim().split(/\s+as\s+/)[0]; if (k) names.add(k); }
  }
  const herdr = [...names].map((n) => `export const ${n} = (...a) => globalThis.__host?.[${JSON.stringify(n)}]?.(...a);`).join(" ");
  const rec = `
const mk = (kind, args) => {
  const el = { kind, args, calls: [], kids: [] };
  const p = new Proxy(function () {}, {
    get(_t, k) {
      if (k === "__el") return el;
      if (k === "then" || typeof k === "symbol") return undefined;
      return (...a) => {
        if (k === "when") return a[0] ? (a[1](p) ?? p) : p;
        el.calls.push([k, a]);
        if (k === "child") el.kids.push(a[0]);
        if (k === "children") el.kids.push(...(a[0] ?? []));
        return p;
      };
    },
    apply(_t, _s, a) { return mk("call", a); },
    construct(_t, a) { return mk("new", a); },
  });
  return p;
};`;
  const hooks = `
export async function resolve(spec, ctx, next) {
  if (spec === "herdr" || spec === "gpui-kit" || spec === "gpui-base" || spec === "fs/promises") return { url: "stub:" + spec, shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith("stub:")) return next(url, ctx);
  const name = url.slice(5);
  let source;
  if (name === "herdr") source = ${JSON.stringify(herdr)};
  else if (name === "gpui-kit") source = ${JSON.stringify(rec)} + " export class View {} export const div = (...a) => mk('div', a), svg = (...a) => mk('svg', a), image = (...a) => mk('image', a);";
  else if (name === "fs/promises") source = "export * from 'node:fs/promises'; import { access } from 'node:fs/promises'; export const exists = async (p) => access(p).then(() => true, () => false);";
  else source = ${JSON.stringify(rec)} + " export const h_flex = (...a) => mk('h_flex', a), v_flex = (...a) => mk('v_flex', a); export const ScrollHandle = mk('ScrollHandle', []), InputState = mk('InputState', []), Input = mk('Input', []), EditorState = mk('EditorState', []), Editor = mk('Editor', []);";
  return { format: "module", source, shortCircuit: true };
}`;
  register("data:text/javascript," + encodeURIComponent(hooks));
}

// What an element drew: its own record, every text child (recursively), and a search by predicate.
export const elOf = (p) => (p && (typeof p === "function" || typeof p === "object") ? p.__el ?? null : null);
export function textOf(p) {
  if (p === null || p === undefined || p === false) return "";
  if (typeof p === "string" || typeof p === "number") return String(p);
  const el = elOf(p);
  return el ? el.kids.map(textOf).join("") : "";
}
export function findAll(p, pred, out = []) {
  const el = elOf(p);
  if (!el) return out;
  if (pred(el, p)) out.push(el);
  for (const k of el.kids) findAll(k, pred, out);
  return out;
}
export const called = (el, name) => el.calls.filter(([k]) => k === name).map(([, a]) => a);
export const has = (el, name) => el.calls.some(([k]) => k === name);
export const ownText = (el) => el.kids.filter((k) => typeof k === "string" || typeof k === "number").join("");
