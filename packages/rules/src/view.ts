import { computeScores, computeTerritories, legalBreaksForPiece, legalWallsAt, reachablePaths } from "./board.ts";
import { BOARD_SIZE, type GameEvent, type GameView, type PlayerId, type PlayerView, type ScreenView, type State } from "./types.ts";

export function viewFor(state: State, viewer: "screen"): ScreenView;
export function viewFor(state: State, viewer: PlayerId): PlayerView;
export function viewFor(state: State, viewer: "screen" | PlayerId): GameView;
export function viewFor(state: State, viewer: "screen" | PlayerId): GameView {
  const { phase } = state;
  const territories = computeTerritories(state);
  const scores = computeScores(territories, state.players.length);
  const movable = phase.at === "move" ? state.pieces.filter(({ owner }) => owner === phase.turn) : [];
  const shared = {
    config: { ...state.config },
    boardSize: BOARD_SIZE,
    phase: phase.at === "over" ? { at: phase.at, winners: [...phase.winners] } : { ...phase },
    players: state.players.map(({ id, name, wallBreaks }) => ({
      id, name, wallBreaks, score: scores[id]!.score, largest: scores[id]!.largest,
    })),
    pieces: state.pieces.map(({ id, owner, r, c }) => ({ id, owner, r, c })),
    walls: state.walls.map(({ axis, r, c, owner }) => ({ axis, r, c, owner })),
    turnCount: state.turnCount,
    seq: state.seq,
    territories,
    legalMoves: movable
      .map(({ id }) => ({ piece: id, to: reachablePaths(state, id).map((path) => path.at(-1)!) }))
      .filter(({ to }) => to.length > 0),
    legalBreaks: movable.flatMap(({ id }) => legalBreaksForPiece(state, id)),
    legalWalls: phase.at === "wall" ? legalWallsAt(state, state.pieces[phase.piece]!) : [],
  };
  if (viewer === "screen") return { ...shared, viewer };
  const me = shared.players[viewer];
  if (!me) throw new RangeError(`Unknown player ${viewer}`);
  return { ...shared, viewer, me };
}

/** The one place to strip private events. The v1 rules define none. */
export const filterEvents = (events: GameEvent[], _viewer: "screen" | PlayerId): GameEvent[] => events;
