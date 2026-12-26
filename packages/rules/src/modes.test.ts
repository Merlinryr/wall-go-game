import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apply, computeScores, computeTerritories, DEFAULT_CONFIG, expire, legalWallsAt, newGame, parseCell, parseRuleCommand,
  playBotGame, RUNE_EFFECTS, viewFor, wallFromEdge, wallKey,
  type Dir, type GameMode, type PlayerId, type RuneEffect, type State,
} from "./index.ts";

/** Player 0 at D4, player 1 at A1, player 0 to move. */
function position(mode: GameMode): State {
  const state = newGame(["Ana", "Ben"], 1, { ...DEFAULT_CONFIG, mode });
  state.pieces = [{ id: 0, owner: 0, ...parseCell("d4") }, { id: 1, owner: 1, ...parseCell("a1") }];
  state.phase = { at: "move", turn: 0 };
  return state;
}
const wall = (cell: string, dir: Dir, owner: PlayerId = 1) => ({ ...wallFromEdge(parseCell(cell), dir)!, owner });
const at = (state: State, id: number) => ({ r: state.pieces[id]!.r, c: state.pieces[id]!.c });

function play(state: State, text: string, player: PlayerId = 0) {
  const [verb, ...args] = text.split(" ");
  const step = apply(state, player, parseRuleCommand(verb!, args));
  assert.ok(!("refused" in step), "refused" in step ? `${text}: ${step.refused}` : "");
  return step;
}
const refused = (state: State, text: string, code: string) => {
  const [verb, ...args] = text.split(" ");
  const step = apply(state, 0, parseRuleCommand(verb!, args));
  assert.equal("refused" in step && step.code, code, text);
};

function onRune(effect: RuneEffect, walls: State["walls"] = []) {
  const state = position("runes");
  state.runes = [{ ...parseCell("d3"), effect }];
  state.walls = walls;
  return play(state, "move 0 d3");
}

test("runes are symmetric, secret, without Swap above 2 players, and closed to the draft", () => {
  for (const names of [["Ana", "Ben"], ["Ana", "Ben", "Cam"]]) {
    for (let seed = 0; seed < 200; seed++) {
      const state = newGame(names, seed, { ...DEFAULT_CONFIG, mode: "runes" });
      const keys = state.runes.map(({ r, c }) => `${r},${c}`);
      assert.equal(new Set(keys).size, 4);
      assert.ok(state.runes.every(({ r, c }) => keys.includes(`${c},${6 - r}`) && r > 0 && r < 6 && c > 0 && c < 6));
      assert.ok(state.runes.every(({ effect }) => RUNE_EFFECTS.includes(effect) && (effect !== "swap" || names.length === 2)));
      assert.ok(viewFor(state, 0).runes.every((rune) => !("effect" in rune)));
      const step = apply(state, 0, { type: "place", r: state.runes[0]!.r, c: state.runes[0]!.c });
      assert.equal("refused" in step && step.code, "runeCell");
    }
  }
});

test("a rune works once, at the end of a move, and that move cannot be undone", () => {
  const { state, events } = onRune("spring");
  assert.deepEqual(events.map(({ type }) => type), ["moved", "rune"]);
  assert.deepEqual([state.runes, state.players[0]!.charge], [[], 1]);
  refused(state, "undo", "wrongPhase");
});

test("Blast clears one line, and Pivot turns the walls by a quarter", () => {
  const blasted = onRune("blast", [wall("a3", "E"), wall("f3", "E"), wall("d1", "S"), wall("a5", "E")]).state;
  assert.equal(blasted.phase.at, "rune");
  const row = play(blasted, "blast row");
  assert.equal(row.state.walls.length, 2);
  assert.equal(row.state.phase.at, "wall");
  assert.equal(play(blasted, "blast col").state.walls.length, 3);
  assert.equal(expire(blasted).state.walls.length, 5);

  const pivoted = onRune("pivot", [wall("d3", "N", 1), wall("d3", "E", 0)]).state;
  const expected = [wall("d3", "E", 1), wall("d3", "S", 0)].map(wallKey).sort();
  assert.deepEqual(pivoted.walls.map(wallKey).sort(), expected);
  assert.deepEqual(pivoted.walls.find((entry) => wallKey(entry) === wallKey(wall("d3", "E")))!.owner, 1);
});

test("Swap, Portal and Mason", () => {
  const swapping = onRune("swap").state;
  refused(swapping, "swap 0", "notYourPiece");
  const swapped = play(swapping, "swap 1").state;
  assert.deepEqual([at(swapped, 0), at(swapped, 1)], [parseCell("a1"), parseCell("d3")]);

  assert.deepEqual(at(onRune("portal").state, 0), parseCell("d5"));

  const mason = onRune("mason").state;
  const first = play(mason, "wall n").state;
  assert.deepEqual([first.phase, first.turnCount], [{ at: "wall", turn: 0, piece: 0 }, 0]);
  const second = play(first, "wall e").state;
  assert.deepEqual([second.phase, second.turnCount, second.walls.length], [{ at: "move", turn: 1 }, 1, 2]);
  assert.equal(expire(mason).state.walls.length, 2);
});

test("unused runes fade", () => {
  const state = position("runes");
  state.runes = [{ ...parseCell("f6"), effect: "blast" }];
  state.turnCount = 11;
  const { events } = play(play(state, "move 0 d3").state, "wall n");
  assert.ok(events.some(({ type }) => type === "faded"));
});

test("a power jumps, dashes or pushes, once, and undo gives it back", () => {
  const state = position("powers");
  state.walls = [wall("d4", "N")];
  assert.ok(viewFor(state, 0).legalPowers[0]!.to.some(({ r, c }) => r === 2 && c === 3));
  const jumped = play(state, "move 0 d3");
  assert.deepEqual(jumped.events[0], { type: "power", player: 0, piece: 0, power: "jump" });
  assert.equal(jumped.state.players[0]!.charge, 0);
  const undone = play(jumped.state, "undo").state;
  assert.deepEqual([undone.players[0]!.charge, at(undone, 0)], [1, parseCell("d4")]);

  assert.equal(play(position("powers"), "move 0 d7").events[0]!.type, "power");
  refused(position("classic"), "move 0 d7", "unreachable");

  const near = position("powers");
  near.pieces[1] = { id: 1, owner: 1, ...parseCell("e4") };
  const pushed = play(near, "push 0 e").state;
  assert.deepEqual([at(pushed, 1), pushed.players[0]!.charge, pushed.phase.at], [parseCell("f4"), 0, "move"]);
  refused(pushed, "push 0 e", "noPower");
  near.walls = [wall("e4", "E")];
  refused(near, "push 0 e", "cannotPush");
});

test("the announced square falls, waits under a piece, and closes its sides", () => {
  const state = position("collapse");
  state.doomed = { ...parseCell("d2"), on: 1 };
  const fallen = play(play(state, "move 0 d3").state, "wall e");
  assert.ok(fallen.events.some(({ type }) => type === "collapsed"));
  assert.deepEqual(fallen.state.holes, [parseCell("d2")]);
  assert.ok(!legalWallsAt(fallen.state, parseCell("d3")).includes("N"));
  assert.equal(computeTerritories(fallen.state).flatMap(({ cells }) => cells).length, 48);
  assert.ok(computeScores(computeTerritories(fallen.state), 2));

  state.doomed = { ...parseCell("a1"), on: 1 };
  const waiting = play(play(state, "move 0 d3").state, "wall e").state;
  assert.deepEqual([waiting.holes, waiting.doomed], [[], state.doomed]);
});

test("bots finish games in every mode and player count", () => {
  for (const mode of ["runes", "powers", "collapse"] as const) {
    for (const count of [2, 3, 4]) {
      for (let seed = 0; seed < 5; seed++) {
        const { state } = playBotGame(["Ana", "Ben", "Cam", "Dee"].slice(0, count), seed, undefined, { ...DEFAULT_CONFIG, mode });
        assert.equal(state.phase.at, "over");
      }
    }
  }
});
