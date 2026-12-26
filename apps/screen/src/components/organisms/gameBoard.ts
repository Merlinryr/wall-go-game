import { phaseLabel, playerName, type GameView, type Lang, type Link, type Messages, type PlayerId } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { BoardDelta } from "../../utils/boardDiff.ts";
import { el } from "../atoms/el.ts";
import { flatBoard } from "../molecules/flatBoard.ts";
import { podium } from "../molecules/podium.ts";
import { scoreCard } from "../molecules/scoreCard.ts";

export const commandBar = (t: Messages, view: GameView, clock: Node, pauseBtn: Node | false) =>
  el("div", { class: "row command-bar" }, [
    el("strong", { "data-testid": "phase" }, phaseLabel(t, view)),
    view.config.mode !== "classic" && el("span", { class: "muted", "data-testid": "mode" }, t.modes[view.config.mode].name),
    view.phase.at !== "over" && el("span", { class: "turn-name", style: `--team:${playerColor(view.phase.turn)}`, "data-testid": "turn" },
      t.common.turnOf(playerName(view.players, view.phase.turn))),
    clock,
    pauseBtn,
  ]);

type Options = { header: Node | false; delta: BoardDelta; inactive?: PlayerId[]; send: Link["send"] };

export const gameBoard = (t: Messages, lang: Lang, view: GameView, { header, delta, inactive = [], send }: Options) =>
  el("section", { class: "board-view" }, [
    header,
    view.phase.at === "over"
      ? podium(t, lang, view, view.phase.winners, delta.gameOver, send)
      : el("div", { class: "players" }, view.players.map((player) => scoreCard(t, view.phase, player, inactive.includes(player.id)))),
    flatBoard(t, view, delta),
  ]);
