import assert from "node:assert/strict";
import { test } from "node:test";
import { boardCells, DIRS, edgeToward, wallLabel } from "./index.ts";

test("edgeToward names the four walls around a cell", () => {
  assert.deepEqual(DIRS.map((dir) => wallLabel(edgeToward({ r: 3, c: 3 }, dir))), ["D3|D4", "D4|E4", "D4|D5", "C4|D4"]);
});

test("boardCells puts pieces and owners on their cells, and hides owners during the draft", () => {
  const board = {
    boardSize: 7,
    pieces: [{ id: 0, owner: 1, r: 1, c: 2 }],
    territories: [{ owner: 1, cells: [{ r: 1, c: 2 }, { r: 1, c: 3 }] }, { cells: [{ r: 0, c: 0 }] }],
  };
  const cells = boardCells({ ...board, phase: { at: "move", turn: 1 } });
  assert.equal(cells.length, 49);
  assert.deepEqual(cells[9], { r: 1, c: 2, piece: board.pieces[0], owner: 1 });
  assert.deepEqual(cells.flatMap(({ owner }, i) => (owner === undefined ? [] : [i])), [9, 10]);
  const draft = boardCells({ ...board, phase: { at: "place", turn: 1, step: 1, total: 8 } });
  assert.ok(draft.every(({ owner }) => owner === undefined));
  assert.equal(draft[9]?.piece?.id, 0);
});
