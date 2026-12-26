import { parseArgs } from "node:util";
import { BOT_KINDS, DEFAULT_CONFIG, GAME_MODES, MAX_PLAYERS, MIN_PLAYERS, playBotGame, WALL_BREAK_MODES, type GameStats } from "@wallgo/rules";
import { NAMES } from "./console.ts";

const { values: { players, bots, seed, "wall-break": breaking, mode: chosen }, positionals: [count = "1000"] } = parseArgs({
  allowPositionals: true,
  options: {
    players: { type: "string", default: "3" },
    bots: { type: "string", default: "mixed" },
    seed: { type: "string", default: "1" },
    "wall-break": { type: "string", default: DEFAULT_CONFIG.wallBreak },
    mode: { type: "string", default: DEFAULT_CONFIG.mode },
  },
});

const games = Number(count);
const allSizes = Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i);
const sizes = allSizes.filter((size) => players === "all" || players === String(size));
const wallBreak = WALL_BREAK_MODES.find((entry) => entry === breaking);
const mode = GAME_MODES.find((entry) => entry === chosen);
const kinds = BOT_KINDS.filter((kind) => bots === "mixed" || bots === kind);
if (!(Number.isInteger(games) && games > 0) || !sizes.length || !kinds.length || !wallBreak || !mode || !Number.isInteger(Number(seed))) {
  console.error(`Write: node tools/sim.ts [1000] [--players ${allSizes.join("|")}|all] [--bots ${BOT_KINDS.join("|")}|mixed] [--seed 1] [--wall-break ${WALL_BREAK_MODES.join("|")}] [--mode ${GAME_MODES.join("|")}]`);
  process.exit(1);
}

const pct = (part: number, whole: number) => `${(whole ? (100 * part) / whole : 0).toFixed(1)}%`;
const mean = (all: GameStats[], value: (stats: GameStats) => number) => all.reduce((sum, stats) => sum + value(stats), 0) / all.length;

for (const size of sizes) {
  // Counts through every bot combination, so no seat gets easier rivals.
  const kindsOf = (game: number) => Array.from({ length: size }, (_, id) => kinds[Math.floor(game / kinds.length ** id) % kinds.length]!);
  const started = performance.now();
  const all = Array.from({ length: games }, (_, game) => playBotGame(NAMES.slice(0, size), Number(seed) + game, kindsOf(game), { ...DEFAULT_CONFIG, wallBreak, mode }).stats);
  const elapsed = Math.max(1, Math.round(performance.now() - started));

  // A shared win counts as an equal part of one win.
  const wonBy = (matches: (id: number, game: number) => boolean) =>
    all.reduce((sum, { winners }, game) => sum + winners.filter((id) => matches(id, game)).length / winners.length, 0);
  const seatsOf = (kind: string) => all.reduce((sum, _, game) => sum + kindsOf(game).filter((entry) => entry === kind).length, 0);
  const turns = all.map((stats) => stats.turns);

  console.log(`
${games} games, ${size} players, ${bots} bots, ${mode} mode, wall break ${wallBreak}, ${elapsed} ms (${Math.round((games * 1000) / elapsed)} games/s)
  Wins per seat         ${NAMES.slice(0, size).map((name, seat) => `${name} ${pct(wonBy((id) => id === seat), games)}`).join(" · ")}
  Wins per bot seat     ${kinds.map((kind) => `${kind} ${pct(wonBy((id, game) => kindsOf(game)[id] === kind), seatsOf(kind))}`).join(" · ")}
  Shared wins           ${pct(all.filter(({ winners }) => winners.length > 1).length, games)}
  Turns                 ${mean(all, (s) => s.turns).toFixed(1)} average, ${Math.min(...turns)} to ${Math.max(...turns)}
  Walls at the end      ${mean(all, (s) => s.walls).toFixed(1)}
  Score spread          ${mean(all, (s) => s.spread).toFixed(1)} cells
  Skips / wall breaks   ${mean(all, (s) => s.skips).toFixed(2)} / ${mean(all, (s) => s.breaks).toFixed(2)} per game
  Runes / powers / holes ${mean(all, (s) => s.runes).toFixed(2)} / ${mean(all, (s) => s.powers).toFixed(2)} / ${mean(all, (s) => s.holes).toFixed(2)} per game`);
}
