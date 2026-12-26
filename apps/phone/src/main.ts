import "@wallgo/ui/theme.css";
import "./styles.css";
import {
  applyDocumentLang, createLink, detectLang, formatError, getMessages, MAX_NAME_LEN, phaseLabel, resolveWsUrl, saveLang,
  type ErrorCode, type ErrorParams, type GameEvent, type GameView, type Lang, type Link, type LobbyView, type PlayerView, type ServerMessage,
} from "@wallgo/protocol";
import { playerColor, playSound } from "@wallgo/ui";
import { button } from "./components/atoms/button.ts";
import { el } from "./components/atoms/el.ts";
import { status } from "./components/atoms/status.ts";
import { beatPill } from "./components/molecules/beatPill.ts";
import { langToggle } from "./components/molecules/langToggle.ts";
import { soundToggle } from "./components/molecules/soundToggle.ts";
import { timerBar } from "./components/molecules/timerBar.ts";
import { toast } from "./components/molecules/toast.ts";
import { gameOverView } from "./components/organisms/gameOverView.ts";
import { joinView } from "./components/organisms/joinView.ts";
import { lobbyView } from "./components/organisms/lobbyView.ts";
import { moveView } from "./components/organisms/moveView.ts";
import { placeView } from "./components/organisms/placeView.ts";
import { runeView } from "./components/organisms/runeView.ts";
import { wallView } from "./components/organisms/wallView.ts";
import type { Context, Draft } from "./context.ts";
import { patch } from "./utils/patch.ts";

const params = new URLSearchParams(location.search);
const code = params.get("code")?.trim().toUpperCase().match(/^[A-Z]{4}$/)?.[0] ?? "";
const name = (params.get("name") ?? "").trim().slice(0, MAX_NAME_LEN);
let autojoin = params.get("autoconnect") === "1" && code !== "" && name !== "";

const slot = params.get("slot");
let lang: Lang = detectLang();
let t = getMessages(lang);
let last: Extract<ServerMessage, { type: "view" }> | null = null;
let lastError: { code: ErrorCode; params?: ErrorParams; reason: string } | null = null;
let endsAt: number | undefined;
/** The events of the current beat. The page stays locked until the next view. */
let beat: GameEvent[] | undefined;
let draft: Draft = {};
let shown = "";

const bar = timerBar(() => link.reconnectNow());
const toggle = langToggle(setLang);
const sound = soundToggle();
const pill = beatPill();
const errors = toast("error", "alert");
const page = el("main");
const app = document.querySelector<HTMLElement>("#app")!;

app.append(
  el("header", { class: "topbar phone-bar" },
    el("div", { class: "phone-bar-row" }, bar.node, el("div", { class: "row header-actions" }, toggle.node, sound.node)),
    errors.node,
  ),
  page,
  pill.node,
);

applyDocumentLang(lang, t.phoneTitle);
toggle.update(lang, t);
sound.update(t);

let link = connect();
if (code && link.getSession()?.code !== code) link.clearSession();
draw();
setInterval(tick, 250);

function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  t = getMessages(lang);
  saveLang(lang);
  applyDocumentLang(lang, t.phoneTitle);
  toggle.update(lang, t);
  sound.update(t);
  if (lastError && errors.node.childNodes.length) {
    errors.show([formatError(lang, lastError.code, lastError.params, lastError.reason)], t.common.dismiss);
  }
  showBeat();
  draw();
}

function connect(): Link {
  return createLink({
    url: resolveWsUrl("../ws", location.href),
    storageKey: `wallgo-phone-${slot ?? "main"}`,
    storage: slot ? "session" : "local",
    onMessage: receive,
    onStatus: () => tick(),
    onOpen: (hasSession) => {
      if (autojoin && !hasSession) link.send({ type: "join", code, name });
    },
  });
}

function forget() {
  link.clearSession();
  last = null;
  beat = undefined;
  showBeat();
  endsAt = undefined;
  syncLock();
}

/** A pause does not lock the lobby: a player must be able to leave when the main screen is gone. */
function lockOf(): "none" | "beat" | "paused" | "offline" {
  if (last && link.status() !== "open") return "offline";
  if (last?.paused && "me" in last.view) return "paused";
  return beat ? "beat" : "none";
}

function syncLock() {
  const lock = lockOf();
  page.dataset.lock = lock;
  page.inert = lock !== "none";
}

function showBeat() {
  if (beat && last && "me" in last.view) pill.show(t, lang, beat, last.view);
  else pill.clear();
}

const isMyTurn = (view: GameView | LobbyView | undefined) =>
  Boolean(view && "me" in view && view.phase.at !== "over" && view.phase.turn === view.me.id);
const seqOf = (view: GameView | LobbyView | undefined) => (view && "seq" in view ? view.seq : undefined);

function leave() {
  if (last && "at" in last.view && link.status() === "open") link.send({ type: "leave" });
  forget();
  autojoin = false;
  link.close();
  link = connect();
  draw();
}

function receive(message: ServerMessage) {
  switch (message.type) {
    case "welcome":
      params.set("code", message.code);
      history.replaceState(null, "", `?${params}`);
      break;
    case "view": {
      const { view, timeLeftMs } = message;
      if (isMyTurn(view) && !isMyTurn(last?.view)) playSound("ready");
      if (seqOf(view) !== seqOf(last?.view)) draft = {};
      last = message;
      beat = undefined;
      showBeat();
      endsAt = timeLeftMs === undefined ? undefined : Date.now() + timeLeftMs;
      break;
    }
    case "beat":
      beat = message.events;
      endsAt = undefined;
      showBeat();
      return tick();
    case "error":
      lastError = { code: message.code, params: message.params, reason: message.reason };
      errors.show([formatError(lang, message.code, message.params, message.reason)], t.common.dismiss);
      playSound("error");
      if (message.code === "roomNotFound") forget();
  }
  draw();
}

function gamePage(view: PlayerView): HTMLElement {
  const context: Context = {
    lang, t, view, draft,
    send: (message) => link.send(message),
    change(next) {
      Object.assign(draft, next);
      draw();
    },
  };
  switch (view.phase.at) {
    case "place": return placeView(context, view.phase);
    case "move": return moveView(context, view.phase);
    case "wall": return wallView(context, view.phase);
    case "rune": return runeView(context, view.phase);
    case "over": return gameOverView(context, view.phase);
  }
}

function currentPage(): HTMLElement {
  const view = last?.view;
  if (view && "at" in view) return lobbyView(t, view, link.getSession()?.playerId, leave);
  if (view && "me" in view) return gamePage(view);
  if (!link.getSession()) return joinView(t, code, name, (message) => link.send(message));
  return el("section", { class: "view-shell", "data-testid": "wait-view" },
    status(t.phone.goingToSeat),
    button({ testid: "leave", onclick: leave }, t.phone.leave),
  );
}

function pageKey(): string {
  const view = last?.view;
  if (!view) return link.getSession() ? "wait" : "join";
  if ("at" in view) return view.at;
  return view.phase.at;
}

function draw() {
  const key = pageKey();
  if (key === shown && page.firstChild) patch(page.firstChild, currentPage());
  else {
    shown = key;
    draft = {};
    page.replaceChildren(currentPage());
    scrollTo(0, 0);
  }
  tick();
}

function tick() {
  const view = last?.view;
  const paused = last?.paused ?? false;
  syncLock();
  app.style.setProperty("--team", view && "me" in view ? playerColor(view.me.id) : "");
  bar.update({
    t,
    label: !view ? t.appName : "at" in view ? t.phases.lobby : "me" in view ? phaseLabel(t, view) : "",
    link: link.status(),
    paused,
    leftMs: paused ? last?.timeLeftMs : endsAt && endsAt - Date.now(),
  });
}
