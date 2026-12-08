# ARENA — LAST SURVIVOR (v4)

Online mini battle royale in the browser: up to **12 real players**, **no bots, no teams**, one life, a shrinking
safe zone, ground loot in five rarity tiers, last one standing wins (5–8 minute matches).
Three.js + TypeScript + Vite on the client; Cloudflare Workers + Durable Objects + WebSockets on the server
(one Durable Object = one isolated room). Arabic-first UI with English.

**اللعبة:** باتل رويال فردي أونلاين لحتى 12 لاعبًا حقيقيًا (لاعبان على الأقل للبدء)، بلا بوتات وبلا فرق، حياة واحدة
بلا إحياء، منطقة آمنة تتقلص على مراحل، غنائم بدرجات ندرة، وآخر من يبقى حيًا يفوز. غرف خاصة برابط دعوة، مشاهدة بعد
الإقصاء، وإعادة اتصال خلال 30 ثانية. يعمل على الكمبيوتر (لوحة مفاتيح وماوس) والجوال (تحكم لمس) في Safari وChrome.

## Run locally
```bash
npm install
npm run build          # type-check (client + server) and build the client into dist/
npx wrangler dev       # Worker + Durable Objects + static assets on http://localhost:8787
```
Hot-reload dev: `npm run dev` (Vite on :5173 proxies `/ws` and `/mm` to the game server on :8787).
Without wrangler: `npm run dev:node` runs the same `Game` class in Node (`server/dev-node.ts`).

## Deploy (Cloudflare Workers Builds from GitHub)
Pushing to `main` builds and deploys automatically (`wrangler.toml`: worker `arena6v6`, Durable Object binding
`MATCH` → class `MatchRoom`, static assets from `dist/`, `workers_dev = true`). The repository holds no keys or secrets
and the deploy needs no environment variables. Manual deploy: `npx wrangler deploy`.

## How a match works
1. **Menu:** PLAY BATTLE ROYALE asks `/mm` for an open public room (`pub-1`..`pub-6`, the fullest lobby first), or
   create a private room and share its link (`?room=CODE`); the host starts it once 2+ players are in.
2. **Lobby:** real players only. Public rooms count down on their own (30 s, shorter as the lobby fills); a full room
   (12) starts in 5 s. Nobody can join after the start; participants can reconnect.
3. **Start:** players are placed on spread-out start points (farthest-point selection) and frozen for 5 s.
4. **Play:** loot (weapons, ammo, armor vests and plates, bandages, medkits) is rolled on 142 loot spots; better spots
   (inside key buildings) roll rarer items.
   The safe zone starts at the whole map and closes in 6 phases (damage outside grows 1 → 25/s).
5. **Elimination:** one life. Eliminated players see who got them, their place, then can spectate survivors
   (over-the-shoulder camera); spectators get survivors' health only after they are out.
6. **End:** the last survivor wins (players eliminated in the same tick share the place) → LAST SURVIVOR screen,
   results table (place, kills, damage, survival time, accuracy) → play again in the same room or back to the menu.

## Netcode and security
- The server is authoritative for everything: room state, start points, loot, inventory, ammo, reloads, heals,
  zone and its timing, damage, eliminations, places and results. The browser only sends intents.
- 20 Hz snapshots (~200–450 bytes for 4–12 players). The client predicts its own movement with the shared physics;
  the server rejects speed/teleport/fly/wall-clip moves and sends a correction. Remote players are interpolated 110 ms
  in the past. Shots are raycast on the server with lag compensation (rewind ≤ 300 ms).
- Idle clients send nothing (input only when it changes, 1 s keep-alive) to keep Durable Object requests low.
- Flood guard (90 msgs/s), 2 KB message limit, fire-rate limit on a virtual timeline, pickups checked for distance and
  line of sight, an item can only be taken once. Test hooks exist only when `ARENA_TEST=1` (never in production).
- Reconnect: a token in sessionStorage; the body stays in the match for 30 s, after that the player is eliminated.

## Tests
```bash
npm run test:unit                      # rules against the Game class with a fake clock (zone, loot, heals, armor, draws…)
npm run test:online                    # real WebSocket clients vs the Node server: 4/8/12 players, zone sync + damage,
                                       # simultaneous pickup, gunfire eliminations, spectating, winner, rematch,
                                       # reconnect/timeout/leave, room isolation, /mm, anti-tamper on a production server
npx tsx tests/cf-worker.test.ts        # the real Worker + Durable Object in workerd (wrangler dev --local)
npm run build && npx tsx tests/browser-br.ts out/   # desktop + phone Chromium play full matches through the real UI,
                                       # quality presets, memory across matches, console errors (screenshots in out/)
npx tsx tests/browser-layout.ts out/   # HUD/lobby/results layout on 7 device profiles (iPhone SE … iPad, desktop,
                                       # portrait) with full 12-player rooms, Arabic and English UI
npx tsx tests/map-check.ts             # map data: free and spread start points, reachable loot, raycast consistency
```
Dev pages: `play.html?room=test&q=high` (join a room without menus), `preview.html` (map viewer).

## Structure
```
shared/      br.ts (rules: rarity, ammo, heals, armor, zone phases), protocol.ts, physics.ts (World), weapons.ts, maps/sarab.ts
server/src   game.ts (authoritative battle royale room), worker.ts (Worker + Durable Object MatchRoom + /mm)
server/      dev-node.ts, prod-node.ts, node-rooms.ts (Node.js servers running the same Game)
client/src   main.ts (splash → intro → menu → room), ui/ (menus, intro, 3D menu background), app.ts (match client),
             hud.ts + hud.css (HUD, lobby, spectator, results), net.ts, input.ts, loot.ts, zone.ts, effects.ts,
             audio.ts (synthesized spatial SFX), characters.ts, weapon*.ts, maps/ (procedural Sarab town visuals)
tests/       br.test.ts, online.test.ts, cf-worker.test.ts, browser-br.ts, browser-layout.ts, map-check.ts, lib/client.ts
```

## Controls
PC: WASD, mouse to aim, left click to fire, right click to aim down sights, Shift to sprint, C to crouch (slide while
sprinting), Space to jump, R to reload, 1/2/Q/wheel to switch weapons, E/F to pick up, H to heal (4/5/6 pick one),
Tab for the bag, M for the map, Esc/P for the menu (sensitivity, graphics, FPS limit).
Mobile: left joystick (push to the edge to run), drag anywhere on the right to look, fire buttons on both sides,
buttons for aim, jump, crouch, reload, swap, heal, pick up, bag and map. Sensitivity is adjustable in the settings.

## Graphics
Quality Low / Medium / High / Ultra (Auto picks from the device and steps down if the frame rate stays low),
FPS limit 30 / 60 / 90 / 120 / unlimited, dynamic resolution, instanced loot and props, shadows off on Low.
