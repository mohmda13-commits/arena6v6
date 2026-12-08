// In-match client: map loading, local prediction with weighted movement (accel/sprint/crouch/slide/landing),
// remote interpolation, weapon feel, HUD and pause/results flow. Implements GameHandle (see game-api.ts).
import * as THREE from 'three';
import * as C from '../../shared/constants';
import { World, rayPlayer, dirFromAngles, Body } from '../../shared/physics';
import { getMap, MapDef } from '../../shared/maps';
import { WEAPONS, PISTOL, SWITCH_MS } from '../../shared/weapons';
import type { S2C, RosterEntry, PState } from '../../shared/protocol';
import type { AppOptions, GameHandle, MatchResult, Settings, Quality } from './game-api';
import { loadMap, LoadedMap } from './maps';
import { disposeDeep } from './maps/kit';
import { Character } from './characters';
import { Viewmodel } from './weapon';
import { Effects } from './effects';
import { Input } from './input';
import { Net, LocalNet, Transport } from './net';
import { Hud, loadoutPicker, PipInfo } from './hud';
import { sfx } from './audio';

interface Remote { char: Character; buf: { t: number; s: PState }[]; team: number; name: string; x: number; y: number; z: number; alive: boolean; lastFire: number; w: number; stance: number }
const escH = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// movement tuning (m/s, m/s²)
const ACCEL_GROUND = 42, DECEL_GROUND = 34, ACCEL_AIR = 9;
const CROUCH_SPEED = C.WALK_SPEED * 0.55;
const SLIDE_MS = 760, SLIDE_BOOST = 1.22, SLIDE_CD = 900;

export class App implements GameHandle {
  onExit: (() => void) | null = null;
  onMatchEnd: ((r: MatchResult) => void) | null = null;
  onLoadout: ((w: number) => void) | null = null;

  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, 1, 0.05, 500);
  vm: Viewmodel | null = null;
  fx: Effects;
  input: Input;
  net: Transport;
  hud = new Hud();
  world: World;
  mapDef: MapDef;
  private map: LoadedMap | null = null; private mapToken = 0;
  me: Body & { yaw: number; pitch: number } = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0, h: C.PLAYER_H };
  myId = 0; myTeam = 0; alive = false; hp = 100;
  // movement state
  private vx = 0; private vz = 0; private stance = 0; private wantCrouch = false;
  private slideUntil = 0; private slideCdUntil = 0; private slideDirX = 0; private slideDirZ = 0; private slideV = 0;
  private eyeH = C.EYE_H; private landY = 0; private landV = 0; private airMinVy = 0; private stepDist = 0;
  // weapons (client-predicted, reconciled with server snapshots)
  prim = 0; slot = 0; mags: [number, number] = [0, 0]; res: [number, number] = [0, 0];
  get wIdx() { return this.slot ? PISTOL : this.prim; }
  get w() { return WEAPONS[this.wIdx]; }
  private reloadLocalUntil = 0; private reloadStart = 0; private lastShot = 0; private lastSend = 0; private lastPing = 0;
  private switchUntil = 0; private triggerReady = true; private adsT = 0; private runT = 0; private crouchT = 0; private slideT = 0;
  private camKick = 0; private camRoll = 0; private bobT = 0; private fov = 75; private baseFov = 75;
  private lastLookX = 0; private lastLookY = 0; private mmT = 0;
  remotes = new Map<number, Remote>();
  roster = new Map<number, RosterEntry>(); private rosterSeen = false;
  private aliveIds = new Map<number, boolean>();
  offset = 0; private hasOffset = false;
  phase: 'pre' | 'play' | 'end' = 'pre';
  private paused = false; private ended = false; private disposed = false; private wasLocked = false;
  private raf = 0; private last = performance.now();
  private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private autoChecked = false; private startedAt = performance.now();
  private respawnAt = 0; private tagT = 0; private killer = ''; private spawnedAt = 0;
  private quality: Quality; private autoQ: boolean; private settings: Settings;
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3();
  private pick: number;

  constructor(private canvas: HTMLCanvasElement, private opts: AppOptions) {
    this.settings = opts.settings;
    this.autoQ = opts.settings.quality === 'auto';
    const weak = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
    this.quality = this.autoQ ? (weak ? 'low' : 'medium') : (opts.settings.quality as Quality);
    this.pick = opts.weapon;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.applyQuality();
    this.fx = new Effects(this.scene);
    this.input = new Input(canvas);
    this.scene.add(this.camera);
    this.mapDef = getMap(opts.map);
    this.world = new World(this.mapDef);
    this.loadVisuals(this.mapDef);
    addEventListener('resize', this.resize);
    this.resize();
    this.applySettings(opts.settings);

    this.net = opts.mode === 'bots'
      ? new LocalNet(opts.name, opts.weapon, { map: opts.map, bots: opts.bots ?? 11, difficulty: opts.difficulty ?? 'normal', duration: opts.duration ?? C.MATCH_SECONDS })
      : new Net(opts.room || 'main', opts.name, opts.weapon, opts.map);
    this.net.onMsg = (m) => this.onMsg(m);
    this.net.onStatus = (s) => this.hud.status(s);

    this.hud.onSlot = (s) => { if (this.alive && s !== this.slot) this.switchSlot(s, performance.now()); };
    this.hud.onPause = (open) => this.setPaused(open);
    this.hud.onLeave = () => this.leave();
    this.hud.onNext = () => this.hud.endScreen(null);
    this.hud.onBoard = () => `<div class="cols">${this.hud.table([...this.roster.values()], this.myId, 0)}${this.hud.table([...this.roster.values()], this.myId, 1)}</div>`;
    addEventListener('keydown', this.onKey);
    document.addEventListener('pointerlockchange', this.plc);
    loadoutPicker(this.hud.$('deadload'), this.pick, (w) => { this.pick = w; this.net.send({ t: 'lo', w }); this.onLoadout?.(w); });
    if (!this.input.touch) this.lock();
    else try { (document.documentElement.requestFullscreen?.() as any)?.catch?.(() => {}); } catch { /* not allowed */ }
    this.plc();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------------- lifecycle / settings ----------------
  applySettings(s: Settings) {
    this.settings = s;
    this.baseFov = THREE.MathUtils.clamp(s.fov || 75, 60, 105);
    this.input.sens = 0.0022 * s.sens; this.input.touchSens = s.sens; this.input.invertY = s.invertY;
    sfx.setVolume(s.volume);
    this.hud.$('info').style.display = s.showFps ? '' : 'none';
    if (s.quality !== 'auto' && s.quality !== this.quality) { this.quality = s.quality; this.autoQ = false; this.applyQuality(); this.resize(); }
  }

  private applyQuality() {
    const q = this.quality;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, q === 'low' ? 1 : q === 'medium' ? 1.5 : 2));
    this.renderer.shadowMap.type = q === 'low' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private lock() { if (this.input.touch) return; try { (this.canvas.requestPointerLock() as any)?.catch?.(() => {}); } catch { /* sandboxed */ } }

  private plc = () => {
    const locked = document.pointerLockElement === this.canvas;
    // Esc released the pointer while playing -> open the pause menu
    if (!locked && !this.input.touch && this.alive && !this.paused && !this.ended && this.wasLocked) this.setPaused(true);
    this.wasLocked = locked;
    this.hud.clickTo(!this.input.touch && !locked && this.alive && !this.paused);
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.code === 'Escape' && this.paused && !e.repeat) this.setPaused(false);
    if (e.code === 'KeyP' && !e.repeat) this.setPaused(!this.paused);
  };

  private setPaused(open: boolean) {
    if (this.disposed) return;
    this.paused = open; this.hud.pause(open); this.input.release(); this.input.enabled = !open;
    if (open) { this.wasLocked = false; if (document.pointerLockElement) document.exitPointerLock?.(); }
    else if (this.alive) this.lock();
    this.plc();
  }

  private leave() { if (this.onExit) this.onExit(); else this.dispose(); }

  private setMap(id: string) {
    const def = getMap(id);
    if (this.mapDef.id === def.id) return;
    this.mapDef = def; this.world = new World(def);
    this.loadVisuals(def);
  }

  private loadVisuals(def: MapDef) {
    this.hud.setMap(def);
    const token = ++this.mapToken;
    this.map?.dispose(); this.map = null;
    this.hud.loading('جارِ تحميل ' + def.nameAr + '…');
    loadMap(def, this.scene, this.renderer, this.quality).then((m) => {
      if (token !== this.mapToken || this.disposed) { m.dispose(); return; }
      this.map = m; this.hud.loading(null);
      this.renderer.toneMappingExposure = def.theme.exposure;
    }).catch((e) => { console.error(e); this.hud.loading(null); this.hud.status('تعذر تحميل الخريطة'); });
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
    if (this.disposed) return;
    switch (m.t) {
      case 'welcome':
        this.myId = m.id; this.myTeam = m.team;
        if (m.map) this.setMap(m.map);
        if (!this.vm) { this.vm = new Viewmodel(m.team); this.resize(); }
        break;
      case 'map':
        this.setMap(m.id);
        this.hud.event(`الخريطة: <b>${escH(getMap(m.id).nameAr)}</b>`);
        break;
      case 'spawn': {
        Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0, yaw: m.yaw, pitch: 0, h: C.PLAYER_H, onGround: true });
        this.vx = this.vz = 0; this.stance = 0; this.wantCrouch = false; this.slideUntil = 0; this.eyeH = C.EYE_H;
        this.alive = true; this.hp = C.MAX_HP; this.reloadLocalUntil = 0; this.spawnedAt = performance.now();
        this.prim = m.w; this.slot = 0;
        this.mags = [WEAPONS[m.w].mag, WEAPONS[PISTOL].mag]; this.res = [WEAPONS[m.w].reserve, WEAPONS[PISTOL].reserve];
        if (!this.vm) { this.vm = new Viewmodel(this.myTeam); this.resize(); }
        this.vm.setWeapon(m.w, false); this.vm.cancelReload();
        this.hud.dead(null);
        if (!this.paused && !this.ended) this.lock();
        this.plc();
        break;
      }
      case 'corr': Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0 }); this.vx = this.vz = 0; break;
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
      case 'roster': this.onRoster(m.r); break;
      case 'end': this.onEnd(m.sc, m.winner, m.r); break;
      case 'snap': this.onSnap(m); break;
    }
  }

  private onRoster(list: RosterEntry[]) {
    const prev = this.roster; this.roster = new Map();
    for (const r of list) {
      this.roster.set(r.id, r);
      const rm = this.remotes.get(r.id);
      if (rm && rm.name !== r.name) { rm.name = r.name; rm.char.setName(r.name); }
      if (r.id === this.myId) this.myTeam = r.team;
      const old = prev.get(r.id);
      if (this.rosterSeen && r.id !== this.myId && !r.bot && (!old || old.bot)) this.hud.event(`<span class="${r.team ? 'tr' : 'tb'}">${escH(r.name)}</span> انضم`, 'join');
    }
    if (this.rosterSeen) for (const [id, r] of prev) if (!r.bot && id !== this.myId && (!this.roster.has(id) || this.roster.get(id)!.bot)) this.hud.event(`<span class="${r.team ? 'tr' : 'tb'}">${escH(r.name)}</span> غادر`, 'leave');
    if (!this.rosterSeen) {
      this.rosterSeen = true;
      const humans = list.filter((r) => !r.bot).length;
      this.hud.event(`${this.opts.mode === 'bots' ? 'مباراة ضد البوتات' : humans > 1 ? `${humans} لاعبين متصلين` : 'البوتات تملأ المقاعد الفارغة'} • ${escH(this.mapDef.nameAr)}`);
    }
    if (this.hud.boardOpen) this.hud.board(true, [...this.roster.values()], this.myId);
  }

  private onEnd(sc: [number, number], winner: number, r: RosterEntry[]) {
    this.ended = true; this.input.release();
    if (this.paused) this.setPaused(false);
    this.wasLocked = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    this.hud.endScreen(sc, winner, r, this.myId, this.myTeam, this.opts.mode === 'bots' ? 'العب مجددًا' : 'ابقَ للمباراة التالية');
    const mine = r.find((p) => p.id === this.myId);
    const top = [...r].sort((a, b) => b.s - a.s || b.k - a.k)[0];
    if (mine) this.onMatchEnd?.({
      mode: this.opts.mode, map: this.mapDef.id, won: winner === -1 ? null : winner === mine.team,
      kills: mine.k, deaths: mine.d, assists: mine.a, score: mine.s, mvp: !!top && top.id === mine.id && mine.s > 0,
    });
  }

  private onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const sample = m.st - performance.now();
    if (!this.hasOffset) { this.offset = sample; this.hasOffset = true; }
    else if (sample > this.offset) this.offset += (sample - this.offset) * 0.5; else this.offset += (sample - this.offset) * 0.02;
    if (this.phase === 'end' && m.phase !== 'end') { this.hud.endScreen(null); this.ended = false; if (this.alive && !this.paused) this.plc(); }
    this.phase = m.phase;
    this.hud.top(m.sc, m.left, m.phase, this.myTeam);
    const seen = new Set<number>();
    const now = performance.now();
    for (const s of m.p) {
      const id = s[0]; seen.add(id); this.aliveIds.set(id, !!s[7]);
      if (id === this.myId) {
        this.hp = s[6];
        if (this.alive && !s[7] && now - this.spawnedAt > 300) this.onDeath();
        // reconcile ammo when no local action is in flight
        if (now - this.lastShot > 450 && !this.reloadLocalUntil && now > this.switchUntil + 300) {
          const sSlot = s[10] === PISTOL ? 1 : 0;
          if (sSlot === this.slot) { this.mags[this.slot] = s[8]; this.res[this.slot] = s[11]; }
        }
        continue;
      }
      let r = this.remotes.get(id);
      const info = this.roster.get(id);
      if (!r) {
        if (!info) continue; // wait for roster
        const char = new Character(info.team, info.name);
        this.scene.add(char.root);
        r = { char, buf: [], team: info.team, name: info.name, x: s[1], y: s[2], z: s[3], alive: true, lastFire: 0, w: -1, stance: 0 };
        this.remotes.set(id, r);
      }
      if (s[10] !== r.w) { r.w = s[10]; r.char.setWeapon(r.w); }
      r.buf.push({ t: m.st, s });
      if (r.buf.length > 30) r.buf.shift();
    }
    for (const [id, r] of this.remotes) if (!seen.has(id)) { r.char.dispose(); this.remotes.delete(id); this.aliveIds.delete(id); }
    for (const e of m.ev) this.onEvent(e);
    // team pips + pre-match overlay
    const pips: PipInfo[] = [];
    for (const r of this.roster.values()) pips.push({ team: r.team, alive: this.aliveIds.get(r.id) ?? true, me: r.id === this.myId });
    pips.sort((a, b) => +b.me - +a.me);
    this.hud.pips(pips);
    if (m.phase === 'pre') {
      let blue = 0, red = 0; for (const r of this.roster.values()) if (r.team) red++; else blue++;
      this.hud.pre({ left: m.left, blue, red });
    } else this.hud.pre(null);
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
      this.aliveIds.set(e[2] as number, false);
    } else if (e[0] === 'h' && e[1] === this.myId) {
      const a = this.remotes.get(e[2] as number);
      if (a) {
        const dx = a.x - this.me.x, dz = a.z - this.me.z;
        const fwd = -dx * Math.sin(this.me.yaw) - dz * Math.cos(this.me.yaw), rt = dx * Math.cos(this.me.yaw) - dz * Math.sin(this.me.yaw);
        this.hud.damageFrom(Math.atan2(rt, fwd));
      }
      sfx.hurt();
      this.camKick += 0.015; this.camRoll += (Math.random() - 0.5) * 0.03;
    }
  }

  private onDeath() {
    this.alive = false; this.respawnAt = performance.now() + C.RESPAWN_MS;
    this.input.release(); this.reloadLocalUntil = 0; this.stance = 0; this.slideUntil = 0;
    this.wasLocked = false;
    if (!this.input.touch && document.pointerLockElement) document.exitPointerLock?.();
  }

  // ---------------- local player ----------------
  private updateLocal(dt: number, now: number) {
    const inp = this.input, me = this.me;
    const sensK = this.fov / this.baseFov; // aim sensitivity scales with zoom
    this.lastLookX = inp.lookX; this.lastLookY = inp.lookY;
    if (!this.paused) { me.yaw -= inp.lookX * sensK; me.pitch -= inp.lookY * sensK; }
    inp.lookX = inp.lookY = 0;
    me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch));
    const jump = inp.jumpPressed && !this.paused; inp.jumpPressed = false;
    const reload = inp.reloadPressed; inp.reloadPressed = false;
    const swap = inp.swapTo; inp.swapTo = -1;
    const crouchTap = inp.crouchPressed; inp.crouchPressed = false;
    if (!this.alive) { this.adsT = Math.max(0, this.adsT - dt * 6); this.runT = 0; return 0; }
    const w = this.w;
    const wantAds = inp.aiming() && !this.reloadLocalUntil && now > this.switchUntil && !this.paused;
    this.adsT = THREE.MathUtils.clamp(this.adsT + (wantAds ? 1 : -1) * dt * 1000 / w.adsMs, 0, 1);
    let [sx, fy, run] = this.paused ? [0, 0, false] as [number, number, boolean] : inp.axes();
    const l = Math.hypot(sx, fy); if (l > 1) { sx /= l; fy /= l; }
    const hSpeed = Math.hypot(this.vx, this.vz);
    const sliding = now < this.slideUntil;

    // --- stance: crouch toggle / slide from sprint ---
    if (crouchTap) {
      if (!sliding && this.runT > 0.6 && hSpeed > C.WALK_SPEED * 1.05 && me.onGround && now > this.slideCdUntil) {
        this.slideUntil = now + SLIDE_MS; this.slideCdUntil = now + SLIDE_MS + SLIDE_CD;
        this.slideDirX = this.vx / hSpeed; this.slideDirZ = this.vz / hSpeed; this.slideV = Math.max(hSpeed, C.RUN_SPEED) * SLIDE_BOOST;
        this.wantCrouch = true; sfx.slide(this.world.surfaceAt(me.x, me.y, me.z));
      } else { this.wantCrouch = !this.wantCrouch; sfx.stanceTick(); }
    }
    if (run && fy > 0.3 && this.wantCrouch && !sliding) this.wantCrouch = false; // sprint stands you up
    if (jump && this.wantCrouch && !sliding) this.wantCrouch = false;
    const canStand = !this.world.collidesAt(me.x, me.y + 0.02, me.z, C.PLAYER_R - 0.02, C.PLAYER_H);
    const crouched = this.wantCrouch || (this.stance > 0 && !canStand);
    const slidingNow = now < this.slideUntil;
    this.stance = slidingNow ? 2 : crouched ? 1 : 0;
    me.h = this.stance ? C.CROUCH_H : C.PLAYER_H;

    // --- target velocity ---
    const sprint = !crouched && run && fy > 0.3 && this.adsT < 0.3 && !inp.fire && !this.reloadLocalUntil;
    this.runT = THREE.MathUtils.clamp(this.runT + ((sprint && me.onGround && hSpeed > C.WALK_SPEED * 0.8) ? 1 : -1) * dt * 5, 0, 1);
    const speed = (sprint ? C.RUN_SPEED : crouched ? CROUCH_SPEED : C.WALK_SPEED) * w.speed * (1 - this.adsT * 0.35);
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    let tx = (-sin * fy + cos * sx) * speed, tz = (-cos * fy - sin * sx) * speed;
    if (slidingNow) {
      // slide: momentum along entry direction, decays with friction, slight steering
      const k = 1 - (this.slideUntil - now) / SLIDE_MS;
      const v = THREE.MathUtils.lerp(this.slideV, CROUCH_SPEED, k * k);
      const st = dt * 1.0;
      const dx = this.slideDirX + (tx / (speed || 1)) * st, dz = this.slideDirZ + (tz / (speed || 1)) * st;
      const dl = Math.hypot(dx, dz) || 1; this.slideDirX = dx / dl; this.slideDirZ = dz / dl;
      this.vx = this.slideDirX * v; this.vz = this.slideDirZ * v;
      if (jump) { this.slideUntil = 0; this.wantCrouch = false; } // slide-jump keeps momentum
    } else {
      const has = l > 0.05;
      const a = me.onGround ? (has ? ACCEL_GROUND : DECEL_GROUND) : ACCEL_AIR;
      if (!me.onGround && !has) { tx = this.vx; tz = this.vz; } // keep momentum in the air
      const dvx = tx - this.vx, dvz = tz - this.vz, dl = Math.hypot(dvx, dvz), mx = a * dt;
      if (dl <= mx) { this.vx = tx; this.vz = tz; } else { this.vx += (dvx / dl) * mx; this.vz += (dvz / dl) * mx; }
    }

    // --- integrate (fixed sub-steps) ---
    const wasGround = me.onGround, x0 = me.x, z0 = me.z;
    let t = dt, first = true;
    const doJump = jump && me.onGround && this.stance !== 1;
    while (t > 0) { const s = Math.min(t, 1 / 60); this.world.moveBody(me, this.vx, this.vz, s, doJump && first); first = false; if (!me.onGround) this.airMinVy = Math.min(this.airMinVy, me.vy); t -= s; }
    const realV = Math.hypot(me.x - x0, me.z - z0) / Math.max(dt, 1e-4);
    // blocked by a wall: bleed velocity so we don't keep pushing into it
    if (me.onGround && realV < Math.hypot(this.vx, this.vz) * 0.5) { this.vx *= 0.6; this.vz *= 0.6; if (slidingNow) this.slideUntil = 0; }
    if (doJump) sfx.step(this.world.surfaceAt(x0, me.y, z0), 0.07);
    // --- landing ---
    if (!wasGround && me.onGround) {
      const impact = -this.airMinVy;
      if (impact > 2.5) {
        const k = Math.min(1, (impact - 2.5) / 9);
        this.landV -= 0.9 + k * 2.2;
        sfx.land(this.world.surfaceAt(me.x, me.y, me.z), k);
        this.vx *= 1 - k * 0.35; this.vz *= 1 - k * 0.35;
      }
    }
    if (me.onGround) this.airMinVy = 0;
    // --- footsteps by distance walked, per surface ---
    const moved = Math.hypot(me.x - x0, me.z - z0);
    if (me.onGround && !slidingNow && moved > 0.001) {
      this.stepDist += moved;
      const stride = this.runT > 0.5 ? 2.3 : crouched ? 1.25 : 1.75;
      if (this.stepDist >= stride) {
        this.stepDist = 0;
        sfx.step(this.world.surfaceAt(me.x, me.y, me.z), crouched ? 0.025 : this.runT > 0.5 ? 0.075 : 0.05);
      }
    }

    // --- weapons ---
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
    const ready = this.runT < 0.35 && !slidingNow; // sprint-to-fire delay
    if (inp.fire && ready && !this.paused && this.phase === 'play' && now > this.switchUntil && now - this.lastShot >= cw.fireMs && (cw.auto || this.triggerReady)) {
      this.triggerReady = false;
      if (this.reloadLocalUntil) { /* busy reloading */ }
      else if (this.mags[this.slot] > 0) this.shoot(realV, now);
      else if (this.res[this.slot] > 0) this.startReload();
      else { sfx.dry(); if (this.slot === 0) this.switchSlot(1, now); }
    }
    return Math.min(realV, C.RUN_SPEED * 1.3) / C.RUN_SPEED;
  }

  private switchSlot(target: number, now: number) {
    this.slot = target; this.reloadLocalUntil = 0; this.switchUntil = now + SWITCH_MS;
    this.vm?.setWeapon(this.wIdx, true); sfx.swap();
    this.net.send({ t: 'sw', s: target });
  }

  private startReload() {
    const w = this.w;
    if (this.reloadLocalUntil || this.mags[this.slot] >= w.mag || this.res[this.slot] <= 0 || !this.alive) return;
    this.reloadStart = performance.now();
    this.reloadLocalUntil = this.reloadStart + w.reloadMs; this.vm?.reload(w.reloadMs); sfx.reload(w.reloadMs); this.net.send({ t: 'r' });
  }

  private spread(moving: number) {
    const w = this.w;
    const crouchK = this.stance === 1 ? 0.75 : 1;
    return (THREE.MathUtils.lerp(w.hip, w.ads, this.adsT) + w.move * Math.min(1, moving / C.WALK_SPEED) + (this.me.onGround ? 0 : 0.04)) * crouchK;
  }

  private shoot(moving: number, now: number) {
    const w = this.w;
    this.lastShot = now; this.mags[this.slot]--;
    const sp = this.spread(moving);
    const dirs: number[] = [];
    const ox = this.me.x, oy = this.me.y + (this.stance ? C.CROUCH_EYE : C.EYE_H), oz = this.me.z;
    const mz = this.v.set(this.adsT > 0.5 ? 0 : 0.17, this.adsT > 0.5 ? -0.05 : -0.15, -0.8).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    for (let k = 0; k < w.pellets; k++) {
      const r = Math.sqrt(Math.random()) * sp, a = Math.random() * Math.PI * 2; // uniform disc
      const d = dirFromAngles(this.me.yaw + Math.cos(a) * r, this.me.pitch + Math.sin(a) * r);
      dirs.push(+d[0].toFixed(4), +d[1].toFixed(4), +d[2].toFixed(4));
      let tt = this.world.raycast(ox, oy, oz, d[0], d[1], d[2], C.RANGE), flesh = false;
      for (const rm of this.remotes.values()) {
        if (!rm.alive || rm.team === this.myTeam) continue;
        const h = rayPlayer(ox, oy, oz, d[0], d[1], d[2], rm.x, rm.y, rm.z, rm.stance > 0);
        if (h && h.t < tt) { tt = h.t; flesh = true; }
      }
      const end = this.v2.set(ox + d[0] * tt, oy + d[1] * tt, oz + d[2] * tt);
      if (k < 3) this.fx.tracer(mz, end);
      this.fx.impact(end, flesh);
    }
    this.net.send({ t: 's', d: dirs, rt: this.serverNow() - C.INTERP_MS });
    this.vm?.fire(this.wIdx);
    sfx.shot(w.id as any);
    const ads = (1 - this.adsT * 0.45) * (this.stance === 1 ? 0.8 : 1);
    this.me.pitch += w.recoil * ads; this.me.yaw += (Math.random() - 0.5) * w.recoil * 0.6 * ads;
    this.camKick += w.recoil * 1.2; this.camRoll += (Math.random() - 0.5) * w.recoil * 1.2;
    if (this.mags[this.slot] === 0) setTimeout(() => !this.disposed && this.startReload(), 180);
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
      r.x = x; r.y = y; r.z = z; r.alive = alive; r.stance = s[12] ?? 0;
      if (alive || r.char.deadT < 0) { r.char.root.position.set(x, y, z); r.char.root.rotation.y = yaw; }
      r.char.update(dt, Math.min(spd, 9), pitch, alive, r.stance);
      if (alive && checkTags) {
        const ox = this.camera.position.x, oy = this.camera.position.y, oz = this.camera.position.z;
        const dx = x - ox, dy = y + 2 - oy, dz = z - oz, d = Math.hypot(dx, dy, dz);
        let vis = d > 3.5 && r.team === this.myTeam; // tags of very close soldiers would cover the screen
        if (!vis && d > 3.5) vis = d < 40 && this.world.raycast(ox, oy, oz, dx / d, dy / d, dz / d, d) >= d - 0.2;
        r.char.tag.visible = vis;
      }
    }
  }

  // ---------------- main loop ----------------
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const moving = this.updateLocal(dt, now);
    this.updateRemotes(dt);
    this.fx.update(dt);
    this.map?.update?.(dt, this.camera);

    // ---- camera: smooth eye height, landing spring, gentle bob, recoil ----
    const w = this.w, me = this.me;
    const eyeTarget = this.stance === 2 ? C.CROUCH_EYE - 0.12 : this.stance === 1 ? C.CROUCH_EYE : C.EYE_H;
    this.eyeH += (eyeTarget - this.eyeH) * Math.min(1, dt * 12);
    this.crouchT += ((this.stance === 1 ? 1 : 0) - this.crouchT) * Math.min(1, dt * 10);
    this.slideT += ((this.stance === 2 ? 1 : 0) - this.slideT) * Math.min(1, dt * 10);
    // critically damped spring for the landing dip (no harsh shake)
    const kS = 120, dS = 2 * Math.sqrt(kS);
    this.landV += (-kS * this.landY - dS * this.landV) * dt; this.landY += this.landV * dt;
    this.landY = Math.max(-0.25, Math.min(0.05, this.landY));
    const targetFov = THREE.MathUtils.lerp(this.baseFov, w.adsFov * this.baseFov / 75, this.adsT) + this.runT * 5 + this.slideT * 6;
    this.fov += (targetFov - this.fov) * Math.min(1, dt * 14);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
    this.camKick *= Math.max(0, 1 - dt * 12); this.camRoll *= Math.max(0, 1 - dt * 9);
    if (this.alive) {
      const grounded = me.onGround && this.stance !== 2;
      this.bobT += dt * (this.runT > 0.5 ? 12.5 : this.stance ? 7 : 9.5) * (moving > 0.05 && grounded ? 1 : 0);
      const bobAmp = Math.min(1, moving * 1.4) * (1 - this.adsT * 0.85) * (0.010 + this.runT * 0.016);
      const bob = Math.sin(this.bobT) ** 2; // smooth, no sharp bounce
      this.camera.position.set(me.x, me.y + this.eyeH + bob * bobAmp + this.landY, me.z);
      const roll = Math.sin(this.bobT) * bobAmp * 0.35 + this.camRoll - this.slideT * 0.045;
      this.camera.rotation.set(me.pitch + this.camKick + this.landY * 0.25, me.yaw, roll, 'YXZ');
    } else {
      this.camera.position.y += dt * 0.8;
      this.camera.rotation.x = Math.max(-1.2, this.camera.rotation.x - dt);
      const left = Math.max(0, Math.ceil((this.respawnAt - now) / 1000));
      this.hud.dead(this.phase === 'play' && this.myId && this.respawnAt ? `قُتلت${this.killer ? ' بواسطة <b>' + escH(this.killer) + '</b>' : ''}<br>العودة خلال ${left}` : '');
    }
    if (now - this.lastSend >= 50) {
      this.lastSend = now;
      this.net.send({ t: 'i', x: +me.x.toFixed(3), y: +me.y.toFixed(3), z: +me.z.toFixed(3), yaw: +me.yaw.toFixed(4), pitch: +me.pitch.toFixed(4), c: this.stance });
    }
    if (now - this.lastPing > 2000) { this.lastPing = now; this.net.send({ t: 'ping', c: now }); }

    // ---- HUD ----
    const rf = this.reloadLocalUntil ? Math.min(1, (now - this.reloadStart) / Math.max(1, this.reloadLocalUntil - this.reloadStart)) : -1;
    this.hud.vitals(this.hp, rf, this.slot, this.prim, PISTOL, this.mags, this.res);
    this.hud.stance(this.stance); this.hud.adsBtn(this.input.adsToggle);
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
      this.hud.minimap(me, dots);
    }

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.vm) {
      this.vm.update(dt, {
        move: Math.min(1, moving * 1.4), run: this.runT, ads: this.adsT, air: !me.onGround, lookX: this.lastLookX, lookY: this.lastLookY,
        visible: this.alive && this.phase !== 'end', crouch: this.crouchT, slide: this.slideT, land: Math.min(1, Math.max(0, -this.landY * 5)),
      });
      this.renderer.clearDepth();
      this.renderer.render(this.vm.scene, this.vm.camera);
    }
    this.perf(dt, now);
  };

  private perf(dt: number, now: number) {
    this.fpsAcc += dt; this.fpsN++;
    if (now - this.fpsT > 1000) {
      const fps = Math.round(this.fpsN / this.fpsAcc);
      const ql = { low: 'Low', medium: 'Med', high: 'High' }[this.quality];
      this.hud.info(`${fps} FPS • ${this.opts.mode === 'bots' ? 'محلي' : this.net.ping + 'ms'} • ${ql}`);
      if (this.autoQ && !this.autoChecked && this.map && now - this.startedAt > 6000) {
        this.autoChecked = true;
        if (fps < 45 && this.quality !== 'low') { this.quality = 'low'; this.applyQuality(); this.resize(); }
      }
      this.fpsAcc = 0; this.fpsN = 0; this.fpsT = now;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.net.close(); this.input.dispose(); this.hud.dispose();
    removeEventListener('resize', this.resize);
    removeEventListener('keydown', this.onKey);
    document.removeEventListener('pointerlockchange', this.plc);
    if (document.pointerLockElement) document.exitPointerLock?.();
    for (const r of this.remotes.values()) r.char.dispose();
    this.remotes.clear();
    this.map?.dispose(); this.map = null;
    if (this.vm) { disposeDeep(this.vm.scene); this.vm = null; }
    disposeDeep(this.scene);
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }
}
