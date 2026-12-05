import { aiHook, autoKingdomHook, executeKingdomAction, getKingdomSnapshot } from './ai';
import type { ExecutedAction, KingdomSnapshot } from './ai';
import { Sfx } from './audio';
import { KingBrain } from './brain';
import type { ApiMode, ChatMessage, CitizenLine, KingMood, PendingVeto, SuggestedPrompt } from './brain';
import { AssetLib } from './render/assets';
import { Engine, QUALITY } from './render/engine';
import {
  clearBrainState,
  loadBrainState,
  loadSettings,
  loadSlot,
  saveBrainState,
  saveSlot,
  storeSettings,
} from './save';
import type { Settings, TodMode } from './save';
import { Sim } from './sim';

export interface SubtitleItem {
  id: number;
  speaker: string;
  text: string;
  isKing: boolean;
}

export interface UIState {
  phase: 'loading' | 'playing';
  loadP: number;
  loadLabel: string;
  usingFallback: boolean;
  fps: number;
  speed: number;
  paused: boolean;
  simTime: number;
  seed: number;
  snap: KingdomSnapshot | null;
  settings: Settings;
  chatOpen: boolean;
  hideHud: boolean;
  // Royal AI King state
  messages: ChatMessage[];
  respect: number;
  mood: KingMood;
  pendingVeto: PendingVeto | null;
  approvedCount: number;
  vetoedCount: number;
  overturnedCount: number;
  unread: number;
  apiMode: ApiMode;
  activeModel: string;
  lastApiError: string;
  kingTyping: boolean;
  sessionDecrees: number;
  suggestedPrompts: SuggestedPrompt[];
  subtitle: SubtitleItem | null;
  toast: { text: string; kind: 'ok' | 'err' | 'info' } | null;
  bootError: string | null;
  contextLost: boolean;
}

export class Controller {
  engine!: Engine;
  assets!: AssetLib;
  audio = new Sfx();
  sim!: Sim;
  brain!: KingBrain;
  settings: Settings = loadSettings();
  speed = 1;
  paused = false;
  chatOpen = false;
  hideHud = false;
  kingTyping = false;

  onUI: (u: UIState) => void;
  private host: HTMLElement;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private uiT = 0;
  private autoSaveT = 0;
  private pulseT = 4.5; // gentle initial greeting bubble shortly after entering
  private proactiveT = 85; // first proactive King check-in after ~85s
  private lastChatReal = 0;
  private fps = 60;
  private fpsAcc = 0;
  private fpsN = 0;
  private keys = new Set<string>();
  private dragging: null | { mode: 'pan' | 'rot'; x: number; y: number } = null;
  private touches = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private pinchAng = 0;
  private userOrbitPauseT = 0;
  private savedCam: null | { tx: number; tz: number; dist: number; pit: number; az: number } = null;
  private pendingFocusOnResume: null | { x: number; z: number } = null;
  private sessionDecrees = 0;
  private toast: UIState['toast'] = null;
  private toastT = 0;
  private subtitle: SubtitleItem | null = null;
  private subtitleT = 0;
  private subSeq = 1;
  private phase: UIState['phase'] = 'loading';
  private loadP = 0;
  private loadLabel = 'آماده‌سازی قلمرو خورشید...';
  private bootError: string | null = null;
  private contextLost = false;
  private lastSaveReal = 0;
  private destroyed = false;
  private unsubSim: (() => void) | null = null;
  private cleanups: (() => void)[] = [];

  constructor(host: HTMLElement, onUI: (u: UIState) => void) {
    this.host = host;
    this.onUI = onUI;
    this.audio.setVolume(this.settings.volume);
    this.audio.setMusic(this.settings.music);
    this.brain = new KingBrain({
      endpoint: this.settings.aiEndpoint,
      apiKey: this.settings.aiKey,
      model: this.settings.aiModel,
      aiEnabled: this.settings.aiEnabled,
    });
    this.boot();
  }

  private async boot() {
    this.bootError = null;
    this.pushUI();
    try {
      this.assets = await AssetLib.load((p, label) => {
        this.loadP = p;
        this.loadLabel = label;
        this.pushUI();
      }, this.settings.quality === 'high' ? 8 : this.settings.quality === 'medium' ? 4 : 2);
      if (this.destroyed) return;

      const canvas = document.createElement('canvas');
      const overlay = document.createElement('canvas');
      for (const cv of [canvas, overlay]) {
        cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
      }
      this.host.innerHTML = '';
      this.host.appendChild(canvas);
      this.host.appendChild(overlay);

      this.engine = new Engine(canvas, overlay, this.assets, QUALITY[this.settings.quality] || QUALITY.high);
      this.engine.onContextChange = (lost) => {
        this.contextLost = lost;
        if (!lost) this.last = performance.now();
        this.pushUI();
      };
      const ro = new ResizeObserver(() => {
        this.engine.resize(this.host.clientWidth, this.host.clientHeight);
      });
      ro.observe(this.host);
      this.cleanups.push(() => ro.disconnect());

      const onVis = () => {
        if (document.hidden) {
          this.keys.clear();
          this.dragging = null;
          this.touches.clear();
          this.acc = 0;
          const nowMs = Date.now();
          if (this.phase === 'playing' && this.sim && this.settings.autosave && nowMs - this.lastSaveReal > 15_000) {
            this.lastSaveReal = nowMs;
            saveSlot('auto', this.sim, 'قلمرو خورشید').catch(() => {});
            saveBrainState(this.sim.map.seed, this.brain.toJSON());
          }
        } else {
          this.last = performance.now();
          this.acc = 0;
        }
      };
      document.addEventListener('visibilitychange', onVis);
      this.cleanups.push(() => document.removeEventListener('visibilitychange', onVis));

      this.engine.resize(this.host.clientWidth || window.innerWidth, this.host.clientHeight || window.innerHeight);
      this.engine.showFloats = this.settings.showFloats;
      this.engine.showBubbles = this.settings.showBubbles;
      this.bindInput();

      // Resume saved solo living kingdom if present, otherwise generate a fresh centered oasis realm!
      let resumed = false;
      try {
        const saved = await loadSlot('auto');
        if (saved && saved.teams.length === 1 && saved.teams[0].alive) {
          this.attachSim(saved, true);
          const savedBrain = loadBrainState(saved.map.seed);
          if (savedBrain) this.brain.fromJSON(savedBrain);
          resumed = true;
        }
      } catch { /* fresh start */ }

      if (!resumed) {
        const seed = Math.floor(1000 + Math.random() * 89000);
        this.startFreshRealm(seed, false);
      }

      this.lastSaveReal = Date.now();
      this.phase = 'playing';
      this.pushUI();
      this.last = performance.now();
      this.loop(this.last);
    } catch (err) {
      if (this.destroyed) return;
      const msg = err instanceof Error ? err.message : '';
      this.bootError = /webgl|context/i.test(msg)
        ? 'شتاب‌دهنده گرافیکی WebGL در این مرورگر در دسترس نیست. لطفاً شتاب سخت‌افزاری را فعال کرده یا صفحه را بازآوری کنید.'
        : 'خطا در بارگذاری دنیای سه‌بعدی قلمرو. لطفاً اتصال یا حافظه مرورگر را بررسی کرده و دوباره تلاش کنید.';
      this.pushUI();
    }
  }

  private attachSim(sim: Sim, keepOrbit = false) {
    this.unsubSim?.();
    this.sim = sim;
    sim.hooks = [autoKingdomHook, aiHook];
    this.engine.setSim(sim, false);
    this.applyTodMode(this.settings.todMode);

    // Ensure King unit exists even on migrated solo saves
    const hasKing = [...sim.U.values()].some((u) => u.team === 0 && u.type === 'king' && u.mode !== 'dead');
    if (!hasKing && sim.teams.length === 1) {
      const k = sim.keepOf(0);
      const kx = k ? k.x + 1.5 : sim.N * 0.5;
      const kz = k ? k.z + 3.4 : sim.N * 0.5 + 2.4;
      sim.spawnUnit('king', 0, kx, kz);
    }

    this.focusCenter(keepOrbit);
    this.unsubSim = sim.on((e) => {
      if (e.type === 'build') {
        this.audio.play(e.kind === 'festival' ? 'horn' : 'build', 0.45);
      } else if (e.type === 'horn') {
        this.audio.play('horn', 0.55);
      }
    });
  }

  /** Start a brand-new single centered living kingdom. */
  startFreshRealm(seed?: number, notify = true) {
    const s = seed ?? Math.floor(1000 + Math.random() * 89000);
    clearBrainState();
    this.brain = new KingBrain({
      endpoint: this.settings.aiEndpoint,
      apiKey: this.settings.aiKey,
      model: this.settings.aiModel,
      aiEnabled: this.settings.aiEnabled,
    });
    const sim = Sim.create({ seed: s, size: 76, enemies: 0, diff: 1 });
    this.paused = false;
    this.chatOpen = false;
    this.savedCam = null;
    this.pendingFocusOnResume = null;
    this.sessionDecrees = 0;
    this.speed = 1;
    this.pulseT = 4.0;
    this.proactiveT = 80;
    this.attachSim(sim, false);
    if (notify) this.notify('سرزمین جدید در قلب بیابان بنیان‌گذاری شد', 'ok');
    this.pushUI();
  }

  focusCenter(keepAngle = false) {
    if (!this.sim || !this.engine) return;
    const k = this.sim.keepOf(0);
    const c = k ? this.sim.center(k) : { x: this.sim.N * 0.5, z: this.sim.N * 0.5 };
    this.engine.setView(c.x, c.z + 0.8);
    if (!keepAngle) {
      this.engine.tdist = 29;
      this.engine.dist = 35;
      this.engine.tpit = 0.66;
      this.engine.pit = 0.66;
      this.engine.taz = 0.58;
      this.engine.az = 0.42;
    }
  }

  focusKing() {
    if (!this.sim || !this.engine) return;
    const king = [...this.sim.U.values()].find((u) => u.team === 0 && u.type === 'king' && u.mode !== 'dead');
    if (king) {
      this.engine.setView(king.x, king.z);
      this.engine.tdist = 16;
      this.userOrbitPauseT = 6;
    } else {
      this.focusCenter(true);
    }
  }

  focusPoint(x: number, z: number, zoom = 20) {
    if (this.chatOpen) {
      // Genshin-style: close dialogue, resume world, and glide straight to the new landmark!
      this.setChatOpen(false, { x, z, zoom });
      return;
    }
    if (!this.engine) return;
    this.engine.setView(x, z);
    this.engine.tdist = Math.min(this.engine.tdist, zoom);
    this.userOrbitPauseT = 8;
  }

  /**
   * Genshin Impact–style Royal Audience transition:
   * - Opening: pauses the living simulation & smoothly glides into a regal close-up of the King.
   * - Closing: restores the previous camera (or focuses newly decreed construction) & resumes world!
   */
  setChatOpen(open: boolean, resumeFocus?: { x: number; z: number; zoom?: number }) {
    if (this.chatOpen === open && !resumeFocus) return;
    this.chatOpen = open;
    this.dragging = null;
    this.touches.clear();
    this.keys.clear();

    if (open) {
      this.audio.init();
      this.audio.play('click', 0.35);
      this.brain.markRead();
      this.hideHud = false;
      this.subtitle = null;
      this.subtitleT = 0;
      this.sessionDecrees = 0;
      this.pendingFocusOnResume = null;

      if (this.engine && this.sim) {
        this.savedCam = {
          tx: this.engine.ttx,
          tz: this.engine.ttz,
          dist: this.engine.tdist,
          pit: this.engine.tpit,
          az: this.engine.taz,
        };
        this.engine.showBubbles = false;
        // Glide camera into a warm low-angle close-up on the King / Keep courtyard!
        const king = [...this.sim.U.values()].find((u) => u.team === 0 && u.type === 'king' && u.mode !== 'dead');
        const k = this.sim.keepOf(0);
        const kx = king ? king.x : k ? k.x + 1.5 : this.sim.N * 0.5;
        const kz = king ? king.z : k ? k.z + 3.0 : this.sim.N * 0.5;
        this.engine.setView(kx, kz);
        this.engine.tdist = 13.5;
        this.engine.tpit = 0.45;
        saveBrainState(this.sim.map.seed, this.brain.toJSON());
      }
    } else {
      const decrees = this.sessionDecrees;
      const target = resumeFocus ?? (this.pendingFocusOnResume ? { ...this.pendingFocusOnResume, zoom: 22 } : null);
      this.sessionDecrees = 0;
      this.pendingFocusOnResume = null;

      if (this.engine) {
        this.engine.showBubbles = this.settings.showBubbles;
        if (target) {
          this.engine.setView(target.x, target.z);
          this.engine.tdist = target.zoom ?? 22;
          this.engine.tpit = this.savedCam?.pit ?? 0.66;
          this.userOrbitPauseT = 8;
        } else if (this.savedCam) {
          this.engine.setView(this.savedCam.tx, this.savedCam.tz);
          this.engine.tdist = this.savedCam.dist;
          this.engine.tpit = this.savedCam.pit;
          this.engine.taz = this.savedCam.az;
        }
        this.savedCam = null;
      }
      if (decrees > 0) {
        this.notify(
          decrees === 1 ? 'فرمان صادر شد — ادامه قلمرو' : `${decrees} فرمان در قلمرو اجرا شد`,
          'ok',
        );
      }
    }
    this.pushUI();
  }

  toggleChat() { this.setChatOpen(!this.chatOpen); }
  toggleHud() {
    this.hideHud = !this.hideHud;
    if (this.hideHud && this.chatOpen) this.setChatOpen(false);
    else this.pushUI();
  }
  setSpeed(s: number) { this.speed = s; this.paused = false; this.pushUI(); }
  togglePause() { this.paused = !this.paused; this.pushUI(); }

  toggleAutoOrbit() {
    this.setSettings({ autoOrbit: !this.settings.autoOrbit });
    this.userOrbitPauseT = 0;
  }

  setSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    storeSettings(this.settings);
    // Wake AudioContext immediately when the user interacts with volume/music controls
    if ((patch.volume !== undefined && patch.volume > 0) || patch.music === true) {
      this.audio.init();
    }
    this.audio.setVolume(this.settings.volume);
    this.audio.setMusic(this.settings.music);
    if (this.engine) {
      if (patch.quality) this.engine.applyQuality(QUALITY[this.settings.quality] || QUALITY.high);
      if (patch.showFloats !== undefined) this.engine.showFloats = this.settings.showFloats;
      if (patch.showBubbles !== undefined) this.engine.showBubbles = this.settings.showBubbles && !this.chatOpen;
      if (patch.todMode) this.applyTodMode(this.settings.todMode);
    }
    if (
      patch.aiEnabled !== undefined ||
      patch.aiModel !== undefined ||
      patch.aiKey !== undefined ||
      patch.aiEndpoint !== undefined
    ) {
      this.brain.updateConfig({
        aiEnabled: this.settings.aiEnabled,
        model: this.settings.aiModel,
        apiKey: this.settings.aiKey,
        endpoint: this.settings.aiEndpoint,
      });
    }
    this.pushUI();
  }

  private applyTodMode(mode: TodMode) {
    if (this.engine) this.engine.todMode = mode;
    if (!this.sim) return;
    if (mode === 'day') this.sim.tod = 0.42;
    else if (mode === 'golden') this.sim.tod = 0.725;
    else if (mode === 'night') this.sim.tod = 0.03;
  }

  async manualSave() {
    if (!this.sim) return;
    try {
      await saveSlot('auto', this.sim, 'قلمرو خورشید');
      saveBrainState(this.sim.map.seed, this.brain.toJSON());
      this.notify('وضعیت قلمرو و گفتگوها ذخیره شد', 'ok');
    } catch {
      this.notify('خطا در ذخیره محلی', 'err');
    }
  }

  /** Sole player interaction: negotiate, propose, order, and persuade the AI King! */
  async sendChat(text: string) {
    const clean = text.trim();
    if (!clean || this.kingTyping || !this.sim) return;
    this.audio.init();
    this.lastChatReal = performance.now();
    // Show player's own message IMMEDIATELY (0ms latency) before awaiting API response!
    this.brain.pushPlayerMessage(clean, this.sim.time);
    saveBrainState(this.sim.map.seed, this.brain.toJSON());
    this.kingTyping = true;
    this.pushUI();

    try {
      const snap = getKingdomSnapshot(this.sim);
      const result = await this.brain.sendPlayerMessage(clean, snap, this.sim.time, true);
      if (this.destroyed) return;

      // Execute every approved / compromised decree directly in the real 3D simulation!
      const executed: ExecutedAction[] = [];
      for (const act of result.actions) {
        const ex = executeKingdomAction(this.sim, act);
        executed.push(ex);
        if (ex.ok) this.sessionDecrees++;
      }

      this.brain.recordKingReply(result, executed, this.sim.time, this.chatOpen);
      saveBrainState(this.sim.map.seed, this.brain.toJSON());

      // Queue King's 3D speech bubble & nearby citizen reactions (visible upon resuming!)
      if (result.kingBubble) {
        this.spawnKingBubble(result.kingBubble, 9.0, !this.chatOpen);
      }
      if (result.citizens.length) {
        this.spawnCitizenBubbles(result.citizens);
      }

      // Subtle royal sound feedback matching verdict
      if (result.verdict === 'APPROVED' || result.vetoAccepted) this.audio.play('good', 0.45);
      else if (result.verdict === 'COMPROMISE') this.audio.play('order', 0.5);
      else if (result.verdict === 'VETOED') this.audio.play('warn', 0.35);

      // Remember newest constructed landmark so camera can glide to it when resuming!
      const firstFocus = executed.find((x) => x.focusX !== undefined && x.focusZ !== undefined);
      if (firstFocus && firstFocus.focusX !== undefined && firstFocus.focusZ !== undefined) {
        if (this.chatOpen) {
          this.pendingFocusOnResume = { x: firstFocus.focusX, z: firstFocus.focusZ };
        } else {
          this.engine.setView(firstFocus.focusX, firstFocus.focusZ);
          this.userOrbitPauseT = 10;
        }
      }
    } finally {
      this.kingTyping = false;
      this.pushUI();
    }
  }

  private spawnKingBubble(text: string, dur = 7.5, showSubtitle = true) {
    if (!this.sim || !this.engine) return;
    const king = [...this.sim.U.values()].find((u) => u.team === 0 && u.type === 'king' && u.mode !== 'dead');
    const k = this.sim.keepOf(0);
    const x = king ? king.x : k ? k.x + 1.5 : this.sim.N * 0.5;
    const z = king ? king.z : k ? k.z + 3 : this.sim.N * 0.5;
    this.engine.addBubble(king?.id ?? -1, x, z, 'سلطان فرهاد شاه', text, true, dur);
    if (showSubtitle) {
      this.subtitle = { id: this.subSeq++, speaker: 'سلطان فرهاد شاه', text, isKing: true };
      this.subtitleT = 6.2;
    }
  }

  private spawnCitizenBubbles(lines: CitizenLine[]) {
    if (!this.sim || !this.engine) return;
    const workers = [...this.sim.U.values()].filter((u) => u.team === 0 && u.type === 'peasant' && u.mode !== 'dead');
    const soldiers = [...this.sim.U.values()].filter((u) => u.team === 0 && u.type !== 'peasant' && u.type !== 'king' && u.mode !== 'dead');
    for (const line of lines) {
      const pool = line.role === 'soldier' ? (soldiers.length ? soldiers : workers) : workers;
      if (!pool.length) continue;
      const u = pool[Math.floor(Math.random() * pool.length)];
      this.engine.addBubble(u.id, u.x, u.z, line.speaker, line.text, false, 6.4);
    }
  }

  private async triggerAutonomousPulse(wantsProactive: boolean) {
    if (!this.sim || this.kingTyping || this.paused) return;
    const snap = getKingdomSnapshot(this.sim);
    const res = await this.brain.autonomousPulse(snap, wantsProactive);
    if (!res || this.destroyed) return;

    if (res.kingLine) {
      this.spawnKingBubble(res.kingLine, 7.6, !this.chatOpen && !this.hideHud);
    }
    if (res.citizens.length) {
      this.spawnCitizenBubbles(res.citizens);
    }
    for (const act of res.actions) {
      executeKingdomAction(this.sim, act);
    }
    if (res.proactiveMessage) {
      this.brain.recordProactive(res.proactiveMessage, this.sim.time, res.modelUsed, res.viaFallback, this.chatOpen);
      saveBrainState(this.sim.map.seed, this.brain.toJSON());
      if (!this.chatOpen) {
        this.subtitle = { id: this.subSeq++, speaker: 'پیام جدید پادشاه', text: res.proactiveMessage, isKing: true };
        this.subtitleT = 7.5;
      }
    }
    this.pushUI();
  }

  notify(text: string, kind: 'ok' | 'err' | 'info' = 'info') {
    this.toast = { text, kind };
    this.toastT = 3.2;
    this.pushUI();
  }

  // ───────────────────────── pure observer camera input ─────────────────────────
  private isTypingInInput(ev: Event): boolean {
    const el = ev.target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  private bindInput() {
    const el = this.engine.overlay;
    const on = <K extends keyof HTMLElementEventMap>(
      t: EventTarget,
      ev: K | string,
      fn: (e: any) => void,
      opt?: AddEventListenerOptions,
    ) => {
      t.addEventListener(ev, fn, opt);
      this.cleanups.push(() => t.removeEventListener(ev, fn, opt));
    };

    on(el, 'contextmenu', (e: MouseEvent) => e.preventDefault());

    on(el, 'mousedown', (e: MouseEvent) => {
      this.audio.init();
      if (e.button === 2) {
        this.dragging = { mode: 'rot', x: e.clientX, y: e.clientY };
      } else if (e.button === 0 || e.button === 1) {
        this.dragging = { mode: 'pan', x: e.clientX, y: e.clientY };
      }
      this.userOrbitPauseT = 12;
    });

    on(window, 'mousemove', (e: MouseEvent) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.dragging.x;
      const dy = e.clientY - this.dragging.y;
      this.dragging.x = e.clientX;
      this.dragging.y = e.clientY;
      if (this.dragging.mode === 'rot') {
        this.engine.rotate(-dx * 0.0065);
        this.engine.tilt(dy * 0.0045);
      } else {
        this.engine.panScreen(dx, dy);
      }
      this.userOrbitPauseT = 12;
    });

    on(window, 'mouseup', () => { this.dragging = null; });

    on(el, 'wheel', (e: WheelEvent) => {
      e.preventDefault();
      this.audio.init();
      // Normalize mouse-wheel & precision trackpad deltas smoothly and zoom toward cursor
      const lineScale = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 240 : 1;
      const dy = Math.max(-180, Math.min(180, e.deltaY * lineScale));
      const factor = Math.exp(dy * 0.00125);
      this.engine.zoomAt(factor, e.clientX, e.clientY);
      this.userOrbitPauseT = 10;
    }, { passive: false });

    // Double-click any desert landmark to glide smoothly toward it
    on(el, 'dblclick', (e: MouseEvent) => {
      if (this.chatOpen) return;
      const hit = this.engine.groundAt(e.clientX, e.clientY);
      if (hit) {
        this.engine.setView(hit.x, hit.z);
        this.engine.tdist = Math.min(this.engine.tdist, 20);
        this.userOrbitPauseT = 10;
      }
    });

    // Smooth touch pan + two-finger pinch zoom & rotate
    on(el, 'touchstart', (e: TouchEvent) => {
      this.audio.init();
      for (const tc of Array.from(e.changedTouches)) {
        this.touches.set(tc.identifier, { x: tc.clientX, y: tc.clientY });
      }
      if (this.touches.size === 2) {
        const [a, b] = [...this.touches.values()];
        this.pinchDist = Math.hypot(b.x - a.x, b.y - a.y);
        this.pinchAng = Math.atan2(b.y - a.y, b.x - a.x);
      }
      this.userOrbitPauseT = 12;
    }, { passive: true });

    on(el, 'touchmove', (e: TouchEvent) => {
      if (!this.touches.size) return;
      e.preventDefault();
      if (this.touches.size === 1 && e.changedTouches.length === 1) {
        const tc = e.changedTouches[0];
        const prev = this.touches.get(tc.identifier);
        if (prev) {
          this.engine.panScreen(tc.clientX - prev.x, tc.clientY - prev.y);
          prev.x = tc.clientX; prev.y = tc.clientY;
        }
      } else if (this.touches.size >= 2) {
        for (const tc of Array.from(e.changedTouches)) {
          const p = this.touches.get(tc.identifier);
          if (p) { p.x = tc.clientX; p.y = tc.clientY; }
        }
        const [a, b] = [...this.touches.values()];
        const nd = Math.hypot(b.x - a.x, b.y - a.y);
        const na = Math.atan2(b.y - a.y, b.x - a.x);
        if (this.pinchDist > 8 && nd > 8) {
          this.engine.zoomAt(Math.pow(this.pinchDist / nd, 0.92), (a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
        }
        let da = na - this.pinchAng;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        this.engine.rotate(da * 0.85);
        this.pinchDist = nd;
        this.pinchAng = na;
      }
      this.userOrbitPauseT = 12;
    }, { passive: false });

    const endTouch = (e: TouchEvent) => {
      for (const tc of Array.from(e.changedTouches)) this.touches.delete(tc.identifier);
      if (this.touches.size < 2) this.pinchDist = 0;
    };
    on(el, 'touchend', endTouch);
    on(el, 'touchcancel', endTouch);

    // Lightweight viewer shortcuts (strictly ignored when typing inside Royal Chat!)
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (this.chatOpen) { this.setChatOpen(false); return; }
        if (this.hideHud) { this.hideHud = false; this.pushUI(); return; }
      }
      if (this.isTypingInInput(e) || this.chatOpen || e.ctrlKey || e.metaKey || e.altKey) return;
      const tgt = e.target as HTMLElement | null;
      const onInteractive = tgt && (tgt.tagName === 'BUTTON' || tgt.tagName === 'A');
      const code = e.code;
      this.keys.add(code);
      if (code === 'Space' && !onInteractive) { e.preventDefault(); this.togglePause(); }
      else if (code === 'KeyH') { this.toggleHud(); }
      else if (code === 'KeyC' || code === 'Home') { this.focusCenter(true); }
      else if (code === 'KeyK') { this.focusKing(); }
      else if (code === 'KeyO') { this.toggleAutoOrbit(); }
      else if (code === 'KeyT' || (code === 'Enter' && !onInteractive)) { e.preventDefault(); this.setChatOpen(true); }
      else if (code === 'Digit1') this.setSpeed(1);
      else if (code === 'Digit2') this.setSpeed(2);
      else if (code === 'Digit3') this.setSpeed(4);
    });
    on(window, 'keyup', (e: KeyboardEvent) => { this.keys.delete(e.code); });
    on(window, 'blur', () => { this.keys.clear(); this.dragging = null; });
  }

  // ───────────────────────── main loop ─────────────────────────
  private loop = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    if (this.contextLost) return;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    if (rawDt > 0 && rawDt < 0.5) {
      this.fpsAcc += 1 / dt;
      this.fpsN++;
      if (this.fpsN >= 25) {
        this.fps = Math.round(this.fpsAcc / this.fpsN);
        this.fpsAcc = 0;
        this.fpsN = 0;
      }
    }

    // Keyboard camera pan/rotate (disabled inside Royal Audience dialogue screen)
    if (!this.chatOpen) {
      let fx = 0, fz = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) fx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) fx += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fz -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fz += 1;
      if (fx || fz) {
        this.engine.panKeys(fx, fz, dt);
        this.userOrbitPauseT = 10;
      }
      if (this.keys.has('KeyQ')) { this.engine.rotate(-dt * 1.15); this.userOrbitPauseT = 10; }
      if (this.keys.has('KeyE')) { this.engine.rotate(dt * 1.15); this.userOrbitPauseT = 10; }
    }

    // Graceful cinema auto-orbit (whisper-slow breathing drift around King during Royal Audience!)
    if (this.chatOpen) {
      this.engine.orbitStep(dt, 0.016);
    } else {
      if (this.userOrbitPauseT > 0) this.userOrbitPauseT = Math.max(0, this.userOrbitPauseT - dt);
      if (this.settings.autoOrbit && this.userOrbitPauseT <= 0 && !this.dragging && this.touches.size === 0) {
        this.engine.orbitStep(dt, 0.048);
      }
    }

    // Fixed-step living kingdom simulation (auto-paused while conversing in Royal Audience!)
    const simPaused = this.paused || this.chatOpen;
    if (this.sim && !simPaused) {
      const prevTod = this.sim.tod;
      this.acc += dt * this.speed;
      const STEP = 0.05;
      let sub = 0;
      this.sim.speed = 1;
      this.sim.paused = false;
      while (this.acc >= STEP && sub < 10) {
        this.sim.step(STEP);
        this.acc -= STEP;
        sub++;
      }
      if (this.settings.todMode !== 'auto') {
        this.sim.tod = prevTod;
        this.applyTodMode(this.settings.todMode);
      }

      // Autonomous AI King & Citizen chatter pulse (~28s cadence -> respects 30 req/min with huge margin!)
      this.pulseT -= dt;
      this.proactiveT -= dt;
      if (this.pulseT <= 0) {
        this.pulseT = 26 + Math.random() * 10;
        const quietLong = performance.now() - this.lastChatReal > 70_000;
        const wantsProactive = this.proactiveT <= 0 && quietLong;
        if (wantsProactive) this.proactiveT = 115 + Math.random() * 35;
        void this.triggerAutonomousPulse(wantsProactive);
      }

      // Silent background autosave every 90s
      if (this.settings.autosave) {
        this.autoSaveT += dt;
        if (this.autoSaveT >= 90) {
          this.autoSaveT = 0;
          this.lastSaveReal = Date.now();
          saveSlot('auto', this.sim, 'قلمرو خورشید').catch(() => {});
          saveBrainState(this.sim.map.seed, this.brain.toJSON());
        }
      }
    }

    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) { this.toast = null; this.pushUI(); }
    }
    if (this.subtitleT > 0) {
      this.subtitleT -= dt;
      if (this.subtitleT <= 0) { this.subtitle = null; this.pushUI(); }
    }

    this.engine.frame(dt);

    this.uiT += dt;
    if (this.uiT >= 0.45) {
      this.uiT = 0;
      this.pushUI();
    }
  };

  private pushUI() {
    const snap = this.sim ? getKingdomSnapshot(this.sim) : null;
    this.onUI({
      phase: this.phase,
      loadP: this.loadP,
      loadLabel: this.loadLabel,
      usingFallback: this.assets?.usingFallback ?? false,
      fps: this.fps,
      speed: this.speed,
      paused: this.paused,
      simTime: this.sim?.time ?? 0,
      seed: this.sim?.map.seed ?? 0,
      snap,
      settings: this.settings,
      chatOpen: this.chatOpen,
      hideHud: this.hideHud,
      messages: [...this.brain.messages],
      respect: this.brain.respect,
      mood: this.brain.mood,
      pendingVeto: this.brain.pendingVeto,
      approvedCount: this.brain.approvedCount,
      vetoedCount: this.brain.vetoedCount,
      overturnedCount: this.brain.overturnedCount,
      unread: this.brain.unread,
      apiMode: this.brain.apiMode,
      activeModel: this.brain.activeModel,
      lastApiError: this.brain.lastError,
      kingTyping: this.kingTyping,
      sessionDecrees: this.sessionDecrees,
      suggestedPrompts: snap ? this.brain.getSuggestedPrompts(snap) : [],
      subtitle: this.subtitle,
      toast: this.toast,
      bootError: this.bootError,
      contextLost: this.contextLost,
    });
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.unsubSim?.();
    for (const f of this.cleanups) f();
    this.engine?.dispose();
    this.assets?.dispose();
    this.audio.dispose();
  }
}
