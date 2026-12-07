// Client game loop: local prediction, remote interpolation, rendering and HUD.
import * as THREE from 'three';
import * as C from '../../shared/constants';
import { moveBody, raycastWorld, rayPlayer, dirFromAngles, Body } from '../../shared/physics';
import type { S2C, RosterEntry, PState } from '../../shared/protocol';
import { buildWorld, buildSky } from './world';
import { Character } from './characters';
import { Viewmodel } from './weapon';
import { Effects } from './effects';
import { Input } from './input';
import { Net, LocalNet } from './net';
import { Hud } from './hud';

type Quality = 'low' | 'medium';
interface Remote { char: Character; buf: { t: number; s: PState }[]; team: number; name: string; x: number; y: number; z: number; alive: boolean; lastX: number; lastZ: number; visibleTag: boolean }

export class App {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, 1, 0.05, 500);
  sun!: THREE.DirectionalLight;
  vm: Viewmodel | null = null;
  fx: Effects;
  input: Input;
  net: Net | LocalNet;
  hud = new Hud();
  me: Body & { yaw: number; pitch: number } = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0 };
  myId = 0; myTeam = 0; alive = true; hp = 100; ammo = C.MAG_SIZE; reloading = false;
  private reloadLocalUntil = 0; private lastShot = 0; private lastSend = 0; private lastPing = 0;
  remotes = new Map<number, Remote>();
  roster = new Map<number, RosterEntry>();
  offset = 0; private hasOffset = false;
  phase: 'play' | 'end' = 'play';
  private raf = 0; private last = performance.now();
  private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private autoChecked = false;
  private spawnedAt = 0; private respawnAt = 0; private tagT = 0; private killer = '';
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement, room: string, name: string, private quality: Quality, private autoQ: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality !== 'low', powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.applyQuality();
    this.scene.fog = new THREE.Fog(0xc4d3e0, 45, 160);
    const sunDir = new THREE.Vector3(-0.5, 0.8, 0.35);
    buildSky(this.scene, sunDir);
    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6a5a48, 1.25));
    this.sun = new THREE.DirectionalLight(0xffeed8, 2.6);
    this.sun.position.copy(sunDir).multiplyScalar(60);
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -38; sc.right = sc.top = 38; sc.near = 10; sc.far = 140;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.applyQuality();
    buildWorld(this.scene, quality);
    this.fx = new Effects(this.scene);
    this.input = new Input(canvas);
    this.scene.add(this.camera);
    addEventListener('resize', this.resize);
    this.resize();
    this.net = (import.meta as any).env?.VITE_OFFLINE ? new LocalNet(room, name) : new Net(room, name);
    this.net.onMsg = (m) => this.onMsg(m);
    this.net.onStatus = (s) => this.hud.status(s);
    document.addEventListener('pointerlockchange', this.plc);
    this.plc();
    this.raf = requestAnimationFrame(this.loop);
  }

  private plc = () => { this.hud.clickTo(!this.input.touch && document.pointerLockElement !== this.canvas); };

  private applyQuality() {
    const q = this.quality;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, q === 'low' ? 1 : 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = q === 'low' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    if (this.sun) {
      const s = q === 'low' ? 1024 : 2048;
      this.sun.castShadow = true;
      if (this.sun.shadow.mapSize.x !== s) { this.sun.shadow.mapSize.set(s, s); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    }
  }

  private resize = () => {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.vm?.resize(w / h);
  };

  serverNow() { return performance.now() + this.offset; }

  // ---------------- network ----------------
  private onMsg(m: S2C) {
    switch (m.t) {
      case 'welcome':
        this.myId = m.id; this.myTeam = m.team;
        if (this.vm) this.vm.scene.clear();
        this.vm = new Viewmodel(m.team); this.resize();
        this.hud.setRoom(m.room);
        break;
      case 'spawn':
        Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0, yaw: m.yaw, pitch: 0 });
        this.alive = true; this.hp = C.MAX_HP; this.ammo = C.MAG_SIZE; this.reloadLocalUntil = 0; this.spawnedAt = performance.now();
        this.hud.dead(null);
        break;
      case 'corr': Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0 }); break;
      case 'hit': this.hud.hitMarker(m.head, m.kill); break;
      case 'roster':
        this.roster.clear();
        for (const r of m.r) {
          this.roster.set(r.id, r);
          const rm = this.remotes.get(r.id);
          if (rm && rm.name !== r.name) { rm.name = r.name; rm.char.setName(r.name); }
          if (r.id === this.myId) this.myTeam = r.team;
        }
        this.hud.board(this.input.board, [...this.roster.values()], this.myId);
        break;
      case 'end': this.hud.endScreen(m.sc, m.winner, m.r, this.myId, this.myTeam); break;
      case 'snap': this.onSnap(m); break;
    }
  }

  private onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const sample = m.st - performance.now();
    if (!this.hasOffset) { this.offset = sample; this.hasOffset = true; }
    else if (sample > this.offset) this.offset += (sample - this.offset) * 0.5; else this.offset += (sample - this.offset) * 0.02;
    if (this.phase === 'end' && m.phase === 'play') this.hud.endScreen(null);
    this.phase = m.phase;
    this.hud.top(m.sc, m.left, m.phase);
    const seen = new Set<number>();
    for (const s of m.p) {
      const id = s[0]; seen.add(id);
      if (id === this.myId) {
        this.hp = s[6];
        if (this.alive && !s[7] && performance.now() - this.spawnedAt > 300) this.onDeath();
        if (performance.now() - this.lastShot > 400 && !this.reloadLocalUntil) this.ammo = s[8];
        this.reloading = !!s[9];
        continue;
      }
      let r = this.remotes.get(id);
      const info = this.roster.get(id);
      if (!r) {
        if (!info) continue; // wait for roster
        const char = new Character(info.team, info.name);
        this.scene.add(char.root);
        r = { char, buf: [], team: info.team, name: info.name, x: s[1], y: s[2], z: s[3], alive: true, lastX: s[1], lastZ: s[3], visibleTag: true };
        this.remotes.set(id, r);
      }
      r.buf.push({ t: m.st, s });
      if (r.buf.length > 30) r.buf.shift();
    }
    for (const [id, r] of this.remotes) if (!seen.has(id)) { r.char.dispose(); this.remotes.delete(id); }
    for (const e of m.ev) this.onEvent(e);
  }

  private onEvent(e: (string | number)[]) {
    if (e[0] === 'f') {
      if (e[1] === this.myId) return;
      const r = this.remotes.get(e[1] as number);
      const a = this.v.set(e[2] as number, e[3] as number, e[4] as number), b = this.v2.set(e[5] as number, e[6] as number, e[7] as number);
      if (r) { r.char.muzzle.getWorldPosition(a); this.fx.muzzle(a); }
      this.fx.tracer(a, b); this.fx.impact(b, !!e[8]);
    } else if (e[0] === 'k') {
      const k = this.roster.get(e[1] as number), v = this.roster.get(e[2] as number);
      this.hud.feed(k?.name ?? '?', k?.team ?? 0, v?.name ?? '?', v?.team ?? 0, !!e[3]);
      if (e[2] === this.myId) this.killer = k?.name ?? '';
    } else if (e[0] === 'h' && e[1] === this.myId) {
      this.hud.damage();
    }
  }

  private onDeath() {
    this.alive = false; this.respawnAt = performance.now() + C.RESPAWN_MS;
    this.input.fire = false;
  }

  // ---------------- local player ----------------
  private updateLocal(dt: number) {
    const inp = this.input;
    this.me.yaw -= inp.lookX; this.me.pitch -= inp.lookY; inp.lookX = inp.lookY = 0;
    this.me.pitch = Math.max(-1.45, Math.min(1.45, this.me.pitch));
    const jump = inp.jumpPressed; inp.jumpPressed = false;
    const reload = inp.reloadPressed; inp.reloadPressed = false;
    if (!this.alive) return 0;
    let [sx, fy, run] = inp.axes();
    const l = Math.hypot(sx, fy); if (l > 1) { sx /= l; fy /= l; }
    const speed = run && fy > 0 ? C.RUN_SPEED : C.WALK_SPEED;
    const sin = Math.sin(this.me.yaw), cos = Math.cos(this.me.yaw);
    const vx = (-sin * fy + cos * sx) * speed, vz = (-cos * fy - sin * sx) * speed;
    let t = dt; while (t > 0) { const s = Math.min(t, 1 / 60); moveBody(this.me, vx, vz, s, jump && t === dt); t -= s; }
    const now = performance.now();
    if (reload && this.ammo < C.MAG_SIZE && !this.reloadLocalUntil) this.startReload();
    if (this.reloadLocalUntil && now >= this.reloadLocalUntil) { this.reloadLocalUntil = 0; this.ammo = C.MAG_SIZE; }
    if (inp.fire && this.phase === 'play' && !this.reloadLocalUntil && now - this.lastShot >= C.FIRE_MS) {
      if (this.ammo <= 0) this.startReload(); else this.shoot(Math.hypot(vx, vz), now);
    }
    return Math.hypot(vx, vz) / C.RUN_SPEED;
  }

  private startReload() { this.reloadLocalUntil = performance.now() + C.RELOAD_MS; this.vm?.reload(); this.net.send({ t: 'r' }); }

  private shoot(speed: number, now: number) {
    this.lastShot = now; this.ammo--;
    const spread = 0.004 + speed * 0.0025 + (this.me.onGround ? 0 : 0.03);
    const d = dirFromAngles(this.me.yaw + (Math.random() - 0.5) * spread * 2, this.me.pitch + (Math.random() - 0.5) * spread * 2);
    const rt = this.serverNow() - C.INTERP_MS;
    this.net.send({ t: 's', dx: d[0], dy: d[1], dz: d[2], rt });
    // local prediction of the shot visuals
    const ox = this.me.x, oy = this.me.y + C.EYE_H, oz = this.me.z;
    let tt = raycastWorld(ox, oy, oz, d[0], d[1], d[2], C.RANGE), flesh = false;
    for (const r of this.remotes.values()) {
      if (!r.alive || r.team === this.myTeam) continue;
      const h = rayPlayer(ox, oy, oz, d[0], d[1], d[2], r.x, r.y, r.z);
      if (h && h.t < tt) { tt = h.t; flesh = true; }
    }
    const end = this.v2.set(ox + d[0] * tt, oy + d[1] * tt, oz + d[2] * tt);
    this.vm?.fire();
    // muzzle position in world ~ in front-right of camera
    const mz = this.v.set(0.17, -0.15, -0.8).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    this.fx.tracer(mz, end); this.fx.impact(end, flesh);
    this.me.pitch += 0.012; this.me.yaw += (Math.random() - 0.5) * 0.008; // recoil
    if (this.ammo === 0) this.startReload();
  }

  // ---------------- remotes ----------------
  private updateRemotes(dt: number) {
    const rt = this.serverNow() - C.INTERP_MS;
    const now = performance.now();
    const checkTags = now - this.tagT > 120; if (checkTags) this.tagT = now;
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) continue;
      while (b.length > 2 && b[1].t <= rt) b.shift();
      let s: PState, x: number, y: number, z: number, yaw: number, pitch: number;
      if (b.length >= 2 && b[0].t <= rt) {
        const k = Math.min(1, (rt - b[0].t) / Math.max(1, b[1].t - b[0].t)), a = b[0].s; s = b[1].s;
        x = a[1] + (s[1] - a[1]) * k; y = a[2] + (s[2] - a[2]) * k; z = a[3] + (s[3] - a[3]) * k;
        let dy = s[4] - a[4]; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
        yaw = a[4] + dy * k; pitch = a[5] + (s[5] - a[5]) * k;
        if (Math.hypot(s[1] - a[1], s[3] - a[3]) > 4) { x = s[1]; y = s[2]; z = s[3]; } // teleport (respawn)
      } else { s = b[0].s; x = s[1]; y = s[2]; z = s[3]; yaw = s[4]; pitch = s[5]; }
      const alive = !!s[7];
      const spd = Math.hypot(x - r.x, z - r.z) / Math.max(dt, 1e-3);
      r.x = x; r.y = y; r.z = z; r.alive = alive;
      if (alive || r.char.deadT < 0) { r.char.root.position.set(x, y, z); r.char.root.rotation.y = yaw; }
      r.char.update(dt, Math.min(spd, 9), pitch, alive);
      if (alive && checkTags) {
        // teammates always visible, enemies only with line of sight
        let vis = r.team === this.myTeam;
        if (!vis) {
          const ox = this.camera.position.x, oy = this.camera.position.y, oz = this.camera.position.z;
          const dx = x - ox, dy = y + 2 - oy, dz = z - oz, d = Math.hypot(dx, dy, dz);
          vis = d < 40 && raycastWorld(ox, oy, oz, dx / d, dy / d, dz / d, d) >= d - 0.2;
        }
        r.char.tag.visible = vis;
      }
    }
  }

  // ---------------- main loop ----------------
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const moving = this.updateLocal(dt);
    this.updateRemotes(dt);
    this.fx.update(dt);

    if (this.alive) {
      this.camera.position.set(this.me.x, this.me.y + C.EYE_H, this.me.z);
      this.camera.rotation.set(this.me.pitch, this.me.yaw, 0, 'YXZ');
    } else {
      // death cam: rise slowly and look down
      this.camera.position.y += dt * 0.8;
      this.camera.rotation.x = Math.max(-1.2, this.camera.rotation.x - dt);
      const left = Math.max(0, Math.ceil((this.respawnAt - now) / 1000));
      this.hud.dead(this.phase === 'play' ? `قُتلت${this.killer ? ' بواسطة ' + this.killer : ''}<br>العودة خلال ${left}` : '');
    }
    // network send @ 20Hz
    if (now - this.lastSend >= 50) {
      this.lastSend = now;
      const p = this.me;
      this.net.send({ t: 'i', x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), yaw: +p.yaw.toFixed(4), pitch: +p.pitch.toFixed(4) });
    }
    if (now - this.lastPing > 2000) { this.lastPing = now; this.net.send({ t: 'ping', c: now }); }

    this.hud.vitals(this.hp, this.ammo, !!this.reloadLocalUntil || this.reloading);
    if (this.input.board !== this.hud.boardOpen) this.hud.board(this.input.board, [...this.roster.values()], this.myId);

    // shadows follow the player area (static-ish), render
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.vm) {
      this.vm.update(dt, Math.min(1, moving * 1.4) * (this.me.onGround ? 1 : 0.3), this.alive);
      this.renderer.clearDepth();
      this.renderer.render(this.vm.scene, this.vm.camera);
    }
    this.perf(dt, now);
  };

  private perf(dt: number, now: number) {
    this.fpsAcc += dt; this.fpsN++;
    if (now - this.fpsT > 1000) {
      const fps = Math.round(this.fpsN / this.fpsAcc);
      this.hud.info(`${fps} FPS • ${this.net.ping}ms • ${this.quality === 'low' ? 'Low' : 'Med'} • calls ${this.renderer.info.render.calls}`);
      // auto-downgrade once after warm-up on weak devices
      if (this.autoQ && !this.autoChecked && now - this.spawnedAt > 4000 && this.spawnedAt) {
        this.autoChecked = true;
        if (fps < 45 && this.quality !== 'low') { this.quality = 'low'; this.applyQuality(); this.resize(); }
      }
      this.fpsAcc = 0; this.fpsN = 0; this.fpsT = now;
    }
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.net.close(); this.input.dispose();
    removeEventListener('resize', this.resize);
    document.removeEventListener('pointerlockchange', this.plc);
    for (const r of this.remotes.values()) r.char.dispose();
    this.renderer.dispose();
  }
}
