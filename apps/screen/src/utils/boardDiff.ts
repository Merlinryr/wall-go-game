import type { GameView, Piece, Wall } from "@wallgo/protocol";

export type BoardDelta = {
  turnChanged: boolean;
  gameOver: boolean;
  placed: Piece[];
  moved: Piece[];
  walled: Wall[];
  broken: Wall[];
};

const turnOf = ({ phase }: GameView) => (phase.at === "over" ? undefined : phase.turn);
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

/** Without an older view of the same game, nothing counts as new. */
export function diffViews(prev: GameView | undefined, next: GameView): BoardDelta {
  if (!prev || prev.seq > next.seq) return { turnChanged: false, gameOver: false, placed: [], moved: [], walled: [], broken: [] };
  return {
    turnChanged: turnOf(prev) !== turnOf(next),
    gameOver: prev.phase.at !== "over" && next.phase.at === "over",
    placed: next.pieces.slice(prev.pieces.length),
    moved: next.pieces.filter((piece, id) => prev.pieces[id] && !same(prev.pieces[id], piece)),
    walled: next.walls.filter((wall) => !prev.walls.some((old) => same(old, wall))),
    broken: prev.walls.filter((wall) => !next.walls.some((old) => same(old, wall))),
  };
}
