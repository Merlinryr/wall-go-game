import { BLAST_LINES, type Phase } from "@wallgo/protocol";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { gridBoard } from "../molecules/gridBoard.ts";
import { turnShell } from "../molecules/turnShell.ts";

export function runeView(context: Context, { turn, piece, effect }: Extract<Phase, { at: "rune" }>): HTMLElement {
  const { t, view, send } = context;
  const text = t.phone.rune;
  const mine = turn === view.me.id;
  const texts = effect === "blast" ? { heading: text.blast, hint: text.blastHint } : { heading: text.swap, hint: text.swapHint };
  return turnShell(context, "rune-view", turn, texts,
    gridBoard(context, {
      selected: piece,
      onCell: (_, on) => (mine && effect === "swap" && on && on.id !== piece ? { kind: "pick", tap: () => send({ type: "swap", target: on.id }) } : undefined),
    }),
    mine && effect === "blast" && el("div", { class: "actions" }, ...BLAST_LINES.map((line) =>
      button({ testid: `blast-${line}`, onclick: () => send({ type: "blast", line }) }, t.blastLines[line]))),
  );
}
