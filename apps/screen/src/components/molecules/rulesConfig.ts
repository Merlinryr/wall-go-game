import { GAME_MODES, WALL_BREAK_MODES, type GameConfig, type Link, type Messages } from "@wallgo/protocol";
import { button } from "../atoms/button.ts";
import { el } from "../atoms/el.ts";

const TURN_OPTIONS = [0, 30, 60, 90, 120];

export function rulesConfig(send: Link["send"]) {
  const summary = el("summary");
  const turnLabel = el("span", { class: "muted" });
  const breakLabel = el("span", { class: "muted" });
  const turnBtns = TURN_OPTIONS.map((turnSeconds) =>
    button("", `config-turn-${turnSeconds}`, () => send({ type: "configure", config: { turnSeconds } })));
  const breakBtns = WALL_BREAK_MODES.map((wallBreak) =>
    button("", `config-break-${wallBreak}`, () => send({ type: "configure", config: { wallBreak } })));
  const modeLabel = el("span", { class: "muted" });
  const modeAbout = el("p", { class: "hint" });
  const modeBtns = GAME_MODES.map((mode) =>
    button("", `config-mode-${mode}`, () => send({ type: "configure", config: { mode } })));
  const details = el("details", { class: "rules-config", "data-testid": "rules-config" }, [
    summary,
    el("div", { class: "config-body" }, [
      el("div", { class: "row" }, [turnLabel, ...turnBtns]),
      el("div", { class: "row" }, [breakLabel, ...breakBtns]),
    ]),
  ]);
  const node = el("div", { class: "match-setup" }, [el("div", { class: "row" }, [modeLabel, ...modeBtns]), modeAbout, details]);

  return {
    update(t: Messages, config: GameConfig) {
      summary.textContent = t.screen.rulesTitle;
      modeLabel.textContent = t.screen.modeLabel;
      modeAbout.textContent = t.modes[config.mode].about;
      GAME_MODES.forEach((mode, i) => {
        modeBtns[i]!.textContent = t.modes[mode].name;
        modeBtns[i]!.setAttribute("aria-pressed", String(config.mode === mode));
      });
      turnLabel.textContent = t.screen.turnSecondsLabel;
      breakLabel.textContent = t.screen.wallBreakLabel;
      TURN_OPTIONS.forEach((seconds, i) => {
        turnBtns[i]!.textContent = seconds === 0 ? t.screen.untimed : t.screen.seconds(seconds);
        turnBtns[i]!.setAttribute("aria-pressed", String(config.turnSeconds === seconds));
      });
      WALL_BREAK_MODES.forEach((mode, i) => {
        breakBtns[i]!.textContent = t.wallBreakModes[mode];
        breakBtns[i]!.setAttribute("aria-pressed", String(config.wallBreak === mode));
      });
      return node;
    },
  };
}
