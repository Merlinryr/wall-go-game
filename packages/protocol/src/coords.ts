import type { Cell, Dir, Edge, GameView, Piece, PlayerId } from "@wallgo/rules";

/** `(r 4, c 2)` is `C5`. */
export const cellLabel = ({ r, c }: Cell): string => `${String.fromCharCode(65 + c)}${r + 1}`;

/** Names a wall by the two cells that it separates. */
export const wallLabel = ({ axis, r, c }: Edge): string =>
  `${cellLabel({ r, c })}|${cellLabel(axis === "h" ? { r: r + 1, c } : { r, c: c + 1 })}`;

/** The edge on the `dir` side of a cell. */
export const edgeToward = ({ r, c }: Cell, dir: Dir): Edge => {
  if (dir === "N") return { axis: "h", r: r - 1, c };
  if (dir === "S") return { axis: "h", r, c };
  return { axis: "v", r, c: dir === "E" ? c : c - 1 };
};

export type BoardCell = Cell & { piece?: Piece; owner?: PlayerId; mark?: "rune" | "hole" | "doomed" };

/** All cells in reading order for a 2D board. During the draft no cell has an owner, because one piece owns the full board. */
export function boardCells({ boardSize, phase, pieces, territories, runes, holes, doomed }:
  Pick<GameView, "boardSize" | "phase" | "pieces" | "territories"> & Partial<Pick<GameView, "runes" | "holes" | "doomed">>): BoardCell[] {
  const key = ({ r, c }: Cell) => r * boardSize + c;
  const owners = new Map(phase.at === "place" ? [] : territories.flatMap(({ owner, cells }) => cells.map((cell) => [key(cell), owner] as const)));
  const occupied = new Map(pieces.map((piece) => [key(piece), piece]));
  const marks = new Map([
    ...(doomed ? [[key(doomed), "doomed"] as const] : []),
    ...(runes ?? []).map((cell) => [key(cell), "rune"] as const),
    ...(holes ?? []).map((cell) => [key(cell), "hole"] as const),
  ]);
  return Array.from({ length: boardSize ** 2 }, (_, i) => ({
    r: Math.floor(i / boardSize), c: i % boardSize, piece: occupied.get(i), owner: owners.get(i), ...(marks.has(i) && { mark: marks.get(i) }),
  }));
}
