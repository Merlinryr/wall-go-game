import { seededRandom } from "hephaestos-core/utils";

/** Seeded, so the scenery is the same on every load. */
export function createRandom(seed: number) {
  const next = seededRandom(Math.imul(seed, 0x9e3779b1)); // close seeds must not start alike
  return (min = 0, max = 1) => min + (max - min) * next();
}
export type Random = ReturnType<typeof createRandom>;

const lattice = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Smooth value noise in 0..1. */
export function noise2(x: number, y: number) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
  const row = (k: number) => lattice(i, k) * (1 - u) + lattice(i + 1, k) * u;
  return row(j) * (1 - v) + row(j + 1) * v;
}

export function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
