import { boardCells, cellLabel, edgeToward, type Cell, type Dir, type Edge, type Piece } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import type { Context } from "../../context.ts";
import { el } from "../atoms/el.ts";

type Tap = () => void;
type Props = {
  /** The action for a tap on this cell. Cells without one are disabled. */
  onCell?: (cell: Cell, piece: Piece | undefined) => { tap: Tap; kind: "place" | "pick" | "go" | "power" } | undefined;
  /** Tappable sides around one cell. `kind` is also the test id prefix. */
  sides?: { kind: "wall" | "break" | "push"; at: Cell; dirs: Dir[]; label: (dir: Dir) => string; tap: (dir: Dir) => void };
  selected?: number;
};

const place = ({ axis, r, c }: Edge) => ({ "data-axis": axis, style: `--r:${r};--c:${c}` });

/** Read-only without `onCell` and `sides`. */
export function gridBoard({ t, view }: Pick<Context, "t" | "view">, { onCell, sides, selected }: Props = {}): HTMLElement {
  return el("div", { class: "grid-board", role: "group", "aria-label": t.common.board, "data-testid": "grid-board" },
    ...boardCells(view).map(({ r, c, piece, owner, mark }) => {
      const action = onCell?.({ r, c }, piece);
      const name = piece && view.players[piece.owner]?.name;
      return el("button", {
        type: "button",
        class: ["cell", owner !== undefined && "owned", mark].filter(Boolean).join(" "),
        style: owner !== undefined && `--team:${playerColor(owner)}`,
        disabled: !action,
        "aria-label": [cellLabel({ r, c }), name].filter(Boolean).join(", "),
        "aria-pressed": action?.kind === "pick" && String(piece?.id === selected),
        "data-action": action?.kind,
        "data-testid": `cell-${r}-${c}`,
        onclick: action?.tap,
      }, piece && el("span", {
        class: piece.id === selected ? "piece active" : "piece",
        style: `--team:${playerColor(piece.owner)}`,
        "data-testid": `piece-${piece.id}`,
      }, piece.owner + 1));
    }),
    ...view.walls.map(({ owner, ...edge }) => {
      const { style, ...axis } = place(edge);
      return el("span", { class: "edge wall", ...axis, style: `${style};--team:${playerColor(owner)}` });
    }),
    ...(sides?.dirs ?? []).map((dir) => el("button", {
      type: "button", class: `edge side side-${sides!.kind}`, ...place(edgeToward(sides!.at, dir)),
      "aria-label": sides!.label(dir), "data-testid": `${sides!.kind}-dir-${dir}`,
      onclick: () => sides!.tap(dir),
    })),
  );
}
