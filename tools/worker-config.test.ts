import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import type { ClientMessage, ServerMessage } from "@wallgo/protocol";
import { RoomHub, type HubOptions } from "../apps/server/src/hub.ts";

function startHub(t: TestContext, options?: HubOptions) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const started = t.mock.method(globalThis, "setInterval");
  const stopped = t.mock.method(globalThis, "clearInterval");
  const hub = new RoomHub(options);
  t.after(() => hub.close());
  const connect = (address = "203.0.113.1") => {
    const inbox: ServerMessage[] = [];
    const { onMessage, onClose } = hub.connect({ send: (message) => void inbox.push(message) }, address, "https://game.example");
    return {
      inbox,
      onClose,
      async send(message: ClientMessage) {
        inbox.length = 0;
        onMessage(JSON.stringify(message));
        await settle();
      },
      welcome: () => inbox.find((message) => message.type === "welcome")!,
      error: () => inbox.find((message) => message.type === "error")?.code,
    };
  };
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { hub, connect, tick, started: () => started.mock.callCount(), stopped: () => stopped.mock.callCount() };
}

test("the Worker config is safe to publish and fits the free plan", () => {
  const text = readFileSync(new URL("../cloudflare/wrangler.jsonc", import.meta.url), "utf8");
  const config = JSON.parse(text);
  assert.doesNotMatch(text, /account_id|token|secret/i);
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.migrations, [{ tag: "v1", new_sqlite_classes: ["WallGoHub"] }]);
  assert.deepEqual(config.durable_objects.bindings, [{ name: "HUB", class_name: "WallGoHub" }]);
  assert.deepEqual(config.routes, [{ pattern: "wallgo.merlinroyer.com", custom_domain: true }]);
});

test("a hub creates, joins, rejoins and leaves rooms, and refuses dev messages", async (t) => {
  const { hub, connect } = startHub(t);
  const screen = connect();
  await screen.send({ type: "create" });
  const { code } = screen.welcome();
  assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  assert.ok(hub.hasRoom(code));
  const view = screen.inbox.find((message) => message.type === "view")!.view;
  assert.equal("localUrl" in view && view.localUrl, `https://game.example/phone/?code=${code}`);

  const phone = connect();
  await phone.send({ type: "join", code, name: "Zoe" });
  const { token } = phone.welcome();
  phone.onClose();
  const back = connect();
  await back.send({ type: "rejoin", code, token });
  assert.equal(back.welcome().token, token);

  for (const message of [{ type: "dev_jump", preset: "place" }, { type: "dev_action", action: "fillAndStart" }] as const) {
    await screen.send(message);
    assert.equal(screen.error(), "devModeDisabled");
  }
  await back.send({ type: "leave" });
  assert.equal(back.error(), undefined);
  await back.send({ type: "leave" });
  assert.equal(back.error(), "joinFirst");
  assert.equal(hub.roomCount(), 1);
});

test("wrong codes double the delay for their own address, and a valid join resets it", async (t) => {
  const { connect, tick } = startHub(t, { wrongCodeBaseDelayMs: 100 });
  const screen = connect();
  await screen.send({ type: "create" });
  const { code } = screen.welcome();
  const wrong = { type: "join", code: code === "AAAA" ? "BBBB" : "AAAA", name: "Eve" } as const;
  const eve = connect();
  const guess = async (client: typeof eve, delayMs: number) => {
    await client.send(wrong);
    await tick(delayMs - 1);
    assert.equal(client.error(), undefined);
    await tick(1);
    assert.equal(client.error(), "roomNotFound");
  };
  for (const delayMs of [100, 200, 400]) await guess(eve, delayMs);
  await guess(connect("203.0.113.2"), 100);

  const [first, second] = [connect(), connect()];
  await first.send(wrong);
  await second.send(wrong);
  await tick(800);
  assert.deepEqual([first.error(), second.error()], ["roomNotFound", undefined]);
  await tick(1600);
  assert.equal(second.error(), "roomNotFound");

  await eve.send({ type: "join", code, name: "Eve" });
  assert.equal(eve.welcome().code, code);
  await guess(eve, 100);
});

test("the sweep deletes empty rooms, stops when idle and starts again", async (t) => {
  const { hub, connect, tick, started, stopped } = startHub(t, { emptyRoomTtlMs: 1000 });
  assert.equal(started(), 0);
  const screen = connect();
  await screen.send({ type: "create" });
  await tick(5000);
  assert.deepEqual([hub.roomCount(), started(), stopped()], [1, 1, 0]);
  screen.onClose();
  await tick(1250);
  assert.deepEqual([hub.roomCount(), started(), stopped()], [0, 1, 1]);

  const eve = connect();
  await eve.send({ type: "join", code: "AAAA", name: "Eve" });
  await tick(5000);
  assert.deepEqual([started(), stopped()], [2, 1], "the backoff memory keeps the sweep active");
  await tick(1500);
  assert.deepEqual([started(), stopped()], [2, 2]);
});
