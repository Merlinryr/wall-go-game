import { randomInt } from "node:crypto";
import { MAX_MESSAGE_BYTES, parseClientMessage, ROOM_NOT_FOUND, type ClientMessage, type CodedError } from "@wallgo/protocol";
import { Room, type Client, type RoomOptions } from "./room.ts";

export type HubOptions = Partial<Pick<RoomOptions, "timerScale" | "beatScale" | "inactiveAfterMs" | "dev">> & {
  emptyRoomTtlMs?: number;
  wrongCodeBaseDelayMs?: number;
};
type Attempts = { wrong: number; at: number; queue: Promise<void> };

/** A larger frame closes its socket. */
export const MAX_FRAME_BYTES = MAX_MESSAGE_BYTES * 8;
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const MAX_WRONG_CODE_DELAY_MS = 5000;
const MAX_ROOMS = 1000;

/** Rooms and their connections, for any WebSocket host (Node or Durable Object). */
export class RoomHub {
  private readonly rooms = new Map<string, Room>();
  private readonly attemptsByAddress = new Map<string, Attempts>();
  private readonly options;
  private sweepTimer: NodeJS.Timeout | undefined;

  constructor({ timerScale = 1, beatScale = 1, inactiveAfterMs, dev, emptyRoomTtlMs = 5 * 60_000, wrongCodeBaseDelayMs = 250 }: HubOptions = {}) {
    this.options = { room: { timerScale, beatScale, inactiveAfterMs, dev }, emptyRoomTtlMs, wrongCodeBaseDelayMs };
  }

  roomCount = () => this.rooms.size;
  hasRoom = (code: string) => this.rooms.has(code);

  close() {
    this.stopSweep();
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
    this.attemptsByAddress.clear();
  }

  connect(client: Client, address: string, baseUrl = "") {
    const { rooms, options: { room: roomOptions } } = this;
    const { dev } = roomOptions;
    let open = true;
    let room: Room | undefined;
    let queue = Promise.resolve();

    const refuse = (error: CodedError | undefined) => {
      if (error) client.send({ type: "error", code: error.code, reason: error.reason, ...(error.params && { params: error.params }) });
    };
    const enter = (next: Room) => {
      if (next !== room) room?.disconnect(client);
      room = next;
    };

    function admit(message: Extract<ClientMessage, { type: "join" | "rejoin" }>): boolean {
      if (!open) return true;
      const next = rooms.get(message.code);
      if (!next) return false;
      if (message.type === "rejoin") {
        if (!next.rejoin(client, message.token)) return false;
      } else {
        const refused = next.join(client, message.name);
        if (refused) {
          refuse(refused);
          return true;
        }
      }
      enter(next);
      return true;
    }

    const handle = async (message: ClientMessage): Promise<void> => {
      // A phone leaves and closes at once, so its last message can arrive on a closed socket.
      if (!open && message.type !== "leave") return;
      switch (message.type) {
        case "create": {
          if (rooms.size >= MAX_ROOMS) return refuse({ code: "serverFull", reason: "The server is full. Try again later" });
          const code = this.freeCode();
          // Deterministic seed is restricted to dev mode.
          const next = new Room({ ...roomOptions, code, baseUrl, seed: dev && message.seed }, client);
          rooms.set(code, next);
          this.startSweep();
          return enter(next);
        }
        case "join":
        case "rejoin":
          return this.slowDown(address, () => admit(message), () => refuse({ code: "roomNotFound", reason: ROOM_NOT_FOUND }));
        case "leave": {
          if (!room) return refuse({ code: "joinFirst", reason: "Join a room first" });
          const refused = room.leaveLobby(client);
          if (refused) return refuse(refused);
          room = undefined;
          return;
        }
        case "dev_jump":
        case "dev_action":
          if (!dev) return refuse({ code: "devModeDisabled", reason: "Dev mode is disabled" });
      }
      refuse(room ? room.receive(client, message) : { code: "joinFirst", reason: "Join a room first" });
    };

    return {
      onMessage(raw: string) {
        const parsed = parseClientMessage(raw);
        queue = queue.then(() => (parsed.ok ? handle(parsed.message) : refuse(parsed))).catch((error) => {
          console.error(error);
          refuse({ code: "serverError", reason: "Something went wrong on the server" });
        });
      },
      onClose() {
        open = false;
        room?.disconnect(client);
      },
    };
  }

  /** Serializes wrong room/token attempts per IP with exponential backoff. */
  private slowDown(address: string, attempt: () => boolean, onWrong: () => void): Promise<void> {
    const attempts = this.attemptsByAddress.get(address) ?? { wrong: 0, at: Date.now(), queue: Promise.resolve() };
    this.attemptsByAddress.set(address, attempts);
    this.startSweep();
    const run = attempts.queue.then(async () => {
      attempts.at = Date.now();
      if (attempt()) {
        attempts.wrong = 0;
        return;
      }
      const delayMs = Math.min(MAX_WRONG_CODE_DELAY_MS, this.options.wrongCodeBaseDelayMs * 2 ** attempts.wrong++);
      await new Promise<void>((done) => void setTimeout(done, delayMs).unref?.());
      onWrong();
    });
    attempts.queue = run.catch(() => {});
    return run;
  }

  private freeCode(): string {
    const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
    return this.rooms.has(code) ? this.freeCode() : code;
  }

  /** Runs only while there is something to sweep, so an idle Durable Object can sleep. */
  private startSweep() {
    this.sweepTimer ??= setInterval(() => this.sweep(), Math.max(25, Math.min(30_000, Math.floor(this.options.emptyRoomTtlMs / 4))));
  }

  private stopSweep() {
    clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
  }

  private sweep() {
    const { rooms, attemptsByAddress } = this;
    const expired = Date.now() - this.options.emptyRoomTtlMs;
    for (const [code, room] of rooms) {
      if (room.emptySince === undefined || room.emptySince > expired) continue;
      room.close();
      rooms.delete(code);
    }
    for (const [address, { at }] of attemptsByAddress) if (at < expired - MAX_WRONG_CODE_DELAY_MS) attemptsByAddress.delete(address);
    if (!rooms.size && !attemptsByAddress.size) this.stopSweep();
  }
}
