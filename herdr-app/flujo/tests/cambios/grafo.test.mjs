// sq: the COMMITS graph is drawn from geometry (mods/es-inspector/cambios/grafo.js), one column per lane, continuous lines, centred dots.
import test from "node:test";
import assert from "node:assert/strict";
import { parseGraph } from "../../../mods/es-inspector/cambios/modelo.js";
import { rowGeometry, LANE_W, LINK_H, COMMIT_H } from "../../../mods/es-inspector/cambios/grafo.js";

const rows = [
  { type: "commit", cells: [{ col: 0, ch: "*" }] },
  { type: "link", cells: [{ col: 0, ch: "|" }, { col: 1, ch: "\\" }] },
  { type: "commit", cells: [{ col: 0, ch: "|" }, { col: 1, ch: "*" }] },
  { type: "link", cells: [{ col: 0, ch: "|" }, { col: 1, ch: "/" }] },
  { type: "commit", cells: [{ col: 0, ch: "*" }] },
];

test("a link row is LINK_H tall and a commit row COMMIT_H; the first node has no line above, the last none below", () => {
  assert.equal(rowGeometry(rows, 1, 2).h, LINK_H);
  assert.equal(LINK_H, LANE_W);
  assert.equal(rowGeometry(rows, 0, 2).h, COMMIT_H);
  const first = rowGeometry(rows, 0, 2).segs;
  assert.deepEqual(first.filter((s) => s.t === "v"), [{ t: "v", col: 0, y0: COMMIT_H / 2, y1: COMMIT_H }]);
  assert.deepEqual(rowGeometry(rows, 4, 2).segs.filter((s) => s.t === "v"), [{ t: "v", col: 0, y0: 0, y1: COMMIT_H / 2 }]);
});

test("a node in the middle of a lane has its line above and below, with the dot between", () => {
  const segs = rowGeometry(rows, 2, 2).segs;
  assert.deepEqual(segs.filter((s) => s.t === "v").map((s) => [s.col, s.y0, s.y1]), [[0, 0, COMMIT_H], [1, 0, COMMIT_H / 2], [1, COMMIT_H / 2, COMMIT_H]]);
  assert.deepEqual(segs.filter((s) => s.t === "dot"), [{ t: "dot", col: 1 }]);
});

test("merge strokes are one diagonal spanning the two lanes they join", () => {
  assert.deepEqual(rowGeometry(rows, 1, 2).segs.filter((s) => s.t === "d"), [{ t: "d", dir: "\\", col: 0 }]);
  assert.deepEqual(rowGeometry(rows, 3, 2).segs.filter((s) => s.t === "d"), [{ t: "d", dir: "/", col: 0 }]);
});

test("lanes beyond the drawn width are dropped, never wrapped", () => {
  assert.equal(rowGeometry(rows, 2, 1).segs.some((s) => s.col === 1 && s.t !== "d"), false);
});
