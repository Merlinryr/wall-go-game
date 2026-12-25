import { formatEvent, type GameEvent, type Lang, type Messages, type PublicPlayer } from "@wallgo/protocol";
import { playerColor } from "@wallgo/ui";
import { mark } from "../atoms/mark.ts";
import { el } from "../atoms/el.ts";

export function beatBanner() {
  const node = el("div", { class: "beat panel", role: "status", "data-testid": "beat" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    delete node.dataset.beatKind;
    node.replaceChildren();
  };
  return {
    node,
    clear,
    showEvents(t: Messages, lang: Lang, events: GameEvent[], players: Pick<PublicPlayer, "name">[], lifeMs: number) {
      clear();
      if (lifeMs <= 0 || !events.length) return false;
      node.dataset.beatKind = events[0]!.type;
      node.replaceChildren(...events.map((event) => {
        const player = event.type === "over" ? event.winners[0]! : event.player;
        return el("p", { class: "beat-event", style: `--team:${playerColor(player)}` }, [mark(player), formatEvent(t, lang, event, players)]);
      }));
      timer = setTimeout(clear, lifeMs);
      return true;
    },
  };
}
