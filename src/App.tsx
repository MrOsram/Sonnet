import React, { Suspense, useEffect, useState } from 'react';
import { GAMES } from './lalamoz/adapter';
import { canInstallPwa, enterFullscreenLandscape, onInstallAvail, triggerInstallPwa } from './game/fullscreen';

const CRUSADER_META = GAMES[0];
const CrusaderLazy = React.lazy(CRUSADER_META.load);
const isCrusaderRoute = () => window.location.hash.replace(/^#\/?/, '') === 'crusader';
const openCrusader = () => { window.location.hash = 'crusader'; };

export function App() {
  const [inGame, setInGame] = useState(isCrusaderRoute);
  const [canInstall, setCanInstall] = useState(canInstallPwa);

  useEffect(() => {
    const h = () => setInGame(isCrusaderRoute());
    window.addEventListener('hashchange', h);
    const unsubInstall = onInstallAvail(setCanInstall);
    return () => {
      window.removeEventListener('hashchange', h);
      unsubInstall();
    };
  }, []);

  if (inGame) {
    return (
      <Suspense
        fallback={
          <div dir="rtl" className="game-shell flex items-center justify-center bg-[#120d08] text-amber-200 text-sm">
            در حال بارگذاری لالاموز کروسیدر...
          </div>
        }
      >
        <CrusaderLazy
          onExit={() => {
            window.location.hash = '';
            setInGame(false);
          }}
        />
      </Suspense>
    );
  }

  const launchFullscreen = () => {
    void enterFullscreenLandscape();
    openCrusader();
    setInGame(true);
  };

  return (
    <div
      dir="rtl"
      className="min-h-[100dvh] bg-[radial-gradient(ellipse_at_top,#342312_0%,#140e09_58%,#0b0805_100%)] text-amber-50 flex flex-col items-center justify-center p-4 sm:p-6 safe-all"
    >
      <div className="w-full max-w-4xl space-y-6">
        <header className="flex items-center justify-between border-b border-amber-700/30 pb-3.5">
          <div className="flex items-center gap-2.5">
            <img src="icon.svg" alt="LaLaMoz" className="w-9 h-9 rounded-xl border border-amber-500/45 shadow" />
            <div>
              <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-amber-200 leading-none">
                لالاموز <span className="text-amber-500 font-light text-base">LaLaMoz</span>
              </div>
              <div className="text-[11px] text-amber-200/60 mt-0.5">پلتفرم بازی‌های کاملاً استاتیک و آفلاین</div>
            </div>
          </div>
          {canInstall && (
            <button
              onClick={() => void triggerInstallPwa()}
              className="px-3 py-1.5 rounded-xl bg-amber-900/70 hover:bg-amber-800 border border-amber-500/50 text-xs font-bold text-amber-100 cursor-pointer"
            >
              📲 نصب اپ تمام‌صفحه
            </button>
          )}
        </header>

        <section className="rounded-3xl border border-amber-500/45 bg-gradient-to-br from-[#2d1e10]/95 via-[#1c130b]/95 to-[#120c07]/95 p-5 sm:p-7 shadow-[0_24px_60px_rgba(0,0,0,0.65)] relative overflow-hidden">
          <div className="relative flex flex-col md:flex-row gap-5 sm:gap-7 items-center justify-between">
            <div className="space-y-3 text-center md:text-right flex-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-medium">
                <span>👑</span> دنیای زنده سه‌بعدی • پادشاه هوش مصنوعی (gpt-6-luna)
              </span>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-amber-100 tracking-tight">
                {CRUSADER_META.title}
              </h1>
              <p className="text-xs sm:text-sm text-amber-100/80 max-w-xl leading-relaxed">
                تنها یک پادشاهی زنده و خودمختار در قلب بیابان — شهروندان خودشان قلعه، مزارع، بازار،
                کلیسا و حصارهای سنگی را می‌سازند و زندگی می‌کنند. تنها راه تعامل شما، <b>گفتگو با سلطان فرهاد شاه</b> (مجهز به هوش مصنوعی Coarena AI) است:
                قدرت شما و پادشاه برابر است اما در حوزه‌های متفاوت؛ او می‌تواند فرمانتان را <b>وتو</b> کند و باید با <b>منطق و استدلال</b> قانعش کنید!
              </p>
              <div className="flex flex-wrap justify-center md:justify-start gap-2 pt-1 text-[11px] text-amber-200/85">
                <span className="px-2 py-0.5 rounded-lg bg-black/35 border border-amber-700/35">👑 چت دیپلماتیک + حق وتو</span>
                <span className="px-2 py-0.5 rounded-lg bg-black/35 border border-amber-700/35">📦 ۲.۶ مگابایت (-۸۴٪ فشرده بی‌افت)</span>
                <span className="px-2 py-0.5 rounded-lg bg-black/35 border border-amber-700/35">🎞 تماشای سینمایی بدون مزاحمت</span>
                <span className="px-2 py-0.5 rounded-lg bg-black/35 border border-amber-700/35">⛶ تمام‌صفحه افقی واقعی</span>
              </div>
              <div className="pt-2 flex flex-wrap justify-center md:justify-start gap-2.5">
                <button
                  onClick={launchFullscreen}
                  className="px-7 py-3 rounded-xl crusader-btn-gold text-sm sm:text-base shadow-xl transition cursor-pointer"
                >
                  👑 ورود به قلمرو زنده (تمام‌صفحه)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 shrink-0 w-44 sm:w-52">
              {['keep', 'mill', 'mercenary_post', 'cathedral'].map((m) => (
                <div
                  key={m}
                  className="aspect-square rounded-2xl bg-black/45 border border-amber-500/35 p-2 flex items-center justify-center shadow-inner"
                >
                  <img
                    src={`crusader/sprites/icons/${m}.webp`}
                    alt={m}
                    className="w-full h-full object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.85)]"
                  />
                </div>
              ))}
            </div>
          </div>
        </section>

        <footer className="text-center text-[11px] text-amber-200/45">
          مدل‌ها و بافت‌ها با مجوز متن‌باز AGPL-3.0 (Fiefdom) و GPL-3.0 (Forma) • بدون سرور و کاملاً استاتیک
        </footer>
      </div>
    </div>
  );
}
export default App;
