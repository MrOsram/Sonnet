import React, { useEffect, useRef, useState } from 'react';
import { buildingIconUrl } from '../data';
import type { UIState } from '../controller';
import type { ChatMessage, Verdict } from '../brain';

interface Props {
  ui: UIState;
  onClose: () => void;
  onSend: (text: string) => void;
  onFocusKing: () => void;
  onFocusPoint: (x: number, z: number) => void;
}

const VERDICT_META: Record<Verdict, { label: string; icon: string; cls: string }> = {
  APPROVED: {
    label: 'تأیید و اجرا شد',
    icon: '✓',
    cls: 'bg-emerald-500/18 text-emerald-200 border-emerald-400/45',
  },
  VETOED: {
    label: 'وتو شد',
    icon: '⛔',
    cls: 'bg-rose-600/22 text-rose-200 border-rose-400/55',
  },
  COMPROMISE: {
    label: 'توافق و سازش',
    icon: '⚖️',
    cls: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
  },
  DISCUSS: {
    label: 'گفتگو و مشورت',
    icon: '💬',
    cls: 'bg-stone-500/20 text-stone-200 border-stone-400/35',
  },
  PROACTIVE: {
    label: 'پیام دربار',
    icon: '📜',
    cls: 'bg-amber-400/15 text-amber-100 border-amber-300/35',
  },
};

function fmtClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const KingChat: React.FC<Props> = ({ ui, onClose, onSend, onFocusKing, onFocusPoint }) => {
  const [draft, setDraft] = useState('');
  const [showCharter, setShowCharter] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (ui.chatOpen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [ui.chatOpen, ui.messages.length, ui.kingTyping]);

  useEffect(() => {
    if (ui.chatOpen) {
      const t = setTimeout(() => inputRef.current?.focus(), 140);
      return () => clearTimeout(t);
    }
  }, [ui.chatOpen]);

  const submit = () => {
    const clean = draft.trim();
    if (!clean || ui.kingTyping) return;
    setDraft('');
    onSend(clean);
  };

  const snap = ui.snap;
  const moodEmoji =
    ui.mood === 'خوشحال' || ui.mood === 'خشنود' ? '☀️' :
    ui.mood === 'مقتدر' ? '⚔️' :
    ui.mood === 'نگران' ? '🌧' :
    ui.mood === 'مشتاق' ? '✨' : '🕯';

  const statusColor =
    ui.apiMode === 'thinking' ? 'bg-amber-400 animate-pulse' :
    ui.apiMode === 'live' ? 'bg-emerald-400' :
    ui.apiMode === 'fallback' ? 'bg-amber-500/90' : 'bg-sky-400';

  const statusText =
    ui.apiMode === 'thinking' ? 'در حال پاسخ...' :
    ui.apiMode === 'live' ? ui.activeModel :
    ui.apiMode === 'fallback' ? 'شورای داخلی' : ui.settings.aiModel;

  return (
    <aside
      dir="rtl"
      aria-label="گفتگو با پادشاه"
      className={`fixed top-0 right-0 bottom-0 z-30 flex flex-col w-full max-w-[430px] sm:w-[400px] md:w-[430px]
        transition-transform duration-300 ease-out select-text
        ${ui.chatOpen ? 'translate-x-0 pointer-events-auto' : 'translate-x-full pointer-events-none'}`}
      style={{
        background: 'linear-gradient(180deg, rgba(20, 14, 9, 0.94) 0%, rgba(14, 10, 7, 0.96) 100%)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        borderLeft: '1px solid rgba(232, 185, 92, 0.28)',
        boxShadow: '-18px 0 54px rgba(0, 0, 0, 0.62)',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      {/* ── Regal Header ── */}
      <div className="px-4 py-3 border-b border-amber-400/20 flex items-center justify-between gap-2 shrink-0 bg-gradient-to-l from-amber-500/12 via-transparent to-transparent">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 border border-amber-300/60 bg-gradient-to-br from-amber-500/35 to-amber-950/80 shadow-[0_0_18px_rgba(245,196,81,0.28)]">
            <span className="text-xl leading-none">👑</span>
            <span className={`absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#140e09] ${statusColor}`} title={ui.lastApiError || statusText} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="font-bold text-amber-100 text-[14.5px] truncate">سلطان فرهاد شاه</h2>
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-amber-400/12 border border-amber-400/25 text-amber-200/90 shrink-0">
                {moodEmoji} {ui.mood}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10.5px] text-stone-400 mt-0.5">
              <span className="truncate font-mono opacity-85" dir="ltr">{statusText}</span>
              <span className="text-stone-600">•</span>
              <span className="text-amber-300/80 truncate">{snap?.eraName || 'قلمرو خورشید'}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onFocusKing}
            title="نمایش پادشاه در نقشه (K)"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-sm bg-amber-400/10 hover:bg-amber-400/22 border border-amber-400/25 text-amber-200 transition cursor-pointer"
          >
            🎯
          </button>
          <button
            type="button"
            onClick={() => setShowCharter((v) => !v)}
            title="میثاق دوقدرتی (توازن قدرت)"
            className={`w-8 h-8 rounded-lg flex items-center justify-center text-sm border transition cursor-pointer ${
              showCharter
                ? 'bg-amber-400/25 border-amber-300/60 text-amber-100'
                : 'bg-white/5 hover:bg-white/12 border-white/12 text-stone-300'
            }`}
          >
            ⚖️
          </button>
          <button
            type="button"
            onClick={onClose}
            title="بستن گفتگو (Esc)"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-sm bg-white/5 hover:bg-rose-500/20 border border-white/12 hover:border-rose-400/40 text-stone-300 hover:text-rose-200 transition cursor-pointer"
          >
            ✕
          </button>
        </div>
      </div>

      {/* ── Respect & Verdict Telemetry Bar ── */}
      <div className="px-4 py-2 border-b border-white/8 bg-black/25 shrink-0">
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-stone-300">
            نفوذ و احترام شما: <strong className="text-amber-300">{ui.respect}٪</strong>
          </span>
          <div className="flex items-center gap-2 text-[10px]">
            <span className="text-emerald-300/90" title="فرمان‌های تأییدشده">✓ {ui.approvedCount}</span>
            <span className="text-rose-300/90" title="فرمان‌های وتوشده">⛔ {ui.vetoedCount}</span>
            <span className="text-amber-300/90" title="وتوهای شکسته‌شده با منطق">🔥 {ui.overturnedCount}</span>
          </div>
        </div>
        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${ui.respect}%`,
              background: ui.respect >= 65
                ? 'linear-gradient(90deg, #34d399, #fbbf24)'
                : ui.respect >= 40
                  ? 'linear-gradient(90deg, #d97706, #fde047)'
                  : 'linear-gradient(90deg, #e11d48, #f59e0b)',
            }}
          />
        </div>

        {/* Collapsible Dual-Authority Charter */}
        {showCharter && (
          <div className="mt-2.5 grid grid-cols-2 gap-2 text-[10.5px] leading-relaxed">
            <div className="p-2 rounded-lg bg-sky-500/10 border border-sky-400/25 text-sky-100">
              <div className="font-bold text-sky-300 mb-0.5">🛡️ قدرت شما (~۵۰٪)</div>
              سرباز و سپاه، رژه، دیوار و برج، معادن، مزارع، بازار و تجارت، گسترش مرز
            </div>
            <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-400/25 text-amber-100">
              <div className="font-bold text-amber-300 mb-0.5">👑 وتوی پادشاه (~۵۰٪)</div>
              مالیات، جیره غذایی، جشن سلطنتی، کلیسا و باغ و شکوه — با <b>منطق</b> قانعش کنید!
            </div>
          </div>
        )}
      </div>

      {/* ── Live Kingdom Numbers Micro-Strip (reference while negotiating!) ── */}
      {snap && (
        <div className="px-3 py-1.5 border-b border-white/8 bg-[#1a120a]/70 flex items-center justify-between gap-1 text-[10.5px] text-stone-200 overflow-x-auto no-scrollbar shrink-0">
          <span className="whitespace-nowrap px-1" title="طلا">🪙 {snap.gold}</span>
          <span className="whitespace-nowrap px-1" title="چوب">🪵 {snap.wood}</span>
          <span className="whitespace-nowrap px-1" title="سنگ">🪨 {snap.stone}</span>
          <span className="whitespace-nowrap px-1" title="غذا">🍞 {snap.food}</span>
          <span className="whitespace-nowrap px-1" title="جمعیت">👥 {snap.pop}/{snap.cap}</span>
          <span className="whitespace-nowrap px-1" title="سپاه">⚔️ {snap.army}</span>
          <span
            className={`whitespace-nowrap px-1 font-semibold ${
              snap.popularity >= 65 ? 'text-emerald-300' : snap.popularity >= 45 ? 'text-amber-300' : 'text-rose-300'
            }`}
            title={`مالیات: ${snap.taxName} | جیره: ${snap.rationName}`}
          >
            😊 {snap.popularity}٪
          </span>
        </div>
      )}

      {/* ── Active Pending Veto Persuasion Banner ── */}
      {ui.pendingVeto && (
        <div className="mx-3 mt-2.5 p-2.5 rounded-xl bg-gradient-to-l from-rose-950/75 to-amber-950/50 border border-rose-400/45 text-[11px] shrink-0">
          <div className="flex items-center gap-1.5 font-bold text-rose-200">
            <span>⛔</span>
            <span>وتوی باز: {ui.pendingVeto.topic}</span>
          </div>
          <p className="text-stone-300/95 mt-0.5 leading-snug">
            برای شکستن وتو، دلیل منطقی بیاورید یا مصالحه‌ای (مثل جیره بیشتر، جشن یا اجرای موقت) پیشنهاد دهید.
          </p>
        </div>
      )}

      {/* ── Conversation Stream ── */}
      <div ref={listRef} className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 scroll-smooth">
        {ui.messages.map((m) => (
          <MessageBubble key={m.id} msg={m} onFocusPoint={onFocusPoint} />
        ))}

        {ui.kingTyping && (
          <div className="flex items-start gap-2">
            <div className="w-7 h-7 rounded-full flex items-center justify-center bg-amber-500/20 border border-amber-400/35 text-xs shrink-0 mt-0.5">
              👑
            </div>
            <div className="px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-[#241a10]/90 border border-amber-400/25 text-amber-200/90 text-xs flex items-center gap-2">
              <span>پادشاه در حال بررسی استدلال...</span>
              <span className="inline-flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '160ms' }} />
                <span className="w-1.5 h-1.5 rounded-full bg-amber-300 animate-bounce" style={{ animationDelay: '320ms' }} />
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ── Contextual Quick-Prompt Chips ── */}
      {ui.suggestedPrompts.length > 0 && (
        <div className="px-3 pt-1.5 pb-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-t border-white/8 shrink-0">
          {ui.suggestedPrompts.map((p, idx) => (
            <button
              key={idx}
              type="button"
              disabled={ui.kingTyping}
              onClick={() => onSend(p.text)}
              className={`whitespace-nowrap text-[10.5px] px-2.5 py-1 rounded-full border transition cursor-pointer disabled:opacity-40 ${
                p.tag === 'logic'
                  ? 'bg-emerald-500/14 hover:bg-emerald-500/26 border-emerald-400/35 text-emerald-100'
                  : p.tag === 'king'
                    ? 'bg-amber-500/14 hover:bg-amber-500/26 border-amber-400/35 text-amber-100'
                    : 'bg-sky-500/14 hover:bg-sky-500/26 border-sky-400/35 text-sky-100'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* ── Message Composer ── */}
      <div className="p-3 pt-2 border-t border-amber-400/18 bg-black/35 shrink-0">
        <div className="flex items-end gap-2 bg-[#20160d]/95 border border-amber-400/30 focus-within:border-amber-300/75 rounded-2xl px-3 py-2 transition">
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            disabled={ui.kingTyping}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              ui.pendingVeto
                ? 'استدلال یا پیشنهاد مصالحه‌تان را بنویسید...'
                : 'فرمان، پیشنهاد یا پیام به سلطان فرهاد...'
            }
            className="flex-1 bg-transparent resize-none outline-none text-[12.5px] leading-relaxed text-amber-50 placeholder:text-stone-500 max-h-28 overflow-y-auto"
          />
          <button
            type="button"
            disabled={!draft.trim() || ui.kingTyping}
            onClick={submit}
            className="px-3.5 py-1.5 rounded-xl font-bold text-xs shrink-0 transition cursor-pointer
              bg-gradient-to-b from-amber-400 to-amber-600 text-[#1b1106] shadow-md
              hover:from-amber-300 hover:to-amber-500 disabled:opacity-35 disabled:cursor-not-allowed"
          >
            ارسال
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between text-[9.5px] text-stone-500 px-1">
          <span>فقط با گفتگو و اقناع منطقی بر سرزمین اثر بگذارید</span>
          {ui.apiMode === 'fallback' && (
            <span className="text-amber-400/75" title={ui.lastApiError}>
              حالت پشتیبان فعال
            </span>
          )}
        </div>
      </div>
    </aside>
  );
};

const MessageBubble: React.FC<{ msg: ChatMessage; onFocusPoint: (x: number, z: number) => void }> = ({ msg, onFocusPoint }) => {
  if (msg.role === 'player') {
    return (
      <div className="flex flex-col items-end">
        <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-gradient-to-br from-sky-700/45 to-slate-800/75 border border-sky-400/35 text-sky-50 text-[12.5px] leading-relaxed shadow-sm">
          {msg.text}
        </div>
        <span className="text-[9.5px] text-stone-500 mt-0.5 px-1">
          شما (نایب‌السلطنه) • {fmtClock(msg.time)}
        </span>
      </div>
    );
  }

  const vm = msg.verdict ? VERDICT_META[msg.verdict] : null;
  const domainLabel =
    msg.domain === 'player' ? '🛡️ حوزه شما' :
    msg.domain === 'king' ? '👑 حوزه پادشاه' : '';

  return (
    <div className="flex items-start gap-2">
      <div className="w-7 h-7 rounded-full flex items-center justify-center bg-gradient-to-br from-amber-500/30 to-amber-950/90 border border-amber-400/40 text-xs shrink-0 mt-0.5">
        👑
      </div>
      <div className="flex-1 min-w-0">
        <div
          className={`px-3.5 py-2.5 rounded-2xl rounded-tr-sm border text-[12.5px] leading-relaxed shadow-md ${
            msg.verdict === 'VETOED'
              ? 'bg-gradient-to-br from-[#2d1316]/95 to-[#1c1010]/95 border-rose-500/40 text-rose-50'
              : msg.vetoOverturned
                ? 'bg-gradient-to-br from-[#2a210f]/95 to-[#171d12]/95 border-amber-300/60 text-amber-50'
                : 'bg-gradient-to-br from-[#271b10]/95 to-[#1a120b]/95 border-amber-400/25 text-amber-50'
          }`}
        >
          {/* Verdict & Domain Badges */}
          {(vm || msg.vetoOverturned) && (
            <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
              {vm && (
                <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${vm.cls}`}>
                  <span>{vm.icon}</span>
                  <span>{vm.label}</span>
                </span>
              )}
              {msg.vetoOverturned && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border bg-amber-400/25 text-amber-100 border-amber-300/70">
                  🔥 وتو شکسته شد!
                </span>
              )}
              {domainLabel && (
                <span className="text-[9.5px] text-stone-400 px-1.5 py-0.5 rounded-full bg-white/5 border border-white/10">
                  {domainLabel}
                </span>
              )}
              {typeof msg.respectDelta === 'number' && msg.respectDelta !== 0 && (
                <span className={`text-[9.5px] font-bold ${msg.respectDelta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {msg.respectDelta > 0 ? `+${msg.respectDelta}` : msg.respectDelta} احترام
                </span>
              )}
            </div>
          )}

          {/* King's Persian speech */}
          <p className="whitespace-pre-wrap">{msg.text}</p>

          {/* Compact reasoning line */}
          {msg.reasoning && (
            <div className="mt-2 pt-1.5 border-t border-white/10 text-[10.5px] text-stone-300/85 flex items-start gap-1">
              <span className="opacity-70">📌</span>
              <span>{msg.reasoning}</span>
            </div>
          )}

          {/* Executed 3D World Action Pills (clickable to focus camera!) */}
          {msg.actions && msg.actions.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {msg.actions.map((a, i) => {
                const canFocus = a.focusX !== undefined && a.focusZ !== undefined;
                const iconUrl = a.buildingId ? buildingIconUrl(a.buildingId) : null;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={!canFocus}
                    onClick={() => canFocus && onFocusPoint(a.focusX!, a.focusZ!)}
                    title={a.detail || (canFocus ? 'کلیک برای نمایش در نقشه سه‌بعدی' : undefined)}
                    className={`inline-flex items-center gap-1.5 text-[10.5px] px-2 py-1 rounded-lg border transition ${
                      a.ok
                        ? a.queued
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-100'
                          : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                        : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                    } ${canFocus ? 'hover:brightness-125 cursor-pointer' : 'cursor-default'}`}
                  >
                    {iconUrl ? (
                      <img src={iconUrl} alt="" className="w-4 h-4 rounded object-cover shrink-0" />
                    ) : (
                      <span>{a.icon}</span>
                    )}
                    <span>{a.label}</span>
                    {canFocus && <span className="text-[9px] opacity-75">↗</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[9.5px] text-stone-500 mt-0.5 px-1">
          <span>سلطان فرهاد شاه • {fmtClock(msg.time)}</span>
          {msg.modelUsed && (
            <>
              <span>•</span>
              <span dir="ltr" className="opacity-75 font-mono text-[9px]">{msg.modelUsed}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
