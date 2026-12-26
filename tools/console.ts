import { readFileSync } from "node:fs";
import {
  apply, BOT_KINDS, cellName, chooseBotCommand, createRng, DEFAULT_CONFIG, expire, hasWall, newGame, parseNewGame, parseRuleCommand, pieceAt, viewFor,
  type BotKind, type Command, type GameConfig, type GameEvent, type GameView, type PlayerId, type State, type Step, type Wall,
} from "@wallgo/rules";

export const NAMES = ["ana", "ben", "chloe", "dan"];
export const SCENARIOS = new URL("../scenarios/", import.meta.url);

export const HELP = `Player commands (prefix with seat name in offline mode, e.g. "ana place d4"):
  place <cell>                               put a piece on a cell from a1 to g7
  move <piece> <cell>                        move 0, 1 or 2 steps (own cell = stay)
  break <piece> <n|e|s|w>                    destroy a wall next to your piece, before you move
  wall <n|e|s|w>                             put a wall next to the piece you moved
Commands of the table:
  expire                                     play the default for the current phase
  view <screen|name>                         inspect what a viewer can see
  playas <name|all>                          show the view of one seat
  bot <name> [${BOT_KINDS.join("|")}]          hand a seat to a bot
  expect <check>                             assert state (phase, turn, winners, <name> <score> [largest=<n>] [breaks=<n>])
  help · quit`;

export type Session = {
  state: State;
  rng: () => number;
  log: string[];
  as?: number;
  bots: Map<number, BotKind>;
  onEvent?: (event: GameEvent) => void;
};

export function start(players = 3, seed = 1, config: GameConfig = DEFAULT_CONFIG): Session {
  return { state: newGame(NAMES.slice(0, players), seed, config), rng: createRng(seed), log: [], bots: new Map() };
}

export function load(name: string, onEvent?: (event: GameEvent) => void): Session {
  const lines = readFileSync(new URL(`${name}.txt`, SCENARIOS), "utf8").split("\n")
    .map((line) => line.replace(/#.*/, "").trim().toLowerCase())
    .filter(Boolean);
  const [first, ...rest] = lines;
  const { count, seed, config } = parseNewGame(first);
  const session = start(count, seed, config);
  session.onEvent = onEvent;
  for (const line of rest) run(session, line);
  return session;
}

const nameOf = (view: GameView, id: number) => view.players[id]?.name ?? `#${id}`;
const namesOf = (view: GameView, ids: PlayerId[]) => ids.map((id) => nameOf(view, id)).join(", ");
const seatLetter = (id: PlayerId) => String.fromCharCode(65 + id);
const wallName = ({ axis, r, c }: Wall) => `${cellName({ r, c })}|${cellName(axis === "h" ? { r: r + 1, c } : { r, c: c + 1 })}`;

export function describe(view: GameView, event: GameEvent): string {
  switch (event.type) {
    case "placed": return `${nameOf(view, event.player)} puts piece ${event.piece} on ${cellName(event.cell)}`;
    case "wallBroken": return `${nameOf(view, event.player)} breaks the wall ${wallName(event.wall)}`;
    case "moved": return event.path.length === 1
      ? `${nameOf(view, event.player)} keeps piece ${event.piece} on ${cellName(event.path[0]!)}`
      : `${nameOf(view, event.player)} moves piece ${event.piece}: ${event.path.map(cellName).join(" > ")}`;
    case "walled": return `${nameOf(view, event.player)} puts a wall ${wallName(event.wall)}`;
    case "skipped": return `${nameOf(view, event.player)} is skipped`;
    case "rune": return `${nameOf(view, event.player)} opens the rune on ${cellName(event.cell)}: ${event.effect}`;
    case "power": return `${nameOf(view, event.player)} uses a power: ${event.power}`;
    case "collapsed": return `Square ${cellName(event.cell)} falls`;
    case "faded": return "The unused runes fade";
    case "over": return `Game over. Winners: ${namesOf(view, event.winners)}`;
  }
}

/** Pieces are seat letter + piece number. A small letter marks an owned territory. */
function drawBoard(view: GameView): string {
  const size = view.boardSize;
  const range = Array.from({ length: size }, (_, i) => i);
  const owners = new Map(view.territories.flatMap(({ owner, cells }) =>
    owner === undefined ? [] : cells.map((cell) => [cellName(cell), seatLetter(owner).toLowerCase()] as const)));
  const horizontal = (r: number) => `   +${range.map((c) => `${r < 0 || r === size - 1 || hasWall(view, { axis: "h", r, c }) ? "---" : "   "}+`).join("")}`;
  const rows = range.flatMap((r) => {
    const cells = range.map((c) => {
      const piece = pieceAt(view, { r, c });
      const at = (cell: { r: number; c: number }) => cell.r === r && cell.c === c;
      const mark = view.holes.some(at) ? "#" : view.runes.some(at) ? "*" : view.doomed && at(view.doomed) ? "!" : undefined;
      const text = piece ? `${seatLetter(piece.owner)}${piece.id} ` : ` ${mark ?? owners.get(cellName({ r, c })) ?? "·"} `;
      return text + (c === size - 1 || hasWall(view, { axis: "v", r, c }) ? "|" : " ");
    });
    return [` ${r + 1} |${cells.join("")}`, horizontal(r)];
  });
  return [`     ${range.map((c) => cellName({ r: 0, c })[0]).join("   ")}`, horizontal(-1), ...rows].join("\n");
}

function prompt(view: GameView): string[] {
  const { phase } = view;
  switch (phase.at) {
    case "place": return [`Placement ${phase.step + 1}/${phase.total}: ${nameOf(view, phase.turn)} puts a piece`];
    case "move": return [
      `Turn ${view.turnCount + 1}: ${nameOf(view, phase.turn)} moves a piece`,
      ...view.legalMoves.map(({ piece, to }) => `  move ${piece}: ${to.map(cellName).join(" ")}`),
      ...view.legalPowers.map(({ piece, to }) => `  move ${piece} with power: ${to.map(cellName).join(" ")}`),
      ...(view.legalPushes.length ? [`  push: ${view.legalPushes.map(({ piece, dir }) => `${piece} ${dir}`).join(", ")}`] : []),
      ...(view.legalBreaks.length ? [`  break: ${view.legalBreaks.map(({ piece, dir }) => `${piece} ${dir}`).join(", ")}`] : []),
    ];
    case "wall": return [`Turn ${view.turnCount + 1}: ${nameOf(view, phase.turn)} puts a wall next to piece ${phase.piece}: ${view.legalWalls.join(" ")}`];
    case "rune": return [`${nameOf(view, phase.turn)} opened a ${phase.effect} rune: ${phase.effect === "blast" ? "blast row, or blast col" : "swap <piece>"}`];
    case "over": return [`Game over. Winners: ${namesOf(view, phase.winners)}`];
  }
}

export function showView(view: GameView): string {
  return [
    drawBoard(view),
    ...view.players.map(({ id, name, score, largest, wallBreaks }) =>
      `  ${seatLetter(id)} ${name}${id === view.viewer ? " (you)" : ""}: ${score} cells, largest ${largest}, wall breaks ${wallBreaks}`),
    ...prompt(view),
  ].join("\n");
}

function checkExpect(state: State, [subject, value, ...extra]: string[]) {
  if (!subject || !value) throw new Error("Write: expect <phase|turn|winners|name> <value>");
  const { phase } = state;
  const check = (label: string, got: unknown, want: string) => {
    if (String(got) !== want) throw new Error(`Expected ${label} ${want}, got ${got}`);
  };
  if (subject === "phase") return check(subject, phase.at, value);
  if (subject === "turn") return check(subject, phase.at === "over" ? "nobody" : state.players[phase.turn]!.name, value);
  if (subject === "winners") {
    if (phase.at !== "over") throw new Error("Game is not over yet");
    return check(subject, phase.winners.map((id) => state.players[id]!.name).join(","), value);
  }
  const player = state.players[seatOf(state, subject)]!;
  check(`${subject} score`, player.score, value);
  for (const entry of extra) {
    const [key, want = ""] = entry.split("=");
    if (key !== "largest" && key !== "breaks") throw new Error(`Unknown check "${entry}"`);
    check(`${subject} ${key}`, key === "largest" ? player.largest : player.wallBreaks, want);
  }
}

function seatOf(state: State, name: string): PlayerId {
  const id = state.players.findIndex((player) => player.name === name);
  if (id < 0) throw new Error(`Unknown player "${name}"`);
  return id;
}

function commandText(command: Command): string {
  switch (command.type) {
    case "place": return `place ${cellName(command)}`;
    case "move": return `move ${command.piece} ${cellName(command.to)}`;
    case "breakWall": return `break ${command.piece} ${command.dir}`;
    case "wall": return `wall ${command.dir}`;
    case "undo": return "undo";
    case "push": return `push ${command.piece} ${command.dir}`;
    case "blast": return `blast ${command.line}`;
    case "swap": return `swap ${command.target}`;
  }
}

function accept(session: Session, step: Step, line: string, out: string[]) {
  session.state = step.state;
  session.log.push(line);
  for (const event of step.events) {
    session.onEvent?.(event);
    out.push(describe(viewFor(session.state, session.as ?? "screen"), event));
  }
}

function advanceBots(session: Session, out: string[]) {
  while (session.state.phase.at !== "over") {
    const { turn } = session.state.phase;
    const kind = session.bots.get(turn);
    if (!kind) return;
    const command = chooseBotCommand(viewFor(session.state, turn), session.rng, kind)!;
    const step = apply(session.state, turn, command);
    if ("refused" in step) throw new Error(step.refused);
    accept(session, step, `${session.state.players[turn]!.name} ${commandText(command)}`.toLowerCase(), out);
  }
}

export function run(session: Session, raw: string, quiet = false): string {
  const line = raw.replace(/#.*/, "").trim().toLowerCase();
  const show = () => showView(viewFor(session.state, session.as ?? "screen"));
  if (!line) return show();
  const [first = "", verb = "", ...args] = line.split(/\s+/);
  const out: string[] = [];

  switch (first) {
    case "help": return HELP;
    case "expire":
      accept(session, expire(session.state), line, out);
      break;
    case "view": return showView(viewFor(session.state, verb === "screen" ? verb : seatOf(session.state, verb)));
    case "playas":
      session.as = verb === "all" ? undefined : seatOf(session.state, verb);
      return quiet ? "" : show();
    case "bot": {
      const kind = BOT_KINDS.find((entry) => entry === (args[0] ?? "random"));
      if (!kind) throw new Error(`Unknown bot "${args[0]}". Write: ${BOT_KINDS.join("|")}`);
      session.bots.set(seatOf(session.state, verb), kind);
      break;
    }
    case "expect":
      checkExpect(session.state, [verb, ...args]);
      return "";
    default: {
      const id = session.state.players.findIndex((player) => player.name === first);
      if (id < 0) throw new Error(`Unknown command "${first}"`);
      const step = apply(session.state, id, parseRuleCommand(verb, args));
      if ("refused" in step) throw new Error(`${line}: ${step.refused}`);
      accept(session, step, line, out);
    }
  }
  advanceBots(session, out);
  return quiet ? "" : [...out, show()].join("\n");
}
