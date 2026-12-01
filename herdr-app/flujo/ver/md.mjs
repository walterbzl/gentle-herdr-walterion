#!/usr/bin/env node
// flujo/ver/md.mjs: shows a Markdown document in the terminal (gentle-unico S18: every document opens inside Herdr; the opener pipes this into `less -R`).
//   node md.mjs <archivo.md> [--color | --sin-color] [--ancho N]
// Headings bold and coloured, bullet / numbered / task lists, block quotes, fenced code blocks, inline code, **bold** / *italic* / ~~strike~~,
// tables as aligned rows that wrap, links shown as `text (url)`. An ODD document (odd/tasks/*.md) is shown by ../odd/ver.mjs instead.
// Pure parts: renderMarkdown(text, { color, width }) -> string; no dependency, no file access except main().
import fs from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SGR = { bold: "1", dim: "2", italic: "3", under: "4", strike: "9", accent: "36", amber: "38;5;214", green: "32", red: "31", grey: "90", code: "38;5;180", head: "38;5;203" };
const vlen = (s) => [...String(s)].reduce((n, ch) => n + (ch.codePointAt(0) >= 0x1f000 ? 2 : 1), 0); // emoji take two cells
const paint = (color) => (text, styles) => (color && styles?.length ? `\x1b[${styles.map((s) => SGR[s]).join(";")}m${text}\x1b[0m` : text);

// ---- inline: text -> [[text, styles[]], …] ----
export function inline(text, base = []) {
  const out = [];
  const push = (t, st) => { if (t) out.push([t, st]); };
  const rec = (s, st) => {
    let i = 0;
    let buf = "";
    const flush = () => { push(buf, st); buf = ""; };
    while (i < s.length) {
      const rest = s.slice(i);
      let m;
      if (s[i] === "\\" && /[\\`*_{}[\]()#+\-.!|~>]/.test(s[i + 1] ?? "")) { buf += s[i + 1]; i += 2; continue; }
      if ((m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) { flush(); push(m[2].replace(/^ (.*) $/, "$1"), [...st, "code"]); i += m[0].length; continue; }
      if ((m = /^!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/.exec(rest))) { flush(); push(`[imagen: ${m[1] || m[2]}]`, [...st, "grey"]); i += m[0].length; continue; }
      if ((m = /^\[([^\]]+)\]\(\s*<?([^)\s>]*)>?[^)]*\)/.exec(rest))) {
        flush();
        rec(m[1], [...st, "accent", "under"]);
        if (m[2] && m[2] !== m[1] && !m[2].startsWith("#")) push(` (${m[2]})`, [...st, "grey"]);
        i += m[0].length; continue;
      }
      if ((m = /^<(https?:\/\/[^>\s]+)>/.exec(rest))) { flush(); push(m[1], [...st, "accent", "under"]); i += m[0].length; continue; }
      if ((m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest))) { flush(); rec(m[2], [...st, "bold"]); i += m[0].length; continue; }
      if ((m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(rest))) { flush(); rec(m[1], [...st, "strike", "dim"]); i += m[0].length; continue; }
      if ((m = /^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/.exec(rest)) || (/^[_]/.test(rest) && (i === 0 || /\W/.test(s[i - 1])) && (m = /^_(?=[^\s_])([\s\S]*?[^\s_])_(?!\w)/.exec(rest)))) { flush(); rec(m[1], [...st, "italic"]); i += m[0].length; continue; }
      if ((m = /^<\/?[a-zA-Z][^>]*>/.exec(rest))) { flush(); i += m[0].length; continue; } // inline HTML tag: dropped
      buf += s[i]; i += 1;
    }
    flush();
  };
  rec(String(text), base);
  return out;
}

// segs -> lines wrapped to `width` (first line indented `first`, the others `rest`); returns styled strings.
export function wrapSegs(segs, width, first = "", rest = first, color = false) {
  const p = paint(color);
  const lines = [];
  let cur = [];
  let curLen = 0;
  let indent = first;
  let space = false;
  const flush = () => {
    const merged = [];
    for (const [t, st] of cur) {
      const last = merged[merged.length - 1];
      if (last && last[1].join() === st.join()) last[0] += t; else merged.push([t, st]);
    }
    lines.push(indent + merged.map(([t, st]) => p(t, st)).join(""));
    cur = []; curLen = 0; indent = rest; space = false;
  };
  const room = () => Math.max(10, width - vlen(indent));
  for (const [text, st0] of segs) {
    const st = st0 ?? [];
    for (const tok of String(text).split(/(\s+)/)) {
      if (!tok) continue;
      if (/^\s+$/.test(tok)) { if (curLen) space = true; continue; }
      let w = tok;
      while (vlen(w) > room()) {
        if (curLen) flush();
        const chars = [...w];
        const take = room();
        cur.push([chars.slice(0, take).join(""), st]); curLen = take; flush();
        w = chars.slice(take).join("");
      }
      if (curLen && curLen + (space ? 1 : 0) + vlen(w) > room()) flush();
      if (curLen && space) { cur.push([" ", []]); curLen += 1; }
      cur.push([w, st]); curLen += vlen(w); space = false;
    }
  }
  if (cur.length || !lines.length) flush();
  return lines;
}

const splitRow = (line) => {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
};
const isSep = (line) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(line) && line.includes("-") && (line.includes("|") || /^\s*:?-+:?\s*$/.test(line));

// A table (header cells + body rows of cells) -> lines: columns sized to fit `width`, every cell wraps, a rule under the header.
function tableLines(head, rows, width, color) {
  const p = paint(color);
  const n = Math.max(head.length, ...rows.map((r) => r.length));
  const cells = (r) => Array.from({ length: n }, (_, i) => r[i] ?? "");
  const all = [cells(head), ...rows.map(cells)];
  const gap = 3; // " │ "
  const avail = Math.max(n * 6, width - 2 - gap * (n - 1));
  const natural = Array.from({ length: n }, (_, c) => Math.max(3, ...all.map((r) => vlen(plain(r[c])))));
  let widths = natural.slice();
  if (widths.reduce((a, b) => a + b, 0) > avail) {
    // shrink the widest columns first, never under 6 (or their longest word)
    const floor = natural.map((nat, c) => Math.min(nat, Math.max(6, ...all.map((r) => Math.max(0, ...plain(r[c]).split(/\s+/).map(vlen))).map((x) => Math.min(x, 14)))));
    let over = widths.reduce((a, b) => a + b, 0) - avail;
    while (over > 0) {
      let k = -1;
      for (let c = 0; c < n; c++) if (widths[c] > floor[c] && (k < 0 || widths[c] > widths[k])) k = c;
      if (k < 0) break;
      widths[k] -= 1; over -= 1;
    }
  }
  const out = [];
  const renderRow = (r, header) => {
    const wrapped = r.map((cell, c) => wrapSegs(inline(cell, header ? ["bold", "accent"] : []), widths[c], "", "", color));
    const h = Math.max(...wrapped.map((w) => w.length));
    for (let l = 0; l < h; l++) {
      out.push("  " + wrapped.map((w, c) => { const t = w[l] ?? ""; return t + " ".repeat(Math.max(0, widths[c] - visible(t))); }).join(p(" │ ", ["grey"])).replace(/\s+$/, ""));
    }
  };
  renderRow(all[0], true);
  out.push("  " + p(widths.map((w) => "─".repeat(w)).join("─┼─"), ["grey"]));
  for (const r of all.slice(1)) renderRow(r, false);
  return out;
}
const plain = (s) => inline(s).map(([t]) => t).join("");
const visible = (s) => vlen(String(s).replace(/\x1b\[[0-9;]*m/g, ""));

const HEADING = { 1: ["bold", "head"], 2: ["bold", "accent"], 3: ["bold", "green"], 4: ["bold", "amber"], 5: ["bold"], 6: ["bold", "dim"] };

export function renderMarkdown(text, opts = {}) {
  const color = Boolean(opts.color);
  const width = Math.max(40, opts.width || 100);
  const p = paint(color);
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const out = [];
  const blank = () => { if (out.length && out[out.length - 1] !== "") out.push(""); };
  let i = 0;

  // front matter
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) {
      for (const l of lines.slice(1, end)) out.push(p(l, ["grey"]));
      out.push(p("─".repeat(Math.min(width, 40)), ["grey"]), "");
      i = end + 1;
    }
  }

  const para = [];
  const flushPara = () => {
    if (!para.length) return;
    out.push(...wrapSegs(inline(para.join(" ")), width, "", "", color));
    para.length = 0;
  };

  while (i < lines.length) {
    const line = lines[i];
    let m;
    // fenced code
    if ((m = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line))) {
      flushPara(); blank();
      const fence = m[2][0].repeat(m[2].length);
      const lang = m[3];
      const ind = m[1].length;
      const body = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`).test(lines[i])) { body.push(lines[i].slice(Math.min(ind, lines[i].search(/\S|$/)))); i += 1; }
      i += 1;
      out.push(p(`  ┌─${lang ? ` ${lang} ` : ""}${"─".repeat(Math.max(2, Math.min(width - 6, 60) - (lang ? lang.length + 2 : 0)))}`, ["grey"]));
      for (const b of body) for (const w of chunk(b.replace(/\t/g, "    "), width - 4)) out.push(p("  │ ", ["grey"]) + p(w, ["code"]));
      out.push(p(`  └${"─".repeat(Math.max(2, Math.min(width - 6, 60)))}`, ["grey"]), "");
      continue;
    }
    // blank
    if (!line.trim()) { flushPara(); blank(); i += 1; continue; }
    // heading
    if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      flushPara(); blank();
      const lvl = m[1].length;
      out.push(...wrapSegs(inline(m[2], HEADING[lvl]), width, lvl > 2 ? "" : "", "", color));
      if (lvl === 1) out.push(p("═".repeat(Math.min(width, Math.max(10, vlen(plain(m[2]))))), ["head"]));
      else if (lvl === 2) out.push(p("─".repeat(Math.min(width, Math.max(10, vlen(plain(m[2]))))), ["grey"]));
      i += 1; continue;
    }
    // setext heading
    if (para.length === 1 && /^\s{0,3}(=+|-+)\s*$/.test(line) && !/^\s*[-*+]\s/.test(line)) {
      const lvl = line.trim()[0] === "=" ? 1 : 2;
      const t = para.pop();
      blank();
      out.push(...wrapSegs(inline(t, HEADING[lvl]), width, "", "", color), p((lvl === 1 ? "═" : "─").repeat(Math.min(width, Math.max(10, vlen(plain(t))))), [lvl === 1 ? "head" : "grey"]));
      i += 1; continue;
    }
    // hr
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); blank(); out.push(p("─".repeat(Math.min(width, 60)), ["grey"]), ""); i += 1; continue; }
    // table
    if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1]) && splitRow(line).length >= 1) {
      flushPara(); blank();
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { rows.push(splitRow(lines[i])); i += 1; }
      out.push(...tableLines(head, rows, width, color), "");
      continue;
    }
    // block quote
    if (/^\s{0,3}>/.test(line)) {
      flushPara(); blank();
      const body = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { body.push(lines[i].replace(/^\s{0,3}>\s?/, "")); i += 1; }
      const inner = renderMarkdown(body.join("\n"), { color, width: width - 4 }).replace(/\n+$/, "").split("\n");
      for (const l of inner) out.push(p("  ▎ ", ["grey"]) + (l ? (color ? `\x1b[3m${l.replace(/\x1b\[0m/g, "\x1b[0m\x1b[3m")}\x1b[0m` : l) : ""));
      out.push("");
      continue;
    }
    // list item (nested by indentation; continuation lines belong to the item)
    if ((m = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line))) {
      flushPara();
      const ind = m[1].replace(/\t/g, "    ").length;
      const depth = Math.floor(ind / 2);
      let body = m[3];
      let marker = /^\d/.test(m[2]) ? p(m[2], ["accent"]) : p("•", ["accent"]);
      let mlen = /^\d/.test(m[2]) ? m[2].length : 1;
      const task = /^\[([ xX])\]\s+(.*)$/.exec(body);
      let st = [];
      if (task) { const done = task[1] !== " "; marker = p(done ? "☑" : "☐", [done ? "green" : "grey"]); mlen = 1; body = task[2]; st = done ? ["dim"] : []; }
      i += 1;
      while (i < lines.length && lines[i].trim() && !/^\s*([-*+]|\d{1,9}[.)])\s+/.test(lines[i]) && !/^\s{0,3}(#{1,6}\s|>|```|~~~)/.test(lines[i]) && /^\s+\S/.test(lines[i])) { body += " " + lines[i].trim(); i += 1; }
      const pad = "  ".repeat(depth) + "  ";
      const wrapped = wrapSegs(inline(body, st), width, pad + " ".repeat(mlen + 1), pad + " ".repeat(mlen + 1), color);
      wrapped[0] = pad + marker + " " + wrapped[0].slice(pad.length + mlen + 1);
      out.push(...wrapped);
      continue;
    }
    // indented code
    if (/^( {4}|\t)\S/.test(line) && !para.length) {
      blank();
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || !lines[i].trim())) { if (lines[i].trim()) out.push(p("  │ ", ["grey"]) + p(lines[i].replace(/^( {4}|\t)/, ""), ["code"])); i += 1; }
      out.push("");
      continue;
    }
    // paragraph text; a line that ends with two spaces / a backslash, or whose next line starts a `**Label:**` / `Label: value` line, keeps its line break
    if (para.length && (/( {2}|\\)$/.test(lines[i - 1] ?? "") || /^(\*\*|__)[^*_]+(\*\*|__)|^\p{L}[^:|]{0,24}:\s/u.test(line.trim()))) flushPara();
    para.push(line.trim().replace(/\\$/, ""));
    i += 1;
  }
  flushPara();
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

function chunk(s, n) {
  const chars = [...s];
  if (chars.length <= n) return [s];
  const res = [];
  for (let k = 0; k < chars.length; k += n) res.push(chars.slice(k, k + n).join(""));
  return res;
}

const USO = "uso: node md.mjs <archivo.md> [--color | --sin-color] [--ancho N] [--paginador <less>]";
const isOdd = (file) => /(^|[\\/])odd[\\/]tasks[\\/][^\\/]+\.md$/i.test(String(file));

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const args = argv.slice();
  const flag = (n) => { const k = args.indexOf(n); if (k < 0) return false; args.splice(k, 1); return true; };
  const sin = flag("--sin-color");
  const forzar = flag("--color");
  let pager = ""; // --paginador <ejecutable>: the output goes through that pager (less -R) started here, so no shell pipe (and no quoting) is needed
  const pi = args.indexOf("--paginador");
  if (pi >= 0) { pager = String(args[pi + 1] ?? ""); args.splice(pi, 2); }
  let width = 0;
  const wi = args.indexOf("--ancho");
  if (wi >= 0) { width = Number(args[wi + 1]) || 0; args.splice(wi, 2); }
  const rest = args.filter((a) => !a.startsWith("--"));
  if (rest.length !== 1 || args.some((a) => a.startsWith("--"))) { io.stderr.write(USO + "\n"); return 2; }
  const file = rest[0];
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { io.stderr.write(`No se puede leer ${file}: ${e.message}\n`); return 1; }
  // the width: --ancho, else the terminal's (stdout is a pipe into `less`, so stderr / stdin may be the tty), else COLUMNS, else 100
  const cols = width || io.stdout.columns || process.stderr.columns || process.stdin.columns || Number(process.env.COLUMNS) || 100;
  const w = Math.max(40, cols - 2);
  const color = !sin && (forzar || (io.stdout.isTTY && !process.env.NO_COLOR));
  if (isOdd(file)) {
    const ver = await import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../odd/ver.mjs")).href);
    return ver.main([file, ...(color ? ["--color"] : ["--sin-color"]), "--ancho", String(w)], io);
  }
  const rendered = renderMarkdown(text, { color, width: w });
  if (pager) return page(rendered, pager, io);
  io.stdout.write(rendered);
  return 0;
}

// The text through `pager -R` (stdout / stderr stay the terminal); resolves with its exit code. A pager that cannot start: the text is written plainly.
function page(rendered, pager, io) {
  return new Promise((resolve) => {
    const less = /(^|[\\/])more(\.com|\.exe)?$/i.test(pager) ? [] : ["-R"];
    const child = spawn(pager, less, { stdio: ["pipe", "inherit", "inherit"] });
    child.on("error", () => { io.stdout.write(rendered); resolve(0); });
    child.stdin.on("error", () => {}); // q before the end: EPIPE
    child.on("close", (code) => resolve(code ?? 0));
    child.stdin.end(rendered);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
