import { DIRS, type Dir, type Phase } from "@wallgo/protocol";
import type { Context } from "../../context.ts";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";
import { gridBoard } from "../molecules/gridBoard.ts";
import { turnShell } from "../molecules/turnShell.ts";

export function wallView(context: Context, { turn, piece, origin, more }: Extract<Phase, { at: "wall" }>): HTMLElement {
  const { t, view, send } = context;
  const mine = turn === view.me.id;
  const label = (dir: Dir) => `${t.phone.wall.heading}: ${t.dirs[dir]}`;
  const tap = (dir: Dir) => send({ type: "wall", dir });
  return turnShell(context, "wall-view", turn, more ? { heading: t.phone.wall.heading, hint: t.phone.wall.second } : t.phone.wall,
    gridBoard(context, {
      selected: piece,
      sides: mine ? { kind: "wall", at: view.pieces[piece]!, dirs: view.legalWalls, label, tap } : undefined,
    }),
    mine && el("div", { class: "thumbs" }, ...DIRS.map((dir) =>
      button({ testid: `wall-btn-${dir}`, label: label(dir), disabled: !view.legalWalls.includes(dir), onclick: () => tap(dir) }, t.dirs[dir]))),
    mine && origin && el("div", { class: "actions" },
      button({ testid: "undo", onclick: () => send({ type: "undo" }) }, t.phone.wall.undo)),
  );
}
