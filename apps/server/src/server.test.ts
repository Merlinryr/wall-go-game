import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { MAX_MESSAGE_BYTES, type ClientMessage, type Command, type GameEvent, type GameView, type ServerMessage } from "@wallgo/protocol";
import { WebSocket } from "ws";
import { buildPresetState, DEV_PRESETS, listScenarios } from "./devPresets.ts";
import { isAt, isGame, openRoom, startServer, TestClient } from "./testing.ts";

const FAST_GAME = { timerScale: 0.01, beatScale: 0.01 };
const DEV = { devMode: true, beatScale: 0.01 };
/** 30 s turns last 1.5 s. Beats are long enough to notice if they used turn time. */
const TIMED = { devMode: true, timerScale: 0.05, beatScale: 0.4 };
const TURN_MS = 1500;

const clientsOf = ({ phones }: Awaited<ReturnType<typeof openRoom>>) => phones.map(({ client }) => client);
const beatsOf = (messages: ServerMessage[]) => messages.flatMap((message) => (message.type === "beat" ? [message.events.map(({ type }) => type)] : []));
const near = (value: number | undefined, low: number, high: number) =>
  assert.ok(value !== undefined && value >= low && value <= high, `Expected ${low} to ${high}, got ${value}`);

async function jump(client: TestClient, preset: string, at: GameView["phase"]["at"], readers: TestClient[]) {
  for (const reader of readers) reader.skip();
  await client.send({ type: "dev_jump", preset });
  return Promise.all(readers.map((reader) => reader.view(at)));
}

test("full game with 1 screen, 2 phones, and 1 bot leaks no rng and no early result", async (t) => {
  const server = await startServer(t, FAST_GAME);
  const room = await openRoom(server, ["Zoe", "Yan"]);
  const { screen } = room;
  clientsOf(room).forEach((client, id) => client.autoplay(id + 1));
  await screen.send({ type: "addBot", kind: "greedy" });
  await screen.send({ type: "start" });
  const { view } = await screen.next("view", isAt("over"));
  assert.ok(isGame(view) && view.players.length === 3);

  for (const [viewer, client] of [["screen", screen], ...clientsOf(room).map((client, id) => [id, client] as const)] as const) {
    if (viewer !== "screen") await client.view("over");
    let shown: GameView | undefined;
    let events: GameEvent[] = [];
    for (const message of client.inbox) {
      assert.doesNotMatch(JSON.stringify(message), /"(rng|fixed)"/);
      if (message.type === "beat") {
        assert.equal(message.events.length, 1);
        events.push(...message.events);
      }
      if (message.type !== "view" || !isGame(message.view)) continue;
      assert.equal(message.view.viewer, viewer);
      assert.equal("me" in message.view, viewer !== "screen");
      if (shown && shown.seq !== message.view.seq) assert.ok(events.length > 0, "a new state never shows before its beat");
      assert.equal(message.view.phase.at === "over", events.at(-1)?.type === "over");
      if (shown?.seq !== message.view.seq) {
        shown = message.view;
        if (shown.phase.at !== "over") events = [];
      }
    }
  }
});

test("rejoin restores full state in every phase and mid-beat", async (t) => {
  const server = await startServer(t, { devMode: true });
  const { code, screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  const zoe = phones[0]!;
  const rejoin = async () => {
    const client = new TestClient(server);
    await client.send({ type: "rejoin", code, token: zoe.token });
    assert.equal((await client.next("welcome")).playerId, 0);
    return client;
  };

  for (const [preset, at] of [["place", "place"], ["move-2p", "move"], ["wall-phase", "wall"], ["game-over", "over"]] as const) {
    const [before] = await jump(screen, preset, at, [zoe.client]);
    await zoe.client.close();
    zoe.client = await rejoin();
    assert.deepEqual((await zoe.client.view(at)).view, before!.view);
  }

  await jump(screen, "move-2p", "move", [zoe.client]);
  await zoe.client.send({ type: "move", piece: 0, to: { r: 2, c: 1 } });
  const moved = await zoe.client.next("beat");
  assert.equal(moved.durationMs, 500);
  await zoe.client.send({ type: "wall", dir: "S" });
  assert.equal((await zoe.client.next("error")).code, "waitForReveal");
  await sleep(60);
  const back = await rejoin();
  assert.equal((await back.view("move")).view.pieces[0]!.r, 1, "the old position stays until the beat ends");
  const rest = await back.next("beat");
  assert.deepEqual(rest.events, moved.events);
  near(rest.durationMs, 1, 450);

  // During a beat, expireNow ends that beat only.
  await screen.send({ type: "dev_action", action: "expireNow" });
  assert.equal((await back.view("wall")).view.pieces[0]!.r, 2);
});

test("a leave that arrives with the close frame still frees the seat", async (t) => {
  const server = await startServer(t);
  const { screen, phones } = await openRoom(server, ["Ana", "Ben", "Chloe", "Dan"]);
  for (const { client } of phones) {
    await client.send({ type: "leave" });
    await client.close();
  }
  await screen.next("view", ({ view }) => "at" in view && view.players.length === 4);
  await screen.next("view", ({ view }) => "at" in view && view.players.length === 0);
});

test("invalid messages, lobby checks, leave, reseating, and reclaim", async (t) => {
  const server = await startServer(t);
  const { code, screen, phones } = await openRoom(server, ["Zoe"]);
  const zoe = phones[0]!.client;
  const bad: [string, RegExp][] = [
    ["{", /not valid JSON/],
    [JSON.stringify({ type: "start", pad: "x".repeat(MAX_MESSAGE_BYTES) }), /too large/],
    [`{"type":"fire"}`, /Unknown message type/],
    [`{"type":"whisper","to":1,"text":"hi"}`, /Unknown message type/],
    [`{"type":"wall","dir":"up"}`, /^dir must be one of/],
    [`{"type":"wall","dir":"N"}`, /not started/],
    [`{"type":"start"}`, /Only the main screen/],
  ];
  for (const [raw, reason] of bad) {
    await zoe.raw(raw);
    assert.match((await zoe.next("error")).reason, reason);
  }
  await screen.send({ type: "start" });
  assert.match((await screen.next("error")).reason, /2 to 4 players/);

  await screen.send({ type: "addBot", kind: "blocker" });
  await screen.next("view", ({ view }) => view.players.length === 2);
  const yan = new TestClient(server);
  await yan.send({ type: "join", code, name: "zoe" });
  assert.equal((await yan.next("error")).code, "nameTaken");
  await yan.send({ type: "join", code: code.toLowerCase(), name: "Yan" });
  assert.equal((await yan.next("welcome")).playerId, 2);
  await screen.send({ type: "addBot" });
  await screen.send({ type: "addBot" });
  assert.equal((await screen.next("error")).code, "roomFull");
  const fifth = new TestClient(server);
  await fifth.send({ type: "join", code, name: "Xia" });
  assert.equal((await fifth.next("error")).code, "roomFull");
  await screen.send({ type: "removeBot", playerId: 0 });
  assert.equal((await screen.next("error")).code, "notABot");
  await screen.send({ type: "removeBot", playerId: 1 });
  assert.equal((await yan.next("welcome")).playerId, 1);

  // Lobby leave frees the seat and shifts later players.
  await zoe.send({ type: "leave" });
  assert.equal((await yan.next("welcome")).playerId, 0);
  await zoe.send({ type: "wall", dir: "N" });
  assert.equal((await zoe.next("error")).code, "joinFirst");

  // Reclaim disconnected seat by name rotates token.
  await yan.close();
  await sleep(20);
  const returned = new TestClient(server);
  await returned.send({ type: "join", code, name: "yan" });
  assert.equal((await returned.next("welcome")).playerId, 0);

  await screen.send({ type: "start" });
  await returned.view("place");
  await returned.send({ type: "leave" });
  assert.equal((await returned.next("error")).code, "gameAlreadyStarted");
  await fifth.send({ type: "join", code, name: "Late" });
  assert.equal((await fifth.next("error")).code, "gameAlreadyStarted");
});

test("each action plays its own beat, a refused one plays none", async (t) => {
  const server = await startServer(t, DEV);
  const room = await openRoom(server, ["Zoe", "Yan", "Xia"]);
  const { screen } = room;
  const [zoe, yan] = clientsOf(room) as [TestClient, TestClient];
  const [start] = await jump(screen, "wall-break-3p", "move", [zoe, yan, screen]);
  assert.deepEqual(start!.view.legalBreaks.map(({ piece, dir }) => [piece, dir]), [[0, "S"], [5, "S"]]);

  await yan.send({ type: "move", piece: 1, to: { r: 0, c: 6 } });
  const refused = await yan.next("error");
  assert.deepEqual([refused.code, refused.params], ["notYourTurn", { turn: 0 }]);
  await zoe.send({ type: "wall", dir: "N" });
  const wrong = await zoe.next("error");
  assert.deepEqual([wrong.code, wrong.params], ["wrongPhase", { phase: "move" }]);

  const steps: [Command, GameEvent["type"], GameView["phase"]["at"]][] = [
    [{ type: "breakWall", piece: 5, dir: "S" }, "wallBroken", "move"],
    [{ type: "move", piece: 5, to: { r: 0, c: 2 } }, "moved", "wall"],
    [{ type: "wall", dir: "E" }, "walled", "move"],
  ];
  for (const [index, [command, event, at]] of steps.entries()) {
    screen.skip();
    await zoe.send(command);
    assert.deepEqual((await screen.next("beat")).events.map(({ type }) => type), [event]);
    assert.equal((await screen.view(at)).view.seq, start!.view.seq + index + 1);
    await zoe.view(at);
  }
  assert.equal(beatsOf(screen.inbox).length, steps.length);
});

test("expireNow plays move and wall in order, then skip and game over", async (t) => {
  const server = await startServer(t, DEV);
  const { screen } = await openRoom(server, ["Zoe", "Yan", "Xia"]);
  await jump(screen, "wall-break-3p", "move", [screen]);
  const from = screen.inbox.length;
  for (;;) {
    await screen.send({ type: "dev_action", action: "expireNow" });
    const { view } = await screen.next("view", ({ view }) => isGame(view));
    if (isAt("over")({ type: "view", view, paused: false })) break;
  }
  const beats = beatsOf(screen.inbox.slice(from));
  assert.deepEqual(beats.slice(0, 2), [["moved"], ["walled"]]);
  assert.ok(beats.some(([type]) => type === "skipped"));
  assert.deepEqual(beats.at(-1), ["over"]);
});

test("one clock covers break, move and wall, and beats do not use it", async (t) => {
  const server = await startServer(t, TIMED);
  const room = await openRoom(server, ["Zoe", "Yan"]);
  const { screen } = room;
  const [zoe, yan] = clientsOf(room) as [TestClient, TestClient];
  await screen.send({ type: "configure", config: { turnSeconds: 30, wallBreak: "on" } });
  await screen.send({ type: "start" });
  const turn = (client: TestClient, at: GameView["phase"]["at"], turnCount: number) =>
    client.next("view", ({ view }) => isGame(view) && view.phase.at === at && view.turnCount === turnCount);

  // Each placement gets a full clock, also Yan's two in a row and Zoe's last one before the first move.
  for (const [step, player] of [zoe, yan, yan, zoe, zoe, yan, yan, zoe].entries()) {
    const { timeLeftMs } = await player.next("view", ({ view }) => isGame(view) && view.phase.at === "place" && view.phase.step === step);
    near(timeLeftMs, TURN_MS - 60, TURN_MS);
    if (step === 0 || step === 2) await sleep(150);
    await player.send({ type: "place", r: step < 4 ? 0 : 6, c: step % 4 });
  }

  near((await turn(zoe, "move", 0)).timeLeftMs, TURN_MS - 60, TURN_MS);
  await zoe.send({ type: "move", piece: 0, to: { r: 1, c: 0 } });
  await turn(zoe, "wall", 0);
  await zoe.send({ type: "wall", dir: "S" });
  near((await turn(yan, "move", 1)).timeLeftMs, TURN_MS - 60, TURN_MS);
  await yan.send({ type: "move", piece: 2, to: { r: 1, c: 2 } });
  await turn(yan, "wall", 1);
  await yan.send({ type: "wall", dir: "S" });

  near((await turn(zoe, "move", 2)).timeLeftMs, TURN_MS - 60, TURN_MS);
  await sleep(300);
  await zoe.send({ type: "breakWall", piece: 0, dir: "S" });
  assert.equal((await zoe.next("beat")).durationMs, 260);
  // 1200 ms at most after the 300 ms wait. The 260 ms beat would bring it to 940 ms.
  const broken = (await turn(zoe, "move", 2)).timeLeftMs;
  near(broken, 1000, 1200);
  await sleep(200);
  await zoe.send({ type: "move", piece: 0, to: { r: 2, c: 0 } });
  const moved = (await turn(zoe, "wall", 2)).timeLeftMs;
  near(moved, broken! - 350, broken! - 190);

  // Nothing more from Zoe: the rest of the same clock runs out, then Yan gets a full one.
  const waited = performance.now();
  near((await turn(yan, "move", 3)).timeLeftMs, TURN_MS - 60, TURN_MS);
  near(performance.now() - waited, moved! - 50, moved! + 400);
});

test("frozen and fast modes keep the time already used", async (t) => {
  const server = await startServer(t, TIMED);
  const room = await openRoom(server, ["Zoe", "Yan"]);
  const [zoe] = clientsOf(room) as [TestClient];
  const mode = async (timerMode: "normal" | "fast" | "frozen") => {
    zoe.skip();
    await zoe.send({ type: "dev_action", action: "setTimerMode", timerMode });
    return zoe.next("view", (message) => message.timerMode === timerMode);
  };
  await jump(zoe, "timed", "move", [zoe]);
  await sleep(300);
  assert.equal((await mode("frozen")).timeLeftMs, undefined);
  await sleep(100);
  await zoe.send({ type: "move", piece: 0, to: { r: 2, c: 1 } });
  assert.equal((await zoe.view("wall")).timeLeftMs, undefined);
  near((await mode("normal")).timeLeftMs, 1000, 1200);
  near((await mode("fast")).timeLeftMs, 140, 180);
});

test("timed games pause cleanly on screen disconnect and pause button", async (t) => {
  const server = await startServer(t, { ...DEV, timerScale: 0.02 });
  const { code, screen, token, phones } = await openRoom(server, ["Zoe", "Yan"]);
  const zoe = phones[0]!.client;
  const [first] = await jump(screen, "timed", "move", [screen, zoe]);
  near(first!.timeLeftMs, 400, 600);
  await sleep(100);
  await screen.close();

  await sleep(600);
  const back = new TestClient(server);
  await back.send({ type: "rejoin", code, token });
  assert.equal((await back.next("welcome")).role, "screen");
  const resumed = await back.view("move");
  assert.equal(resumed.paused, false);
  near(resumed.timeLeftMs, 250, 510);

  await back.send({ type: "pause", paused: true });
  const paused = await back.view("move");
  assert.equal(paused.paused, true);
  await sleep(600);
  await back.send({ type: "pause", paused: false });
  near((await back.view("move")).timeLeftMs, paused.timeLeftMs! - 20, paused.timeLeftMs!);
  assert.equal((await zoe.next("beat")).events[0]!.type, "moved");
  assert.equal((await zoe.next("beat")).events[0]!.type, "walled");
  assert.deepEqual((await zoe.view("move")).view.phase, { at: "move", turn: 1 });
});

test("inactive takeover plays defaults while another phone is connected and waits when none are left", async (t) => {
  const server = await startServer(t, { ...FAST_GAME, inactiveAfterMs: 30 });
  const { code, screen, phones } = await openRoom(server, ["Zoe", "Yan"]);
  await screen.send({ type: "start" });
  await screen.view("place");
  for (const { client } of phones) await client.close();
  await screen.next("view", ({ inactive }) => inactive?.length === 2);
  await sleep(120);
  assert.deepEqual(beatsOf(screen.inbox), []);

  const back = new TestClient(server);
  back.autoplay(1);
  await back.send({ type: "rejoin", code, token: phones[0]!.token });
  await screen.view("over");
});

test("every preset and scenario opens with its phase and player count", async (t) => {
  const phases = DEV_PRESETS.map(({ id }) => {
    const { phase, players } = buildPresetState(id, ["Zoe", "Yan", "Xia", "Wes"], 7);
    return [id, phase.at, players.length];
  });
  assert.deepEqual(phases, [
    ["place", "place", 2], ["move-2p", "move", 2], ["wall-phase", "wall", 2], ["wall-break-3p", "move", 3],
    ["timed", "move", 2], ["last-wall", "wall", 2], ["game-over", "over", 2],
  ]);
  assert.deepEqual(listScenarios(new URL("./missing/", import.meta.url)), []);

  const server = await startServer(t, DEV);
  const { screen, phones: [zoe] } = await openRoom(server, ["Zoe", "Yan", "Xia"]);
  await screen.send({ type: "dev_jump", preset: "move-2p" });
  assert.deepEqual((await screen.next("error")).params, { count: 2 });
  await screen.send({ type: "dev_jump", preset: "scenario:nope" });
  assert.equal((await screen.next("error")).reason, "Unknown scenario");
  const [jumped] = await jump(screen, "scenario:wall-break-3p", "over", [zoe!.client]);
  const { view } = jumped!;
  assert.deepEqual(view.phase, { at: "over", winners: [2] });
  assert.deepEqual(view.players.map(({ name, score }) => [name, score]), [["Zoe", 3], ["Yan", 4], ["Xia", 42]]);
  assert.ok(listScenarios().includes("wall-break-3p"));
});

test("dev actions, configure, restart, and ping timeout", async (t) => {
  const server = await startServer(t, { ...DEV, pingIntervalMs: 50 });
  const { screen, phones: [phone] } = await openRoom(server, ["Zoe"]);
  const zoe = phone!.client;
  const { devPresets, scenarios } = await zoe.next("view");
  assert.deepEqual([devPresets, scenarios], [DEV_PRESETS, listScenarios()]);

  await screen.send({ type: "configure", config: { wallBreak: "on" } });
  await screen.send({ type: "configure", config: { turnSeconds: 90 } });
  const { view: lobby } = await zoe.next("view", ({ view }) => view.config.turnSeconds === 90);
  assert.deepEqual(lobby.config, { turnSeconds: 90, wallBreak: "on", mode: "classic" });
  await zoe.send({ type: "configure", config: { turnSeconds: 0 } } satisfies ClientMessage);
  assert.equal((await zoe.next("error")).code, "screenOnly");

  await zoe.send({ type: "dev_action", action: "fillAndStart", players: 4, botKind: "greedy" });
  const { view } = await zoe.view("place");
  assert.deepEqual(view.players.map(({ wallBreaks }) => wallBreaks), [1, 1, 1, 1]);
  await zoe.send({ type: "dev_action", action: "resetRoom" });
  const { view: reset } = await zoe.next("view", ({ view }) => !isGame(view));
  assert.equal(reset.players.length, 1);

  await jump(zoe, "game-over", "over", [zoe]);
  await zoe.send({ type: "restart" });
  assert.equal((await zoe.view("place")).view.turnCount, 0);
  await jump(zoe, "game-over", "over", [zoe]);
  screen.skip();
  await zoe.send({ type: "restart", toLobby: true });
  await screen.next("view", ({ view }) => !isGame(view));

  // Unresponsive screen gets reaped by pingIntervalMs and pauses the game.
  const raw = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, { autoPong: false });
  t.after(() => raw.terminate());
  await once(raw, "open");
  const code = await new Promise<string>((resolve) => {
    raw.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === "welcome") resolve(msg.code);
    });
    raw.send(JSON.stringify({ type: "create" }));
  });
  const watcher = new TestClient(server);
  await watcher.send({ type: "join", code, name: "Ana" });
  await watcher.next("welcome");
  await watcher.send({ type: "dev_action", action: "fillAndStart" });
  await watcher.view("place");
  if (raw.readyState !== WebSocket.CLOSED) await once(raw, "close", { signal: AbortSignal.timeout(2000) });
  assert.equal((await watcher.next("view", (msg) => msg.paused)).paused, true);
});
