import {
  BOARD_SIZE, BOT_KINDS, DIRS, MAX_PLAYERS, MAX_TURN_SECONDS, MIN_PLAYERS, WALL_BREAK_MODES, BLAST_LINES, GAME_MODES,
  type Cell, type GameConfig, type GameEvent, type GameView, type Phase,
} from "@wallgo/rules";
import { ERROR_CODES, type ErrorCode, type ErrorParams } from "./errors.ts";
import {
  MAX_MESSAGE_BYTES, MAX_NAME_LEN,
  type ClientMessage, type DevPresetInfo, type LobbyView, type ServerMessage,
} from "./messages.ts";
import type { TimerMode } from "./timers.ts";

export type ParseResult<T> = { ok: true; message: T } | { ok: false; reason: string; code: ErrorCode; params?: ErrorParams };

class ValidationError extends Error {
  readonly code: ErrorCode;
  readonly params?: ErrorParams;
  constructor(code: ErrorCode, reason: string, params?: ErrorParams) {
    super(reason);
    this.code = code;
    this.params = params;
  }
}

type Check<T> = (value: unknown, name: string) => T;
type Shape<T> = { [Key in keyof T]-?: Check<T[Key]> };
type Shapes<Message extends { type: string }> = {
  [Type in Message["type"]]: Shape<Omit<Extract<Message, { type: Type }>, "type">>;
};

function need(ok: boolean, code: ErrorCode, reason: string, params?: ErrorParams): asserts ok {
  if (!ok) throw new ValidationError(code, reason, params);
}

const record: Check<Record<string, unknown>> = (value, name) => {
  need(typeof value === "object" && value !== null && !Array.isArray(value), "invalidObject", `${name} must be an object`, { field: name });
  return value as Record<string, unknown>;
};

const object = <T>(shape: Shape<T>): Check<T> => (value, name) => {
  const fields = record(value, name);
  const clean: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(shape) as [string, Check<unknown>][]) {
    const field = check(fields[key], key);
    if (field !== undefined) clean[key] = field;
  }
  return clean as T;
};

const optional = <T>(check: Check<T>): Check<T | undefined> => (value, name) => (value === undefined ? undefined : check(value, name));

const list = <T>(check: Check<T>, max = Infinity): Check<T[]> => (value, name) => {
  need(Array.isArray(value), "invalidList", `${name} must be a list`, { field: name });
  need(value.length <= max, "listTooLong", `${name} has more than ${max} items`, { field: name, max });
  return value.map((item) => check(item, name));
};

const oneOf = <const T extends string>(...options: T[]): Check<T> => (value, name) => {
  need(options.includes(value as T), "invalidOption", `${name} must be one of: ${options.join(", ")}`, { field: name, options: options.join(", ") });
  return value as T;
};

const boolean: Check<boolean> = (value, name) => {
  need(typeof value === "boolean", "invalidBoolean", `${name} must be true or false`, { field: name });
  return value;
};

const string: Check<string> = (value, name) => {
  need(typeof value === "string", "invalidText", `${name} must be text`, { field: name });
  return value;
};

const duration: Check<number> = (value, name) => {
  need(typeof value === "number" && Number.isFinite(value) && value >= 0, "invalidDuration", `${name} must be zero or more`, { field: name });
  return value;
};

const integer = (min = -Infinity, max = Infinity): Check<number> => (value, name) => {
  need(Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max, "invalidInteger", `${name} must be a valid integer`, { field: name });
  return value as number;
};

const text = (max: number): Check<string> => (value, name) => {
  const trimmed = string(value, name).trim();
  need(trimmed.length >= 1 && trimmed.length <= max, "invalidLength", `${name} must have 1 to ${max} characters`, { field: name, max });
  need(!/[\x00-\x1f\x7f]/.test(trimmed), "controlCharacters", `${name} has control characters`, { field: name });
  return trimmed;
};

const code: Check<string> = (value, name) => {
  const upper = string(value, name).trim().toUpperCase();
  need(/^[A-Z]{4}$/.test(upper), "invalidCode", `${name} must be 4 letters`, { field: name });
  return upper;
};

const token: Check<string> = (value, name) => {
  const secret = string(value, name);
  need(secret.length >= 8 && secret.length <= 128, "invalidValue", `${name} is not valid`, { field: name });
  return secret;
};

const preset: Check<string> = (value, name) => {
  const id = string(value, name);
  need(/^[\w:-]{1,64}$/.test(id), "invalidValue", `${name} is not valid`, { field: name });
  return id;
};

const config = object<Partial<GameConfig>>({
  turnSeconds: optional(integer(0, MAX_TURN_SECONDS)),
  wallBreak: optional(oneOf(...WALL_BREAK_MODES)),
  mode: optional(oneOf(...GAME_MODES)),
});

const playerId = integer(0, MAX_PLAYERS - 1);
const phaseAt = oneOf<Phase["at"]>("place", "move", "wall", "rune", "over");
const cell: Shape<Cell> = { r: integer(0, BOARD_SIZE - 1), c: integer(0, BOARD_SIZE - 1) };
const piece = integer(0);
const dir = oneOf(...DIRS);

const errorCode = oneOf(...ERROR_CODES);
const errorParams: Check<ErrorParams> = object<ErrorParams>({
  turn: optional(playerId),
  phase: optional(phaseAt),
  min: optional(integer()),
  max: optional(integer()),
  count: optional(integer()),
  field: optional(string),
  options: optional(string),
  message: optional(string),
});

const botKind = oneOf(...BOT_KINDS);
const timerMode = oneOf<TimerMode>("normal", "fast", "frozen");

const clientShapes: Shapes<ClientMessage> = {
  create: { seed: optional(integer()) },
  start: {},
  configure: { config },
  restart: { toLobby: optional(boolean) },
  leave: {},
  pause: { paused: boolean },
  addBot: { kind: optional(botKind) },
  removeBot: { playerId },
  join: { code, name: text(MAX_NAME_LEN) },
  rejoin: { code, token },
  place: cell,
  move: { piece, to: object(cell) },
  breakWall: { piece, dir },
  wall: { dir },
  undo: {},
  push: { piece, dir },
  blast: { line: oneOf(...BLAST_LINES) },
  swap: { target: piece },
  dev_jump: { preset },
  dev_action: {
    action: oneOf("fillAndStart", "expireNow", "resetRoom", "setTimerMode"),
    timerMode: optional(timerMode),
    players: optional(integer(MIN_PLAYERS, MAX_PLAYERS)),
    botKind: optional(botKind),
  },
};

/** The server is trusted: check only what a page needs to decide what to draw. */
const view: Check<LobbyView | GameView> = (value, name) => {
  const fields = record(value, name);
  list(record)(fields.players, "players");
  if (fields.at !== "lobby") {
    phaseAt(record(fields.phase, "phase").at, "phase");
    list(record)(fields.pieces, "pieces");
    list(record)(fields.walls, "walls");
    if (fields.viewer !== "screen") {
      playerId(fields.viewer, "viewer");
      record(fields.me, "me");
    }
  }
  return value as LobbyView | GameView;
};

const event: Check<GameEvent> = (value, name) => {
  string(record(value, name).type, name);
  return value as GameEvent;
};

const serverShapes: Shapes<ServerMessage> = {
  welcome: {
    code,
    token,
    role: oneOf("screen", "phone"),
    playerId: optional(playerId),
  },
  view: {
    view,
    timeLeftMs: optional(duration),
    paused: boolean,
    timerMode: optional(timerMode),
    inactive: optional(list(playerId)),
    devSeed: optional(integer()),
    devPresets: optional(list(object<DevPresetInfo>({ id: string, label: string }))),
    scenarios: optional(list(string)),
  },
  beat: { events: list(event), durationMs: duration },
  error: { reason: string, code: errorCode, params: optional(errorParams) },
};

function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError("invalidJson", "Message is not valid JSON");
  }
}

function parse<Message extends { type: string }>(raw: string, shapes: Shapes<Message>): ParseResult<Message> {
  try {
    const fields = record(json(raw), "Message");
    const type = fields.type as Message["type"];
    need(typeof type === "string" && Object.hasOwn(shapes, type), "unknownMessageType", "Unknown message type");
    return { ok: true, message: { type, ...object(shapes[type])(fields, type) } as unknown as Message };
  } catch (error) {
    if (error instanceof ValidationError) {
      return { ok: false, code: error.code, reason: error.message, ...(error.params && { params: error.params }) };
    }
    return { ok: false, code: "invalidJson", reason: (error as Error).message };
  }
}

export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  if (new TextEncoder().encode(raw).length > MAX_MESSAGE_BYTES) {
    return { ok: false, code: "messageTooLarge", reason: "Message is too large" };
  }
  return parse(raw, clientShapes);
}

export const parseServerMessage = (raw: string): ParseResult<ServerMessage> => parse(raw, serverShapes);
