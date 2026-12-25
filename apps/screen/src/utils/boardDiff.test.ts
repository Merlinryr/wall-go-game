import type { GameView } from "@wallgo/protocol";
import { diffViews } from "./boardDiff.ts";

const same = (a: unknown, b: unknown, msg: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
};
const view = (part: Partial<GameView>) => ({ phase: { at: "move", turn: 0 }, pieces: [], walls: [], seq: 1, ...part }) as unknown as GameView;

const ana = { id: 0, owner: 0, r: 0, c: 0 };
const ben = { id: 1, owner: 1, r: 6, c: 6 };
const wall = { axis: "h", r: 1, c: 1, owner: 0 } as const;
const none = { turnChanged: false, gameOver: false, placed: [], moved: [], walled: [], broken: [] };

const start = view({ pieces: [ana], walls: [wall] });
same(diffViews(undefined, start), none, "a first view has no news");
same(diffViews(start, start), none, "a repeated view has no news");
same(diffViews(view({ seq: 9 }), start), none, "a new game has no news");
same(diffViews(start, view({ seq: 2, pieces: [{ ...ana, c: 1 }, ben], phase: { at: "over", winners: [1] } })),
  { turnChanged: true, gameOver: true, placed: [ben], moved: [{ ...ana, c: 1 }], walled: [], broken: [wall] }, "place, move, break and end");
same(diffViews(view({}), view({ seq: 2, walls: [wall] })), { ...none, walled: [wall] }, "wall");
