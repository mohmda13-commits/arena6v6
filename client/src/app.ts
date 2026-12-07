// Client game loop: local prediction, remote interpolation, weapons feel, rendering and HUD.
import * as THREE from 'three';
import * as C from '../../shared/constants';
import { moveBody, raycastWorld, rayPlayer, dirFromAngles, Body } from '../../shared/physics';
import { WEAPONS, PISTOL, SWITCH_MS } from '../../shared/weapons';
import type { S2C, RosterEntry, PState } from '../../shared/protocol';
import { buildWorld, buildSky } from './world';
import { Character } from './characters';
import { Viewmodel } from './weapon';
import { Effects } from './effects';
import { Input } from './input';
import { Net, LocalNet } from './net';
import { Hud, loadoutPicker } from './hud';
import { sfx } from './audio';

type Quality = 'low' | 'medium';
interface Remote { char: Character; buf: { t: number; s: PState }[]; team: number; name: string; x: number; y: number; z: number; alive: boolean; lastFire: number; w: number }

const BASE_FOV = 75;

export class App {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, 500);
  sun!: THREE.DirectionalLight;
  vm: Viewmodel | null = null;
  fx: Effects;
  input: Input;
  net: Net | LocalNet;
  hud = new Hud();
  me: Body & { yaw: number; pitch: number } = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0 };
  myId = 0; myTeam = 0; alive = true; hp = 100; reloading = false;
  // weapons (client-predicted, reconciled with server snapshots)
  prim = 0; slot = 0; mags: [number, number] = [0, 0]; res: [number, number] = [0, 0];
  get wIdx() { return this.slot ? PISTOL : this.prim; }
  get w() { return WEAPONS[this.wIdx]; }
  get ammo() { return this.mags[this.slot]; }
  private reloadLocalUntil = 0; private lastShot = 0; private lastSend = 0; private lastPing = 0;
  private switchUntil = 0; private triggerReady = true; private adsT = 0; private runT = 0;
  private camKick = 0; private camRoll = 0; private bobT = 0; private stepT = 0; private fov = BASE_FOV;
  private lastLookX = 0; private lastLookY = 0; private mmT = 0;
  remotes = new Map<number, Remote>();
  roster = new Map<number, RosterEntry>();
  offset = 0; private hasOffset = false;
  phase: 'play' | 'end' = 'play';
  private raf = 0; private last = performance.now();
  private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private autoChecked = false;
  private spawnedAt = 0; private respawnAt = 0; private tagT = 0; private killer = '';
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement, room: string, name: string, private quality: Quality, private autoQ: boolean, private pick: number, private onPick: (w: number) => void) {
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
    this.net = (import.meta as any).env?.VITE_OFFLINE ? new LocalNet(room, name, pick) : new Net(room, name, pick);
    this.net.onMsg = (m) => this.onMsg(m);
    this.net.onStatus = (s) => this.hud.status(s);
    document.addEventListener('pointerlockchange', this.plc);
    this.plc();
    loadoutPicker(document.getElementById('deadload')!, pick, (w) => { this.pick = w; this.net.send({ t: 'lo', w }); this.onPick(w); });
    this.raf = requestAnimationFrame(this.loop);
  }

  private plc = () => { this.hud.clickTo(!this.input.touch && document.pointerLockElement !== this.canvas && this.alive); };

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
        if (!this.vm) { this.vm = new Viewmodel(m.team); this.resize(); }
        break;
      case 'spawn': {
        Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0, yaw: m.yaw, pitch: 0 });
        this.alive = true; this.hp = C.MAX_HP; this.reloadLocalUntil = 0; this.spawnedAt = performance.now();
        this.prim = m.w; this.slot = 0;
        this.mags = [WEAPONS[m.w].mag, WEAPONS[PISTOL].mag]; this.res = [WEAPONS[m.w].reserve, WEAPONS[PISTOL].reserve];
        if (!this.vm) { this.vm = new Viewmodel(this.myTeam); this.resize(); }
        this.vm.setWeapon(m.w, false); this.vm.cancelReload();
        this.hud.dead(null); this.plc();
        break;
      }
      case 'corr': Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0 }); break;
      case 'hit':
        this.hud.hitMarker(m.head, m.kill);
        if (!m.kill) sfx.hit(m.head);
        break;
      case 'xp': {
        if (m.kind === 'assist') { this.hud.xp(m.xp, 'مساعدة'); sfx.assist(); break; }
        sfx.kill(m.multi);
        const medals: string[] = [];
        if (m.multi === 2) medals.push('DOUBLE KILL'); else if (m.multi === 3) medals.push('TRIPLE KILL'); else if (m.multi >= 4) medals.push(`FRENZY ×${m.multi}`);
        if (m.head) medals.push('HEADSHOT');
        this.hud.xp(m.xp, `إقصاء ${m.victim}${m.head ? ' • رأس' : ''}`, medals.length ? `<small>${m.multi > 1 ? 'STREAK' : 'PRECISION'}</small>${medals.join(' + ')}` : '');
        if (medals.length) setTimeout(() => sfx.medal(), 120);
        break;
      }
      case 'roster':
        this.roster.clear();
        for (const r of m.r) {
          this.roster.set(r.id, r);
          const rm = this.remotes.get(r.id);
          if (rm && rm.name !== r.name) { rm.name = r.name; rm.char.setName(r.name); }
          if (r.id === this.myId) this.myTeam = r.team;
        }
        if (this.hud.boardOpen) this.hud.board(true, [...this.roster.values()], this.myId);
        break;
      case 'end': this.hud.endScreen(m.sc, m.winner, m.r, this.myId, this.myTeam); this.input.fire = false; break;
      case 'snap': this.onSnap(m); break;
    }
  }

  private onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const sample = m.st - performance.now();
    if (!this.hasOffset) { this.offset = sample; this.hasOffset = true; }
    else if (sample > this.offset) this.offset += (sample - this.offset) * 0.5; else this.offset += (sample - this.offset) * 0.02;
    if (this.phase === 'end' && m.phase === 'play') this.hud.endScreen(null);
    this.phase = m.phase;
    this.hud.top(m.sc, m.left, m.phase, this.myTeam);
    const seen = new Set<number>();
    const now = performance.now();
    for (const s of m.p) {
      const id = s[0]; seen.add(id);
      if (id === this.myId) {
        this.hp = s[6];
        if (this.alive && !s[7] && now - this.spawnedAt > 300) this.onDeath();
        // reconcile ammo when no local action is in flight
        if (now - this.lastShot > 450 && !this.reloadLocalUntil && now > this.switchUntil + 300) {
          const sSlot = s[10] === PISTOL ? 1 : 0;
          if (sSlot === this.slot) { this.mags[this.slot] = s[8]; this.res[this.slot] = s[11]; }
        }
        this.reloading = !!s[9];
        continue;
      }
      let r = this.remotes.get(id);
      const info = this.roster.get(id);
      if (!r) {
        if (!info) continue; // wait for roster
        const char = new Character(info.team, info.name);
        this.scene.add(char.root);
        r = { char, buf: [], team: info.team, name: info.name, x: s[1], y: s[2], z: s[3], alive: true, lastFire: 0, w: -1 };
        this.remotes.set(id, r);
      }
      if (s[10] !== r.w) { r.w = s[10]; r.char.setWeapon(r.w); }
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
      if (r) {
        r.char.muzzle.getWorldPosition(a); this.fx.muzzle(a);
        const now = performance.now();
        if (now - r.lastFire > 40) { // one sound per trigger pull (shotgun pellets share it)
          const dx = a.x - this.me.x, dz = a.z - this.me.z, dist = Math.hypot(dx, dz);
          const right = dx * Math.cos(this.me.yaw) - dz * Math.sin(this.me.yaw);
          const wid = (WEAPONS[e[9] as number] ?? WEAPONS[0]).id as any;
          sfx.shot(wid, Math.max(1, dist), THREE.MathUtils.clamp(right / (dist || 1), -0.8, 0.8));
        }
        r.lastFire = now;
      }
      this.fx.tracer(a, b); this.fx.impact(b, !!e[8]);
    } else if (e[0] === 'k') {
      const k = this.roster.get(e[1] as number), v = this.roster.get(e[2] as number);
      const wid = (WEAPONS[e[4] as number] ?? WEAPONS[0]).id;
      this.hud.feed(k?.name ?? '?', k?.team ?? 0, v?.name ?? '?', v?.team ?? 0, !!e[3], wid, e[1] === this.myId || e[2] === this.myId);
      if (e[2] === this.myId) this.killer = k?.name ?? '';
    } else if (e[0] === 'h' && e[1] === this.myId) {
      const a = this.remotes.get(e[2] as number);
      if (a) {
        const dx = a.x - this.me.x, dz = a.z - this.me.z;
        const fwd = -dx * Math.sin(this.me.yaw) - dz * Math.cos(this.me.yaw), rt = dx * Math.cos(this.me.yaw) - dz * Math.sin(this.me.yaw);
        this.hud.damageFrom(Math.atan2(rt, fwd));
      }
      sfx.hurt();
      this.camKick += 0.02; this.camRoll += (Math.random() - 0.5) * 0.05;
    }
  }

  private onDeath() {
    this.alive = false; this.respawnAt = performance.now() + C.RESPAWN_MS;
    this.input.fire = false; this.reloadLocalUntil = 0;
    if (!this.input.touch && document.pointerLockElement) document.exitPointerLock?.();
  }

  // ---------------- local player ----------------
  private updateLocal(dt: number, now: number) {
    const inp = this.input;
    const sensK = this.fov / BASE_FOV; // aim sensitivity scales with zoom
    this.lastLookX = inp.lookX; this.lastLookY = inp.lookY;
    this.me.yaw -= inp.lookX * sensK; this.me.pitch -= inp.lookY * sensK; inp.lookX = inp.lookY = 0;
    this.me.pitch = Math.max(-1.45, Math.min(1.45, this.me.pitch));
    const jump = inp.jumpPressed; inp.jumpPressed = false;
    const reload = inp.reloadPressed; inp.reloadPressed = false;
    const swap = inp.swapTo; inp.swapTo = -1;
    if (!this.alive) { this.adsT = Math.max(0, this.adsT - dt * 6); this.runT = 0; return 0; }
    const w = this.w;
    const wantAds = inp.aiming() && !this.reloadLocalUntil && now > this.switchUntil;
    this.adsT = THREE.MathUtils.clamp(this.adsT + (wantAds ? 1 : -1) * dt * 1000 / w.adsMs, 0, 1);
    let [sx, fy, run] = inp.axes();
    const l = Math.hypot(sx, fy); if (l > 1) { sx /= l; fy /= l; }
    const sprint = run && fy > 0.3 && this.adsT < 0.2 && !inp.fire && !this.reloadLocalUntil && this.me.onGround;
    this.runT = THREE.MathUtils.clamp(this.runT + (sprint ? 1 : -1) * dt * 6, 0, 1);
    const speed = (sprint ? C.RUN_SPEED : C.WALK_SPEED) * w.speed * (1 - this.adsT * 0.4);
    const sin = Math.sin(this.me.yaw), cos = Math.cos(this.me.yaw);
    const vx = (-sin * fy + cos * sx) * speed, vz = (-cos * fy - sin * sx) * speed;
    let t = dt; while (t > 0) { const s = Math.min(t, 1 / 60); moveBody(this.me, vx, vz, s, jump && t === dt); t -= s; }
    const moving = Math.hypot(vx, vz);
    if (this.me.onGround && moving > 1) { this.stepT -= dt; if (this.stepT <= 0) { this.stepT = sprint ? 0.31 : 0.46; sfx.step(sprint ? 0.08 : 0.05); } }
    if (swap >= 0) {
      const target = swap === 2 ? 1 - this.slot : swap;
      if (target !== this.slot) this.switchSlot(target, now);
    }
    if (reload) this.startReload();
    if (this.reloadLocalUntil && now >= this.reloadLocalUntil) {
      this.reloadLocalUntil = 0;
      const need = this.w.mag - this.mags[this.slot], take = Math.min(need, this.res[this.slot]);
      this.mags[this.slot] += take; this.res[this.slot] -= take;
    }
    if (!inp.fire) this.triggerReady = true;
    const cw = this.w;
    if (inp.fire && this.phase === 'play' && now > this.switchUntil && now - this.lastShot >= cw.fireMs && (cw.auto || this.triggerReady)) {
      this.triggerReady = false;
      if (this.reloadLocalUntil) { /* busy reloading */ }
      else if (this.mags[this.slot] > 0) this.shoot(moving, now);
      else if (this.res[this.slot] > 0) this.startReload();
      else { sfx.dry(); if (this.slot === 0) this.switchSlot(1, now); }
    }
    return moving / C.RUN_SPEED;
  }

  private switchSlot(target: number, now: number) {
    this.slot = target; this.reloadLocalUntil = 0; this.switchUntil = now + SWITCH_MS;
    this.vm?.setWeapon(this.wIdx, true); sfx.swap();
    this.net.send({ t: 'sw', s: target });
  }

  private startReload() {
    const w = this.w;
    if (this.reloadLocalUntil || this.mags[this.slot] >= w.mag || this.res[this.slot] <= 0 || !this.alive) return;
    this.reloadLocalUntil = performance.now() + w.reloadMs; this.vm?.reload(w.reloadMs); sfx.reload(w.reloadMs); this.net.send({ t: 'r' });
  }

  private spread(moving: number) {
    const w = this.w;
    return THREE.MathUtils.lerp(w.hip, w.ads, this.adsT) + w.move * Math.min(1, moving / C.WALK_SPEED) + (this.me.onGround ? 0 : 0.04);
  }

  private shoot(moving: number, now: number) {
    const w = this.w;
    this.lastShot = now; this.mags[this.slot]--;
    const sp = this.spread(moving);
    const dirs: number[] = [];
    const ox = this.me.x, oy = this.me.y + C.EYE_H, oz = this.me.z;
    const mz = this.v.set(this.adsT > 0.5 ? 0 : 0.17, this.adsT > 0.5 ? -0.05 : -0.15, -0.8).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    for (let k = 0; k < w.pellets; k++) {
      const r = Math.sqrt(Math.random()) * sp, a = Math.random() * Math.PI * 2; // uniform disc
      const d = dirFromAngles(this.me.yaw + Math.cos(a) * r, this.me.pitch + Math.sin(a) * r);
      dirs.push(+d[0].toFixed(4), +d[1].toFixed(4), +d[2].toFixed(4));
      let tt = raycastWorld(ox, oy, oz, d[0], d[1], d[2], C.RANGE), flesh = false;
      for (const rm of this.remotes.values()) {
        if (!rm.alive || rm.team === this.myTeam) continue;
        const h = rayPlayer(ox, oy, oz, d[0], d[1], d[2], rm.x, rm.y, rm.z);
        if (h && h.t < tt) { tt = h.t; flesh = true; }
      }
      const end = this.v2.set(ox + d[0] * tt, oy + d[1] * tt, oz + d[2] * tt);
      if (k < 3) this.fx.tracer(mz, end);
      this.fx.impact(end, flesh);
    }
    this.net.send({ t: 's', d: dirs, rt: this.serverNow() - C.INTERP_MS });
    this.vm?.fire(this.wIdx);
    sfx.shot(w.id as any);
    const ads = 1 - this.adsT * 0.45;
    this.me.pitch += w.recoil * ads; this.me.yaw += (Math.random() - 0.5) * w.recoil * 0.6 * ads;
    this.camKick += w.recoil * 1.4; this.camRoll += (Math.random() - 0.5) * w.recoil * 2;
    if (this.mags[this.slot] === 0) setTimeout(() => this.startReload(), 180);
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
    const moving = this.updateLocal(dt, now);
    this.updateRemotes(dt);
    this.fx.update(dt);

    // camera: ADS zoom, sprint bob, recoil kick
    const w = this.w;
    const targetFov = THREE.MathUtils.lerp(BASE_FOV, w.adsFov, this.adsT) + this.runT * 4;
    this.fov += (targetFov - this.fov) * Math.min(1, dt * 18);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
    this.camKick *= Math.max(0, 1 - dt * 12); this.camRoll *= Math.max(0, 1 - dt * 10);
    if (this.alive) {
      this.bobT += dt * (this.runT > 0.5 ? 13 : 9) * (moving > 0.05 && this.me.onGround ? 1 : 0);
      const bobAmp = Math.min(1, moving * 1.6) * (1 - this.adsT * 0.8) * (0.012 + this.runT * 0.025);
      this.camera.position.set(this.me.x, this.me.y + C.EYE_H + Math.abs(Math.sin(this.bobT)) * bobAmp, this.me.z);
      this.camera.rotation.set(this.me.pitch + this.camKick, this.me.yaw, Math.sin(this.bobT * 0.5) * bobAmp * 0.6 + this.camRoll, 'YXZ');
    } else {
      this.camera.position.y += dt * 0.8;
      this.camera.rotation.x = Math.max(-1.2, this.camera.rotation.x - dt);
      const left = Math.max(0, Math.ceil((this.respawnAt - now) / 1000));
      this.hud.dead(this.phase === 'play' ? `قُتلت${this.killer ? ' بواسطة <b>' + this.killer.replace(/[<>&]/g, '') + '</b>' : ''}<br>العودة خلال ${left}` : '');
    }
    if (now - this.lastSend >= 50) {
      this.lastSend = now;
      const p = this.me;
      this.net.send({ t: 'i', x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3), yaw: +p.yaw.toFixed(4), pitch: +p.pitch.toFixed(4) });
    }
    if (now - this.lastPing > 2000) { this.lastPing = now; this.net.send({ t: 'ping', c: now }); }

    // HUD
    this.hud.vitals(this.hp, this.mags[this.slot], this.res[this.slot], !!this.reloadLocalUntil, this.wIdx, this.slot ? this.prim : PISTOL);
    const spreadPx = (this.spread(moving * C.RUN_SPEED) / Math.tan((this.fov * Math.PI) / 360)) * innerHeight * 0.5;
    this.hud.crosshair(Math.min(80, spreadPx), this.alive && this.adsT < 0.4 && this.runT < 0.5);
    this.hud.scope(this.alive && this.wIdx === 2 && this.adsT > 0.92);
    if (this.input.board !== this.hud.boardOpen) this.hud.board(this.input.board, [...this.roster.values()], this.myId);
    if (now - this.mmT > 90) {
      this.mmT = now;
      const dots: { x: number; z: number; c: string }[] = [];
      for (const r of this.remotes.values()) {
        if (!r.alive) continue;
        if (r.team === this.myTeam) dots.push({ x: r.x, z: r.z, c: '#5aa9ff' });
        else if (now - r.lastFire < 1500) dots.push({ x: r.x, z: r.z, c: '#ff4b3d' });
      }
      this.hud.minimap(this.me, dots);
    }

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.vm) {
      this.vm.update(dt, { move: Math.min(1, moving * 1.4), run: this.runT, ads: this.adsT, air: !this.me.onGround, lookX: this.lastLookX, lookY: this.lastLookY, visible: this.alive && this.phase === 'play' });
      this.renderer.clearDepth();
      this.renderer.render(this.vm.scene, this.vm.camera);
    }
    this.perf(dt, now);
  };

  private perf(dt: number, now: number) {
    this.fpsAcc += dt; this.fpsN++;
    if (now - this.fpsT > 1000) {
      const fps = Math.round(this.fpsN / this.fpsAcc);
      this.hud.info(`${fps} FPS • ${this.net.ping}ms • ${this.quality === 'low' ? 'Low' : 'Med'}`);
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
