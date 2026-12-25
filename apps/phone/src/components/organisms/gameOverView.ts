import { rankPlayers, winnerNames, type Phase } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { mark } from "../atoms/mark.ts";
import { gridBoard } from "../molecules/gridBoard.ts";

export function gameOverView(context: Context, { winners }: Extract<Phase, { at: "over" }>): HTMLElement {
  const { lang, t, view, send } = context;
  return el("section", { class: "view-shell", "data-testid": "over-view" },
    el("h1", {}, winners.includes(view.me.id) ? t.phone.over.youWon : t.phone.over.gameOver),
    el("p", { class: "winner-line", "data-testid": "winners" }, t.common.winners(winnerNames(lang, winners, view.players))),
    el("ol", { class: "list" }, ...rankPlayers(view.players).map(({ id, name, score, largest }) =>
      el("li", { class: winners.includes(id) ? "list-row winner" : "list-row", style: `--team:${playerColor(id)}` },
        mark(id),
        el("span", { class: "grow" }, name, id === view.me.id && el("em", {}, t.common.youSuffix), el("span", { class: "hint rank-detail" }, t.common.largest(largest))),
        el("strong", {}, t.common.score(score)),
      ))),
    el("div", { class: "actions" },
      button({ testid: "restart-game", variant: "primary", onclick: () => send({ type: "restart" }) }, t.phone.over.playAgain),
      button({ testid: "return-lobby", onclick: () => send({ type: "restart", toLobby: true }) }, t.phone.over.returnLobby),
    ),
    gridBoard(context),
  );
}
