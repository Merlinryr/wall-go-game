import { CELLS, isHole, wallFromEdge, wallKey } from "./board.ts";
import { draw } from "./random.ts";
import { BOARD_SIZE, DIRS, RUNE_EFFECTS, type BlastLine, type Board, type Cell, type Doomed, type Rune, type RuneEffect, type State, type Wall } from "./types.ts";

const LAST = BOARD_SIZE - 1;
const MIDDLE = LAST / 2;

/** Half turn about the center. */
export const portalExit = ({ r, c }: Cell): Cell => ({ r: LAST - r, c: LAST - c });

/** Four interior squares with quarter-turn symmetry, so no seat starts closer. */
export function setUpRunes(state: State): Rune[] {
  const r = draw(state, MIDDLE);
  const c = draw(state, MIDDLE - 1);
  const squares = [{ r, c }, { r: c, c: LAST - r }, { r: LAST - r, c: LAST - c }, { r: LAST - c, c: r }];
  // Swap aims at one rival, so it is only for 2 players.
  const pool: RuneEffect[] = RUNE_EFFECTS.filter((effect) => effect !== "swap" || state.players.length === 2);
  return squares.map((square) => ({ ...square, effect: pool.splice(draw(state, pool.length) - 1, 1)[0]! }));
}

/** A square on the outermost ring that still has one. The center never falls. */
export function nextDoomed(state: State, on: number): Doomed | undefined {
  const ring = ({ r, c }: Cell) => Math.max(Math.abs(r - MIDDLE), Math.abs(c - MIDDLE));
  const left = CELLS.filter((cell) => ring(cell) > 0 && !isHole(state, cell));
  if (!left.length) return undefined;
  const outer = Math.max(...left.map(ring));
  const options = left.filter((cell) => ring(cell) === outer);
  return { ...options[draw(state, options.length) - 1]!, on };
}

/** Removes the walls between the squares of one row or column. */
export function blast(board: Board, at: Cell, line: BlastLine): Wall[] {
  const hit = (wall: Wall) => (line === "row" ? wall.axis === "v" && wall.r === at.r : wall.axis === "h" && wall.c === at.c);
  const removed = board.walls.filter(hit);
  board.walls = board.walls.filter((wall) => !hit(wall));
  return removed;
}

/** Turns the walls around an interior square by a quarter turn, clockwise. */
export function pivot(board: Board, at: Cell): { removed: Wall[]; added: Wall[] } {
  const sides = DIRS.map((dir) => wallFromEdge(at, dir)!);
  const around = sides.map((edge) => board.walls.find((wall) => wallKey(wall) === wallKey(edge)));
  const turned = sides.map((edge, i) => {
    const before = around[(i + DIRS.length - 1) % DIRS.length];
    return before && { ...edge, owner: before.owner };
  });
  const changed = (a: Wall | undefined, b: Wall | undefined) => a && (!b || a.owner !== b.owner);
  const removed = around.filter((wall, i) => changed(wall, turned[i])) as Wall[];
  const added = turned.filter((wall, i) => changed(wall, around[i])) as Wall[];
  board.walls = [...board.walls.filter((wall) => !sides.some((edge) => wallKey(edge) === wallKey(wall))), ...turned.filter((wall) => !!wall)];
  return { removed, added };
}
