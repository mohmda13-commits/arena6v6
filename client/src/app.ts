// ARENA 6v6 in-match client (team deathmatch). One App = one room connection, kept across matches:
// lobby (map fly-over + team rosters + loadout) -> start freeze at the team start -> play (client-predicted movement;
// shots validated and lag-compensated by the server) -> death cam + respawn timer -> ... -> results -> lobby again.
// Colours are relative to you: your team is always blue, the other team red.
import * as THREE from 'three';
import * as C from '../../shared/constants';
import { World, rayPlayer, dirFromAngles, type Body } from '../../shared/physics';
import { getMap, DEFAULT_MAP, type MapDef } from '../../shared/maps';
import { WEAPONS, SWITCH_MS } from '../../shared/weapons';
import { TDM, CLASSES, F_ALIVE, F_DC, CAUSE_GUN, type Inv } from '../../shared/tdm';
import type { S2C, PState, RoomState, LobbyPlayer } from '../../shared/protocol';
import type { AppOptions, GameHandle, MatchResult, Settings, Quality } from './game-api';
import { loadMap, type LoadedMap } from './maps';
import { disposeDeep } from './maps/kit';
import { Character } from './characters';
import { Viewmodel } from './weapon';
import { Effects } from './effects';
import { Input } from './input';
import { Net, type NetState } from './net';
import { Hud, type EndView, type BoardRow } from './hud';
import { sfx } from './audio';
import { tr } from './i18n';
import { profile, store } from './profile';

type Kind = 'ar' | 'smg' | 'sniper' | 'shotgun';
type Phase = RoomState | 'connecting';
export type View = 'lobby' | 'play' | 'dead' | 'end';
interface Remote {
  id: number; name: string; team: number; ally: boolean; char: Character; buf: { t: number; s: PState }[];
  x: number; y: number; z: number; yaw: number; pitch: number; alive: boolean; dead: boolean; dc: boolean;
  w: number; stance: number; lastFire: number; firedAt: number; stepD: number; seen: boolean;
}
interface Member { name: string; team: number; k: number; d: number; a: number; s: number; bot: boolean }
interface Actions { jump: boolean; reload: boolean; crouch: boolean; swap: number; pause: boolean }

// movement tuning (m/s, m/s²)
const ACCEL_GROUND = 42, DECEL_GROUND = 34, ACCEL_AIR = 9;
const CROUCH_SPEED = C.WALK_SPEED * 0.55;
const SLIDE_MS = 760, SLIDE_BOOST = 1.22, SLIDE_CD = 900;
const ALLY_OUTFIT = 4, ENEMY_OUTFIT = 3; // navy / crimson palettes
const CLS_KEY = 'arena.tdm.cls';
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
  hud: Hud; input: Input; net: Net; fx: Effects;
  world: World; mapDef: MapDef;
  vm: Viewmodel | null = null; private selfChar: Character | null = null;
  map: LoadedMap | null = null; private mapToken = 0;

  // ---- room / match (server-driven)
  myId = 0; pub = false; phase: Phase = 'connecting'; view: View = 'lobby';
  goAt = 0; endAt = 0; lim = TDM.SCORE_LIMIT; myTeam = 0; inMatch = false; alive = false; hp = 100;
  sc: [number, number] = [0, 0]; radarUntil: [number, number] = [0, 0];
  cls = 0; inv: Inv | null = null; protUntil = 0; respawnAt = 0;
  roster = new Map<number, Member>();
  remotes = new Map<number, Remote>();
  private myDmg = 0; private hasBody = false; private killerId = 0;
  private endV: EndView | null = null; private endAt2 = 0; private recorded = false; private againSent = false;
  private boardToggle = false; private boardT = 0; private lastLobby: Extract<S2C, { t: 'lobby' }> | null = null;

  // ---- local player (predicted)
  me: Body & { yaw: number; pitch: number } = { x: 0, y: 0, z: 0, vy: 0, onGround: true, yaw: 0, pitch: 0, h: C.PLAYER_H };
  private vx = 0; private vz = 0; stance = 0; private wantCrouch = false;
  private slideUntil = 0; private slideCdUntil = 0; private slideDirX = 0; private slideDirZ = 0; private slideV = 0;
  private eyeH = C.EYE_H; private landY = 0; private landV = 0; private airMinVy = 0; private stepDist = 0;
  // weapons (predicted, reconciled with 'inv'): per slot magazine + reserve
  cur = 0; mags = [0, 0]; res = [0, 0];
  private reloadUntil = 0; private reloadStart = 0; private reloadEndT = 0; private lastShot = 0; private switchUntil = 0; private swSent = 0; private triggerReady = true;

  // ---- camera feel
  private adsT = 0; private runT = 0; private crouchT = 0; private slideT = 0; private camKick = 0; private camRoll = 0; private bobT = 0;
  private fov = 75; private baseFov = 75; private lastLookX = 0; private lastLookY = 0; private orbitT = Math.random() * 6; private deadT = 0;
  private lookAt = new THREE.Vector3();

  // ---- net + timers
  private lastSend = 0; private sent = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, c: 0 };
  private lastBeep = -1; private goShownUntil = 0;

  // ---- loop / perf
  paused = false; private disposed = false; private exiting = false; private wasLocked = false;
  private raf = 0; private last = performance.now(); private capAcc = 0; private capPrev = performance.now(); private minIv = 16.7;
  fps = 0; private fpsAcc = 0; private fpsN = 0; private fpsT = 0; private slowSince = 0; private fastSince = 0; private autoDowns = 0; private qT = performance.now();
  quality: Quality; settings: Settings; private pixelBase = 1; dynScale = 1;
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3();
  private marks: { x: number; z: number; ally: boolean; yaw?: number }[] = [];

  constructor(private canvas: HTMLCanvasElement, private opts: AppOptions) {
    this.settings = { ...opts.settings };
    this.quality = this.settings.quality === 'auto' ? autoQuality() : this.settings.quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance', stencil: false });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false; // counted per frame (world + viewmodel passes), reset in render()
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.cls = clamp(Number(store.get(CLS_KEY)) || 0, 0, CLASSES.length - 1);
    this.hud = new Hud();
    this.input = new Input(canvas, this.hud.root);
    this.mapDef = getMap(DEFAULT_MAP);
    this.world = new World(this.mapDef);
    this.hud.setMap(this.mapDef);
    this.fx = new Effects(this.scene);
    this.scene.add(this.camera);
    this.applyQuality();
    this.loadVisuals();
    addEventListener('resize', this.resize);
    this.resize();
    this.applySettings(this.settings);
    this.camera.position.set(0, 30, this.mapDef.half * 0.7);
    this.vm = new Viewmodel(ALLY_OUTFIT); this.resize();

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
    if (this.paused) this.hud.pause(true, '', this.settings, this.cls);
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
    this.hud.loading(tr(`جارٍ تحميل ${this.mapDef.nameAr}…`, `Loading ${this.mapDef.name}…`));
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
    h.onPause = (open) => this.setPaused(open);
    h.onLeave = () => this.exit(true);
    h.onStart = () => this.net.send({ t: 'go' });
    h.onAgain = () => { if (this.againSent) return; this.againSent = true; this.net.send({ t: 'again' }); h.endReady(); };
    h.onMenu = () => this.exit(true);
    h.onTeam = () => this.net.send({ t: 'team', tm: 1 - this.myTeam });
    // one lobby button for the bots: normal -> hard -> expert -> off -> easy -> normal ...
    h.onBots = () => {
      const lb = this.lastLobby; if (!lb) return;
      if (!lb.bots) { this.net.send({ t: 'blvl', l: 0 }); this.net.send({ t: 'bots', on: true }); }
      else if ((lb.bl ?? 1) >= 3) this.net.send({ t: 'bots', on: false });
      else this.net.send({ t: 'blvl', l: (lb.bl ?? 1) + 1 });
    };
    h.onClass = (c) => this.setClass(c);
    h.onBoard = (open) => { this.boardToggle = open; this.boardT = 0; };
    h.onRetry = () => this.net.reconnect();
    h.onSetting = (patch) => { profile.setSettings(patch); this.applySettings({ ...this.settings, ...patch }); };
  }

  private setClass(c: number) {
    c = clamp(c | 0, 0, CLASSES.length - 1);
    const changed = c !== this.cls;
    this.cls = c; store.set(CLS_KEY, String(c));
    this.hud.setClass(c);
    this.net.send({ t: 'cls', c });
    if (changed && this.view === 'play' && this.phase === 'play') this.hud.msg(tr(`العتاد «${CLASSES[c].ar}» عند ظهورك القادم`, `${CLASSES[c].en} loadout at your next spawn`), '', 1800);
    if (this.lastLobby && this.view === 'lobby') this.onLobby(this.lastLobby);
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
    if (this.boardToggle) this.boardToggle = false; else if (this.paused) this.setPaused(false);
  };

  private setPaused(open: boolean) {
    if (this.disposed) return;
    if (open && (this.view === 'lobby' || this.view === 'end')) return;
    this.paused = open;
    this.hud.pause(open, open ? tr('المباراة مستمرة أثناء فتح القائمة.', 'The match keeps running while this menu is open.') : '', this.settings, this.cls);
    this.input.release();
    this.syncInput();
    if (open) { this.wasLocked = false; this.unlock(); } else this.lock();
    this.plc();
  }
  private syncInput() { this.input.enabled = this.canPlay() && !this.paused; }

  private setView(v: View) {
    this.view = v; this.hud.mode(v);
    if (v !== 'play') {
      this.input.release(); this.unlock(); this.hud.scope(false);
      if (this.paused && v !== 'dead') { this.paused = false; this.hud.pause(false); }
    }
    if (v === 'lobby' || v === 'end') { this.boardToggle = false; this.hud.board(false, null); }
    this.syncInput();
    this.plc();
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
      const secs = Math.round(TDM.RECONNECT_MS / 1000), playing = this.inMatch && (this.phase === 'start' || this.phase === 'play');
      this.hud.banner(playing
        ? tr(`انقطع الاتصال — جارٍ إعادة الاتصال… مكانك في الفريق محفوظ ${secs} ثانية`, `Connection lost — reconnecting… your team slot is kept for ${secs} s`)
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
        if (this.cls) this.net.send({ t: 'cls', c: this.cls });
        break;
      case 'reject':
        if (this.onReject) { this.exiting = true; this.onReject(m.reason, m.left); } else this.exit(false);
        break;
      case 'lobby': this.onLobby(m); break;
      case 'start': this.onStart(m); break;
      case 'spawn': this.onSpawn(m); break;
      case 'snap': this.onSnap(m); break;
      case 'inv': this.applyInv(m.inv); break;
      case 'corr':
        Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0 }); this.vx = this.vz = 0;
        Object.assign(this.sent, { x: m.x, y: m.y, z: m.z });
        break;
      case 'hit':
        if (m.dmg <= 0) { this.hud.hitMarker(false, false, true); break; } // spawn-protected target
        this.myDmg += m.dmg;
        this.hud.hitMarker(m.head, m.kill, false);
        this.hud.dmgNum(innerWidth / 2 + 26 + Math.random() * 26, innerHeight / 2 - 22 - Math.random() * 26, m.dmg, m.head);
        if (!m.kill) sfx.hit(m.head);
        break;
      case 'dmg': {
        const me = this.me, dx = m.x - me.x, dz = m.z - me.z;
        const fwd = -dx * Math.sin(me.yaw) - dz * Math.cos(me.yaw), rt = dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw);
        this.hud.damageFrom(Math.atan2(rt, fwd));
        sfx.hurt();
        this.camKick += 0.012; this.camRoll += (Math.random() - 0.5) * 0.03;
        break;
      }
      case 'died': this.onDied(m); break;
      case 'end': this.onEnd(m); break;
      case 'note':
        if (m.k === 'teamfull') this.hud.event(tr('لا يمكن التبديل — الفرق ستصبح غير متوازنة', 'Cannot switch — the teams would be unbalanced'), 'warn');
        break;
    }
  }

  private onLobby(m: Extract<S2C, { t: 'lobby' }>) {
    if (this.phase === 'start' || this.phase === 'play' || this.phase === 'end') this.resetMatch();
    this.phase = m.st; this.lastLobby = m;
    if (this.view !== 'lobby') this.setView('lobby');
    const mine = m.pl.find((p: LobbyPlayer) => p.id === this.myId);
    if (mine) this.myTeam = mine.tm;
    this.hud.lobby({ room: this.net.room, pub: this.pub, st: m.st, left: m.left, host: m.host, me: this.myId, myTeam: this.myTeam, cls: this.cls, pl: m.pl, min: m.min, max: m.max, ts: m.ts, link: this.inviteLink(), bots: !!m.bots, bl: m.bl ?? 1 });
    if (m.st === 'countdown') {
      if (m.left <= 5 && m.left !== this.lastBeep) { this.lastBeep = m.left; sfx.beep(false); }
    } else this.lastBeep = -1;
  }
  private inviteLink() { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('room', this.net.room); return u.toString(); }

  private onStart(m: Extract<S2C, { t: 'start' }>) {
    const sn = this.net.serverNow();
    const joining = this.phase === 'connecting' || this.phase === 'play';
    this.resetMatch();
    this.goAt = m.go; this.endAt = m.end; this.lim = m.lim; this.myTeam = m.tm; this.sc = [m.sc[0], m.sc[1]]; this.radarUntil = [m.ra[0], m.ra[1]];
    for (const [id, name, team, k, d, a, s, bot] of m.pl) {
      this.roster.set(id, { name, team, k, d, a, s, bot: !!bot });
      if (id !== this.myId) this.addRemote(id, name, team);
    }
    this.inMatch = this.roster.has(this.myId);
    this.phase = sn < m.go - 50 ? 'start' : 'play';
    this.hud.lobby(null);
    this.alive = false; this.hasBody = false;
    this.setView('dead'); // until our own 'spawn' (or 'died') arrives
    this.hud.death(null);
    if (this.phase === 'play' && joining) this.hud.event(tr('انضممت إلى مباراة جارية', 'You joined a match in progress'), 'join');
  }

  private onSpawn(m: Extract<S2C, { t: 'spawn' }>) {
    this.inv = null; // the next 'inv' is a fresh loadout: take everything from the server
    Object.assign(this.me, { x: m.x, y: m.y, z: m.z, vy: 0, onGround: true, yaw: m.yaw, pitch: 0, h: C.PLAYER_H });
    this.vx = this.vz = 0; this.stance = 0; this.wantCrouch = false; this.slideUntil = 0; this.eyeH = C.EYE_H; this.landY = this.landV = 0; this.airMinVy = 0;
    this.adsT = this.runT = 0; this.reloadUntil = 0; this.camKick = this.camRoll = 0;
    Object.assign(this.sent, { x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, c: 0 });
    this.alive = true; this.hp = 100; this.protUntil = m.prot; this.respawnAt = 0; this.killerId = 0; this.hasBody = true;
    if (this.selfChar) this.selfChar.root.visible = false;
    this.camera.position.set(m.x, m.y + C.EYE_H, m.z); this.camera.rotation.set(0, m.yaw, 0, 'YXZ');
    this.hud.death(null);
    this.setView('play');
    this.lock();
  }

  private onDied(m: Extract<S2C, { t: 'died' }>) {
    const wasAlive = this.alive;
    this.alive = false; this.reloadUntil = 0; this.input.release(); this.vm?.cancelReload();
    this.killerId = m.by; this.respawnAt = m.at; this.deadT = 0; this.hud.scope(false);
    if (this.selfChar && this.hasBody) {
      const sc = this.selfChar; sc.root.position.set(this.me.x, this.me.y, this.me.z); sc.root.rotation.y = this.me.yaw;
      const w = this.inv?.sl[this.cur]?.[0]; if (w !== undefined) sc.setWeapon(w);
      sc.revive(); sc.root.visible = wasAlive;
    }
    this.lookAt.set(this.me.x, this.me.y + 0.4, this.me.z);
    const mine = this.roster.get(this.myId);
    this.hud.death({ by: m.byName, w: m.w, head: m.head, cause: m.cause, killerHp: m.hp, cls: this.cls, kills: mine?.k ?? 0, deaths: mine?.d ?? 0 });
    if (this.view !== 'end') this.setView('dead');
    if (wasAlive) sfx.eliminated();
  }

  private onSnap(m: Extract<S2C, { t: 'snap' }>) {
    const now = performance.now();
    if (m.ph !== this.phase && (m.ph === 'play' || m.ph === 'start')) {
      if (m.ph === 'play' && this.phase === 'start') { this.goShownUntil = now + 1000; sfx.beep(true); }
      this.phase = m.ph;
    }
    this.sc = m.sc;
    if (this.alive) this.hp = m.hp;
    for (const s of m.p) {
      const id = s[0];
      if (id === this.myId) continue;
      const r = this.remotes.get(id); if (!r) continue;
      r.buf.push({ t: m.st, s }); if (r.buf.length > 30) r.buf.shift();
      if (s[7] >= 0 && s[7] !== r.w) { r.w = s[7]; r.char.setWeapon(r.w); }
      const dc = !!(s[6] & F_DC);
      if (dc !== r.dc) {
        r.dc = dc;
        this.hud.event(dc ? tr(`${r.name} انقطع اتصاله`, `${r.name} disconnected`) : tr(`${r.name} عاد إلى المباراة`, `${r.name} reconnected`), dc ? 'leave' : 'join');
      }
    }
    for (const e of m.ev) this.onEvent(e, now);
  }

  private nameOf(id: number) { return id === this.myId ? this.opts.name : this.roster.get(id)?.name ?? '?'; }
  private teamOf(id: number) { return this.roster.get(id)?.team ?? -1; }

  private onEvent(e: (string | number)[], now: number) {
    switch (e[0]) {
      case 'f': {
        const shooter = e[1] as number;
        if (shooter === this.myId) return; // predicted locally
        const r = this.remotes.get(shooter);
        const a = this.v.set(e[2] as number, e[3] as number, e[4] as number), b = this.v2.set(e[5] as number, e[6] as number, e[7] as number);
        if (r) {
          r.firedAt = now;
          if (r.char.root.visible) {
            r.char.root.updateMatrixWorld(true); r.char.muzzle.getWorldPosition(a); this.fx.muzzle(a);
            if (now - r.lastFire > 40) { // one sound per trigger pull (shotgun pellets share it)
              const cp = this.camera.position, dist = Math.hypot(a.x - cp.x, a.y - cp.y, a.z - cp.z);
              sfx.shotAt(((WEAPONS[e[9] as number] ?? WEAPONS[0]).id) as Kind, a.x, a.y, a.z, dist);
            }
            r.lastFire = now;
          }
        }
        this.fx.tracer(a, b); this.fx.impact(b, !!e[8]);
        break;
      }
      case 'k': {
        const killer = e[1] as number, victim = e[2] as number, head = !!e[3], w = e[4] as number, cause = e[5] as number, assister = (e[6] as number) || 0;
        const kt = this.teamOf(killer), vt = this.teamOf(victim);
        this.hud.feed(killer ? this.nameOf(killer) : '', this.nameOf(victim), head, w, cause, killer === this.myId || victim === this.myId || assister === this.myId, kt === this.myTeam, vt === this.myTeam);
        // personal stats (the board; the server sends the authoritative copy again at the next start/end)
        const vm = this.roster.get(victim); if (vm) vm.d++;
        if (cause === CAUSE_GUN && killer && killer !== victim) {
          const km = this.roster.get(killer); if (km) { km.k++; km.s += TDM.PTS_KILL + (head ? TDM.PTS_HEAD : 0); }
          const am = assister ? this.roster.get(assister) : null; if (am) { am.a++; am.s += TDM.PTS_ASSIST; }
        }
        const r = this.remotes.get(victim); if (r) r.dead = true;
        if (killer === this.myId && victim !== this.myId && cause === CAUSE_GUN) {
          this.hud.msg(tr(`قتلت ${this.nameOf(victim)}`, `You killed ${this.nameOf(victim)}`) + (head ? tr(' • طلقة رأس', ' • headshot') : '') + ` +${TDM.PTS_KILL + (head ? TDM.PTS_HEAD : 0)}`, 'good', 2000);
          sfx.kill(1); setTimeout(() => !this.disposed && sfx.enemyDown(), 90);
        } else if (assister === this.myId) { this.hud.msg(tr(`مساعدة على ${this.nameOf(victim)} +${TDM.PTS_ASSIST}`, `Assist on ${this.nameOf(victim)} +${TDM.PTS_ASSIST}`), 'good', 1600); sfx.assist(); }
        break;
      }
      case 's': {
        const id = e[1] as number; if (id === this.myId) return;
        const r = this.remotes.get(id); if (!r) return;
        r.dead = false; r.buf = []; r.seen = false; r.alive = true;
        r.x = e[2] as number; r.y = e[3] as number; r.z = e[4] as number; r.yaw = e[5] as number;
        r.char.revive(); r.char.root.visible = false; // standing again, hidden until its first snapshot
        r.char.root.position.set(r.x, r.y, r.z); r.char.root.rotation.y = r.yaw;
        break;
      }
      case 'j': {
        const id = e[1] as number, name = e[2] as string, team = e[3] as number, bot = !!e[4];
        if (id === this.myId || this.roster.has(id)) return;
        this.roster.set(id, { name, team, k: 0, d: 0, a: 0, s: 0, bot });
        this.addRemote(id, name, team);
        if (!bot) this.hud.event(tr(`${name} انضم إلى ${team === this.myTeam ? 'فريقك' : 'الفريق الآخر'}`, `${name} joined ${team === this.myTeam ? 'your team' : 'the enemy team'}`), 'join');
        break;
      }
      case 'x': {
        const id = e[1] as number, r = this.remotes.get(id);
        if (r) { if (!this.roster.get(id)?.bot) this.hud.event(tr(`${r.name} غادر المباراة`, `${r.name} left the match`), 'leave'); r.char.dispose(); this.remotes.delete(id); }
        this.roster.delete(id);
        break;
      }
      case 'u': {
        const team = e[1] as number, until = e[2] as number;
        this.radarUntil[team] = until;
        if (team === this.myTeam) { this.hud.msg(tr('مسح الرادار فعّال — الأعداء ظاهرون على الخريطة', 'Radar sweep online — enemies shown on the minimap'), 'radar', 2600); this.hud.event(tr('رادار فريقك فعّال', 'Your team radar is up'), 'radar'); sfx.medal(); }
        else { this.hud.msg(tr('العدو أطلق مسح الرادار — تحرّك بحذر!', 'Enemy radar sweep — keep moving!'), 'warn', 2400); sfx.zoneAlarm(); }
        break;
      }
    }
  }

  private onEnd(m: Extract<S2C, { t: 'end' }>) {
    this.phase = 'end'; this.endAt2 = performance.now() + TDM.END_SECONDS * 1000; this.againSent = false;
    this.sc = m.sc;
    this.endV = { win: m.win, myTeam: this.myTeam, me: this.myId, sc: m.sc, rows: m.r, dur: m.dur, mvp: m.mvp, why: m.why, lobbyIn: TDM.END_SECONDS };
    this.hud.death(null); this.hud.startCount(null);
    this.alive = false;
    this.setView('end'); this.hud.end(this.endV);
    const won = m.win === this.myTeam, draw = m.win < 0, mine = m.r.find((r) => r[0] === this.myId);
    if (won) sfx.victory();
    if (mine) this.record({ won, draw, kills: mine[3], deaths: mine[4], assists: mine[5], score: mine[6], damage: mine[7], mvp: m.mvp === this.myId, teamScore: m.sc[this.myTeam], enemyScore: m.sc[1 - this.myTeam], durMs: m.dur });
    this.orbitT = Math.random() * 6;
  }

  private record(r: MatchResult) {
    if (this.recorded || !this.inMatch) return;
    this.recorded = true;
    this.onMatchEnd?.(r);
  }

  private resetMatch() {
    for (const r of this.remotes.values()) r.char.dispose();
    this.remotes.clear(); this.roster.clear();
    this.selfChar?.dispose(); this.selfChar = null;
    this.selfChar = new Character(ALLY_OUTFIT, this.opts.name); this.selfChar.root.visible = false; this.scene.add(this.selfChar.root);
    this.inv = null; this.alive = false; this.inMatch = false; this.killerId = 0; this.endV = null; this.recorded = false; this.againSent = false;
    this.myDmg = 0; this.hp = 100; this.sc = [0, 0]; this.radarUntil = [0, 0]; this.protUntil = 0; this.respawnAt = 0; this.hasBody = false;
    this.reloadUntil = 0; this.lastBeep = -1; this.goShownUntil = 0;
    this.hud.death(null); this.hud.end(null); this.hud.startCount(null); this.hud.radar(false);
  }

  // ================================================================ inventory (server truth + prediction)
  private applyInv(inv: Inv) {
    const prev = this.inv, now = performance.now(), grace = Math.min(700, this.net.ping + 220);
    this.inv = inv;
    const changed = !prev || inv.sl.length !== prev.sl.length || inv.sl.some((s, i) => s[0] !== prev.sl[i]?.[0]);
    if (changed) {
      // fresh loadout (spawn / class change during the freeze): take everything from the server
      this.cur = inv.cur; this.mags = inv.sl.map((s) => s[1]); this.res = inv.sl.map((s) => s[2]);
      this.reloadUntil = 0; this.vm?.cancelReload();
      const wi = inv.sl[this.cur]?.[0]; if (wi !== undefined) this.vm?.setWeapon(wi, !!prev);
    } else {
      if (inv.cur !== this.cur && now - this.swSent > grace) {
        this.cur = inv.cur; this.reloadUntil = 0;
        const wi = inv.sl[this.cur]?.[0]; if (wi !== undefined) this.vm?.setWeapon(wi, true);
      }
      const busy = now - this.lastShot < grace || this.reloadUntil > 0 || now - this.reloadEndT < grace;
      for (let i = 0; i < inv.sl.length; i++) if (!(busy && i === this.cur)) { this.mags[i] = inv.sl[i][1]; this.res[i] = inv.sl[i][2]; }
    }
  }
  weapon() { const s = this.inv?.sl[this.cur]; return s ? WEAPONS[s[0]] : null; }
  private wIdx() { return this.inv?.sl[this.cur]?.[0] ?? -1; }

  private switchSlot(t: number) {
    if (!this.alive || (this.phase !== 'play' && this.phase !== 'start') || t === this.cur || !this.inv?.sl[t]) return;
    const now = performance.now();
    this.cur = t; this.reloadUntil = 0; this.switchUntil = now + SWITCH_MS; this.swSent = now;
    this.vm?.setWeapon(this.inv.sl[t][0], true); sfx.swap();
    this.net.send({ t: 'sw', s: t });
  }
  private startReload() {
    const w = this.weapon(); if (!w || this.reloadUntil || !this.alive || this.phase !== 'play') return;
    if (this.mags[this.cur] >= w.mag || this.res[this.cur] <= 0) return;
    this.reloadStart = performance.now(); this.reloadUntil = this.reloadStart + w.reloadMs + Math.min(150, this.net.ping * 0.5);
    this.vm?.reload(w.reloadMs); sfx.reload(w.reloadMs); this.net.send({ t: 'r' });
  }
  private finishReload() {
    this.reloadUntil = 0; this.reloadEndT = performance.now();
    const w = this.weapon(); if (!w) return;
    const take = Math.min(w.mag - this.mags[this.cur], this.res[this.cur]);
    this.mags[this.cur] += take; this.res[this.cur] -= take;
  }

  // ================================================================ local player
  private readActions(): Actions {
    const i = this.input;
    const a: Actions = { jump: i.jump, reload: i.reload, crouch: i.crouch, swap: i.swap, pause: i.pause };
    i.clearActions();
    return a;
  }

  private updateLocal(dt: number, now: number, a: Actions): number {
    const inp = this.input, me = this.me;
    if (a.pause && (this.view === 'play' || this.view === 'dead')) this.setPaused(!this.paused);
    const play = this.canPlay();
    const sensK = (this.fov / this.baseFov) * (this.adsT > 0.5 ? this.settings.adsSens : 1);
    this.lastLookX = inp.lookX; this.lastLookY = inp.lookY;
    if (play && !this.paused) { me.yaw -= inp.lookX * sensK; me.pitch -= inp.lookY * sensK; }
    inp.lookX = inp.lookY = 0;
    me.pitch = clamp(me.pitch, -1.45, 1.45);
    if (!play) { this.adsT = Math.max(0, this.adsT - dt * 6); this.runT = 0; return 0; }
    const frozen = this.phase === 'start' || this.paused;
    const w = this.weapon();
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
    if (run && fy > 0.3 && this.wantCrouch && !sliding) this.wantCrouch = false; // sprint stands you up
    if (jump && this.wantCrouch && !sliding) this.wantCrouch = false;
    const canStand = !this.world.collidesAt(me.x, me.y + 0.02, me.z, C.PLAYER_R - 0.02, C.PLAYER_H);
    const crouched = this.wantCrouch || (this.stance > 0 && !canStand);
    const slidingNow = now < this.slideUntil;
    this.stance = slidingNow ? 2 : crouched ? 1 : 0;
    me.h = this.stance ? C.CROUCH_H : C.PLAYER_H;

    // ---- target velocity
    const sprint = !crouched && run && fy > 0.3 && this.adsT < 0.3 && !inp.fire && !this.reloadUntil;
    this.runT = clamp(this.runT + ((sprint && me.onGround && hSpeed > C.WALK_SPEED * 0.8) ? 1 : -1) * dt * 5, 0, 1);
    const speed = (sprint ? C.RUN_SPEED : crouched ? CROUCH_SPEED : C.WALK_SPEED) * (w?.speed ?? 1) * (1 - this.adsT * 0.35);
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
    }
    if (this.reloadUntil && now >= this.reloadUntil) this.finishReload();

    // ---- fire
    if (!inp.fire) this.triggerReady = true;
    if (inp.fire && !frozen && this.phase === 'play' && w && this.runT < 0.35 && !slidingNow && now > this.switchUntil && now - this.lastShot >= w.fireMs && (w.auto || this.triggerReady)) {
      this.triggerReady = false;
      if (this.reloadUntil) { /* busy reloading */ }
      else if (this.mags[this.cur] > 0) this.shoot(realV, now);
      else if (this.res[this.cur] > 0) this.startReload();
      else { sfx.dry(); const o = 1 - this.cur; if (this.inv?.sl[o] && (this.mags[o] > 0 || this.res[o] > 0)) this.switchSlot(o); else this.hud.msg(tr('نفدت الذخيرة', 'Out of ammo'), 'warn', 1200); }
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
    this.protUntil = 0; // firing ends spawn protection (the server does the same)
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
        if (!rm.alive || rm.dead || !rm.seen || rm.ally) continue; // no friendly fire: bullets pass teammates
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
  private addRemote(id: number, name: string, team: number) {
    const ally = team === this.myTeam;
    const char = new Character(ally ? ALLY_OUTFIT : ENEMY_OUTFIT, name);
    char.root.visible = false;
    this.scene.add(char.root);
    this.remotes.set(id, { id, name, team, ally, char, buf: [], x: 0, y: 0, z: 0, yaw: 0, pitch: 0, alive: false, dead: false, dc: false, w: -1, stance: 0, lastFire: 0, firedAt: -1e9, stepD: 0, seen: false });
  }

  private updateRemotes(dt: number) {
    const rt = this.net.serverNow() - C.INTERP_MS;
    const cp = this.camera.position;
    for (const r of this.remotes.values()) {
      const b = r.buf; if (!b.length) { if (!r.seen) r.char.root.visible = false; continue; }
      while (b.length > 2 && b[1].t <= rt) b.shift();
      let s: PState, x: number, y: number, z: number, yaw: number, pitch: number, snapSpd = -1;
      if (b.length >= 2 && b[0].t <= rt) {
        const a = b[0].s; s = b[1].s;
        const k = Math.min(1, (rt - b[0].t) / Math.max(1, b[1].t - b[0].t));
        // real ground speed between the two snapshots (frame-rate independent; drives the gait)
        snapSpd = Math.hypot(s[1] - a[1], s[3] - a[3]) / Math.max(0.001, (b[1].t - b[0].t) / 1000);
        x = a[1] + (s[1] - a[1]) * k; y = a[2] + (s[2] - a[2]) * k; z = a[3] + (s[3] - a[3]) * k;
        let dy = s[4] - a[4]; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
        yaw = a[4] + dy * k; pitch = a[5] + (s[5] - a[5]) * k;
        if (Math.hypot(s[1] - a[1], s[3] - a[3]) > 4) { x = s[1]; y = s[2]; z = s[3]; snapSpd = 0; } // teleport / respawn / correction
      } else { s = b[0].s; x = s[1]; y = s[2]; z = s[3]; yaw = s[4]; pitch = s[5]; }
      const srvAlive = !!(s[6] & F_ALIVE);
      const alive = srvAlive && !r.dead;
      if (!r.seen) {
        if (!srvAlive) { r.char.root.visible = false; continue; } // not in the arena (disconnected / waiting to respawn)
        r.seen = true; r.x = x; r.y = y; r.z = z; r.char.revive(); // respawned: stand up (clears the death fall)
      }
      const moved = Math.hypot(x - r.x, z - r.z), spd = snapSpd >= 0 ? snapSpd : moved / Math.max(dt, 1e-3), vy = (y - r.y) / Math.max(dt, 1e-3);
      if (alive || !r.dead) { r.x = x; r.y = y; r.z = z; r.yaw = yaw; r.pitch = pitch; }
      r.alive = alive; r.stance = s[8] ?? 0;
      if (alive) { r.char.root.visible = true; r.char.root.position.set(r.x, r.y, r.z); r.char.root.rotation.y = r.yaw; }
      r.char.update(dt, Math.min(spd, 9), pitch, alive, r.stance);
      if (alive) r.char.tag.visible = r.ally;
      else if (!r.dead) r.char.root.visible = false; // left the arena without dying (connection lost)
      // spatial footsteps (a real gameplay cue: you can hear someone coming)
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
    if (this.selfChar?.root.visible) this.selfChar.update(dt, 0, 0, false, 0);
  }

  // ================================================================ phase timers, camera, world
  private updatePhase(now: number) {
    const sn = this.net.serverNow();
    if (this.phase === 'start' && this.view !== 'lobby') {
      const left = Math.ceil((this.goAt - sn) / 1000);
      if (left > 0) {
        this.hud.startCount(Math.min(left, TDM.START_SECONDS), tr(`6 ضد 6 • أول فريق يصل ${this.lim} قتلة يفوز`, `6v6 • first team to ${this.lim} kills wins`));
        if (left !== this.lastBeep && left <= 3) { this.lastBeep = left; sfx.beep(false); }
      } else { this.phase = 'play'; this.goShownUntil = now + 1000; sfx.beep(true); }
    }
    if (this.phase === 'play') this.hud.startCount(now < this.goShownUntil && this.view === 'play' ? 0 : null);
    if (this.view === 'end' && this.endV) this.hud.endTick(Math.max(0, Math.ceil((this.endAt2 - now) / 1000)));
    if (this.view === 'dead' && this.respawnAt) this.hud.deathTick(Math.max(0, Math.ceil((this.respawnAt - sn) / 1000)));
  }

  private updateCamera(dt: number, moving: number) {
    const cam = this.camera, me = this.me;
    if (this.view === 'lobby' || this.view === 'end' || (this.view === 'dead' && !this.hasBody)) {
      // slow fly-over of the map
      this.orbitT += dt * 0.035;
      const R = this.mapDef.half * 0.72;
      cam.position.set(Math.sin(this.orbitT) * R, this.mapDef.half * 0.6, Math.cos(this.orbitT) * R);
      cam.lookAt(0, 0, 0);
      this.setFov(this.baseFov, dt);
      return;
    }
    if (this.view === 'dead') {
      // death cam: rise above the body, then turn to whoever killed you
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 1.6), ease = k * (2 - k);
      this.v2.set(me.x + Math.sin(me.yaw) * 2.4 * ease, me.y + C.EYE_H + 2.2 * ease, me.z + Math.cos(me.yaw) * 2.4 * ease);
      const hit = this.world.raycast(me.x, me.y + C.EYE_H, me.z, 0, 1, 0, 2.6);
      if (hit < 2.6) this.v2.y = Math.min(this.v2.y, me.y + C.EYE_H + hit - 0.3);
      cam.position.lerp(this.v2, Math.min(1, dt * 4));
      const kr = this.remotes.get(this.killerId);
      if (kr?.seen && this.deadT > 0.9) this.v3.set(kr.x, kr.y + 1.2, kr.z); else this.v3.set(me.x, me.y + 0.4, me.z);
      this.lookAt.lerp(this.v3, Math.min(1, dt * 3));
      cam.lookAt(this.lookAt);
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

  private updateWorld(dt: number) {
    this.fx.update(dt, this.camera.position);
    this.map?.update?.(dt, this.camera);
    this.map?.setFocus?.(this.camera.position.x, this.camera.position.z);
    const fwd = this.v.set(0, 0, -1).applyQuaternion(this.camera.quaternion), cp = this.camera.position;
    sfx.listener(cp.x, cp.y, cp.z, fwd.x, fwd.y, fwd.z);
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

  /** scoreboard rows: everyone in the match, sorted by the HUD per team */
  private boardView() {
    const rows: BoardRow[] = [];
    for (const [id, m] of this.roster) {
      const alive = id === this.myId ? this.alive : !!this.remotes.get(id)?.alive;
      rows.push([id, m.name, m.team, m.k, m.d, m.a, m.s, alive, m.bot]);
    }
    return { me: this.myId, myTeam: this.myTeam, sc: this.sc, lim: this.lim, secs: this.secsLeft(), rows };
  }
  private secsLeft() {
    const sn = this.net.serverNow();
    return this.phase === 'start' ? (this.endAt - this.goAt) / 1000 : Math.max(0, (this.endAt - sn) / 1000);
  }

  private updateHud(now: number, moving: number) {
    const h = this.hud, sn = this.net.serverNow();
    h.net(this.net.ping, this.net.state, this.fps, this.settings.showFps);
    if (this.view === 'lobby' || this.view === 'end') return;
    h.scoreTop(this.sc[this.myTeam], this.sc[1 - this.myTeam], this.lim, this.secsLeft(), this.myTeam);
    const mine = this.roster.get(this.myId);
    h.kd(mine?.k ?? 0, mine?.d ?? 0);
    // minimap: teammates always; enemies while they fire, or all of them during your team's radar sweep
    const radar = this.radarUntil[this.myTeam] > sn;
    h.radar(radar);
    this.marks.length = 0;
    for (const r of this.remotes.values()) {
      if (!r.alive || !r.seen) continue;
      if (r.ally) this.marks.push({ x: r.x, z: r.z, ally: true, yaw: r.yaw });
      else if (radar || now - r.firedAt < TDM.FIRE_REVEAL_MS) this.marks.push({ x: r.x, z: r.z, ally: false });
    }
    h.minimap(this.me, this.marks);
    // scoreboard: hold Tab (desktop) or the board button (touch); refreshed a few times a second
    const boardOpen = (this.input.boardHeld || this.boardToggle) && !this.paused;
    if (boardOpen !== h.boardOpen || (boardOpen && now - this.boardT > 250)) { this.boardT = now; h.board(boardOpen, boardOpen ? this.boardView() : null); }
    if (this.view === 'play' && this.inv) {
      h.vitals(this.hp);
      h.protect(this.alive && this.protUntil > sn);
      const sl = this.inv.sl.map((s, i) => [s[0], this.mags[i]] as [number, number]);
      const rf = this.reloadUntil ? Math.min(1, (now - this.reloadStart) / Math.max(1, this.reloadUntil - this.reloadStart)) : -1;
      h.weapons(sl, this.cur, this.res, rf);
      h.stance(this.stance); h.adsBtn(this.input.adsToggle);
      const w = this.weapon();
      const spreadPx = (this.spread(moving * C.RUN_SPEED) / Math.tan((this.fov * Math.PI) / 360)) * innerHeight * 0.5;
      h.crosshair(Math.min(80, spreadPx), !!w && this.alive && this.adsT < 0.4 && this.runT < 0.5 && !this.paused && !boardOpen);
      h.scope(this.alive && this.wIdx() === 2 && this.adsT > 0.92);
    }
  }

  private render(dt: number, moving: number) {
    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (!this.vm) return;
    const show = this.view === 'play' && this.alive;
    this.vm.update(dt, {
      move: Math.min(1, moving * 1.4), run: this.runT, ads: this.adsT, air: !this.me.onGround,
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
    const moving = this.updateLocal(dt, now, a);
    this.updateRemotes(dt);
    this.updatePhase(now);
    this.updateCamera(dt, moving);
    this.updateWorld(dt);
    this.sendInput(now);
    this.updateHud(now, moving);
    this.render(dt, moving);
    this.perf(dt, now);
  };

  /** test/debug snapshot (also used by the browser tests) */
  debugState() {
    const info = this.renderer.info;
    const mine = this.roster.get(this.myId);
    return {
      phase: this.phase, view: this.view, alive: this.alive, inMatch: this.inMatch, myId: this.myId, team: this.myTeam, sc: [...this.sc],
      kills: mine?.k ?? 0, deaths: mine?.d ?? 0, hp: this.hp, cls: this.cls, prot: this.protUntil > this.net.serverNow(),
      me: { x: this.me.x, y: this.me.y, z: this.me.z, yaw: this.me.yaw }, inv: this.inv, cur: this.cur, mags: [...this.mags], res: [...this.res],
      remotes: this.remotes.size, allies: [...this.remotes.values()].filter((r) => r.ally).length, roster: this.roster.size,
      fps: this.fps, quality: this.quality, dynScale: this.dynScale, net: this.net.state, ping: this.net.ping,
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
    this.fx.ambient(false);
    this.mapToken++; this.map?.dispose(); this.map = null;
    if (this.vm) { disposeDeep(this.vm.scene); this.vm = null; }
    disposeDeep(this.scene);
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }
}
