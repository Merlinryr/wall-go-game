import { DurableObject } from "cloudflare:workers";
import { MAX_FRAME_BYTES, RoomHub } from "../apps/server/src/hub.ts";

type Fetcher = { fetch(request: Request): Promise<Response> };
type Env = { ASSETS: Fetcher; HUB: { idFromName(name: string): unknown; get(id: unknown): Fetcher } };

/** One instance holds every room, in memory. */
export class WallGoHub extends DurableObject {
  private readonly hub = new RoomHub();

  async fetch(request: Request): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/health") return Response.json({ ok: true, rooms: this.hub.roomCount() });
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });

    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    const { onMessage, onClose } = this.hub.connect(
      { send: (message) => void (server.readyState === WebSocket.OPEN && server.send(JSON.stringify(message))) },
      request.headers.get("cf-connecting-ip")?.trim() || "unknown",
      origin,
    );
    const end = (code?: number) => {
      onClose();
      server.close(code);
    };
    server.addEventListener("message", ({ data }) => {
      const raw = Buffer.from(data);
      if (raw.length > MAX_FRAME_BYTES) end(1009);
      else onMessage(String(raw));
    });
    // This compatibility date does not answer a close frame by itself.
    server.addEventListener("close", () => end());
    server.addEventListener("error", () => end());
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    if (pathname === "/ws" || pathname === "/health") return env.HUB.get(env.HUB.idFromName("hub")).fetch(request);
    if (/^\/table(\.html$|\/|$)/.test(pathname)) return new Response("Not found", { status: 404 });
    if (pathname === "/phone") return new Response(null, { status: 302, headers: { location: `/phone/${search}` } });
    return env.ASSETS.fetch(request);
  },
};
