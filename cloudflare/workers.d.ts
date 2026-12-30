/** The part of the Workers runtime that `worker.ts` uses, in place of `@cloudflare/workers-types`. */
declare module "cloudflare:workers" {
  export class DurableObject {
    constructor(ctx: unknown, env: unknown);
  }
}
declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };
interface WebSocket {
  accept(): void;
}
interface ResponseInit {
  webSocket?: WebSocket;
}
