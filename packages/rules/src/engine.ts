import {
  CELLS, cellInBounds, computeScores, computeTerritories, hasLegalAction, hasWall, isSeparated, legalBreaksForPiece,
  legalWallsAt, pieceAt, reachablePaths, wallFromEdge, withoutWall,
} from "./board.ts";
import {
  DEFAULT_CONFIG, MAX_PLAYERS, MAX_TURN_SECONDS, MIN_PLAYERS, WALL_BREAK_MODES,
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
    ...(state.inactive && { inactive: [...state.inactive] }),
    fixed: [...state.fixed],
  };
}

export const piecesPerPlayer = (players: number): number => (players === 2 ? 4 : 2);

export function snakeDraftOrder(players: number): PlayerId[] {
  const forward = Array.from({ length: players }, (_, id) => id);
  return Array.from({ length: piecesPerPlayer(players) }, (_, round) => (round % 2 ? forward.toReversed() : forward)).flat();
}

export function configValid({ turnSeconds, wallBreak }: GameConfig): boolean {
  return (
    Number.isSafeInteger(turnSeconds) && turnSeconds >= 0 && turnSeconds <= MAX_TURN_SECONDS &&
    WALL_BREAK_MODES.includes(wallBreak)
  );
}

export function newGame(names: string[], seed: number, config: GameConfig = DEFAULT_CONFIG): State {
  const count = names.length;
  if (count < MIN_PLAYERS || count > MAX_PLAYERS) {
    throw new RangeError(`Expected ${MIN_PLAYERS} to ${MAX_PLAYERS} players, got ${count}`);
  }
  if (!configValid(config)) throw new RangeError("Invalid game config");
  const wallBreaks = config.wallBreak === "on" || (config.wallBreak === "auto" && count > 2) ? 1 : 0;
  return {
    config: { ...config },
    phase: { at: "place", turn: 0, step: 0, total: snakeDraftOrder(count).length },
    players: names.map((name, id) => ({ id, name, wallBreaks, score: 0, largest: 0 })),
    pieces: [],
    walls: [],
    turnCount: 0,
    seq: 0,
    rng: seed,
    fixed: [],
  };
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

function movePiece(state: State, player: PlayerId, piece: number, path: Cell[]): GameEvent[] {
  const { r, c } = state.pieces[piece]!;
  Object.assign(state.pieces[piece]!, path.at(-1));
  state.phase = { at: "wall", turn: player, piece, origin: { r, c } };
  return [{ type: "moved", player, piece, path }];
}

function placeWall(state: State, player: PlayerId, piece: number, dir: Dir): GameEvent[] {
  const wall: Wall = { ...wallFromEdge(state.pieces[piece]!, dir)!, owner: player };
  state.walls.push(wall);
  state.turnCount += 1;
  return [{ type: "walled", player, piece, wall: { ...wall } }, ...nextTurn(state, player + 1)];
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
      return commit(input, (state) => placePiece(state, phase, command));
    }
    case "move": {
      if (phase.at !== "move") return wrongPhase(phase);
      const { piece: id, to } = command;
      const piece = input.pieces[id];
      if (piece?.owner !== from) return refuse("notYourPiece", "This is not your piece");
      if (!cellInBounds(to)) return refuse("outOfBounds", "This cell is not on the board");
      const path = reachablePaths(input, id).find((cells) => cells.at(-1)!.r === to.r && cells.at(-1)!.c === to.c);
      if (path) return commit(input, (state) => movePiece(state, from, id, path));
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
    case "wall": {
      if (phase.at !== "wall") return wrongPhase(phase);
      const edge = wallFromEdge(input.pieces[phase.piece]!, command.dir);
      if (!edge) return refuse("borderEdge", "The outer border cannot change");
      if (hasWall(input, edge)) return refuse("wallExists", "There is already a wall on this side");
      return commit(input, (state) => placeWall(state, from, phase.piece, command.dir));
    }
    // Takes back the move only; a Wall Break stays spent. No event, so the server shows the result at once.
    case "undo": {
      if (phase.at !== "wall" || !phase.origin) return wrongPhase(phase);
      const { piece, origin } = phase;
      return commit(input, (state) => {
        Object.assign(state.pieces[piece]!, origin);
        state.phase = { at: "move", turn: from };
        return [];
      });
    }
  }
}

/** Plays the first legal default. A player whose only legal action is a Wall Break loses it and is skipped, so that a game always ends. */
export function expire(input: State): Step {
  const { phase } = input;
  switch (phase.at) {
    case "over": return { state: cloneState(input), events: [] };
    case "place": return commit(input, (state) => placePiece(state, phase, CELLS.find((cell) => !pieceAt(state, cell))!));
    case "move": return commit(input, (state) => {
      for (const { id, owner } of state.pieces) {
        const path = owner === phase.turn && reachablePaths(state, id)[0];
        if (path) return [...movePiece(state, phase.turn, id, path), ...placeWall(state, phase.turn, id, legalWallsAt(state, path.at(-1)!)[0]!)];
      }
      state.players[phase.turn]!.wallBreaks = 0;
      return [{ type: "skipped", player: phase.turn }, ...nextTurn(state, phase.turn + 1)];
    });
    case "wall": return commit(input, (state) =>
      placeWall(state, phase.turn, phase.piece, legalWallsAt(state, state.pieces[phase.piece]!)[0]!));
  }
}
