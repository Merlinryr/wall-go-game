import type { Messages, Phase, PublicPlayer } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import { badge } from "../atoms/badge.ts";
import { el } from "../atoms/el.ts";
import { mark } from "../atoms/mark.ts";

/** No score during the draft: one piece alone owns the full board, so 49 would mislead. */
export function scoreCard(t: Messages, phase: Phase, { id, name, score, largest, wallBreaks, charge }: PublicPlayer, away: boolean) {
  const active = phase.at !== "over" && phase.turn === id;
  return el("article", {
    class: "cloth player-card", style: `--team:${playerColor(id)}`, "aria-current": active && "true", "data-testid": `player-${id}`,
  }, [
    el("div", { class: "score-name" }, [mark(id), el("strong", { class: "seat-name" }, name), away && badge(t.common.inactive, "warn")]),
    phase.at !== "place" && el("p", { class: "score-value", "data-testid": `score-${id}` }, t.common.score(score)),
    phase.at !== "place" && el("p", { class: "hint" }, t.common.largest(largest)),
    wallBreaks > 0 && el("p", { class: "row hint", "data-testid": `breaks-${id}` }, [el("span", { class: "break-icon" }), t.common.wallBreaks(wallBreaks)]),
    charge > 0 && el("p", { class: "row hint", "data-testid": `charge-${id}` }, [el("span", { class: "charge-icon" }, "★"), t.common.charge]),
  ]);
}
