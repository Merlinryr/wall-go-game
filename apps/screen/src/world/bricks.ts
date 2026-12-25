import { createRandom } from "../utils/random.ts";

export type Vec3 = readonly [number, number, number];
type Quat = readonly [number, number, number, number];

/** Surface look, read by `brick.wgsl` in this order. */
const KINDS = ["stone", "roof", "wood", "cloth", "plaster", "glow", "rock", "gold", "pad", "moss"] as const;
type Kind = (typeof KINDS)[number];

/** Chamfered box around `at`. Everything built in the scene is made of these. */
export type Brick = {
  at: Vec3;
  size: Vec3;
  /** sRGB */
  color: Vec3;
  kind?: Kind;
  turn?: Quat;
  bevel?: number;
  /** Texture offset. On cloth: the segment number from the pole, which drives the wave. */
  seed?: number;
  glow?: number;
  alpha?: number;
  /** Narrows the local +Y end: 1 is a point. */
  taper?: number;
  pulse?: boolean;
};

export const BRICK_FLOATS = 20;
export const CLOTH_SEGMENTS = 6;
const TAU = 2 * Math.PI;

export function packBricks(bricks: readonly Brick[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(bricks.length * BRICK_FLOATS);
  bricks.forEach(({ at, size, color, kind = "stone", turn = [0, 0, 0, 1], bevel = 0.02, seed = 0, glow = 0, alpha = 1, taper = 0, pulse }, i) => {
    out.set([...at, seed, ...turn, ...size, Math.min(bevel, ...size.map((s) => s / 2)), ...color, alpha, KINDS.indexOf(kind), glow, taper, pulse ? 1 : 0], i * BRICK_FLOATS);
  });
  return out;
}

/** Indices of the chamfered box: vertex `8 * axis + signBits` lies on the face of `axis`. */
export function brickIndices(): Uint16Array<ArrayBuffer> {
  const out: number[] = [];
  const point = (id: number) => [0, 1, 2].map((axis) => ((id >> axis) & 1 ? 1 : -1) * (axis === id >> 3 ? 1 : 0.8));
  const tri = (a: number, b: number, c: number) => {
    const [p, q, r] = [point(a), point(b), point(c)] as [number[], number[], number[]];
    const [u, v] = [q.map((x, i) => x - p[i]!), r.map((x, i) => x - p[i]!)] as [number[], number[]];
    const facing = p[0]! * (u[1]! * v[2]! - u[2]! * v[1]!) + p[1]! * (u[2]! * v[0]! - u[0]! * v[2]!) + p[2]! * (u[0]! * v[1]! - u[1]! * v[0]!);
    out.push(a, ...(facing > 0 ? [b, c] : [c, b]));
  };
  const quad = (a: number, b: number, c: number, d: number) => { tri(a, b, c); tri(b, d, c); };
  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = [1 << ((axis + 1) % 3), 1 << ((axis + 2) % 3)];
    const [own, next] = [8 * axis, 8 * ((axis + 1) % 3)];
    for (const side of [0, 1 << axis]) {
      quad(own + side, own + side + u, own + side + v, own + side + u + v);
      for (const s of [0, u]) quad(own + side + s, own + side + s + v, next + side + s, next + side + s + v);
    }
  }
  for (let corner = 0; corner < 8; corner++) tri(corner, 8 + corner, 16 + corner);
  return new Uint16Array(out);
}

const multiply = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];

/** Roll around Z, then pitch around X, then yaw around Y. */
export const turn = (yaw: number, pitch = 0, roll = 0): Quat => multiply(
  multiply([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], [Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)]),
  [0, 0, Math.sin(roll / 2), Math.cos(roll / 2)],
);

export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const tone = (c: Vec3, k: number): Vec3 => [c[0] * k, c[1] * k, c[2] * k];
export const rgb = (hex: number): Vec3 => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/** Moves a finished group of bricks. */
export function place(bricks: readonly Brick[], at: Vec3, yaw = 0): Brick[] {
  const [c, s, spin] = [Math.cos(yaw), Math.sin(yaw), turn(yaw)];
  return bricks.map((b) => ({
    ...b,
    at: [at[0] + c * b.at[0] + s * b.at[2], at[1] + b.at[1], at[2] - s * b.at[0] + c * b.at[2]],
    turn: b.turn ? multiply(spin, b.turn) : spin,
  }));
}

type Masonry = { color: Vec3; seed: number; course: number; courses: number; kind?: Kind; bevel?: number };

/** Running-bond wall along X, standing on y = 0. `ruin` drops bricks near the top. */
export function wall({ length, depth, unit, courses, course, color, seed, kind, bevel = 0.018, ruin = 0 }: Masonry & { length: number; depth: number; unit: number; ruin?: number }): Brick[] {
  const rnd = createRandom(seed);
  const n = Math.max(1, Math.round(length / unit));
  const step = length / n;
  const out: Brick[] = ruin ? [] : [{ at: [0, (courses * course) / 2, 0], size: [length * 0.97, courses * course * 0.97, depth * 0.8], color: tone(color, 0.45), bevel: 0 }];
  for (let k = 0; k < courses; k++) {
    const odd = k % 2;
    for (let i = 0; i < n + odd; i++) {
      const [a, b] = [Math.max(0, (i - odd / 2) * step), Math.min(length, (i + 1 - odd / 2) * step)];
      if (rnd() < ruin * (k / courses) ** 1.5) continue;
      out.push({
        at: [(a + b - length) / 2, (k + 0.5) * course, 0], size: [b - a - 0.012, course - 0.01, depth * rnd(0.94, 1.04)],
        color: tone(color, rnd(0.82, 1.12)), kind, bevel, seed: rnd(), turn: ruin ? turn(rnd(-0.05, 0.05)) : undefined,
      });
    }
  }
  return out;
}

/** Round tower body, standing on y = 0. */
export function drum({ radius, around, courses, course, color, seed, kind, bevel = 0.018 }: Masonry & { radius: number; around: number }): Brick[] {
  const rnd = createRandom(seed);
  const height = courses * course;
  const depth = radius * 0.34;
  const width = 2 * radius * Math.tan(Math.PI / around);
  const out: Brick[] = [0, Math.PI / 4].map((yaw) => ({ at: [0, height / 2, 0], size: [radius * 1.32, height * 0.99, radius * 1.32], turn: turn(yaw), color: tone(color, 0.45), bevel: 0 }));
  for (let k = 0; k < courses; k++) for (let i = 0; i < around; i++) {
    const angle = ((i + (k % 2) / 2) / around) * TAU;
    const r = radius - depth / 2 + rnd(-0.02, 0.02) * radius;
    out.push({
      at: [r * Math.sin(angle), (k + 0.5) * course, r * Math.cos(angle)], size: [width * 0.97, course * 0.95, depth],
      turn: turn(angle), color: tone(color, rnd(0.84, 1.1)), kind, bevel, seed: rnd(),
    });
  }
  return out;
}

type Roof = { rows: number; tile: number; height: number; color: Vec3; seed: number };
const shingle = (rnd: ReturnType<typeof createRandom>, color: Vec3, at: Vec3, size: Vec3, yaw: number, lean: number, taper = 0): Brick => ({
  at, size, taper, kind: "roof", bevel: 0.008, seed: rnd(), color: tone(color, rnd(0.76, 1.14)),
  turn: turn(yaw + rnd(-0.03, 0.03), -(lean - 0.09) + rnd(-0.03, 0.03), rnd(-0.03, 0.03)),
});

/** Shingled cone, with its eaves at y = 0. */
export function cone({ radius, height, rows, tile, color, seed }: Roof & { radius: number }): Brick[] {
  const rnd = createRandom(seed);
  const lean = Math.atan2(radius, height);
  const length = Math.hypot(radius, height) / rows;
  const out: Brick[] = [0, Math.PI / 4].map((yaw) => ({ at: [0, height / 2, 0], size: [radius * 1.38, height, radius * 1.38], taper: 0.97, turn: turn(yaw), color: tone(color, 0.35), kind: "roof", bevel: 0 }));
  for (let j = 0; j < rows; j++) {
    const [low, high] = [radius * (1 - j / rows), radius * (1 - (j + 1) / rows)];
    const n = Math.max(6, Math.round((TAU * low) / tile));
    for (let i = 0; i < n; i++) {
      const angle = ((i + (j % 2) / 2) / n) * TAU;
      const r = (low + high) / 2;
      out.push(shingle(rnd, color, [r * Math.sin(angle), ((j + 0.5) / rows) * height, r * Math.cos(angle)],
        [((TAU * low) / n) * 1.04, length * 1.3, 0.12 * tile + 0.012], angle, lean, 1 - Math.max(high, 0.04 * radius) / low));
    }
  }
  return out;
}

/** Shingled gable roof with its ridge along X and its eaves at y = 0. */
export function gable({ length, width, height, rows, tile, color, seed }: Roof & { length: number; width: number }): Brick[] {
  const rnd = createRandom(seed);
  const lean = Math.atan2(width / 2, height);
  const slope = Math.hypot(width / 2, height) / rows;
  const n = Math.round(length / tile);
  const out: Brick[] = [];
  for (const side of [0, 1]) for (let j = 0; j < rows; j++) for (let i = 0; i < n + (j % 2); i++) {
    const z = (width / 2) * (1 - (j + 0.5) / rows);
    const x = ((i + 0.5 - (j % 2) / 2) / n - 0.5) * length;
    out.push(shingle(rnd, color, [x, ((j + 0.5) / rows) * height, side ? -z : z], [tile * 1.02, slope * 1.35, 0.045], side * Math.PI, lean));
  }
  for (let i = 0; i < n; i++) out.push({ at: [((i + 0.5) / n - 0.5) * length, height + 0.01, 0], size: [tile * 1.05, 0.07, 0.14], color: tone(color, rnd(0.8, 1)), kind: "roof", bevel: 0.025, seed: rnd() });
  return out;
}

/** Cloth that leaves its pole along local +Y. `fork` is how much the last segment narrows. */
export function cloth(at: Vec3, [width, length]: readonly [number, number], color: Vec3, yaw: number, pitch: number, roll: number, taper = 0.9): Brick[] {
  const rotation = turn(yaw, pitch, roll);
  const step = length / CLOTH_SEGMENTS;
  const [x, y, z, w] = rotation;
  const along: Vec3 = [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)];
  return Array.from({ length: CLOTH_SEGMENTS }, (_, i) => ({
    at: [0, 1, 2].map((k) => at[k]! + along[k]! * (i + 0.5) * step) as unknown as Vec3,
    size: [width, step, 0.012], color, kind: "cloth", turn: rotation, bevel: 0, seed: i, taper: i === CLOTH_SEGMENTS - 1 ? taper : 0,
  }));
}
