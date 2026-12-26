import { BOARD_SIZE, edgeToward, type Cell, type Edge, type GameEvent, type GameView, type LobbyView, type PlayerId } from "@wallgo/protocol";
import { PLAYER_COLORS } from "@wallgo/ui";
import { createRandom } from "../utils/random.ts";
import { cloth, cone, drum, mix, place, rgb, tone, turn, wall, type Brick, type Vec3 } from "./bricks.ts";

export { edgeToward };

export const TILE_PITCH = 1;
const INNER = (BOARD_SIZE * TILE_PITCH) / 2;
/** Half size and lowest point of the framed board, for camera fit. */
export const STAGE_HALF = INNER + 0.6;
export const STAGE_BASE = -0.55;
export const FRAME_TOP = 0.16;
/** Middle of the frame beams, where the coordinate labels sit. */
export const FRAME_MID = (INNER + STAGE_HALF) / 2;

const TILE = 0.84;
const GROOVE = -0.07;
const WALL = 0.17;
const WALL_LENGTH = 0.97;
const WALL_HEIGHT = 0.42;
/** Centers of the corner towers. */
export const CORNER = STAGE_HALF + 0.06;
export const CORNER_RADIUS = 0.42;
const DROP_HEIGHT = 2.4;
const HOP_HEIGHT = 0.45;

export type BoardSettings = { wallGlow: number; territoryGlow: number };
type Anim = { key: string; event: GameEvent; start: number; durationMs: number };
/** Immutable: a new reference means that the dynamic mesh is out of date. No `view` means lobby. */
export type BoardState = { view?: GameView; anims: Anim[] };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeInOut = (t: number) => t * t * (3 - 2 * t);
const arc = (t: number) => 4 * t * (1 - t);

const playerRgb = (id: PlayerId) => rgb(PLAYER_COLORS[id % PLAYER_COLORS.length]!);

const at = (index: number) => (index - (BOARD_SIZE - 1) / 2) * TILE_PITCH;
/** Row 0 is north (-Z), column 0 is west (-X). */
export const cellToWorld = ({ r, c }: Cell): Vec3 => [at(c), 0, at(r)];
export const wallToWorld = ({ axis, r, c }: Edge): Vec3 => (axis === "h" ? [at(c), 0, at(r + 0.5)] : [at(c + 0.5), 0, at(r)]);
const wallKey = ({ axis, r, c }: Edge) => `${axis}${r}${c}`;

export const createBoardState = (): BoardState => ({ anims: [] });

/** A view always wins over animations, except when the server repeats the same view during a beat. */
export function applyView(state: BoardState, view: GameView | LobbyView): BoardState {
  if ("at" in view) return createBoardState();
  return JSON.stringify(view) === JSON.stringify(state.view) ? state : { view, anims: [] };
}

/** Finished animations hold their last pose until the next view. A repeated beat does not play again. */
export function applyBeat(state: BoardState, events: GameEvent[], durationMs: number, now: number): BoardState {
  const fresh = events
    .map((event) => ({ key: JSON.stringify(event), event, start: now, durationMs: Math.max(1, durationMs) }))
    .filter(({ key }) => !state.anims.some((anim) => anim.key === key));
  return fresh.length ? { ...state, anims: [...state.anims, ...fresh] } : state;
}

export const isAnimating = ({ anims }: BoardState, now: number) => anims.some(({ start, durationMs }) => now < start + durationMs);

const NEUTRAL = rgb(0x5b7fa6);
/** Color of the player in focus: the turn, or the first winner. */
export function accentOf({ view }: BoardState): Vec3 {
  const player = view && (view.phase.at === "over" ? view.phase.winners[0] : view.phase.turn);
  return player === undefined ? NEUTRAL : playerRgb(player);
}

const STONE = rgb(0xb9ad98);
const SLATE = rgb(0x8f949c);
const TERRACOTTA = rgb(0xb5623c);
const ROYAL = rgb(0x2f55a8);
const GOLD = rgb(0xe0b050);
const FLAGSTONES = [rgb(0xc9bda6), rgb(0xa9a294)];

const box = (at: Vec3, size: Vec3, color: Vec3, rest: Partial<Brick> = {}): Brick => ({ at: [at[0], at[1] + size[1] / 2, at[2]], size, color, ...rest });

/** Four irregular flagstones in one cell. Only the joints differ, so the cell stays readable. */
function flagstones({ r, c }: Cell): Brick[] {
  const rnd = createRandom(1 + r * BOARD_SIZE + c);
  const [x, , z] = cellToWorld({ r, c });
  const cut = rnd(0.36, 0.64) * TILE;
  const flip = rnd() < 0.5;
  return [[0, cut], [cut, TILE]].flatMap(([a, b]) => {
    const split = rnd(0.3, 0.7) * TILE;
    return [[0, split], [split, TILE]].map(([d, e]) => {
      const [u, v, w, h] = [(a! + b! - TILE) / 2, (d! + e! - TILE) / 2, b! - a! - 0.014, e! - d! - 0.014];
      const height = -GROOVE - rnd(0, 0.012);
      return box([x + (flip ? v : u), GROOVE, z + (flip ? u : v)], flip ? [h, height, w] : [w, height, h], tone(FLAGSTONES[(r + c) % 2]!, rnd(0.9, 1.08)), { bevel: 0.016, seed: rnd() });
    });
  });
}

/** Hanging banner: `yaw` is the side it faces. */
const banner = (at: Vec3, size: readonly [number, number], yaw: number) => [
  ...cloth(at, size, ROYAL, yaw, 0, Math.PI),
  ...place([{ at: [0, 0, 0], size: [size[0] * 1.25, 0.035, 0.035], color: GOLD, kind: "gold", bevel: 0.01 }], at, yaw),
];

function cornerTower(seed: number, yaw: number): Brick[] {
  const [radius, course, courses] = [CORNER_RADIUS, 0.16, 10];
  const top = course * courses;
  return [
    ...drum({ radius, around: 13, courses, course, color: STONE, seed }),
    ...place(drum({ radius: radius + 0.09, around: 13, courses: 1, course: 0.13, color: tone(STONE, 1.05), seed: seed + 1 }), [0, top, 0]),
    ...place(cone({ radius: radius + 0.17, height: 0.95, rows: 8, tile: 0.15, color: TERRACOTTA, seed: seed + 2 }), [0, top + 0.12, 0]),
    { at: [0, top + 1.1, 0], size: [0.07, 0.16, 0.07], color: GOLD, kind: "gold", bevel: 0.03 },
    ...[-0.8, 0.8].flatMap((side) => place([
      { at: [0, top - 0.42, radius - 0.02], size: [0.15, 0.3, 0.06], color: rgb(0xffc873), kind: "glow", glow: 1.6 },
      { at: [0, top - 0.24, radius], size: [0.24, 0.07, 0.09], color: tone(STONE, 1.1) },
      { at: [0, top - 0.59, radius], size: [0.24, 0.05, 0.11], color: tone(STONE, 1.1) },
    ], [0, 0, 0], yaw + side)),
    ...banner([Math.sin(yaw) * (radius + 0.05), top - 0.1, Math.cos(yaw) * (radius + 0.05)], [0.32, 0.95], yaw),
  ];
}

/** Castle terrace: flagstone court, wall walk, battlements and four corner towers. */
export function buildStaticBoard(): Brick[] {
  const beam = STAGE_HALF - INNER;
  const out: Brick[] = [
    box([0, STAGE_BASE, 0], [2 * STAGE_HALF - 0.1, FRAME_TOP - STAGE_BASE - 0.28, 2 * STAGE_HALF - 0.1], tone(STONE, 0.4), { bevel: 0 }),
    box([0, GROOVE - 0.05, 0], [2 * INNER, 0.06, 2 * INNER], rgb(0x55652f), { kind: "moss", bevel: 0 }),
  ];
  for (let r = 0; r < BOARD_SIZE; r++) for (let c = 0; c < BOARD_SIZE; c++) out.push(...flagstones({ r, c }));
  for (let side = 0; side < 4; side++) {
    const yaw = (side * Math.PI) / 2;
    const south = side === 0;
    const rnd = createRandom(90 + side);
    const edge: Brick[] = place(wall({ length: 2 * STAGE_HALF, depth: 0.2, unit: 0.36, courses: 3, course: 0.2, color: STONE, seed: 70 + side }), [0, STAGE_BASE, STAGE_HALF - 0.08]);
    const slabs = 15;
    const run = 2 * INNER + beam;
    for (let i = 0; i < slabs; i++) {
      edge.push(box([((i + 0.5) / slabs - 0.5) * run + beam / 2, GROOVE, FRAME_MID], [run / slabs - 0.012, FRAME_TOP - GROOVE - rnd(0, 0.01), beam - 0.01], tone(SLATE, rnd(0.88, 1.1)), { bevel: 0.022, seed: rnd() }));
    }
    for (let i = 0; i < 16; i++) {
      const x = ((i + 0.5) / 16 - 0.5) * (2 * STAGE_HALF - 0.9);
      if (south && Math.abs(x) < 0.6) continue;
      edge.push(box([x, FRAME_TOP - 0.01, STAGE_HALF - 0.05], [0.27, 0.17, 0.17], tone(STONE, rnd(0.9, 1.1)), { bevel: 0.022, seed: rnd() }));
    }
    for (const x of [-2.55, -1.35, 1.35, 2.55]) edge.push(...banner([x, FRAME_TOP - 0.06, STAGE_HALF + 0.06], [0.5, 0.5], 0));
    if (south) for (let i = 0; i < 4; i++) edge.push(box([0, STAGE_BASE, STAGE_HALF + 0.1 + i * 0.17], [1.1 + i * 0.06, 0.6 - i * 0.15, 0.19], tone(STONE, rnd(0.95, 1.12)), { bevel: 0.025, seed: rnd() }));
    out.push(...place(edge, [0, 0, 0], yaw));
    out.push(...place(cornerTower(20 + side * 5, Math.PI / 4), [Math.SQRT2 * CORNER * Math.sin(yaw + Math.PI / 4), STAGE_BASE, Math.SQRT2 * CORNER * Math.cos(yaw + Math.PI / 4)], yaw));
  }
  return out;
}

/** The pawn: a small keep. Roof, flag and base studs carry the player color. */
function keep(id: number, color: Vec3, active: boolean): Brick[] {
  const [radius, course, courses] = [0.225, 0.088, 5];
  const top = course * courses;
  const seed = 300 + id;
  return [
    ...place(drum({ radius: 0.29, around: 12, courses: 1, course: 0.05, color: mix(STONE, color, 0.8), seed: seed + 1, bevel: 0.01 }), [0, 0, 0]),
    ...drum({ radius, around: 9, courses, course, color: mix(rgb(0xdcd2be), color, 0.12), seed, bevel: 0.012 }),
    ...place(drum({ radius: 0.27, around: 10, courses: 1, course: 0.055, color: rgb(0xe8dfcc), seed: seed + 2, bevel: 0.012 }), [0, top, 0]),
    ...place(cone({ radius: 0.33, height: 0.36, rows: 5, tile: 0.125, color, seed: seed + 3 }), [0, top + 0.05, 0]),
    { at: [0, top + 0.47, 0], size: [0.018, 0.2, 0.018], color: GOLD, kind: "gold", bevel: 0.004 },
    ...cloth([0.01, top + 0.51, 0], [0.11, 0.24], color, 0.35, 0, -Math.PI / 2),
    ...[0.5, 2.6, 4.7].flatMap((yaw) => place([
      { at: [0, top * 0.62, radius], size: [0.062, 0.12, 0.024], color: rgb(0xffcf80), kind: "glow", glow: active ? 3 : 1, pulse: active, bevel: 0.006 },
    ], [0, 0, 0], yaw)),
    ...(active ? Array.from({ length: 12 }, (_, i): Brick => {
      const angle = (i / 12) * 2 * Math.PI;
      return { at: [0.36 * Math.sin(angle), 0.012, 0.36 * Math.cos(angle)], size: [0.13, 0.024, 0.032], turn: turn(angle), color, kind: "glow", glow: 1.5, pulse: true, bevel: 0.008 };
    }) : []),
  ];
}

/** Battlement along X. Coping and merlons carry the player color. */
function battlement(seed: number, color: Vec3, glow: number): Brick[] {
  const rnd = createRandom(seed);
  const course = 0.095;
  const top = 3 * course;
  return [
    ...wall({ length: WALL_LENGTH, depth: WALL, unit: 0.25, courses: 3, course, color: mix(rgb(0xd8ccb6), color, 0.38), seed, bevel: 0.012 }),
    ...[-1.5, -0.5, 0.5, 1.5].flatMap((i) => [
      box([(i * WALL_LENGTH) / 4, top, 0], [WALL_LENGTH / 4 - 0.004, 0.035, WALL + 0.05], tone(color, rnd(0.94, 1.06)), { bevel: 0.01, seed: rnd(), glow }),
      box([i * 0.25, top + 0.035, 0], [0.145, 0.1, WALL + 0.02], tone(color, rnd(0.92, 1.08)), { bevel: 0.02, seed: rnd(), glow }),
    ]),
  ];
}

/** Drops the bricks of a wall into place, lowest first. */
const assemble = (bricks: Brick[], t: number) => (t >= 1 ? bricks : bricks.flatMap((b) => {
  const k = clamp01((t - 0.6 * (b.at[1] / WALL_HEIGHT)) / 0.4);
  return k <= 0 ? [] : [{ ...b, at: [b.at[0], b.at[1] + 0.55 * (1 - k) ** 2, b.at[2]] as Vec3, size: tone(b.size, 0.4 + 0.6 * k) }];
}));

/** Throws the bricks of a wall outward. The dark core, always first, is gone at once. */
const crumble = (bricks: Brick[], t: number) => (t <= 0 ? bricks : t >= 1 ? [] : bricks.slice(1).map((b, i) => {
  const rnd = createRandom(i + 1);
  const side = rnd() < 0.5 ? -1 : 1;
  return {
    ...b,
    at: [b.at[0] + rnd(-0.4, 0.4) * t, Math.max(0.02, b.at[1] + t * rnd(0.6, 1.3) - 2.4 * t * t), b.at[2] + side * rnd(0.15, 0.7) * t] as Vec3,
    turn: turn(rnd(-4, 4) * t, rnd(-4, 4) * t),
    size: tone(b.size, 1 - t * t),
  };
}));

const edgeYaw = ({ axis }: Edge) => (axis === "h" ? 0 : Math.PI / 2);

function pathPose(path: Cell[], t: number): Vec3 {
  const steps = path.length - 1;
  const s = easeInOut(t) * Math.max(1, steps);
  const i = Math.min(Math.floor(s), Math.max(0, steps - 1));
  const f = s - i;
  const [x0, , z0] = cellToWorld(path[i]!);
  const [x1, , z1] = cellToWorld(path[Math.min(i + 1, steps)]!);
  return [x0 + (x1 - x0) * f, HOP_HEIGHT * arc(f), z0 + (z1 - z0) * f];
}

const dropHeight = (t: number) => (t < 0.65 ? DROP_HEIGHT * (1 - (t / 0.65) ** 2) : 0.12 * arc((t - 0.65) / 0.35));

/** The first `casters` bricks are solid and cast shadows. The rest is translucent. `lamps` are the active pawns. */
export function buildDynamicBoard({ view, anims }: BoardState, now: number, reducedMotion: boolean, settings: BoardSettings) {
  const solid: Brick[] = [];
  const overlay: Brick[] = [];
  const lamps: Vec3[] = [];
  if (view) {
    const { phase } = view;
    const pieces = view.pieces.map((piece) => ({ ...piece, pose: cellToWorld(piece) }));
    const walls = new Map(view.walls.map((w) => [wallKey(w), { ...w, rise: 1, fall: 0, flash: 0 }]));

    for (const { event, start, durationMs } of anims) {
      const t = reducedMotion ? 1 : clamp01((now - start) / durationMs);
      if (event.type === "placed") {
        const [x, , z] = cellToWorld(event.cell);
        pieces.push({ id: event.piece, owner: event.player, ...event.cell, pose: [x, dropHeight(t), z] });
      } else if (event.type === "moved") {
        const piece = pieces.find(({ id }) => id === event.piece);
        if (piece) piece.pose = pathPose(event.path, t);
      } else if (event.type === "walled") {
        walls.set(wallKey(event.wall), { ...event.wall, rise: t, fall: 0, flash: 1 - t });
      } else if (event.type === "wallBroken") {
        walls.set(wallKey(event.wall), { ...event.wall, rise: 1, fall: t, flash: 1 - t });
      }
    }

    for (const cell of view.holes) solid.push(box(cellToWorld(cell), [TILE + 0.1, 0.02, TILE + 0.1], rgb(0x0b0a09), { bevel: 0 }));
    if (view.doomed) overlay.push(box(cellToWorld(view.doomed), [TILE, 0.03, TILE], rgb(0xd0402c), { kind: "pad", alpha: 0.8, glow: 0.9, pulse: true, bevel: 0 }));
    for (const cell of view.runes) {
      const [x, , z] = cellToWorld(cell);
      solid.push({ at: [x, 0.03, z], size: [0.3, 0.04, 0.3], turn: turn(Math.PI / 4), color: GOLD, kind: "glow", glow: 1.4, pulse: true, bevel: 0.012 });
    }
    for (const { id, owner, pose } of pieces) {
      const active = phase.at === "over" ? phase.winners.includes(owner) : phase.at === "wall" || phase.at === "rune" ? id === phase.piece : owner === phase.turn;
      if (active) lamps.push(pose);
      solid.push(...place(keep(id, playerRgb(owner), active), pose));
    }
    for (const { rise, fall, flash, ...edge } of walls.values()) {
      const [x, , z] = wallToWorld(edge);
      const seed = 500 + 2 * (edge.r * BOARD_SIZE + edge.c) + (edge.axis === "h" ? 0 : 1);
      const bricks = battlement(seed, playerRgb(edge.owner), settings.wallGlow + 0.6 * flash);
      // The small offset stops two crossing walls from sharing a top plane.
      solid.push(...place(crumble(assemble(bricks, rise), fall), [x, GROOVE + (edge.axis === "h" ? 0 : 0.004), z], edgeYaw(edge)));
    }

    if (phase.at !== "place") {
      for (const { owner, cells } of view.territories) {
        if (owner === undefined) continue;
        for (const cell of cells) overlay.push(box(cellToWorld(cell), [TILE, 0.012, TILE], playerRgb(owner), { kind: "pad", alpha: 0.75, glow: settings.territoryGlow, bevel: 0 }));
      }
    }
    const mover = phase.at === "wall" && !anims.length ? pieces.find(({ id }) => id === phase.piece) : undefined;
    if (mover) for (const dir of view.legalWalls) {
      const edge = edgeToward(mover, dir);
      overlay.push(...place([box([0, 0, 0], [WALL_LENGTH - 0.12, 0.6 * WALL_HEIGHT, WALL], playerRgb(mover.owner), { kind: "pad", alpha: 0.7, glow: 0.5, pulse: true, bevel: 0.01 })], wallToWorld(edge), edgeYaw(edge)));
    }
  }
  return { bricks: [...solid, ...overlay], casters: solid.length, lamps };
}
