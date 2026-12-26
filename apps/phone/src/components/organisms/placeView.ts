import type { Phase } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { Context } from "../../context.ts";
import { el } from "../atoms/el.ts";
import { gridBoard } from "../molecules/gridBoard.ts";
import { turnShell } from "../molecules/turnShell.ts";

export function placeView(context: Context, { turn, step, total }: Extract<Phase, { at: "place" }>): HTMLElement {
  const { t, view, send } = context;
  const mine = turn === view.me.id;
  return turnShell(context, "place-view", turn, t.phone.place,
    gridBoard(context, {
      onCell: ({ r, c }, piece) => (mine && !piece && !view.runes.some((rune) => rune.r === r && rune.c === c) ? { kind: "place", tap: () => send({ type: "place", r, c }) } : undefined),
    }),
    el("ol", { class: "draft", role: "img", "aria-label": t.common.placeStep(step + 1, total), "data-testid": "draft" },
      ...Array.from({ length: total }, (_, i) => {
        const owner = i === step ? turn : view.pieces[i]?.owner;
        return el("li", { style: owner !== undefined && `--team:${playerColor(owner)}`, "aria-current": i === step && "step" }, owner !== undefined && owner + 1);
      })),
  );
}
