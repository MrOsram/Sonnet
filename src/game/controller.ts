import { aiHook, diplomacy, diplomacyTick } from './ai';
import type { DipAction } from './ai';
import { sfx } from './audio';
import { BUILDINGS, RES_INFO, UNITS } from './data';
import type { Cost, Res } from './data';
import {
  canInstallPwa, enterFullscreenLandscape, fullscreenAvailable, isFullscreen,
  isMobilePortrait, isStandalonePwa, onFullscreenChange, onInstallAvail,
  onOrientationChange, toggleFullscreenLandscape, triggerInstallPwa,
} from './fullscreen';
import { AssetLib } from './render/assets';
import { Engine, QUALITY } from './render/engine';
import {
  DEFAULT_SETTINGS, deleteSlot, downloadSave, listSlots, loadSettings,
  loadSlot, saveSlot, storeSettings, unpack,
} from './save';
import type { Settings, SlotInfo } from './save';
import { Sim } from './sim';
import type { Building, LogEntry, NewGameOpts, Stance, Stats, Team, Unit } from './sim';

export interface HudSnap {
  phase: 'loading' | 'menu' | 'playing';
  loadP: number; loadLabel: string;
  usingFallback: boolean; failedCount: number;
  team?: Team; stats?: Stats;
  time: number; tod: number; speed: number; paused: boolean; state: 'playing' | 'won' | 'lost';
  drought: boolean;
  place: string | null; turn: number; amove: boolean; demolishMode: boolean;
  touchMode: 'pan' | 'box' | 'order';
  selUnits: { id: number; type: string; hp: number; maxHp: number; kills: number; stance: Stance }[];
  selStance: Stance;
  selBuilding: Building | null;
  groups: number[];
  teams: Team[];
  statsAll: Stats[];
  log: LogEntry[];
  priceMult: Record<string, number>;
  slots: SlotInfo[];
  settings: Settings;
  toast: { msg: string; kind: string; id: number } | null;
  offline: { seconds: number; delta: Partial<Record<Res, number>> } | null;
  fps: number;
  advisor: { text: string; tone: 'tip' | 'warn' | 'good' } | null;
  fullscreen: boolean;
  fullscreenSupported: boolean;
  standalone: boolean;
  portrait: boolean;
  canInstall: boolean;
}

export class Controller {
  canvas: HTMLCanvasElement; overlay: HTMLCanvasElement; minimap: HTMLCanvasElement | null = null;
  boxEl: HTMLDivElement | null = null;
  engine!: Engine; lib!: AssetLib; sim: Sim | null = null;
  settings: Settings = loadSettings();
  phase: HudSnap['phase'] = 'loading';
  loadP = 0; loadLabel = 'آماده‌سازی موتور سه‌بعدی...';

  place: string | null = null; turn = 0; amove = false; demolishMode = false;
  touchMode: 'pan' | 'box' | 'order' = 'pan';
  selected = new Set<number>(); selBuilding = 0;
  groups: Set<number>[] = [new Set(), new Set(), new Set(), new Set()];
  slots: SlotInfo[] = [];
  toast: HudSnap['toast'] = null; toastId = 0; toastTimer: number | null = null;
  offline: HudSnap['offline'] = null;

  keys = new Set<string>();
  pts = new Map<number, { x: number; y: number }>();
  prevPts = new Map<number, { x: number; y: number }>();
  drag: {
    kind: 'none' | 'pan' | 'rot' | 'box' | 'line' | 'pinch';
    sx: number; sy: number; gx: number; gz: number;
    lastD: number; lastA: number; moved: boolean;
  } = { kind: 'none', sx: 0, sy: 0, gx: 0, gz: 0, lastD: 0, lastA: 0, moved: false };
  hover: { x: number; z: number } | null = null;
  lastTap = { t: 0, x: 0, y: 0, uid: 0 };

  fullscreen = isFullscreen();
  portrait = isMobilePortrait();
  canInstall = canInstallPwa();

  raf = 0; last = 0; snapT = 0; autoT = 90; dipT = 30; fps = 60; fpsAcc = 0; fpsN = 0;
  lastAlertPos: { x: number; z: number } | null = null;
  onSnap: (s: HudSnap) => void;
  unsubSim: (() => void) | null = null;
  unsubEnv: (() => void)[] = [];
  disposed = false;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, onSnap: (s: HudSnap) => void) {
    this.canvas = canvas; this.overlay = overlay; this.onSnap = onSnap;
  }

  async start() {
    this.emit();
    sfx.setVolume(this.settings.volume);
    sfx.setMusic(this.settings.music);
    const maxAniso = /Mobi|Android/i.test(navigator.userAgent) ? 4 : 8;
    this.lib = await AssetLib.load((p, label) => {
      this.loadP = p; this.loadLabel = label; this.emit();
    }, maxAniso);
    if (this.disposed) return;

    const q = QUALITY[this.settings.quality] || QUALITY.medium;
    this.engine = new Engine(this.canvas, this.overlay, this.lib, q);
    this.engine.todMode = this.settings.todMode;
    this.engine.showFloats = this.settings.showFloats;
    this.resize();
    this.slots = await listSlots().catch(() => []);
    this.bindInput();

    // Load an illuminated living oasis citadel behind the Start Menu!
    const showcase = Sim.createShowcase(4242);
    this.sim = showcase;
    this.engine.setSim(showcase, true);
    this.phase = 'menu';
    this.emit();

    this.last = performance.now();
    const loop = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
      this.last = now;
      this.fpsAcc += dt; this.fpsN++;
      if (this.fpsAcc >= 0.5) { this.fps = Math.round(this.fpsN / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; }

      if (this.phase === 'playing' && this.sim) {
        this.stepCamera(dt);
        this.sim.step(dt);
        if (!this.sim.paused && this.sim.state === 'playing') {
          this.dipT -= dt * this.sim.speed;
          if (this.dipT <= 0) { this.dipT = 28; diplomacyTick(this.sim); }
        }
        if (this.settings.autosave && this.sim.state === 'playing' && !this.sim.paused) {
          this.autoT -= dt;
          if (this.autoT <= 0) {
            this.autoT = 90;
            saveSlot('auto', this.sim).then(() => listSlots().then((s) => { this.slots = s; })).catch(() => {});
          }
        }
        this.engine.selected = this.selected;
        this.engine.selBuilding = this.selBuilding;
        this.engine.frame(dt);
        if (this.minimap) {
          const ctx = this.minimap.getContext('2d');
          if (ctx) this.engine.drawMinimap(ctx, this.minimap.width);
        }
        this.snapT -= dt;
        if (this.snapT <= 0) { this.snapT = 0.22; this.emit(); }
      } else if (this.phase === 'menu' && this.sim) {
        // Gentle ambient life on the menu showcase citadel
        this.sim.step(dt * 0.65);
        this.engine.frame(dt);
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  resize() {
    if (!this.engine) return;
    const r = this.canvas.parentElement!.getBoundingClientRect();
    this.engine.resize(Math.max(1, r.width), Math.max(1, r.height));
  }

  // ───────────────────────── fullscreen & PWA ─────────────────────────
  async enterFullscreen() {
    this.fullscreen = await enterFullscreenLandscape();
    this.resize();
    this.emit();
  }
  async toggleFullscreen() {
    this.fullscreen = await toggleFullscreenLandscape();
    this.resize();
    this.emit();
  }
  async installPwa() {
    const ok = await triggerInstallPwa();
    if (ok) this.notify('برنامه لالاموز کروسیدر با موفقیت نصب شد!', 'good');
    this.canInstall = canInstallPwa();
    this.emit();
  }

  // ───────────────────────── game lifecycle ─────────────────────────
  private attachSim(sim: Sim) {
    this.unsubSim?.();
    this.sim = sim;
    sim.hooks = [aiHook];
    this.selected.clear(); this.selBuilding = 0;
    this.groups.forEach((g) => g.clear());
    this.place = null; this.amove = false; this.demolishMode = false;
    this.lastAlertPos = null;
    this.engine.clearGhosts();
    this.engine.setSim(sim, false);
    this.unsubSim = sim.on((e) => {
      const cam = this.engine.camera.position;
      const d = Math.hypot(e.x - cam.x, e.z - cam.z);
      const near = Math.max(0, Math.min(1, 1 - d / 82));
      if (e.type === 'hit') sfx.play(e.kind === 'boom' ? 'boom' : 'hit', near);
      else if (e.type === 'shot') sfx.play('shot', near * 0.7);
      else if (e.type === 'fire') sfx.play('fire', near);
      else if (e.type === 'trap') sfx.play('trap', near);
      else if (e.type === 'stone') sfx.play('stone', near);
      else if (e.type === 'die') sfx.play('die', near * 0.55);
      else if (e.type === 'build' && e.team === 0) sfx.play('build', 0.9);
      else if (e.type === 'destroy' && e.kind !== 'quiet') sfx.play('destroy', Math.max(0.2, near));
      else if (e.type === 'horn') sfx.play('horn', 1);
      else if (e.type === 'victory') { sfx.play('victory', 1); this.emit(); }
      else if (e.type === 'defeat') { sfx.play('defeat', 1); this.emit(); }
      else if (e.type === 'alert') { this.lastAlertPos = { x: e.x, z: e.z }; }
    });
    this.phase = 'playing';
    this.autoT = 90; this.dipT = 28;
    this.emit();
  }

  newGame(o: NewGameOpts) {
    sfx.init();
    void this.enterFullscreen();
    const sim = Sim.create(o);
    this.offline = null;
    this.attachSim(sim);
    this.notify('قلعه آماده است! چوب‌بر و مزرعه بسازید و سپاه آماده کنید.', 'good');
  }

  async openSlot(id: string) {
    sfx.init();
    void this.enterFullscreen();
    try {
      const sim = await loadSlot(id);
      const elapsed = sim.savedAt ? (Date.now() - sim.savedAt) / 1000 : 0;
      this.offline = elapsed > 60 ? sim.simulateOffline(elapsed) : null;
      this.attachSim(sim);
      this.notify('ذخیره با موفقیت بارگذاری شد', 'good');
    } catch (e: any) {
      this.notify(e?.message || 'خطا در بارگذاری', 'bad');
    }
  }

  async saveTo(id: string, name?: string) {
    if (!this.sim || this.phase !== 'playing') return;
    try {
      await saveSlot(id, this.sim, name);
      this.slots = await listSlots();
      this.notify('بازی ذخیره شد ✓', 'good');
      sfx.play('good');
      this.emit();
    } catch {
      this.notify('خطا در ذخیره‌سازی (حافظه مرورگر پر است؟)', 'bad');
    }
  }

  async delSlot(id: string) {
    await deleteSlot(id);
    this.slots = await listSlots();
    this.emit();
  }

  exportSave() {
    if (!this.sim || this.phase !== 'playing') return;
    downloadSave(this.sim);
    this.notify('فایل ذخیره دانلود شد', 'good');
  }

  async importSave(file: File) {
    sfx.init();
    try {
      const sim = unpack(await file.text());
      const elapsed = sim.savedAt ? (Date.now() - sim.savedAt) / 1000 : 0;
      this.offline = elapsed > 60 ? sim.simulateOffline(elapsed) : null;
      this.attachSim(sim);
      this.notify('فایل ذخیره وارد شد', 'good');
    } catch (e: any) {
      this.notify(e?.message || 'فایل ذخیره نامعتبر است', 'bad');
    }
  }

  backToMenu() {
    if (this.sim && this.phase === 'playing' && this.settings.autosave && this.sim.state === 'playing') {
      saveSlot('auto', this.sim).then(() => listSlots().then((s) => { this.slots = s; this.emit(); })).catch(() => {});
    }
    this.unsubSim?.();
    const showcase = Sim.createShowcase(4242);
    this.sim = showcase;
    this.engine.clearGhosts();
    this.engine.setSim(showcase, true);
    this.phase = 'menu';
    this.emit();
  }

  // ───────────────────────── commands ─────────────────────────
  setPlace(type: string | null) {
    sfx.init(); sfx.play('click');
    this.place = type; this.amove = false; this.demolishMode = false;
    if (!type) this.engine.clearGhosts();
    else { this.selBuilding = 0; this.selected.clear(); }
    this.emit();
  }
  toggleDemolish() {
    sfx.init(); sfx.play('click');
    this.demolishMode = !this.demolishMode;
    this.place = null; this.amove = false;
    this.engine.clearGhosts();
    this.emit();
  }
  rotateBuild() { this.turn = (this.turn + 1) & 3; sfx.play('click'); this.updateGhost(); this.emit(); }
  setSpeed(sp: number) { if (this.sim) { this.sim.speed = sp; this.sim.paused = false; sfx.play('click'); this.emit(); } }
  togglePause() { if (this.sim) { this.sim.paused = !this.sim.paused; sfx.play('click'); this.emit(); } }
  setTax(i: number) { if (this.sim) { this.sim.teams[0].tax = i; this.sim.calcStats(0); sfx.play('click'); this.emit(); } }
  setRation(i: number) { if (this.sim) { this.sim.teams[0].ration = i; this.sim.calcStats(0); sfx.play('click'); this.emit(); } }
  setTouchMode(m: HudSnap['touchMode']) { this.touchMode = m; this.place = null; this.demolishMode = false; this.engine.clearGhosts(); sfx.play('click'); this.emit(); }

  setStance(st: Stance) {
    if (!this.sim || !this.selected.size) return;
    this.sim.setStance(Array.from(this.selected), st);
    sfx.play('click');
    this.emit();
  }

  train(type: string) {
    if (!this.sim || !this.selBuilding) return;
    sfx.init();
    if (this.sim.queueUnit(0, this.selBuilding, type)) sfx.play('coin');
    else { sfx.play('warn'); this.notify('منابع یا جمعیت کافی نیست (صف حداکثر ۸)', 'warn'); }
    this.emit();
  }
  cancelQueue(idx: number) {
    if (!this.sim || !this.selBuilding) return;
    if (this.sim.cancelQueue(0, this.selBuilding, idx)) {
      sfx.play('click');
      this.notify('سفارش لغو و منابع بازگردانده شد', 'info');
      this.emit();
    }
  }
  repair() {
    if (!this.sim || !this.selBuilding) return;
    if (this.sim.repair(0, this.selBuilding)) { sfx.play('build'); this.notify('ساختمان تعمیر شد ✓', 'good'); }
    else { sfx.play('warn'); this.notify('منابع کافی نیست یا ساختمان سالم است', 'warn'); }
    this.emit();
  }
  demolish() {
    if (!this.sim || !this.selBuilding) return;
    const b = this.sim.B.get(this.selBuilding);
    if (!b || b.team !== 0 || b.type === 'keep') return;
    this.sim.demolish(0, b.id);
    this.selBuilding = 0; sfx.play('place');
    this.notify('تخریب شد (۶۰٪ منابع بازگشت)', 'info');
    this.emit();
  }
  ignitePitch(id?: number) {
    if (!this.sim) return;
    const bid = id ?? this.selBuilding;
    const b = this.sim.B.get(bid);
    if (!b || b.team !== 0 || b.type !== 'pitchditch') return;
    const c = this.sim.center(b);
    this.sim.ignitePitch(c.x, c.z, 2.2);
    sfx.play('fire');
    this.notify('🔥 خندق قیر شعله‌ور شد!', 'warn');
    this.emit();
  }
  igniteAllPitch() {
    if (!this.sim) return;
    let n = 0;
    for (const b of this.sim.B.values()) {
      if (b.team === 0 && b.type === 'pitchditch' && b.prog >= 1 && b.pitchFire <= 0) {
        const c = this.sim.center(b);
        this.sim.ignitePitch(c.x, c.z, 2.2);
        n++;
      }
    }
    if (n > 0) { sfx.play('fire'); this.notify('🔥 همه خندق‌های قیر روشن شدند!', 'warn'); }
    else this.notify('خندق قیر آماده‌ای یافت نشد', 'info');
    this.emit();
  }
  expand() {
    if (!this.sim) return;
    const t = this.sim.teams[0];
    const lvl = Math.round((t.territory - 26) / 5);
    const cost = 240 * (lvl + 1);
    const ok = this.sim.expand(0);
    if (ok) this.notify(`قلمرو گسترش یافت! (شعاع ${t.territory})`, 'good');
    else this.notify(lvl >= 5 ? 'قلمرو به بیشینه رسیده است' : `برای گسترش قلمرو ${cost} طلا لازم است`, 'warn');
    sfx.play(ok ? 'good' : 'warn');
    this.emit();
  }
  trade(res: Res, qty: number, buy: boolean) {
    if (!this.sim) return;
    const r = this.sim.trade(0, res, qty, buy);
    this.notify(r.msg, r.ok ? 'good' : 'warn');
    sfx.play(r.ok ? 'coin' : 'warn');
    this.emit();
  }
  dip(to: number, action: DipAction) {
    if (!this.sim) return;
    const msg = diplomacy(this.sim, 0, to, action);
    this.notify(msg, action === 'war' ? 'bad' : 'info');
    sfx.play(action === 'war' ? 'horn' : action === 'ally' ? 'victory' : 'click');
    this.emit();
  }
  centerKeep() {
    if (!this.sim) return;
    const k = this.sim.keepOf(0);
    if (k) { const c = this.sim.center(k); this.engine.setView(c.x, c.z); sfx.play('click'); }
  }
  jumpLastAlert() {
    if (this.lastAlertPos) { this.engine.setView(this.lastAlertPos.x, this.lastAlertPos.z); sfx.play('click'); }
  }
  selectArmy() {
    if (!this.sim) return;
    this.selected.clear();
    for (const u of this.sim.U.values()) if (u.team === 0 && u.mode !== 'dead' && UNITS[u.type].role !== 'civil') this.selected.add(u.id);
    this.selBuilding = 0; sfx.play('click');
    if (this.selected.size === 0) this.notify('هنوز نیروی نظامی ندارید', 'info');
    this.emit();
  }
  assignGroup(idx: number) {
    if (idx < 0 || idx >= 4) return;
    this.groups[idx] = new Set(this.selected);
    sfx.play('click');
    if (this.selected.size) this.notify(`گروه ${idx + 1} ثبت شد (${this.selected.size} نیرو)`, 'info');
    this.emit();
  }
  recallGroup(idx: number) {
    if (!this.sim || idx < 0 || idx >= 4) return;
    const live = new Set<number>();
    let sx = 0, sz = 0;
    for (const id of this.groups[idx]) {
      const u = this.sim.U.get(id);
      if (u && u.mode !== 'dead' && u.team === 0) { live.add(id); sx += u.x; sz += u.z; }
    }
    this.groups[idx] = live;
    if (!live.size) { this.notify(`گروه ${idx + 1} خالی است`, 'info'); return; }
    this.selected = new Set(live);
    this.selBuilding = 0;
    this.engine.setView(sx / live.size, sz / live.size);
    sfx.play('click');
    this.emit();
  }
  retreat() {
    if (!this.sim || !this.selected.size) return;
    const k = this.sim.keepOf(0); if (!k) return;
    const c = this.sim.center(k);
    this.sim.orderMove(Array.from(this.selected), c.x, c.z + 3, 'retreat');
    this.engine.addCmdPing(c.x, c.z + 3, '#60a5fa');
    sfx.play('order');
    this.notify('فرمان عقب‌نشینی به قلعه', 'info');
  }
  guard() {
    if (!this.sim || !this.selected.size) return;
    this.sim.orderGuard(Array.from(this.selected));
    sfx.play('order');
    this.notify('حالت نگهبانی فعال شد', 'info');
  }
  toggleAmove() { this.amove = !this.amove; this.place = null; this.demolishMode = false; this.engine.clearGhosts(); sfx.play('click'); this.emit(); }
  minimapJump(nx: number, ny: number) { if (this.sim) this.engine.setView(nx * this.sim.N, ny * this.sim.N); }

  applySettings(patch: Partial<Settings>) {
    const prevQ = this.settings.quality;
    this.settings = { ...this.settings, ...patch };
    storeSettings(this.settings);
    sfx.setVolume(this.settings.volume);
    sfx.setMusic(this.settings.music);
    if (this.engine) {
      this.engine.todMode = this.settings.todMode;
      this.engine.showFloats = this.settings.showFloats;
      if (patch.quality && patch.quality !== prevQ) {
        this.engine.applyQuality(QUALITY[patch.quality] || QUALITY.medium);
        this.notify('کیفیت گرافیکی اعمال شد ✓', 'good');
      }
    }
    this.emit();
  }
  dismissOffline() { this.offline = null; this.emit(); }
  notify(msg: string, kind: 'info' | 'warn' | 'good' | 'bad' = 'info') {
    this.toast = { msg, kind, id: ++this.toastId };
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toast = null; this.emit(); }, 3200);
    this.emit();
  }

  // ───────────────────────── input (mouse + accurate per-pointer touch) ─────────────────────────
  bindInput() {
    const cv = this.canvas;
    const onResize = () => this.resize();
    const ro = new ResizeObserver(onResize); ro.observe(cv.parentElement!);

    this.unsubEnv.push(
      () => ro.disconnect(),
      onFullscreenChange((on) => { this.fullscreen = on; this.resize(); this.emit(); }),
      onOrientationChange((p) => { this.portrait = p; this.resize(); this.emit(); }),
      onInstallAvail((a) => { this.canInstall = a; this.emit(); }),
    );

    const onDown = (e: PointerEvent) => {
      if (this.phase !== 'playing' || !this.sim) return;
      sfx.init();
      cv.setPointerCapture(e.pointerId);
      const pt = { x: e.clientX, y: e.clientY };
      this.pts.set(e.pointerId, pt);
      this.prevPts.set(e.pointerId, { ...pt });

      if (this.pts.size === 2) {
        const [a, b] = Array.from(this.pts.values());
        this.drag = {
          kind: 'pinch', sx: 0, sy: 0, gx: 0, gz: 0,
          lastD: Math.hypot(a.x - b.x, a.y - b.y),
          lastA: Math.atan2(b.y - a.y, b.x - a.x),
          moved: true,
        };
        if (this.boxEl) this.boxEl.style.display = 'none';
        return;
      }

      const touch = e.pointerType === 'touch';
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, gx: 0, gz: 0, lastD: 0, lastA: 0, moved: false };
        return;
      }
      if (e.button === 2) {
        this.drag = { kind: 'rot', sx: e.clientX, sy: e.clientY, gx: 0, gz: 0, lastD: 0, lastA: 0, moved: false };
        return;
      }

      const g = this.engine.groundAt(e.clientX, e.clientY);
      if (this.place && g) {
        const def = BUILDINGS[this.place];
        if (def.lineBuild) {
          this.drag = { kind: 'line', sx: e.clientX, sy: e.clientY, gx: Math.floor(g.x), gz: Math.floor(g.z), lastD: 0, lastA: 0, moved: false };
          this.hover = g; this.updateGhost();
          return;
        }
        if (touch) {
          this.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, gx: g.x, gz: g.z, lastD: 0, lastA: 0, moved: false };
          this.hover = g; this.updateGhost();
          return;
        }
        this.tryPlaceAt(g.x, g.z);
        return;
      }
      if (touch) {
        this.drag = { kind: this.touchMode === 'box' ? 'box' : 'pan', sx: e.clientX, sy: e.clientY, gx: 0, gz: 0, lastD: 0, lastA: 0, moved: false };
      } else {
        this.drag = { kind: 'box', sx: e.clientX, sy: e.clientY, gx: 0, gz: 0, lastD: 0, lastA: 0, moved: false };
      }
    };

    const onMove = (e: PointerEvent) => {
      if (this.phase !== 'playing' || !this.sim) return;
      const prev = this.prevPts.get(e.pointerId) || { x: e.clientX, y: e.clientY };
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      this.prevPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pts.has(e.pointerId)) this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.drag.kind === 'pinch' && this.pts.size >= 2) {
        const [a, b] = Array.from(this.pts.values());
        const d = Math.hypot(a.x - b.x, a.y - b.y), an = Math.atan2(b.y - a.y, b.x - a.x);
        if (this.drag.lastD > 0) this.engine.zoom(this.drag.lastD / Math.max(10, d));
        let da = an - this.drag.lastA;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        this.engine.rotate(da * 0.9);
        this.drag.lastD = d; this.drag.lastA = an;
        return;
      }
      if (this.drag.kind === 'pan') {
        if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 8) this.drag.moved = true;
        if (this.drag.moved) this.engine.panScreen(dx, dy);
        return;
      }
      if (this.drag.kind === 'rot') {
        if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 6) this.drag.moved = true;
        if (this.drag.moved) { this.engine.rotate(-dx * 0.0068); this.engine.tilt(dy * 0.0045); }
        return;
      }
      if (this.drag.kind === 'box') {
        if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 7) this.drag.moved = true;
        if (this.drag.moved && this.boxEl) {
          const r = cv.getBoundingClientRect();
          const ax = Math.min(this.drag.sx, e.clientX) - r.left, ay = Math.min(this.drag.sy, e.clientY) - r.top;
          Object.assign(this.boxEl.style, {
            display: 'block', left: ax + 'px', top: ay + 'px',
            width: Math.abs(e.clientX - this.drag.sx) + 'px', height: Math.abs(e.clientY - this.drag.sy) + 'px',
          });
        }
        return;
      }
      if (this.place) {
        this.hover = this.engine.groundAt(e.clientX, e.clientY);
        this.updateGhost();
      }
    };

    const onUp = (e: PointerEvent) => {
      const had = this.pts.delete(e.pointerId);
      this.prevPts.delete(e.pointerId);
      if (!had || this.phase !== 'playing' || !this.sim) return;
      const d = this.drag;
      if (this.boxEl) this.boxEl.style.display = 'none';
      if (d.kind === 'pinch') { if (this.pts.size === 0) d.kind = 'none'; return; }

      if (d.kind === 'line' && this.place) {
        const g = this.engine.groundAt(e.clientX, e.clientY);
        if (g) {
          const pts = lineTiles(d.gx, d.gz, Math.floor(g.x), Math.floor(g.z));
          let placed = 0, lastErr = '';
          for (const [x, z] of pts) {
            const chk = this.sim.canPlace(0, this.place, x, z, this.turn);
            if (chk.ok && this.sim.place(0, this.place, x, z, this.turn)) placed++;
            else if (chk.reason) lastErr = chk.reason;
          }
          if (placed) {
            sfx.play('place');
            if (placed > 1) this.notify(`${placed}× ${BUILDINGS[this.place].name} ساخته شد`, 'good');
          } else if (lastErr) {
            sfx.play('warn'); this.notify(lastErr, 'warn');
          }
          this.emit();
        }
      } else if (d.kind === 'rot' && !d.moved) {
        if (this.place || this.demolishMode || this.amove) {
          this.place = null; this.demolishMode = false; this.amove = false;
          this.engine.clearGhosts(); this.emit();
        } else this.issueOrder(e.clientX, e.clientY, false);
      } else if (d.kind === 'box' && d.moved) {
        const us = this.engine.unitsInRect(d.sx, d.sy, e.clientX, e.clientY, (u) => u.team === 0 && UNITS[u.type].role !== 'civil');
        if (!e.shiftKey) this.selected.clear();
        for (const u of us) this.selected.add(u.id);
        this.selBuilding = 0; sfx.play('click'); this.emit();
      } else if (!d.moved) {
        if (this.place) {
          const g = this.engine.groundAt(e.clientX, e.clientY);
          if (g) this.tryPlaceAt(g.x, g.z);
        } else if (this.demolishMode) {
          const g = this.engine.groundAt(e.clientX, e.clientY);
          if (g) {
            const tx = Math.floor(g.x), tz = Math.floor(g.z);
            const id = this.sim.map.inb(tx, tz) ? this.sim.occ[tz * this.sim.N + tx] : 0;
            const b = id ? this.sim.B.get(id) : null;
            if (b && b.team === 0 && b.type !== 'keep') {
              this.sim.demolish(0, b.id);
              sfx.play('place');
              this.notify(`${BUILDINGS[b.type].name} تخریب شد`, 'info');
              this.emit();
            }
          }
        } else if (this.amove) {
          this.issueOrder(e.clientX, e.clientY, true);
          this.amove = false; this.emit();
        } else if (e.pointerType === 'touch' && this.touchMode === 'order' && this.selected.size) {
          this.issueOrder(e.clientX, e.clientY, false);
        } else {
          this.tapSelect(e.clientX, e.clientY, e.shiftKey, e.pointerType === 'touch');
        }
      }
      d.kind = 'none';
      this.updateGhost();
    };

    const onWheel = (e: WheelEvent) => {
      if (this.phase !== 'playing') return;
      e.preventDefault();
      this.engine.zoom(Math.exp(e.deltaY * 0.0011));
    };
    const onCtx = (e: MouseEvent) => e.preventDefault();

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if (e.type === 'keyup') { this.keys.delete(k); return; }
      this.keys.add(k);
      if (k === 'f') { e.preventDefault(); void this.toggleFullscreen(); return; }
      if (this.phase !== 'playing' || !this.sim) return;

      // Control groups: Ctrl+1..4 assign, Shift+1..4 recall
      if (['1', '2', '3', '4'].includes(k) && (e.ctrlKey || e.metaKey)) {
        e.preventDefault(); this.assignGroup(+k - 1); return;
      }
      if (['1', '2', '3', '4'].includes(e.code.replace('Digit', '')) && e.shiftKey) {
        e.preventDefault(); this.recallGroup(+e.code.replace('Digit', '') - 1); return;
      }

      if (k === 'escape') { this.place = null; this.amove = false; this.demolishMode = false; this.selected.clear(); this.selBuilding = 0; this.engine.clearGhosts(); this.emit(); }
      else if (k === 'r' && this.place) this.rotateBuild();
      else if (k === ' ') { e.preventDefault(); this.togglePause(); }
      else if (k === '1') this.setSpeed(1);
      else if (k === '2') this.setSpeed(2);
      else if (k === '3') this.setSpeed(4);
      else if (k === '4') this.setSpeed(8);
      else if (k === 'h') this.centerKeep();
      else if (k === 'a' && this.selected.size) this.toggleAmove();
      else if (k === 'g' && this.selected.size) this.guard();
      else if (k === 'delete' || k === 'backspace') this.demolish();
    };

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('contextmenu', onCtx);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    const onBlur = () => this.keys.clear();
    window.addEventListener('blur', onBlur);

    this.unsubEnv.push(() => {
      cv.removeEventListener('pointerdown', onDown);
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerup', onUp);
      cv.removeEventListener('pointercancel', onUp);
      cv.removeEventListener('wheel', onWheel);
      cv.removeEventListener('contextmenu', onCtx);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
    });
  }

  stepCamera(dt: number) {
    let fx = 0, fz = 0;
    const k = this.keys;
    if (k.has('w') || k.has('arrowup')) fz += 1;
    if (k.has('s') || k.has('arrowdown')) fz -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (fx || fz) this.engine.panKeys(fx, fz, dt);
    if (k.has('q')) this.engine.rotate(1.65 * dt);
    if (k.has('e')) this.engine.rotate(-1.65 * dt);
  }

  tryPlaceAt(gx: number, gz: number) {
    if (!this.sim || !this.place) return;
    const def = BUILDINGS[this.place], [w, d] = this.sim.dims(def, this.turn);
    const x = Math.round(gx - w / 2), z = Math.round(gz - d / 2);
    const chk = this.sim.canPlace(0, this.place, x, z, this.turn);
    if (!chk.ok) { sfx.play('warn'); this.notify(chk.reason || 'امکان ساخت اینجا نیست', 'warn'); return; }
    this.sim.place(0, this.place, x, z, this.turn);
    sfx.play('place');
    this.updateGhost();
    this.emit();
  }

  updateGhost() {
    if (!this.sim || !this.place || !this.hover) { this.engine?.clearGhosts(); return; }
    const def = BUILDINGS[this.place];
    if (this.drag.kind === 'line' && def.lineBuild) {
      const pts = lineTiles(this.drag.gx, this.drag.gz, Math.floor(this.hover.x), Math.floor(this.hover.z));
      let okCount = 0;
      const list = pts.map(([x, z]) => {
        const ok = this.sim!.canPlace(0, this.place!, x, z, this.turn).ok;
        if (ok) okCount++;
        return { type: this.place!, x, z, turn: this.turn, ok };
      });
      const totalCost = formatScaledCost(def.cost, Math.max(1, okCount));
      const affordable = this.canAffordCount(def.cost, okCount);
      this.engine.setGhosts(list, {
        x: this.hover.x, z: this.hover.z,
        text: okCount > 0 ? `${okCount}× ${def.name} (${totalCost})` : 'امکان ساخت این ردیف نیست',
        ok: okCount > 0 && affordable,
      });
      return;
    }
    const [w, d] = this.sim.dims(def, this.turn);
    const x = Math.round(this.hover.x - w / 2), z = Math.round(this.hover.z - d / 2);
    const chk = this.sim.canPlace(0, this.place, x, z, this.turn);
    const costStr = formatScaledCost(def.cost, 1);
    this.engine.setGhosts(
      [{ type: this.place, x, z, turn: this.turn, ok: chk.ok }],
      { x: x + w / 2, z: z + d / 2, text: chk.ok ? `${def.name} (${costStr})` : (chk.reason || 'غیرمجاز'), ok: chk.ok },
    );
  }

  private canAffordCount(cost: Cost, n: number): boolean {
    if (!this.sim) return false;
    const stock = this.sim.teams[0].res;
    for (const [k, v] of Object.entries(cost)) {
      if ((stock[k as Res] || 0) < (v as number) * n) return false;
    }
    return true;
  }

  tapSelect(cx: number, cy: number, shift: boolean, touch: boolean) {
    if (!this.sim) return;
    const now = performance.now();
    const u = this.engine.unitAt(cx, cy, (x) => x.team === 0 && UNITS[x.type].role !== 'civil', touch ? 30 : 22);
    if (u) {
      const isDouble = now - this.lastTap.t < 380 && this.lastTap.uid === u.id;
      this.lastTap = { t: now, x: cx, y: cy, uid: u.id };
      if (isDouble) {
        // Double-click/tap selects all friendly units of the same type!
        if (!shift) this.selected.clear();
        for (const o of this.sim.U.values()) {
          if (o.team === 0 && o.mode !== 'dead' && o.type === u.type) this.selected.add(o.id);
        }
        this.notify(`همه ${UNITS[u.type].name}ها انتخاب شدند (${this.selected.size})`, 'info');
      } else {
        if (!shift) this.selected.clear();
        this.selected.add(u.id);
      }
      this.selBuilding = 0; sfx.play('click'); this.emit(); return;
    }

    const g = this.engine.groundAt(cx, cy);
    if (g) {
      const tx = Math.floor(g.x), tz = Math.floor(g.z);
      const id = this.sim.map.inb(tx, tz) ? this.sim.occ[tz * this.sim.N + tx] : 0;
      const b = id ? this.sim.B.get(id) : null;
      if (b) {
        if (touch && this.selected.size && this.sim.hostile(0, b.team)) {
          this.issueOrder(cx, cy, false); return;
        }
        this.selBuilding = b.id; this.selected.clear(); sfx.play('click'); this.emit(); return;
      }
      if (touch && this.selected.size) { this.issueOrder(cx, cy, false); return; }
    }
    if (!shift) { this.selected.clear(); this.selBuilding = 0; this.emit(); }
  }

  issueOrder(cx: number, cy: number, amove: boolean) {
    if (!this.sim || !this.selected.size) return;
    const ids = Array.from(this.selected);
    const eu = this.engine.unitAt(cx, cy, (x) => this.sim!.hostile(0, x.team), 28);
    if (eu) {
      this.sim.orderAttack(ids, eu.id, 0);
      this.engine.addCmdPing(eu.x, eu.z, '#f87171');
      sfx.play('order');
      return;
    }
    const g = this.engine.groundAt(cx, cy); if (!g) return;
    const tx = Math.floor(g.x), tz = Math.floor(g.z);
    const id = this.sim.map.inb(tx, tz) ? this.sim.occ[tz * this.sim.N + tx] : 0;
    const b = id ? this.sim.B.get(id) : null;
    if (b && this.sim.hostile(0, b.team)) {
      this.sim.orderAttack(ids, 0, b.id);
      const c = this.sim.center(b);
      this.engine.addCmdPing(c.x, c.z, '#f87171');
      sfx.play('order');
      return;
    }
    this.sim.orderMove(ids, g.x, g.z, amove ? 'amove' : 'move');
    this.engine.addCmdPing(g.x, g.z, amove ? '#f59e0b' : '#4ade80');
    sfx.play('order');
  }

  // ───────────────────────── smart Persian advisor hint ─────────────────────────
  private computeAdvisor(): HudSnap['advisor'] {
    if (!this.settings.showTips || !this.sim || this.phase !== 'playing' || this.sim.state !== 'playing') return null;
    const t = this.sim.teams[0], st = this.sim.st[0];
    if (!t || !st) return null;

    // Urgent warnings first
    if (t.hunger > 12) return { text: '⚠ قحطی! فوراً باغ سیب، مزرعه گندم/نانوایی بسازید یا از بازار غذا بخرید.', tone: 'warn' };
    if (t.thirst) return { text: '💧 کمبود آب! یک چاه آب بسازید تا محبوبیت حفظ شود و آتش‌سوزی مهار گردد.', tone: 'warn' };
    let burning = 0;
    for (const b of this.sim.B.values()) if (b.team === 0 && b.burn > 0) burning++;
    if (burning > 0) return { text: '🔥 ساختمان در حال سوختن است! چاه آب و تعمیر سریع را فراموش نکنید.', tone: 'warn' };
    if (t.popularity < 42) return { text: '😟 محبوبیت پایین است! مالیات را کم کنید، جیره را افزایش دهید یا کاروانسرا بسازید.', tone: 'warn' };
    if (st.peasants >= st.housing && st.jobsOpen > 0) return { text: '🏠 مسکن پر شده! کلبه جدید بسازید تا شهروندان بیشتری وارد قلعه شوند.', tone: 'tip' };

    // Early progression tips (gentle & useful)
    if (this.sim.time < 420) {
      let wc = 0, q = 0, foodB = 0, mil = 0;
      for (const b of this.sim.B.values()) {
        if (b.team !== 0) continue;
        if (b.type === 'woodcutter') wc++;
        else if (b.type === 'quarry') q++;
        else if (['orchard', 'wheat', 'bakery', 'hunter', 'dairy'].includes(b.type)) foodB++;
        else if (['barracks', 'mercenary'].includes(b.type)) mil++;
      }
      if (wc === 0) return { text: '💡 قدم ۱: از دسته «تولید»، کلبه چوب‌بر کنار درختان بسازید.', tone: 'tip' };
      if (foodB === 0) return { text: '💡 قدم ۲: از دسته «غذا»، باغ سیب یا شکارچی کنار واحه بسازید.', tone: 'tip' };
      if (q === 0) return { text: '💡 قدم ۳: معدن سنگ روی رگه‌های سنگی بسازید تا دیوار و برج بکشید.', tone: 'tip' };
      if (mil === 0) return { text: '💡 قدم ۴: سربازخانه یا اردوگاه مزدوران بسازید و برای دفاع سپاه بگیرید.', tone: 'tip' };
    }
    return null;
  }

  // ───────────────────────── snapshot ─────────────────────────
  emit() {
    const sim = this.sim;
    const isPlay = this.phase === 'playing' && !!sim;
    const selUnits: HudSnap['selUnits'] = [];
    if (isPlay && sim) {
      for (const id of Array.from(this.selected)) {
        const u = sim.U.get(id);
        if (!u || u.mode === 'dead') this.selected.delete(id);
        else selUnits.push({ id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp, kills: u.kills, stance: u.stance });
      }
    }
    const selStance: Stance = selUnits[0]?.stance || 'aggressive';
    const b = isPlay && sim && this.selBuilding ? sim.B.get(this.selBuilding) || null : null;
    if (this.selBuilding && !b) this.selBuilding = 0;

    const grpCounts = this.groups.map((g) => {
      if (!isPlay || !sim) return 0;
      let n = 0;
      for (const id of g) { const u = sim.U.get(id); if (u && u.mode !== 'dead') n++; }
      return n;
    });

    this.onSnap({
      phase: this.phase,
      loadP: this.loadP,
      loadLabel: this.loadLabel,
      usingFallback: this.lib?.usingFallback ?? false,
      failedCount: this.lib?.failed.length ?? 0,
      team: isPlay && sim ? { ...sim.teams[0], res: { ...sim.teams[0].res }, rel: { ...sim.teams[0].rel }, favor: { ...sim.teams[0].favor } } : undefined,
      stats: isPlay && sim?.st[0] ? { ...sim.st[0], popParts: { ...sim.st[0].popParts } } : undefined,
      time: sim?.time ?? 0,
      tod: sim?.tod ?? 0.38,
      speed: sim?.speed ?? 1,
      paused: sim?.paused ?? false,
      state: isPlay && sim ? sim.state : 'playing',
      drought: (sim?.droughtT ?? 0) > 0,
      place: this.place,
      turn: this.turn,
      amove: this.amove,
      demolishMode: this.demolishMode,
      touchMode: this.touchMode,
      selUnits,
      selStance,
      selBuilding: b ? { ...b, queue: b.queue.map((x) => ({ ...x })) } : null,
      groups: grpCounts,
      teams: isPlay && sim ? sim.teams.map((t) => ({ ...t, rel: { ...t.rel }, favor: { ...t.favor } })) : [],
      statsAll: isPlay && sim ? sim.st.map((s) => ({ ...s })) : [],
      log: isPlay && sim ? sim.log.slice(-24) : [],
      priceMult: isPlay && sim ? { ...sim.priceMult } : {},
      slots: this.slots.slice(),
      settings: { ...this.settings },
      toast: this.toast,
      offline: this.offline,
      fps: this.fps,
      advisor: this.computeAdvisor(),
      fullscreen: this.fullscreen,
      fullscreenSupported: fullscreenAvailable(),
      standalone: isStandalonePwa(),
      portrait: this.portrait,
      canInstall: this.canInstall,
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.unsubSim?.();
    this.unsubEnv.forEach((fn) => fn());
    sfx.dispose();
    this.engine?.dispose();
  }
}

function lineTiles(x0: number, z0: number, x1: number, z1: number): [number, number][] {
  const out: [number, number][] = [];
  if (Math.abs(x1 - x0) >= Math.abs(z1 - z0)) {
    const s = x1 >= x0 ? 1 : -1;
    for (let x = x0; x !== x1 + s && out.length < 48; x += s) out.push([x, z0]);
    const sz = z1 >= z0 ? 1 : -1;
    for (let z = z0 + sz; z !== z1 + sz && out.length < 48; z += sz) out.push([x1, z]);
  } else {
    const sz = z1 >= z0 ? 1 : -1;
    for (let z = z0; z !== z1 + sz && out.length < 48; z += sz) out.push([x0, z]);
    const s = x1 >= x0 ? 1 : -1;
    for (let x = x0 + s; x !== x1 + s && out.length < 48; x += s) out.push([x, z1]);
  }
  return out;
}

function formatScaledCost(cost: Cost, mult: number): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(cost)) {
    const r = RES_INFO[k as Res];
    if (r) parts.push(`${(v as number) * mult}${r.icon}`);
  }
  return parts.join(' ');
}

export { DEFAULT_SETTINGS };
export type { Unit };
