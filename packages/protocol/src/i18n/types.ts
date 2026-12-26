import type { BlastLine, BotKind, Cell, Dir, Edge, GameMode, Phase, Power, RuneEffect, WallBreakMode } from "@wallgo/rules";
import type { ErrorCode, ErrorParams } from "../errors.ts";

export const LANGS = ["en", "fr"] as const;
export type Lang = (typeof LANGS)[number];
export type ErrorFormatter = (params: ErrorParams) => string;

export type Messages = {
  appName: string;
  screenTitle: string;
  phoneTitle: string;
  langToggleLabel: string;
  langNames: Record<Lang, string>;
  soundLabel: string;
  phases: Record<"lobby" | Phase["at"], string>;
  dirs: Record<Dir, string>;
  botKinds: Record<BotKind, string>;
  wallBreakModes: Record<WallBreakMode, string>;
  modes: Record<GameMode, { name: string; about: string }>;
  runeEffects: Record<RuneEffect, string>;
  powers: Record<Power, string>;
  blastLines: Record<BlastLine, string>;
  link: {
    connecting: string;
    reconnecting: string;
    closed: string;
    screenReconnecting: string;
    reconnect: string;
    paused: string;
    pausedAt: (time: string) => string;
    frozen: string;
  };
  common: {
    board: string;
    room: (code: string) => string;
    playersCount: (count: number, max: number) => string;
    needPlayers: (min: number, max: number) => string;
    youSuffix: string;
    bot: string;
    botKind: (kind: BotKind) => string;
    connected: string;
    offline: string;
    inactive: string;
    dismiss: string;
    score: (cells: number) => string;
    largest: (cells: number) => string;
    wallBreaks: (count: number) => string;
    charge: string;
    turn: (number: number) => string;
    turnOf: (name: string) => string;
    placeStep: (step: number, total: number) => string;
    winners: (names: string) => string;
  };
  phone: {
    goingToSeat: string;
    leave: string;
    join: {
      codeLabel: string;
      codePlaceholder: string;
      nameLabel: string;
      submit: string;
    };
    lobby: {
      waitStart: string;
    };
    yourTurn: string;
    watchScreen: string;
    place: { heading: string; hint: string };
    move: {
      heading: string;
      pickPiece: string;
      pickCell: string;
      stay: string;
      breakWall: string;
      breakHint: string;
      mustBreak: string;
      push: string;
      pushHint: string;
      powerHint: string;
    };
    wall: { heading: string; hint: string; second: string; undo: string };
    rune: { blast: string; blastHint: string; swap: string; swapHint: string };
    over: {
      youWon: string;
      gameOver: string;
      playAgain: string;
      returnLobby: string;
    };
  };
  screen: {
    scanOrEnter: string;
    qrAria: (url: string) => string;
    loopbackHint: string;
    startGame: string;
    addBot: (kind: BotKind) => string;
    remove: string;
    removeAria: (name: string) => string;
    rulesTitle: string;
    turnSecondsLabel: string;
    wallBreakLabel: string;
    modeLabel: string;
    untimed: string;
    seconds: (value: number) => string;
    pause: string;
    resume: string;
    logTitle: string;
    logAria: string;
    finalScores: string;
    colPlayer: string;
    colScore: string;
    colLargest: string;
    playAgain: string;
    returnLobby: string;
  };
  rules: {
    open: string;
    title: string;
    close: string;
    intro: string;
    sections: { heading: string; points: string[] }[];
  };
  events: {
    placed: (name: string, cell: Cell) => string;
    wallBroken: (name: string, wall: Edge) => string;
    /** One cell in `path` means the piece stayed. */
    moved: (name: string, path: Cell[]) => string;
    walled: (name: string, wall: Edge) => string;
    skipped: (name: string) => string;
    rune: (name: string, cell: Cell, effect: RuneEffect) => string;
    power: (name: string, power: Power) => string;
    collapsed: (cell: Cell) => string;
    faded: string;
    over: (winners: string) => string;
  };
  errors: Record<ErrorCode, string | ErrorFormatter>;
};
