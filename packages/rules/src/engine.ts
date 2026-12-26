import {
  CELLS, cellInBounds, computeScores, computeTerritories, hasLegalAction, hasWall, isSeparated, legalBreaksForPiece,
  legalPushes, legalWallsAt, pieceAt, powerPaths, reachablePaths, sameCell, wallFromEdge, withoutWall,
} from "./board.ts";
import { blast, nextDoomed, pivot, portalExit, setUpRunes } from "./modes.ts";
import {
  COLLAPSE_ROUNDS, DEFAULT_CONFIG, GAME_MODES, MAX_PLAYERS, MAX_TURN_SECONDS, MIN_PLAYERS, RUNE_ROUNDS, WALL_BREAK_MODES,
  type Cell, type Command, type Dir, type GameConfig, type GameEvent, type Phase, type PlayerId, type Refusal, type RuleErrorCode,
  type RuleErrorParams, type State, type Step, type Wall,
} from "./types.ts";

const refuse = (code: RuleErrorCode, refused: string, params?: RuleErrorParams): Refusal =>
  params ? { refused, code, params } : { refused, code };

const wrongPhase = ({ at }: Phase) => refuse("wrongPhase", `This action is not possible in the ${at} phase`, { phase: at });

function cloneState(state: State): State {
  return {
    ...state,
    config: { ...state.config },
    phase: state.phase.at === "over" ? { at: "over", winners: [...state.phase.winners] } : { ...state.phase },
    players: state.players.map((player) => ({ ...player })),
    pieces: state.pieces.map((piece) => ({ ...piece })),
    walls: state.walls.map((wall) => ({ ...wall })),
    runes: state.runes.map((rune) => ({ ...rune })),
    holes: state.holes.map((hole) => ({ ...hole })),
    ...(state.doomed && { doomed: { ...state.doomed } }),
    ...(state.inactive && { inactive: [...state.inactive] }),
    fixed: [...state.fixed],
  };
}

export const piecesPerPlayer = (players: number): number => (players === 2 ? 4 : 2);

export function snakeDraftOrder(players: number): PlayerId[] {
  const forward = Array.from({ length: players }, (_, id) => id);
  return Array.from({ length: piecesPerPlayer(players) }, (_, round) => (round % 2 ? forward.toReversed() : forward)).flat();
}

export function configValid({ turnSeconds, wallBreak, mode }: GameConfig): boolean {
  return (
    Number.isSafeInteger(turnSeconds) && turnSeconds >= 0 && turnSeconds <= MAX_TURN_SECONDS &&
    WALL_BREAK_MODES.includes(wallBreak) && GAME_MODES.includes(mode)
  );
}

export function newGame(names: string[], seed: number, config: GameConfig = DEFAULT_CONFIG): State {
  const count = names.length;
  if (count < MIN_PLAYERS || count > MAX_PLAYERS) {
    throw new RangeError(`Expected ${MIN_PLAYERS} to ${MAX_PLAYERS} players, got ${count}`);
  }
  if (!configValid(config)) throw new RangeError("Invalid game config");
  const wallBreaks = config.wallBreak === "on" || (config.wallBreak === "auto" && count > 2) ? 1 : 0;
  const state: State = {
    config: { ...config },
    phase: { at: "place", turn: 0, step: 0, total: snakeDraftOrder(count).length },
    players: names.map((name, id) => ({ id, name, wallBreaks, charge: config.mode === "powers" ? 1 : 0, score: 0, largest: 0 })),
    pieces: [],
    walls: [],
    runes: [],
    holes: [],
    turnCount: 0,
    seq: 0,
    rng: seed,
    fixed: [],
  };
  if (config.mode === "runes") state.runes = setUpRunes(state);
  if (config.mode === "collapse") state.doomed = nextDoomed(state, COLLAPSE_ROUNDS * count);
  return state;
}

/** Runs `change` on a copy, then updates `seq` and the live scores once. */
function commit(input: State, change: (state: State) => GameEvent[]): Step {
  const state = cloneState(input);
  const events = change(state);
  state.seq += 1;
  for (const { player, score, largest } of computeScores(computeTerritories(state), state.players.length)) {
    Object.assign(state.players[player]!, { score, largest });
  }
  return { state, events };
}

/** Ends the game, or gives the turn to the first player who can act, starting at `first`. */
function nextTurn(state: State, first: PlayerId): GameEvent[] {
  const count = state.players.length;
  const territories = computeTerritories(state);
  const order = state.players.map((_, offset) => (first + offset) % count);
  const next = order.findIndex((player) => hasLegalAction(state, player));
  if (next < 0 || isSeparated(territories, state.pieces)) {
    const scores = computeScores(territories, count);
    const [best] = scores.toSorted((a, b) => b.score - a.score || b.largest - a.largest);
    const winners = scores.filter(({ score, largest }) => score === best!.score && largest === best!.largest).map(({ player }) => player);
    state.phase = { at: "over", winners };
    return [{ type: "over", winners: [...winners], scores }];
  }
  state.phase = { at: "move", turn: order[next]! };
  return order.slice(0, next).map((player) => ({ type: "skipped", player }));
}

function placePiece(state: State, { turn, step, total }: Extract<Phase, { at: "place" }>, { r, c }: Cell): GameEvent[] {
  const piece = state.pieces.length;
  state.pieces.push({ id: piece, owner: turn, r, c });
  const placed: GameEvent = { type: "placed", player: turn, piece, cell: { r, c } };
  if (step + 1 === total) return [placed, ...nextTurn(state, 0)];
  state.phase = { at: "place", turn: snakeDraftOrder(state.players.length)[step + 1]!, step: step + 1, total };
  return [placed];
}

/** Opens the wall step. A piece with no open side ends the turn at once. */
function wallPhase(state: State, turn: PlayerId, piece: number, rest: { origin?: Cell; refund?: boolean; more?: boolean } = {}): GameEvent[] {
  if (!legalWallsAt(state, state.pieces[piece]!).length) return endTurn(state, turn);
  state.phase = { at: "wall", turn, piece, ...rest };
  return [];
}

/** Ends a completed turn: unused runes fade and the announced square falls. */
function endTurn(state: State, player: PlayerId): GameEvent[] {
  const events: GameEvent[] = [];
  const count = state.players.length;
  state.turnCount += 1;
  if (state.runes.length && state.turnCount >= RUNE_ROUNDS * count) {
    state.runes = [];
    events.push({ type: "faded", player });
  }
  const { doomed } = state;
  // A square with a piece on it waits.
  if (doomed && state.turnCount >= doomed.on && !pieceAt(state, doomed)) {
    const cell = { r: doomed.r, c: doomed.c };
    state.holes.push(cell);
    events.push({ type: "collapsed", player, cell: { ...cell } });
    state.doomed = nextDoomed(state, state.turnCount + COLLAPSE_ROUNDS * count);
  }
  return [...events, ...nextTurn(state, player + 1)];
}

function runRune(state: State, player: PlayerId, id: number, cell: Cell): GameEvent[] {
  const index = state.runes.findIndex((rune) => sameCell(rune, cell));
  const { effect } = state.runes.splice(index, 1)[0]!;
  const piece = state.pieces[id]!;
  const events: GameEvent[] = [{ type: "rune", player, piece: id, cell: { r: cell.r, c: cell.c }, effect }];
  switch (effect) {
    case "blast":
    case "swap":
      state.phase = { at: "rune", turn: player, piece: id, effect };
      return events;
    case "pivot": {
      const { removed, added } = pivot(state, piece);
      events.push(
        ...removed.map((wall): GameEvent => ({ type: "wallBroken", player, piece: id, wall })),
        ...added.map((wall): GameEvent => ({ type: "walled", player, piece: id, wall })),
      );
      break;
    }
    case "portal": {
      const exit = portalExit(piece);
      if (pieceAt(state, exit)) break;
      events.push({ type: "moved", player, piece: id, path: [{ r: piece.r, c: piece.c }, exit] });
      Object.assign(piece, exit);
      break;
    }
    case "spring": state.players[player]!.charge = 1; break;
    case "mason": return [...events, ...wallPhase(state, player, id, { more: true })];
  }
  return [...events, ...wallPhase(state, player, id)];
}

const edgeBetween = (a: Cell, b: Cell) => wallFromEdge(a, a.r === b.r ? (b.c > a.c ? "E" : "W") : b.r > a.r ? "S" : "N")!;

function movePiece(state: State, player: PlayerId, piece: number, path: Cell[], power = false): GameEvent[] {
  const { r, c } = state.pieces[piece]!;
  const events: GameEvent[] = [];
  if (power) {
    state.players[player]!.charge = 0;
    const jumped = path.slice(1).some((to, i) => hasWall(state, edgeBetween(path[i]!, to)));
    events.push({ type: "power", player, piece, power: jumped ? "jump" : "dash" });
  }
  const to = path.at(-1)!;
  Object.assign(state.pieces[piece]!, to);
  events.push({ type: "moved", player, piece, path });
  if (path.length > 1 && state.runes.some((rune) => sameCell(rune, to))) return [...events, ...runRune(state, player, piece, to)];
  return [...events, ...wallPhase(state, player, piece, { origin: { r, c }, ...(power && { refund: true }) })];
}

function placeWall(state: State, player: PlayerId, piece: number, dir: Dir, more = false): GameEvent[] {
  const wall: Wall = { ...wallFromEdge(state.pieces[piece]!, dir)!, owner: player };
  state.walls.push(wall);
  const walled: GameEvent = { type: "walled", player, piece, wall: { ...wall } };
  return [walled, ...(more ? wallPhase(state, player, piece) : endTurn(state, player))];
}

export function apply(input: State, from: PlayerId, command: Command): Step | Refusal {
  const { phase } = input;
  if (phase.at === "over") return refuse("gameOver", "The game is over");
  const player = input.players[from];
  if (!player) return refuse("unknownPlayer", "Unknown player");
  if (phase.turn !== from) return refuse("notYourTurn", `It is the turn of ${input.players[phase.turn]!.name}`, { turn: phase.turn });

  switch (command.type) {
    case "place": {
      if (phase.at !== "place") return wrongPhase(phase);
      if (!cellInBounds(command)) return refuse("outOfBounds", "This cell is not on the board");
      if (pieceAt(input, command)) return refuse("occupied", "This cell is occupied");
      if (input.runes.some((rune) => sameCell(rune, command))) return refuse("runeCell", "A piece cannot start on a rune");
      return commit(input, (state) => placePiece(state, phase, command));
    }
    case "move": {
      if (phase.at !== "move") return wrongPhase(phase);
      const { piece: id, to } = command;
      const piece = input.pieces[id];
      if (piece?.owner !== from) return refuse("notYourPiece", "This is not your piece");
      if (!cellInBounds(to)) return refuse("outOfBounds", "This cell is not on the board");
      const lands = (cells: Cell[]) => sameCell(cells.at(-1)!, to);
      const path = reachablePaths(input, id).find(lands);
      if (path) return commit(input, (state) => movePiece(state, from, id, path));
      const special = powerPaths(input, id).find(lands);
      if (special) return commit(input, (state) => movePiece(state, from, id, special, true));
      const blocker = pieceAt(input, to);
      if (blocker?.id === id) return refuse("cannotStay", "A piece can stay only next to an open and free cell");
      if (blocker) return refuse("occupied", "This cell is occupied");
      return refuse("unreachable", "This piece cannot reach that cell in 2 steps");
    }
    case "breakWall": {
      if (phase.at !== "move") return wrongPhase(phase);
      const { piece: id, dir } = command;
      const piece = input.pieces[id];
      if (piece?.owner !== from) return refuse("notYourPiece", "This is not your piece");
      if (!player.wallBreaks) return refuse("noWallBreaks", "You have no Wall Break left");
      const edge = wallFromEdge(piece, dir);
      if (!edge) return refuse("borderEdge", "The outer border cannot change");
      if (!hasWall(input, edge)) return refuse("noWallThere", "There is no wall on this side");
      const found = legalBreaksForPiece(input, id).find((entry) => entry.dir === dir);
      if (!found) return refuse("noMoveAfterBreak", "You must have a legal move after the Wall Break");
      return commit(input, (state) => {
        state.walls = withoutWall(state, edge).walls;
        state.players[from]!.wallBreaks -= 1;
        return [{ type: "wallBroken", player: from, piece: id, wall: { ...found.wall } }];
      });
    }
    case "push": {
      if (phase.at !== "move") return wrongPhase(phase);
      const { piece: id, dir } = command;
      if (input.pieces[id]?.owner !== from) return refuse("notYourPiece", "This is not your piece");
      if (input.config.mode !== "powers" || !player.charge) return refuse("noPower", "You have no power left");
      const found = legalPushes(input, id).find((entry) => entry.dir === dir);
      if (!found) return refuse("cannotPush", "You cannot push on this side");
      return commit(input, (state) => {
        const target = state.pieces[found.target]!;
        const path = [{ r: target.r, c: target.c }, found.to];
        Object.assign(target, found.to);
        state.players[from]!.charge = 0;
        return [{ type: "power", player: from, piece: id, power: "push" }, { type: "moved", player: from, piece: target.id, path }];
      });
    }
    case "blast": {
      if (phase.at !== "rune" || phase.effect !== "blast") return wrongPhase(phase);
      return commit(input, (state) => [
        ...blast(state, state.pieces[phase.piece]!, command.line)
          .map((wall): GameEvent => ({ type: "wallBroken", player: from, piece: phase.piece, wall })),
        ...wallPhase(state, from, phase.piece),
      ]);
    }
    case "swap": {
      if (phase.at !== "rune" || phase.effect !== "swap") return wrongPhase(phase);
      if (!input.pieces[command.target] || command.target === phase.piece) return refuse("notYourPiece", "Choose another piece");
      return commit(input, (state) => {
        const [mine, other] = [state.pieces[phase.piece]!, state.pieces[command.target]!];
        const a = { r: mine.r, c: mine.c };
        const b = { r: other.r, c: other.c };
        Object.assign(mine, b);
        Object.assign(other, a);
        return [
          { type: "moved", player: from, piece: mine.id, path: [a, b] },
          { type: "moved", player: from, piece: other.id, path: [b, a] },
          ...wallPhase(state, from, phase.piece),
        ];
      });
    }
    case "wall": {
      if (phase.at !== "wall") return wrongPhase(phase);
      const piece = input.pieces[phase.piece]!;
      const edge = wallFromEdge(piece, command.dir);
      if (!edge) return refuse("borderEdge", "The outer border cannot change");
      if (hasWall(input, edge)) return refuse("wallExists", "There is already a wall on this side");
      // A side that faces a hole is closed, like the border.
      if (!legalWallsAt(input, piece).includes(command.dir)) return refuse("borderEdge", "The outer border cannot change");
      return commit(input, (state) => placeWall(state, from, phase.piece, command.dir, phase.more));
    }
    // Takes back the move only; a Wall Break stays spent. No event, so the server shows the result at once.
    case "undo": {
      if (phase.at !== "wall" || !phase.origin) return wrongPhase(phase);
      const { piece, origin, refund } = phase;
      return commit(input, (state) => {
        Object.assign(state.pieces[piece]!, origin);
        if (refund) state.players[from]!.charge = 1;
        state.phase = { at: "move", turn: from };
        return [];
      });
    }
  }
}

/** Puts the walls of the current turn on the first open sides. A rune choice is passed. */
function autoWall(state: State, turn: PlayerId): GameEvent[] {
  const events = state.phase.at === "rune" ? wallPhase(state, turn, state.phase.piece) : [];
  const current = (): Phase => state.phase;
  for (let phase = current(); phase.at === "wall" && phase.turn === turn; phase = current()) {
    events.push(...placeWall(state, turn, phase.piece, legalWallsAt(state, state.pieces[phase.piece]!)[0]!, phase.more));
  }
  return events;
}

/** Plays the first legal default. A player with no normal move loses the Wall Break and the power, and is skipped, so that a game always ends. */
export function expire(input: State): Step {
  const { phase } = input;
  switch (phase.at) {
    case "over": return { state: cloneState(input), events: [] };
    case "place": return commit(input, (state) =>
      placePiece(state, phase, CELLS.find((cell) => !pieceAt(state, cell) && !state.runes.some((rune) => sameCell(rune, cell)))!));
    case "move": return commit(input, (state) => {
      for (const { id, owner } of state.pieces) {
        const path = owner === phase.turn && reachablePaths(state, id)[0];
        if (path) return [...movePiece(state, phase.turn, id, path), ...autoWall(state, phase.turn)];
      }
      Object.assign(state.players[phase.turn]!, { wallBreaks: 0, charge: 0 });
      return [{ type: "skipped", player: phase.turn }, ...nextTurn(state, phase.turn + 1)];
    });
    case "rune":
    case "wall": return commit(input, (state) => autoWall(state, phase.turn));
  }
}
