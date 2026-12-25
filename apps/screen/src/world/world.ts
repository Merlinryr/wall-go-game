import type { GameEvent, GameView, LobbyView } from "@wallgo/protocol";
import { parseGraph } from "hephaestos-core/graph";
import { mount } from "hephaestos-core/shell";
import { applyBeat, applyView, createBoardState } from "./board.ts";
import { renderWorld, steps, type World } from "./renderer.ts";
import scene from "./scene.json";

/** Mounts the optional WebGPU stage using Hephaestos. Falls back silently when WebGPU is unavailable. */
export function mountWorld(stage: HTMLElement) {
  const world: World = { board: createBoardState() };
  const graph = parseGraph(scene, steps);
  const setReady = (ready: boolean) => document.body.classList.toggle("gpu-ready", ready);
  const handle = mount(stage, (ctx) => renderWorld(ctx, world, graph, document.getElementById("markers")), {
    graph,
    finePixels: 3840 * 2160, // native 4K; the shell lowers the scale when frames are slow
    fallback: "",
    debug: async () => (await import("./debug.ts")).default,
    onStatus: (status) => setReady(status === "running" || status === "degraded"),
    onError(error) {
      console.warn("Stage", error.context ?? error.message);
      if (error.kind === "shader" || error.kind === "uncaptured") destroy();
    },
  });

  function destroy() {
    handle.destroy();
    setReady(false);
  }

  return {
    update(view: GameView | LobbyView) { world.board = applyView(world.board, view); },
    beat(events: GameEvent[], durationMs: number) { world.board = applyBeat(world.board, events, durationMs, performance.now()); },
    destroy,
  };
}
