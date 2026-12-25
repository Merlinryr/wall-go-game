import { playerName } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { Context } from "../../context.ts";
import { badge } from "../atoms/badge.ts";
import { el, type Child } from "../atoms/el.ts";
import { playerStrip } from "./playerStrip.ts";

type Texts = { heading: string; hint: string };

/** Shared frame of the three turn views. Other players see whose turn it is. */
export function turnShell({ t, view }: Context, testid: string, turn: number, { heading, hint }: Texts, ...children: Child[]): HTMLElement {
  const mine = turn === view.me.id;
  return el("section", { class: "view-shell turn-view", "data-testid": testid, "data-turn": mine ? "mine" : "other" },
    playerStrip(t, view),
    el("div", { class: "turn-head", style: `--team:${playerColor(turn)}`, role: "status" },
      el("div", { class: "turn-title" },
        el("h1", {}, mine ? heading : t.common.turnOf(playerName(view.players, turn))),
        mine && badge(t.phone.yourTurn, "good"),
      ),
      el("p", { class: "hint" }, mine ? hint : t.phone.watchScreen),
    ),
    ...children,
  );
}
