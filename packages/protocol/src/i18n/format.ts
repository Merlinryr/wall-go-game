import type { GameEvent, GameView, PlayerId, PublicPlayer } from "@wallgo/rules";
import { formatList } from "./lang.ts";
import type { Lang, Messages } from "./types.ts";

type Named = Pick<PublicPlayer, "name">;

export const playerName = (players: Named[], id: PlayerId): string => players[id]?.name ?? `#${id + 1}`;

export const winnerNames = (lang: Lang, winners: PlayerId[], players: Named[]): string =>
  formatList(winners.map((id) => playerName(players, id)), lang);

export function phaseLabel(t: Messages, { phase, turnCount }: Pick<GameView, "phase" | "turnCount">): string {
  if (phase.at === "over") return t.phases.over;
  const step = phase.at === "place" ? t.common.placeStep(phase.step + 1, phase.total) : t.common.turn(turnCount + 1);
  return `${t.phases[phase.at]} · ${step}`;
}

export function formatEvent(t: Messages, lang: Lang, event: GameEvent, players: Named[]): string {
  if (event.type === "over") return t.events.over(winnerNames(lang, event.winners, players));
  const name = playerName(players, event.player);
  switch (event.type) {
    case "placed": return t.events.placed(name, event.cell);
    case "wallBroken": return t.events.wallBroken(name, event.wall);
    case "moved": return t.events.moved(name, event.path);
    case "walled": return t.events.walled(name, event.wall);
    case "rune": return t.events.rune(name, event.cell, event.effect);
    case "power": return t.events.power(name, event.power);
    case "collapsed": return t.events.collapsed(event.cell);
    case "faded": return t.events.faded;
    case "skipped": return t.events.skipped(name);
  }
}

/** Score first, then the largest territory. Equal players keep their seat order. */
export const rankPlayers = <P extends Pick<PublicPlayer, "score" | "largest">>(players: P[]): P[] =>
  players.toSorted((a, b) => b.score - a.score || b.largest - a.largest);
