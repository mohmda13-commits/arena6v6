// ARENA — LAST SURVIVOR in-match client. One App = one room connection, kept across matches:
// lobby (map fly-over + waiting room) -> start freeze -> play (client-predicted movement; shots, pickups and heals
// validated by the server) -> elimination -> spectator -> LAST SURVIVOR results -> back to the lobby.
import * as THREE from 'three';
import * as C from '../../shared/constants';
import { World, rayPlayer, dirFromAngles, type Body } from '../../shared/physics';
import { getMap, type MapDef } from '../../shared/maps';
import { WEAPONS, SWITCH_MS } from '../../shared/weapons';
import {
  BR, HEALS, ARMOR, AMMO, K_WEAPON, K_AMMO, K_HEAL, K_ARMOR, F_ALIVE, F_DC, ZONE_PHASES,
  zoneCircle, outside, type Inv, type Item, type ZoneState, type ItemTuple, type Circle,
} from '../../shared/br';
import type { S2C, PState, RoomState } from '../../shared/protocol';
import type { AppOptions, GameHandle, MatchResult, Settings, Quality } from './game-api';
import { loadMap, type LoadedMap } from './maps';
import { disposeDeep } from './maps/kit';
import { Character } from './characters';
import { Viewmodel } from './weapon';
import { Effects } from './effects';
import { Input } from './input';
import { Net, type NetState } from './net';
import { Hud, type EndView, type ElimView } from './hud';
import { Loot } from './loot';
import { ZoneWall } from './zone';
import { sfx } from './audio';
import { tr, lang } from './i18n';
import { profile } from './profile';

type Kind = 'ar' | 'smg' | 'sniper' | 'shotgun' | 'pistol';
type Phase = RoomState | 'connecting';
export type View = 'lobby' | 'play' | 'dead' | 'spec' | 'end';
interface Remote {
  id: number; name: string; outfit: number; char: Character; buf: { t: number; s: PState }[];
  x: number; y: number; z: number; yaw: number; pitch: number; alive: boolean; dead: boolean; dc: boolean;
  w: number; stance: number; lastFire: number; stepD: number; seen: boolean;
}
interface Actions { jump: boolean; reload: boolean; crouch: boolean; pick: boolean; heal: number; swap: number; bag: boolean; map: boolean; spec: number; pause: boolean }

// movement tuning (m/s, m/s²)
const ACCEL_GROUND = 42, DECEL_GROUND = 34, ACCEL_AIR = 9;
const CROUCH_SPEED = C.WALK_SPEED * 0.55;
const SLIDE_MS = 760, SLIDE_BOOST = 1.22, SLIDE_CD = 900;
const HEAL_SLOW = 0.55;
const AUTO_PICK_R = 1.3;
const QUALITY_ORDER: Quality[] = ['low', 'medium', 'high', 'ultra'];
const MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const clamp = THREE.MathUtils.clamp;

/** starting quality for 'auto': conservative on phones, the frame-rate monitor steps down further if needed */
export function autoQuality(): Quality {
  const cores = navigator.hardwareConcurrency || 4, mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
  if (MOBILE) return cores >= 6 && mem >= 4 ? 'medium' : 'low';
  return cores >= 8 && mem >= 8 ? 'high' : 'medium';
}

export class App implements GameHandle {
  onExit: (() => void) | null = null;
  onMatchEnd: ((r: MatchResult) => void) | null = null;
  onReject: ((reason: 'started' | 'full', left: number) => void) | null = null;

  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, 1, 0.05, 600);
  hud: Hud; input: Input; net: Net; fx: Effects; loot: Loot; zoneWall: ZoneWall;
  world: World; mapDef: MapDef;
  vm: Viewmodel | null = null; private vmOutfit = -1; private selfChar: Character | null = null;
  map: LoadedMap | null = null; private mapToken = 0;

  // ---- room / match (server-driven)
  myId = 0; pub = false; phase: Phase = 'connecting'; view: View = 'lobby';
  goAt = 0; matchN = 0; inMatch = false; alive = false; aliveN = 0; myKills = 0; myDmg = 0; hp = 100; ap = 0;
  inv: Inv | null = null; zone: ZoneState | null = null;
  roster = new Map<number, { name: string; outfit: number }>();
  remotes = new Map<number, Remote>();
  specId = 0; private specInfo = new Map<number, [number, number]>(); private specSwitchAt = 0; private killerId = 0;
  private elimV: ElimView | null = null; private endV: EndView | null = null; private endAt = 0; private recorded = false; private againSent = false;

  // ---- local player (predicted)
  me: Body & { yaw: number; pitch: number } = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0, h: C.PLAYER_H };
  private vx = 0; private vz = 0; stance = 0; private wantCrouch = false;
  private slideUntil = 0; private slideCdUntil = 0; private slideDirX = 0; private slideDirZ = 0; private slideV = 0;
  private eyeH = C.EYE_H; private landY = 0; private landV = 0; private airMinVy = 0; private stepDist = 0;
  // weapons + items (predicted, reconciled with 'inv')
  cur = 0; mags: [number, number] = [0, 0]; res = [0, 0, 0, 0];
  private reloadUntil = 0; private reloadStart = 0; private reloadEndT = 0; private lastShot = 0; private switchUntil = 0; private swSent = 0; private triggerReady = true;
  useKind = -1; private useEnd = 0; private useSent = 0;
  private pkT = new Map<number, number>(); private pkLast = 0; private manualPk = 0; private nearBuf: Item[] = []; private target: Item | null = null;

  // ---- camera feel
  private adsT = 0; private runT = 0; private crouchT = 0; private slideT = 0; private camKick = 0; private camRoll = 0; private bobT = 0;
  private fov = 75; private baseFov = 75; private lastLookX = 0; private lastLookY = 0; private orbitT = Math.random() * 6; private deadT = 0;

  // ---- net + timers
  private lastSend = 0; private sent = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, c: 0 };
  private zoneTickT = 0; private zoneShrinkAnn = false; private lastBeep = -1; private goShownUntil = 0; private bigmapT = 0;

  // ---- loop / perf
  paused = false; private disposed = false; private exiting = false; private wasLocked = false; private leaveArmed = 0;
  private raf = 0; private last = performance.now(); private capAcc = 0; private capPrev = performance.now(); private minIv = 16.7;
  fps = 0; private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private slowSince = 0; private fastSince = 0; private autoDowns = 0; private qT = performance.now();
  quality: Quality; settings: Settings; private pixelBase = 1; dynScale = 1;
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement, private opts: AppOptions) {
    this.settings = { ...opts.settings };
    this.quality = this.settings.quality === 'auto' ? autoQuality() : this.settings.quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance', stencil: false });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false; // counted per frame (world + viewmodel passes), reset in render()
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.hud = new Hud();
    this.input = new Input(canvas, this.hud.root);
    this.mapDef = getMap('sarab');
    this.world = new World(this.mapDef);
    this.hud.setMap(this.mapDef);
    this.fx = new Effects(this.scene);
    this.loot = new Loot(this.scene, this.quality);
    this.zoneWall = new ZoneWall(this.scene, this.quality === 'low' ? 64 : 96);
    this.scene.add(this.camera);
    this.applyQuality();
    this.loadVisuals();
    addEventListener('resize', this.resize);
    this.resize();
    this.applySettings(this.settings);
    this.camera.position.set(0, 30, this.mapDef.half * 0.7);

    this.net = new Net(opts.room, opts.name);
    this.net.onMsg = (m) => this.onMsg(m);
    this.net.onState = (s) => this.onNetState(s);
    if (this.net.state === 'connecting') this.onNetState('connecting');
    this.bindHud();
    this.setView('lobby');
    addEventListener('keydown', this.onKey);
    document.addEventListener('pointerlockchange', this.plc);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ================================================================ settings / quality
  applySettings(s: Settings) {
    this.settings = { ...s };
    this.baseFov = clamp(s.fov || 75, 60, 105);
    this.input.sens = 0.0022 * s.sens; this.input.touchSens = s.touchSens; this.input.invertY = s.invertY;
    sfx.setVolume(s.volume);
    const q = s.quality === 'auto' ? (this.autoDowns ? this.quality : autoQuality()) : s.quality;
    if (q !== this.quality) {
      this.quality = q; this.autoDowns = 0;
      this.applyQuality(); this.resize(); this.loadVisuals();
    }
    if (this.paused) this.hud.pause(true, '', this.settings);
  }

  private applyQuality() {
    const q = this.quality, dpr = devicePixelRatio || 1;
    this.pixelBase = Math.min(dpr, q === 'low' ? 1 : q === 'medium' ? 1.5 : q === 'high' ? 2 : 2.5);
    this.dynScale = 1;
    this.renderer.setPixelRatio(this.pixelBase);
    this.renderer.shadowMap.enabled = q !== 'low';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.needsUpdate = true;
    this.fx.ambient(q !== 'low');
    sfx.setSpatialQuality(q === 'high' || q === 'ultra');
  }
  private applyPixelRatio() { this.renderer.setPixelRatio(Math.max(0.5, this.pixelBase * this.dynScale)); this.resize(); }

  private loadVisuals() {
    const token = ++this.mapToken;
    this.map?.dispose(); this.map = null;
    this.hud.loading(tr('جارٍ تحميل بلدة سراب…', 'Loading Sarab…'));
    loadMap(this.mapDef, this.scene, this.renderer, this.quality).then((m) => {
      if (token !== this.mapToken || this.disposed) { m.dispose(); return; }
      this.map = m; this.hud.loading(null);
      this.renderer.toneMappingExposure = this.mapDef.theme.exposure;
      this.renderer.shadowMap.needsUpdate = true;
    }).catch((e) => {
      console.error(e);
      if (token === this.mapToken && !this.disposed) { this.hud.loading(null); this.hud.msg(tr('تعذر تحميل رسومات الخريطة', 'Could not load the map visuals'), 'bad', 5000); }
    });
  }

  private resize = () => {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.vm?.resize(w / h);
  };

  // ================================================================ HUD wiring, pause, pointer lock
  private bindHud() {
    const h = this.hud;
    h.onSlot = (s) => this.switchSlot(s);
    h.onHeal = (k) => this.heal(k);
    h.onPause = (open) => this.setPaused(open);
    h.onLeave = () => this.leaveClicked();
    h.onStart = () => this.net.send({ t: 'go' });
    h.onAgain = () => { if (this.againSent) return; this.againSent = true; this.net.send({ t: 'again' }); h.endReady(); };
    h.onMenu = () => this.exit(true);
    h.onSpectate = () => this.startSpectate();
    h.onSpecDir = (d) => this.specDir(d);
    h.onBag = (open) => this.toggleBag(open);
    h.onMap = (open) => this.toggleMap(open);
    h.onRetry = () => this.net.reconnect();
    h.onSetting = (patch) => { profile.setSettings(patch); this.applySettings({ ...this.settings, ...patch }); };
  }

  private canPlay() { return this.view === 'play' && this.alive && (this.phase === 'play' || this.phase === 'start'); }
  private wantsLock() { return !this.input.touch && this.canPlay() && !this.paused; }
  private lock() { if (!this.wantsLock() || document.pointerLockElement === this.canvas) return; try { (this.canvas.requestPointerLock() as unknown as Promise<void>)?.catch?.(() => {}); } catch { /* sandboxed */ } }
  private unlock() { if (document.pointerLockElement) document.exitPointerLock?.(); }
  private plc = () => {
    const locked = document.pointerLockElement === this.canvas;
    // Esc released the pointer while playing -> open the menu (the match keeps running)
    if (!locked && this.wasLocked && this.wantsLock()) this.setPaused(true);
    this.wasLocked = locked;
    this.hud.clickTo(!locked && this.wantsLock());
  };
  private onKey = (e: KeyboardEvent) => {
    if (e.code !== 'Escape' || e.repeat) return;
    if (this.hud.mapOpen) this.toggleMap(false); else if (this.hud.bagOpen) this.toggleBag(false); else if (this.paused) this.setPaused(false);
  };

  private setPaused(open: boolean) {
    if (this.disposed) return;
    if (open && this.view === 'lobby') return;
    this.paused = open; this.leaveArmed = 0;
    this.hud.pause(open, open ? tr('المباراة مستمرة أثناء فتح القائمة.', 'The match keeps running while this menu is open.') : '', this.settings);
    this.input.release();
    this.syncInput();
    if (open) { this.wasLocked = false; this.unlock(); } else this.lock();
    this.plc();
  }
  private syncInput() { this.input.enabled = this.canPlay() && !this.paused; }

  private leaveClicked() {
    const now = performance.now();
    if (this.alive && this.inMatch && (this.phase === 'play' || this.phase === 'start') && now - this.leaveArmed > 4000) {
      this.leaveArmed = now;
      this.hud.pause(true, tr('اضغط «مغادرة المباراة» مرة أخرى للتأكيد — ستُقصى ولن تتمكن من العودة.', 'Press «Leave match» again to confirm — you will be eliminated and cannot return.'), this.settings);
      return;
    }
    this.exit(true);
  }

  private setView(v: View) {
    this.view = v; this.hud.mode(v);
    if (v !== 'play') {
      this.input.release(); this.unlock();
      if (this.paused) { this.paused = false; this.hud.pause(false); }
      this.hud.bag(false, null); this.hud.pick(null); this.hud.scope(false);
      if (this.target) { this.target = null; this.loot.select(null); }
    }
    if (v === 'lobby' && this.hud.mapOpen) this.toggleMap(false);
    this.syncInput();
    this.plc();
  }

  private toggleBag(open: boolean) { if (open && (this.view !== 'play' || !this.inv)) return; this.hud.bag(open, this.inv); }
  private toggleMap(open: boolean) {
    if (open && this.view === 'lobby') return;
    this.bigmapT = 0;
    const f = this.focus(), z = this.zone, sn = this.net ? this.net.serverNow() : 0;
    this.hud.bigmap(open, f, z ? zoneCircle(z, sn) : null, z && sn < z.t1 ? z.b : null, this.zoneText(sn));
  }

  private exit(leave: boolean) {
    if (this.exiting) return;
    this.exiting = true;
    if (leave) this.net.leave(); else this.net.close();
    if (this.onExit) this.onExit(); else this.dispose();
  }

  // ================================================================ network
  private onNetState(s: NetState) {
    if (this.disposed) return;
    if (s === 'open') this.hud.banner(null);
    else if (s === 'connecting') this.hud.banner(tr('جارٍ الاتصال بالسيرفر…', 'Connecting to the server…'));
    else if (s === 'reconnecting') {
      const secs = Math.round(BR.RECONNECT_MS / 1000), playing = this.inMatch && this.alive && (this.phase === 'start' || this.phase === 'play');
      this.hud.banner(playing
        ? tr(`انقطع الاتصال — جارٍ إعادة الاتصال… جسدك يبقى في المباراة ${secs} ثانية`, `Connection lost — reconnecting… your body stays in the match for ${secs} s`)
        : tr('انقطع الاتصال — جارٍ إعادة الاتصال…', 'Connection lost — reconnecting…'));
    }
    else if (s === 'lost') this.hud.banner(tr('تعذر الوصول إلى السيرفر. تحقق من الإنترنت ثم أعد المحاولة.', 'Cannot reach the server. Check your connection and retry.'), true);
  }

  private onMsg(m: S2C) {
    if (this.disposed) return;
    switch (m.t) {
      case 'welcome':
        this.myId = m.id; this.pub = m.pub; this.phase = m.st;
        if (m.st === 'lobby' || m.st === 'countdown') this.resetMatch();
        break;
      case 'reject':
        if (this.onReject) { this.exiting = true; this.onReject(m.reason, m.left); } else this.exit(false);
        break;
      case 'lobby': this.onLobby(m); break;
      case 'start': this.onStart(m); break;
      case 'snap': this.onSnap(m); break;
      case 'inv': this.applyInv(m.inv); break;
      case 'loot': this.loot.set(m.it); break;
      case 'zone': this.onZone(m); break;
      case 'corr':
        Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0 }); this.vx = this.vz = 0;
        Object.assign(this.sent, { x: m.x, y: m.y, z: m.z });
        break;
      case 'hit':
        this.myDmg += m.dmg;
        this.hud.hitMarker(m.head, m.kill, m.ab > 0);
        this.hud.dmgNum(innerWidth / 2 + 26 + Math.random() * 26, innerHeight / 2 - 22 - Math.random() * 26, m.dmg, m.head, m.ab >= m.dmg);
        if (m.brk) { sfx.armorBreak(); this.hud.msg(tr('حطّمت درع الخصم!', 'Armor broken!'), 'warn', 1100); }
        else if (!m.kill) { if (m.ab > 0) sfx.armorHit(); else sfx.hit(m.head); }
        break;
      case 'dmg': {
        const me = this.me, dx = m.x - me.x, dz = m.z - me.z;
        const fwd = -dx * Math.sin(me.yaw) - dz * Math.cos(me.yaw), rt = dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw);
        this.hud.damageFrom(Math.atan2(rt, fwd));
        sfx.hurt();
        this.camKick += 0.012; this.camRoll += (Math.random() - 0.5) * 0.03;
        break;
      }
      case 'elim': this.onElim(m); break;
      case 'end': this.onEnd(m); break;
      case 'note': this.onNote(m.k); break;
    }
  }

  private onLobby(m: Extract<S2C, { t: 'lobby' }>) {
    if (this.phase === 'start' || this.phase === 'play' || this.phase === 'end') this.resetMatch();
    this.phase = m.st;
    if (this.view !== 'lobby') this.setView('lobby');
    this.hud.lobby({ room: this.net.room, pub: this.pub, st: m.st, left: m.left, host: m.host, me: this.myId, pl: m.pl, min: m.min, max: m.max, link: this.inviteLink() });
    if (m.st === 'countdown') {
      if (m.left <= 5 && m.left !== this.lastBeep) { this.lastBeep = m.left; sfx.beep(false); }
    } else this.lastBeep = -1;
  }
  private inviteLink() { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('room', this.net.room); return u.toString(); }

  private onStart(m: Extract<S2C, { t: 'start' }>) {
    this.resetMatch();
    this.goAt = m.go; this.matchN = m.n; this.aliveN = m.n;
    for (const [id, name, outfit] of m.pl) { this.roster.set(id, { name, outfit }); if (id !== this.myId) this.addRemote(id, name, outfit); }
    this.inMatch = this.roster.has(this.myId);
    const outfit = this.roster.get(this.myId)?.outfit ?? 0;
    if (!this.vm || this.vmOutfit !== outfit) {
      if (this.vm) disposeDeep(this.vm.scene);
      this.vm = new Viewmodel(outfit); this.vmOutfit = outfit; this.resize();
    }
    this.selfChar = new Character(outfit, this.opts.name); this.selfChar.root.visible = false; this.scene.add(this.selfChar.root);
    Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0, onGround: true, yaw: m.yaw, pitch: 0, h: C.PLAYER_H });
    this.vx = this.vz = 0; this.stance = 0; this.wantCrouch = false; this.slideUntil = 0; this.eyeH = C.EYE_H; this.landY = this.landV = 0; this.airMinVy = 0;
    this.adsT = this.runT = 0;
    Object.assign(this.sent, { x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, c: 0 });
    this.alive = this.inMatch;
    this.phase = this.net.serverNow() < m.go - 50 ? 'start' : 'play';
    this.camera.position.set(m.x, m.y + C.EYE_H, m.z); this.camera.rotation.set(0, m.yaw, 0, 'YXZ');
    this.hud.lobby(null);
    this.setView(this.inMatch ? 'play' : 'spec');
    this.lock();
    if (this.phase === 'start') this.hud.event(tr(`${m.n} لاعبين في المباراة — حياة واحدة فقط`, `${m.n} players in the match — one life only`));
  }

  private onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const now = performance.now();
    if (m.ph !== this.phase && (m.ph === 'play' || m.ph === 'start')) {
      if (m.ph === 'play' && this.phase === 'start') { this.goShownUntil = now + 1000; sfx.beep(true); }
      this.phase = m.ph;
    }
    this.aliveN = m.al;
    this.hp = m.y[0]; this.ap = m.y[1];
    if (m.sp) { this.specInfo.clear(); for (const [id, hp, ap] of m.sp) this.specInfo.set(id, [hp, ap]); }
    for (const s of m.p) {
      const id = s[0];
      if (id === this.myId) continue;
      const r = this.remotes.get(id); if (!r) continue;
      r.buf.push({ t: m.st, s }); if (r.buf.length > 30) r.buf.shift();
      if (s[7] >= 0 && s[7] !== r.w) { r.w = s[7]; r.char.setWeapon(r.w); }
      const dc = !!(s[6] & F_DC);
      if (dc !== r.dc) {
        r.dc = dc;
        if (s[6] & F_ALIVE) this.hud.event(dc ? tr(`${r.name} انقطع اتصاله`, `${r.name} disconnected`) : tr(`${r.name} عاد إلى المباراة`, `${r.name} reconnected`), dc ? 'leave' : 'join');
      }
    }
    for (const e of m.ev) this.onEvent(e, now);
  }

  private nameOf(id: number) { return id === this.myId ? this.opts.name : this.roster.get(id)?.name ?? '?'; }

  private onEvent(e: (string | number)[], now: number) {
    switch (e[0]) {
      case 'f': {
        const shooter = e[1] as number;
        if (shooter === this.myId) return; // predicted locally
        const r = this.remotes.get(shooter);
        const a = this.v.set(e[2] as number, e[3] as number, e[4] as number), b = this.v2.set(e[5] as number, e[6] as number, e[7] as number);
        if (r && r.char.root.visible) {
          r.char.root.updateMatrixWorld(true); r.char.muzzle.getWorldPosition(a); this.fx.muzzle(a);
          if (now - r.lastFire > 40) { // one sound per trigger pull (shotgun pellets share it)
            const cp = this.camera.position, dist = Math.hypot(a.x - cp.x, a.y - cp.y, a.z - cp.z);
            sfx.shotAt(((WEAPONS[e[9] as number] ?? WEAPONS[0]).id) as Kind, a.x, a.y, a.z, dist);
          }
          r.lastFire = now;
        }
        this.fx.tracer(a, b); this.fx.impact(b, !!e[8]);
        break;
      }
      case 'k': {
        const killer = e[1] as number, victim = e[2] as number, head = !!e[3], w = e[4] as number, cause = e[5] as number;
        this.hud.feed(killer ? this.nameOf(killer) : '', this.nameOf(victim), head, w, cause, killer === this.myId || victim === this.myId);
        const r = this.remotes.get(victim); if (r) r.dead = true;
        if (killer === this.myId && victim !== this.myId) {
          this.myKills++;
          this.hud.msg(tr(`أقصيت ${this.nameOf(victim)}`, `You eliminated ${this.nameOf(victim)}`) + (head ? tr(' • طلقة رأس', ' • headshot') : ''), 'good', 2200);
          sfx.kill(1); setTimeout(() => !this.disposed && sfx.enemyDown(), 90);
        }
        if (victim === this.specId) this.specSwitchAt = now + 1800;
        break;
      }
      case 'L': this.loot.put(e.slice(1) as unknown as ItemTuple); break;
      case 'R': this.loot.remove(e[1] as number); break;
    }
  }

  private onZone(m: Extract<S2C, { t: 'zone' }>) {
    const prevI = this.zone?.i ?? -1, sn = this.net.serverNow();
    this.zone = { i: m.i, a: { x: m.a[0], z: m.a[1], r: m.a[2] }, b: { x: m.b[0], z: m.b[1], r: m.b[2] }, t0: m.t0, t1: m.t1, dps: m.dps };
    this.zoneShrinkAnn = sn >= m.t0;
    if (m.i === prevI || this.view === 'lobby' || this.view === 'end') return;
    const secs = Math.max(0, Math.round((m.t0 - sn) / 1000));
    if (m.i === 0) this.hud.msg(tr(`حُددت المنطقة الآمنة على الخريطة — تبدأ بالتقلص خلال ${secs} ث`, `Safe zone marked on the map — it starts closing in ${secs}s`), 'zone', 4200);
    else if (m.i >= ZONE_PHASES.length) this.hud.msg(tr('المنطقة الأخيرة — لا مكان للاختباء!', 'Final zone — nowhere left to hide!'), 'zone', 4200);
    else this.hud.msg(tr(`المنطقة القادمة محددة على الخريطة — التقلص خلال ${secs} ث`, `Next zone marked on the map — closing in ${secs}s`), 'zone', 4200);
    const ph = Math.min(m.i + 1, ZONE_PHASES.length);
    this.hud.event(tr(`المرحلة ${ph} • الضرر خارج المنطقة ${m.dps}/ث`, `Phase ${ph} • outside damage ${m.dps}/s`), 'zone');
    sfx.zoneAlarm();
  }

  private onElim(m: Extract<S2C, { t: 'elim' }>) {
    const wasAlive = this.alive;
    this.alive = false; this.reloadUntil = 0; this.useKind = -1; this.input.release(); this.vm?.cancelReload();
    this.killerId = m.by; this.deadT = 0;
    const surv = Math.max(0, this.net.serverNow() - this.goAt);
    const canSpectate = [...this.remotes.values()].some((r) => !r.dead && r.seen);
    this.elimV = { place: m.place, n: m.n, by: m.byName, cause: m.cause, kills: this.myKills, dmg: this.myDmg, survivedMs: surv, canSpectate };
    if (this.selfChar) {
      const sc = this.selfChar; sc.root.position.set(this.me.x, this.me.y, this.me.z); sc.root.rotation.y = this.me.yaw;
      const w = this.inv?.sl[this.cur]?.[0]; if (w !== undefined) sc.setWeapon(w);
      sc.root.visible = true;
    }
    if (this.phase !== 'end' && this.view !== 'end') { this.setView('dead'); this.hud.elim(this.elimV); }
    if (wasAlive) sfx.eliminated();
    if (m.place > 1) this.record(m.place, false, false);
  }

  private onEnd(m: Extract<S2C, { t: 'end' }>) {
    this.phase = 'end'; this.endAt = performance.now() + BR.END_SECONDS * 1000; this.againSent = false;
    const names = new Map<number, string>(); for (const r of m.r) names.set(r[0], r[1]);
    this.endV = { win: m.win, names, me: this.myId, rows: m.r, n: m.n, dur: m.dur, lobbyIn: BR.END_SECONDS };
    this.hud.elim(null); this.hud.spec(null); this.hud.startCount(null);
    this.setView('end'); this.hud.end(this.endV);
    const won = m.win.includes(this.myId), mine = m.r.find((r) => r[0] === this.myId);
    if (won) {
      sfx.victory();
      if (this.selfChar && this.alive) {
        const sc = this.selfChar; sc.root.position.set(this.me.x, this.me.y, this.me.z); sc.root.rotation.y = this.me.yaw;
        const w = this.inv?.sl[this.cur]?.[0]; if (w !== undefined) sc.setWeapon(w);
        sc.root.visible = true;
      }
    }
    if (mine) this.record(mine[2], won, won && m.win.length > 1, mine[3], mine[4], mine[5]);
    this.orbitT = Math.random() * 6;
  }

  private onNote(k: string) {
    if (performance.now() - this.manualPk > 1500) return;
    const t: Record<string, string> = {
      gone: tr('العنصر لم يعد موجودًا', 'That item is gone'), far: tr('اقترب أكثر من العنصر', 'Move closer to the item'),
      full: tr('لا يمكنك حمل المزيد من هذا النوع', 'You cannot carry more of that'), worse: tr('درعك الحالي أفضل', 'Your current armor is better'),
      noneed: tr('لا تحتاج إلى هذا الآن', 'You do not need that right now'),
    };
    if (t[k]) this.hud.msg(t[k], 'warn', 1500);
  }

  private record(place: number, won: boolean, draw: boolean, kills = this.myKills, damage = this.myDmg, survivedMs = this.net.serverNow() - this.goAt) {
    if (this.recorded || !this.inMatch) return;
    this.recorded = true;
    this.onMatchEnd?.({ place, n: this.matchN, kills, damage: Math.round(damage), survivedMs: Math.max(0, Math.round(survivedMs)), won, draw });
  }

  private resetMatch() {
    for (const r of this.remotes.values()) r.char.dispose();
    this.remotes.clear(); this.roster.clear();
    this.selfChar?.dispose(); this.selfChar = null;
    this.loot.clear(); this.loot.select(null); this.zone = null; this.inv = null;
    this.alive = false; this.inMatch = false; this.specId = 0; this.killerId = 0; this.elimV = null; this.endV = null; this.recorded = false; this.againSent = false;
    this.myKills = 0; this.myDmg = 0; this.hp = 100; this.ap = 0; this.aliveN = 0; this.pkT.clear(); this.target = null;
    this.useKind = -1; this.reloadUntil = 0; this.zoneShrinkAnn = false; this.lastBeep = -1; this.goShownUntil = 0; this.specInfo.clear();
    this.hud.elim(null); this.hud.spec(null); this.hud.end(null); this.hud.startCount(null); this.hud.bag(false, null); this.hud.pick(null);
    if (this.hud.mapOpen) this.hud.bigmap(false, null, null, null);
  }

  // ================================================================ inventory (server truth + prediction)
  private slotSig(s: Inv['sl'][number] | undefined) { return s ? s[0] * 10 + s[1] : -1; }
  private applyInv(inv: Inv) {
    const prev = this.inv, now = performance.now(), grace = Math.min(700, this.net.ping + 220);
    this.inv = inv;
    const changed = !prev || inv.sl.some((s, i) => this.slotSig(s) !== this.slotSig(prev.sl[i]));
    if (changed) {
      // new weapon in a slot (pickup / swap / match start): take everything from the server
      this.cur = inv.cur; this.mags = [inv.sl[0]?.[2] ?? 0, inv.sl[1]?.[2] ?? 0]; this.res = [...inv.am];
      this.reloadUntil = 0; this.vm?.cancelReload();
      const wi = inv.sl[this.cur]?.[0]; if (wi !== undefined) this.vm?.setWeapon(wi, !!prev);
      if (prev && inv.sl.some((s, i) => s && this.slotSig(s) !== this.slotSig(prev.sl[i]))) sfx.pickup(K_WEAPON);
    } else {
      if (inv.cur !== this.cur && now - this.swSent > grace) {
        this.cur = inv.cur; this.reloadUntil = 0;
        const wi = inv.sl[this.cur]?.[0]; if (wi !== undefined) this.vm?.setWeapon(wi, true);
      }
      const busy = now - this.lastShot < grace || this.reloadUntil > 0 || now - this.reloadEndT < grace;
      for (let i = 0; i < 2; i++) if (!(busy && i === this.cur)) this.mags[i] = inv.sl[i]?.[2] ?? 0;
      const at = this.weapon()?.ammo ?? -1;
      for (let i = 0; i < this.res.length; i++) if (!(busy && i === at)) this.res[i] = inv.am[i];
    }
    if (prev) {
      if (inv.am.some((n, i) => n > prev.am[i])) sfx.pickup(K_AMMO);
      const healDone = !!prev.use && !inv.use && inv.h[prev.use[0]] < prev.h[prev.use[0]];
      if (healDone) sfx.healDone();
      else if (inv.h.some((n, i) => n > prev.h[i])) sfx.pickup(K_HEAL);
      if (!healDone && (inv.ar[0] !== prev.ar[0] || inv.ar[1] > prev.ar[1])) sfx.pickup(K_ARMOR);
    }
    if (inv.use) { this.useKind = inv.use[0]; this.useEnd = now + inv.use[1]; }
    else if (this.useKind >= 0 && now - this.useSent > grace) this.useKind = -1;
    if (this.hud.bagOpen) this.hud.bag(true, inv);
  }
  weapon() { const s = this.inv?.sl[this.cur]; return s ? WEAPONS[s[0]] : null; }
  private wIdx() { return this.inv?.sl[this.cur]?.[0] ?? -1; }

  private switchSlot(t: number) {
    if (!this.alive || (this.phase !== 'play' && this.phase !== 'start') || t === this.cur || !this.inv?.sl[t]) return;
    const now = performance.now();
    this.cur = t; this.reloadUntil = 0; this.switchUntil = now + SWITCH_MS; this.swSent = now; this.useKind = -1;
    this.vm?.setWeapon(this.inv.sl[t]![0], true); sfx.swap();
    this.net.send({ t: 'sw', s: t });
  }
  private startReload() {
    const w = this.weapon(); if (!w || this.reloadUntil || !this.alive || this.phase !== 'play') return;
    if (this.mags[this.cur] >= w.mag || this.res[w.ammo] <= 0) return;
    this.useKind = -1; // the server cancels a heal in progress
    this.reloadStart = performance.now(); this.reloadUntil = this.reloadStart + w.reloadMs + Math.min(150, this.net.ping * 0.5);
    this.vm?.reload(w.reloadMs); sfx.reload(w.reloadMs); this.net.send({ t: 'r' });
  }
  private finishReload() {
    this.reloadUntil = 0; this.reloadEndT = performance.now();
    const w = this.weapon(); if (!w) return;
    const take = Math.min(w.mag - this.mags[this.cur], this.res[w.ammo]);
    this.mags[this.cur] += take; this.res[w.ammo] -= take;
  }

  private heal(k: number) {
    const inv = this.inv; if (!inv || !this.alive || this.phase !== 'play') return;
    const now = performance.now();
    if (this.useKind >= 0) { this.net.send({ t: 'cx' }); this.useKind = -1; this.hud.msg(tr('أُلغي العلاج', 'Healing cancelled'), 'warn', 1000); return; }
    if (k < 0) k = this.smartHeal();
    if (k < 0) { this.hud.msg(inv.h.some((n) => n > 0) ? tr('لا تحتاج إلى العلاج الآن', 'You do not need to heal right now') : tr('لا تملك أدوات علاج — ابحث عنها في المباني', 'No heals — search the buildings'), 'warn', 1600); return; }
    const H = HEALS[k];
    if (inv.h[k] <= 0) { this.hud.msg(tr(`لا تملك ${H.ar}`, `No ${H.en} left`), 'warn', 1400); return; }
    const lvl = inv.ar[0];
    if (H.ap ? (lvl === 0 || this.ap >= ARMOR[lvl].cap) : this.hp >= H.cap) {
      this.hud.msg(H.ap ? (lvl === 0 ? tr('تحتاج إلى درع لاستخدام الصفيحة', 'You need a vest to use a plate') : tr('درعك ممتلئ', 'Your armor is full'))
        : this.hp >= 100 ? tr('صحتك ممتلئة', 'Your health is full') : tr(`${H.ar} تعالج حتى ${H.cap} فقط`, `${H.en} heals up to ${H.cap} only`), 'warn', 1600);
      return;
    }
    this.net.send({ t: 'use', h: k });
    this.useKind = k; this.useSent = now; this.useEnd = now + H.ms + Math.min(150, this.net.ping * 0.5);
    this.reloadUntil = 0; this.vm?.cancelReload(); sfx.healStart(!!H.ap);
  }
  private smartHeal(): number {
    const inv = this.inv!, hp = this.hp, lvl = inv.ar[0], cap = ARMOR[lvl]?.cap ?? 0;
    if (hp <= 50 && inv.h[1] > 0) return 1;
    if (hp < HEALS[0].cap && inv.h[0] > 0) return 0;
    if (lvl > 0 && this.ap < cap && inv.h[2] > 0) return 2;
    if (hp < 100 && inv.h[1] > 0) return 1;
    return -1;
  }

  // ================================================================ loot
  private wantAuto(it: Item) {
    const inv = this.inv!;
    switch (it.k) {
      case K_AMMO: return inv.am[it.s] < (AMMO[it.s]?.max ?? 0);
      case K_HEAL: return inv.h[it.s] < (HEALS[it.s]?.max ?? 0);
      case K_ARMOR: return it.s > inv.ar[0] || (it.s === inv.ar[0] && it.q > inv.ar[1]);
      case K_WEAPON: return inv.sl.some((s) => !s) && !inv.sl.some((s) => s && s[0] === it.s && s[1] >= it.r);
    }
    return false;
  }
  private autoPick(now: number) {
    if (!this.alive || this.phase !== 'play' || !this.inv || now - this.pkLast < 120) return;
    for (const it of this.loot.near(this.me.x, this.me.y, this.me.z, AUTO_PICK_R, this.nearBuf)) {
      if (now - (this.pkT.get(it.id) ?? -1e9) < 900 || !this.wantAuto(it)) continue;
      this.pkT.set(it.id, now); this.pkLast = now;
      this.net.send({ t: 'pk', id: it.id });
      return;
    }
  }
  private manualPick() {
    const it = this.target; if (!it || !this.alive || this.phase !== 'play') return;
    const now = performance.now();
    if (now - (this.pkT.get(it.id) ?? -1e9) < 300) return;
    this.pkT.set(it.id, now); this.manualPk = now; this.pkLast = now;
    this.net.send({ t: 'pk', id: it.id });
  }
  private updateTarget() {
    if (!this.canPlay() || this.phase !== 'play') { if (this.target) { this.target = null; this.loot.select(null); } this.hud.pick(null); return; }
    const it = this.loot.target(this.me.x, this.me.y, this.me.z, -Math.sin(this.me.yaw), -Math.cos(this.me.yaw));
    if (it !== this.target) { this.target = it; this.loot.select(it); }
    if (!it) { this.hud.pick(null); return; }
    const lb = Loot.label(it, lang());
    if (it.k === K_WEAPON && this.inv?.sl.every(Boolean)) lb.name += tr(' ⇄ تبديل', ' ⇄ swap');
    else if (this.inv && !this.wantAuto(it)) {
      if (it.k === K_ARMOR) lb.rarity += tr(' • أضعف من درعك', ' • worse than yours');
      else if (it.k !== K_WEAPON) lb.rarity += tr(' • ممتلئ', ' • full');
    }
    this.hud.pick(lb);
  }

  // ================================================================ spectator
  private specCandidates() { return [...this.remotes.values()].filter((r) => !r.dead && r.alive && r.seen).map((r) => r.id).sort((a, b) => a - b); }
  private startSpectate() {
    const ids = this.specCandidates(); if (!ids.length) return;
    this.specId = ids.includes(this.killerId) ? this.killerId : ids[0];
    this.specSwitchAt = 0;
    this.hud.elim(null); this.setView('spec');
  }
  private specDir(d: number) {
    const ids = this.specCandidates(); if (!ids.length) return;
    let i = ids.indexOf(this.specId);
    i = i < 0 ? (d > 0 ? 0 : ids.length - 1) : (i + d + ids.length) % ids.length;
    this.specId = ids[i]; this.specSwitchAt = 0;
  }

  // ================================================================ local player
  private readActions(): Actions {
    const i = this.input;
    const a: Actions = { jump: i.jump, reload: i.reload, crouch: i.crouch, pick: i.pick, heal: i.heal, swap: i.swap, bag: i.bag, map: i.map, spec: i.spec, pause: i.pause };
    i.clearActions();
    return a;
  }
  private handleActions(a: Actions) {
    if (a.pause && this.view !== 'lobby') this.setPaused(!this.paused);
    if (a.bag) this.toggleBag(!this.hud.bagOpen);
    if (a.map) this.toggleMap(!this.hud.mapOpen);
    if (a.spec && this.view === 'spec') this.specDir(a.spec);
  }

  private updateLocal(dt: number, now: number, a: Actions): number {
    const inp = this.input, me = this.me;
    const play = this.canPlay();
    const sensK = (this.fov / this.baseFov) * (this.adsT > 0.5 ? this.settings.adsSens : 1);
    this.lastLookX = inp.lookX; this.lastLookY = inp.lookY;
    if (play && !this.paused) { me.yaw -= inp.lookX * sensK; me.pitch -= inp.lookY * sensK; }
    inp.lookX = inp.lookY = 0;
    me.pitch = clamp(me.pitch, -1.45, 1.45);
    if (!play) { this.adsT = Math.max(0, this.adsT - dt * 6); this.runT = 0; return 0; }
    const frozen = this.phase === 'start' || this.paused;
    const w = this.weapon(), healing = this.useKind >= 0;
    const wantAds = !frozen && !!w && inp.aiming() && !this.reloadUntil && now > this.switchUntil;
    this.adsT = clamp(this.adsT + ((wantAds ? 1 : -1) * dt * 1000) / (w?.adsMs ?? 200), 0, 1);
    let [sx, fy, run] = frozen ? ([0, 0, false] as [number, number, boolean]) : inp.axes();
    const l = Math.hypot(sx, fy); if (l > 1) { sx /= l; fy /= l; }
    const hSpeed = Math.hypot(this.vx, this.vz);
    const sliding = now < this.slideUntil;
    const jump = a.jump && !frozen;

    // ---- stance: crouch toggle / slide from sprint
    if (a.crouch && !frozen) {
      if (!sliding && this.runT > 0.6 && hSpeed > C.WALK_SPEED * 1.05 && me.onGround && now > this.slideCdUntil) {
        this.slideUntil = now + SLIDE_MS; this.slideCdUntil = now + SLIDE_MS + SLIDE_CD;
        this.slideDirX = this.vx / hSpeed; this.slideDirZ = this.vz / hSpeed; this.slideV = Math.max(hSpeed, C.RUN_SPEED) * SLIDE_BOOST;
        this.wantCrouch = true; sfx.slide(this.world.surfaceAt(me.x, me.y, me.z));
        this.fx.dust(this.v.set(me.x, me.y + 0.1, me.z), 0.9, 0.3);
      } else { this.wantCrouch = !this.wantCrouch; sfx.stanceTick(); }
    }
    if (run && fy > 0.3 && this.wantCrouch && !sliding && !healing) this.wantCrouch = false; // sprint stands you up
    if (jump && this.wantCrouch && !sliding) this.wantCrouch = false;
    const canStand = !this.world.collidesAt(me.x, me.y + 0.02, me.z, C.PLAYER_R - 0.02, C.PLAYER_H);
    const crouched = this.wantCrouch || (this.stance > 0 && !canStand);
    const slidingNow = now < this.slideUntil;
    this.stance = slidingNow ? 2 : crouched ? 1 : 0;
    me.h = this.stance ? C.CROUCH_H : C.PLAYER_H;

    // ---- target velocity
    const sprint = !crouched && !healing && run && fy > 0.3 && this.adsT < 0.3 && !inp.fire && !this.reloadUntil;
    this.runT = clamp(this.runT + ((sprint && me.onGround && hSpeed > C.WALK_SPEED * 0.8) ? 1 : -1) * dt * 5, 0, 1);
    const speed = (sprint ? C.RUN_SPEED : crouched ? CROUCH_SPEED : C.WALK_SPEED) * (w?.speed ?? 1) * (1 - this.adsT * 0.35) * (healing ? HEAL_SLOW : 1);
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    let tx = (-sin * fy + cos * sx) * speed, tz = (-cos * fy - sin * sx) * speed;
    if (slidingNow) {
      const k = 1 - (this.slideUntil - now) / SLIDE_MS;
      const v = THREE.MathUtils.lerp(this.slideV, CROUCH_SPEED, k * k);
      const dx = this.slideDirX + (tx / (speed || 1)) * dt, dz = this.slideDirZ + (tz / (speed || 1)) * dt;
      const dl = Math.hypot(dx, dz) || 1; this.slideDirX = dx / dl; this.slideDirZ = dz / dl;
      this.vx = this.slideDirX * v; this.vz = this.slideDirZ * v;
      if (jump) { this.slideUntil = 0; this.wantCrouch = false; } // slide-jump keeps momentum
    } else {
      const has = l > 0.05;
      const acc = me.onGround ? (has ? ACCEL_GROUND : DECEL_GROUND) : ACCEL_AIR;
      if (!me.onGround && !has) { tx = this.vx; tz = this.vz; } // keep momentum in the air
      const dvx = tx - this.vx, dvz = tz - this.vz, dl = Math.hypot(dvx, dvz), mx = acc * dt;
      if (dl <= mx) { this.vx = tx; this.vz = tz; } else { this.vx += (dvx / dl) * mx; this.vz += (dvz / dl) * mx; }
    }
    if (this.phase === 'start') { this.vx = this.vz = 0; }

    // ---- integrate (fixed sub-steps) + map bounds
    const wasGround = me.onGround, x0 = me.x, z0 = me.z;
    let t = dt, first = true;
    const doJump = jump && me.onGround && this.stance !== 1;
    while (t > 0) { const s = Math.min(t, 1 / 60); this.world.moveBody(me, this.vx, this.vz, s, doJump && first); first = false; if (!me.onGround) this.airMinVy = Math.min(this.airMinVy, me.vy); t -= s; }
    const lim = this.world.half - C.PLAYER_R;
    if (Math.abs(me.x) > lim) { me.x = clamp(me.x, -lim, lim); this.vx = 0; }
    if (Math.abs(me.z) > lim) { me.z = clamp(me.z, -lim, lim); this.vz = 0; }
    const realV = Math.hypot(me.x - x0, me.z - z0) / Math.max(dt, 1e-4);
    if (me.onGround && realV < Math.hypot(this.vx, this.vz) * 0.5) { this.vx *= 0.6; this.vz *= 0.6; if (slidingNow) this.slideUntil = 0; }
    if (doJump) sfx.step(this.world.surfaceAt(x0, me.y, z0), 0.07);
    // ---- landing
    if (!wasGround && me.onGround) {
      const impact = -this.airMinVy;
      if (impact > 2.5) {
        const k = Math.min(1, (impact - 2.5) / 9);
        this.landV -= 0.9 + k * 2.2;
        sfx.land(this.world.surfaceAt(me.x, me.y, me.z), k);
        this.vx *= 1 - k * 0.35; this.vz *= 1 - k * 0.35;
        if (k > 0.15) this.fx.dust(this.v.set(me.x, me.y + 0.05, me.z), 0.6 + k * 0.8, 0.25);
      }
    }
    if (me.onGround) this.airMinVy = 0;
    // ---- footsteps by distance walked, per surface
    const moved = Math.hypot(me.x - x0, me.z - z0);
    if (me.onGround && !slidingNow && moved > 0.001) {
      this.stepDist += moved;
      const stride = this.runT > 0.5 ? 2.3 : crouched ? 1.25 : 1.75;
      if (this.stepDist >= stride) {
        this.stepDist = 0;
        const surf = this.world.surfaceAt(me.x, me.y, me.z);
        sfx.step(surf, crouched ? 0.025 : this.runT > 0.5 ? 0.075 : 0.05);
        if (this.runT > 0.5 && (surf === 'sand' || surf === 'dirt') && this.quality !== 'low') this.fx.dust(this.v.set(me.x, me.y + 0.05, me.z), 0.35, 0.2);
      }
    }

    // ---- actions
    if (!frozen) {
      if (a.swap >= 0) { const tg = a.swap === 2 ? 1 - this.cur : a.swap; if (tg !== this.cur) this.switchSlot(tg); }
      if (a.reload) this.startReload();
      if (a.heal !== -2) this.heal(a.heal);
      if (a.pick) this.manualPick();
    }
    if (this.reloadUntil && now >= this.reloadUntil) this.finishReload();
    if (this.useKind >= 0 && now > this.useEnd + 1500) this.useKind = -1; // never confirmed by the server

    // ---- fire
    if (!inp.fire) this.triggerReady = true;
    if (inp.fire && !frozen && this.phase === 'play' && w && this.runT < 0.35 && !slidingNow && now > this.switchUntil && now - this.lastShot >= w.fireMs && (w.auto || this.triggerReady)) {
      this.triggerReady = false;
      if (this.reloadUntil) { /* busy reloading */ }
      else if (this.mags[this.cur] > 0) this.shoot(realV, now);
      else if (this.res[w.ammo] > 0) this.startReload();
      else { sfx.dry(); const o = 1 - this.cur; if (this.inv?.sl[o]) this.switchSlot(o); else this.hud.msg(tr('لا ذخيرة — ابحث عن ذخيرة', 'Out of ammo — find some'), 'warn', 1200); }
    }
    return Math.min(realV, C.RUN_SPEED * 1.3) / C.RUN_SPEED;
  }

  private spread(moving: number) {
    const w = this.weapon(); if (!w) return 0;
    const crouchK = this.stance === 1 ? 0.75 : 1;
    return (THREE.MathUtils.lerp(w.hip, w.ads, this.adsT) + w.move * Math.min(1, moving / C.WALK_SPEED) + (this.me.onGround ? 0 : 0.04)) * crouchK;
  }

  private shoot(moving: number, now: number) {
    const w = this.weapon()!, wi = this.wIdx();
    this.lastShot = now; this.mags[this.cur]--;
    this.useKind = -1; // shooting cancels a heal (the server does the same)
    const sp = this.spread(moving);
    const dirs: number[] = [];
    const ox = this.me.x, oy = this.me.y + (this.stance ? C.CROUCH_EYE : C.EYE_H), oz = this.me.z;
    const mz = this.v3.set(this.adsT > 0.5 ? 0 : 0.17, this.adsT > 0.5 ? -0.05 : -0.15, -0.8).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    for (let k = 0; k < w.pellets; k++) {
      const r = Math.sqrt(Math.random()) * sp, ang = Math.random() * Math.PI * 2; // uniform disc
      const d = dirFromAngles(this.me.yaw + Math.cos(ang) * r, this.me.pitch + Math.sin(ang) * r);
      dirs.push(+d[0].toFixed(4), +d[1].toFixed(4), +d[2].toFixed(4));
      let tt = this.world.raycast(ox, oy, oz, d[0], d[1], d[2], C.RANGE), flesh = false;
      for (const rm of this.remotes.values()) {
        if (!rm.alive || rm.dead || !rm.seen) continue;
        const h = rayPlayer(ox, oy, oz, d[0], d[1], d[2], rm.x, rm.y, rm.z, rm.stance > 0);
        if (h && h.t < tt) { tt = h.t; flesh = true; }
      }
      const end = this.v2.set(ox + d[0] * tt, oy + d[1] * tt, oz + d[2] * tt);
      if (k < 3) this.fx.tracer(mz, end);
      this.fx.impact(end, flesh);
    }
    this.net.send({ t: 's', d: dirs, rt: Math.round(this.net.serverNow() - C.INTERP_MS) });
    this.vm?.fire(wi);
    sfx.shot(w.id as Kind);
    const ads = (1 - this.adsT * 0.45) * (this.stance === 1 ? 0.8 : 1);
    this.me.pitch += w.recoil * ads; this.me.yaw += (Math.random() - 0.5) * w.recoil * 0.6 * ads;
    this.camKick += w.recoil * 1.2; this.camRoll += (Math.random() - 0.5) * w.recoil * 1.2;
    if (this.mags[this.cur] === 0) setTimeout(() => !this.disposed && this.startReload(), 180);
  }

  // ================================================================ remotes
  private addRemote(id: number, name: string, outfit: number) {
    const char = new Character(outfit, name);
    char.root.visible = false;
    this.scene.add(char.root);
    this.remotes.set(id, { id, name, outfit, char, buf: [], x: 0, y: 0, z: 0, yaw: 0, pitch: 0, alive: true, dead: false, dc: false, w: -1, stance: 0, lastFire: 0, stepD: 0, seen: false });
  }

  private updateRemotes(dt: number) {
    const rt = this.net.serverNow() - C.INTERP_MS;
    const cp = this.camera.position;
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) continue;
      while (b.length > 2 && b[1].t <= rt) b.shift();
      let s: PState, x: number, y: number, z: number, yaw: number, pitch: number;
      if (b.length >= 2 && b[0].t <= rt) {
        const a = b[0].s; s = b[1].s;
        const k = Math.min(1, (rt - b[0].t) / Math.max(1, b[1].t - b[0].t));
        x = a[1] + (s[1] - a[1]) * k; y = a[2] + (s[2] - a[2]) * k; z = a[3] + (s[3] - a[3]) * k;
        let dy = s[4] - a[4]; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
        yaw = a[4] + dy * k; pitch = a[5] + (s[5] - a[5]) * k;
        if (Math.hypot(s[1] - a[1], s[3] - a[3]) > 4) { x = s[1]; y = s[2]; z = s[3]; } // teleport / correction
      } else { s = b[0].s; x = s[1]; y = s[2]; z = s[3]; yaw = s[4]; pitch = s[5]; }
      const alive = !!(s[6] & F_ALIVE) && !r.dead;
      if (!r.seen) { r.seen = true; r.x = x; r.y = y; r.z = z; r.char.root.visible = true; }
      const moved = Math.hypot(x - r.x, z - r.z), spd = moved / Math.max(dt, 1e-3), vy = (y - r.y) / Math.max(dt, 1e-3);
      r.x = x; r.y = y; r.z = z; r.yaw = yaw; r.pitch = pitch; r.alive = alive; r.stance = s[8] ?? 0;
      if (alive || r.char.deadT < 0) { r.char.root.position.set(x, y, z); r.char.root.rotation.y = yaw; }
      r.char.update(dt, Math.min(spd, 9), pitch, alive, r.stance);
      // spatial footsteps of other survivors (a real gameplay cue: you can hear someone coming)
      if (alive && moved < 1.5 && Math.abs(vy) < 1.2) {
        r.stepD += moved;
        const runK = spd > 5.6, stride = runK ? 2.2 : r.stance ? 1.3 : 1.75;
        if (r.stepD >= stride) {
          r.stepD = 0;
          const d2 = (x - cp.x) ** 2 + (z - cp.z) ** 2;
          if (d2 < 38 * 38) sfx.stepAt(this.world.surfaceAt(x, y, z), r.stance ? 0.03 : runK ? 0.09 : 0.06, x, y, z);
        }
      }
    }
    if (this.selfChar?.root.visible) this.selfChar.update(dt, 0, 0, this.view === 'end' && this.alive, 0);
  }

  // ================================================================ phase timers, camera, world
  private updatePhase(now: number) {
    const sn = this.net.serverNow();
    if (this.phase === 'start' && this.view !== 'lobby') {
      const left = Math.ceil((this.goAt - sn) / 1000);
      if (left > 0) {
        this.hud.startCount(Math.min(left, BR.START_SECONDS), tr(`${this.matchN} لاعبين • آخر من يبقى حيًّا يفوز`, `${this.matchN} players • the last one alive wins`));
        if (left !== this.lastBeep && left <= 3) { this.lastBeep = left; sfx.beep(false); }
      } else { this.phase = 'play'; this.goShownUntil = now + 1000; sfx.beep(true); }
    }
    if (this.phase === 'play') this.hud.startCount(now < this.goShownUntil && this.view === 'play' ? 0 : null);
    if (this.view === 'end' && this.endV) this.hud.endTick(Math.max(0, Math.ceil((this.endAt - now) / 1000)));
    if (this.view === 'spec') {
      const r = this.remotes.get(this.specId);
      if ((!r || r.dead || !r.alive) && !this.specSwitchAt) this.specSwitchAt = now + 1800;
      if (this.specSwitchAt && now >= this.specSwitchAt) {
        this.specSwitchAt = 0;
        const ids = this.specCandidates(); if (ids.length && !ids.includes(this.specId)) this.specId = ids[0];
      }
    }
  }

  private updateCamera(dt: number, moving: number) {
    const cam = this.camera, me = this.me;
    const endF = this.view === 'end' ? this.endFocus() : null;
    if (this.view === 'lobby' || (this.view === 'end' && !endF)) {
      // slow fly-over of the town
      this.orbitT += dt * 0.035;
      const R = this.mapDef.half * 0.72;
      cam.position.set(Math.sin(this.orbitT) * R, 34, Math.cos(this.orbitT) * R);
      cam.lookAt(0, 0, 0);
      this.setFov(this.baseFov, dt);
      return;
    }
    if (endF) {
      // cinematic orbit around the last survivor
      this.orbitT += dt * 0.25;
      this.v2.set(endF.x + Math.sin(this.orbitT) * 4.6, endF.y + 2.3, endF.z + Math.cos(this.orbitT) * 4.6);
      cam.position.lerp(this.v2, Math.min(1, dt * 3));
      cam.lookAt(endF.x, endF.y + 1.1, endF.z);
      this.setFov(60, dt);
      return;
    }
    if (this.view === 'spec') { this.specCamera(dt); this.setFov(this.baseFov, dt); return; }
    if (this.view === 'dead') {
      // death cam: rise slowly above the body, looking down at it
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 2.2), ease = k * (2 - k);
      this.v2.set(me.x + Math.sin(me.yaw) * 2.2 * ease, me.y + C.EYE_H + 2.4 * ease, me.z + Math.cos(me.yaw) * 2.2 * ease);
      cam.position.lerp(this.v2, Math.min(1, dt * 4));
      cam.lookAt(me.x, me.y + 0.4, me.z);
      this.setFov(this.baseFov, dt);
      return;
    }
    // ---- first person: smooth eye height, landing spring, gentle bob, recoil
    const w = this.weapon();
    const eyeTarget = this.stance === 2 ? C.CROUCH_EYE - 0.12 : this.stance === 1 ? C.CROUCH_EYE : C.EYE_H;
    this.eyeH += (eyeTarget - this.eyeH) * Math.min(1, dt * 12);
    this.crouchT += ((this.stance === 1 ? 1 : 0) - this.crouchT) * Math.min(1, dt * 10);
    this.slideT += ((this.stance === 2 ? 1 : 0) - this.slideT) * Math.min(1, dt * 10);
    const kS = 120, dS = 2 * Math.sqrt(kS); // critically damped landing dip
    this.landV += (-kS * this.landY - dS * this.landV) * dt; this.landY += this.landV * dt;
    this.landY = clamp(this.landY, -0.25, 0.05);
    const adsFov = w ? (w.adsFov * this.baseFov) / 75 : this.baseFov;
    this.setFov(THREE.MathUtils.lerp(this.baseFov, adsFov, this.adsT) + this.runT * 5 + this.slideT * 6, dt);
    this.camKick *= Math.max(0, 1 - dt * 12); this.camRoll *= Math.max(0, 1 - dt * 9);
    const grounded = me.onGround && this.stance !== 2;
    this.bobT += dt * (this.runT > 0.5 ? 12.5 : this.stance ? 7 : 9.5) * (moving > 0.05 && grounded ? 1 : 0);
    const bobAmp = Math.min(1, moving * 1.4) * (1 - this.adsT * 0.85) * (0.010 + this.runT * 0.016);
    const bob = Math.sin(this.bobT) ** 2;
    cam.position.set(me.x, me.y + this.eyeH + bob * bobAmp + this.landY, me.z);
    const roll = Math.sin(this.bobT) * bobAmp * 0.35 + this.camRoll - this.slideT * 0.045;
    cam.rotation.set(me.pitch + this.camKick + this.landY * 0.25, me.yaw, roll, 'YXZ');
  }
  private setFov(target: number, dt: number) {
    this.fov += (target - this.fov) * Math.min(1, dt * 14);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
  }
  private endFocus(): { x: number; y: number; z: number } | null {
    const id = this.endV?.win[0]; if (id === undefined) return null;
    if (id === this.myId) return this.selfChar?.root.visible ? this.me : null;
    const r = this.remotes.get(id); return r?.seen ? r : null;
  }
  private specCamera(dt: number) {
    const r = this.remotes.get(this.specId); if (!r?.seen) return;
    const cam = this.camera, yaw = r.yaw, pitch = clamp(r.pitch, -0.7, 0.6);
    const hx = r.x, hy = r.y + (r.stance ? 1.2 : 1.62), hz = r.z;
    const d = dirFromAngles(yaw, pitch);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw); // right vector
    // over the shoulder, kept out of walls
    const bx = -d[0] * 3.1 + rx * 0.55, by = -d[1] * 3.1 + 0.35, bz = -d[2] * 3.1 + rz * 0.55;
    const bl = Math.hypot(bx, by, bz);
    const hit = this.world.raycast(hx, hy, hz, bx / bl, by / bl, bz / bl, bl);
    const k = Math.max(0.25, Math.min(bl, hit - 0.25)) / bl;
    this.v2.set(hx + bx * k, hy + by * k, hz + bz * k);
    cam.position.lerp(this.v2, Math.min(1, dt * 12));
    cam.lookAt(hx + d[0] * 20, hy + d[1] * 20, hz + d[2] * 20);
  }

  /** the player the HUD describes: me, or the survivor being spectated */
  private focus(): { x: number; z: number; yaw: number } {
    if (this.view === 'spec') { const r = this.remotes.get(this.specId); if (r?.seen) return r; }
    return this.me;
  }
  private zoneText(sn: number) {
    const z = this.zone; if (!z) return '';
    const mm = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    if (z.i >= ZONE_PHASES.length || z.t1 <= z.t0) return tr('المنطقة الأخيرة', 'Final zone');
    if (sn < z.t0) return tr(`تتقلص المنطقة خلال ${mm((z.t0 - sn) / 1000)}`, `Zone closes in ${mm((z.t0 - sn) / 1000)}`);
    return tr(`المنطقة تتقلص — ${mm((z.t1 - sn) / 1000)}`, `Zone closing — ${mm((z.t1 - sn) / 1000)}`);
  }

  private updateWorld(dt: number, now: number) {
    const sn = this.net.serverNow(), z = this.zone;
    const c: Circle | null = z ? zoneCircle(z, sn) : null;
    this.zoneWall.update(this.view === 'lobby' ? null : c, dt, this.camera.position);
    this.loot.update(dt);
    this.fx.update(dt, this.camera.position);
    this.map?.update?.(dt, this.camera);
    this.map?.setFocus?.(this.camera.position.x, this.camera.position.z);
    const fwd = this.v.set(0, 0, -1).applyQuaternion(this.camera.quaternion), cp = this.camera.position;
    sfx.listener(cp.x, cp.y, cp.z, fwd.x, fwd.y, fwd.z);
    // safe zone: outside warning + ticking, shrink announcement
    if (this.canPlay() && this.phase === 'play' && c && z) {
      const out = outside(c, this.me.x, this.me.z);
      this.hud.outside(out, z.dps);
      if (out && now - this.zoneTickT > 1000) { this.zoneTickT = now; sfx.zoneTick(); }
    } else this.hud.outside(false, 0);
    if (z && !this.zoneShrinkAnn && sn >= z.t0 && z.t1 > z.t0 && z.i < ZONE_PHASES.length) {
      this.zoneShrinkAnn = true;
      if (this.view === 'play' || this.view === 'spec') { this.hud.msg(tr('المنطقة الآمنة تتقلص الآن!', 'The safe zone is closing in!'), 'zone', 2600); sfx.zoneAlarm(); }
    }
  }

  private sendInput(now: number) {
    if (!this.canPlay() || now - this.lastSend < 50) return;
    const me = this.me, s = this.sent;
    const changed = Math.abs(me.x - s.x) + Math.abs(me.y - s.y) + Math.abs(me.z - s.z) > 0.005 || Math.abs(me.yaw - s.yaw) > 0.002 || Math.abs(me.pitch - s.pitch) > 0.002 || this.stance !== s.c;
    if (!changed && now - this.lastSend < 1000) return; // idle: skip (saves server requests)
    this.lastSend = now;
    s.x = me.x; s.y = me.y; s.z = me.z; s.yaw = me.yaw; s.pitch = me.pitch; s.c = this.stance;
    this.net.send({ t: 'i', x: +me.x.toFixed(3), y: +me.y.toFixed(3), z: +me.z.toFixed(3), yaw: +me.yaw.toFixed(4), pitch: +me.pitch.toFixed(4), c: this.stance });
  }

  private updateHud(now: number, moving: number) {
    const h = this.hud, sn = this.net.serverNow();
    h.net(this.net.ping, this.net.state, this.fps, this.settings.showFps);
    if (this.view === 'lobby') return;
    h.counts(this.aliveN, this.myKills);
    const f = this.focus(), z = this.zone;
    const cNow = z ? zoneCircle(z, sn) : null, cNext = z && sn < z.t1 ? z.b : null;
    // zone timer
    if (!z) h.zoneInfo('none', 0, 0);
    else if (z.i >= ZONE_PHASES.length || z.t1 <= z.t0) h.zoneInfo('final', 0, z.i);
    else if (sn < z.t0) h.zoneInfo('wait', (z.t0 - sn) / 1000, z.i);
    else h.zoneInfo('shrink', (z.t1 - sn) / 1000, z.i);
    // compass (with a marker toward the next safe circle when you are outside it) + minimap
    let bearing: number | null = null;
    const tgt = cNext ?? cNow;
    if (tgt && Math.hypot(f.x - tgt.x, f.z - tgt.z) > tgt.r) bearing = ((Math.atan2(tgt.x - f.x, -(tgt.z - f.z)) * 180) / Math.PI + 360) % 360;
    h.compass(f.yaw, bearing);
    h.minimap(f, cNow, cNext);
    if (h.mapOpen && now - this.bigmapT > 250) { this.bigmapT = now; h.bigmap(true, f, cNow, cNext, this.zoneText(sn)); }
    if (this.view === 'play' && this.inv) {
      const inv = this.inv;
      h.vitals(this.hp, this.ap, inv.ar[0]);
      const sl = inv.sl.map((s, i) => (s ? ([s[0], s[1], this.mags[i]] as [number, number, number]) : null));
      const rf = this.reloadUntil ? Math.min(1, (now - this.reloadStart) / Math.max(1, this.reloadUntil - this.reloadStart)) : -1;
      h.weapons(sl, this.cur, sl.map((s) => (s ? this.res[WEAPONS[s[0]].ammo] : 0)), rf, -1);
      const H = HEALS[this.useKind];
      h.heals(inv.h, this.useKind, H ? clamp(1 - (this.useEnd - now) / H.ms, 0, 1) : 0);
      h.stance(this.stance); h.adsBtn(this.input.adsToggle);
      const w = this.weapon();
      const spreadPx = (this.spread(moving * C.RUN_SPEED) / Math.tan((this.fov * Math.PI) / 360)) * innerHeight * 0.5;
      h.crosshair(Math.min(80, spreadPx), !!w && this.alive && this.adsT < 0.4 && this.runT < 0.5 && !this.paused);
      h.scope(this.alive && this.wIdx() === 2 && this.adsT > 0.92);
    }
    if (this.view === 'spec') {
      const r = this.remotes.get(this.specId), ids = this.specCandidates(), info = this.specInfo.get(this.specId);
      h.spec(r ? { name: r.name, hp: info?.[0] ?? 0, ap: info?.[1] ?? 0, alive: this.aliveN, idx: Math.max(0, ids.indexOf(this.specId)), total: ids.length } : null);
    }
  }

  private render(dt: number, moving: number) {
    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (!this.vm) return;
    const show = this.view === 'play' && this.alive;
    this.vm.update(dt, {
      move: Math.min(1, moving * 1.4), run: Math.max(this.runT, this.useKind >= 0 ? 0.85 : 0), ads: this.adsT, air: !this.me.onGround,
      lookX: this.lastLookX, lookY: this.lastLookY, visible: show,
      crouch: this.crouchT, slide: this.slideT, land: Math.min(1, Math.max(0, -this.landY * 5)),
    });
    if (show) { this.renderer.clearDepth(); this.renderer.render(this.vm.scene, this.vm.camera); }
  }

  private perf(dt: number, now: number) {
    this.fpsAcc += dt; this.fpsN++;
    if (now - this.fpsT < 1000) return;
    this.fps = Math.round(this.fpsN / Math.max(1e-3, this.fpsAcc)); this.fpsAcc = 0; this.fpsN = 0; this.fpsT = now;
    if (document.hidden || !this.map) { this.slowSince = this.fastSince = 0; return; }
    const hz = 1000 / this.minIv, cap = this.settings.fpsCap;
    const tgt = Math.min(cap > 0 ? cap : hz, hz);
    if (this.fps < tgt * 0.82) { this.fastSince = 0; this.slowSince ||= now; }
    else if (this.fps >= tgt * 0.95) { this.slowSince = 0; this.fastSince ||= now; }
    else this.slowSince = this.fastSince = 0;
    if (this.settings.dynRes) {
      if (this.slowSince && now - this.slowSince > 2000 && this.dynScale > 0.6) { this.dynScale = Math.max(0.6, this.dynScale - 0.1); this.applyPixelRatio(); this.slowSince = now; }
      else if (this.fastSince && now - this.fastSince > 6000 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.05); this.applyPixelRatio(); this.fastSince = now; }
    }
    // 'auto' quality: step down when lowering the resolution was not enough
    if (this.settings.quality === 'auto' && this.slowSince && now - this.slowSince > 4000 && (!this.settings.dynRes || this.dynScale <= 0.6)
      && this.quality !== 'low' && this.autoDowns < 2 && now - this.qT > 8000) {
      this.quality = QUALITY_ORDER[QUALITY_ORDER.indexOf(this.quality) - 1]; this.autoDowns++; this.qT = now;
      this.applyQuality(); this.resize();
    }
  }

  // ================================================================ main loop
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const raw = now - this.capPrev; this.capPrev = now;
    if (raw > 2 && raw < 60) this.minIv = Math.min(this.minIv * 1.0001 + 0.0005, raw); // fastest frame interval seen ≈ display refresh
    const cap = this.settings.fpsCap;
    if (cap > 0) {
      this.capAcc += raw;
      const iv = 1000 / cap;
      if (this.capAcc < iv - 1) return;
      this.capAcc = Math.max(0, Math.min(iv, this.capAcc - iv));
    }
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    const a = this.readActions();
    this.handleActions(a);
    const moving = this.updateLocal(dt, now, a);
    this.updateRemotes(dt);
    this.updatePhase(now);
    this.updateCamera(dt, moving);
    this.updateWorld(dt, now);
    this.updateTarget();
    this.autoPick(now);
    this.sendInput(now);
    this.updateHud(now, moving);
    this.render(dt, moving);
    this.perf(dt, now);
  };

  /** test/debug snapshot (also used by the browser tests) */
  debugState() {
    const info = this.renderer.info;
    return {
      phase: this.phase, view: this.view, alive: this.alive, inMatch: this.inMatch, myId: this.myId, aliveN: this.aliveN, kills: this.myKills,
      hp: this.hp, ap: this.ap, me: { x: this.me.x, y: this.me.y, z: this.me.z, yaw: this.me.yaw }, inv: this.inv, zone: this.zone, cur: this.cur, mags: [...this.mags],
      remotes: this.remotes.size, items: this.loot.items.size, fps: this.fps, quality: this.quality, dynScale: this.dynScale, net: this.net.state, ping: this.net.ping,
      mapReady: !!this.map, draws: info.render.calls, tris: info.render.triangles, geos: info.memory.geometries, texs: info.memory.textures, progs: info.programs?.length ?? 0,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.net.close(); this.input.dispose(); this.hud.dispose();
    removeEventListener('resize', this.resize);
    removeEventListener('keydown', this.onKey);
    document.removeEventListener('pointerlockchange', this.plc);
    this.unlock();
    for (const r of this.remotes.values()) r.char.dispose();
    this.remotes.clear();
    this.selfChar?.dispose(); this.selfChar = null;
    this.loot.dispose(); this.zoneWall.dispose(); this.fx.ambient(false);
    this.mapToken++; this.map?.dispose(); this.map = null;
    if (this.vm) { disposeDeep(this.vm.scene); this.vm = null; }
    disposeDeep(this.scene);
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }
}
