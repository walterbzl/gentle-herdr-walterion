// es-inspector/cambios/grafo.js: the geometry of the COMMITS graph (pure: no gpui, no I/O; tests: flujo/tests/cambios/grafo.test.mjs).
// `git log --graph` gives text rows (modelo.js parseGraph: { type: "commit" | "link", cells: [{ col, ch }] }). Text glyphs never join (a `|` and a `\` sit in
// different boxes, the dot floats beside the line), so the tab draws the graph instead: ONE column of LANE_W px per lane, a 2px vertical line through the centre of
// every lane a row keeps, the commit dot centred on its lane with the line entering above and leaving below it, and the merge / branch strokes (`\` `/`) as one
// continuous diagonal from the centre of a lane at the top of a link row to the centre of the next lane at its bottom. A link row is LINK_H = LANE_W tall, so a
// diagonal is exactly 45°; a commit row is COMMIT_H tall (the same as the text rows) with the dot at half the height.
//   rowGeometry(rows, i, width) -> { h, segs } for row i of the WHOLE list (the neighbours decide whether a node's line enters and leaves);
//   a seg is { t: "v", col, y0, y1 } | { t: "dot", col } | { t: "d", dir: "\\" | "/", col } (col = the LEFT lane of the two it joins).
// The lane colour belongs to the column (laneColor), so a lane keeps its colour from the first row to the last.

export const LANE_W = 14;
export const LINK_H = 14;
export const COMMIT_H = 36;
export const LINE_W = 2;
export const DOT = 8;

export const laneColor = (c, col) => [c.accent, c.info, c.ok, c.warn, c.err, c.muted][((col % 6) + 6) % 6];

const at = (row, ch, col) => row?.cells?.some((x) => x.ch === ch && x.col === col) ?? false;
const has = (row, col, chars) => chars.some((ch) => at(row, ch, col));

// A line leaves the bottom edge of `row` at the centre of lane `k` / enters the top edge of `row` at the centre of lane `k`.
export const exitsBottom = (row, k) => Boolean(row) && (has(row, k, ["|", "*"]) || at(row, "\\", k) || at(row, "/", k + 1));
export const entersTop = (row, k) => Boolean(row) && (has(row, k, ["|", "*"]) || at(row, "/", k) || at(row, "\\", k + 1));

export function rowGeometry(rows, i, width) {
  const row = rows[i];
  const commit = row.type !== "link";
  const h = commit ? COMMIT_H : LINK_H;
  const segs = [];
  for (const cell of row.cells) {
    const k = cell.col;
    if (cell.ch === "|") { if (k < width) segs.push({ t: "v", col: k, y0: 0, y1: h }); }
    else if (cell.ch === "*") {
      if (k >= width) continue;
      const up = exitsBottom(rows[i - 1], k);
      const down = entersTop(rows[i + 1], k);
      if (up) segs.push({ t: "v", col: k, y0: 0, y1: h / 2 });
      if (down) segs.push({ t: "v", col: k, y0: h / 2, y1: h });
      segs.push({ t: "dot", col: k });
    } else if ((cell.ch === "\\" || cell.ch === "/") && k >= 1 && k < width) segs.push({ t: "d", dir: cell.ch, col: k - 1 });
  }
  return { h, segs };
}
