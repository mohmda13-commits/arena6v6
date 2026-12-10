# ARENA 6v6 (v5.3)

Online team deathmatch in the browser: **6 vs 6**, real players online with **bots filling the free slots** (a bot
leaves when a person joins its team), one map (**Old Souq**), respawns, first team to **50 kills** or the higher score
after **10 minutes** wins. Exactly **four weapons** (assault rifle, SMG, sniper rifle, shotgun), join in progress,
health regeneration, spawn protection, assists and a radar sweep after a 4-kill streak.
Stylized look: chunky team-coloured operators (blue allies, red enemies, ~4.9k triangles per body) and
bevelled guns in light steel and orange wood, all original procedural models.
Three.js + TypeScript + Vite on the client; Cloudflare Workers + Durable Objects + WebSockets on the server
(one Durable Object = one isolated room). Arabic-first UI with English.

**اللعبة:** قتال فرق أونلاين 6 ضد 6 على خريطة واحدة «السوق القديم»: لاعبون حقيقيون، والبوتات تكمل الأماكن الفارغة
(كل لاعب يدخل يأخذ مكان بوت)، فتقدر تلعب حتى لو كنت وحدك. تموت وترجع بعد 4 ثوانٍ، أول فريق يصل 50 قتلة يفوز أو
صاحب النقاط الأعلى بعد 10 دقائق. أربعة أسلحة فقط (بندقية هجومية، رشاش، قنّاصة، شوزن)، تجدد صحة تلقائي، حماية عند
الظهور، مساعدات، ورادار للفريق بعد 4 قتلات متتالية. فريقك أزرق والأعداء أحمر. دخول أثناء المباراة، غرف خاصة برابط
دعوة (المضيف يقدر يطفي البوتات)، وإعادة اتصال خلال 30 ثانية. يعمل على الكمبيوتر والجوال.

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
1. **Menu:** PLAY 6v6 asks `/mm` for a public room (`pub-1`..`pub-6`): a running match with a free slot first
   (join in progress), else the fullest lobby. Or create a private room and share its link (`?room=CODE`).
2. **Lobby:** two team columns; players can switch team while there is room (max 6 per team) and pick a weapon.
   Open slots show the bots that will fill them. Public rooms always have bots and count down once one person waits
   (10 s); the host starts a private room and can switch bots off (then 2 people are needed).
3. **Start:** each team is placed on its own start area (no line of sight between them) and frozen for 5 s.
4. **Play:** a kill scores 1 point for the team. Dead players respawn after 4 s on the safest respawn point
   (away from living enemies and out of their sight), with 2 s of protection that ends when they fire. Health
   regenerates 4.5 s after the last hit. Damage within 10 s before a teammate's kill gives an assist. 4 kills in a
   row reveal the enemies on the team minimap for 20 s; enemies who fire show for 2.2 s. No friendly fire.
5. **Join in progress / leave:** newcomers go to the team with fewer people until less than 1 minute is left and take
   a bot's place; when a person leaves (or does not come back within 30 s) a bot takes the slot. Without bots, a team
   with nobody connected for 45 s forfeits.
6. **End:** score limit or time → VICTORY / DEFEAT / DRAW, table per team (score, kills, deaths, assists, damage),
   MVP, then the room goes back to its lobby after 15 s for a rematch.

## Bots
Bots run on the server (`server/src/bots.ts`) through the same rules as people: they walk on a navigation grid
(`shared/nav.ts`, 0.5 m, built once per map in ~0.2 s, A* paths) with the shared physics, see enemies only with a
clear line of sight and a field of view, react after 0.25–0.7 s, aim with an error that settles while they track,
and fire through the normal weapon code (fire rate, magazines, reloads, damage fall-off). They hunt toward the
fight, react to nearby gunfire, strafe in fights and keep a range that suits their weapon. A tick with 11 bots
costs ~0.15 ms on the server.

**Levels** (`BOT_LEVELS` in `shared/tdm.ts`): easy, normal (default, and always in public rooms), hard and expert.
The host of a private room steps through them with the lobby bots button (normal → hard → expert → off → easy).
A level sets the skill range plus reaction time, aim error, hearing range, how often the bot looks around and how
often it goes for the head. One bot against a player standing still 20 m away needs about 2.5 s (easy),
1.6 s (normal), 0.75 s (hard) and 0.6 s (expert) to kill (median, `tests/tdm.test.ts`).

## Netcode and security
- The server is authoritative: teams, spawns, inventory, ammo, reloads, damage, regeneration, protection, kills,
  assists, score, time and results. The browser only sends intents.
- 20 Hz snapshots (~135 B for 2 players, ~430 B for 12). The client predicts its own movement with the shared
  physics; the server rejects speed/teleport/fly/wall-clip moves. Remote players are interpolated 110 ms in the past.
  Shots are raycast on the server with lag compensation (rewind ≤ 300 ms).
- Flood guard (90 msgs/s), 2 KB message limit, fire-rate limit on a virtual timeline.
  Test hooks exist only when `ARENA_TEST=1` (never in production).
- Reconnect: a token in sessionStorage; the player keeps team and stats for 30 s.
- Known limit: every client receives every player's position (needed for rendering), so a modified client could
  show all enemies.

## Tests
```bash
npm run test:unit                      # TDM rules against the Game class with a fake clock
npm run test:online                    # real WebSocket clients vs the Node server: 2/6/12 players, gunfire, score,
                                       # respawn, score limit, rematch, join in progress, reconnect, isolation, /mm
npx tsx tests/cf-worker.test.ts        # the real Worker + Durable Object in workerd (wrangler dev --local)
npm run build && npx tsx tests/browser-tdm.ts out/  # desktop + phone Chromium play a match through the real UI
npx tsx tests/browser-layout.ts out/   # HUD/lobby/scoreboard/results layout on 7 device profiles, 12-player rooms
npx tsx tests/map-check.ts             # map data: start areas, respawns, reachability, sight lines, geometry
```
Dev pages: `play.html?room=test&q=high` (join a room without menus), `preview.html` (map viewer).

## Structure
```
shared/      tdm.ts (rules, teams, loadouts), protocol.ts, physics.ts (World), nav.ts (bot navigation), weapons.ts, maps/souq.ts
server/src   game.ts (authoritative TDM room), bots.ts (server bots), worker.ts (Worker + Durable Object MatchRoom + /mm)
server/      dev-node.ts, prod-node.ts, node-rooms.ts (Node.js servers running the same Game)
client/src   main.ts (splash → intro → menu → room), ui/ (menus, intro, 3D menu background), app.ts (match client),
             hud.ts + hud.css (HUD, lobby, scoreboard, results), net.ts, input.ts, effects.ts, audio.ts,
             characters.ts, weapon*.ts, maps/ (procedural Old Souq visuals)
             dev pages: weapons.html (guns), characters.html (operator turnaround, stances, outfits, 25 m view)
tests/       tdm.test.ts, online.test.ts, cf-worker.test.ts, browser-tdm.ts, browser-layout.ts, map-check.ts
```

## Controls
PC: WASD, mouse to aim, left click to fire, right click to aim down sights, Shift to sprint, C to crouch (slide while
sprinting), Space to jump, R to reload, hold Tab for the scoreboard,
Esc/P for the menu (sensitivity, graphics, FPS limit).
Mobile: left joystick, drag on the right to look, fire buttons on both sides, aim, jump, crouch, reload and
scoreboard buttons.

## Graphics
Quality Low / Medium / High / Ultra (Auto picks from the device and steps down if the frame rate stays low),
FPS limit 30 / 60 / 90 / 120 / unlimited, dynamic resolution, shadows off on Low.
