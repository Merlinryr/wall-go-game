import type { Phase } from "@wallgo/protocol";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { gridBoard } from "../molecules/gridBoard.ts";
import { turnShell } from "../molecules/turnShell.ts";

export function moveView(context: Context, { turn }: Extract<Phase, { at: "move" }>): HTMLElement {
  const { t, view, draft, send, change } = context;
  const { legalMoves, legalBreaks, pieces } = view;
  const text = t.phone.move;
  if (turn !== view.me.id) return turnShell(context, "move-view", turn, { heading: text.heading, hint: "" }, gridBoard(context));

  const mustBreak = !legalMoves.length;
  const mode = legalBreaks.length && (mustBreak || draft.mode === "break") ? "break" : "move";
  const pool = new Set((mode === "break" ? legalBreaks : legalMoves).map(({ piece }) => piece));
  const only = mode === "break" && pool.size === 1 ? [...pool][0] : undefined;
  const selected = draft.piece !== undefined && pool.has(draft.piece) ? draft.piece : only;
  const piece = selected === undefined ? undefined : pieces[selected];
  const targets = mode === "move" ? legalMoves.find((move) => move.piece === selected)?.to ?? [] : [];
  const canStay = piece && targets.some(({ r, c }) => r === piece.r && c === piece.c);
  const go = (r: number, c: number) => send({ type: "move", piece: selected!, to: { r, c } });

  const hint = mode === "break" ? (mustBreak ? text.mustBreak : text.breakHint) : piece ? text.pickCell : text.pickPiece;
  return turnShell(context, "move-view", turn, { heading: mode === "break" ? text.breakWall : text.heading, hint },
    gridBoard(context, {
      selected,
      onCell({ r, c }, on) {
        // A second tap on the selected piece drops the selection; only the Stay button makes a 0-step move.
        if (on && on.id === selected) return { kind: "pick", tap: () => change({ piece: undefined }) };
        if (targets.some((to) => to.r === r && to.c === c)) return { kind: "go", tap: () => go(r, c) };
        if (on && pool.has(on.id)) return { kind: "pick", tap: () => change({ piece: on.id }) };
      },
      sides: mode === "break" && piece ? {
        kind: "break", at: piece,
        dirs: legalBreaks.filter((entry) => entry.piece === selected).map(({ dir }) => dir),
        label: (dir) => `${text.breakWall}: ${t.dirs[dir]}`,
        tap: (dir) => send({ type: "breakWall", piece: piece.id, dir }),
      } : undefined,
    }),
    el("div", { class: "actions" },
      mode === "move" && button({ testid: "stay", disabled: !canStay, onclick: piece && (() => go(piece.r, piece.c)) }, text.stay),
      legalBreaks.length > 0 && !mustBreak && button({
        testid: "break-toggle", pressed: mode === "break", onclick: () => change({ mode: mode === "break" ? "move" : "break" }),
      }, el("span", { class: "break-icon" }), text.breakWall),
    ),
  );
}
