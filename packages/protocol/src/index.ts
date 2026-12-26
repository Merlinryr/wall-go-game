export * from "./timers.ts";
export * from "./errors.ts";
export * from "./messages.ts";
export * from "./validate.ts";
export * from "./link.ts";
export * from "./coords.ts";
export * from "./i18n/index.ts";

export {
  BOARD_SIZE, BOT_KINDS, DEFAULT_CONFIG, DIRS, MAX_PLAYERS, MAX_TURN_SECONDS, MIN_PLAYERS, RULE_ERROR_CODES, WALL_BREAK_MODES, BLAST_LINES, GAME_MODES, RUNE_EFFECTS,
} from "@wallgo/rules";
export type {
  BotKind, Cell, Command, Dir, Edge, GameConfig, GameEvent, GameView, LegalBreak, LegalMove, Phase, Piece, PlayerId, PlayerView,
  PrivatePlayer, PublicPlayer, RuleErrorCode, RuleErrorParams, Score, ScreenView, TerritoryInfo, Wall, WallAxis, WallBreakMode, BlastLine, GameMode, Power, RuneEffect,
} from "@wallgo/rules";
