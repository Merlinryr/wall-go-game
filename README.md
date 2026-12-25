# Wall Go

Wall Go for 2 to 4 players: one shared main screen and one phone per player.

The main screen shows the board in 3D (WebGPU), or in 2D when WebGPU is not available. Players join with a QR code and play by touch.

[Roadmap](docs/ROADMAP.md) · [Rulebook](docs/research/RULEBOOK.md) · [Architecture](docs/research/ARCHITECTURE.md)

## Rules in short

1. **Place.** Players put their pieces on a 7×7 board in snake order: 4 pieces each with 2 players, 2 pieces each with 3 or 4 players.
2. **Move.** On your turn, move one of your pieces 0, 1 or 2 steps. Pieces cannot cross walls or other pieces.
3. **Wall.** Then put one wall on a free side of that piece. Walls block everyone.
4. **Wall Break (optional rule).** Once per game, destroy one wall next to your piece before you move. By default this is on with 3 or 4 players.
5. **End.** The game ends when walls separate all rivals. Your score is the number of cells in the areas that only you occupy. On a tie, the largest single area wins. If this is also equal, the win is shared.

The lobby has two settings: a turn timer (off, 30, 60, 90 or 120 seconds) and Wall Break (off, auto, on). Full rules are in the [rulebook](docs/research/RULEBOOK.md).

## What is included

| Part | Content |
|---|---|
| `packages/rules` | Pure, seeded rules engine, player views, three bots (random, greedy, blocker) |
| `packages/protocol` | Typed messages, runtime validation, EN/FR texts, reconnecting WebSocket client |
| `packages/ui` | Player colors, dark theme, 2D board styles, Web Audio sounds |
| `apps/server` | Rooms, turn clock, timed action beats, seat reclaim, idle takeover, rate limits |
| `apps/screen` | Main screen: 3D stage, scores, log, QR code, Dev Lab, and the dev-only `/table` |
| `apps/phone` | Phone controller: join, place, move, break, wall, final ranking |
| `tools`, `scenarios`, `tests` | Terminal game, bot simulator, scenario files, browser tests |

## Quick start

Requirements: [Node](https://nodejs.org) >= 24 and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev
```

Open `http://localhost:3000/` for the main screen, or `http://localhost:3000/table` to test all seats on one page.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Starts HTTP/WS server with Vite HMR for screen (`/`), phone (`/phone/`), and `/table` |
| `pnpm test` | Runs typecheck (`tsc`) for all packages/apps plus unit, protocol, server, QR, and scenario tests |
| `pnpm build` | Builds `apps/phone/dist` and `apps/screen/dist` (excludes `table.html`) |
| `pnpm start` | Runs the production server serving static bundles and `/ws` |
| `pnpm test:e2e` | Runs Playwright Chromium end-to-end tests (`pnpm build` first; set `CHROME_PATH` if needed) |
| `pnpm play` | Offline terminal runner (`pnpm play <scenario>`, `--players 2`, `--as ana --bot ben:greedy`) |
| `pnpm play --online <CODE>` | Connects the terminal as a player phone (`--name`, `--url`, `--token`) |
| `pnpm sim 1000 --players all --bots mixed` | Runs bot games and prints balance statistics (`--wall-break off\|auto\|on` compares the rule) |
| `pnpm tunnel` | Runs server + `cloudflared` tunnel for remote play; `pnpm build` first ([guide](docs/research/CLOUDFLARE_TUNNEL.md)) |

## 1-Phone Dev Lab

Run `pnpm dev`, open `http://localhost:3000/`, join seat 0 from your phone (or `/phone/`), and expand **Dev Lab — 1-Phone Tester**:

- **Fill Bots & Start**: fills empty seats with bots and starts.
- **Timer Mode**: `Normal`, `Fast`, or `Frozen`.
- **Expire Step Now**: finishes the current beat, or plays the default action as if the turn clock ran out.
- **Jump to Any Step**: opens a preset, for example `Wall Break ready` or `Last wall before the end`.
- **Load Scenario**: replays a file from `scenarios/`, for example `skip-boxed-in`.
- **Copy Debug Snapshot**: shows and copies the room code, seed, timer mode, current view and event log as JSON.
- **New Room**: removes bots and returns connected players to the lobby.
- **Sounds**: plays each sound.

`/table` shows the main screen and one phone per seat on one page. Choose 2 to 4 seats, and a person or a bot for each seat. The page always uses the 2D board.

`/table` and all `dev_*` messages exist only when `devMode` is true (`pnpm dev`).

## Hephaestos WebGPU `?debug` panel

Open `http://localhost:3000/?debug` to load the lazy Hephaestos tuning panel. It lets you:

- Tune the settings in `scene.json` live.
- Turn render steps on or off.
- Inspect GPU pass timings (`createGpuTimer`).
- Export `scene.json` and replace `apps/screen/src/world/scene.json` to keep changes.

The debug module is code-split via dynamic `import()` and never loads without `?debug`. When WebGPU is not available, or after a GPU error, `#board` shows the 2D board.

## Play on Wi-Fi or host online

```sh
pnpm build
pnpm start
```

| Variable | Use |
|---|---|
| `PORT` | Server port (default `3000`) |
| `HOST` | Bind address (default `0.0.0.0`; use `127.0.0.1` behind a local reverse proxy) |
| `PUBLIC_URL` | External origin for QR codes (e.g. `https://game.example`) |
| `LAN_HOST` | Override auto-detected LAN IPv4 address for home Wi-Fi QR codes |
| `TRUST_PROXY` | Set to `1` only behind a proxy that overwrites `x-forwarded-for` |
| `TLS_CERT`, `TLS_KEY` | Cert and key file paths for direct HTTPS without a proxy |

`/health` returns `{"ok":true,"rooms":<count>}`.

Built-in server protections:

- Messages over `16 KB` UTF-8 are refused; frames over `128 KB` close only the offending socket.
- Repeated wrong room codes or tokens serialize per IP with exponential backoff up to `5 s`.
- Max `1,000` concurrent rooms; empty rooms are swept after `5 min`.
- Path traversal is blocked on static files, and `/table` always returns `404` in production.
- Dead sockets are terminated by periodic WebSocket ping/pong checks.
- Reverse proxies must replace `x-forwarded-for` (`$remote_addr` in nginx, not `$proxy_add_x_forwarded_for`).

Rooms live in memory only; restarting the server ends active games.

## Deploy on a custom subdomain

Yes, you can host games on a subdomain such as `game.merlinroyer.com` alongside a static portfolio at `merlinroyer.com`:

- Point a DNS `A`/`AAAA` or `CNAME` record for `<game>.merlinroyer.com` to a Node/Docker host that supports WebSockets (for example a single small VPS with Caddy for automatic HTTPS, or a PaaS like Fly.io or Railway).
- Set `PUBLIC_URL=https://<game>.merlinroyer.com` and `TRUST_PROXY=1` (with `HOST=127.0.0.1` when the proxy runs on the same machine).
- Static-only hosts (GitHub Pages, plain CDN buckets) cannot run stateful WebSocket rooms.
