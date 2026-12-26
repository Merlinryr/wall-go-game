import {
  BOARD_SIZE, DIRS,
  type Board, type Cell, type Dir, type Edge, type GameConfig, type LegalBreak, type LegalPush, type Piece, type PlayerId, type Score, type TerritoryInfo,
} from "./types.ts";

type Position = Board & { players: { wallBreaks: number; charge: number }[]; config: GameConfig };

const MAX_STEPS = 2;
const DASH_STEPS = 3;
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

export const sameCell = (a: Cell, b: Cell): boolean => a.r === b.r && a.c === b.c;
export const isHole = (board: Board, cell: Cell): boolean => !!board.holes?.some((hole) => sameCell(hole, cell));

/** Open sides: no wall, not the border, no hole behind. */
export function legalWallsAt(board: Board, cell: Cell): Dir[] {
  return DIRS.filter((dir) => {
    const edge = wallFromEdge(cell, dir);
    return edge && !hasWall(board, edge) && !isHole(board, neighbor(cell, dir)!);
  });
}

const freeNeighbors = (board: Board, cell: Cell): Cell[] =>
  legalWallsAt(board, cell).map((dir) => neighbor(cell, dir)!).filter((to) => !pieceAt(board, to));

/** Shortest path to each landing, start cell included. A path can cross `jumps` walls. */
function search(board: Board, pieceId: number, steps: number, jumps: number): Cell[][] {
  const piece = board.pieces[pieceId];
  if (!piece) return [];
  const queue = [{ path: [{ r: piece.r, c: piece.c }], left: jumps }];
  const seen = new Set([`${cellIndex(piece)}:${jumps}`]);
  for (const { path, left } of queue) {
    if (path.length > steps) continue;
    const from = path.at(-1)!;
    const open = legalWallsAt(board, from);
    for (const dir of DIRS) {
      const cell = neighbor(from, dir);
      if (!cell || isHole(board, cell) || pieceAt(board, cell)) continue;
      const rest = open.includes(dir) ? left : left - 1;
      const key = `${cellIndex(cell)}:${rest}`;
      if (rest < 0 || seen.has(key)) continue;
      seen.add(key);
      queue.push({ path: [...path, cell], left: rest });
    }
  }
  return queue.map(({ path }) => path);
}

export function reachablePaths(board: Board, pieceId: number): Cell[][] {
  const paths = search(board, pieceId, MAX_STEPS, 0);
  // Staying needs an open neighbor, which is the same as one other reachable cell.
  // The filter states the wall rule. It never rejects today, because the edge a piece crossed is open.
  return paths.length > 1 ? paths.filter((path) => legalWallsAt(board, path.at(-1)!).length > 0) : [];
}

/** Paths that a normal move cannot make: a jump over one wall, or (Powers mode) a 3-step dash. */
export function powerPaths(state: Position, pieceId: number): Cell[][] {
  const piece = state.pieces[pieceId];
  if (!piece || !state.players[piece.owner]?.charge) return [];
  const seen = new Set([piece, ...reachablePaths(state, pieceId).map((path) => path.at(-1)!)].map(cellIndex));
  const paths = [
    ...search(state, pieceId, MAX_STEPS, 1),
    ...(state.config.mode === "powers" ? search(state, pieceId, DASH_STEPS, 0) : []),
  ];
  return paths.filter((path) => {
    const to = path.at(-1)!;
    if (seen.has(cellIndex(to)) || !legalWallsAt(state, to).length) return false;
    seen.add(cellIndex(to));
    return true;
  });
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

/** Powers mode: push an adjacent piece one square away. A move must still be possible after it. */
export function legalPushes(state: Position, pieceId: number): LegalPush[] {
  const piece = state.pieces[pieceId];
  if (!piece || state.config.mode !== "powers" || !state.players[piece.owner]?.charge) return [];
  return legalWallsAt(state, piece).flatMap((dir) => {
    const target = pieceAt(state, neighbor(piece, dir)!);
    if (!target || !legalWallsAt(state, target).includes(dir)) return [];
    const to = neighbor(target, dir)!;
    if (pieceAt(state, to)) return [];
    const after = { ...state, pieces: state.pieces.map((entry) => (entry.id === target.id ? { ...entry, ...to } : entry)) };
    return hasLegalMove(after, piece.owner) ? [{ piece: pieceId, dir, target: target.id, to }] : [];
  });
}

export const hasLegalAction = (state: Position, player: PlayerId): boolean =>
  hasLegalMove(state, player) ||
  state.pieces.some((piece) => piece.owner === player &&
    (legalBreaksForPiece(state, piece.id).length > 0 || powerPaths(state, piece.id).length > 0 || legalPushes(state, piece.id).length > 0));

export function computeTerritories(board: Board): TerritoryInfo[] {
  const walled = new Set(board.walls.map(wallKey));
  const owners = new Map(board.pieces.map((piece) => [cellIndex(piece), piece.owner]));
  const seen = new Set<number>(board.holes?.map(cellIndex));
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
