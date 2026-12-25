import type { Messages } from "@wallgo/protocol";
import { startSound, toggleSound } from "@wallgo/ui";
import { button } from "../atoms/button.ts";

export function soundToggle() {
  const node = button("SFX", "sound-toggle", toggleSound);
  startSound((status) => {
    node.textContent = status === "on" ? "SFX ON" : "SFX OFF";
    node.setAttribute("aria-pressed", String(status === "on"));
  });
  return { node, update: (t: Messages) => node.setAttribute("aria-label", t.soundLabel) };
}
