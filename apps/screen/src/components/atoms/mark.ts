import type { PlayerId } from "@wallgo/protocol";
import { el } from "./el.ts";

/** Swatch with the seat number, so that a player is never known by color only. */
export const mark = (id: PlayerId) => el("span", { class: "mark" }, String(id + 1));
