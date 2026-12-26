import { cellIndex, CELLS, legalWallsAt, LINKS, pieceAt, sameCell, wallFromEdge, wallKey, withoutWall } from "./board.ts";
import { apply, newGame } from "./engine.ts";
import { blast } from "./modes.ts";
import { createRng, type Rng } from "./random.ts";
import {
  BLAST_LINES, DEFAULT_CONFIG, DIRS,
  type Board, type BotKind, type Cell, type Command, type Dir, type GameConfig, type PlayerId, type PlayerView, type State,
} from "./types.ts";
import { viewFor } from "./view.ts";

export type GameStats = {
  players: number;
  turns: number;
  winners: PlayerId[];
  walls: number;
  breaks: number;
  skips: number;
  runes: number;
  powers: number;
  holes: number;
  /** Best score minus worst score. */
  spread: number;
};

const RANDOM_BREAK_CHANCE = 0.1;
/** Value that a Wall Break must add before a bot uses it. */
const BREAK_GAIN = 4;
const SIDE_BONUS = 1;
/** Effects are secret, so a bot only likes to try a rune. */
const RUNE_BONUS = 2;
const FREE = -1;
const CONTESTED = -2;

/** Cells that each player reaches before every rival. A sealed territory counts in full. */
function reachAreas(board: Board, playerCount: number): number[] {
  const walled = new Uint8Array(2 * CELLS.length);
  for (const wall of board.walls) walled[wallKey(wall)] = 1;
  const owner = new Int8Array(CELLS.length).fill(FREE);
  for (const hole of board.holes ?? []) owner[cellIndex(hole)] = CONTESTED;
  const distance = new Int8Array(CELLS.length);
  const queue = board.pieces.map((piece) => {
    owner[cellIndex(piece)] = piece.owner;
    return cellIndex(piece);
  });
  for (const from of queue) {
    for (const { to, wall } of LINKS[from]!) {
      if (walled[wall]) continue;
      if (owner[to] === FREE) {
        owner[to] = owner[from]!;
        distance[to] = distance[from]! + 1;
        queue.push(to);
      } else if (distance[to] === distance[from]! + 1 && owner[to] !== owner[from]) {
        owner[to] = CONTESTED;
      }
    }
  }
  const areas = Array<number>(playerCount).fill(0);
  for (const id of owner) if (id >= 0) areas[id]! += 1;
  return areas;
}

type Evaluate = (board: Board, me: PlayerId, playerCount: number) => number;

const EVALUATE: Record<BotKind, Evaluate> = {
  random: () => 0,
  greedy: (board, me, playerCount) => reachAreas(board, playerCount)[me]!,
  blocker: (board, me, playerCount) => {
    const rivalArea = reachAreas(board, playerCount).reduce((sum, area, id) => sum + (id === me ? 0 : area), 0);
    const closedSides = board.pieces.reduce((sum, piece) =>
      sum + (piece.owner === me ? 0 : DIRS.length - legalWallsAt(board, piece).length), 0);
    return closedSides * SIDE_BONUS - rivalArea;
  },
};

/** Best option, with an even draw between equal ones. */
function pick<T>(options: T[], value: (option: T) => number, rng: Rng): T | undefined {
  const values = options.map(value);
  const top = Math.max(...values);
  const best = options.filter((_, i) => values[i] === top);
  return best[Math.floor(rng() * best.length)];
}

const withPiece = (board: Board, id: number, owner: PlayerId, { r, c }: Cell): Board =>
  ({ walls: board.walls, holes: board.holes, pieces: [...board.pieces.filter((piece) => piece.id !== id), { id, owner, r, c }] });

const withWall = (board: Board, owner: PlayerId, cell: Cell, dir: Dir): Board =>
  ({ pieces: board.pieces, holes: board.holes, walls: [...board.walls, { ...wallFromEdge(cell, dir)!, owner }] });

/** Reads only `PlayerView`, so bots know what a player knows. */
export function chooseBotCommand(view: PlayerView, rng: Rng, kind: BotKind = "random"): Command | null {
  const { phase, viewer: me } = view;
  if (phase.at === "over" || phase.turn !== me) return null;
  const value = (board: Board) => EVALUATE[kind](board, me, view.players.length);

  switch (phase.at) {
    case "place": {
      const free = CELLS.filter((cell) => !pieceAt(view, cell) && !view.runes.some((rune) => sameCell(rune, cell)));
      const cell = pick(free, (to) => value(withPiece(view, view.pieces.length, me, to)), rng)!;
      return { type: "place", ...cell };
    }
    case "move": {
      const broken = pick(view.legalBreaks, ({ wall }) => value(withoutWall<Board>(view, wall)), rng);
      if (broken) {
        const useful = kind === "random"
          ? rng() < RANDOM_BREAK_CHANCE
          : value(withoutWall<Board>(view, broken.wall)) - value(view) >= BREAK_GAIN;
        if (useful || !view.legalMoves.length && !view.legalPowers.length) return { type: "breakWall", piece: broken.piece, dir: broken.dir };
      }
      const after = ({ piece, to }: { piece: number; to: Cell }) => {
        const moved = withPiece(view, piece, me, to);
        const rune = kind !== "random" && view.runes.some((entry) => sameCell(entry, to)) ? RUNE_BONUS : 0;
        const walls = legalWallsAt(moved, to).map((dir) => value(withWall(moved, me, to, dir)));
        return rune + (walls.length ? Math.max(...walls) : value(moved));
      };
      const flat = (list: PlayerView["legalMoves"]) => list.flatMap(({ piece, to }) => to.map((cell) => ({ piece, to: cell })));
      const move = pick(flat(view.legalMoves), after, rng);
      const worth = (gain: () => number) => (kind === "random" ? rng() < RANDOM_BREAK_CHANCE : gain() >= BREAK_GAIN);
      const special = pick(flat(view.legalPowers), after, rng);
      if (special && (!move || worth(() => after(special) - after(move)))) return { type: "move", ...special };
      const pushed = ({ target, to }: PlayerView["legalPushes"][number]) => value(withPiece(view, target, view.pieces[target]!.owner, to));
      const push = pick(view.legalPushes, pushed, rng);
      if (push && (!move || worth(() => pushed(push) - value(view)))) return { type: "push", piece: push.piece, dir: push.dir };
      return { type: "move", ...move! };
    }
    case "rune": {
      const at = view.pieces[phase.piece]!;
      if (phase.effect === "blast") {
        const line = pick([...BLAST_LINES], (entry) => {
          const copy = { ...view };
          blast(copy, at, entry);
          return value(copy);
        }, rng)!;
        return { type: "blast", line };
      }
      const others = view.pieces.filter(({ id }) => id !== phase.piece);
      const target = pick(others, (other) => value(withPiece(withPiece(view, at.id, me, other), other.id, other.owner, at)), rng)!;
      return { type: "swap", target: target.id };
    }
    case "wall": {
      const cell = view.pieces[phase.piece]!;
      return { type: "wall", dir: pick(view.legalWalls, (dir) => value(withWall(view, me, cell, dir)), rng)! };
    }
  }
}

/** Plays for an absent player. Uses a Wall Break only when it is the only legal action. */
export const chooseIdleCommand = (view: PlayerView, rng: Rng): Command | null =>
  chooseBotCommand(view.legalMoves.length ? { ...view, legalBreaks: [], legalPowers: [], legalPushes: [] } : view, rng, "random");

export function playBotGame(
  names: string[],
  seed: number,
  kinds: BotKind[] = names.map(() => "random"),
  config: GameConfig = DEFAULT_CONFIG,
): { state: State; stats: GameStats } {
  const rng = createRng(seed);
  let state = newGame(names, seed, config);
  let breaks = 0;
  let skips = 0;
  let runes = 0;
  let powers = 0;

  while (state.phase.at !== "over") {
    const { turn } = state.phase;
    const step = apply(state, turn, chooseBotCommand(viewFor(state, turn), rng, kinds[turn])!);
    if ("refused" in step) throw new Error(step.refused);
    state = step.state;
    for (const { type } of step.events) {
      if (type === "wallBroken") breaks += 1;
      if (type === "skipped") skips += 1;
      if (type === "rune") runes += 1;
      if (type === "power") powers += 1;
    }
  }

  const scores = state.players.map(({ score }) => score);
  return {
    state,
    stats: {
      players: state.players.length,
      turns: state.turnCount,
      winners: [...state.phase.winners],
      walls: state.walls.length,
      breaks,
      skips,
      runes,
      powers,
      holes: state.holes.length,
      spread: Math.max(...scores) - Math.min(...scores),
    },
  };
}
