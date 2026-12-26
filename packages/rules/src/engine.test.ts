import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apply, BOARD_SIZE, BOT_KINDS, CELLS, cellName, chooseBotCommand, chooseIdleCommand, computeScores, computeTerritories, configValid,
  createRng, DEFAULT_CONFIG, DIRS, expire, filterEvents, hasLegalAction, isSeparated, legalBreaksForPiece, legalWallsAt, newGame,
  parseCell, parseRuleCommand, piecesPerPlayer, playBotGame, reachablePaths, snakeDraftOrder, viewFor, wallFromEdge, wallKey,
  type Command, type Phase, type PlayerId, type RuleErrorCode, type State, type Wall,
} from "./index.ts";

const NAMES = ["Ana", "Ben", "Chloe", "Dan"];

const command = (text: string): Command => {
  const [verb = "", ...args] = text.split(" ");
  return parseRuleCommand(verb, args);
};

function play(state: State, from: PlayerId, text: string) {
  const step = apply(state, from, command(text));
  assert.ok("state" in step, "refused" in step ? `${text}: ${step.refused}` : "");
  assert.equal(step.state.seq, state.seq + 1);
  return step;
}

function refused(state: State, from: PlayerId, text: string, code: RuleErrorCode) {
  const step = apply(state, from, command(text));
  assert.equal("refused" in step ? step.code : "accepted", code, text);
}

/** `walls` entries are "<cell> <side>". `pieces` holds the cells of each player. */
function position(pieces: string[][], walls: string[], phase: Phase = { at: "move", turn: 0 }, breaks = 0): State {
  const state = newGame(NAMES.slice(0, pieces.length), 1);
  for (const player of state.players) player.wallBreaks = breaks;
  return {
    ...state,
    phase,
    pieces: pieces.flatMap((cells, owner) => cells.map((cell) => ({ owner, ...parseCell(cell) }))).map((piece, id) => ({ id, ...piece })),
    walls: walls.map((text): Wall => {
      const { dir } = command(`break 0 ${text.split(" ")[1]}`) as Extract<Command, { type: "breakWall" }>;
      return { ...wallFromEdge(parseCell(text.split(" ")[0]), dir)!, owner: 0 };
    }),
  };
}

const row = (r: number, side: string) => [..."abcdefg"].map((c) => `${c}${r} ${side}`);
const landings = (state: State, piece: number) => reachablePaths(state, piece).map((path) => cellName(path.at(-1)!)).sort();
const scoresOf = (state: State) => computeScores(computeTerritories(state), state.players.length).map(({ score, largest }) => [score, largest]);

test("configValid accepts legal configs and rejects invalid ones", () => {
  assert.equal(configValid(DEFAULT_CONFIG), true);
  assert.equal(configValid({ turnSeconds: 180, wallBreak: "on", mode: "runes" }), true);
  for (const turnSeconds of [-1, 181, 1.5, NaN]) assert.equal(configValid({ turnSeconds, wallBreak: "off", mode: "classic" }), false);
  assert.equal(configValid({ turnSeconds: 0, wallBreak: "maybe" as "on", mode: "classic" }), false);
  assert.throws(() => newGame(["Ana"], 1), /2 to 4/);
  assert.throws(() => newGame([...NAMES, "Eve"], 1), /2 to 4/);
  assert.throws(() => newGame(NAMES, 1, { turnSeconds: -1, wallBreak: "off", mode: "classic" }), /config/);
});

test("setup gives pieces, snake order and Wall Breaks for each player count", () => {
  assert.deepEqual([2, 3, 4].map(piecesPerPlayer), [4, 2, 2]);
  assert.deepEqual(snakeDraftOrder(2), [0, 1, 1, 0, 0, 1, 1, 0]);
  assert.deepEqual(snakeDraftOrder(3), [0, 1, 2, 2, 1, 0]);
  assert.deepEqual(snakeDraftOrder(4), [0, 1, 2, 3, 3, 2, 1, 0]);
  const breaks = { off: [0, 0, 0], auto: [0, 1, 1], on: [1, 1, 1] } as const;
  for (const [wallBreak, expected] of Object.entries(breaks)) {
    const config = { turnSeconds: 0, wallBreak: wallBreak as keyof typeof breaks, mode: "classic" as const };
    assert.deepEqual([2, 3, 4].map((count) => newGame(NAMES.slice(0, count), 1, config).players[0]!.wallBreaks), expected);
  }
});

test("placement follows the snake draft and player 0 moves first", () => {
  for (const count of [2, 3, 4]) {
    let state = newGame(NAMES.slice(0, count), 1);
    const order = snakeDraftOrder(count);
    order.forEach((turn, step) => {
      assert.deepEqual(state.phase, { at: "place", turn, step, total: order.length });
      const cell = cellName(CELLS[step * 5]!);
      refused(state, (turn + 1) % count, `place ${cell}`, "notYourTurn");
      refused(state, turn, "move 0 a1", "wrongPhase");
      if (step) refused(state, turn, "place a1", "occupied");
      state = play(state, turn, `place ${cell}`).state;
    });
    assert.deepEqual(state.phase, { at: "move", turn: 0 });
    assert.deepEqual(state.pieces.map(({ owner }) => owner), order);
    assert.deepEqual(state.pieces.map(({ id }) => id), order.map((_, id) => id));
  }
  const step = apply(newGame(["Ana", "Ben"], 1), 0, { type: "place", r: 7, c: 0 });
  assert.ok("refused" in step && step.code === "outOfBounds");
});

test("each interior edge has one canonical wall", () => {
  const keys = new Set(CELLS.flatMap((cell) => DIRS.flatMap((dir) => {
    const edge = wallFromEdge(cell, dir);
    return edge ? [wallKey(edge)] : [];
  })));
  assert.equal(keys.size, 84);
  assert.deepEqual(wallFromEdge(parseCell("c5"), "N"), { axis: "h", r: 3, c: 2 });
  assert.deepEqual(wallFromEdge(parseCell("c5"), "S"), wallFromEdge(parseCell("c6"), "N"));
  assert.deepEqual(wallFromEdge(parseCell("c5"), "E"), wallFromEdge(parseCell("d5"), "W"));
  assert.equal(wallFromEdge(parseCell("a1"), "N"), undefined);
  assert.equal(wallFromEdge(parseCell("g7"), "E"), undefined);
});

test("a piece moves 0, 1 or 2 steps, straight or around a corner", () => {
  const open = position([["d4"], ["a1"]], []);
  assert.deepEqual(landings(open, 0), ["B4", "C3", "C4", "C5", "D2", "D3", "D4", "D5", "D6", "E3", "E4", "E5", "F4"]);
  for (const [cell, length] of [["d4", 1], ["d5", 2], ["d6", 3], ["e5", 3]] as const) {
    const { events, state } = play(open, 0, `move 0 ${cell}`);
    const [moved] = events;
    assert.ok(moved?.type === "moved");
    assert.equal(moved.path.length, length);
    assert.deepEqual([moved.path[0], moved.path.at(-1)], [parseCell("d4"), parseCell(cell)]);
    assert.deepEqual(state.phase, { at: "wall", turn: 0, piece: 0, origin: parseCell("d4") });
    const undone = play(state, 0, "undo").state;
    assert.deepEqual([undone.phase, undone.pieces], [open.phase, open.pieces]);
    refused(state, 1, "undo", "notYourTurn");
  }
  refused(open, 0, "undo", "wrongPhase");
  refused(open, 0, "move 0 d7", "unreachable");
  refused(open, 0, "move 0 f5", "unreachable");
  refused(open, 0, "move 1 a2", "notYourPiece");
  refused(open, 0, "move 9 a2", "notYourPiece");
  refused(open, 0, "wall n", "wrongPhase");
  refused(open, 1, "move 1 a2", "notYourTurn");
  const outside = apply(open, 0, { type: "move", piece: 0, to: { r: -1, c: 0 } });
  assert.ok("refused" in outside && outside.code === "outOfBounds");
});

test("walls and pieces of any owner block the path", () => {
  // North: own piece. East: rival. South: wall. Only C4 and what lies behind it stays open.
  const state = position([["d4", "d3"], ["e4"]], ["d4 s"]);
  assert.deepEqual(landings(state, 0), ["B4", "C3", "C4", "C5", "D4"]);
  refused(state, 0, "move 0 d3", "occupied");
  refused(state, 0, "move 0 d2", "unreachable");
  refused(state, 0, "move 0 f4", "unreachable");
  refused(state, 0, "move 0 d5", "unreachable");
  const detour = position([["d4"], ["a1"]], ["d4 e"]);
  refused(detour, 0, "move 0 e4", "unreachable");
  play(detour, 0, "move 0 e5");
});

test("a piece cannot stay when every open side is occupied", () => {
  const state = position([["a1", "g7"], ["b1"]], ["a1 s"]);
  assert.deepEqual(landings(state, 0), []);
  refused(state, 0, "move 0 a1", "cannotStay");
  play(state, 0, "move 1 g7");
});

test("the wall is mandatory and refuses the border and walled edges", () => {
  const start = position([["a2"], ["d4"]], ["a1 s"]);
  const { state } = play(start, 0, "move 0 a2");
  refused(state, 0, "wall w", "borderEdge");
  refused(state, 0, "wall n", "wallExists");
  refused(state, 0, "move 0 a3", "wrongPhase");
  refused(state, 0, "break 0 n", "wrongPhase");
  assert.deepEqual(viewFor(state, "screen").legalWalls, ["E", "S"]);
  const done = play(state, 0, "wall e");
  assert.deepEqual(done.events, [{ type: "walled", player: 0, piece: 0, wall: { axis: "v", r: 1, c: 0, owner: 0 } }]);
  assert.deepEqual(done.state.phase, { at: "move", turn: 1 });
  assert.equal(done.state.turnCount, 1);
  // The cell on the other side can be occupied.
  play(play(position([["d4"], ["d5"]], []), 0, "move 0 d4").state, 0, "wall s");
});

test("every legal landing cell leaves room for a wall", () => {
  const rng = createRng(3);
  for (let game = 0; game < 30; game++) {
    let state = newGame(NAMES.slice(0, 2 + (game % 3)), game);
    while (state.phase.at !== "over") {
      const { turn } = state.phase;
      for (const { id } of state.pieces) {
        for (const path of reachablePaths(state, id)) assert.ok(legalWallsAt(state, path.at(-1)!).length > 0);
      }
      const step = apply(state, turn, chooseBotCommand(viewFor(state, turn), rng)!);
      assert.ok("state" in step);
      state = step.state;
    }
  }
});

test("Wall Break destroys any wall once and the player must still move", () => {
  const state = position([["d4"], ["a1"], ["g7"]], ["d4 n", "d4 e"], undefined, 1);
  state.walls[0]!.owner = 2;
  const { state: broken, events } = play(state, 0, "break 0 n");
  assert.deepEqual(events, [{ type: "wallBroken", player: 0, piece: 0, wall: { axis: "h", r: 2, c: 3, owner: 2 } }]);
  assert.deepEqual(broken.phase, { at: "move", turn: 0 });
  assert.deepEqual(broken.players.map(({ wallBreaks }) => wallBreaks), [0, 1, 1]);
  assert.equal(broken.walls.length, 1);
  refused(broken, 0, "break 0 e", "noWallBreaks");
  play(broken, 0, "move 0 d3");
});

test("Wall Break refuses bad targets and a break that leaves no legal move", () => {
  const state = position([["a1"], ["b1"], ["a2"]], ["a1 e"], undefined, 1);
  refused(state, 0, "break 0 n", "borderEdge");
  refused(state, 0, "break 0 s", "noWallThere");
  refused(state, 0, "break 1 w", "notYourPiece");
  refused(state, 0, "break 0 e", "noMoveAfterBreak");
  assert.deepEqual(legalBreaksForPiece(state, 0), []);
  assert.equal(hasLegalAction(state, 0), false);
  refused({ ...state, players: state.players.map((player) => ({ ...player, wallBreaks: 0 })) }, 0, "break 0 e", "noWallBreaks");
});

test("a boxed-in player is skipped, but not if a Wall Break can free them", () => {
  const walls = ["a1 e", "a1 s"];
  const boxed = position([["d4"], ["a1"], ["g7"]], walls, { at: "wall", turn: 0, piece: 0 });
  const skip = play(boxed, 0, "wall n");
  assert.deepEqual(skip.events.map(({ type }) => type), ["walled", "skipped"]);
  assert.deepEqual(skip.events[1], { type: "skipped", player: 1 });
  assert.deepEqual(skip.state.phase, { at: "move", turn: 2 });

  const saved = play(position([["d4"], ["a1"], ["g7"]], walls, { at: "wall", turn: 0, piece: 0 }, 1), 0, "wall n");
  assert.deepEqual(saved.state.phase, { at: "move", turn: 1 });
  assert.deepEqual(viewFor(saved.state, 1).legalMoves, []);
  assert.equal(chooseIdleCommand(viewFor(saved.state, 1), createRng(1))!.type, "breakWall");

  // A skip lasts one turn: Ben acts again after Chloe leaves B1.
  let blocked = position([["d4"], ["a1"], ["b1"]], ["a1 s"], { at: "wall", turn: 0, piece: 0 });
  blocked = play(blocked, 0, "wall n").state;
  assert.deepEqual(blocked.phase, { at: "move", turn: 2 });
  blocked = play(play(blocked, 2, "move 2 c1").state, 2, "wall e").state;
  blocked = play(play(blocked, 0, "move 0 d4").state, 0, "wall e").state;
  assert.deepEqual(blocked.phase, { at: "move", turn: 1 });
});

test("play returns to the same player when all rivals are boxed in", () => {
  const state = position([["d4", "c1"], ["a1"], ["b1"]], ["a1 s", "b1 s"], { at: "wall", turn: 0, piece: 0 });
  const { events, state: next } = play(state, 0, "wall n");
  assert.deepEqual(events.slice(1), [{ type: "skipped", player: 1 }, { type: "skipped", player: 2 }]);
  assert.deepEqual(next.phase, { at: "move", turn: 0 });
});

test("the game ends when territories are separated, even with unused Wall Breaks", () => {
  const state = position([["g3"], ["d5"]], row(3, "s").slice(0, 6), { at: "wall", turn: 0, piece: 0 }, 1);
  assert.deepEqual(play(state, 0, "wall n").state.phase, { at: "move", turn: 1 });
  const end = play(state, 0, "wall s");
  assert.deepEqual(end.events.map(({ type }) => type), ["walled", "over"]);
  assert.deepEqual(end.state.phase, { at: "over", winners: [1] });
  assert.deepEqual(end.state.players.map(({ score, largest }) => [score, largest]), [[21, 21], [28, 28]]);
  refused(end.state, 0, "move 0 g3", "gameOver");
});

test("the game ends when nobody can act, and a contested territory scores for nobody", () => {
  // Ana and Ben share A1 and B1. The last wall closes the only open side.
  const state = position([["a1"], ["b1"]], ["a1 s", "b1 e"], { at: "wall", turn: 1, piece: 1 });
  const { events, state: end } = play(state, 1, "wall s");
  assert.equal(isSeparated(computeTerritories(end), end.pieces), false);
  assert.deepEqual(end.phase, { at: "over", winners: [0, 1] });
  assert.deepEqual(events[1], { type: "over", winners: [0, 1], scores: [{ player: 0, score: 0, largest: 0 }, { player: 1, score: 0, largest: 0 }] });
});

test("territories: empty and contested ones have no owner", () => {
  const state = position([["a1", "a3"], ["g7", "d1"]], [...row(1, "s"), ...row(3, "s"), ...row(5, "s")]);
  const territories = computeTerritories(state);
  assert.deepEqual(territories.map(({ cells, owner }) => [cells.length, owner]), [[7, undefined], [14, 0], [14, undefined], [14, 1]]);
  assert.equal(territories.reduce((sum, { cells }) => sum + cells.length, 0), BOARD_SIZE ** 2);
  assert.deepEqual(scoresOf(state), [[14, 14], [14, 14]]);
  assert.equal(isSeparated(territories, state.pieces), false);
});

test("the largest territory breaks a tie, and full equality shares the win", () => {
  // Ana: rows 1 and 2 in two parts. Ben: rows 6 and 7 in one part. Chloe: one cell.
  const pieces = [["a1", "a2"], ["a6"], ["d4"]];
  const walls = [...row(1, "s"), ...row(2, "s"), ...row(5, "s"), "d4 n", "d4 e", "d4 s"];
  const tiebreak = play(position(pieces, walls, { at: "wall", turn: 2, piece: 3 }), 2, "wall w").state;
  assert.deepEqual(scoresOf(tiebreak), [[14, 7], [14, 14], [1, 1]]);
  assert.deepEqual(tiebreak.phase, { at: "over", winners: [1] });

  const shared = play(position(pieces, walls.filter((text) => !text.endsWith("1 s")), { at: "wall", turn: 2, piece: 3 }), 2, "wall w").state;
  assert.deepEqual(scoresOf(shared), [[14, 14], [14, 14], [1, 1]]);
  assert.deepEqual(shared.phase, { at: "over", winners: [0, 1] });
});

test("expire plays a legal default in every phase and never breaks a wall", () => {
  let state = newGame(NAMES.slice(0, 3), 1);
  while (state.phase.at === "place") {
    const step = expire(state);
    assert.deepEqual(step, expire(state));
    assert.deepEqual(step.events.map(({ type }) => type), ["placed"]);
    assert.equal(step.state.seq, state.seq + 1);
    state = step.state;
  }

  const turn = expire(state);
  assert.deepEqual(turn.events.slice(0, 2).map(({ type }) => type), ["moved", "walled"]);
  assert.equal(turn.state.seq, state.seq + 1);
  assert.equal(turn.state.turnCount, 1);

  const { state: walling } = play(position([["d4"], ["a1"]], []), 0, "move 0 d5");
  const wall = expire(walling);
  assert.deepEqual(wall.events.map(({ type }) => type), ["walled"]);
  assert.deepEqual(wall.state.phase, { at: "move", turn: 1 });

  const onlyBreak = position([["a1"], ["d4"], ["g7"]], ["a1 e", "a1 s"], undefined, 1);
  const pass = expire(onlyBreak);
  assert.deepEqual(pass.events, [{ type: "skipped", player: 0 }]);
  assert.deepEqual(pass.state.phase, { at: "move", turn: 1 });
  assert.equal(pass.state.players[0]!.wallBreaks, 0);
  assert.equal(pass.state.walls.length, 2);
  assert.equal(pass.state.seq, onlyBreak.seq + 1);

  for (const count of [2, 3, 4]) {
    let game = newGame(NAMES.slice(0, count), 1, { turnSeconds: 0, wallBreak: "on", mode: "classic" as const });
    for (let steps = 0; game.phase.at !== "over"; steps++) {
      assert.ok(steps < 100);
      game = expire(game).state;
    }
    const over = expire(game);
    assert.deepEqual(over, { state: game, events: [] });
  }
});

test("apply and expire never change their input", () => {
  const freeze = <T>(value: T): T => {
    if (value && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  let state = freeze(newGame(NAMES.slice(0, 3), 4));
  const rng = createRng(4);
  while (state.phase.at !== "over") {
    const { turn } = state.phase;
    freeze(expire(state));
    const step = apply(state, turn, chooseBotCommand(viewFor(state, turn), rng)!);
    assert.ok("state" in step);
    state = freeze(step).state;
  }
});

test("views expose hints and live scores, and never the PRNG", () => {
  const state = position([["a1"], ["d4"], ["g7"]], ["a1 e", "b1 e", "b1 s"], undefined, 1);
  const view = viewFor(state, 1);
  assert.equal(view.me.name, "Ben");
  assert.equal(view.boardSize, BOARD_SIZE);
  assert.deepEqual(view.legalMoves, [{ piece: 0, to: ["a1", "a2", "b2", "a3"].map(parseCell) }]);
  assert.deepEqual(view.legalBreaks, [{ piece: 0, dir: "E", wall: { axis: "v", r: 0, c: 0, owner: 0 } }]);
  assert.deepEqual(view.legalWalls, []);
  assert.deepEqual(view.territories.map(({ cells }) => cells.length), [48, 1]);
  assert.doesNotMatch(JSON.stringify([view, viewFor(state, "screen")]), /"(rng|fixed|inactive)"/);
  assert.throws(() => viewFor(state, 7), /Unknown player/);

  const { state: walling, events } = play(state, 0, "move 0 a2");
  const next = viewFor(walling, "screen");
  assert.deepEqual([next.legalMoves, next.legalBreaks, next.legalWalls], [[], [], ["N", "E", "S"]]);
  assert.deepEqual(filterEvents(events, "screen"), events);

  const live = position([["a1"], ["d4"]], row(1, "s"));
  assert.deepEqual(viewFor(live, "screen").players.map(({ score, largest }) => [score, largest]), [[7, 7], [42, 42]]);
});

test("bots of every kind finish legal games, and the same seed gives the same game", () => {
  for (const count of [2, 3, 4]) {
    const names = NAMES.slice(0, count);
    for (const kind of BOT_KINDS) {
      for (const wallBreak of ["off", "on"] as const) {
        for (let seed = 0; seed < 5; seed++) {
          const kinds = names.map(() => kind);
          const { state, stats } = playBotGame(names, seed, kinds, { turnSeconds: 0, wallBreak, mode: "classic" as const });
          assert.equal(state.phase.at, "over");
          assert.ok(stats.turns <= 84 + stats.breaks && stats.breaks <= (wallBreak === "on" ? count : 0));
          assert.equal(stats.walls, stats.turns - stats.breaks);
          if (seed === 0) assert.deepEqual(playBotGame(names, seed, kinds, { turnSeconds: 0, wallBreak, mode: "classic" as const }).state, state);
        }
      }
    }
  }
});

test("idle commands finish a game and use a Wall Break only when nothing else is legal", () => {
  for (let seed = 0; seed < 20; seed++) {
    const rng = createRng(seed);
    let state = newGame(NAMES.slice(0, 3), seed);
    while (state.phase.at !== "over") {
      const view = viewFor(state, state.phase.turn);
      assert.equal(chooseIdleCommand(viewFor(state, (state.phase.turn + 1) % 3), rng), null);
      const idle = chooseIdleCommand(view, rng)!;
      if (idle.type === "breakWall") assert.deepEqual(view.legalMoves, []);
      const step = apply(state, view.viewer, idle);
      assert.ok("state" in step);
      state = step.state;
    }
  }
});

test("parseRuleCommand reads cells, pieces and sides", () => {
  assert.deepEqual(command("place d4"), { type: "place", r: 3, c: 3 });
  assert.deepEqual(command("move 0 G1"), { type: "move", piece: 0, to: { r: 0, c: 6 } });
  assert.deepEqual(command("break 0 n"), { type: "breakWall", piece: 0, dir: "N" });
  assert.deepEqual(command("wall e"), { type: "wall", dir: "E" });
  assert.equal(cellName({ r: 4, c: 2 }), "C5");
  for (const bad of ["place h1", "place a8", "place", "move x a1", "move 0", "break 0 up", "wall", "dance"]) assert.throws(() => command(bad), bad);
});
