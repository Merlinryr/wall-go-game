import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, test, type TestContext } from "node:test";
import { chromium, errors as playwright, type Browser, type FrameLocator, type Page } from "playwright-core";
import { createDevServer } from "../apps/server/src/devServer.ts";
import { buildJoinUrl } from "../apps/server/src/network.ts";
import { createGameServer, type GameServerOptions } from "../apps/server/src/server.ts";
import { TestClient } from "../apps/server/src/testing.ts";

type Phone = Page | FrameLocator;

const CHROME = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((path) => path && existsSync(path));
const BLOCKED_PORTS = "1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080";
const STEP_MS = 10_000;
const CLICK_MS = 1000;
const PHONE = { width: 360, height: 740 };
const LIMIT = { timeout: 90_000 };

let browser: Browser;
before(async () => {
  assert.ok(CHROME, "Chrome not found: set CHROME_PATH");
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: [`--explicitly-allowed-ports=${BLOCKED_PORTS}`] });
});
after(() => browser?.close());

const urlOf = ({ port }: { port: number }) => `http://127.0.0.1:${port}`;

async function startProdServer(t: TestContext, options: GameServerOptions = {}) {
  const server = await createGameServer({ devMode: false, port: 0, host: "127.0.0.1", ...options });
  t.after(() => server.close());
  return server;
}

async function startDevServer(t: TestContext) {
  const server = await createDevServer({ port: 0, host: "127.0.0.1", timerScale: 0.2, beatScale: 0.02 });
  t.after(() => server.close());
  return server;
}

/** Call before starting the server so pages close before `server.close()` waits on reconnecting sockets. */
function openPages(t: TestContext) {
  const errors: string[] = [];
  const pages: Page[] = [];
  t.after(() => Promise.all(pages.map((page) => page.close())));
  const open = async (url: string, viewport?: typeof PHONE, setup?: (page: Page) => Promise<unknown>) => {
    const page = await browser.newPage(viewport && { viewport });
    pages.push(page);
    page.setDefaultTimeout(STEP_MS);
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) errors.push(message.text());
    });
    await setup?.(page);
    await page.goto(url);
    return page;
  };
  return { open, errors };
}
type Open = ReturnType<typeof openPages>["open"];

async function openScreen(open: Open, base: string) {
  const screen = await open(base);
  return { screen, code: await screen.getByTestId("room-code").innerText() };
}

async function joinPhone(open: Open, base: string, code: string, name: string, lang = "en") {
  const phone = await open(`${base}/phone/?code=${code}&lang=${lang}`, PHONE);
  await phone.getByTestId("join-name").fill(name);
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();
  return phone;
}

const FAST_BEATS = { beatScale: 0.02 };
const MINE = 'main:not([inert]) > [data-turn="mine"]';

/** `body` clips its content, so the page width alone hides an overflow. */
async function checkWidth(page: Page, label: string) {
  const wide = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("html, body, #app, main, main > section")]
    .filter((node) => node.scrollWidth > node.clientWidth).map((node) => `${node.localName} ${node.scrollWidth}`));
  assert.deepEqual(wide, [], `Horizontal overflow on ${label}`);
}

/** Taps one action through the real UI. `pick` makes each choice. */
async function playPhoneStep(phone: Phone, pick: (count: number) => number): Promise<string | undefined> {
  const tap = async (selector: string) => {
    const targets = phone.locator(`${MINE} ${selector}`);
    const count = await targets.count();
    if (count) await targets.nth(pick(count)).click({ timeout: CLICK_MS });
    return count > 0;
  };
  try {
    if (await phone.getByTestId("over-view").count()) return "over";
    const turn = phone.locator(MINE);
    if (!await turn.count()) return;
    const view = await turn.getAttribute("data-testid", { timeout: CLICK_MS });
    if (view === "place-view") return await tap('[data-action="place"]') ? "place" : undefined;
    if (view === "wall-view") return await tap(pick(2) ? "button.side" : ".thumbs button:enabled") ? "wall" : undefined;
    if (await tap("button.side-break")) return "break";
    if (!await tap('[data-action="pick"]')) return;
    if (await tap("button.side-break")) return "break";
    return await tap('[data-action="go"]') ? "move" : undefined;
  } catch (error) {
    if (!(error instanceof playwright.TimeoutError)) throw error;
  }
}

async function playGame(phones: Phone[], onStep: (step: string, phone: Phone) => Promise<void> = async () => {}) {
  let choice = 7;
  const pick = (count: number) => (choice = (choice * 48271) % 2147483647) % count;
  const seen = new Set<string>();
  const deadline = Date.now() + 75_000;
  for (let over = 0; over < phones.length;) {
    assert.ok(Date.now() < deadline, `Game timed out after: ${[...seen]}`);
    over = 0;
    for (const phone of phones) {
      const step = await playPhoneStep(phone, pick);
      if (step === "over") over++;
      if (step) await onStep(step, phone);
      if (step) seen.add(step);
    }
  }
  return seen;
}

async function openGame(t: TestContext, names: [string, string], options: GameServerOptions = {}) {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t, options));
  const { screen, code } = await openScreen(open, base);
  const ana = await joinPhone(open, base, code, names[0]);
  const ben = await joinPhone(open, base, code, names[1]);
  await screen.getByTestId("start-btn").click();
  for (const phone of [ana, ben]) await phone.getByTestId("place-view").waitFor();
  return { screen, ana, ben, errors, base, open };
}

test("production serves both apps, separates #stage from #board, and blocks /table and dev messages", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await startProdServer(t);
  const base = urlOf(server);
  const { screen, code } = await openScreen(open, base);
  const health = await screen.request.get(`${base}/health`);
  assert.equal(health.status(), 200);
  assert.equal((await health.json()).ok, true);
  for (const path of ["/table", "/table.html"]) assert.equal((await screen.request.get(base + path)).status(), 404, path);

  assert.match(code, /^[A-Z]{4}$/);
  assert.equal(await screen.title(), "Wall Go");
  assert.equal(await screen.locator("#stage #board").count(), 0);
  await screen.locator("#board .lobby svg").waitFor();
  assert.equal(await screen.getByTestId("dev-panel").count(), 0);

  const socket = new TestClient(server);
  await socket.send({ type: "dev_jump", preset: "place" });
  assert.equal((await socket.next("error")).code, "devModeDisabled");
  await socket.close();
  assert.equal(await screen.locator(".hph-root").count(), 0);
  const debugScreen = await open(`${base}/?debug`);
  await debugScreen.locator(".hph-root").waitFor({ state: "attached" });
  assert.deepEqual(errors, []);
});

test("lobby: match settings apply, Leave frees a seat, and a closed phone reclaims its seat by name", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t));
  const { screen, code } = await openScreen(open, base);
  const seats = (count: number) => screen.waitForFunction((n) => document.querySelectorAll('[data-testid="seats"] li').length === n, count);
  const ana = await joinPhone(open, base, code, "Ana");
  const ben = await joinPhone(open, base, code, "Ben");
  await seats(2);
  await ben.getByTestId("leave").click();
  await ben.getByTestId("join-view").waitFor();
  await seats(1);

  const chloe = await joinPhone(open, base, code, "Chloe");
  await seats(2);
  await chloe.close();
  await screen.getByTestId("seats").getByText("Offline").waitFor();
  const again = await joinPhone(open, base, code, "Chloe");
  await screen.getByTestId("seats").getByText("Offline").waitFor({ state: "detached" });
  await seats(2);

  await screen.getByTestId("rules-config").locator("summary").click();
  for (const id of ["config-turn-30", "config-break-on"]) {
    await screen.getByTestId(id).click();
    await screen.locator(`[data-testid="${id}"][aria-pressed="true"]`).waitFor();
  }
  await screen.getByTestId("start-btn").click();
  await ana.getByTestId("place-view").waitFor();
  await again.getByTestId("place-view").waitFor();
  assert.match(await ana.getByTestId("timer").innerText(), /0:[123]\d/);
  assert.match(await screen.getByTestId("breaks-1").innerText(), /1/);
  assert.deepEqual(errors, []);
});

test("two phones play a full match in EN and FR, with no overflow at 360 px", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t, FAST_BEATS));
  const { screen, code } = await openScreen(open, base);
  const ana = await joinPhone(open, base, code, "Ana");
  const ben = await joinPhone(open, base, code, "Bénédicte Long Name", "fr");
  await checkWidth(ana, "lobby");
  await screen.getByTestId("start-btn").click();
  await ana.locator(MINE).waitFor();
  assert.equal(await screen.getByTestId("score-0").count(), 0, "no 49-cell score during the draft");
  assert.equal(await ben.locator(".grid-board button:enabled").count(), 0, "a waiting phone has no board action");

  const checked = new Set<string>();
  const seen = await playGame([ana, ben], async (step, phone) => {
    const key = `${step} ${phone === ana ? "EN" : "FR"}`;
    if (checked.has(key)) return;
    checked.add(key);
    for (const page of [ana, ben]) await checkWidth(page, key);
  });
  for (const step of ["place", "move", "wall", "over"]) assert.ok(seen.has(step), `Missing ${step}`);

  await screen.getByTestId("final-scores").waitFor();
  assert.match(await screen.getByTestId("winners").innerText(), /^Winner: /);
  assert.match(await ben.getByTestId("winners").innerText(), /^Gagnant : /);
  assert.match(await screen.getByTestId("log").innerText(), /Bénédicte Long Name moves/);
  await ana.getByTestId("restart-game").click();
  await ben.getByTestId("place-view").waitFor();
  assert.deepEqual(errors, []);
});

for (const seats of [["human", "greedy", "blocker"], ["human", "human", "human", "human"]]) {
  test(`${seats.length} seats complete a full game on /table`, LIMIT, async (t) => {
    const { open, errors } = openPages(t);
    const base = urlOf(await startDevServer(t));
    const table = await open(`${base}/table?seats=${seats}`);
    await table.getByTestId("table-join").click();
    const phones = seats.flatMap((role, seat) => (role === "human" ? [table.frameLocator(`iframe[data-slot="table-${seat}"]`)] : []));
    for (const phone of phones) await phone.getByTestId("lobby-view").waitFor();
    await table.getByTestId("table-start").click();
    await table.getByTestId("fallback-board").waitFor();
    await playGame(phones);
    assert.equal(await table.getByTestId("final-scores").locator("tbody tr").count(), seats.length);
    assert.deepEqual(errors, []);
  });
}

test("player names render strictly as text (XSS safe)", LIMIT, async (t) => {
  const names: [string, string] = ["<img src onerror=1>", "<svg onload=__x=1>"];
  const { screen, ana, ben, errors } = await openGame(t, names, FAST_BEATS);
  await ana.getByTestId("cell-0-0").click();
  await ben.locator(MINE).waitFor();
  for (const page of [screen, ana, ben]) {
    const text = await page.locator(":is(#board, #app)").innerText();
    for (const name of names) assert.ok(text.includes(name), name);
    assert.equal(await page.evaluate(() => (globalThis as { __x?: number }).__x), undefined);
    assert.equal(await page.locator(":is(#board, #app) :is(img, script, [onload], [onerror])").count(), 0);
  }
  assert.ok((await screen.getByTestId("log").innerText()).includes(names[0]));
  assert.deepEqual(errors, []);
});

test("beats and a lost main screen lock the phones, and the keyboard can play", LIMIT, async (t) => {
  const { screen, ana, ben, errors, base } = await openGame(t, ["Ana", "Ben"], { beatScale: 3 });
  const locked = (phone: Page, lock: string) => phone.locator(`main[data-lock="${lock}"]`).waitFor();
  await ana.getByTestId("cell-0-0").focus();
  await ana.keyboard.press("Enter");
  await locked(ana, "beat");
  assert.equal(await ana.locator("main[inert]").count(), 1);
  assert.match(await ana.getByTestId("beat").innerText(), /Ana places a piece on A1/);
  assert.match(await screen.getByTestId("beat").innerText(), /A1/);
  const [grid, pill] = await Promise.all(["grid-board", "beat"].map((id) => ana.getByTestId(id).boundingBox()));
  assert.ok(pill!.y >= grid!.y + grid!.height, "the beat pill does not cover the board");
  await locked(ben, "none");
  await ben.locator(MINE).waitFor();
  assert.equal(await ana.getByTestId("beat").innerText(), "");

  await screen.goto("about:blank");
  await locked(ben, "paused");
  assert.equal(await ben.locator("main[inert]").count(), 1);
  await screen.goto(base);
  await locked(ben, "none");
  await screen.getByTestId("player-0").waitFor();
  assert.deepEqual(errors, []);
});

test("turn clock: pause keeps the time left, and expiry plays for an idle player", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startDevServer(t));
  const table = await open(`${base}/table`);
  await table.getByTestId("table-join").click();
  const ana = table.frameLocator('iframe[data-slot="table-0"]');
  await table.frameLocator('iframe[data-slot="table-1"]').getByTestId("lobby-view").waitFor();
  await table.getByTestId("jump-timed").click();
  await ana.locator(MINE).waitFor();
  await table.getByTestId("pause-btn").click();
  await ana.locator('main[data-lock="paused"]').waitFor();
  const held = await table.getByTestId("countdown").innerText();
  assert.match(held, /Paused \(0:0\d\)/);
  await new Promise((done) => setTimeout(done, 700));
  assert.equal(await table.getByTestId("countdown").innerText(), held);
  await table.getByTestId("pause-btn").click();
  await ana.locator('[data-turn="other"]').waitFor();
  await table.getByTestId("log").getByText("Ana places a wall").waitFor();
  assert.deepEqual(errors, []);
});

test("a phone reload, a reopened browser and wake events keep the seat and the state", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t, FAST_BEATS));
  const { screen, code } = await openScreen(open, base);
  const context = await browser.newContext({ viewport: PHONE, locale: "en-US" });
  t.after(() => context.close());
  let phone = await context.newPage();
  await phone.goto(`${base}/phone/?code=${code}`);
  await phone.getByTestId("join-name").fill("Ana");
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();
  await joinPhone(open, base, code, "Ben");
  await screen.getByTestId("start-btn").click();
  await phone.getByTestId("cell-3-3").click();
  const kept = phone.getByTestId("cell-3-3").getByTestId("piece-0");
  await kept.waitFor();

  await phone.reload();
  await kept.waitFor();
  await phone.close();
  phone = await context.newPage();
  await phone.goto(`${base}/phone/`);
  await phone.getByTestId("cell-3-3").getByTestId("piece-0").waitFor();
  assert.match(await phone.locator(".strip-item.me").innerText(), /Ana/);
  await phone.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await phone.locator('main[data-lock="none"]').waitFor();
  assert.deepEqual(errors, []);
});

test("Dev Lab: presets, Wall Break, skipped player, last wall, timer modes, expire, fill, reset and snapshot", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startDevServer(t));
  const { screen, code } = await openScreen(open, base);
  const phone = await joinPhone(open, base, code, "Ana");
  await screen.locator('[data-testid="dev-panel"] > summary').click();
  await screen.getByTestId("timer-frozen").click();
  await screen.locator('[data-testid="timer-frozen"][aria-pressed="true"]').waitFor();

  await screen.getByTestId("jump-wall-break-3p").click();
  await phone.getByTestId("break-toggle").click();
  await phone.getByTestId("piece-5").click();
  await checkWidth(phone, "break");
  await phone.getByTestId("break-dir-S").click();
  await screen.getByTestId("breaks-0").waitFor({ state: "detached" });
  assert.equal(await screen.getByTestId("breaks-1").count(), 1);
  assert.equal(await phone.getByTestId("break-toggle").count(), 0);
  await phone.getByTestId("piece-5").click();
  await phone.getByTestId("stay").click();
  await phone.getByTestId("wall-view").waitFor();

  await screen.getByTestId("scenario").selectOption("skip-boxed-in");
  await screen.getByTestId("dev-scenario").click();
  await phone.getByTestId("piece-5").click();
  await phone.getByTestId("stay").click();
  await phone.getByTestId("wall-btn-S").click();
  await screen.getByTestId("log").getByText("cannot act and is skipped").waitFor();
  await screen.getByTestId("turn").getByText("Blake").waitFor();

  await screen.getByTestId("jump-last-wall").click();
  await phone.getByTestId("wall-dir-N").waitFor();
  await phone.getByTestId("wall-btn-S").click();
  await phone.getByTestId("over-view").waitFor();
  await screen.getByTestId("return-lobby").click();
  await phone.getByTestId("lobby-view").waitFor();
  await screen.getByTestId("jump-game-over").click();
  await screen.getByTestId("final-scores").waitFor();

  await screen.getByTestId("dev-copy").click();
  const snap = JSON.parse(await screen.getByTestId("dev-snapshot").innerText());
  assert.equal(snap.code, code);
  assert.equal(snap.timerMode, "frozen");
  assert.equal(typeof snap.seed, "number");
  assert.equal(snap.view.phase.at, "over");
  assert.ok(Array.isArray(snap.logEvents));

  await screen.getByTestId("dev-reset").click();
  await phone.getByTestId("lobby-view").waitFor();
  await screen.waitForFunction(() => document.querySelectorAll('[data-testid="seats"] li').length === 1);
  await screen.getByTestId("dev-fill").click();
  await phone.locator(MINE).waitFor();
  await screen.getByTestId("player-2").waitFor();
  await screen.getByTestId("dev-expire").click();
  await phone.getByTestId("piece-0").waitFor();
  await screen.getByTestId("timer-normal").click();
  await screen.locator('[data-testid="timer-normal"][aria-pressed="true"]').waitFor();
  assert.deepEqual(errors, []);
});

test("without WebGPU, a full bot game is visible on the 2D board", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t, FAST_BEATS));
  const screen = await open(base, undefined, (page) => page.addInitScript("Object.defineProperty(Navigator.prototype, 'gpu', { value: undefined })"));
  await screen.getByTestId("add-bot-greedy").click();
  await screen.getByTestId("add-bot-blocker").click();
  await screen.getByTestId("start-btn").click();
  const board = screen.getByTestId("fallback-board");
  await board.waitFor({ state: "visible" });
  await screen.getByTestId("final-scores").waitFor({ timeout: 60_000 });
  assert.equal(await screen.locator("body.gpu-ready").count(), 0);
  assert.equal(await board.isVisible(), true);
  assert.equal(await board.locator(".piece").count(), 8);
  assert.ok(await board.locator(".wall").count() > 6);
  const owned = await board.locator(".cell.owned").count();
  const scores = await screen.locator('[data-testid="final-scores"] tbody strong').allInnerTexts();
  assert.equal(owned, scores.reduce((sum, score) => sum + Number(score), 0));

  await screen.evaluate(() => document.body.classList.add("gpu-ready"));
  assert.equal(await board.isVisible(), false);
  assert.deepEqual(errors, []);
});

test("the QR code hands the screen language to the phone", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await startProdServer(t);
  const base = urlOf(server);
  const { screen, code } = await openScreen(open, base);
  await screen.getByTestId("lang-fr").click();
  assert.equal(await screen.evaluate(() => document.documentElement.lang), "fr");
  const qrUrl = await screen.getByTestId("join-url").innerText();
  assert.equal(qrUrl, `${buildJoinUrl(server.baseUrl, code)}&lang=fr`);
  const { pathname, search } = new URL(qrUrl);
  const phone = await open(`${base}${pathname}${search}`, PHONE);
  assert.match(await phone.getByTestId("join-submit").innerText(), /Rejoindre/);
  await checkWidth(phone, "join");
  assert.deepEqual(errors, []);
});

test("production server works end-to-end on a subroute (/play)", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const server = await createGameServer({ devMode: false, port: 0, host: "127.0.0.1", basePath: "/play", trustProxy: true });
  t.after(() => server.close());
  const base = urlOf(server);

  const screen = await open(`${base}/play`);
  assert.match(screen.url(), /\/play\/$/);
  const code = await screen.getByTestId("room-code").innerText();
  await screen.locator("#board .lobby svg").waitFor();
  assert.ok((await screen.getByTestId("join-url").innerText()).endsWith(`/play/phone/?code=${code}&lang=en`));

  const phone = await open(`${base}/play/phone/?code=${code}`);
  await phone.getByTestId("join-name").fill("Ana");
  await phone.getByTestId("join-submit").click();
  await phone.getByTestId("lobby-view").waitFor();

  await screen.getByTestId("add-bot-greedy").click();
  await screen.getByTestId("start-btn").click();
  await phone.getByTestId("lobby-view").waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});

test("main screen rules modal opens, switches language and closes in lobby and game", LIMIT, async (t) => {
  const { open, errors } = openPages(t);
  const base = urlOf(await startProdServer(t, FAST_BEATS));
  const { screen } = await openScreen(open, base);
  const btn = screen.getByTestId("rules-btn");
  const modal = screen.getByTestId("rules-modal");

  assert.equal(await btn.innerText(), "Rules");
  await btn.click();
  await modal.waitFor({ state: "visible" });
  assert.match(await modal.innerText(), /How to play Wall Go/);
  assert.match(await modal.innerText(), /Wall Break/);
  await screen.getByTestId("rules-close").click();
  await modal.waitFor({ state: "hidden" });

  await screen.getByTestId("lang-fr").click();
  assert.equal(await btn.innerText(), "Règles");
  await screen.getByTestId("add-bot-greedy").click();
  await screen.getByTestId("add-bot-blocker").click();
  await screen.getByTestId("start-btn").click();
  await screen.getByTestId("player-0").waitFor();

  await btn.click();
  await modal.waitFor({ state: "visible" });
  assert.match(await modal.innerText(), /Règles de Wall Go/);
  assert.match(await modal.innerText(), /Brise-mur/);
  await screen.getByTestId("rules-close").click();
  await modal.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});
