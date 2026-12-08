# Arena 6v6 — Browser FPS (v3)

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

## النشر على Cloudflare من GitHub (بدون كمبيوتر)
1. ادخل dash.cloudflare.com ← **Workers & Pages** ← **Create** ← **Import a repository**.
2. اربط GitHub واختر هذا المستودع، ثم اترك الإعدادات كما هي (أمر النشر `npx wrangler deploy` يبني اللعبة تلقائياً) واضغط **Deploy**.
3. بعد اكتمال البناء افتح رابط `workers.dev`. أي تعديل يُرفع للمستودع يُنشر تلقائياً.

لا يحتوي المستودع على أي مفاتيح أو بيانات سرية، ولا يحتاج النشر إلى أي متغيرات بيئة.

## Deploy
```bash
npx wrangler login     # or export CLOUDFLARE_API_TOKEN=...
npm run deploy         # vite build && wrangler deploy
```
You get one URL like `https://arena6v6.<account>.workers.dev`. Share `?room=<name>` for private rooms. With no room you join `main`.

## Tests
```bash
npx tsx tests/match.test.ts                 # countdown/end/restart, bot backfill, assists, no double count, shotgun, crouch hitbox, bots-mode options, map rotation
npx tsx tests/map-check.ts <map>            # desert|industrial|forest: free spawns, nav graph, path between bases, no LOS between enemy spawns
npm run dev:node &                          # (or npx wrangler dev) game server on :8787
MAP=desert npm run test:online              # real WS clients: join, bot replacement, 20 Hz sync, anti-teleport, server hits/kills, respawn, reload, reconnect, team balance
npx vite --port 5173 &                      # dev client (proxies /ws to :8787)
URL=http://127.0.0.1:5173 node tests/browser.mjs <outdir>   # desktop + mobile browsers join one online room via the menu shell, then leave
URL=http://127.0.0.1:5173 node tests/play.cjs <outdir>      # every map x desktop/mobile: accel, sprint, slide, crouch, jump, fire, swap, pause, dispose
```
Dev pages: `play.html?mode=bots&map=forest&bots=11&diff=hard` (start a match without menus), `preview.html?map=desert` (map viewer), `weapons.html?w=0&ads=1` (weapon viewer).

## Structure
```
shared/      constants, weapons, protocol, physics (World: collision, step-up, crouch, raycast, surfaces), nav (bot waypoints)
shared/maps  desert.ts, industrial.ts, forest.ts: collision boxes + spawns + theme (pure data, mirrored for fairness)
server/src   game.ts (authoritative sim, bots with difficulty, scoring, pre/play/end phases, map rotation), worker.ts (Worker + Durable Object)
client/src   main.ts (splash -> intro -> menus -> match), ui/ (intro, menus, 3D menu background, weapon showcase), music.ts, profile.ts
             app.ts (match: movement, prediction, interpolation, pause/results), hud.ts + hud.css, input.ts, net.ts (Net / LocalNet)
             weapon.ts + weapon-models.ts (first-person weapons and hands), characters.ts, effects.ts, audio.ts (synthesized SFX)
             maps/ (kit + one lazily-loaded visual module per map)
```

## v3 features
- **Modes:** Online quick play (room `main`, maps rotate after every match), private room with chosen map and invite link, and an offline bots match (1–11 bots, easy/normal/hard, 3/5/10 min, map). Every match goes through a 6 s countdown, then play, then the results screen with MVP, then the next match.
- **Maps:** Dune Village (desert village), Foundry Yard (industrial, multi-level), Pinewood Outpost (abandoned base in a forest). Each has its own lighting, sky, fog and procedural PBR textures. Only the selected map is loaded, as a separate chunk, and it is freed when you leave.
- **Movement:**
  - Acceleration and deceleration with air control, and a sprint with a short delay before you can fire.
  - Crouch (C or the ⇊ button), with a smaller server hitbox and less spread. Crouching during a sprint starts a slide.
  - Landing dip with sound, and footsteps that differ by surface (sand, metal, wood, grass, dirt, tile, concrete).
- **Weapons:** detailed procedural models held in gloved hands. Smooth ADS keeps the sight on the screen center, with spring recoil, sway, a sprint pose, per-weapon reload and switch animations, and shell ejection.
- **HUD:**
  - Top: team score bar with a marker per player (alive or dead) and the timer.
  - Bottom center: weapon cards you can tap, showing ammo and reload progress. Bottom left: segmented health bar.
  - Top right: kill feed and a pause button. Top left: minimap and a join/leave event log.
  - On touch screens: round transparent buttons for fire (right and left), ADS, jump, crouch, reload and swap.
- **Quality:** Low, Medium, High or Auto (Auto drops to Low below 45 FPS). There are settings for FOV, sensitivity, invert Y, SFX and music volume.
- **Size:** about 1 MB built, about 290 KB gzipped.

## Netcode
- Server ticks at 20 Hz and sends snapshots (JSON) plus events (shots, hits, kills).
- Each client predicts its own movement with the shared physics. The server checks speed and collision and sends a correction if a move is invalid.
- The server decides every shot: it raycasts against walls and rewinds enemy hitboxes up to 300 ms (lag compensation). Damage, kills, score and respawns are set on the server only.
- Remote players are drawn 110 ms in the past with interpolation.
- Reconnect: a token is kept in sessionStorage. You get your slot back if you return within 20 s. After that, a bot takes the slot.

## Combat feel (v2)
- Weapons (`shared/weapons.ts`): VK-7 Rifle, Hornet SMG, Longbow .50 sniper, Breacher 12 shotgun (8 pellets), and a P9 pistol as the secondary. Damage falloff, spread, recoil, mag and reserve are set per weapon. The server keeps ammo and reloads authoritative.
- Loadout is picked in the menu or on the death screen and applies on the next spawn (`lo` message). Switch weapons with 1/2/Q/mouse wheel (`sw`).
- ADS (right mouse / ◎ on mobile) zooms the FOV, moves the gun to its sight and slows movement. The sniper uses a scope overlay.
- Feedback: animated hitmarkers (white for a hit, yellow for a headshot, red for a kill), +100 XP per kill (+25 for a headshot) and +50 per assist (10 dmg or more). Double/Triple Kill and Headshot medals, a kill feed with weapon icons, damage-direction arcs, a low-HP vignette, synthesized WebAudio sounds, a rotating minimap (enemies appear when they fire), a K/A/D/score board, a victory/defeat banner and the best player.
- Each kill is scored exactly once on the server (only a victim that is still alive can die). All pellets of a shotgun shot are summed into one hit.

## Controls
PC: WASD, mouse to aim, left click to shoot, right click for ADS, Shift to sprint, C to crouch (during a sprint it slides), Space to jump, R to reload, 1/2/Q/wheel to switch weapons, Tab for the scoreboard, Esc or P to pause.
Mobile: left joystick (push it all the way to run), drag on the screen or on either fire button to aim, and buttons for ADS, jump, crouch/slide, reload and swap. Tap a weapon card to switch.
