import { formatEvent, type GameEvent, type Lang, type Messages, type PlayerView } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import { el } from "../atoms/el.ts";
import { mark } from "../atoms/mark.ts";

/** Names the current action without covering the board. */
export function beatPill() {
  const node = el("div", { class: "beat-pill", role: "status", "data-testid": "beat" });
  return {
    node,
    clear: () => node.replaceChildren(),
    show(t: Messages, lang: Lang, events: GameEvent[], { players }: PlayerView) {
      node.replaceChildren(...events.flatMap((event) => (event.type === "over" ? [] : [
        el("p", { style: `--team:${playerColor(event.player)}` }, mark(event.player), formatEvent(t, lang, event, players)),
      ])));
    },
  };
}
