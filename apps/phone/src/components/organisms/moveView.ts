import type { Phase } from "@wallgo/protocol";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { gridBoard } from "../molecules/gridBoard.ts";
import { turnShell } from "../molecules/turnShell.ts";

export function moveView(context: Context, { turn }: Extract<Phase, { at: "move" }>): HTMLElement {
  const { t, view, draft, send, change } = context;
  const { legalMoves, legalBreaks, legalPowers, legalPushes, pieces } = view;
  const text = t.phone.move;
  if (turn !== view.me.id) return turnShell(context, "move-view", turn, { heading: text.heading, hint: "" }, gridBoard(context));

  const canMove = legalMoves.length + legalPowers.length > 0;
  const mustBreak = !canMove && !legalPushes.length;
  const mode = legalBreaks.length && (mustBreak || draft.mode === "break") ? "break"
    : legalPushes.length && (!canMove || draft.mode === "push") ? "push" : "move";
  const pool = new Set({ break: legalBreaks, push: legalPushes, move: [...legalMoves, ...legalPowers] }[mode].map(({ piece }) => piece));
  const only = mode !== "move" && pool.size === 1 ? [...pool][0] : undefined;
  const selected = draft.piece !== undefined && pool.has(draft.piece) ? draft.piece : only;
  const piece = selected === undefined ? undefined : pieces[selected];
  const landings = (moves: typeof legalMoves) => (mode === "move" ? moves.find((move) => move.piece === selected)?.to ?? [] : []);
  const targets = landings(legalMoves);
  const specials = landings(legalPowers);
  const canStay = piece && targets.some(({ r, c }) => r === piece.r && c === piece.c);
  const go = (r: number, c: number) => send({ type: "move", piece: selected!, to: { r, c } });
  const toggle = (name: "break" | "push") => () => change({ mode: mode === name ? "move" : name });

  const hint = mode === "break" ? (mustBreak ? text.mustBreak : text.breakHint)
    : mode === "push" ? text.pushHint
      : !piece ? text.pickPiece : specials.length ? `${text.pickCell} ${text.powerHint}` : text.pickCell;
  const heading = { break: text.breakWall, push: text.push, move: text.heading }[mode];
  return turnShell(context, "move-view", turn, { heading, hint },
    gridBoard(context, {
      selected,
      onCell({ r, c }, on) {
        const here = (to: { r: number; c: number }) => to.r === r && to.c === c;
        // A second tap on the selected piece drops the selection; only the Stay button makes a 0-step move.
        if (on && on.id === selected) return { kind: "pick", tap: () => change({ piece: undefined }) };
        if (targets.some(here)) return { kind: "go", tap: () => go(r, c) };
        if (specials.some(here)) return { kind: "power", tap: () => go(r, c) };
        if (on && pool.has(on.id)) return { kind: "pick", tap: () => change({ piece: on.id }) };
      },
      sides: mode !== "move" && piece ? {
        kind: mode, at: piece,
        dirs: (mode === "break" ? legalBreaks : legalPushes).filter((entry) => entry.piece === selected).map(({ dir }) => dir),
        label: (dir) => `${heading}: ${t.dirs[dir]}`,
        tap: (dir) => send({ type: mode === "break" ? "breakWall" : "push", piece: piece.id, dir }),
      } : undefined,
    }),
    el("div", { class: "actions" },
      mode === "move" && button({ testid: "stay", disabled: !canStay, onclick: piece && (() => go(piece.r, piece.c)) }, text.stay),
      legalBreaks.length > 0 && !mustBreak && button({ testid: "break-toggle", pressed: mode === "break", onclick: toggle("break") },
        el("span", { class: "break-icon" }), text.breakWall),
      legalPushes.length > 0 && canMove && button({ testid: "push-toggle", pressed: mode === "push", onclick: toggle("push") }, text.push),
    ),
  );
}
