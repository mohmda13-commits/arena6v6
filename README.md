# Arena 6v6 — Browser FPS (MVP)

Small online 3D FPS: Three.js + TypeScript + Vite on the client, Cloudflare Workers + Durable Objects + WebSockets on the server. 6v6, empty slots filled by server-side bots.

## Run locally
```bash
npm install
npm run build          # type-check + build client into dist/
npx wrangler dev       # Worker + Durable Object + static assets on http://localhost:8787
```
Open http://localhost:8787 (open a second tab/device to play together).

Hot-reload dev: `npm run dev` (Vite on :5173 proxies `/ws` to wrangler on :8787).
Without wrangler: `npm run dev:node` starts the same game server in Node (`server/dev-node.ts`).

## Deploy
```bash
npx wrangler login     # or export CLOUDFLARE_API_TOKEN=...
npm run deploy         # vite build && wrangler deploy
```
You get one URL like `https://arena6v6.<account>.workers.dev`. Share `?room=<name>` for private rooms. With no room you join `main`.

## Tests
```bash
npx wrangler dev &                 # server must be running
npm run test:online                # independent WS clients: join, bot replacement, sync, hits, kills, respawn, reconnect
npx tsx tests/match.test.ts        # match end, winner, auto-restart, disconnect -> bot backfill
node tests/browser.mjs <outdir>    # 2 headless browsers (desktop + mobile), screenshots
```

## Structure
```
shared/    constants, map (boxes), physics (collision/raycast), nav (bot waypoints), protocol
server/src game.ts (authoritative sim, bots, scoring), worker.ts (Worker + MatchRoom Durable Object)
client/src app.ts (loop, prediction, interpolation), world.ts, characters.ts, weapon.ts, effects.ts,
           input.ts (keyboard/mouse/touch), net.ts (single socket + auto reconnect), hud.ts, textures.ts
```

## Netcode
- Server ticks at 20 Hz and sends snapshots (JSON) plus events (shots, hits, kills).
- Each client predicts its own movement with the shared physics. The server checks speed and collision and sends a correction if a move is invalid.
- The server decides every shot: it raycasts against walls and rewinds enemy hitboxes up to 300 ms (lag compensation). Damage, kills, score and respawns are set on the server only.
- Remote players are drawn 110 ms in the past with interpolation.
- Reconnect: a token is kept in sessionStorage. You get your slot back if you return within 20 s. After that, a bot takes the slot.

## Controls
PC: WASD, mouse to aim, left click to shoot, Space to jump, Shift to run, R to reload, Tab for the scoreboard.
Mobile: left joystick (push it all the way to run), drag on the right side to aim, and buttons to shoot, jump and reload.
