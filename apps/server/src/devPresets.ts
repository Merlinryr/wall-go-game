import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { DevPresetInfo } from "@wallgo/protocol";
import { apply, expire, newGame, parseNewGame, parseRuleCommand, type State } from "@wallgo/rules";

const SCENARIOS = new URL("../../../scenarios/", import.meta.url);
const SCENARIO_PREFIX = "scenario:";
const SEATS = ["ana", "ben", "chloe", "dan"];

const DRAFT = `
  ana place b2
  ben place a4
  ben place c4
  ana place d3
  ana place f3
  ben place e4
  ben place g5
  ana place g1`;
/** Six of the seven walls that split the board between D3 and D4. */
const LAST_WALL = `${DRAFT}
  ana move 0 b3
  ana wall s
  ben move 1 a4
  ben wall n
  ana move 3 d3
  ana wall s
  ben move 2 c4
  ben wall n
  ana move 4 f3
  ana wall s
  ben move 5 e4
  ben wall n
  ana move 7 g3`;

/** Same format as the files in `scenarios/`. */
const PRESETS: (DevPresetInfo & { script: string })[] = [
  { id: "place", label: "Placement start (2 players)", script: "new 2 1" },
  { id: "move-2p", label: "First move (2 players)", script: `new 2 1 ${DRAFT}` },
  { id: "wall-phase", label: "Wall after a move (2 players)", script: `new 2 1 ${DRAFT}\n ana move 0 b3` },
  {
    id: "wall-break-3p",
    label: "Wall Break ready (3 players)",
    script: `new 3 1
      ana place a1
      ben place g1
      chloe place c2
      chloe place d5
      ben place f1
      ana place b1
      ana move 0 a1
      ana wall s
      ben move 1 g1
      ben wall s
      chloe move 2 b2
      chloe wall n`,
  },
  { id: "timed", label: "First move, 30 s turns (2 players)", script: `new 2 1 turn=30 ${DRAFT}` },
  { id: "last-wall", label: "Last wall before the end (2 players)", script: `new 2 1 ${LAST_WALL}` },
  { id: "game-over", label: "Game over (2 players)", script: `new 2 1 ${LAST_WALL}\n ana wall s` },
];

export const DEV_PRESETS: DevPresetInfo[] = PRESETS.map(({ id, label }) => ({ id, label }));

export const listScenarios = (dir: string | URL = SCENARIOS): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".txt")).map((file) => file.slice(0, -4)).sort() : [];

/** `seatNames`: one name for each seat, humans first. Reseeds with `seed`. */
export const buildPresetState = (presetId: string, seatNames: string[], seed: number): State =>
  ({ ...replay(scriptOf(presetId), seatNames), rng: seed });

function scriptOf(presetId: string): string {
  if (presetId.startsWith(SCENARIO_PREFIX)) {
    const name = presetId.slice(SCENARIO_PREFIX.length);
    if (!listScenarios().includes(name)) throw new Error("Unknown scenario");
    return readFileSync(new URL(`${name}.txt`, SCENARIOS), "utf8");
  }
  const preset = PRESETS.find(({ id }) => id === presetId);
  if (!preset) throw new Error("Unknown preset");
  return preset.script;
}

function replay(script: string, seatNames: string[]): State {
  const [start, ...rest] = script.split("\n")
    .map((line) => line.replace(/#.*/, "").trim().toLowerCase())
    .filter((line) => line && !line.startsWith("expect"));
  const { count, seed, config } = parseNewGame(start);
  return rest.reduce(replayLine, newGame(seatNames.slice(0, count), seed, config));
}

function replayLine(state: State, line: string): State {
  if (line === "expire") return expire(state).state;
  const [seat = "", verb = "", ...args] = line.split(/\s+/);
  const step = apply(state, SEATS.indexOf(seat), parseRuleCommand(verb, args));
  if ("refused" in step) throw new Error(`${line}: ${step.refused}`);
  return step.state;
}
