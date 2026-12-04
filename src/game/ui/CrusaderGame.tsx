import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILDINGS, BUILD_ORDER_UI, CAT_NAMES, PERSONALITIES, RATIONS, RES, RES_INFO,
  TAX_LEVELS, TEAM_HEX, UNITS, buildingIconUrl,
} from '../data';
import type { BCat, Cost, Res } from '../data';
import { Controller } from '../controller';
import type { HudSnap } from '../controller';
import type { TodMode } from '../save';
import type { Stance } from '../sim';

interface Props { onExit?: () => void }
type Panel = null | 'market' | 'diplomacy' | 'gov' | 'save' | 'settings' | 'log' | 'help';

const fa = (n: number) => Math.round(n).toLocaleString('fa-IR');
const fmtTime = (s: number) => {
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};
const fmtDur = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${fa(h)} ساعت و ${fa(m)} دقیقه` : `${fa(Math.max(1, m))} دقیقه`;
};

const REL_LABEL: Record<string, { label: string; cls: string }> = {
  war: { label: '⚔ جنگ', cls: 'bg-red-950/80 text-red-200 border-red-700/70' },
  peace: { label: '🕊 صلح', cls: 'bg-sky-950/80 text-sky-200 border-sky-700/70' },
  trade: { label: '🤝 تجارت', cls: 'bg-emerald-950/80 text-emerald-200 border-emerald-700/70' },
  ally: { label: '👑 متحد', cls: 'bg-amber-900/80 text-amber-100 border-amber-400/80' },
};

const TOD_OPTS: { id: TodMode; label: string; icon: string }[] = [
  { id: 'day', label: 'روز روشن', icon: '☀️' },
  { id: 'golden', label: 'غروب طلایی', icon: '🌅' },
  { id: 'auto', label: 'چرخه خودکار', icon: '🔄' },
  { id: 'night', label: 'شب پرستاره', icon: '🌙' },
];

export const CrusaderGame: React.FC<Props> = ({ onExit }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const ctrlRef = useRef<Controller | null>(null);
  const miniDragRef = useRef(false);

  const [snap, setSnap] = useState<HudSnap>({
    phase: 'loading', loadP: 0, loadLabel: 'آماده‌سازی...',
    usingFallback: false, failedCount: 0,
    time: 0, tod: 0.38, speed: 1, paused: false, state: 'playing', drought: false,
    place: null, turn: 0, amove: false, demolishMode: false, touchMode: 'pan',
    selUnits: [], selStance: 'aggressive', selBuilding: null, groups: [0, 0, 0, 0],
    teams: [], statsAll: [], log: [], priceMult: {}, slots: [],
    settings: {
      quality: 'medium', volume: 0.6, music: true, autosave: true, edgeScroll: false,
      todMode: 'day', showTips: true, showFloats: true,
    },
    toast: null, offline: null, fps: 60, advisor: null,
    fullscreen: false, fullscreenSupported: true, standalone: false, portrait: false, canInstall: false,
  });

  const [cat, setCat] = useState<BCat>('castle');
  const [barOpen, setBarOpen] = useState(true);
  const [panel, setPanel] = useState<Panel>(null);
  const [showResPop, setShowResPop] = useState(false);
  const [showPopBreak, setShowPopBreak] = useState(false);
  const [seed, setSeed] = useState(() => Math.floor(1000 + Math.random() * 8999));
  const [size, setSize] = useState(96);
  const [enemies, setEnemies] = useState(2);
  const [diff, setDiff] = useState(1);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [fsBannerDismissed, setFsBannerDismissed] = useState(false);
  const [endDismissed, setEndDismissed] = useState(false);
  const [isTouch, setIsTouch] = useState(false);

  useEffect(() => {
    setIsTouch('ontouchstart' in window || navigator.maxTouchPoints > 0);
    const c = new Controller(canvasRef.current!, overlayRef.current!, setSnap);
    ctrlRef.current = c;
    void c.start();
    return () => { c.dispose(); ctrlRef.current = null; };
  }, []);

  useEffect(() => {
    if (ctrlRef.current) {
      ctrlRef.current.minimap = miniRef.current;
      ctrlRef.current.boxEl = boxRef.current;
    }
  }, [snap.phase]);

  useEffect(() => {
    if (snap.state === 'playing') setEndDismissed(false);
  }, [snap.state]);

  const ctrl = () => ctrlRef.current!;

  const bList = useMemo(
    () => Object.values(BUILDINGS).filter((b) => b.cat === cat && b.id !== 'keep'),
    [cat],
  );

  const canAfford = (cost: Cost) => {
    const r = snap.team?.res; if (!r) return false;
    return Object.entries(cost).every(([k, v]) => (r[k as Res] || 0) >= (v as number));
  };

  const handleMiniPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    ctrl().minimapJump(nx, ny);
  };

  const t = snap.team, st = snap.stats;
  const selB = snap.selBuilding, selBDef = selB ? BUILDINGS[selB.type] : null;
  const hasUnits = snap.selUnits.length > 0;
  const unitSummary = useMemo(() => {
    const m = new Map<string, { n: number; kills: number }>();
    for (const u of snap.selUnits) {
      const cur = m.get(u.type) || { n: 0, kills: 0 };
      cur.n++; cur.kills += u.kills;
      m.set(u.type, cur);
    }
    return Array.from(m.entries());
  }, [snap.selUnits]);

  const popVal = Math.round(t?.popularity ?? 50);
  const popColor = popVal >= 68 ? 'text-emerald-300' : popVal >= 45 ? 'text-amber-200' : 'text-red-300';
  const todIcon = snap.settings.todMode === 'night' || (snap.settings.todMode === 'auto' && (snap.tod < 0.22 || snap.tod > 0.78))
    ? '🌙' : snap.settings.todMode === 'golden' || (snap.settings.todMode === 'auto' && (snap.tod < 0.3 || snap.tod > 0.68))
      ? '🌅' : '☀️';

  return (
    <div dir="rtl" className="game-shell select-none bg-[#120d08] text-amber-50 font-sans">
      {/* Live 3D WebGL viewport + 2D crisp overlay */}
      <canvas ref={canvasRef} className="w-full h-full block touch-none" />
      <canvas ref={overlayRef} className="absolute inset-0 w-full h-full pointer-events-none" />
      <div
        ref={boxRef}
        className="absolute hidden pointer-events-none border border-emerald-300 bg-emerald-400/15 rounded-xs"
      />
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void ctrl().importSave(f);
          e.target.value = '';
        }}
      />

      {/* ───────────────────────── LOADING SCREEN ───────────────────────── */}
      {snap.phase === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,#3a2612_0%,#120d08_72%)] p-6 z-50">
          <img src="icon.svg" alt="" className="w-20 h-20 mb-3 rounded-2xl shadow-2xl border border-amber-500/40" />
          <div className="text-2xl sm:text-3xl font-extrabold tracking-wide text-amber-200 drop-shadow mb-1">
            لالاموز کروسیدر
          </div>
          <div className="text-xs text-amber-300/75 mb-5">استراتژی سه‌بعدی قلعه‌سازی و نبردهای صحرایی</div>
          <div className="w-72 max-w-[85vw] h-3 bg-black/55 rounded-full overflow-hidden border border-amber-600/50 p-0.5">
            <div
              className="h-full rounded-full bg-gradient-to-l from-amber-300 via-amber-500 to-orange-600 transition-all duration-150"
              style={{ width: `${Math.max(4, Math.round(snap.loadP * 100))}%` }}
            />
          </div>
          <div className="mt-2.5 text-xs text-amber-200/80">
            {snap.loadLabel} — {fa(snap.loadP * 100)}٪
          </div>
        </div>
      )}

      {/* ───────────────────────── LIVE 3D START MENU (landscape-optimized) ───────────────────────── */}
      {snap.phase === 'menu' && (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/75 via-black/30 to-black/50 p-2 sm:p-4 z-30 safe-all">
          <div className="w-full max-w-3xl max-h-[94dvh] overflow-y-auto thin-scroll rounded-2xl crusader-panel p-3.5 sm:p-5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 sm:gap-5 items-stretch">
              {/* Right branding & quick launch */}
              <div className="sm:col-span-5 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2.5">
                      <img src="icon.svg" alt="" className="w-11 h-11 rounded-xl border border-amber-400/50 shadow-lg shrink-0" />
                      <div>
                        <h1 className="text-lg sm:text-2xl font-extrabold text-amber-200 leading-tight">
                          لالاموز کروسیدر
                        </h1>
                        <p className="text-[10px] sm:text-[11px] text-amber-300/75">
                          نسخه پیشرفته • ۱۰۰٪ آفلاین و استاتیک
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-2 text-[10px] text-amber-200/85">
                    <span className="px-2 py-0.5 rounded-full bg-amber-900/45 border border-amber-600/35">🏰 ۱۰۷ مدل سه‌بعدی PBR</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-900/45 border border-amber-600/35">⚔ ۲۰ نوع نیرو و محاصره</span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-900/45 border border-amber-600/35">🌾 ۱۷ منبع واقعی</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {snap.slots.find((s) => s.id === 'auto') && (
                    <button
                      onClick={() => void ctrl().openSlot('auto')}
                      className="w-full py-2 px-3 rounded-xl bg-emerald-800/85 hover:bg-emerald-700 border border-emerald-400/45 font-bold text-xs sm:text-sm text-emerald-50 shadow-lg transition cursor-pointer"
                    >
                      ▶ ادامه آخرین نبرد
                    </button>
                  )}
                  <button
                    onClick={() => ctrl().newGame({ seed, size, enemies, diff })}
                    className="w-full py-2.5 px-3 rounded-xl crusader-btn-gold text-sm shadow-xl transition cursor-pointer"
                  >
                    ⚔ شروع نبرد تمام‌صفحه
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    {snap.fullscreenSupported && (
                      <button
                        onClick={() => void ctrl().toggleFullscreen()}
                        className="py-1.5 px-2 rounded-lg crusader-btn-dark text-[11px] text-amber-200 cursor-pointer"
                      >
                        {snap.fullscreen ? '⤓ خروج تمام‌صفحه' : '⛶ تمام‌صفحه افقی'}
                      </button>
                    )}
                    {snap.canInstall ? (
                      <button
                        onClick={() => void ctrl().installPwa()}
                        className="py-1.5 px-2 rounded-lg bg-amber-900/70 hover:bg-amber-800 border border-amber-500/50 text-[11px] text-amber-100 font-semibold cursor-pointer"
                      >
                        📲 نصب (بدون نوار کروم)
                      </button>
                    ) : onExit ? (
                      <button
                        onClick={onExit}
                        className="py-1.5 px-2 rounded-lg crusader-btn-dark text-[11px] text-amber-300/90 cursor-pointer"
                      >
                        ← بازگشت به لالاموز
                      </button>
                    ) : (
                      <button
                        onClick={() => fileRef.current?.click()}
                        className="py-1.5 px-2 rounded-lg crusader-btn-dark text-[11px] text-amber-200 cursor-pointer"
                      >
                        📥 ورود فایل ذخیره
                      </button>
                    )}
                  </div>
                  {snap.canInstall && onExit && (
                    <button onClick={onExit} className="w-full py-1 text-[11px] text-amber-300/75 hover:text-amber-100 cursor-pointer">
                      ← بازگشت به لالاموز
                    </button>
                  )}
                </div>
              </div>

              {/* Left skirmish configuration & saved games */}
              <div className="sm:col-span-7 flex flex-col justify-between gap-2.5 sm:border-r sm:border-amber-600/25 sm:pr-4">
                <div className="bg-black/35 rounded-xl p-2.5 sm:p-3 border border-amber-600/25 space-y-2.5">
                  <div className="text-xs font-bold text-amber-200 flex items-center justify-between">
                    <span>⚙ تنظیمات نقشه نبرد</span>
                    <span className="text-[10px] font-normal text-amber-300/65">چشم‌انداز زنده در پس‌زمینه</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span className="text-amber-200/80 block">اندازه نقشه</span>
                      <div className="grid grid-cols-3 gap-1">
                        {[[80, 'کوچک'], [96, 'متوسط'], [128, 'بزرگ']].map(([v, l]) => (
                          <button
                            key={String(v)}
                            onClick={() => setSize(v as number)}
                            className={`py-1 rounded border text-[10px] cursor-pointer ${size === v ? 'bg-amber-600/80 border-amber-300 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35 text-amber-200'}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-amber-200/80 block">تعداد حریفان</span>
                      <div className="grid grid-cols-3 gap-1">
                        {[1, 2, 3].map((v) => (
                          <button
                            key={v}
                            onClick={() => setEnemies(v)}
                            className={`py-1 rounded border text-[10px] cursor-pointer ${enemies === v ? 'bg-amber-600/80 border-amber-300 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35 text-amber-200'}`}
                          >
                            {fa(v)} حریف
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-amber-200/80 block">درجه سختی</span>
                      <div className="grid grid-cols-3 gap-1">
                        {[[0, 'آسان'], [1, 'عادی'], [2, 'سخت']].map(([v, l]) => (
                          <button
                            key={String(v)}
                            onClick={() => setDiff(v as number)}
                            className={`py-1 rounded border text-[10px] cursor-pointer ${diff === v ? 'bg-amber-600/80 border-amber-300 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35 text-amber-200'}`}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-amber-200/80 block">کد نقشه (Seed)</span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          value={seed}
                          onChange={(e) => setSeed(+e.target.value || 1)}
                          className="w-full px-2 py-1 rounded bg-black/50 border border-amber-700/40 text-amber-100 text-[11px]"
                        />
                        <button
                          onClick={() => setSeed(Math.floor(1000 + Math.random() * 8999))}
                          className="px-2 rounded bg-amber-800/70 hover:bg-amber-700 border border-amber-500/40 cursor-pointer"
                          title="نقشه تصادفی"
                        >
                          🎲
                        </button>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Saved games compact list */}
                <div className="bg-black/30 rounded-xl p-2.5 border border-amber-600/20">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-amber-200 mb-1.5">
                    <span>💾 بازی‌های ذخیره‌شده ({fa(snap.slots.length)})</span>
                    <button
                      onClick={() => fileRef.current?.click()}
                      className="text-[10px] text-amber-300 hover:underline cursor-pointer"
                    >
                      📥 ورود JSON
                    </button>
                  </div>
                  {snap.slots.length === 0 ? (
                    <div className="text-[10px] text-amber-200/50 text-center py-2">
                      هنوز بازی ذخیره نشده است (ذخیره خودکار در IndexedDB مرورگر)
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-24 overflow-y-auto thin-scroll">
                      {snap.slots.map((s) => (
                        <div key={s.id} className="flex items-center justify-between gap-2 bg-black/45 px-2 py-1 rounded-lg border border-amber-700/25 text-[10px]">
                          <div className="truncate">
                            <span className="font-bold text-amber-100">{s.name}</span>
                            <span className="text-amber-300/65 mr-1.5">👥{fa(s.pop)} • {fmtTime(s.played)}</span>
                          </div>
                          <div className="flex gap-1 shrink-0">
                            <button onClick={() => void ctrl().openSlot(s.id)} className="px-2 py-0.5 rounded bg-emerald-700/80 hover:bg-emerald-600 text-white cursor-pointer">
                              بارگذاری
                            </button>
                            <button onClick={() => void ctrl().delSlot(s.id)} className="px-1.5 py-0.5 rounded bg-red-900/70 hover:bg-red-800 text-red-200 cursor-pointer">
                              ✕
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {snap.usingFallback && (
                  <div className="text-[10px] text-amber-300/90 bg-amber-950/60 border border-amber-700/40 rounded-lg px-2 py-1">
                    توجه: {fa(snap.failedCount)} فایل با مدل جایگزین بارگذاری شد.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ───────────────────────── IN-GAME HUD (COMPACT LANDSCAPE-FIRST) ───────────────────────── */}
      {snap.phase === 'playing' && t && st && (
        <>
          {/* TOP RESOURCE & CONTROL BAR */}
          <div className="absolute top-0 inset-x-0 z-20 safe-top safe-x pointer-events-none">
            <div className="flex items-center justify-between gap-1 px-1.5 py-1 bg-gradient-to-b from-[#171009]/95 via-[#1c130b]/90 to-[#140e08]/85 border-b border-amber-500/35 backdrop-blur-md pointer-events-auto shadow-lg">
              {/* Resources & Stats (scrollable on tiny phones) */}
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
                <button
                  onClick={() => { setShowResPop((v) => !v); setShowPopBreak(false); }}
                  className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-lg bg-black/40 hover:bg-black/60 border border-amber-600/30 text-[11px] shrink-0 cursor-pointer"
                  title="مشاهده همه ۱۷ منبع"
                >
                  <ResChip icon="🪙" val={t.res.gold} cls="text-amber-300 font-bold" />
                  <ResChip icon="🪵" val={t.res.wood} />
                  <ResChip icon="🪨" val={t.res.stone} />
                  <ResChip icon="⛏️" val={t.res.iron} />
                  <ResChip icon="🍞" val={st.foodTotal} cls={st.foodTotal < 15 ? 'text-red-300 font-bold' : 'text-amber-50'} />
                  <ResChip icon="💧" val={t.res.water} cls={t.thirst ? 'text-red-300 font-bold' : 'text-sky-200'} />
                  <ResChip icon="⚔️" val={t.res.weapons} hideSm />
                  <ResChip icon="🛡️" val={t.res.armor} hideSm />
                  <ResChip icon="🏺" val={t.res.ale} hideMd />
                  <span className="text-[9px] text-amber-400/80">▾</span>
                </button>

                {/* Popularity breakdown trigger */}
                <button
                  onClick={() => { setShowPopBreak((v) => !v); setShowResPop(false); }}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-lg bg-black/45 hover:bg-black/65 border border-amber-600/35 text-[11px] font-bold shrink-0 cursor-pointer ${popColor}`}
                  title="جزئیات محبوبیت"
                >
                  <span>👑</span>
                  <span>{fa(popVal)}</span>
                  <span className="text-[9px] opacity-75">
                    {st.targetPop > popVal + 1 ? '▲' : st.targetPop < popVal - 1 ? '▼' : '•'}
                  </span>
                </button>

                {/* Population & Army */}
                <div className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-lg bg-black/35 border border-amber-700/25 text-[11px] shrink-0">
                  <span title="شهروندان / مسکن">👥 {fa(st.peasants)}/{fa(st.housing)}</span>
                  {st.idle > 0 && <span className="text-[9px] text-emerald-300 hidden md:inline">(آزاد {fa(st.idle)})</span>}
                  <span className="text-amber-700">|</span>
                  <button onClick={() => ctrl().selectArmy()} className="hover:text-amber-200 cursor-pointer" title="انتخاب کل ارتش">
                    ⚔ {fa(st.army)}
                  </button>
                </div>

                {/* Clock & Drought alert */}
                <div className="hidden lg:flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-black/30 text-[10px] text-amber-200/85 shrink-0">
                  <span>{todIcon}</span>
                  <span>{fmtTime(snap.time)}</span>
                  <span className="text-amber-300/50">• {snap.fps}fps</span>
                </div>
                {snap.drought && (
                  <span className="px-1.5 py-0.5 rounded bg-orange-900/80 border border-orange-400/50 text-[10px] text-orange-100 shrink-0">
                    ☀ خشکسالی
                  </span>
                )}
              </div>

              {/* Speed + Panels + Fullscreen */}
              <div className="flex items-center gap-1 shrink-0">
                <div className="hidden sm:flex items-center bg-black/45 rounded-lg border border-amber-700/35 overflow-hidden text-[10px]">
                  <button
                    onClick={() => ctrl().togglePause()}
                    className={`px-1.5 py-1 cursor-pointer ${snap.paused ? 'bg-amber-500 text-stone-950 font-bold' : 'hover:bg-amber-800/40'}`}
                    title="توقف (Space)"
                  >
                    {snap.paused ? '▶' : '⏸'}
                  </button>
                  {[1, 2, 4, 8].map((sp) => (
                    <button
                      key={sp}
                      onClick={() => ctrl().setSpeed(sp)}
                      className={`px-1.5 py-1 cursor-pointer ${!snap.paused && snap.speed === sp ? 'bg-amber-600/90 text-stone-950 font-bold' : 'hover:bg-amber-800/40'}`}
                    >
                      {sp}×
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => ctrl().setSpeed(snap.paused ? 1 : snap.speed >= 4 ? 1 : snap.speed * 2)}
                  className="sm:hidden px-1.5 py-1 rounded-lg crusader-btn-dark text-[10px] font-bold text-amber-200 cursor-pointer"
                >
                  {snap.paused ? '⏸' : `${snap.speed}×`}
                </button>

                <TopBtn icon="⚖️" label="بازار" active={panel === 'market'} onClick={() => setPanel(panel === 'market' ? null : 'market')} />
                <TopBtn icon="🤝" label="دیپلماسی" active={panel === 'diplomacy'} onClick={() => setPanel(panel === 'diplomacy' ? null : 'diplomacy')} />
                <TopBtn icon="📜" label="حکومت" active={panel === 'gov'} onClick={() => setPanel(panel === 'gov' ? null : 'gov')} />
                <TopBtn icon="💾" label="ذخیره" active={panel === 'save'} onClick={() => setPanel(panel === 'save' ? null : 'save')} />
                <TopBtn icon="⚙" label="تنظیمات" active={panel === 'settings'} onClick={() => setPanel(panel === 'settings' ? null : 'settings')} />
                <TopBtn icon="?" label="راهنما" active={panel === 'help'} onClick={() => setPanel(panel === 'help' ? null : 'help')} hideSm />
                {snap.fullscreenSupported && (
                  <button
                    onClick={() => void ctrl().toggleFullscreen()}
                    className={`px-1.5 py-1 rounded-lg border text-[11px] cursor-pointer ${snap.fullscreen ? 'bg-emerald-900/70 border-emerald-400/50 text-emerald-100' : 'bg-amber-700/80 border-amber-300/60 text-stone-950 font-bold'}`}
                    title="تمام‌صفحه واقعی (F)"
                  >
                    {snap.fullscreen ? '⤓' : '⛶'}
                  </button>
                )}
                <button
                  onClick={() => ctrl().backToMenu()}
                  className="px-1.5 py-1 rounded-lg crusader-btn-dark text-[11px] text-amber-200 cursor-pointer"
                  title="منوی اصلی"
                >
                  ⌂
                </button>
              </div>
            </div>

            {/* Subtle fullscreen nudge pill on mobile browser when not fullscreen */}
            {isTouch && snap.fullscreenSupported && !snap.fullscreen && !snap.standalone && !fsBannerDismissed && !panel && (
              <div className="flex justify-center mt-1 pointer-events-none">
                <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1d130a]/92 border border-amber-400/60 shadow-lg text-[10px] text-amber-100">
                  <button onClick={() => void ctrl().enterFullscreen()} className="font-bold text-amber-200 cursor-pointer">
                    ⛶ مخفی کردن نوار بالای مرورگر (تمام‌صفحه)
                  </button>
                  <button onClick={() => setFsBannerDismissed(true)} className="text-amber-400/75 px-1 cursor-pointer">✕</button>
                </div>
              </div>
            )}

            {/* 17-Resource Popover */}
            {showResPop && (
              <div className="pointer-events-auto mt-1 mr-2 w-80 max-w-[92vw] crusader-panel rounded-xl p-2.5 text-[11px]">
                <div className="flex items-center justify-between mb-1.5 font-bold text-amber-200">
                  <span>📦 انبار کامل منابع (۱۷ کالا)</span>
                  <button onClick={() => setShowResPop(false)} className="text-amber-400 cursor-pointer">✕</button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {RES.map((r) => (
                    <div key={r} className="flex items-center justify-between bg-black/40 px-1.5 py-1 rounded border border-amber-700/20">
                      <span className="truncate">{RES_INFO[r].icon} {RES_INFO[r].name}</span>
                      <span className="font-bold text-amber-100 mr-1">{fa(t.res[r])}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-1.5 flex justify-between text-[10px] text-amber-300/80 border-t border-amber-700/30 pt-1">
                  <span>درآمد مالیات: +{fa(st.income * 60)}/د</span>
                  <span>دستمزد سپاه: -{fa(st.wages * 60)}/د</span>
                  <span>تنوع غذا: {fa(st.variety)}</span>
                </div>
              </div>
            )}

            {/* Popularity Breakdown Popover */}
            {showPopBreak && (
              <div className="pointer-events-auto mt-1 mr-12 w-64 max-w-[90vw] crusader-panel rounded-xl p-2.5 text-[11px]">
                <div className="flex items-center justify-between mb-1.5 font-bold text-amber-200">
                  <span>👑 جزئیات محبوبیت ({fa(popVal)} ← {fa(st.targetPop)})</span>
                  <button onClick={() => setShowPopBreak(false)} className="text-amber-400 cursor-pointer">✕</button>
                </div>
                <PopBreakRows p={st.popParts} />
              </div>
            )}
          </div>

          {/* ADVISOR BANNER + TOAST */}
          <div className="absolute top-12 inset-x-0 z-10 flex flex-col items-center gap-1 pointer-events-none px-2">
            {snap.toast && (
              <div
                key={snap.toast.id}
                className={`px-3 py-1 rounded-full border text-[11px] font-semibold shadow-xl backdrop-blur-md ${
                  snap.toast.kind === 'good'
                    ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-100'
                    : snap.toast.kind === 'bad'
                      ? 'bg-red-950/92 border-red-400/70 text-red-100'
                      : snap.toast.kind === 'warn'
                        ? 'bg-amber-950/92 border-amber-400/70 text-amber-100'
                        : 'bg-stone-900/90 border-amber-600/50 text-amber-100'
                }`}
              >
                {snap.toast.msg}
              </div>
            )}
            {snap.advisor && !panel && !snap.toast && (
              <div
                className={`px-2.5 py-0.5 rounded-full border text-[10px] sm:text-[11px] shadow backdrop-blur-sm ${
                  snap.advisor.tone === 'warn'
                    ? 'bg-red-950/82 border-red-500/55 text-red-100'
                    : 'bg-[#1c130a]/78 border-amber-500/35 text-amber-100/95'
                }`}
              >
                {snap.advisor.text}
              </div>
            )}
          </div>

          {/* TOUCH MODE FLOATING PILLS (left edge for comfortable one-hand thumb control) */}
          {isTouch && !snap.place && (
            <div className="absolute right-2 top-1/2 -translate-y-1/2 z-10 flex flex-col gap-1 safe-right">
              {([
                ['pan', '✋', 'جابه‌جایی'],
                ['box', '⬚', 'کادر سپاه'],
                ['order', '⚔', 'فرمان'],
              ] as const).map(([m, ic, lb]) => (
                <button
                  key={m}
                  onClick={() => ctrl().setTouchMode(m)}
                  className={`w-10 h-10 rounded-xl border flex flex-col items-center justify-center text-[10px] leading-tight shadow-lg cursor-pointer ${
                    snap.touchMode === m
                      ? 'bg-amber-500 border-amber-200 text-stone-950 font-bold'
                      : 'bg-[#1c130a]/85 border-amber-600/40 text-amber-200'
                  }`}
                  title={lb}
                >
                  <span className="text-sm">{ic}</span>
                  <span className="text-[8px]">{lb.split(' ')[0]}</span>
                </button>
              ))}
            </div>
          )}

          {/* BOTTOM-LEFT MINIMAP + QUICK CAMERA & CONTROL GROUPS */}
          <div className="absolute bottom-1.5 left-1.5 z-20 flex flex-col items-start gap-1 safe-bottom safe-left">
            {/* Control groups 1..4 */}
            {snap.groups.some((n) => n > 0) && (
              <div className="flex gap-1">
                {snap.groups.map((n, i) => n > 0 && (
                  <button
                    key={i}
                    onClick={() => ctrl().recallGroup(i)}
                    className="px-1.5 py-0.5 rounded bg-[#1b1209]/90 hover:bg-amber-700/70 border border-amber-500/45 text-[9px] text-amber-100 font-bold cursor-pointer"
                    title={`گروه ${fa(i + 1)} (Shift+${i + 1})`}
                  >
                    #{fa(i + 1)}:{fa(n)}
                  </button>
                ))}
              </div>
            )}
            <div className="crusader-panel rounded-xl p-1 flex flex-col gap-1">
              <canvas
                ref={miniRef}
                width={128}
                height={128}
                onPointerDown={(e) => { miniDragRef.current = true; e.currentTarget.setPointerCapture(e.pointerId); handleMiniPointer(e); }}
                onPointerMove={(e) => { if (miniDragRef.current) handleMiniPointer(e); }}
                onPointerUp={() => { miniDragRef.current = false; }}
                onPointerCancel={() => { miniDragRef.current = false; }}
                className="w-[84px] h-[84px] sm:w-[116px] sm:h-[116px] rounded-lg border border-amber-600/40 cursor-crosshair touch-none block"
              />
              <div className="grid grid-cols-5 gap-0.5 text-[10px]">
                <button onClick={() => ctrl().centerKeep()} className="py-0.5 rounded bg-black/50 hover:bg-amber-800/50 cursor-pointer" title="قلعه (H)">🏰</button>
                <button onClick={() => ctrl().selectArmy()} className="py-0.5 rounded bg-black/50 hover:bg-amber-800/50 cursor-pointer" title="انتخاب کل ارتش">⚔</button>
                <button onClick={() => ctrl().igniteAllPitch()} className="py-0.5 rounded bg-black/50 hover:bg-orange-800/60 cursor-pointer" title="روشن کردن همه خندق‌های قیر">🔥</button>
                <button onClick={() => ctrl().jumpLastAlert()} className="py-0.5 rounded bg-black/50 hover:bg-red-800/60 cursor-pointer" title="پرش به آخرین هشدار نبرد">⚠</button>
                <button onClick={() => setPanel(panel === 'log' ? null : 'log')} className="py-0.5 rounded bg-black/50 hover:bg-amber-800/50 cursor-pointer" title="گزارش وقایع">📰</button>
              </div>
            </div>
          </div>

          {/* SELECTION INSPECTOR (Building or Army — right above bottom bar on the right) */}
          {(selB && selBDef) || hasUnits ? (
            <div className="absolute right-1.5 bottom-[114px] sm:bottom-[126px] z-20 w-[260px] sm:w-[304px] max-w-[calc(100vw-115px)] crusader-panel rounded-xl p-2 text-[11px] safe-right">
              {selB && selBDef && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={buildingIconUrl(selBDef.model)}
                        alt=""
                        className="w-9 h-9 object-contain rounded-lg bg-black/45 p-0.5 border border-amber-600/35 shrink-0"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-amber-100 truncate flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: TEAM_HEX[selB.team] }} />
                          {selBDef.name}
                        </div>
                        <div className="text-[10px] text-amber-300/75 truncate">
                          {selB.prog < 1
                            ? `در حال ساخت (${fa(selB.prog * 100)}٪)`
                            : selBDef.workers > 0
                              ? `کارگر: ${fa(selB.workers.length)}/${fa(selBDef.workers)} • ${selB.status || 'فعال'}`
                              : selB.burn > 0
                                ? '🔥 در حال سوختن!'
                                : selB.pitchFire > 0
                                  ? '🔥 شعله‌ور!'
                                  : selBDef.desc.slice(0, 38)}
                        </div>
                      </div>
                    </div>
                    <button onClick={() => { ctrl().selBuilding = 0; ctrl().emit(); }} className="text-amber-400 px-1 cursor-pointer">✕</button>
                  </div>

                  {/* HP Bar */}
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <div className="flex-1 h-2 rounded-full bg-black/60 overflow-hidden border border-amber-700/30">
                      <div
                        className={`h-full ${selB.prog < 1 ? 'bg-amber-400' : selB.team === 0 ? 'bg-emerald-400' : 'bg-red-400'}`}
                        style={{ width: `${Math.round(100 * (selB.prog < 1 ? selB.prog : selB.hp / selB.maxHp))}%` }}
                      />
                    </div>
                    <span className="text-amber-200/80 shrink-0">{fa(selB.hp)}/{fa(selB.maxHp)}</span>
                  </div>

                  {/* Player building actions */}
                  {selB.team === 0 && (
                    <div className="flex flex-wrap gap-1">
                      {selB.prog >= 1 && selB.hp < selB.maxHp && (
                        <button onClick={() => ctrl().repair()} className="px-2 py-1 rounded-lg bg-emerald-800/80 hover:bg-emerald-700 border border-emerald-400/40 text-[10px] cursor-pointer">
                          🔧 تعمیر
                        </button>
                      )}
                      {selB.type === 'pitchditch' && selB.prog >= 1 && selB.pitchFire <= 0 && (
                        <button onClick={() => ctrl().ignitePitch(selB.id)} className="px-2 py-1 rounded-lg bg-orange-700 hover:bg-orange-600 border border-amber-300/60 text-[10px] font-bold cursor-pointer">
                          🔥 روشن کردن قیر
                        </button>
                      )}
                      {selB.type === 'keep' && (
                        <button onClick={() => ctrl().expand()} className="px-2 py-1 rounded-lg bg-amber-700/85 hover:bg-amber-600 border border-amber-300/50 text-[10px] font-bold text-stone-950 cursor-pointer">
                          🗺 توسعه قلمرو
                        </button>
                      )}
                      {selB.type !== 'keep' && (
                        <button onClick={() => ctrl().demolish()} className="px-2 py-1 rounded-lg bg-red-950/80 hover:bg-red-900 border border-red-600/45 text-red-200 text-[10px] cursor-pointer">
                          🗑 تخریب (۶۰٪ بازگشت)
                        </button>
                      )}
                    </div>
                  )}

                  {/* Training Queue (click chip to cancel & refund 100%) */}
                  {selB.team === 0 && selB.queue.length > 0 && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                      <span className="text-[9px] text-amber-300/70 shrink-0">صف:</span>
                      {selB.queue.map((q, idx) => (
                        <button
                          key={idx}
                          onClick={() => ctrl().cancelQueue(idx)}
                          className="px-1.5 py-0.5 rounded bg-amber-900/65 hover:bg-red-900/75 border border-amber-500/40 text-[9px] shrink-0 cursor-pointer"
                          title="برای لغو و بازگشت ۱۰۰٪ منابع کلیک کنید"
                        >
                          {UNITS[q.type]?.icon} {idx === 0 ? `${Math.ceil(q.t)}ث` : ''} ✕
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Military Training Grid */}
                  {selB.team === 0 && selB.prog >= 1 && selBDef.train && selBDef.train.length > 0 && (
                    <div className="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto thin-scroll pt-0.5">
                      {selBDef.train.map((uid) => {
                        const u = UNITS[uid]; if (!u) return null;
                        const ok = canAfford(u.cost);
                        return (
                          <button
                            key={uid}
                            onClick={() => ctrl().train(uid)}
                            className={`flex items-center gap-1.5 p-1 rounded-lg border text-right transition cursor-pointer ${
                              ok
                                ? 'bg-black/45 hover:bg-amber-900/55 border-amber-600/40'
                                : 'bg-black/30 border-amber-900/30 opacity-55'
                            }`}
                            title={u.desc}
                          >
                            {u.imgIcon ? (
                              <img src={u.imgIcon} alt="" className="w-6 h-6 object-contain shrink-0" />
                            ) : (
                              <span
                                className="w-6 h-6 rounded-md flex items-center justify-center text-xs shrink-0"
                                style={{ background: `${u.accent}28`, border: `1px solid ${u.accent}70` }}
                              >
                                {u.icon}
                              </span>
                            )}
                            <div className="min-w-0 flex-1 leading-tight">
                              <div className="text-[10px] font-bold text-amber-100 truncate">{u.name}</div>
                              <div className="text-[9px] text-amber-300/80 truncate">{formatCostMini(u.cost)}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {hasUnits && !selB && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-emerald-300">⚔ سپاه انتخاب‌شده ({fa(snap.selUnits.length)})</div>
                    <button onClick={() => { ctrl().selected.clear(); ctrl().emit(); }} className="text-amber-400 px-1 cursor-pointer">✕</button>
                  </div>
                  <div className="flex flex-wrap gap-1 max-h-14 overflow-y-auto thin-scroll">
                    {unitSummary.map(([ut, info]) => (
                      <span key={ut} className="px-1.5 py-0.5 rounded bg-black/50 border border-amber-700/35 text-[10px]">
                        {UNITS[ut]?.icon} {UNITS[ut]?.name} ×{fa(info.n)}
                        {info.kills > 0 && <span className="text-amber-300 mr-1">★{fa(info.kills)}</span>}
                      </span>
                    ))}
                  </div>
                  {/* Stances */}
                  <div className="grid grid-cols-3 gap-1 text-[10px]">
                    {([
                      ['aggressive', '⚔ تهاجمی'],
                      ['defensive', '🛡 تدافعی'],
                      ['hold', '⚓ ایست'],
                    ] as [Stance, string][]).map(([stKey, lb]) => (
                      <button
                        key={stKey}
                        onClick={() => ctrl().setStance(stKey)}
                        className={`py-0.5 rounded border cursor-pointer ${
                          snap.selStance === stKey
                            ? 'bg-amber-600/85 border-amber-200 text-stone-950 font-bold'
                            : 'bg-black/45 border-amber-700/35 text-amber-200'
                        }`}
                      >
                        {lb}
                      </button>
                    ))}
                  </div>
                  {/* Orders + control group assign */}
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    <button
                      onClick={() => ctrl().toggleAmove()}
                      className={`px-2 py-0.5 rounded border cursor-pointer ${snap.amove ? 'bg-red-600 border-red-200 text-white font-bold' : 'bg-black/50 border-amber-700/40 text-amber-100'}`}
                    >
                      ⚔ حمله-حرکت
                    </button>
                    <button onClick={() => ctrl().guard()} className="px-2 py-0.5 rounded bg-black/50 border border-amber-700/40 cursor-pointer">
                      🛡 نگهبانی
                    </button>
                    <button onClick={() => ctrl().retreat()} className="px-2 py-0.5 rounded bg-sky-950/80 border border-sky-600/45 text-sky-200 cursor-pointer">
                      ↩ عقب‌نشینی
                    </button>
                  </div>
                  <div className="flex items-center gap-1 text-[9px] text-amber-300/75">
                    <span>ثبت گروه:</span>
                    {[0, 1, 2, 3].map((i) => (
                      <button
                        key={i}
                        onClick={() => ctrl().assignGroup(i)}
                        className="px-1.5 py-0.5 rounded bg-black/50 hover:bg-amber-700/60 border border-amber-700/40 text-amber-100 cursor-pointer"
                      >
                        +{fa(i + 1)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* BOTTOM BUILD BAR (anchored right/center so minimap stays clear on the left!) */}
          <div className="absolute bottom-1.5 right-1.5 left-[104px] sm:left-[138px] z-20 flex flex-col items-stretch gap-1 pointer-events-none safe-bottom safe-right">
            {/* Active Placement Banner */}
            {(snap.place || snap.demolishMode || snap.amove) && (
              <div className="pointer-events-auto self-start flex items-center gap-2 px-2.5 py-1 rounded-xl crusader-panel text-[11px]">
                {snap.place ? (
                  <>
                    <span className="font-bold text-amber-200">
                      🏗 {BUILDINGS[snap.place].name}
                      {BUILDINGS[snap.place].lineBuild && <span className="text-[10px] text-emerald-300 mr-1">(برای ردیف بکشید)</span>}
                    </span>
                    <button onClick={() => ctrl().rotateBuild()} className="px-2 py-0.5 rounded bg-amber-800/80 hover:bg-amber-700 border border-amber-500/40 text-[10px] cursor-pointer">
                      ↻ چرخش (R)
                    </button>
                    <button onClick={() => ctrl().setPlace(null)} className="px-2 py-0.5 rounded bg-red-900/80 hover:bg-red-800 text-[10px] cursor-pointer">
                      ✕ لغو
                    </button>
                  </>
                ) : snap.demolishMode ? (
                  <>
                    <span className="font-bold text-red-300">🔨 حالت تخریب فعال — روی ساختمان خود بزنید</span>
                    <button onClick={() => ctrl().toggleDemolish()} className="px-2 py-0.5 rounded bg-stone-800 text-[10px] cursor-pointer">✕ لغو</button>
                  </>
                ) : (
                  <>
                    <span className="font-bold text-amber-300">⚔ مقصد حمله-حرکت را انتخاب کنید</span>
                    <button onClick={() => ctrl().toggleAmove()} className="px-2 py-0.5 rounded bg-stone-800 text-[10px] cursor-pointer">✕ لغو</button>
                  </>
                )}
              </div>
            )}

            <div className="pointer-events-auto crusader-panel rounded-xl overflow-hidden">
              {/* Category Tabs */}
              <div className="flex items-center justify-between gap-1 px-1.5 py-1 bg-black/35 border-b border-amber-600/25">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {BUILD_ORDER_UI.map((ck) => (
                    <button
                      key={ck}
                      onClick={() => { setCat(ck); setBarOpen(true); }}
                      className={`px-2 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-semibold shrink-0 transition cursor-pointer ${
                        cat === ck && barOpen
                          ? 'bg-gradient-to-b from-amber-400 to-amber-600 text-stone-950 font-bold shadow'
                          : 'text-amber-200/85 hover:bg-amber-900/45'
                      }`}
                    >
                      {CAT_NAMES[ck]}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => ctrl().toggleDemolish()}
                    className={`px-1.5 py-0.5 rounded-lg text-[10px] border cursor-pointer ${
                      snap.demolishMode
                        ? 'bg-red-700 border-red-300 text-white font-bold'
                        : 'bg-black/40 border-amber-700/35 text-red-200/85 hover:bg-red-950/60'
                    }`}
                    title="تخریب سریع"
                  >
                    🔨
                  </button>
                  <button
                    onClick={() => setBarOpen((v) => !v)}
                    className="px-1.5 py-0.5 rounded-lg bg-black/40 border border-amber-700/35 text-[10px] text-amber-200 cursor-pointer"
                    title={barOpen ? 'بستن نوار ساخت' : 'باز کردن نوار ساخت'}
                  >
                    {barOpen ? '▾' : '▴'}
                  </button>
                </div>
              </div>

              {/* Real 3D WebP Icon Strip */}
              {barOpen && (
                <div className="flex items-stretch gap-1 p-1.5 overflow-x-auto thin-scroll">
                  {bList.map((b) => {
                    const active = snap.place === b.id;
                    const ok = canAfford(b.cost);
                    return (
                      <button
                        key={b.id}
                        onClick={() => ctrl().setPlace(active ? null : b.id)}
                        className={`relative flex flex-col items-center justify-between w-[66px] sm:w-[74px] shrink-0 p-1 rounded-xl border transition cursor-pointer ${
                          active
                            ? 'bg-amber-500/30 border-amber-300 ring-1 ring-amber-300 shadow-lg'
                            : ok
                              ? 'bg-black/45 hover:bg-amber-900/45 border-amber-700/35'
                              : 'bg-black/30 border-amber-950/50 opacity-50'
                        }`}
                        title={`${b.name}: ${b.desc}`}
                      >
                        {b.lineBuild && (
                          <span className="absolute top-0.5 left-1 text-[8px] text-emerald-300" title="قابل کشیدن ردیفی">⋯</span>
                        )}
                        <img
                          src={buildingIconUrl(b.model)}
                          alt={b.name}
                          loading="lazy"
                          className="w-8 h-8 sm:w-9 sm:h-9 object-contain drop-shadow-[0_2px_3px_rgba(0,0,0,0.8)]"
                          onError={(e) => { e.currentTarget.style.opacity = '0.2'; }}
                        />
                        <div className="text-[9px] font-bold text-amber-100 leading-tight truncate w-full text-center">
                          {b.name}
                        </div>
                        <div className="text-[8px] text-amber-300/85 truncate w-full text-center leading-tight">
                          {formatCostMini(b.cost)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ───────────────────────── MODAL PANELS ───────────────────────── */}
          {panel && (
            <div
              className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-xs p-2 sm:p-4 safe-all"
              onClick={() => setPanel(null)}
            >
              <div
                className="w-full max-w-2xl max-h-[84dvh] flex flex-col crusader-panel rounded-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between px-4 py-2.5 bg-black/40 border-b border-amber-600/30">
                  <div className="font-extrabold text-sm text-amber-200">
                    {panel === 'market' && '⚖️ بازار بزرگ کاروان'}
                    {panel === 'diplomacy' && '🤝 دیپلماسی و اتحاد امرا'}
                    {panel === 'gov' && '📜 مدیریت حکومت و زنجیره تولید'}
                    {panel === 'save' && '💾 ذخیره و بارگذاری (IndexedDB)'}
                    {panel === 'settings' && '⚙ تنظیمات گرافیک، نور و صدا'}
                    {panel === 'log' && '📰 گزارش وقایع قلعه'}
                    {panel === 'help' && '📖 راهنما و اعتبارنامه‌ها'}
                  </div>
                  <button onClick={() => setPanel(null)} className="px-2 py-0.5 rounded bg-black/50 hover:bg-red-900/60 text-amber-200 cursor-pointer">✕</button>
                </div>

                <div className="p-3 sm:p-4 overflow-y-auto thin-scroll text-xs space-y-3">
                  {/* MARKET */}
                  {panel === 'market' && (
                    <>
                      <div className="flex items-center justify-between bg-black/35 px-3 py-1.5 rounded-lg border border-amber-700/25">
                        <span>موجودی طلای شما: <b className="text-amber-300">{fa(t.res.gold)} 🪙</b></span>
                        <span className="text-[10px] text-amber-300/75">قیمت‌ها با عرضه و تقاضا تغییر می‌کنند</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {RES.filter((r) => r !== 'gold' && r !== 'water').map((r) => {
                          const info = RES_INFO[r];
                          const mul = snap.priceMult[r] || 1;
                          const bp = Math.max(1, Math.round(info.base * 1.32 * mul));
                          const sp = Math.max(1, Math.round(info.base * 0.72 * mul));
                          return (
                            <div key={r} className="flex items-center justify-between gap-1.5 bg-black/40 px-2.5 py-1.5 rounded-xl border border-amber-700/25">
                              <div className="min-w-0">
                                <div className="font-bold text-amber-100">{info.icon} {info.name} <span className="text-amber-300 font-normal">({fa(t.res[r])})</span></div>
                                <div className="text-[10px] text-amber-300/70">خرید {fa(bp)}🪙 • فروش {fa(sp)}🪙</div>
                              </div>
                              <div className="flex gap-1 text-[10px] shrink-0">
                                <button onClick={() => ctrl().trade(r, 5, true)} className="px-1.5 py-1 rounded bg-emerald-800/80 hover:bg-emerald-700 cursor-pointer">+۵</button>
                                <button onClick={() => ctrl().trade(r, 25, true)} className="px-1.5 py-1 rounded bg-emerald-900/90 hover:bg-emerald-700 cursor-pointer">+۲۵</button>
                                <button onClick={() => ctrl().trade(r, 5, false)} className="px-1.5 py-1 rounded bg-amber-800/80 hover:bg-amber-700 cursor-pointer">-۵</button>
                                <button onClick={() => ctrl().trade(r, 25, false)} className="px-1.5 py-1 rounded bg-amber-900/90 hover:bg-amber-700 cursor-pointer">-۲۵</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* DIPLOMACY */}
                  {panel === 'diplomacy' && (
                    <div className="space-y-2">
                      {snap.teams.filter((x) => !x.human).map((x) => {
                        const rel = t.rel[x.id] || 'war';
                        const badge = REL_LABEL[rel] || REL_LABEL.war;
                        const pers = x.personality ? PERSONALITIES[x.personality] : null;
                        const fav = Math.round(t.favor[x.id] ?? x.favor[0] ?? 0);
                        const xSt = snap.statsAll[x.id];
                        return (
                          <div key={x.id} className="bg-black/40 p-3 rounded-xl border border-amber-700/30 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: TEAM_HEX[x.id] }} />
                                <div>
                                  <div className="font-bold text-amber-100">
                                    {x.name} {!x.alive && <span className="text-red-400 text-[10px]">(شکست‌خورده)</span>}
                                  </div>
                                  {pers && (
                                    <div className="text-[10px] text-amber-300/75">
                                      شخصیت: {pers.name} ({pers.title}) • ارتش: {fa(xSt?.army ?? 0)} • ساختمان: {fa(xSt?.buildings ?? 0)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${badge.cls}`}>{badge.label}</span>
                            </div>

                            {x.alive && (
                              <>
                                <div className="flex items-center gap-2 text-[10px]">
                                  <span className="text-amber-200/80">اعتماد: {fa(fav)}/۱۰۰</span>
                                  <div className="flex-1 h-2 bg-black/60 rounded-full overflow-hidden border border-amber-700/30">
                                    <div className="h-full bg-gradient-to-l from-amber-300 to-emerald-400" style={{ width: `${Math.max(0, Math.min(100, fav))}%` }} />
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-1.5 text-[10px]">
                                  <button onClick={() => ctrl().dip(x.id, 'gift')} className="px-2 py-1 rounded-lg bg-amber-800/80 hover:bg-amber-700 cursor-pointer">
                                    🎁 هدیه (۱۲۰🪙)
                                  </button>
                                  {rel === 'war' && (
                                    <button onClick={() => ctrl().dip(x.id, 'peace')} className="px-2 py-1 rounded-lg bg-sky-800/80 hover:bg-sky-700 cursor-pointer">
                                      🕊 پیشنهاد صلح
                                    </button>
                                  )}
                                  {rel === 'peace' && (
                                    <button onClick={() => ctrl().dip(x.id, 'trade')} className="px-2 py-1 rounded-lg bg-emerald-800/80 hover:bg-emerald-700 cursor-pointer">
                                      🤝 پیمان تجارت (۱۰۰🪙)
                                    </button>
                                  )}
                                  {(rel === 'peace' || rel === 'trade') && (
                                    <button onClick={() => ctrl().dip(x.id, 'ally')} className="px-2 py-1 rounded-lg bg-amber-600/90 hover:bg-amber-500 text-stone-950 font-bold cursor-pointer">
                                      👑 اتحاد نظامی (۲۵۰🪙 • اعتماد ۵۸+)
                                    </button>
                                  )}
                                  {rel !== 'war' && (
                                    <button onClick={() => ctrl().dip(x.id, 'war')} className="px-2 py-1 rounded-lg bg-red-900/80 hover:bg-red-800 text-red-100 cursor-pointer">
                                      ⚔ اعلام جنگ
                                    </button>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                      <div className="text-[10px] text-amber-300/70">
                        💡 متحدان نظامی هنگام حمله دشمن نیروی کمکی اعزام می‌کنند و با اتحاد با همه امرای زنده پیروز می‌شوید!
                      </div>
                    </div>
                  )}

                  {/* GOVERNANCE */}
                  {panel === 'gov' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-3">
                        <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25">
                          <div className="font-bold text-amber-200 mb-1.5">💰 سطح مالیات</div>
                          <div className="grid grid-cols-5 gap-1 text-[10px]">
                            {TAX_LEVELS.map((tx, i) => (
                              <button
                                key={i}
                                onClick={() => ctrl().setTax(i)}
                                className={`py-1.5 rounded-lg border cursor-pointer ${t.tax === i ? 'bg-amber-500 border-amber-200 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35'}`}
                              >
                                <div>{tx.name}</div>
                                <div className="text-[9px] opacity-80">{tx.pop >= 0 ? `+${fa(tx.pop)}` : fa(tx.pop)}👑</div>
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25">
                          <div className="font-bold text-amber-200 mb-1.5">🍞 جیره غذایی</div>
                          <div className="grid grid-cols-5 gap-1 text-[10px]">
                            {RATIONS.map((rt, i) => (
                              <button
                                key={i}
                                onClick={() => ctrl().setRation(i)}
                                className={`py-1.5 rounded-lg border cursor-pointer ${t.ration === i ? 'bg-emerald-500 border-emerald-200 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35'}`}
                              >
                                <div>{rt.name}</div>
                                <div className="text-[9px] opacity-80">{rt.pop >= 0 ? `+${fa(rt.pop)}` : fa(rt.pop)}👑</div>
                              </button>
                            ))}
                          </div>
                        </div>
                        <button
                          onClick={() => ctrl().expand()}
                          className="w-full py-2 rounded-xl crusader-btn-gold text-xs cursor-pointer"
                        >
                          🗺 توسعه قلمرو (شعاع فعلی: {fa(t.territory)})
                        </button>
                      </div>

                      <div className="space-y-2.5">
                        <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25">
                          <div className="font-bold text-amber-200 mb-1">👑 تحلیل محبوبیت ({fa(popVal)} ← {fa(st.targetPop)})</div>
                          <PopBreakRows p={st.popParts} />
                        </div>
                        <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25 text-[10px] space-y-1 text-amber-200/85">
                          <div className="font-bold text-amber-200 text-[11px]">⛓ زنجیره‌های تولید کلیدی</div>
                          <div>🌾 مزرعه گندم ← 🌀 آسیاب بادی (آرد) ← 🍞 نانوایی (نان)</div>
                          <div>🌿 مزرعه رازک ← 🏺 کارگاه نوشیدنی ← 🏮 کاروانسرا (+۸👑)</div>
                          <div>⛏ معدن آهن ← ⚒ آهنگری (سلاح) / 🛡 زره‌سازی (زره)</div>
                          <div>🪵 چوب‌بر ← 🏹 کمان‌سازی / 🔱 نیزه‌سازی (سلاح بدون آهن!)</div>
                          <div>🔥 دیگ روغن ← تیرهای آتشین برای برج‌های اطراف!</div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* SAVE / LOAD */}
                  {panel === 'save' && (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => ctrl().exportSave()} className="px-3 py-1.5 rounded-lg bg-amber-800/80 hover:bg-amber-700 cursor-pointer">
                          📤 خروجی فایل JSON
                        </button>
                        <button onClick={() => fileRef.current?.click()} className="px-3 py-1.5 rounded-lg bg-sky-900/80 hover:bg-sky-800 cursor-pointer">
                          📥 ورود فایل JSON
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {['1', '2', '3', '4'].map((id) => {
                          const s = snap.slots.find((x) => x.id === id);
                          return (
                            <div key={id} className="flex items-center justify-between gap-2 bg-black/40 p-2.5 rounded-xl border border-amber-700/25">
                              <div>
                                <div className="font-bold text-amber-100">اسلات {fa(+id)}</div>
                                <div className="text-[10px] text-amber-300/70">
                                  {s ? `جمعیت ${fa(s.pop)} • زمان ${fmtTime(s.played)} • کد ${s.seed}` : 'خالی'}
                                </div>
                              </div>
                              <div className="flex gap-1.5 text-[11px]">
                                <button onClick={() => void ctrl().saveTo(id)} className="px-2.5 py-1 rounded-lg bg-amber-600/90 hover:bg-amber-500 text-stone-950 font-bold cursor-pointer">
                                  ذخیره
                                </button>
                                {s && (
                                  <>
                                    <button onClick={() => { setPanel(null); void ctrl().openSlot(id); }} className="px-2.5 py-1 rounded-lg bg-emerald-700/85 hover:bg-emerald-600 cursor-pointer">
                                      بارگذاری
                                    </button>
                                    <button onClick={() => void ctrl().delSlot(id)} className="px-2 py-1 rounded-lg bg-red-900/80 hover:bg-red-800 cursor-pointer">
                                      🗑
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* SETTINGS */}
                  {panel === 'settings' && (
                    <div className="space-y-3">
                      <div className="bg-black/35 p-3 rounded-xl border border-amber-700/25 space-y-2">
                        <div className="font-bold text-amber-200">🎨 کیفیت گرافیک (اعمال آنی)</div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {([['low', 'کم (سریع)'], ['medium', 'متوسط'], ['high', 'بالا (سایه ۴K)']] as const).map(([q, l]) => (
                            <button
                              key={q}
                              onClick={() => ctrl().applySettings({ quality: q })}
                              className={`py-1.5 rounded-lg border cursor-pointer ${snap.settings.quality === q ? 'bg-amber-500 border-amber-200 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35'}`}
                            >
                              {l}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-black/35 p-3 rounded-xl border border-amber-700/25 space-y-2">
                        <div className="font-bold text-amber-200">🌅 نورپردازی و زمان روز</div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {TOD_OPTS.map((o) => (
                            <button
                              key={o.id}
                              onClick={() => ctrl().applySettings({ todMode: o.id })}
                              className={`py-1.5 px-2 rounded-lg border text-[11px] cursor-pointer ${snap.settings.todMode === o.id ? 'bg-amber-500 border-amber-200 text-stone-950 font-bold' : 'bg-black/45 border-amber-700/35'}`}
                            >
                              {o.icon} {o.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="bg-black/35 p-3 rounded-xl border border-amber-700/25 space-y-2.5">
                        <label className="flex items-center justify-between gap-3">
                          <span>🔊 بلندی صدا ({fa(snap.settings.volume * 100)}٪)</span>
                          <input
                            type="range" min={0} max={1} step={0.05}
                            value={snap.settings.volume}
                            onChange={(e) => ctrl().applySettings({ volume: +e.target.value })}
                            className="w-40 accent-amber-400"
                          />
                        </label>
                        <ToggleRow label="🎵 نوای صحرا و صدای باد" val={snap.settings.music} onChange={(v) => ctrl().applySettings({ music: v })} />
                        <ToggleRow label="💾 ذخیره خودکار هر ۹۰ ثانیه" val={snap.settings.autosave} onChange={(v) => ctrl().applySettings({ autosave: v })} />
                        <ToggleRow label="💡 نکات مشاور قلعه" val={snap.settings.showTips} onChange={(v) => ctrl().applySettings({ showTips: v })} />
                        <ToggleRow label="✨ اعداد شناور تولید و نبرد" val={snap.settings.showFloats} onChange={(v) => ctrl().applySettings({ showFloats: v })} />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {snap.fullscreenSupported && (
                          <button onClick={() => void ctrl().toggleFullscreen()} className="px-3 py-1.5 rounded-lg crusader-btn-gold text-xs cursor-pointer">
                            {snap.fullscreen ? '⤓ خروج از تمام‌صفحه' : '⛶ فعال‌سازی تمام‌صفحه افقی'}
                          </button>
                        )}
                        {snap.canInstall && (
                          <button onClick={() => void ctrl().installPwa()} className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-xs font-bold cursor-pointer">
                            📲 نصب به عنوان اپلیکیشن تمام‌صفحه
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* LOG */}
                  {panel === 'log' && (
                    <div className="space-y-1">
                      {snap.log.slice().reverse().map((l, i) => (
                        <div key={i} className={`px-2.5 py-1 rounded-lg bg-black/40 border border-amber-800/25 flex justify-between gap-2 ${
                          l.kind === 'bad' ? 'text-red-300' : l.kind === 'good' ? 'text-emerald-300' : l.kind === 'warn' ? 'text-amber-300' : 'text-amber-100/90'
                        }`}>
                          <span>{l.msg}</span>
                          <span className="text-[10px] opacity-60 shrink-0">{fmtTime(l.t)}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* HELP & CREDITS */}
                  {panel === 'help' && (
                    <div className="space-y-2.5 text-[11px] leading-relaxed text-amber-100/90">
                      <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25">
                        <div className="font-bold text-amber-200 mb-1">🖥 کنترل دسکتاپ</div>
                        <div>• حرکت دوربین: <b>WASD / کلیدهای جهت</b> یا کشیدن با دکمه وسط (یا Alt + چپ)</div>
                        <div>• چرخش/زاویه دوربین: <b>کشیدن کلیک راست</b> یا <b>Q / E</b> • بزرگ‌نمایی: اسکرول</div>
                        <div>• انتخاب سپاه: کشیدن کادر با کلیک چپ • <b>دبل‌کلیک روی سرباز</b> = انتخاب همه هم‌نوعان</div>
                        <div>• فرمان حرکت/حمله: <b>کلیک راست</b> • حمله-حرکت: <b>A</b> • چرخش ساختمان: <b>R</b></div>
                        <div>• گروه‌های ارتش: <b>Ctrl+1..4</b> ثبت، <b>Shift+1..4</b> فراخوان • تمام‌صفحه: <b>F</b> • قلعه: <b>H</b></div>
                      </div>
                      <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25">
                        <div className="font-bold text-amber-200 mb-1">📱 کنترل موبایل (افقی تمام‌صفحه)</div>
                        <div>• یک انگشت: جابه‌جایی نقشه (یا انتخاب/فرمان با دکمه‌های سمت راست)</div>
                        <div>• دو انگشت: بزرگ‌نمایی (Pinch) و چرخش دوربین</div>
                        <div>• دیوار، خندق، تله و قیر: با کشیدن انگشت به صورت ردیفی ساخته می‌شوند!</div>
                        <div>• برای حذف همیشگی نوار بالای کروم: دکمه <b>⛶ تمام‌صفحه</b> را بزنید یا بازی را از منوی کروم (Add to Home Screen) نصب کنید.</div>
                      </div>
                      <div className="bg-black/35 p-2.5 rounded-xl border border-amber-700/25 text-[10px] text-amber-300/80">
                        <div className="font-bold text-amber-200 text-[11px] mb-1">📜 منابع متن‌باز و مجوز (AGPL-3.0)</div>
                        <div>• مدل‌های سه‌بعدی ساختمان‌ها، بافت‌های PBR، آیکون‌ها و مش پایه نیروها از مخزن متن‌باز <b>halvar20000/fiefdom</b> (مجوز AGPL-3.0-only). انیمیشن‌ها به صورت شیدر رویه‌ای اختصاصی نوشته شده‌اند (بدون فایل‌های Mixamo یا 0 A.D.).</div>
                        <div>• تجهیزات محاصره (دژکوب، منجنیق، بالیستا، برج محاصره) ساخته‌شده با <b>wrong-nebula/forma</b> (GPL-3.0).</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* OFFLINE CATCH-UP SUMMARY MODAL */}
          {snap.offline && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 p-4">
              <div className="w-full max-w-md crusader-panel rounded-2xl p-4 space-y-3 text-xs">
                <div className="text-base font-extrabold text-amber-200">🌅 گزارش زمان غیبت</div>
                <p className="text-amber-100/85">
                  در مدت <b>{fmtDur(snap.offline.seconds)}</b> غیبت شما، قلعه به فعالیت سبک ادامه داد (حداکثر ۸ ساعت):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(snap.offline.delta).filter(([, v]) => v && Math.abs(v) >= 1).map(([k, v]) => (
                    <span
                      key={k}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-bold ${(v || 0) >= 0 ? 'bg-emerald-950/75 border-emerald-500/40 text-emerald-200' : 'bg-red-950/75 border-red-500/40 text-red-200'}`}
                    >
                      {RES_INFO[k as Res]?.icon} {RES_INFO[k as Res]?.name}: {(v || 0) > 0 ? `+${fa(v!)}` : fa(v!)}
                    </span>
                  ))}
                </div>
                <button onClick={() => ctrl().dismissOffline()} className="w-full py-2 rounded-xl crusader-btn-gold text-xs cursor-pointer">
                  عالی، ادامه نبرد!
                </button>
              </div>
            </div>
          )}

          {/* VICTORY / DEFEAT MODAL */}
          {snap.state !== 'playing' && !endDismissed && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/72 p-4 backdrop-blur-xs">
              <div className="w-full max-w-md crusader-panel rounded-2xl p-5 text-center space-y-3">
                <div className="text-4xl">{snap.state === 'won' ? '🏆' : '💀'}</div>
                <div className={`text-2xl font-extrabold ${snap.state === 'won' ? 'text-amber-200' : 'text-red-300'}`}>
                  {snap.state === 'won' ? 'پیروزی باشکوه!' : 'قلعه سقوط کرد'}
                </div>
                <p className="text-xs text-amber-100/80">
                  {snap.state === 'won'
                    ? 'سرزمین صحرا تحت فرمان و اتحاد شما آرام گرفت.'
                    : 'قلعه مرکزی شما ویران شد. دوباره با استحکامات قوی‌تر بازگردید!'}
                </p>
                <div className="grid grid-cols-2 gap-2 text-[11px] bg-black/40 p-3 rounded-xl border border-amber-700/30">
                  <div>⏱ زمان نبرد: <b>{fmtTime(snap.time)}</b></div>
                  <div>👥 جمعیت: <b>{fa(st.peasants)}</b></div>
                  <div>⚔ کشته‌های دشمن: <b className="text-emerald-300">{fa(t.kills)}</b></div>
                  <div>🛡 تلفات شما: <b className="text-red-300">{fa(t.deaths)}</b></div>
                  <div>🪙 خزانه طلا: <b className="text-amber-300">{fa(t.res.gold)}</b></div>
                  <div>🏰 ساختمان‌ها: <b>{fa(st.buildings)}</b></div>
                </div>
                <div className="flex gap-2 justify-center pt-1">
                  <button onClick={() => setEndDismissed(true)} className="px-3 py-2 rounded-xl crusader-btn-dark text-xs cursor-pointer">
                    تماشای نقشه
                  </button>
                  <button onClick={() => ctrl().newGame({ seed: Math.floor(1000 + Math.random() * 8999), size, enemies, diff })} className="px-4 py-2 rounded-xl crusader-btn-gold text-xs cursor-pointer">
                    نبرد جدید
                  </button>
                  <button onClick={() => ctrl().backToMenu()} className="px-3 py-2 rounded-xl crusader-btn-dark text-xs cursor-pointer">
                    منو
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ───────────────────────── PORTRAIT -> LANDSCAPE ROTATE PROMPT ───────────────────────── */}
      {snap.portrait && !portraitDismissed && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-[#120d08]/95 backdrop-blur-md p-6 text-center safe-all">
          <div className="w-16 h-24 rounded-2xl border-2 border-amber-400/85 flex items-center justify-center mb-5 animate-rotate-phone shadow-[0_0_30px_rgba(245,176,65,0.25)]">
            <span className="text-2xl">🏰</span>
          </div>
          <h2 className="text-xl font-extrabold text-amber-200 mb-2">لطفاً گوشی را افقی کنید</h2>
          <p className="text-xs text-amber-100/75 max-w-xs mb-5 leading-relaxed">
            لالاموز کروسیدر برای تجربه تمام‌صفحه و افقی (بدون نوار بالای مرورگر) طراحی شده است.
          </p>
          {snap.fullscreenSupported && (
            <button
              onClick={() => void ctrl().enterFullscreen()}
              className="px-5 py-2.5 rounded-xl crusader-btn-gold text-sm shadow-xl mb-3 cursor-pointer"
            >
              ⛶ تمام‌صفحه و قفل افقی خودکار
            </button>
          )}
          <button
            onClick={() => setPortraitDismissed(true)}
            className="text-[11px] text-amber-300/70 hover:text-amber-100 underline cursor-pointer"
          >
            ادامه در حالت فعلی
          </button>
        </div>
      )}
    </div>
  );
};

// ───────────────────────── tiny reusable HUD helpers ─────────────────────────
const ResChip: React.FC<{ icon: string; val: number; cls?: string; hideSm?: boolean; hideMd?: boolean }> = ({
  icon, val, cls = 'text-amber-50', hideSm, hideMd,
}) => (
  <span className={`inline-flex items-center gap-0.5 ${hideMd ? 'hidden xl:inline-flex' : hideSm ? 'hidden md:inline-flex' : ''}`}>
    <span className="text-[11px]">{icon}</span>
    <span className={`tabular-nums text-[11px] ${cls}`}>{fa(val)}</span>
  </span>
);

const TopBtn: React.FC<{ icon: string; label: string; active?: boolean; onClick: () => void; hideSm?: boolean }> = ({
  icon, label, active, onClick, hideSm,
}) => (
  <button
    onClick={onClick}
    className={`px-1.5 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1 transition cursor-pointer ${
      hideSm ? 'hidden md:inline-flex' : ''
    } ${
      active
        ? 'bg-amber-500 border-amber-200 text-stone-950 font-bold'
        : 'crusader-btn-dark text-amber-100'
    }`}
    title={label}
  >
    <span>{icon}</span>
    <span className="hidden xl:inline text-[10px]">{label}</span>
  </button>
);

const ToggleRow: React.FC<{ label: string; val: boolean; onChange: (v: boolean) => void }> = ({ label, val, onChange }) => (
  <button
    onClick={() => onChange(!val)}
    className="w-full flex items-center justify-between py-1 cursor-pointer"
  >
    <span>{label}</span>
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${val ? 'bg-emerald-700/80 border-emerald-400/50 text-white' : 'bg-black/50 border-amber-800/40 text-amber-300/60'}`}>
      {val ? 'روشن' : 'خاموش'}
    </span>
  </button>
);

const PopBreakRows: React.FC<{ p: NonNullable<HudSnap['stats']>['popParts'] }> = ({ p }) => {
  const rows: [string, number][] = [
    ['پایه', p.base],
    ['مالیات', p.tax],
    ['جیره غذا', p.ration],
    ['تنوع غذا', p.variety],
    ['بناهای شهری', p.civic],
    ['نوشیدنی کاروانسرا', p.ale],
    ['امنیت و برج‌ها', p.defense],
    ['کمبود آب', p.water],
    ['گرسنگی', p.hunger],
    ['کمبود مسکن', p.housing],
    ['خزانه و تجارت', p.wealth],
    ['رویداد/آسیب', p.penalty],
  ].filter(([, v]) => (v as number) !== 0) as [string, number][];
  return (
    <div className="space-y-0.5 text-[10px]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between border-b border-amber-800/20 py-0.5">
          <span className="text-amber-100/85">{k}</span>
          <span className={`font-bold ${v > 0 ? 'text-emerald-300' : 'text-red-300'}`}>
            {v > 0 ? `+${fa(v)}` : fa(v)}
          </span>
        </div>
      ))}
    </div>
  );
};

function formatCostMini(cost: Cost): string {
  const entries = Object.entries(cost);
  if (!entries.length) return 'رایگان';
  return entries.map(([k, v]) => `${v}${RES_INFO[k as Res]?.icon || ''}`).join(' ');
}

export default CrusaderGame;
