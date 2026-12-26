import type { Messages, PlayerView } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import { el } from "../atoms/el.ts";
import { mark } from "../atoms/mark.ts";

/** No score during the draft: one piece alone owns the full board, so 49 would mislead. */
export const playerStrip = (t: Messages, { players, phase, me }: PlayerView) =>
  el("ul", { class: "strip", "data-testid": "strip" }, ...players.map(({ id, name, score, wallBreaks, charge }) =>
    el("li", { class: id === me.id ? "strip-item me" : "strip-item", style: `--team:${playerColor(id)}`, "aria-current": phase.at !== "over" && phase.turn === id && "true" },
      mark(id),
      phase.at !== "place" && el("strong", { "aria-label": t.common.score(score), role: "img" }, score),
      wallBreaks > 0 && el("span", { class: "break-icon", role: "img", "aria-label": t.common.wallBreaks(wallBreaks) }),
      charge > 0 && el("span", { class: "charge-icon", role: "img", "aria-label": t.common.charge }, "★"),
      el("span", { class: "strip-name" }, name),
    )));
