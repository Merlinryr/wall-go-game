import { rankPlayers, winnerNames, type GameView, type Lang, type Link, type Messages, type PlayerId } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { mark } from "../atoms/mark.ts";

export const podium = (t: Messages, lang: Lang, { players }: GameView, winners: PlayerId[], fresh: boolean, send: Link["send"]) =>
  el("section", { class: `panel scores-panel${fresh ? " fresh" : ""}`, "data-testid": "final-scores" }, [
    el("h2", {}, t.screen.finalScores),
    el("p", { class: "winner-line", "data-testid": "winners" }, t.common.winners(winnerNames(lang, winners, players))),
    el("table", { class: "scores-table" }, [
      el("thead", {}, [el("tr", {}, [t.screen.colPlayer, t.screen.colScore, t.screen.colLargest].map((title) => el("th", { scope: "col" }, title)))]),
      el("tbody", {}, rankPlayers(players).map(({ id, name, score, largest }) =>
        el("tr", { class: winners.includes(id) && "winner-row", style: `--team:${playerColor(id)}` }, [
          el("td", {}, [el("span", { class: "score-name" }, [mark(id), name])]),
          el("td", {}, [el("strong", {}, String(score))]),
          el("td", {}, String(largest)),
        ]))),
    ]),
    el("div", { class: "row" }, [
      button(t.screen.playAgain, "restart-game", () => send({ type: "restart" }), { class: "btn-primary" }),
      button(t.screen.returnLobby, "return-lobby", () => send({ type: "restart", toLobby: true })),
    ]),
  ]);
