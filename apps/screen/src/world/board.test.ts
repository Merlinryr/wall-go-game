import type { GameEvent, GameView, LobbyView, Phase, Wall } from "@wallgo/protocol";
import {
  applyBeat, applyView, buildDynamicBoard, buildStaticBoard, cellToWorld, createBoardState, edgeToward, isAnimating, STAGE_HALF, wallToWorld, type BoardState,
} from "./board.ts";
import { BRICK_FLOATS, brickIndices, packBricks, place as placeBricks, turn, type Brick } from "./bricks.ts";
import { BLADE_FLOATS, buildGarden, LEAF_FLOATS } from "./garden.ts";

const need = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };
const same = (a: unknown, b: unknown, msg: string) => need(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);

function checkBricks(bricks: Brick[], name: string) {
  const data = packBricks(bricks);
  need(data.length > 0 && data.length === bricks.length * BRICK_FLOATS, `${name}: whole bricks`);
  need(data.every(Number.isFinite), `${name}: finite values`);
  need(bricks.every(({ size }) => size.every((v) => v > 0)), `${name}: positive sizes`);
}

const indices = brickIndices();
same(indices.length, 132, "a chamfered box has 44 triangles");
need(new Set(indices).size === 24, "a chamfered box uses its 24 vertices");
const edges = new Map<string, number>();
for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
  const [a, b] = [indices[i + k]!, indices[i + ((k + 1) % 3)]!];
  edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1);
}
need([...edges].every(([key, n]) => n === 1 && edges.has(key.split(",").reverse().join())), "a chamfered box is closed, with one winding");

const [placed90] = placeBricks([{ at: [1, 2, 0], size: [1, 1, 1], color: [1, 1, 1] }], [10, 0, 0], Math.PI / 2);
need(Math.hypot(placed90!.at[0] - 10, placed90!.at[1] - 2, placed90!.at[2] + 1) < 1e-9, "place() turns, then moves");
need(Math.abs(Math.hypot(...turn(1, 2, 3)) - 1) < 1e-9, "turn() is a unit quaternion");

const garden = buildGarden();
checkBricks(garden.bricks, "garden");
need(garden.leaves.length % LEAF_FLOATS === 0 && garden.leaves.every(Number.isFinite), "garden: whole, finite leaves");
need(garden.blades.length % BLADE_FLOATS === 0 && garden.blades.every(Number.isFinite), "garden: whole, finite blades");

same(cellToWorld({ r: 0, c: 0 }), [-3, 0, -3], "north-west cell");
same(cellToWorld({ r: 3, c: 3 }), [0, 0, 0], "center cell");
same(wallToWorld({ axis: "h", r: 3, c: 3 }), [0, 0, 0.5], "an h wall is south of its cell");
same(wallToWorld({ axis: "v", r: 3, c: 3 }), [0.5, 0, 0], "a v wall is east of its cell");
same((["N", "E", "S", "W"] as const).map((dir) => wallToWorld(edgeToward({ r: 3, c: 3 }, dir))),
  [[0, 0, -0.5], [0.5, 0, 0], [0, 0, 0.5], [-0.5, 0, 0]], "edges around a cell");

const board = buildStaticBoard();
checkBricks(board, "static board");
need(board.every(({ at }) => Math.max(Math.abs(at[0]), Math.abs(at[2])) < STAGE_HALF + 1), "the castle stays near the stage");

const config = { turnSeconds: 0, wallBreak: "off", mode: "classic" } as const;
const wall: Wall = { axis: "v", r: 0, c: 0, owner: 1 };
const view = (phase: Phase, extra: Partial<GameView> = {}): BoardState => applyView(createBoardState(), {
  viewer: "screen", config, boardSize: 7, phase, players: [], turnCount: 0, seq: 1, legalPowers: [], legalPushes: [], runes: [], holes: [],
  pieces: [{ id: 0, owner: 0, r: 3, c: 3 }, { id: 1, owner: 1, r: 0, c: 0 }], walls: [wall],
  territories: [{ owner: 1, cells: [{ r: 0, c: 0 }] }, { cells: [{ r: 3, c: 3 }] }],
  legalMoves: [], legalBreaks: [], legalWalls: [], ...extra,
} as GameView);
const lobby: LobbyView = { at: "lobby", code: "ABCD", players: [], localUrl: "", config };

const build = (state: BoardState, now = 0, reduced = false) => {
  const { bricks, casters, lamps } = buildDynamicBoard(state, now, reduced, { wallGlow: 0.35, territoryGlow: 0.12 });
  return { all: bricks, solid: bricks.slice(0, casters), overlay: bricks.slice(casters), lamps };
};
const move = view({ at: "move", turn: 0 });
const walling = view({ at: "wall", turn: 0, piece: 0 }, { legalWalls: ["N", "E", "W"] });
const place = view({ at: "place", turn: 0, step: 2, total: 4 });
const rest = build(move).solid;
const keepSize = build(view({ at: "move", turn: 0 }, { walls: [], pieces: [{ id: 1, owner: 1, r: 0, c: 0 }] })).solid.length;
const wallSize = rest.length - build(view({ at: "move", turn: 0 }, { walls: [] })).solid.length;

same(build(applyView(move, lobby)).all.length, 0, "the lobby board is empty");
checkBricks(build(place).all, "place phase");
need(keepSize > 20 && wallSize > 10, "keeps and walls are built from bricks");
same(build(move).lamps, [[0, 0, 0]], "the active pawn is lit");
same(build(place).overlay.length, 0, "no territory pads during placement");
same(build(move).overlay.length, 1, "one pad for the one owned cell");
same(build(walling).overlay.length, 4, "a pad and three candidate walls");
checkBricks(build(walling).all, "wall phase");
same(build(view({ at: "over", winners: [1] })).overlay.length, 1, "pads stay when the game is over");

const play = (state: BoardState, event: GameEvent) => applyBeat(state, [event], 400, 1000);
const top = (bricks: Brick[]) => Math.max(...bricks.map(({ at }) => at[1]));
const wallBricks = (state: BoardState, now: number) => build(state, now).solid.slice(build(applyView(state, { ...state.view!, walls: [], seq: 99 })).solid.length);

const placed = play(place, { type: "placed", player: 0, piece: 2, cell: { r: 5, c: 5 } });
const height = (now: number) => top(build(placed, now).solid);
same(build(placed, 1000).solid.length - build(place).solid.length, build(place).solid.length - wallSize - keepSize, "a placed pawn shows before the next view");
need(height(1000) > height(1150) && height(1150) > top(build(place).solid), "a placed pawn drops");
need(Math.abs(height(1400) - top(build(place).solid)) < 1e-6, "a placed pawn lands");

const moved = play(move, { type: "moved", player: 0, piece: 0, path: [{ r: 3, c: 3 }, { r: 3, c: 4 }, { r: 2, c: 4 }] });
const pawnAt = (now: number, reduced = false) => {
  const { at } = build(moved, now, reduced).solid[0]!;
  const start = build(move).solid[0]!.at;
  return [at[0] - start[0], at[2] - start[2]].map((v) => Math.round(50 * v) / 50 + 0);
};
same(pawnAt(1000), [0, 0], "a move starts at the first cell");
same(pawnAt(1200), [1, 0], "a move follows the path");
same(pawnAt(1400), [1, -1], "a move ends at the last cell");
same(pawnAt(9999), [1, -1], "a finished move holds until the next view");
same(pawnAt(1000, true), [1, -1], "reduced motion snaps");
checkBricks(build(play(move, { type: "moved", player: 0, piece: 0, path: [{ r: 3, c: 3 }] }), 1200).all, "a move that stays");

const walled = play(walling, { type: "walled", player: 0, piece: 0, wall: { axis: "h", r: 3, c: 3, owner: 0 } });
same(build(walled, 1100).overlay.length, 1, "candidates hide when the wall rises");
const grown = [1050, 1200, 1400].map((now) => wallBricks(walled, now).length);
need(grown[0]! < grown[1]! && grown[1]! < grown[2]!, `a wall is built brick by brick: ${grown}`);
same(grown[2], 2 * wallSize, "a built wall is complete");

const broken = play(move, { type: "wallBroken", player: 0, piece: 1, wall });
checkBricks(build(broken, 1300).all, "a falling wall");
same(build(broken, 1400).solid.length, rest.length - wallSize, "a broken wall is gone at the end");

need(isAnimating(moved, 1399) && !isAnimating(moved, 1400), "an animation ends on time");
need(applyView(moved, structuredClone(moved.view!)) === moved, "a repeated view keeps the animation");
same(applyView(moved, { ...moved.view!, seq: 2 }).anims.length, 0, "a new view ends the animation");
need(play(moved, moved.anims[0]!.event) === moved, "a repeated beat does not restart");
