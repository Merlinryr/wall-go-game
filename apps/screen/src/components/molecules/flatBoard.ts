import { boardCells, cellLabel, type Edge, type GameView, type Messages, type Piece, type PlayerId } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { BoardDelta } from "../../utils/boardDiff.ts";
import { edgeToward } from "../../world/board.ts";
import { el } from "../atoms/el.ts";

const has = (list: object[], item: object) => list.some((entry) => JSON.stringify(entry) === JSON.stringify(item));

/** 2D board from the same view as the 3D stage. CSS shows it only without `body.gpu-ready`. */
export function flatBoard(t: Messages, view: GameView, { placed, moved, walled, broken }: BoardDelta) {
  const { phase, pieces, walls, players } = view;
  const isActive = ({ id, owner }: Piece) =>
    phase.at === "over" ? phase.winners.includes(owner) : phase.at === "wall" || phase.at === "rune" ? id === phase.piece : owner === phase.turn;
  const edge = (name: string, { axis, r, c }: Edge, owner: PlayerId) =>
    el("span", { class: `edge ${name}`, "data-axis": axis, style: `--r:${r};--c:${c};--team:${playerColor(owner)}` });
  const mover = phase.at === "wall" ? pieces[phase.piece] : undefined;

  return el("div", { class: "grid-board flat-board", role: "group", "aria-label": t.common.board, "data-testid": "fallback-board" }, [
    ...boardCells(view).map(({ r, c, piece, owner, mark }) =>
      el("div", { class: ["cell", owner !== undefined && "owned", mark].filter(Boolean).join(" "), style: owner !== undefined && `--team:${playerColor(owner)}`, "data-testid": `flat-${r}-${c}` }, [
        el("span", { class: "cell-label" }, cellLabel({ r, c })),
        piece && el("span", {
          class: `piece${isActive(piece) ? " active" : ""}${has([...placed, ...moved], piece) ? " fresh" : ""}`,
          style: `--team:${playerColor(piece.owner)}`,
          role: "img", "aria-label": players[piece.owner]?.name,
          "data-testid": `flat-piece-${piece.id}`,
        }, String(piece.owner + 1)),
      ])),
    ...walls.map((wall) => edge(has(walled, wall) ? "wall fresh" : "wall", wall, wall.owner)),
    ...broken.map((wall) => edge("gone", wall, wall.owner)),
    ...(mover ? view.legalWalls.map((dir) => edge("ghost", edgeToward(mover, dir), mover.owner)) : []),
  ]);
}
