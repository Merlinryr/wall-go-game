import type { ClientMessage, Lang, Messages, PlayerView } from "@wallgo/protocol";

/** Local move choices that the server does not track. Reset on each accepted action. */
export type Draft = { mode?: "move" | "break" | "push"; piece?: number };

export type Context = {
  lang: Lang;
  t: Messages;
  view: PlayerView;
  draft: Draft;
  send: (message: ClientMessage) => void;
  change: (next: Draft) => void;
};
