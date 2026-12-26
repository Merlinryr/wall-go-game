export type PlayerId = number;

export const BOARD_SIZE = 7;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const MAX_TURN_SECONDS = 180;

export const DIRS = ["N", "E", "S", "W"] as const;
export type Dir = (typeof DIRS)[number];

export const BOT_KINDS = ["random", "greedy", "blocker"] as const;
export type BotKind = (typeof BOT_KINDS)[number];

export const WALL_BREAK_MODES = ["off", "auto", "on"] as const;
export type WallBreakMode = (typeof WALL_BREAK_MODES)[number];

export const GAME_MODES = ["classic", "runes", "powers", "collapse"] as const;
export type GameMode = (typeof GAME_MODES)[number];

export const RUNE_EFFECTS = ["blast", "pivot", "swap", "portal", "mason", "spring"] as const;
export type RuneEffect = (typeof RUNE_EFFECTS)[number];
/** Runes mode: unused runes fade after this many rounds. */
export const RUNE_ROUNDS = 6;
/** Collapse mode: rounds between two holes. */
export const COLLAPSE_ROUNDS = 2;

export const BLAST_LINES = ["row", "col"] as const;
export type BlastLine = (typeof BLAST_LINES)[number];
export type Power = "jump" | "dash" | "push";

export type GameConfig = { turnSeconds: number; wallBreak: WallBreakMode; mode: GameMode };
export const DEFAULT_CONFIG: GameConfig = { turnSeconds: 0, wallBreak: "auto", mode: "classic" };

export type Cell = { r: number; c: number };
export type WallAxis = "h" | "v";
/** `h` separates `(r,c)` and `(r+1,c)`. `v` separates `(r,c)` and `(r,c+1)`. */
export type Edge = { axis: WallAxis; r: number; c: number };
export type Wall = Edge & { owner: PlayerId };
/** `id` is the index in `pieces`. */
export type Piece = Cell & { id: number; owner: PlayerId };
export type Board = { pieces: Piece[]; walls: Wall[]; holes?: Cell[] };
export type Rune = Cell & { effect: RuneEffect };
/** The square that falls when `turnCount` reaches `on`. */
export type Doomed = Cell & { on: number };

export type Player = {
  id: PlayerId;
  name: string;
  wallBreaks: number;
  /** Single-use: the Powers ability, or the Spring token of a rune. */
  charge: number;
  score: number;
  largest: number;
};

export type Phase =
  | { at: "place"; turn: PlayerId; step: number; total: number }
  | { at: "move"; turn: PlayerId }
  /** `origin` is set while `undo` is possible; `refund` gives the charge back. `more`: a second wall follows (Mason). */
  | { at: "wall"; turn: PlayerId; piece: number; origin?: Cell; refund?: boolean; more?: boolean }
  /** A rune that waits for a choice. */
  | { at: "rune"; turn: PlayerId; piece: number; effect: "blast" | "swap" }
  | { at: "over"; winners: PlayerId[] };

export type State = Board & {
  config: GameConfig;
  phase: Phase;
  players: Player[];
  /** Effects are secret: views carry only the squares. */
  runes: Rune[];
  holes: Cell[];
  doomed?: Doomed;
  /** Completed turns, skips not included. */
  turnCount: number;
  seq: number;
  inactive?: PlayerId[];
  rng: number;
  /** Fixed draws used before the PRNG (scenarios and tests only). */
  fixed: number[];
};

export type Command =
  | { type: "place"; r: number; c: number }
  | { type: "move"; piece: number; to: Cell }
  | { type: "breakWall"; piece: number; dir: Dir }
  | { type: "wall"; dir: Dir }
  | { type: "undo" }
  | { type: "push"; piece: number; dir: Dir }
  | { type: "blast"; line: BlastLine }
  | { type: "swap"; target: number };

/** A component. No `owner` means empty or contested. */
export type TerritoryInfo = { cells: Cell[]; owner?: PlayerId };
export type Score = { player: PlayerId; score: number; largest: number };

export type GameEvent =
  | { type: "placed"; player: PlayerId; piece: number; cell: Cell }
  | { type: "wallBroken"; player: PlayerId; piece: number; wall: Wall }
  /** `path` goes from the start cell to the landing cell. One cell means the piece stayed. */
  | { type: "moved"; player: PlayerId; piece: number; path: Cell[] }
  | { type: "walled"; player: PlayerId; piece: number; wall: Wall }
  | { type: "skipped"; player: PlayerId }
  | { type: "rune"; player: PlayerId; piece: number; cell: Cell; effect: RuneEffect }
  | { type: "power"; player: PlayerId; piece: number; power: Power }
  | { type: "collapsed"; player: PlayerId; cell: Cell }
  | { type: "faded"; player: PlayerId }
  | { type: "over"; winners: PlayerId[]; scores: Score[] };

export const RULE_ERROR_CODES = [
  "unknownPlayer",
  "gameOver",
  "notYourTurn",
  "wrongPhase",
  "outOfBounds",
  "occupied",
  "notYourPiece",
  "cannotStay",
  "unreachable",
  "noWallBreaks",
  "borderEdge",
  "noWallThere",
  "noMoveAfterBreak",
  "wallExists",
  "runeCell",
  "noPower",
  "cannotPush",
] as const;
export type RuleErrorCode = (typeof RULE_ERROR_CODES)[number];
export type RuleErrorParams = { turn?: PlayerId; phase?: Phase["at"] };
export type Refusal = { refused: string; code: RuleErrorCode; params?: RuleErrorParams };
export type Step = { state: State; events: GameEvent[] };

export type PublicPlayer = {
  id: PlayerId;
  name: string;
  wallBreaks: number;
  charge: number;
  score: number;
  largest: number;
};
/** Wall Go has no hidden player information. */
export type PrivatePlayer = PublicPlayer;

export type LegalMove = { piece: number; to: Cell[] };
export type LegalBreak = { piece: number; dir: Dir; wall: Wall };
export type LegalPush = { piece: number; dir: Dir; target: number; to: Cell };

type SharedView = Board & {
  config: GameConfig;
  boardSize: number;
  phase: Phase;
  players: PublicPlayer[];
  turnCount: number;
  seq: number;
  territories: TerritoryInfo[];
  /** Hints for the player whose turn it is. Empty outside their phase. */
  legalMoves: LegalMove[];
  legalBreaks: LegalBreak[];
  legalWalls: Dir[];
  /** Landings that spend the charge. */
  legalPowers: LegalMove[];
  legalPushes: LegalPush[];
  runes: Cell[];
  holes: Cell[];
  doomed?: Doomed;
};

export type ScreenView = SharedView & { viewer: "screen" };
export type PlayerView = SharedView & { viewer: PlayerId; me: PrivatePlayer };
export type GameView = ScreenView | PlayerView;
