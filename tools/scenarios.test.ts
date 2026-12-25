import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load, run, SCENARIOS, start } from "./console.ts";

for (const file of readdirSync(SCENARIOS)) {
  test(`scenario ${file}`, () => void load(file.replace(/\.txt$/, "")));
}

test("wrong expect fails without mutating state", () => {
  const session = start(3, 1);
  const { state } = session;
  for (const line of ["expect ana 99", "expect phase over", "expect ana 0 breaks=2", "expect turn ben", "ana place z9", "ben place a1", "bot ana bold"]) {
    assert.throws(() => run(session, line), line);
  }
  assert.equal(session.state, state);
});

test("the board shows pieces, walls, territories, scores and the prompt", () => {
  const output = run(load("tiebreak-largest"), "");
  assert.match(output, /^ {5}A {3}B {3}C {3}D {3}E {3}F {3}G$/m);
  assert.match(output, /^ 1 \|A0 \| a /m);
  assert.match(output, /^ 7 \|.*B5 \| · \|$/m);
  assert.match(output, /A ana: 24 cells, largest 23, wall breaks 0/);
  assert.match(output, /Winners: ben/);
  assert.match(run(start(3), ""), /Placement 1\/6: ana puts a piece/);
});

test("bots finish a game and replay reproduces the exact state", () => {
  const session = start(3, 5);
  for (const line of ["bot ben greedy", "bot chloe blocker", "bot ana random"]) run(session, line);
  assert.equal(session.state.phase.at, "over");
  const replay = start(3, 5);
  for (const line of session.log) run(replay, line);
  assert.deepEqual(replay.state, session.state);
});

test("sim prints a summary for every player count", () => {
  const output = execFileSync(process.execPath, [fileURLToPath(new URL("sim.ts", import.meta.url)), "5", "--players", "all"], { encoding: "utf8" });
  assert.equal(output.match(/games\/s/g)?.length, 3);
});
