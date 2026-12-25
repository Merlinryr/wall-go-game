import {
  BOARD_SIZE, DIRS,
  type Board, type Cell, type Dir, type Edge, type LegalBreak, type Piece, type PlayerId, type Score, type TerritoryInfo,
} from "./types.ts";

type Position = Board & { players: { wallBreaks: number }[] };

const MAX_STEPS = 2;
const DELTA: Record<Dir, Cell> = { N: { r: -1, c: 0 }, E: { r: 0, c: 1 }, S: { r: 1, c: 0 }, W: { r: 0, c: -1 } };

export const CELLS: Cell[] = Array.from({ length: BOARD_SIZE ** 2 }, (_, i) => ({ r: Math.floor(i / BOARD_SIZE), c: i % BOARD_SIZE }));

export const cellIndex = ({ r, c }: Cell): number => r * BOARD_SIZE + c;

export const cellInBounds = ({ r, c }: Cell): boolean =>
  [r, c].every((n) => Number.isInteger(n) && n >= 0 && n < BOARD_SIZE);

export function neighbor({ r, c }: Cell, dir: Dir): Cell | undefined {
  const cell = { r: r + DELTA[dir].r, c: c + DELTA[dir].c };
  return cellInBounds(cell) ? cell : undefined;
}

/** `undefined` on the outer border. */
export function wallFromEdge({ r, c }: Cell, dir: Dir): Edge | undefined {
  if (!neighbor({ r, c }, dir)) return undefined;
  switch (dir) {
    case "N": return { axis: "h", r: r - 1, c };
    case "S": return { axis: "h", r, c };
    case "W": return { axis: "v", r, c: c - 1 };
    case "E": return { axis: "v", r, c };
  }
}

export const wallKey = (edge: Edge): number => (edge.axis === "h" ? 0 : BOARD_SIZE ** 2) + cellIndex(edge);

export const hasWall = (board: Board, edge: Edge): boolean => board.walls.some((wall) => wallKey(wall) === wallKey(edge));

export const pieceAt = (board: Board, { r, c }: Cell): Piece | undefined =>
  board.pieces.find((piece) => piece.r === r && piece.c === c);

/** For each cell index, its interior edges and the cell behind each one. */
export const LINKS = CELLS.map((cell) => DIRS.flatMap((dir) => {
  const to = neighbor(cell, dir);
  return to ? [{ to: cellIndex(to), wall: wallKey(wallFromEdge(cell, dir)!) }] : [];
}));

export function legalWallsAt(board: Board, cell: Cell): Dir[] {
  return DIRS.filter((dir) => {
    const edge = wallFromEdge(cell, dir);
    return edge && !hasWall(board, edge);
  });
}

const freeNeighbors = (board: Board, cell: Cell): Cell[] =>
  legalWallsAt(board, cell).map((dir) => neighbor(cell, dir)!).filter((to) => !pieceAt(board, to));

/** Shortest path to each legal landing cell, start cell included. */
export function reachablePaths(board: Board, pieceId: number): Cell[][] {
  const piece = board.pieces[pieceId];
  if (!piece) return [];
  const paths: Cell[][] = [[{ r: piece.r, c: piece.c }]];
  const seen = new Set([cellIndex(piece)]);
  for (const path of paths) {
    if (path.length > MAX_STEPS) continue;
    for (const cell of freeNeighbors(board, path.at(-1)!)) {
      if (seen.has(cellIndex(cell))) continue;
      seen.add(cellIndex(cell));
      paths.push([...path, cell]);
    }
  }
  // Staying needs an open neighbor, which is the same as one other reachable cell.
  // The filter states the wall rule. It never rejects today, because the edge a piece crossed is open.
  return paths.length > 1 ? paths.filter((path) => legalWallsAt(board, path.at(-1)!).length > 0) : [];
}

const hasLegalMove = (board: Board, player: PlayerId): boolean =>
  board.pieces.some((piece) => piece.owner === player && freeNeighbors(board, piece).length > 0);

export const withoutWall = <B extends Board>(board: B, edge: Edge): B =>
  ({ ...board, walls: board.walls.filter((wall) => wallKey(wall) !== wallKey(edge)) });

export function legalBreaksForPiece(state: Position, pieceId: number): LegalBreak[] {
  const piece = state.pieces[pieceId];
  if (!piece || !state.players[piece.owner]?.wallBreaks) return [];
  return DIRS.flatMap((dir) => {
    const edge = wallFromEdge(piece, dir);
    const wall = edge && state.walls.find((entry) => wallKey(entry) === wallKey(edge));
    return wall && hasLegalMove(withoutWall(state, wall), piece.owner) ? [{ piece: pieceId, dir, wall }] : [];
  });
}

export const hasLegalAction = (state: Position, player: PlayerId): boolean =>
  hasLegalMove(state, player) ||
  state.pieces.some((piece) => piece.owner === player && legalBreaksForPiece(state, piece.id).length > 0);

export function computeTerritories(board: Board): TerritoryInfo[] {
  const walled = new Set(board.walls.map(wallKey));
  const owners = new Map(board.pieces.map((piece) => [cellIndex(piece), piece.owner]));
  const seen = new Set<number>();
  const territories: TerritoryInfo[] = [];
  for (const start of CELLS.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const component = [start];
    for (const index of component) {
      for (const { to, wall } of LINKS[index]!) {
        if (walled.has(wall) || seen.has(to)) continue;
        seen.add(to);
        component.push(to);
      }
    }
    const [owner, ...rivals] = new Set(component.map((index) => owners.get(index)).filter((id) => id !== undefined));
    territories.push({
      cells: component.map((index) => ({ ...CELLS[index]! })),
      ...(owner !== undefined && !rivals.length && { owner }),
    });
  }
  return territories;
}

/** True when every piece stands in an owned territory. */
export function isSeparated(territories: TerritoryInfo[], pieces: Piece[]): boolean {
  const owned = new Set(territories.flatMap(({ owner, cells }) => (owner === undefined ? [] : cells.map(cellIndex))));
  return pieces.every((piece) => owned.has(cellIndex(piece)));
}

export function computeScores(territories: TerritoryInfo[], playerCount: number): Score[] {
  return Array.from({ length: playerCount }, (_, player) => {
    const sizes = territories.filter(({ owner }) => owner === player).map(({ cells }) => cells.length);
    return { player, score: sizes.reduce((sum, size) => sum + size, 0), largest: Math.max(0, ...sizes) };
  });
}
