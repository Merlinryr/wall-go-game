import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { extname, posix, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { buildPresetState, DEV_PRESETS, listScenarios } from "./devPresets.ts";
import { MAX_FRAME_BYTES, RoomHub, type HubOptions } from "./hub.ts";
import { basePathOf, buildBaseUrl, type BaseUrlOptions } from "./network.ts";

export type GameServerOptions = Omit<BaseUrlOptions, "tls"> & Omit<HubOptions, "dev"> & {
  /** 0 picks a free port. */
  port?: number;
  host?: string;
  tls?: { cert: string | Buffer; key: string | Buffer };
  devMode?: boolean;
  pingIntervalMs?: number;
  /** Enable only behind a proxy that overwrites `x-forwarded-for`. */
  trustProxy?: boolean;
  staticPhoneDir?: string;
  staticScreenDir?: string;
  /** Serves pages in place of static files (used by Vite in dev mode). */
  middleware?: RequestListener;
};
export type GameServer = Awaited<ReturnType<typeof createGameServer>>;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const dist = (app: string) => fileURLToPath(new URL(`../../${app}/dist`, import.meta.url));

function urlOf(req: IncomingMessage): { path: string; search: string } | undefined {
  try {
    const { pathname, search } = new URL(req.url ?? "/", "http://localhost");
    return { path: posix.normalize(decodeURIComponent(pathname)), search };
  } catch {}
}

function reply(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type }).end(body);
}

async function sendFile(res: ServerResponse, dir: string, path: string) {
  const root = resolve(dir);
  const file = resolve(root, `.${path}`);
  const candidates = [...(file.startsWith(root + sep) ? [file] : []), ...(extname(path) ? [] : [resolve(root, "index.html")])];
  for (const candidate of candidates) {
    const body = await readFile(candidate).catch(() => undefined);
    if (body) return reply(res, 200, body, MIME[extname(candidate)] ?? "application/octet-stream");
  }
  reply(res, 404, "Not found");
}

export async function createGameServer({
  port = 0, host = "0.0.0.0", publicUrl, lanHost, basePath, tls, devMode = false,
  pingIntervalMs = 15_000, trustProxy = false,
  staticPhoneDir = dist("phone"), staticScreenDir = dist("screen"), middleware, ...hubOptions
}: GameServerOptions = {}) {
  const prefix = basePathOf({ basePath, publicUrl });
  const stripPrefix = (path: string): string | undefined => {
    if (!prefix) return path;
    if (path === prefix) return "";
    if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
    return undefined;
  };
  const dev = devMode ? { devPresets: DEV_PRESETS, scenarios: listScenarios(), buildPreset: buildPresetState } : undefined;
  const hub = new RoomHub({ ...hubOptions, dev });

  const onRequest: RequestListener = (req, res) => {
    const url = urlOf(req);
    if (!url) return reply(res, 400, "Bad request");
    const { path, search } = url;
    if (path === "/health") return reply(res, 200, JSON.stringify({ ok: true, rooms: hub.roomCount() }), "application/json");
    if (middleware) return middleware(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed");
    if (prefix && (path === "/" || path === prefix)) {
      return void res.writeHead(302, { location: `${prefix}/${search}` }).end();
    }
    const local = stripPrefix(path);
    if (!local) return reply(res, 404, "Not found");
    if (local === "/health") return reply(res, 200, JSON.stringify({ ok: true, rooms: hub.roomCount() }), "application/json");
    if (/^\/table(\.html$|\/|$)/.test(local)) return reply(res, 404, "Not found");
    if (local === "/phone") return void res.writeHead(302, { location: `${prefix}/phone/${search}` }).end();
    if (local.startsWith("/phone/")) return void sendFile(res, staticPhoneDir, local.slice("/phone".length));
    void sendFile(res, staticScreenDir, local);
  };
  const server = tls ? createTlsServer(tls, onRequest) : createServer(onRequest);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const alive = new WeakSet<WebSocket>();
  const pingTimer = pingIntervalMs > 0 ? setInterval(() => {
    for (const ws of sockets.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, pingIntervalMs) : undefined;
  pingTimer?.unref?.();

  server.on("upgrade", (req, socket, head) => {
    const path = urlOf(req)?.path;
    const local = path ? stripPrefix(path) : undefined;
    if (local === "/ws") sockets.handleUpgrade(req, socket, head, (ws) => connect(ws, addressOf(req)));
    // In dev mode, other upgrade paths belong to Vite HMR.
    else if (!middleware) socket.destroy();
  });

  function addressOf(req: IncomingMessage): string {
    if (trustProxy) {
      const cfIp = String(req.headers["cf-connecting-ip"] ?? "").trim();
      if (cfIp) return cfIp;
      const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress ?? "unknown";
  }

  function connect(ws: WebSocket, address: string) {
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    const { onMessage, onClose } = hub.connect({ send: (message) => void (ws.readyState === ws.OPEN && ws.send(JSON.stringify(message))) }, address, baseUrl);
    ws.on("message", (raw) => onMessage(String(raw)));
    ws.on("close", onClose);
    ws.on("error", () => {});
  }

  server.listen(port, host);
  await once(server, "listening").catch((error) => {
    clearInterval(pingTimer);
    throw error;
  });
  const listening = (server.address() as AddressInfo).port;
  const baseUrl = buildBaseUrl(listening, { publicUrl, lanHost, basePath: prefix, tls });

  return {
    server,
    port: listening,
    host,
    baseUrl,
    basePath: prefix,
    roomCount: hub.roomCount,
    hasRoom: hub.hasRoom,
    async close() {
      clearInterval(pingTimer);
      for (const ws of sockets.clients) ws.terminate();
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
      hub.close();
    },
  };
}
