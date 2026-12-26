import { configValid } from "./engine.ts";
import { BLAST_LINES, DEFAULT_CONFIG, DIRS, type Cell, type Command, type Dir, type GameConfig, type GameMode, type WallBreakMode } from "./types.ts";

const COLUMNS = "ABCDEFG";

export const cellName = ({ r, c }: Cell): string => `${COLUMNS[c]}${r + 1}`;

export function parseCell(text = ""): Cell {
  if (!/^[a-g][1-7]$/i.test(text)) throw new Error(`Write a cell from a1 to g7, not "${text}"`);
  return { r: Number(text[1]) - 1, c: COLUMNS.indexOf(text[0]!.toUpperCase()) };
}

function parsePiece(text = ""): number {
  if (!/^\d$/.test(text)) throw new Error(`Write a piece number, not "${text}"`);
  return Number(text);
}

function parseDir(text = ""): Dir {
  const dir = DIRS.find((entry) => entry === text.toUpperCase());
  if (!dir) throw new Error(`Write a side: n, e, s or w, not "${text}"`);
  return dir;
}

/** Parses the first line of a scenario. */
export function parseNewGame(line = ""): { count: number; seed: number; config: GameConfig } {
  const [, count, seed, turn, wallBreak, mode] = /^new (\d) (-?\d+)(?: turn=(\d+))?(?: break=(\w+))?(?: mode=(\w+))?$/.exec(line) ?? [];
  const config: GameConfig = {
    turnSeconds: turn ? Number(turn) : DEFAULT_CONFIG.turnSeconds,
    wallBreak: (wallBreak as WallBreakMode | undefined) ?? DEFAULT_CONFIG.wallBreak,
    mode: (mode as GameMode | undefined) ?? DEFAULT_CONFIG.mode,
  };
  if (!count || !configValid(config)) throw new Error("A scenario must start with: new <players> <seed> [turn=<n>] [break=<off|auto|on>] [mode=<classic|runes|powers|collapse>]");
  return { count: Number(count), seed: Number(seed), config };
}

/** Shared parser for scenario replay and the terminal CLI. */
export function parseRuleCommand(verb: string, args: string[]): Command {
  switch (verb) {
    case "place": return { type: "place", ...parseCell(args[0]) };
    case "move": return { type: "move", piece: parsePiece(args[0]), to: parseCell(args[1]) };
    case "break": return { type: "breakWall", piece: parsePiece(args[0]), dir: parseDir(args[1]) };
    case "wall": return { type: "wall", dir: parseDir(args[0]) };
    case "undo": return { type: "undo" };
    case "push": return { type: "push", piece: parsePiece(args[0]), dir: parseDir(args[1]) };
    case "blast": {
      const line = BLAST_LINES.find((entry) => entry === args[0]?.toLowerCase());
      if (!line) throw new Error(`Write: blast row or blast col, not "${args[0] ?? ""}"`);
      return { type: "blast", line };
    }
    case "swap": return { type: "swap", target: parsePiece(args[0]) };
    default: throw new Error(`Unknown command "${verb}"`);
  }
}
