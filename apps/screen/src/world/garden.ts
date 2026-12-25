import { createRandom, noise2, smooth, type Random } from "../utils/random.ts";
import { CORNER, CORNER_RADIUS, STAGE_HALF } from "./board.ts";
import { cone, drum, gable, mix, place, rgb, tone, turn, wall, type Brick, type Vec3 } from "./bricks.ts";

/** Blade: root 3, height | yaw, width, tint, lean. */
export const BLADE_FLOATS = 8;
/** Leaf: base 3, size | axis 3, width | shading normal 3, sway | sRGB 3, gloss. */
export const LEAF_FLOATS = 16;
/** Ground vertex: position 3, normal 3, dirt, pond. */
const GROUND_FLOATS = 8;
export const WATER_LEVEL = -0.66;

const GROUND = -0.5;
const REACH = 120;
const GRID = 220;
const BLADES = 260_000;
const GROOVE_BLADES = 9_000;
const TAU = 2 * Math.PI;
const POND = { x: -8.4, z: 3.6, r: 2.7 };
const COTTAGE = { x: 7.6, z: -7.4, yaw: -0.55 };

type Circle = { x: number; z: number; r: number };
type Point = readonly [number, number];

/** Math.hypot is about ten times slower, and this runs millions of times. */
const hypot = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
const unit = (v: Vec3): Vec3 => tone(v, 1 / (hypot(...v) || 1));
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const direction = (rnd: Random): Vec3 => {
  const [y, a] = [rnd(-1, 1), rnd(0, TAU)];
  const r = Math.sqrt(1 - y * y);
  return [r * Math.cos(a), y, r * Math.sin(a)];
};

/** 0 in the middle of the pond, 1 on its shore. */
const pondDistance = (x: number, z: number) => hypot(x - POND.x, z - POND.z) / (POND.r * (0.82 + 0.36 * noise2(x * 0.5 + 9, z * 0.5)));

function height(x: number, z: number) {
  const d = Math.max(Math.abs(x), Math.abs(z));
  const roll = smooth(5, 15, d) * 1.5 * (noise2(x * 0.16 + 40, z * 0.16) - 0.4);
  const hills = smooth(16, 70, d) * 11 * noise2(x * 0.045, z * 0.045 + 7);
  const shore = pondDistance(x, z);
  const flat = Math.min(smooth(1, 2, shore), smooth(2.4, 4.5, hypot(x - COTTAGE.x, z - COTTAGE.z)));
  return GROUND + (roll + hills) * flat + 0.07 * noise2(x * 0.9, z * 0.9) * smooth(4.4, 6, d) - 0.75 * smooth(1.05, 0.45, shore);
}

const PATHS: Point[][] = [
  [[0, 4.6], [0.25, 6], [-0.5, 7.8], [0.4, 10], [1.9, 13], [1.2, 18], [3, 30]],
  [[0.1, 6.4], [2.6, 6.9], [5.4, 5.7], [6.6, 2.6], [6.4, -1], [6.7, -4.2], [7, -5.9]],
];
function pathDistance(x: number, z: number) {
  let best = Infinity;
  for (const path of PATHS) for (let i = 1; i < path.length; i++) {
    const [[ax, az], [bx, bz]] = [path[i - 1]!, path[i]!];
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}
const dirt = (x: number, z: number) => Math.max(
  smooth(0.62, 0.28, pathDistance(x, z) + 0.35 * (noise2(x * 1.7, z * 1.7) - 0.5)),
  smooth(1.22, 1, pondDistance(x, z)),
);

function buildGround() {
  const side = GRID + 1;
  const vertices = new Float32Array(side * side * GROUND_FLOATS);
  const indices = new Uint32Array(GRID * GRID * 6);
  // Cells grow with the distance from the board.
  const at = (i: number) => { const s = (2 * i) / GRID - 1; return Math.sign(s) * (14 * Math.abs(s) + (REACH - 14) * Math.abs(s) ** 4); };
  for (let j = 0, v = 0; j < side; j++) for (let i = 0; i < side; i++, v += GROUND_FLOATS) {
    const [x, z] = [at(i), at(j)];
    const e = 0.08;
    const n = unit([height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)]);
    vertices.set([x, height(x, z), z, ...n, dirt(x, z), pondDistance(x, z) < 1.5 ? 1 : 0], v);
  }
  for (let j = 0, k = 0; j < GRID; j++) for (let i = 0; i < GRID; i++, k += 6) {
    const a = j * side + i;
    indices.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], k);
  }
  return { vertices, indices };
}

/** Bitmap of the blocked ground, so that each blade needs one lookup. */
function rasterize(blockers: Circle[]) {
  const [half, cell] = [35, 0.1];
  const side = (2 * half) / cell;
  const map = new Uint8Array(side * side);
  const at = (v: number) => Math.floor((v + half) / cell);
  for (const { x, z, r } of blockers) for (let j = at(z - r); j <= at(z + r); j++) for (let i = at(x - r); i <= at(x + r); i++) {
    if (i >= 0 && j >= 0 && i < side && j < side && hypot((i + 0.5) * cell - half - x, (j + 0.5) * cell - half - z) < r) map[j * side + i] = 1;
  }
  return (x: number, z: number) => map[at(z) * side + at(x)] === 1;
}

function buildBlades(blockers: Circle[]) {
  const rnd = createRandom(7);
  const out = new Float32Array((BLADES + GROOVE_BLADES) * BLADE_FLOATS);
  const covered = rasterize(blockers);
  const edge = STAGE_HALF + 0.02;
  let n = 0;
  while (n < BLADES) {
    const [x, z] = [rnd(-34, 34), rnd(-34, 34)];
    const d = hypot(x, z);
    const density = d < 10 ? 1 : (10 / d) ** 2.4;
    if (rnd() > density || Math.max(Math.abs(x), Math.abs(z)) < edge) continue;
    if (covered(x, z)) continue;
    const bare = dirt(x, z);
    if (bare > rnd(0.15, 0.6)) continue;
    const patch = noise2(x * 0.45 + 3, z * 0.45);
    const tall = (0.13 + 0.24 * patch ** 1.5) * (1 - 0.55 * bare) * rnd(0.7, 1.25);
    out.set([x, height(x, z) - 0.01, z, tall, rnd(0, TAU), rnd(0.012, 0.021) / Math.sqrt(density), rnd(), rnd(0.15, 0.75)], n++ * BLADE_FLOATS);
  }
  // Short tufts between the flagstones.
  for (let i = 0; i < GROOVE_BLADES;) {
    const [line, along] = [Math.floor(rnd(0, 8)) - 3.5, rnd(-3.5, 3.5)];
    const [x, z] = rnd() < 0.5 ? [line + rnd(-0.06, 0.06), along] : [along, line + rnd(-0.06, 0.06)];
    if (noise2(x * 1.3 + 20, z * 1.3) < rnd(0.35, 0.75)) continue;
    out.set([x, -0.06, z, rnd(0.05, 0.11), rnd(0, TAU), 0.012, rnd(), rnd(0.2, 0.9)], (n + i++) * BLADE_FLOATS);
  }
  return out;
}

type Leaf = { at: Vec3; size: number; axis: Vec3; width?: number; normal: Vec3; sway?: number; color: Vec3; gloss?: number };
type Sphere = { c: Vec3; r: number };

/** Leafy volume: a dark core that stops light, and leaves over the surface of the spheres. */
function foliage(leaves: Leaf[], bricks: Brick[], rnd: Random, spheres: Sphere[], count: number, size: number, colors: readonly Vec3[], sway: number) {
  const weights = spheres.map(({ r }) => r * r);
  const total = weights.reduce((a, b) => a + b, 0);
  const low = Math.min(...spheres.map(({ c, r }) => c[1] - r));
  const high = Math.max(...spheres.map(({ c, r }) => c[1] + r));
  const center = tone(spheres.reduce<Vec3>((sum, { c }) => add(sum, c), [0, 0, 0]), 1 / spheres.length);
  for (const { c, r } of spheres) {
    bricks.push({ at: c, size: [r * 1.2, r * 1.2, r * 1.2], bevel: r * 0.36, color: tone(colors[0]!, 0.85), kind: "moss", turn: turn(rnd(0, 3), rnd(0, 3)), seed: rnd() });
  }
  for (const [k, { c, r }] of spheres.entries()) for (let i = 0; i < (count * weights[k]!) / total; i++) {
    const d = direction(rnd);
    const at = add(c, d, r * rnd(0.78, 1.04));
    if (spheres.some((o, m) => m !== k && hypot(at[0] - o.c[0], at[1] - o.c[1], at[2] - o.c[2]) < o.r * 0.8)) continue;
    const lift = (at[1] - low) / (high - low);
    const color = mix(colors[Math.floor(rnd(0, colors.length))]!, colors[k % colors.length]!, 0.6);
    leaves.push({
      at, size: size * rnd(0.7, 1.25), width: 0.52, sway, gloss: 0.25,
      axis: unit(add(add(d, direction(rnd), 0.9), [0, -0.35, 0])),
      normal: unit(add(tone(d, 0.75), unit(add(at, center, -1)), 0.6)),
      color: tone(color, (0.72 + 0.34 * lift) * rnd(0.86, 1.12)),
    });
  }
}

const GREENS: readonly (readonly Vec3[])[] = [
  [rgb(0x5f8a35), rgb(0x79a03c), rgb(0x8fae45)],
  [rgb(0x3f7040), rgb(0x558749), rgb(0x6f9a4c)],
  [rgb(0x86993a), rgb(0xa8ac44), rgb(0xc0b04a)],
];
const AUTUMN: readonly (readonly Vec3[])[] = [
  [rgb(0xc4632e), rgb(0xdc8138), rgb(0xe6a24a)],
  [rgb(0xcf6f72), rgb(0xe08d8a), rgb(0xeeb0a2)],
];

function tree(leaves: Leaf[], bricks: Brick[], rnd: Random, x: number, z: number, scale: number, colors: readonly Vec3[], count: number, leaf: number) {
  const y = height(x, z);
  const trunk = 0.95 * scale;
  const [lean, yaw] = [rnd(-0.08, 0.08), rnd(0, TAU)];
  bricks.push({ at: [x, y + trunk / 2 - 0.1, z], size: [0.3 * scale, trunk + 0.5, 0.3 * scale], bevel: 0.07 * scale, taper: 0.45, color: rgb(0x7a5a3e), kind: "wood", turn: turn(yaw, lean, lean), seed: rnd() });
  const crown: Vec3 = [x, y + trunk + 0.75 * scale, z];
  const spheres: Sphere[] = [{ c: crown, r: 0.82 * scale }, { c: add(crown, [0, 0.62 * scale, 0]), r: 0.6 * scale }];
  for (let i = 0; i < 5; i++) {
    const a = yaw + (i / 5) * TAU;
    spheres.push({ c: add(crown, [Math.cos(a) * 0.6 * scale, rnd(-0.32, 0.22) * scale, Math.sin(a) * 0.6 * scale]), r: rnd(0.44, 0.6) * scale });
  }
  foliage(leaves, bricks, rnd, spheres, count, leaf, colors, 0.7);
}

function bush(leaves: Leaf[], bricks: Brick[], rnd: Random, x: number, z: number, scale: number, colors: readonly Vec3[], blossom?: Vec3) {
  const y = height(x, z);
  const spheres: Sphere[] = Array.from({ length: 4 }, (_, i) => {
    const a = (i / 4) * TAU + rnd(-0.4, 0.4);
    const r = rnd(0.26, 0.42) * scale;
    return { c: [x + Math.cos(a) * 0.3 * scale, y + r * 0.7, z + Math.sin(a) * 0.3 * scale] as Vec3, r };
  });
  spheres.push({ c: [x, y + 0.42 * scale, z], r: 0.4 * scale });
  foliage(leaves, bricks, rnd, spheres, 2600 * scale, 0.1, colors, 0.35);
  if (blossom) for (let i = 0; i < 26 * scale; i++) {
    const { c, r } = spheres[Math.floor(rnd(0, 5))]!;
    const d = unit(add(direction(rnd), [0, 0.7, 0]));
    daisy(leaves, rnd, add(c, d, r * 1.06), d, 0.05, blossom, 0.35);
  }
}

function daisy(leaves: Leaf[], rnd: Random, at: Vec3, up: Vec3, size: number, color: Vec3, sway: number) {
  const u = unit([up[1], -up[0], 0.01]);
  const v: Vec3 = [up[1] * u[2] - up[2] * u[1], up[2] * u[0] - up[0] * u[2], up[0] * u[1] - up[1] * u[0]];
  const spin = rnd(0, TAU);
  for (let i = 0; i < 6; i++) {
    const a = spin + (i / 6) * TAU;
    leaves.push({ at, size, width: 0.62, axis: unit(add(add(tone(u, Math.cos(a)), v, Math.sin(a)), up, 0.25)), normal: up, sway, color: tone(color, rnd(0.92, 1.05)) });
  }
  leaves.push({ at: add(add(at, up, 0.012), u, -0.2 * size), size: size * 0.42, width: 1, axis: u, normal: up, sway, color: rgb(0xf6c544) });
}

const stem = (leaves: Leaf[], at: Vec3, tall: number, sway: number, width = 0.05) =>
  leaves.push({ at, size: tall, width, axis: [0, 1, 0], normal: [0, 1, 0], sway, color: rgb(0x5d8038) });

function meadowFlower(leaves: Leaf[], rnd: Random, x: number, z: number, color: Vec3) {
  const [y, tall] = [height(x, z), rnd(0.2, 0.36)];
  stem(leaves, [x, y, z], tall, 0.4);
  daisy(leaves, rnd, [x, y + tall, z], unit([rnd(-0.4, 0.4), 1, rnd(-0.4, 0.4)]), rnd(0.045, 0.065), color, 0.4);
}

/** Lupin: a spike of petals that fades to its tip. */
function lupin(leaves: Leaf[], rnd: Random, x: number, z: number, color: Vec3) {
  const [y, tall] = [height(x, z), rnd(0.42, 0.78)];
  stem(leaves, [x, y, z], tall, 0.5, 0.035);
  for (let i = 0; i < 6; i++) {
    const a = rnd(0, TAU);
    leaves.push({ at: [x, y + rnd(0.02, 0.12), z], size: rnd(0.12, 0.2), width: 0.28, axis: unit([Math.cos(a), 0.8, Math.sin(a)]), normal: [0, 1, 0], sway: 0.3, color: rgb(0x6c9440), gloss: 0.2 });
  }
  for (let i = 0; i < 30; i++) {
    const [t, a] = [i / 30, i * 2.39996];
    const out: Vec3 = [Math.cos(a), 0.55, Math.sin(a)];
    leaves.push({ at: [x, y + tall * (0.36 + 0.64 * t), z], size: 0.068 * (1 - 0.65 * t), width: 0.75, axis: unit(out), normal: unit([out[0], 0.9, out[2]]), sway: 0.5, color: mix(color, rgb(0xf0e6ff), 0.5 * (1 - t) * rnd(0.3, 1)) });
  }
}

/** Ivy that climbs a round wall from `base`. */
function ivy(leaves: Leaf[], rnd: Random, base: Vec3, radius: number, tall: number, facing: number) {
  for (let strand = 0; strand < 6; strand++) {
    let a = facing + rnd(-0.55, 0.55);
    for (let y = 0, top = tall * rnd(0.4, 1); y < top; y += 0.03) {
      a += rnd(-0.07, 0.07);
      const n: Vec3 = [Math.sin(a), 0, Math.cos(a)];
      const spread = rnd(-0.1, 0.1);
      leaves.push({
        at: add([base[0] - n[2] * spread, base[1] + y, base[2] + n[0] * spread], n, radius + rnd(0.02, 0.06)), size: rnd(0.06, 0.12) * (1 - (0.4 * y) / tall), width: 0.72,
        axis: unit([n[2] * rnd(-1, 1) + n[0] * 0.3, rnd(-1, 0.3), n[0] * rnd(-1, 1) + n[2] * 0.3]), normal: unit(add(n, [0, 0.5, 0])), sway: 0.05, gloss: 0.4,
        color: tone(rgb(0x5c8a38), rnd(0.7, 1.2)),
      });
    }
  }
}

const rock = (rnd: Random, x: number, z: number, size: number): Brick => ({
  at: [x, height(x, z) + size * 0.14, z], size: [size * rnd(0.8, 1.3), size * rnd(0.55, 0.8), size * rnd(0.8, 1.2)], bevel: size * 0.17,
  color: tone(rgb(0xa39d8f), rnd(0.85, 1.1)), kind: "rock", turn: turn(rnd(0, TAU), rnd(-0.2, 0.2), rnd(-0.2, 0.2)), seed: rnd(),
});

function lantern(x: number, z: number, yaw: number): Brick[] {
  const wood = rgb(0x6b4a30);
  return place([
    { at: [0, 0.55, 0], size: [0.07, 1.2, 0.07], color: wood, kind: "wood" },
    { at: [0.16, 1.1, 0], size: [0.42, 0.05, 0.05], color: wood, kind: "wood" },
    { at: [0.08, 0.98, 0], size: [0.035, 0.26, 0.035], color: wood, kind: "wood", turn: turn(0, 0, -0.8) },
    { at: [0.3, 0.92, 0], size: [0.1, 0.13, 0.1], color: rgb(0xffbe62), kind: "glow", glow: 3.5 },
    { at: [0.3, 1.02, 0], size: [0.17, 0.07, 0.17], color: rgb(0x8d4a32), kind: "roof", taper: 0.7 },
    { at: [0.3, 0.845, 0], size: [0.13, 0.025, 0.13], color: rgb(0x5a4632), kind: "wood", bevel: 0.006 },
  ], [x, height(x, z), z], yaw);
}

function cottage(): Brick[] {
  const [length, depth, stone, tall] = [2.9, 1.9, 0.6, 1.5];
  const cream = rgb(0xeadfc2);
  const wood = rgb(0x74502f);
  const roof = rgb(0xb0603a);
  const lit = (at: Vec3, yaw: number, w = 0.32, h = 0.4): Brick[] => place([
    { at: [0, 0, 0], size: [w, h, 0.05], color: rgb(0xffc56e), kind: "glow", glow: 1.4 },
    ...[-1, 1].flatMap((s): Brick[] => [
      { at: [s * (w / 2 + 0.02), 0, 0.02], size: [0.05, h + 0.1, 0.07], color: wood, kind: "wood" },
      { at: [0, s * (h / 2 + 0.02), 0.02], size: [w + 0.14, 0.05, 0.08], color: wood, kind: "wood" },
      { at: [s * (w / 2 + 0.13), 0, 0.03], size: [0.16, h, 0.03], color: rgb(0x4f7d86), kind: "wood", turn: turn(s * -0.25) },
    ]),
  ], at, yaw);
  const out: Brick[] = [
    { at: [0, tall / 2, 0], size: [length, tall, depth], color: cream, kind: "plaster" },
    ...[-1, 1].flatMap((s) => [
      ...place(wall({ length, depth: 0.12, unit: 0.3, courses: 4, course: stone / 4, color: rgb(0xb4a78f), seed: 610 + s }), [0, 0, (s * depth) / 2]),
      ...place(wall({ length: depth, depth: 0.12, unit: 0.3, courses: 4, course: stone / 4, color: rgb(0xb4a78f), seed: 620 + s }), [(s * length) / 2, 0, 0], Math.PI / 2),
      // The gable triangle: a flat box that narrows to a point.
      { at: [(s * length) / 2 - s * 0.05, tall + 0.62, 0], size: [depth, 1.24, 0.1], taper: 0.99, turn: turn(Math.PI / 2), color: cream, kind: "plaster", bevel: 0 } satisfies Brick,
      ...[-1, 1].map((e): Brick => ({ at: [(s * length) / 2, tall / 2, (e * depth) / 2], size: [0.13, tall, 0.13], color: wood, kind: "wood" })),
      { at: [0, tall - 0.04, (s * depth) / 2], size: [length, 0.12, 0.1], color: wood, kind: "wood" } satisfies Brick,
      ...[-0.36, 0.05, 0.42].map((x): Brick => ({ at: [x * length, (tall + stone) / 2, (s * depth) / 2], size: [0.09, tall - stone, 0.06], color: wood, kind: "wood" })),
    ]),
    ...place(gable({ length: length + 0.5, width: depth + 0.75, height: 1.5, rows: 10, tile: 0.19, color: roof, seed: 630 }), [0, tall - 0.22, 0]),
    ...place(drum({ radius: 0.2, around: 7, courses: 9, course: 0.12, color: rgb(0xb9a48a), seed: 640 }), [0.8, tall + 0.35, -0.4]),
    ...lit([-0.62, 1.02, depth / 2 + 0.03], 0), ...lit([0.72, 1.02, depth / 2 + 0.03], 0), ...lit([length / 2 + 0.03, 1.05, 0], Math.PI / 2),
    { at: [0.12, 0.42, depth / 2 + 0.05], size: [0.42, 0.84, 0.08], color: rgb(0x855a35), kind: "wood" },
    { at: [0.12, 0.88, depth / 2 + 0.06], size: [0.6, 0.12, 0.14], color: rgb(0xc4b8a0) },
  ];
  const [r, courses] = [0.82, 15];
  const keep = [
    ...drum({ radius: r, around: 16, courses, course: 0.17, color: rgb(0xd8ccb0), seed: 650 }),
    ...place(cone({ radius: r + 0.3, height: 1.7, rows: 12, tile: 0.19, color: tone(roof, 1.05), seed: 660 }), [0, courses * 0.17, 0]),
    { at: [0, courses * 0.17 + 1.78, 0], size: [0.08, 0.22, 0.08], color: rgb(0xe0b050), kind: "gold", bevel: 0.03 } satisfies Brick,
    ...[-0.5, 0.45].flatMap((yaw) => lit([Math.sin(yaw) * r, 1.95, Math.cos(yaw) * r], yaw, 0.24, 0.34)),
  ];
  out.push(...place(keep, [-length / 2 - 0.5, 0, 0.1]));
  return place(out, [COTTAGE.x, height(COTTAGE.x, COTTAGE.z) - 0.05, COTTAGE.z], COTTAGE.yaw);
}

/** Meadow around the castle: one seeded, static description of every plant, stone and building. */
export function buildGarden() {
  const rnd = createRandom(42);
  const leaves: Leaf[] = [];
  const bricks: Brick[] = [...cottage(), ...lantern(-0.95, 5.3, 0), ...lantern(5.7, -4.3, 0.6), ...lantern(-5.6, 4.9, -0.7)];
  const blockers: Circle[] = [{ x: COTTAGE.x, z: COTTAGE.z, r: 1.5 }];
  const clear = (x: number, z: number, r: number) =>
    Math.max(Math.abs(x), Math.abs(z)) > STAGE_HALF + r && pathDistance(x, z) > 0.3 + r && pondDistance(x, z) > 1.1 + r * 0.3
    && hypot(x - COTTAGE.x, z - COTTAGE.z) > 2 + r && blockers.every((c) => hypot(x - c.x, z - c.z) > (c.r + r) * 0.8);

  // Stepping stones
  for (const path of PATHS) for (let i = 1; i < path.length; i++) {
    const [[ax, az], [bx, bz]] = [path[i - 1]!, path[i]!];
    const n = Math.round(hypot(bx - ax, bz - az) / 0.42);
    for (let k = 0; k < n; k++) {
      const [x, z] = [ax + ((bx - ax) * k) / n + rnd(-0.14, 0.14), az + ((bz - az) * k) / n + rnd(-0.08, 0.08)];
      if (hypot(x, z) > 16) continue;
      bricks.push({ at: [x, height(x, z) + 0.005, z], size: [rnd(0.26, 0.42), 0.07, rnd(0.22, 0.34)], bevel: 0.03, color: tone(rgb(0xbdb39d), rnd(0.85, 1.1)), turn: turn(rnd(0, TAU)), seed: rnd() });
    }
  }

  // Ruined garden walls
  const ruins: { from: Point; to: Point }[] = [{ from: [-6.3, -5.6], to: [-3.2, -7.1] }, { from: [-6.5, -5.2], to: [-7.6, -2.4] }, { from: [6.6, 7.6], to: [9.2, 5.6] }];
  ruins.forEach(({ from: [ax, az], to: [bx, bz] }, i) => {
    const length = hypot(bx - ax, bz - az);
    const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
    bricks.push(...place(wall({ length, depth: 0.24, unit: 0.34, courses: 5, course: 0.16, color: rgb(0xc08a66), seed: 700 + i, ruin: 0.75 }), [x, height(x, z) - 0.06, z], -Math.atan2(bz - az, bx - ax)));
    for (let k = 0; k <= 8; k++) blockers.push({ x: ax + ((bx - ax) * k) / 8, z: az + ((bz - az) * k) / 8, r: 0.16 });
  });

  // Rocks: the pond shore, then loose groups
  for (let i = 0; i < 17; i++) {
    const a = (i / 17) * TAU + rnd(-0.12, 0.12);
    let r = POND.r * 0.7;
    while (pondDistance(POND.x + Math.cos(a) * r, POND.z + Math.sin(a) * r) < 1.05) r += 0.05;
    const [x, z, size] = [POND.x + Math.cos(a) * r, POND.z + Math.sin(a) * r, rnd(0.3, 0.75)];
    bricks.push(rock(rnd, x, z, size));
    blockers.push({ x, z, r: size * 0.4 });
  }
  for (let i = 0; i < 34; i++) {
    const [a, d] = [rnd(0, TAU), rnd(5.6, 20)];
    const [x, z, size] = [Math.cos(a) * d, Math.sin(a) * d, rnd(0.25, 1)];
    if (!clear(x, z, size * 0.5)) continue;
    bricks.push(rock(rnd, x, z, size), rock(rnd, x + size * 0.55, z + rnd(-0.3, 0.3) * size, size * 0.5));
    blockers.push({ x, z, r: size * 0.45 });
  }

  // Trees: a detailed near ring, then a forest of simpler ones
  const framing: Point[] = [[-8.8, -6.4], [-1.7, -8.2], [1.9, -7.7], [-10.2, -1.6], [10.2, 0.6], [-5.6, -9.4], [10.4, 7]];
  for (let i = 0, tries = 0; i < 19 && tries < 400; tries++) {
    const [a, d] = [rnd(0, TAU), rnd(10.2, 15.5)];
    const [x, z] = framing[tries] ?? [Math.cos(a) * d, Math.sin(a) * d];
    if (!clear(x, z, 1)) continue;
    const warm = rnd() < 0.36;
    tree(leaves, bricks, rnd, x, z, framing[tries] ? rnd(0.72, 0.9) : rnd(0.95, 1.4), warm ? AUTUMN[i % 2]! : GREENS[i % 3]!, 4200, 0.135);
    blockers.push({ x, z, r: 0.9 });
    i++;
  }
  for (let i = 0, tries = 0; i < 95 && tries < 2000; tries++) {
    const [a, d] = [rnd(0, TAU), 16 + 34 * rnd() ** 1.3];
    const [x, z] = [Math.cos(a) * d, Math.sin(a) * d];
    if (!clear(x, z, 1.1)) continue;
    tree(leaves, bricks, rnd, x, z, rnd(1.3, 2.2), rnd() < 0.3 ? AUTUMN[i % 2]! : GREENS[i % 3]!, 650, 0.42);
    blockers.push({ x, z, r: 1.2 });
    i++;
  }

  // Bushes hug the castle first, then spread over the meadow
  const blossoms = [undefined, rgb(0xfff4ea), undefined, rgb(0xf2a0b8), rgb(0xf4d65c)];
  for (const [x, z, scale] of [[-5.1, 2.2, 1], [-5, -1.6, 0.8], [5, 3.6, 0.9], [5, -2.4, 0.7], [-2.6, -5, 0.95], [1.8, -5.1, 1.1], [-2.2, 5.1, 0.75], [2.1, 5.05, 0.8], [3.3, -5.2, 0.7]] as const) {
    bush(leaves, bricks, rnd, x, z, scale, GREENS[Math.floor(rnd(0, 3))]!, blossoms[Math.floor(rnd(0, 5))]);
    blockers.push({ x, z, r: 0.42 * scale });
  }
  for (let i = 0, tries = 0; i < 34 && tries < 600; tries++) {
    const [a, d] = [rnd(0, TAU), rnd(6, 17)];
    const [x, z, scale] = [Math.cos(a) * d, Math.sin(a) * d, rnd(0.7, 1.5)];
    if (!clear(x, z, 0.5 * scale)) continue;
    bush(leaves, bricks, rnd, x, z, scale, rnd() < 0.15 ? AUTUMN[0]! : GREENS[i % 3]!, blossoms[i % 5]);
    blockers.push({ x, z, r: 0.45 * scale });
    i++;
  }

  // Flowers grow in drifts
  const petals = [rgb(0xfdfaf0), rgb(0xf8d95a), rgb(0xf08aa4), rgb(0xfdfaf0), rgb(0xe8663c)];
  const spikes = [rgb(0x6d4bd0), rgb(0x8f5fe0), rgb(0x5a62d8), rgb(0xd878c0)];
  for (let i = 0; i < 80; i++) {
    const [a, d] = [rnd(0, TAU), 5.2 + 11 * rnd() ** 1.5];
    const [cx, cz, tall] = [Math.cos(a) * d, Math.sin(a) * d, i % 3 === 0];
    for (let k = 0; k < 13; k++) {
      const [x, z] = [cx + rnd(-0.6, 0.6), cz + rnd(-0.6, 0.6)];
      if (!clear(x, z, 0.06)) continue;
      if (tall) lupin(leaves, rnd, x, z, spikes[i % 4]!);
      else meadowFlower(leaves, rnd, x, z, petals[i % 5]!);
    }
  }

  // Reeds and lily pads
  for (let i = 0; i < 420; i++) {
    const [x, z] = [POND.x + rnd(-3.2, 3.2), POND.z + rnd(-3.2, 3.2)];
    const shore = pondDistance(x, z);
    if (shore > 0.74 && shore < 0.98 && noise2(x * 1.4, z * 1.4 + 5) > 0.52) {
      leaves.push({ at: [x, height(x, z), z], size: rnd(0.5, 0.95), width: 0.045, axis: unit([rnd(-0.25, 0.25), 1, rnd(-0.25, 0.25)]), normal: unit([0, 1, 0.4]), sway: 0.6, color: tone(rgb(0x7d9a45), rnd(0.8, 1.15)), gloss: 0.2 });
    }
    if (shore < 0.68 && noise2(x * 0.9 + 30, z * 0.9) > 0.6) {
      const spin = rnd(0, TAU);
      for (let k = 0; k < 5; k++) {
        const b = spin + k * 1.1;
        leaves.push({ at: [x, WATER_LEVEL + 0.012, z], size: 0.15, width: 1.15, axis: [Math.cos(b), 0.03, Math.sin(b)], normal: [0, 1, 0], color: rgb(0x6f9c4a), gloss: 0.5 });
      }
      if (i % 5 === 0) daisy(leaves, rnd, [x, WATER_LEVEL + 0.04, z], [0, 1, 0], 0.09, rgb(0xf7c3d6), 0);
    }
  }

  for (const [sx, sz, facing] of [[-1, 1, -0.2], [1, 1, 1.2], [-1, -1, -1.4], [1, -1, 1.9]] as const) ivy(leaves, rnd, [sx * CORNER, GROUND, sz * CORNER], CORNER_RADIUS, 1.5, facing);
  const [c, s] = [Math.cos(COTTAGE.yaw), Math.sin(COTTAGE.yaw)];
  ivy(leaves, rnd, [COTTAGE.x - 1.95 * c + 0.1 * s, height(COTTAGE.x, COTTAGE.z), COTTAGE.z + 1.95 * s + 0.1 * c], 0.82, 2.3, 0.1);

  const packed = new Float32Array(leaves.length * LEAF_FLOATS);
  leaves.forEach(({ at, size, axis, width = 0.5, normal, sway = 0, color, gloss = 0 }, i) => packed.set([...at, size, ...axis, width, ...normal, sway, ...color, gloss], i * LEAF_FLOATS));
  return { ground: buildGround(), blades: buildBlades(blockers), leaves: packed, bricks };
}
