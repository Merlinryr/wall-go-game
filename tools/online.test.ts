import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createLink, type ClientMessage, type PlayerView, type ServerMessage } from "@wallgo/protocol";
import { createGameServer } from "../apps/server/src/server.ts";
import { ONLINE_HELP, parseOnlineCommand } from "./online.ts";

test("online commands parse cleanly and reject invalid inputs", () => {
  assert.equal(parseOnlineCommand(""), "redraw");
  assert.equal(parseOnlineCommand("help"), "help");
  assert.deepEqual(parseOnlineCommand(" Place D4 "), { type: "place", r: 3, c: 3 });
  assert.deepEqual(parseOnlineCommand("move 1 c5"), { type: "move", piece: 1, to: { r: 4, c: 2 } });
  assert.deepEqual(parseOnlineCommand("break 0 n"), { type: "breakWall", piece: 0, dir: "N" });
  assert.deepEqual(parseOnlineCommand("wall W"), { type: "wall", dir: "W" });
  assert.throws(() => parseOnlineCommand("place h1"), /a1 to g7/);
  assert.throws(() => parseOnlineCommand("wall up"), /n, e, s or w/);
  assert.throws(() => parseOnlineCommand("dance"), /Unknown command/);
  assert.match(ONLINE_HELP, /break <piece>/);
  assert.doesNotMatch(ONLINE_HELP, /expire/);
});

async function openRoom(t: { after(done: () => Promise<void>): void }) {
  const server = await createGameServer({ host: "127.0.0.1", lanHost: "127.0.0.1", devMode: true, timerScale: 0.05, beatScale: 0.01 });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const links: { close(): void }[] = [];
  t.after(async () => {
    for (const link of links) link.close();
    await server.close();
  });

  function connect(first: ClientMessage) {
    const inbox: ServerMessage[] = [];
    let wake = () => {};
    const link = createLink({
      url,
      onOpen: (hasSession) => void (hasSession || link.send(first)),
      onMessage: (message) => {
        inbox.push(message);
        wake();
      },
    });
    links.push(link);
    async function next<Type extends ServerMessage["type"]>(type: Type, matches: (m: Extract<ServerMessage, { type: Type }>) => boolean = () => true) {
      for (;;) {
        while (inbox.length) {
          const message = inbox.shift()! as Extract<ServerMessage, { type: Type }>;
          if (message.type === type && matches(message)) return message;
        }
        const { promise, resolve } = Promise.withResolvers<void>();
        wake = resolve;
        await promise;
      }
    }
    const view = async (at: PlayerView["phase"]["at"]) =>
      (await next("view", ({ view }) => "phase" in view && view.phase.at === at)).view as PlayerView;
    return { link, next, view };
  }

  const screen = connect({ type: "create" });
  const { code } = await screen.next("welcome");
  return { url, code, screen, connect };
}

test("online client plays and restores state on rejoin", { timeout: 20_000 }, async (t) => {
  const { code, screen, connect } = await openRoom(t);
  const phone = connect({ type: "join", code, name: "Ana" });
  const { token } = await phone.next("welcome");
  screen.link.send({ type: "dev_action", action: "setTimerMode", timerMode: "frozen" });
  screen.link.send({ type: "dev_jump", preset: "move-2p" });

  await phone.view("move");
  phone.link.send(parseOnlineCommand("move 0 b3") as ClientMessage);
  assert.deepEqual((await phone.next("beat")).events, [{ type: "moved", player: 0, piece: 0, path: [{ r: 1, c: 1 }, { r: 2, c: 1 }] }]);
  const before = await phone.view("wall");
  phone.link.close();

  const back = connect({ type: "rejoin", code, token });
  assert.equal((await back.next("welcome")).playerId, 0);
  assert.deepEqual(await back.view("wall"), before);
  back.link.send(parseOnlineCommand("wall s") as ClientMessage);
  assert.deepEqual((await back.view("move")).walls, [{ axis: "h", r: 2, c: 1, owner: 0 }]);
});

test("terminal CLI reuses saved token and clears stale tokens", { timeout: 30_000 }, async (t) => {
  const { url, code, screen } = await openRoom(t);
  const temp = mkdtempSync(join(tmpdir(), "wallgo-"));
  const seats = join(temp, "wallgo-tokens.json");
  t.after(() => rmSync(temp, { recursive: true, force: true }));

  const open = (...args: string[]) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("play.ts", import.meta.url)), "--online", code.toLowerCase(), "--name", "Ana", "--url", url, ...args], {
      env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    });
    t.after(() => void child.kill());
    let output = "";
    const exit = once(child, "exit");
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
    return {
      child, exit,
      type: (line: string) => child.stdin.write(`${line}\n`),
      async prints(text: RegExp) {
        while (!text.test(output)) {
          assert.equal(child.exitCode, null, output);
          await Promise.race([once(child.stdout, "data"), exit]);
        }
        const found = output;
        output = "";
        return found;
      },
    };
  };

  const first = open();
  await first.prints(/Room [A-Z]{4}[^]*Ana/);
  screen.link.send({ type: "dev_action", action: "setTimerMode", timerMode: "frozen" });
  screen.link.send({ type: "dev_jump", preset: "wall-break-3p" });
  await first.prints(/A   B   C   D   E   F   G[^]*break: 0 S, 5 S/);
  first.type("break 5 s");
  await first.prints(/Ana breaks the wall B1\|B2[^]*wall breaks 0[^]*Ana moves a piece/);
  first.type("move 5 c1");
  await first.prints(/Ana moves piece 5: B1 > C1[^]*Ana puts a wall next to piece 5/);
  first.child.kill();
  await first.exit;

  const second = open();
  await second.prints(/Rejoin later: pnpm play --online [A-Z]{4} --name Ana --url \S+ --token \w+[^]*Ana puts a wall next to piece 5/);
  second.type("quit");
  assert.deepEqual(await second.exit, [0, null]);

  const saved = readFileSync(seats, "utf8");
  const typo = open("--token", "wrong-token");
  await typo.exit;
  assert.equal(readFileSync(seats, "utf8"), saved);

  const [[key]] = Object.entries(JSON.parse(saved)) as [[string, unknown]];
  writeFileSync(seats, JSON.stringify({ [key]: { code, token: "stale-token" } }));
  const stale = open();
  await stale.prints(/✗ Room not found[^]*To join as a new player: pnpm play --online/);
  assert.deepEqual(await stale.exit, [1, null]);
  assert.equal(readFileSync(seats, "utf8"), "{}");
});
