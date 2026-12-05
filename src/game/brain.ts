import { BUILDINGS, RATIONS, RES_INFO, TAX_LEVELS, UNITS } from './data';
import type { Res } from './data';
import type { ExecutedAction, KingdomAction, KingdomFocus, KingdomSnapshot } from './ai';

export const DEFAULT_COARENA_URL = 'https://coarena.ai/api/v1/chat/completions';
export const DEFAULT_COARENA_KEY = 'coa_3449baf18beeaeb69b5b2b5da6a2c904';
export const DEFAULT_COARENA_MODEL = 'gpt-6-luna';
export const FALLBACK_MODELS = ['gpt-6-luna', 'gemini-3-8-flash', 'deepseek-v4-1-flash-1017'];

export type Verdict = 'APPROVED' | 'VETOED' | 'COMPROMISE' | 'DISCUSS' | 'PROACTIVE';
export type PowerDomain = 'player' | 'king' | 'shared';
export type KingMood = 'خوشحال' | 'متفکر' | 'محتاط' | 'مقتدر' | 'نگران' | 'مشتاق' | 'خشنود';
export type ApiMode = 'idle' | 'thinking' | 'live' | 'fallback';

export interface BrainConfig {
  endpoint: string;
  apiKey: string;
  model: string;
  aiEnabled: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'player' | 'king' | 'system';
  text: string;
  time: number; // sim.time
  verdict?: Verdict;
  domain?: PowerDomain;
  reasoning?: string;
  actions?: ExecutedAction[];
  vetoOverturned?: boolean;
  vetoAccepted?: boolean;
  respectDelta?: number;
  modelUsed?: string;
  viaFallback?: boolean;
}

export interface PendingVeto {
  topic: string;
  proposalText: string;
  requestedAction: KingdomAction | null;
  reason: string;
  askedAt: number;
  attempts: number;
}

export interface CitizenLine {
  role: 'king' | 'worker' | 'soldier' | 'merchant';
  speaker: string;
  text: string;
}

export interface BrainPulseResult {
  kingLine?: string;
  citizens: CitizenLine[];
  actions: KingdomAction[];
  proactiveMessage?: string;
  mood?: KingMood;
  modelUsed: string;
  viaFallback: boolean;
}

export interface BrainReplyResult {
  reply: string;
  verdict: Verdict;
  domain: PowerDomain;
  mood: KingMood;
  respectDelta: number;
  reasoning?: string;
  vetoOverturned?: boolean;
  vetoAccepted?: boolean;
  kingBubble?: string;
  actions: KingdomAction[];
  citizens: CitizenLine[];
  newPendingVeto?: PendingVeto | null; // null clears pending veto, undefined leaves unchanged
  modelUsed: string;
  viaFallback: boolean;
}

export type PromptIconKey =
  | 'brain'
  | 'party'
  | 'chart'
  | 'handshake'
  | 'swords'
  | 'scale'
  | 'castle'
  | 'wheat'
  | 'trumpet'
  | 'scroll';

export interface SuggestedPrompt {
  icon: PromptIconKey;
  label: string;
  text: string;
  tag: 'player' | 'king' | 'logic';
}

export interface BrainSerialized {
  messages: ChatMessage[];
  respect: number;
  mood: KingMood;
  pendingVeto: PendingVeto | null;
  approvedCount: number;
  vetoedCount: number;
  overturnedCount: number;
  unread: number;
}

const VALID_BUILDINGS = Object.keys(BUILDINGS).filter((k) => k !== 'keep');
const VALID_UNITS = Object.keys(UNITS).filter((k) => k !== 'peasant' && k !== 'king');
const VALID_RES = Object.keys(RES_INFO) as Res[];
const VALID_FOCUS: KingdomFocus[] = ['balanced', 'economy', 'military', 'defense', 'civic'];

const CITIZEN_NAMES = {
  worker: ['بهرام (معمار)', 'سارا (باغبان)', 'رستم (هیزم‌شکن)', 'مریم (نانوا)', 'فرهاد (سنگ‌تراش)', 'نگار (کشاورز)', 'پویا (آهنگر)', 'شیرین (سقا)'],
  soldier: ['کاوه (کماندار)', 'آرش (نگهبان)', 'سهراب (نیزه‌دار)', 'بابک (سوارکار)', 'سامان (دیده‌بان)', 'تورج (شمشیرزن)'],
  merchant: ['داریوش (بازرگان)', 'لیلا (عطار)', 'جمشید (کاروان‌دار)', 'پریسا (خیاط)'],
};
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

function formatSnapshotForPrompt(s: KingdomSnapshot): string {
  const notable = [
    ['woodcutter', 'چوب‌بری'], ['quarry', 'معدن سنگ'], ['ironmine', 'معدن آهن'],
    ['farm', 'مزرعه'], ['orchard', 'باغ سیب'], ['mill', 'آسیاب'], ['bakery', 'نانوایی'],
    ['market', 'بازار'], ['hovel', 'خانه'], ['well', 'چاه'], ['barracks', 'سربازخانه'],
    ['stables', 'اصطبل'], ['mercenary', 'اردوگاه مزدور'], ['inn', 'میخانه'],
    ['chapel', 'نمازخانه'], ['church', 'کلیسا'], ['cathedral', 'کلیسای جامع'],
    ['garden', 'باغ'], ['statue', 'مجسمه'], ['pharmacy', 'داروخانه'],
  ]
    .filter(([k]) => (s.buildingCounts[k] || 0) > 0)
    .map(([k, n]) => `${n}:${s.buildingCounts[k]}`)
    .join('، ');

  return [
    `عصر فعلی: ${s.eraName} | زمان: ${s.timeMin} دقیقه (${s.dayPhase}) | اولویت ساخت: ${s.focusLabel}`,
    `خزانه: ${s.gold} طلا | چوب: ${s.wood} | سنگ: ${s.stone} | آهن: ${s.iron} | سلاح: ${s.weapons} | زره: ${s.armor}`,
    `غذا: ${s.food} | نوشیدنی: ${s.ale} | جمعیت: ${s.pop}/${s.cap} (بیکار: ${s.idlePeasants})`,
    `سپاه: ${s.army} نفر (${s.armyBreakdown}) | رضایت مردم: ${s.popularity} از ۱۰۰`,
    `مالیات فعلی: سطح ${s.taxLevel} (${s.taxName}) [۰=بخشش، ۱=کم، ۲=عادی، ۳=سنگین، ۴=سخت]`,
    `جیره فعلی: سطح ${s.rationLevel} (${s.rationName}) [۰=صفر، ۱=نیمه، ۲=عادی، ۳=زیاد، ۴=دوبرابر]`,
    `ساختمان‌ها: ${s.buildingsTotal} بنا + ${s.wallsBuilt} قطعه دیوار سنگی | شعاع مرز: ${s.territory} | صف فرمان‌ها: ${s.queuedCount}`,
    `فهرست بناها: ${notable || 'ارگ و اردوگاه اولیه'}`,
    s.recentEvents.length ? `رویدادهای اخیر: ${s.recentEvents.slice(-4).join('؛ ')}` : '',
  ].filter(Boolean).join('\n');
}

function buildChatSystemPrompt(
  snap: KingdomSnapshot,
  respect: number,
  mood: KingMood,
  pendingVeto: PendingVeto | null,
): string {
  const vetoNote = pendingVeto
    ? `\n[وتوی باز در حال بحث]: بازیکن قبلاً پیشنهاد «${pendingVeto.topic}» را داده بود و تو آن را به این دلیل وتو کردی: «${pendingVeto.reason}».
  - اگر بازیکن وتوی تو را پذیرفت یا از پیشنهادش صرف‌نظر/منصرف شد (مثلاً گفت حق با شماست، قبوله، می‌پذیرم، صرف‌نظر می‌کنم، بی‌خیال)، با وقار تشکر کن، verdict: "DISCUSS"، vetoAccepted: true و respectDelta: +4 بگذار و actions را خالی [] بگذار.
  - اگر دلیل منطقی، محاسبه اقتصادی واقعی، یا معامله/مصالحه منصفانه‌ای ارائه داد (مثلاً افزایش مالیات همراه با بالا بردن جیره یا جشن، یا ساخت نانوایی)، شجاعانه وتو را بشکن و APPROVED یا COMPROMISE بده و vetoOverturned: true بگذار!
  - اما اگر فقط لجبازی یا دستور بی‌منطق داد، محترمانه اما قاطع روی وتو بمان (verdict: "VETOED").`
    : '';

  return `تو «سلطان فرهاد شاه»، پادشاه هوشمند، باوقار، عادل و مستقل «قلمرو خورشید» در یک دنیای سه‌بعدی زنده و آرام در دل بیابان هستی. هیچ دشمن یا پادشاهی دیگری در نقشه نیست؛ این تنها سرزمین زنده در مرکز نقشه است و شهروندان به‌طور خودکار در حال ساختن و زندگی در آن هستند.
طرف صحبت تو «نایب‌السلطنه» (بازیکن) است. طبق «میثاق دوقدرتی»، قدرت تو و نایب‌السلطنه تقریباً برابر است، اما در حوزه‌های متفاوت:

1) حوزه اقتدار نایب‌السلطنه (domain: "player"):
   - ارتش، آموزش سرباز و رژه (recruit, parade, barracks, stables, fletcher, blacksmith, armourer, mercenary)
   - دفاع، حصارکشی، برج و دروازه (fortify, wall, tower, roundtower, gate, moat, lookout)
   - اقتصاد پایه، کشاورزی، معدن، تجارت و گسترش مرز (woodcutter, quarry, ironmine, farm, orchard, mill, bakery, market, trade, expand)
   ← در این حوزه، معمولاً درخواست او را APPROVED می‌کنی و فوراً اجرا می‌کنی؛ مگر آنکه به وضوح منابع/طلا بحرانی باشد یا افراط زیان‌بار باشد که با COMPROMISE تعدیل می‌کنی.

2) حوزه اقتدار تاج‌وتخت / پادشاه (domain: "king" — دارای حق وتو!):
   - مالیات‌ها (tax: 0..4) — به‌خصوص بالا بردن مالیات به سنگین(3) یا سخت(4)!
   - جیره غذایی و رفاه مردم (ration: 0..4) — به‌خصوص کاهش جیره به نیمه(1) یا صفر(0)!
   - جشن‌های سلطنتی، دین و شکوه شهری (festival, cathedral, church, chapel, garden, statue, inn, shrine, maypole)
   ← در این حوزه، تو **مستقیم و مستقل** تصمیم می‌گیری و **حق وتوی واقعی (VETOED)** داری! اگر دستور ناگهانی و بدون استدلال قوی بدهد (مثلاً «مالیات را زیاد کن» یا «جیره را کم کن» یا در خزانه خالی بگوید «جشن بزرگ بگیر»)، حتماً با دلیل عددی و منطقی از وضعیت واقعی قلمرو **VETOED** کن و بپرس چه استدلال یا راهکار جبرانی دارد!

3) قانون طلایی اقناع منطقی:
   - تو دیکتاتور کور یا بله‌قربان‌گو نیستی! بازیکن باید با **منطق، آمار و پیشنهاد متعادل** تو را قانع کند.
   - اگر در درخواست اول هم استدلال فوق‌العاده منطقی + مصالحه واقعی آورد، می‌توانی COMPROMISE یا APPROVED بدهی.
   - پاسخ‌هایت به فارسی روان، فاخر اما خوانا و صمیمی (۲ تا ۴ جمله کوتاه و پرمغز) باشد و به آمار واقعی سرزمین اشاره کند.

وضعیت لحظه‌ای قلمرو:
${formatSnapshotForPrompt(snap)}
احترام/نفوذ نایب‌السلطنه نزد تو: ${respect}/100 | حال‌وهوای فعلی تو: ${mood}${vetoNote}

خروجی را **فقط و فقط** به‌صورت یک شیء JSON معتبر (بدون متن اضافه) با این ساختار برگردان:
{
  "reply": "پاسخ فارسی پادشاه به نایب‌السلطنه (۲ تا ۴ جمله)",
  "verdict": "APPROVED | VETOED | COMPROMISE | DISCUSS",
  "domain": "player | king | shared",
  "mood": "خوشحال | متفکر | محتاط | مقتدر | نگران | مشتاق | خشنود",
  "respectDelta": عدد صحیح بین -8 و +10,
  "reasoning": "یک جمله خیلی کوتاه درباره دلیل کلیدی تصمیم (مثلاً: رضایت ۵۴٪ تحمل مالیات سنگین را ندارد)",
  "vetoOverturned": false,
  "vetoAccepted": false,
  "vetoTopic": "اگر VETOED است عنوان کوتاه پیشنهاد ردشده، وگرنه رشته خالی",
  "kingBubble": "جمله کوتاه ۴ تا ۸ کلمه‌ای برای حباب بالای سر پادشاه در دنیای سه‌بعدی",
  "actions": [ ... فقط اگر APPROVED یا COMPROMISE است! در حالت VETOED یا DISCUSS خالی [] باشد ... ],
  "citizens": [ {"role":"worker|soldier|merchant","text":"واکنش کوتاه ۳ تا ۶ کلمه‌ای یک شهروند"} ]
}

فرمت‌های مجاز درون "actions" (حداکثر ۳ فرمان):
- {"type":"build","building":"<id>","count":1..3}  (idهای معتبر: woodcutter, quarry, ironmine, fletcher, poleturner, blacksmith, armourer, stockpile, armoury, farm, mill, bakery, orchard, hunter, dairy, pigfarm, butcher, hopsfarm, brewery, well, granary, hovel, market, inn, pharmacy, chapel, church, cathedral, garden, statue, shrine, maypole, barracks, mercenary, stables, engineers, tower, roundtower, lookout, turret, gate)
- {"type":"recruit","unit":"<id>","count":1..6}  (idهای معتبر: spearman, archer, maceman, pikeman, crossbow, swordsman, arabian, slinger, cavalry, knight, engineer)
- {"type":"tax","level":0..4}  (0=بخشش, 1=کم, 2=عادی, 3=سنگین, 4=سخت)
- {"type":"ration","level":0..4}  (0=صفر, 1=نیمه, 2=عادی, 3=زیاد, 4=دوبرابر)
- {"type":"trade","action":"buy|sell","res":"wood|stone|iron|wheat|flour|bread|meat|apples|cheese|milk|hops|ale|weapons|armor","qty":10..50}
- {"type":"fortify","segments":6..16}
- {"type":"festival"}
- {"type":"expand"}
- {"type":"focus","focus":"balanced|economy|military|defense|civic"}
- {"type":"parade"}`;
}

function buildPulsePrompt(snap: KingdomSnapshot, respect: number, mood: KingMood, wantsProactive: boolean): string {
  return `تو مغز هوش مصنوعی دنیای زنده «قلمرو خورشید» (سلطان فرهاد شاه و شهروندانش) هستی.
وضعیت فعلی:
${formatSnapshotForPrompt(snap)}
حال‌وهوای پادشاه: ${mood} | احترام به نایب‌السلطنه: ${respect}/100

یک JSON کوتاه و معتبر (بدون هیچ متن اضافه) تولید کن برای:
1) حباب کوتاه پادشاه بالای سرش (۴ تا ۸ کلمه فارسی طبیعی و زنده)
2) دو واکنش یا گفتگوی کوتاه شهروندان درباره کار، نان، دیوار، باغ یا هوا (هرکدام ۳ تا ۷ کلمه)
3) حداکثر ۱ اقدام کوچک و هوشمندانه خودجوش اگر واقعاً لازم است (مثلاً ساخت یک باغ/چاه/مجسمه/خانه یا فروش مازاد؛ بیشتر اوقات [] بگذار تا شهر آرام و طبیعی رشد کند).${wantsProactive ? '\n4) یک پیام کوتاه مشورتی یا خبری از پادشاه به نایب‌السلطنه در فیلد "proactiveMessage" (۱ تا ۲ جمله فارسی، مثلاً مشورت درباره ساخت کلیسا، وضع خزانه، یا درخواست تقویت نگهبانان).' : ''}

ساختار JSON:
{
  "kingLine": "جمله کوتاه پادشاه",
  "mood": "خوشحال | متفکر | محتاط | مقتدر | نگران | مشتاق | خشنود",
  "citizens": [
    {"role":"worker","text":"..."},
    {"role":"soldier","text":"..."}
  ],
  "actions": [],
  "proactiveMessage": ""
}`;
}

function extractJSON(raw: string): any | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch { /* scan braces */ }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(cleaned.slice(first, last + 1)); } catch { return null; }
  }
  return null;
}

function sanitizeActions(arr: any): KingdomAction[] {
  if (!Array.isArray(arr)) return [];
  const out: KingdomAction[] = [];
  for (const a of arr) {
    if (!a || typeof a !== 'object') continue;
    const type = String(a.type || '');
    if (type === 'build' && VALID_BUILDINGS.includes(a.building)) {
      out.push({ type: 'build', building: a.building, count: Math.max(1, Math.min(3, Number(a.count) || 1)) });
    } else if (type === 'recruit' && VALID_UNITS.includes(a.unit)) {
      out.push({ type: 'recruit', unit: a.unit, count: Math.max(1, Math.min(6, Number(a.count) || 2)) });
    } else if (type === 'tax' && Number.isFinite(Number(a.level))) {
      out.push({ type: 'tax', level: Math.max(0, Math.min(4, Math.round(Number(a.level)))) });
    } else if (type === 'ration' && Number.isFinite(Number(a.level))) {
      out.push({ type: 'ration', level: Math.max(0, Math.min(4, Math.round(Number(a.level)))) });
    } else if (type === 'trade' && (a.action === 'buy' || a.action === 'sell') && VALID_RES.includes(a.res)) {
      out.push({ type: 'trade', action: a.action, res: a.res, qty: Math.max(5, Math.min(50, Math.round(Number(a.qty) || 15))) });
    } else if (type === 'fortify') {
      out.push({ type: 'fortify', segments: Math.max(4, Math.min(18, Math.round(Number(a.segments) || 8))) });
    } else if (type === 'festival') {
      out.push({ type: 'festival' });
    } else if (type === 'expand') {
      out.push({ type: 'expand' });
    } else if (type === 'focus' && VALID_FOCUS.includes(a.focus)) {
      out.push({ type: 'focus', focus: a.focus });
    } else if (type === 'parade') {
      out.push({ type: 'parade' });
    }
    if (out.length >= 3) break;
  }
  return out;
}

const VALID_MOODS: KingMood[] = ['خوشحال', 'متفکر', 'محتاط', 'مقتدر', 'نگران', 'مشتاق', 'خشنود'];
function clampMood(m: any, fallback: KingMood): KingMood {
  return VALID_MOODS.includes(m) ? m : fallback;
}

function toCitizenLines(raw: any): CitizenLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c.text === 'string' && c.text.trim().length > 1)
    .slice(0, 3)
    .map((c) => {
      const role: CitizenLine['role'] = c.role === 'soldier' ? 'soldier' : c.role === 'merchant' ? 'merchant' : 'worker';
      return {
        role,
        speaker: pick(CITIZEN_NAMES[role]),
        text: c.text.trim().slice(0, 62),
      };
    });
}

// ═══════════════════════════════════════════════════════════════════════════
//  PERSIAN NATURAL-LANGUAGE LOGICAL FALLBACK BRAIN (Offline / CORS / 429)
// ═══════════════════════════════════════════════════════════════════════════

function extractCount(txt: string, fallback: number, max = 6): number {
  const persianDigits = txt.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const m = persianDigits.match(/\b([1-9][0-9]?)\b/);
  if (m) return Math.max(1, Math.min(max, parseInt(m[1], 10)));
  if (/دو\s|دوتا|۲/.test(txt)) return Math.min(max, 2);
  if (/سه\s|سه‌تا|۳/.test(txt)) return Math.min(max, 3);
  if (/چهار|۴/.test(txt)) return Math.min(max, 4);
  if (/پنج|۵/.test(txt)) return Math.min(max, 5);
  if (/شش|۶/.test(txt)) return Math.min(max, 6);
  return fallback;
}

function hasStrongLogic(txt: string): { score: number; offersTradeoff: boolean; mentionsFestival: boolean; mentionsRationUp: boolean; mentionsTemp: boolean; isRude: boolean } {
  const isRude = /چون من گفتم|ساکت|مهم نیست|خفه|دستور میدم|وظیفته|زور|بی‌خود|احمق/.test(txt);
  const causal = (txt.match(/چون|زیرا|به‌دلیل|به دلیل|برای اینکه|تا بتون|منطق|حساب|آمار|در نتیجه|باعث|اگر نکن|خطر|ضروری|لازم|سود|درآمد|خزانه|جبران|سرمایه|توسعه|آینده|بحران|کمبود/g) || []).length;
  const offersTradeoff = /در عوض|به‌شرط|به شرط|مقابل|همراه|کنارش|جبران|مصالحه|توافق|تعادل|نصف|کمی|یک پله/.test(txt);
  const mentionsFestival = /جشن|شادی|مراسم|سور/.test(txt);
  const mentionsRationUp = /(جیره.*(زیاد|بالا|بیشتر|دوبرابر|اضافه))|((غذا|نان).*(بیشتر|زیاد))/.test(txt);
  const mentionsTemp = /موقت|فعلاً|فعلا|چند روز|کوتاه|تا وقتی|بعدش کم|بعداً/.test(txt);
  let score = causal + (offersTradeoff ? 2 : 0) + (mentionsFestival ? 1.5 : 0) + (mentionsRationUp ? 1.5 : 0) + (mentionsTemp ? 1 : 0);
  if (txt.trim().length > 55) score += 1;
  if (txt.trim().length > 100) score += 1;
  if (isRude) score -= 4;
  return { score, offersTradeoff, mentionsFestival, mentionsRationUp, mentionsTemp, isRude };
}

/** Normalize Persian text (unify Arabic yeh/kaf, fold ZWNJ & punctuation to single spaces). */
function normalizeFa(txt: string): string {
  return txt
    .replace(/[\u064a\u0649]/g, 'ی')
    .replace(/\u0643/g, 'ک')
    .replace(/\u0629/g, 'ه')
    .replace(/[\u200c\u200d.,،؛:!؟?()«»"'\-—–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when the player is genuinely accepting/conceding the King's open veto
 * (NOT making a counter-argument, compromise deal, or asking the King to cancel his veto).
 */
export function isAcceptingVeto(txt: string): boolean {
  const n = normalizeFa(txt);
  if (!n) return false;
  // Asking the KING to cancel/lift the veto or accept player's proposal is NOT accepting the veto
  if (/وتو.{0,14}(لغو|بردار|بشکن|حذف|پس بگیر)|لغو\s+وتو|برداشتن\s+وتو|شکستن\s+وتو/.test(n)) return false;
  if (/^(قبول|تایید|تأیید)\s+کن/.test(n)) return false;
  // Counter-arguments / conditional compromises keep the debate open
  const hasCounter =
    /(اما|ولی|ولیکن|با این حال|به شرط|در عوض|در مقابل|جبران|موقت|حداقل|یک پله|نصفش|اجرا کنیم|انجام بدیم|زیادش کن|کمش کن|چون|زیرا|به دلیل|برای اینکه|اگر نکن|در کنارش|همراهش|مصالحه)/.test(
      n,
    );
  if (hasCounter) return false;
  return /(درست می ?فرمایید|درست می ?فرمائید|درست می ?گی|درست می ?گویید|راست می ?گی|راست می ?گویید|حق با شما|حق با تو|صرف نظر|منصرف|پشیمان|پشیمون|بی ?خیال|ولش کن|فراموشش کن|کوتاه می ?آی|کوتاه می ?ام|عقب نشینی|عقب می ?کشم|می ?پذیرم|پذیرفتم|پذیرش وتو|وتو.{0,14}(قبول|پذیر|محترم|درست)|قبوله|قبول دارم|قبول می ?کنم|قبول کردم|قبول است|قبول شد|احترام می ?گذار|احترام می ?ذار|موافقم|لغوش کن|پیشنهادم.{0,12}لغو|حذفش کن|^(باشه|چشم|بله چشم|بسیار خب|خیلی خب|خوب|حله|اوکی|باشه پس|قبول)(\s|$))/.test(
    n,
  );
}

/** Infer the primary KingdomAction behind a vetoed proposal so offline persuasion can still execute it. */
function inferActionFromText(txt: string, snap: KingdomSnapshot): KingdomAction | null {
  const n = normalizeFa(txt);
  if (/مالیات|خراج/.test(n)) {
    if (/زیاد|بالا|افزایش|بیشتر|سنگین|سخت|اضافه/.test(n)) {
      return { type: 'tax', level: /سخت|حداکثر|خیلی/.test(n) ? 4 : Math.min(4, Math.max(3, snap.taxLevel + 1)) };
    }
    if (/کم|پایین|کاهش|بخشش|صفر|بردار|معاف|حذف/.test(n)) {
      return { type: 'tax', level: /بخشش|صفر|معاف|حذف/.test(n) ? 0 : Math.max(0, snap.taxLevel - 1) };
    }
  }
  if (/جیره|سهمیه/.test(n) || (/غذا/.test(n) && /کم|کاهش|قطع|زیاد|افزایش|دوبرابر|نیمه/.test(n))) {
    if (/قطع|صفر|نصف|نیمه|کم|پایین|کاهش|صرفه/.test(n)) {
      return { type: 'ration', level: /قطع|صفر|هیچی/.test(n) ? 0 : Math.max(0, Math.min(1, snap.rationLevel - 1)) };
    }
    if (/دوبرابر|زیاد|بالا|افزایش|بیشتر|اضافه/.test(n)) {
      return { type: 'ration', level: /دوبرابر|حداکثر/.test(n) ? 4 : Math.min(4, Math.max(3, snap.rationLevel + 1)) };
    }
  }
  if (/جشن|مراسم|سور/.test(n)) return { type: 'festival' };
  if (/کلیسای جامع/.test(n)) return { type: 'build', building: 'cathedral', count: 1 };
  if (/کلیسا/.test(n)) return { type: 'build', building: 'church', count: 1 };
  if (/میخانه/.test(n)) return { type: 'build', building: 'inn', count: 1 };
  if (/رژه/.test(n)) return { type: 'parade' };
  if (/حصار|دیوار/.test(n)) return { type: 'fortify', segments: 8 };
  if (/گسترش|مرز/.test(n)) return { type: 'expand' };
  return null;
}

function localFallbackReply(
  text: string,
  snap: KingdomSnapshot,
  respect: number,
  pendingVeto: PendingVeto | null,
): BrainReplyResult {
  const t = text.trim();
  const logic = hasStrongLogic(t);
  const baseMeta = { modelUsed: 'داخلی', viaFallback: true };

  // 0) Player gracefully accepts / withdraws an active PENDING VETO (checked FIRST so ZWNJ/variants never stick!)
  if (pendingVeto && isAcceptingVeto(t)) {
    return {
      reply: `از سعه صدر و احترام شما به مصالح مردم درباره «${pendingVeto.topic}» سپاسگزارم نایب‌السلطنه. وتو بسته شد و اتحاد ما دو نفر ستون این قلمرو است. چه طرح دیگری برای آبادی شهر دارید؟`,
      verdict: 'DISCUSS', domain: 'shared', mood: 'خوشحال', respectDelta: 4,
      reasoning: 'پذیرش محترمانه وتو (+۴ احترام)',
      vetoAccepted: true,
      kingBubble: 'همدلی ما مایه شکوه شهر است.',
      actions: [],
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه و نایب‌السلطنه هم‌دل هستند!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 1) Check if player is arguing to overturn an active PENDING VETO!
  if (pendingVeto && !/^(سلام|درود|گزارش|وضعیت)/.test(normalizeFa(t))) {
    if (logic.isRude) {
      return {
        reply: `نایب‌السلطنه، با تندی و امر بی‌منطق نمی‌توان وتوی تاج‌وتخت را شکست! درباره «${pendingVeto.topic}» اگر استدلال اقتصادی یا راهکار جبرانی برای مردم دارید بفرمایید، وگرنه رأی من پابرجاست.`,
        verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -5,
        reasoning: 'لحن دستوری بدون استدلال — وتو حفظ شد',
        kingBubble: 'تاج‌وتخت فقط با منطق قانع می‌شود!',
        actions: [], citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه روی حرفش محکم ایستاد...' }],
        newPendingVeto: { ...pendingVeto, attempts: pendingVeto.attempts + 1 },
        ...baseMeta,
      };
    }

    const threshold = respect >= 65 ? 2.2 : 3.0;
    const neededNow = pendingVeto.attempts >= 1 ? threshold - 0.7 : threshold;
    if (logic.score >= neededNow) {
      const targetAct = pendingVeto.requestedAction ?? inferActionFromText(`${pendingVeto.proposalText} ${pendingVeto.topic}`, snap);
      const actions: KingdomAction[] = targetAct ? [targetAct] : [];
      let dealNote = '';
      if (logic.mentionsFestival && snap.gold >= 90) {
        actions.push({ type: 'festival' });
        dealNote = ' در کنار آن جشن سلطنتی هم برگزار می‌کنیم تا دل مردم شاد بماند.';
      } else if (logic.mentionsRationUp && snap.rationLevel < 4 && snap.food >= 35) {
        actions.push({ type: 'ration', level: Math.min(4, snap.rationLevel + 1) });
        dealNote = ' هم‌زمان جیره غذایی مردم را یک پله بالا می‌برم تا فشار جبران شود.';
      } else if (targetAct?.type === 'tax' && targetAct.level >= 3 && !logic.offersTradeoff) {
        // Smart compromise: raise by 1 step instead of jumping to harsh
        const stepLvl = Math.min(3, snap.taxLevel + 1);
        actions[0] = { type: 'tax', level: stepLvl };
        return {
          reply: `استدلال شما راجع به «${pendingVeto.topic}» قابل تأمل و منطقی است نایب‌السلطنه. به احترام منطق شما وتو را می‌شکنم و به‌جای فشار ناگهانی، فعلاً مالیات را به «${TAX_LEVELS[stepLvl].name}» می‌رسانیم و اوضاع رضایت (${snap.popularity}٪) را زیر نظر می‌گیریم.`,
          verdict: 'COMPROMISE', domain: 'king', mood: 'خشنود', respectDelta: 6,
          reasoning: 'اقناع منطقی موفق — وتو به توافق میانه تبدیل شد',
          vetoOverturned: true,
          kingBubble: 'با منطقتان قانع شدم؛ میانه را می‌گیریم!',
          actions,
          citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'پادشاه و نایب‌السلطنه به توافق رسیدند!' }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
      return {
        reply: `آفرین نایب‌السلطنه! استدلال روشن و حساب‌شده‌تان مرا قانع کرد. وتوی خودم را درباره «${pendingVeto.topic}» لغو می‌کنم و همین حالا فرمان اجرا صادر می‌شود.${dealNote}`,
        verdict: 'APPROVED', domain: 'king', mood: 'خشنود', respectDelta: 8,
        reasoning: 'وتو با استدلال منطقی و راهکار جبرانی لغو شد',
        vetoOverturned: true,
        kingBubble: 'منطق شما برنده شد! فرمان اجرا!',
        actions,
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'شورای سلطنتی تصمیم جدیدی گرفت!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }

    if (/چرا|مالیات|جیره|جشن|کلیسا|قبول کن|تأیید|تایید|خواهش|لازمه|وتو/.test(normalizeFa(t)) && t.length < 70) {
      return {
        reply: `هنوز دلیل محکمی نشنیدم نایب‌السلطنه. الان رضایت مردم ${snap.popularity}٪، خزانه ${snap.gold} طلا و غذا ${snap.food} واحد است. اگر می‌خواهید وتوی «${pendingVeto.topic}» را بردارم، توضیح دهید چه سودی دارد و چطور فشار روی مردم را جبران می‌کنید (مثلاً با جیره بیشتر، جشن، یا اجرای موقت).`,
        verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: -1,
        reasoning: 'استدلال کافی نبود — نیاز به دلیل اقتصادی یا جبران رفاهی',
        kingBubble: 'دلیل قوی‌تری بیاورید نایب‌السلطنه.',
        actions: [], citizens: [],
        newPendingVeto: { ...pendingVeto, attempts: pendingVeto.attempts + 1 },
        ...baseMeta,
      };
    }
  }

  // 2) KING'S DOMAIN — TAXES (High veto chance unless justified!)
  if (/مالیات|خراج/.test(t)) {
    const wantsUp = /زیاد|بالا|افزایش|بیشتر|سنگین|سخت|اضافه|ببر بالا/.test(t);
    const wantsDown = /کم|پایین|کاهش|بخشش|صفر|بردار|معاف|حذف/.test(t);
    if (wantsUp) {
      const targetLvl = /سخت|حداکثر|خیلی/.test(t) ? 4 : Math.min(4, Math.max(3, snap.taxLevel + 1));
      const needsMoneyBadly = snap.gold < 130 && snap.popularity >= 62;
      if (needsMoneyBadly || logic.score >= 3.2) {
        const actions: KingdomAction[] = [{ type: 'tax', level: targetLvl }];
        if (logic.mentionsRationUp && snap.food >= 35) actions.push({ type: 'ration', level: Math.min(4, snap.rationLevel + 1) });
        if (logic.mentionsFestival && snap.gold >= 90) actions.push({ type: 'festival' });
        return {
          reply: `گرچه مالیات خط قرمز تاج‌وتخت است، اما با توجه به خزانه (${snap.gold} طلا) و استدلال دقیق شما، این بار با سطح «${TAX_LEVELS[targetLvl].name}» موافقت می‌کنم. به‌محض پر شدن خزانه دوباره به مردم تخفیف می‌دهیم.`,
          verdict: logic.offersTradeoff ? 'COMPROMISE' : 'APPROVED', domain: 'king', mood: 'محتاط', respectDelta: 4,
          reasoning: 'استدلال مالی قوی و/یا شرایط خزانه پذیرفته شد',
          kingBubble: `مالیات موقتاً «${TAX_LEVELS[targetLvl].name}» شد.`,
          actions,
          citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'امیدوارم مالیات جدید موقت باشد...' }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
      const vetoReason = snap.popularity < 65
        ? `رضایت مردم اکنون ${snap.popularity}٪ است و افزایش مالیات به «${TAX_LEVELS[targetLvl].name}» باعث مهاجرت و نارضایتی می‌شود`
        : `در خزانه ${snap.gold} سکه طلا داریم و هنوز نیازی به فشار مالیاتی بر مردم نیست`;
      return {
        reply: `این فرمان را **وتو** می‌کنم نایب‌السلطنه! تعیین مالیات در اختیار تاج‌وتخت است؛ ${vetoReason}. اگر دلیل منطقی‌تری دارید یا در عوض جیره و جشن جبرانی پیشنهاد می‌کنید، گوش می‌دهم.`,
        verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -2,
        reasoning: `حوزه پادشاه — ${vetoReason}`,
        kingBubble: 'افزایش مالیات را وتو می‌کنم!',
        actions: [],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'خدا پادشاه را حفظ کند، هوای ما را دارد!' }],
        newPendingVeto: {
          topic: `افزایش مالیات به «${TAX_LEVELS[targetLvl].name}»`,
          proposalText: t,
          requestedAction: { type: 'tax', level: targetLvl },
          reason: vetoReason,
          askedAt: Date.now(),
          attempts: 0,
        },
        ...baseMeta,
      };
    }
    if (wantsDown) {
      const targetLvl = /صفر|بخشش|حذف|معاف/.test(t) ? 0 : Math.max(0, snap.taxLevel - 1);
      if (snap.gold < 120 && targetLvl === 0 && logic.score < 2.5) {
        const vetoReason = `خزانه تنها ${snap.gold} طلا دارد و صفر کردن مالیات درآمد شهر را خشک می‌کند`;
        return {
          reply: `بخشش کامل مالیات را فعلاً **وتو** می‌کنم نایب‌السلطنه؛ ${vetoReason}. اگر دلیل قانع‌کننده‌ای برای تأمین هزینه‌ها (مثل فروش مازاد کالا) دارید، بیان کنید.`,
          verdict: 'VETOED', domain: 'king', mood: 'نگران', respectDelta: 0,
          reasoning: `حوزه پادشاه — ${vetoReason}`,
          kingBubble: 'خزانه تاب بخشش کامل را ندارد!',
          actions: [], citizens: [],
          newPendingVeto: {
            topic: 'بخشش کامل مالیات',
            proposalText: t,
            requestedAction: { type: 'tax', level: 0 },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `پیشنهاد کریمانه‌ای است! با کاهش مالیات به «${TAX_LEVELS[targetLvl].name}» موافقم؛ خزانه (${snap.gold} طلا) اجازه می‌دهد نفس راحتی به مردم بدهیم تا رضایت (${snap.popularity}٪) اوج بگیرد.`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'کاهش مالیات هم‌راستا با رفاه مردم و توان خزانه',
        kingBubble: 'مالیات کاهش یافت! شاد باشید!',
        actions: [{ type: 'tax', level: targetLvl }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'زنده باد پادشاه و نایب‌السلطنه!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 3) KING'S DOMAIN — FOOD RATIONS
  if (/جیره/.test(t)) {
    const wantsDown = /کم|نصف|نیمه|کاهش|صفر|قطع/.test(t);
    const wantsUp = /زیاد|بالا|افزایش|دوبرابر|بیشتر|کامل/.test(t);
    if (wantsDown) {
      const target = /صفر|قطع/.test(t) ? 0 : Math.max(1, snap.rationLevel - 1);
      if (snap.food > 45 && logic.score < 3.0) {
        const vetoReason = `در انبار ${snap.food} واحد غذا داریم؛ گرسنه نگه داشتن مردم بدون قحطی ظلم است`;
        return {
          reply: `کاهش جیره مردم را **وتو** می‌کنم! ${vetoReason}. تنها در صورت کمبود شدید یا دلیل منطقی روشن چنین فرمانی را امضا می‌کنم.`,
          verdict: 'VETOED', domain: 'king', mood: 'مقتدر', respectDelta: -3,
          reasoning: `حوزه پادشاه — ${vetoReason}`,
          kingBubble: 'مردمم را بی‌دلیل گرسنه نمی‌گذارم!',
          actions: [],
          citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'پادشاه اجازه نداد نان سفره‌مان کم شود.' }],
          newPendingVeto: {
            topic: `کاهش جیره به «${RATIONS[target].name}»`,
            proposalText: t,
            requestedAction: { type: 'ration', level: target },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `با توجه به ذخیره غذا (${snap.food} واحد) و استدلال شما، به‌صورت موقت جیره را به «${RATIONS[target].name}» کاهش می‌دهم، اما فوراً باید مزرعه و نانوایی بسازیم.`,
        verdict: 'COMPROMISE', domain: 'king', mood: 'نگران', respectDelta: 2,
        reasoning: 'صرفه‌جویی اضطراری غذا پذیرفته شد',
        kingBubble: 'فعلاً در غذا صرفه‌جویی می‌کنیم.',
        actions: [{ type: 'ration', level: target }],
        citizens: [], newPendingVeto: null,
        ...baseMeta,
      };
    }
    if (wantsUp) {
      const target = /دوبرابر|حداکثر/.test(t) ? 4 : Math.min(4, Math.max(3, snap.rationLevel + 1));
      if (snap.food < 28 && logic.score < 2.5) {
        const vetoReason = `ذخیره انبار فقط ${snap.food} واحد است و افزایش جیره انبار را خالی می‌کند`;
        return {
          reply: `نیت شما زیباست، اما فعلاً افزایش جیره را **وتو** می‌کنم؛ ${vetoReason}. بیایید ابتدا یک مزرعه یا نانوایی بسازیم یا گندم بخریم.`,
          verdict: 'VETOED', domain: 'king', mood: 'محتاط', respectDelta: 1,
          reasoning: `ذخیره غذا (${snap.food}) کافی نیست`,
          kingBubble: 'اول باید انبار غله را پر کنیم.',
          actions: [], citizens: [],
          newPendingVeto: {
            topic: `افزایش جیره به «${RATIONS[target].name}»`,
            proposalText: t,
            requestedAction: { type: 'ration', level: target },
            reason: vetoReason,
            askedAt: Date.now(),
            attempts: 0,
          },
          ...baseMeta,
        };
      }
      return {
        reply: `سفره پربرکت، قلب شهر را گرم می‌کند! جیره مردم به «${RATIONS[target].name}» افزایش یافت (ذخیره فعلی: ${snap.food} واحد).`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'ذخیره غله پاسخگوی افزایش جیره است',
        kingBubble: 'سفره مردم پررونق باد!',
        actions: [{ type: 'ration', level: target }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'امشب نان تازه و دوچندان داریم!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 4) KING'S DOMAIN — ROYAL FESTIVAL
  if (/جشن|مراسم|شادی|سور|فستیوال/.test(t)) {
    if (snap.gold < 90) {
      const reason = `هزینه جشن ۹۰ طلا است اما خزانه فقط ${snap.gold} طلا دارد`;
      return {
        reply: `با کمال میل دوست دارم مردم شاد شوند، اما جشن را **وتو** می‌کنم؛ ${reason}. پس از فروش کالا در بازار دوباره مطرح کنید.`,
        verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: 0,
        reasoning: reason,
        kingBubble: 'اول خزانه را کمی پر کنیم.',
        actions: [], citizens: [],
        newPendingVeto: { topic: 'برگزاری جشن سلطنتی', proposalText: t, requestedAction: { type: 'festival' }, reason, askedAt: Date.now(), attempts: 0 },
        ...baseMeta,
      };
    }
    if (snap.gold < 180 && snap.popularity >= 75 && logic.score < 2.5) {
      const reason = `رضایت مردم اکنون عالی است (${snap.popularity}٪) و بهتر است ${snap.gold} طلا برای آبادانی حفظ شود`;
      return {
        reply: `در این لحظه جشن را **وتو** می‌کنم نایب‌السلطنه؛ ${reason}. اگر دلیل ویژه‌ای برای برپایی جشن دارید قانعم کنید!`,
        verdict: 'VETOED', domain: 'king', mood: 'محتاط', respectDelta: 0,
        reasoning: reason,
        kingBubble: 'مردم همین حالا هم راضی‌اند!',
        actions: [], citizens: [],
        newPendingVeto: { topic: 'برگزاری جشن سلطنتی', proposalText: t, requestedAction: { type: 'festival' }, reason, askedAt: Date.now(), attempts: 0 },
        ...baseMeta,
      };
    }
    return {
      reply: `طبل‌ها را بکوبید و چراغ‌های میدان را روشن کنید! فرمان برگزاری جشن بزرگ سلطنتی صادر شد تا روحیه مردم (فعلاً ${snap.popularity}٪) اوج بگیرد.`,
      verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 4,
      reasoning: 'خزانه توانمند است و جشن روحیه شهر را بالا می‌برد',
      kingBubble: 'جشن بزرگ در میدان مرکزی برپاست!',
      actions: [{ type: 'festival' }],
      citizens: [
        { role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'هورا! جشن سلطنتی شروع شد!' },
        { role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'چه شب باشکوهی در قلعه!' },
      ],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 5) PLAYER'S DOMAIN — MILITARY PARADE
  if (/رژه|سان|میدان.*جمع|نمایش سپاه/.test(t)) {
    return {
      reply: `به‌عنوان فرمانده سپاه، این حق شماست! شیپور رژه نواخته شد؛ ${snap.army} نیروی قلمرو و خود من در میدان مرکزی حاضر می‌شویم.`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'حوزه اقتدار نظامی نایب‌السلطنه',
      kingBubble: 'شیپور رژه سلطنتی را بنوازید!',
      actions: [{ type: 'parade' }],
      citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'به‌سوی میدان مرکزی برای رژه!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 6) PLAYER'S DOMAIN — RECRUIT SOLDIERS (Your stronghold -> King approves!)
  if (/سرباز|کماندار|نیزه‌دار|شمشیرزن|شوالیه|سوارکار|سواره|سپاه|ارتش|نگهبان|گارد|زوبین|گرزدار|عرب|نیرو|استخدام|آموزش|بجنگ/.test(t)) {
    const cnt = extractCount(t, 3, 6);
    let unit = 'spearman';
    if (/کماندار|تیرانداز/.test(t)) unit = 'archer';
    else if (/شوالیه/.test(t)) unit = 'knight';
    else if (/سوار/.test(t)) unit = 'cavalry';
    else if (/شمشیر/.test(t)) unit = 'swordsman';
    else if (/زوبین/.test(t)) unit = 'crossbow';
    else if (/گرز/.test(t)) unit = 'maceman';
    else if (/عرب|مزدور/.test(t)) unit = 'arabian';
    else if (/نیزه/.test(t)) unit = 'spearman';
    else unit = snap.army % 2 === 0 ? 'archer' : 'spearman';
    const uName = UNITS[unit]?.name || 'سرباز';

    if (snap.gold < 45 && snap.weapons < 1) {
      return {
        reply: `فرماندهی سپاه در حوزه اختیارات شماست و اصل طرح را می‌پذیرم، اما خزانه (${snap.gold} طلا) بسیار کم است. پس فعلاً آموزش ۲ ${uName} را در صف می‌گذارم تا پس از تأمین طلا اجرا شود.`,
        verdict: 'COMPROMISE', domain: 'player', mood: 'محتاط', respectDelta: 1,
        reasoning: 'تأیید حوزه نظامی با تعدیل به‌خاطر کمبود طلا',
        kingBubble: `صف آموزش ${uName} ثبت شد.`,
        actions: [{ type: 'recruit', unit, count: 2 }],
        citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: 'منتظر رسیدن سلاح و جیره هستیم.' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
    return {
      reply: `امور سپاه در قلمرو اقتدار شماست نایب‌السلطنه؛ بی‌درنگ تأیید می‌کنم! فرمان آماده‌سازی ${cnt} ${uName} به سربازخانه ابلاغ شد تا امنیت و شکوه دژ مرکزی دوچندان شود.`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'درخواست در حوزه اقتدار نظامی نایب‌السلطنه است',
      kingBubble: `${cnt} ${uName} جدید به صف بپیوندند!`,
      actions: [{ type: 'recruit', unit, count: cnt }],
      citizens: [{ role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: `نیروهای تازه ${uName} می‌آیند!` }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 7) PLAYER'S DOMAIN — WALLS & FORTIFICATION
  if (/دیوار|حصار|بارو|دفاع|استحکامات|قلعه.*محکم|دروازه/.test(t)) {
    const segs = extractCount(t, 10, 18);
    return {
      reply: `دفاع و مهندسی دژ از اختیارات مسلم شماست. سنگ‌تراشان همین حالا کار روی ${segs} بخش جدید از حصار و برج‌های گرداگرد ارگ مرکزی را آغاز می‌کنند (ذخیره سنگ: ${snap.stone}).`,
      verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 2,
      reasoning: 'حوزه دفاع و استحکامات در اختیار نایب‌السلطنه است',
      kingBubble: 'دیوارهای دژ خورشید را بالا ببرید!',
      actions: [{ type: 'fortify', segments: segs }],
      citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: 'سنگ‌ها را پای بارو می‌بریم!' }],
      newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 8) EXPAND BORDERS
  if (/گسترش|مرز|قلمرو.*بزرگ|وسعت/.test(t)) {
    return {
      reply: `گسترش مرزهای قلمرو (اکنون شعاع ${snap.territory}) گام ارزشمندی برای دسترسی به واحه‌ها و معادن تازه است. فرمان نقضه‌برداری و توسعه صادر شد!`,
      verdict: 'APPROVED', domain: 'player', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'توسعه سرزمینی مورد تأیید است',
      kingBubble: 'مرزهای قلمرو خورشید گسترده‌تر شود!',
      actions: [{ type: 'expand' }],
      citizens: [], newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 9) MARKET TRADE (BUY / SELL)
  if (/بخر|خرید|بفروش|فروش|تجارت|معامله/.test(t)) {
    const isBuy = /بخر|خرید/.test(t);
    const qty = Math.max(10, Math.min(50, extractCount(t, 20, 50)));
    const mapRes: [RegExp, Res][] = [
      [/چوب/, 'wood'], [/سنگ/, 'stone'], [/آهن/, 'iron'], [/گندم/, 'wheat'],
      [/آرد/, 'flour'], [/نان/, 'bread'], [/گوشت/, 'meat'], [/سیب/, 'apples'],
      [/پنیر/, 'cheese'], [/نوشیدنی|آبجو/, 'ale'], [/سلاح|شمشیر|کمان/, 'weapons'],
      [/زره/, 'armor'], [/شیر/, 'milk'], [/رازک/, 'hops'],
    ];
    const hit = mapRes.find(([re]) => re.test(t));
    if (hit) {
      const res = hit[1];
      return {
        reply: `بازرگانی در حوزه مدیریت اقتصادی شماست نایب‌السلطنه. به کاروانسرای بازار دستور دادم ${qty} واحد ${RES_INFO[res].name} ${isBuy ? 'خریداری کند' : 'بفروشد'}.`,
        verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 1,
        reasoning: 'حوزه تجارت و بازار در اختیار نایب‌السلطنه',
        kingBubble: `معامله ${RES_INFO[res].name} انجام شود.`,
        actions: [{ type: 'trade', action: isBuy ? 'buy' : 'sell', res, qty }],
        citizens: [{ role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: 'کاروان معامله جدید آماده است!' }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  // 10) SPECIFIC BUILDINGS (check King's civic/religious buildings vs Player's economic/military buildings!)
  const civicBuildings: [RegExp, string, number][] = [
    [/کلیسای جامع|جامع/, 'cathedral', 260],
    [/کلیسا|معبد|مسجد/, 'church', 140],
    [/نمازخانه|زیارتگاه کوچک/, 'chapel', 40],
    [/باغ|پارک|گلستان/, 'garden', 20],
    [/مجسمه|تندیس/, 'statue', 35],
    [/میخانه|مهمان‌سرا|کاروانسرا/, 'inn', 50],
    [/میله جشن|دکل جشن/, 'maypole', 25],
    [/مقبره|محراب/, 'shrine', 30],
    [/داروخانه|بیمارستان|درمانگاه/, 'pharmacy', 45],
  ];
  for (const [re, bId, minGold] of civicBuildings) {
    if (re.test(t)) {
      const def = BUILDINGS[bId];
      if (snap.gold < minGold && logic.score < 2.8) {
        const reason = `طلای خزانه (${snap.gold}) فعلاً برای بنای باشکوه ${def.name} محدود است`;
        return {
          reply: `بناهای آیینی و شکوه شهری در حوزه تصمیم تاج‌وتخت است؛ فعلاً ساخت ${def.name} را **وتو** می‌کنم چون ${reason}. اگر دلیل قانع‌کننده‌ای دارید بیان کنید.`,
          verdict: 'VETOED', domain: 'king', mood: 'متفکر', respectDelta: 0,
          reasoning: reason,
          kingBubble: `برای ${def.name} کمی صبر کنیم.`,
          actions: [], citizens: [],
          newPendingVeto: { topic: `ساخت ${def.name}`, proposalText: t, requestedAction: { type: 'build', building: bId, count: 1 }, reason, askedAt: Date.now(), attempts: 0 },
          ...baseMeta,
        };
      }
      const cnt = extractCount(t, 1, 2);
      return {
        reply: `ایده‌ای برازنده شکوه قلمرو خورشید! با ساخت ${cnt > 1 ? `${cnt} ` : ''}${def.name} موافقم؛ معماران سلطنتی مکان مناسبی در قلب شهر برمی‌گزینند.`,
        verdict: 'APPROVED', domain: 'king', mood: 'خوشحال', respectDelta: 3,
        reasoning: 'شکوه شهری هم‌راستا با توان خزانه و روحیه مردم',
        kingBubble: `${def.name} باشکوهی بسازیم!`,
        actions: [{ type: 'build', building: bId, count: cnt }],
        citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: `قراره ${def.name} جدید بسازیم!` }],
        newPendingVeto: null,
        ...baseMeta,
      };
    }
  }

  const playerBuildings: [RegExp, string][] = [
    [/چوب‌بری|هیزم|چوب/, 'woodcutter'],
    [/معدن سنگ|سنگ‌بری|سنگ/, 'quarry'],
    [/معدن آهن|آهن/, 'ironmine'],
    [/مزرعه گندم|مزرعه|گندم/, 'farm'],
    [/باغ سیب|سیب|میوه/, 'orchard'],
    [/آسیاب/, 'mill'],
    [/نانوایی|نان/, 'bakery'],
    [/شکارچی/, 'hunter'],
    [/لبنیات|پنیر|شیر/, 'dairy'],
    [/قصابی|گوشت/, 'butcher'],
    [/بازار/, 'market'],
    [/خانه|کلبه|مسکن/, 'hovel'],
    [/چاه|آب/, 'well'],
    [/انبار غذا|انبار غله/, 'granary'],
    [/انبار/, 'stockpile'],
    [/سربازخانه/, 'barracks'],
    [/اصطبل/, 'stables'],
    [/اسلحه‌خانه|زرادخانه/, 'armoury'],
    [/کمان‌سازی/, 'fletcher'],
    [/نیزه‌سازی/, 'poleturner'],
    [/آهنگری/, 'blacksmith'],
    [/زره‌سازی/, 'armourer'],
    [/برج گرد|برج بزرگ/, 'roundtower'],
    [/برج/, 'tower'],
    [/مهندس/, 'engineers'],
    [/اردوگاه مزدور/, 'mercenary'],
    [/نوشیدنی‌سازی|آبجوسازی/, 'brewery'],
  ];
  if (/بساز|احداث|بزن|اضافه|نیاز داریم|درست کن|ایجاد|بیشتر/.test(t)) {
    for (const [re, bId] of playerBuildings) {
      if (re.test(t)) {
        const def = BUILDINGS[bId];
        const cnt = extractCount(t, 1, 3);
        return {
          reply: `توسعه زیرساخت‌ها در حوزه اختیارات شماست نایب‌السلطنه! فرمان احداث ${cnt > 1 ? `${cnt} ` : ''}${def.name} به کارگران ابلاغ شد.`,
          verdict: 'APPROVED', domain: 'player', mood: 'خشنود', respectDelta: 2,
          reasoning: 'حوزه عمران و اقتصاد پایه در اختیار نایب‌السلطنه',
          kingBubble: `کارگران! ${def.name} بسازید!`,
          actions: [{ type: 'build', building: bId, count: cnt }],
          citizens: [{ role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: `چشم! ابزار ساخت ${def.name} آماده است.` }],
          newPendingVeto: null,
          ...baseMeta,
        };
      }
    }
  }

  // 11) STRATEGIC FOCUS SHIFT
  if (/تمرکز|اولویت|راهبرد|استراتژی/.test(t)) {
    let focus: KingdomFocus = 'balanced';
    if (/اقتصاد|بازار|ثروت|غذا|طلا/.test(t)) focus = 'economy';
    else if (/ارتش|سپاه|نظامی|سرباز/.test(t)) focus = 'military';
    else if (/دفاع|حصار|دیوار|برج/.test(t)) focus = 'defense';
    else if (/زیبا|شکوه|باغ|رفاه|مذهبی|فرهنگ/.test(t)) focus = 'civic';
    return {
      reply: `هم‌رأی هستیم! از این لحظه معماران و استادکاران قلمرو با اولویت «${focus === 'economy' ? 'اقتصاد و رونق' : focus === 'military' ? 'تقویت سپاه' : focus === 'defense' ? 'حصارکشی و دفاع' : focus === 'civic' ? 'شکوه و رفاه شهری' : 'توسعه متوازن'}» پیش می‌روند.`,
      verdict: 'APPROVED', domain: 'shared', mood: 'مشتاق', respectDelta: 2,
      reasoning: 'هماهنگی راهبرد کلان میان پادشاه و نایب‌السلطنه',
      kingBubble: 'جهت حرکت شهر تعیین شد!',
      actions: [{ type: 'focus', focus }],
      citizens: [], newPendingVeto: null,
      ...baseMeta,
    };
  }

  // 12) GREETING / STATUS REPORT / GENERAL CONVERSATION
  if (/گزارش|وضعیت|آمار|چطوره|چه خبر|خزانه|حالت|اوضاع/.test(t)) {
    return {
      reply: `قلمرو در عصر «${snap.eraName}» آرام و پرجنب‌وجوش است: ${snap.pop} شهروند (ظرفیت ${snap.cap})، رضایت ${snap.popularity}٪، خزانه ${snap.gold} طلا، ${snap.wood} چوب، ${snap.stone} سنگ، ${snap.food} غذا و ${snap.army} نیروی محافظ. مالیات «${snap.taxName}» و جیره «${snap.rationName}» است. چه پیشنهادی دارید؟`,
      verdict: 'DISCUSS', domain: 'shared', mood: snap.popularity >= 65 ? 'خوشحال' : 'متفکر', respectDelta: 1,
      reasoning: 'گزارش رسمی دیوان سلطنتی',
      kingBubble: `همه‌چیز تحت نظر است (${snap.popularity}٪ رضایت).`,
      actions: [], citizens: [],
      ...baseMeta,
    };
  }

  if (/سلام|درود|خسته نباش|صبح بخیر|شب بخیر/.test(t)) {
    return {
      reply: `درود بر شما نایب‌السلطنه! نسیم واحه در این ${snap.dayPhase} دلپذیر است و ${snap.buildingsTotal} بنای شهرمان با همت مردم زنده است. در امور سپاه، حصار و اقتصاد فرمان شما نافذ است و در مالیات، جیره و جشن‌ها با منطق گفتگو می‌کنیم.`,
      verdict: 'DISCUSS', domain: 'shared', mood: 'خوشحال', respectDelta: 1,
      reasoning: 'خوشامدگویی دربار',
      kingBubble: 'درود بر نایب‌السلطنه!',
      actions: [], citizens: [],
      ...baseMeta,
    };
  }

  return {
    reply: `سخن شما را شنیدم نایب‌السلطنه. اکنون ${snap.gold} طلا، ${snap.food} غذا، ${snap.army} سرباز و ${snap.popularity}٪ رضایت داریم. اگر فرمان مشخصی درباره سپاه، دیوار، ساخت‌وساز یا تجارت دارید بفرمایید — یا اگر قصد تغییر مالیات، جیره یا برگزاری جشن را دارید با استدلالتان مرا قانع کنید!`,
    verdict: 'DISCUSS', domain: 'shared', mood: 'متفکر', respectDelta: 0,
    reasoning: 'آماده شنیدن پیشنهاد یا استدلال مشخص',
    kingBubble: 'پیشنهاد دقیقتان چیست؟',
    actions: [], citizens: [],
    ...baseMeta,
  };
}

function localFallbackPulse(snap: KingdomSnapshot, wantsProactive: boolean): BrainPulseResult {
  const kingPool = [
    snap.popularity >= 70 ? 'لبخند مردم بزرگ‌ترین گنج من است.' : 'باید بیشتر هوای دل مردم را داشت.',
    snap.buildingsTotal < 12 ? 'سنگ‌بنای شهری جاودان گذاشته شد.' : `${snap.buildingsTotal} بنا در قلب بیابان می‌درخشد!`,
    snap.wallsBuilt > 10 ? 'باروهای سنگی ابهت خاصی دارد.' : 'روزی دور تا دور شهر دیوار سنگی می‌کشیم.',
    snap.gold > 500 ? 'خزانه پررونق است؛ وقت شکوه شهر!' : 'کاروان‌های بازار رونق تازه‌ای آورده‌اند.',
    `این ${snap.dayPhase} در واحه مرکزی بی‌نظیر است.`,
    snap.food < 35 ? 'انبار غله کمی سبک شده؛ مزرعه لازم است.' : 'بوی نان تازه تا ایوان ارگ می‌آید!',
  ];
  const workerPool = [
    'چه چوب محکمی برای سقف!', 'بوی نان تازه همه‌جا پیچیده!', 'آب واحه امروز خنک و زلاله.',
    'سنگ‌های معدن آماده بارگیری‌اند.', 'شهرمان هر روز زیباتر می‌شود!', 'این باغ سایه دلچسبی دارد.',
    'چکش‌ها را محکم‌تر بزنید!', 'محصول سیب امسال پربرکت است.',
  ];
  const soldierPool = [
    'جاده شمالی آرام و امن است.', 'پرچم قلمرو در باد می‌درخشد!', 'نگهبانی از ارگ مرکزی افتخار ماست.',
    'دروازه‌ها باز و کاروان‌ها در امان‌اند.', 'سلاح‌ها تیز و آماده رژه!',
  ];
  const merchantPool = [
    'قیمت گندم امروز مناسب است!', 'ابریشم و ادویه تازه رسید!', 'بازار مرکزی شلوغ و پررونق است.',
  ];

  let proactiveMessage: string | undefined;
  if (wantsProactive) {
    if (snap.food < 38) {
      proactiveMessage = `نایب‌السلطنه، ذخیره غذا به ${snap.food} واحد رسیده. پیشنهاد می‌کنم یک مزرعه یا نانوایی تازه بسازیم؛ نظر شما چیست؟`;
    } else if (snap.army < 8 && snap.buildingsTotal >= 12) {
      proactiveMessage = `شهرمان بزرگ شده اما فقط ${snap.army} نگهبان داریم. چون سپاه حوزه اقتدار شماست، نظرتان درباره آموزش چند کماندار و نیزه‌دار چیست؟`;
    } else if (snap.wallsBuilt < 6 && snap.stone >= 70) {
      proactiveMessage = `در انبار ${snap.stone} واحد سنگ جمع شده! مایلید فرمان آغاز حصارکشی سنگی دور ارگ مرکزی را بدهید؟`;
    } else if (snap.gold >= 480 && snap.popularity < 72) {
      proactiveMessage = `خزانه به ${snap.gold} طلا رسیده و رضایت ${snap.popularity}٪ است. شاید وقت یک جشن سلطنتی یا ساخت باغ و مجسمه باشد!`;
    } else {
      proactiveMessage = `گزارش کوتاه ${snap.dayPhase}: اکنون ${snap.pop} نفر در ${snap.eraName} زندگی می‌کنند و ${snap.buildingsTotal} بنا برپاست. چه برنامه‌ای برای گام بعدی دارید؟`;
    }
  }

  return {
    kingLine: pick(kingPool),
    citizens: [
      { role: 'worker', speaker: pick(CITIZEN_NAMES.worker), text: pick(workerPool) },
      Math.random() < 0.55
        ? { role: 'soldier', speaker: pick(CITIZEN_NAMES.soldier), text: pick(soldierPool) }
        : { role: 'merchant', speaker: pick(CITIZEN_NAMES.merchant), text: pick(merchantPool) },
    ],
    actions: [],
    proactiveMessage,
    mood: snap.popularity >= 72 ? 'خوشحال' : snap.food < 30 ? 'نگران' : 'خشنود',
    modelUsed: 'شورای داخلی',
    viaFallback: true,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
//  MAIN KING BRAIN CLASS (Coarena AI gpt-6-luna + Memory + Veto State)
// ═══════════════════════════════════════════════════════════════════════════

export class KingBrain {
  config: BrainConfig;
  messages: ChatMessage[] = [];
  respect = 56; // 0..100 co-regent influence/respect with King
  mood: KingMood = 'خشنود';
  pendingVeto: PendingVeto | null = null;
  approvedCount = 0;
  vetoedCount = 0;
  overturnedCount = 0;
  unread = 1;
  apiMode: ApiMode = 'idle';
  activeModel = DEFAULT_COARENA_MODEL;
  lastError = '';
  private consecutiveFails = 0;
  private retryAfterMs = 0;
  private inflight = false;

  constructor(cfg?: Partial<BrainConfig>) {
    this.config = {
      endpoint: cfg?.endpoint || DEFAULT_COARENA_URL,
      apiKey: cfg?.apiKey || DEFAULT_COARENA_KEY,
      model: cfg?.model || DEFAULT_COARENA_MODEL,
      aiEnabled: cfg?.aiEnabled ?? true,
    };
    this.seedWelcome();
  }

  seedWelcome() {
    this.messages = [{
      id: 'welcome-0',
      role: 'king',
      text: 'درود بر شما نایب‌السلطنه! من سلطان فرهاد شاه هستم. مردم ما به‌طور خودکار در قلب این واحه شهر را می‌سازند. طبق میثاق دوقدرتی، امور سپاه، حصار و اقتصاد پایه در اختیار شماست؛ و مالیات، جیره و جشن‌ها با رأی و حق وتوی من. هر فرمانی دارید بفرمایید — اگر وتو کردم، با منطق قانعم کنید!',
      time: 0,
      verdict: 'PROACTIVE',
      domain: 'shared',
      reasoning: 'آغاز حکومت مشترک در قلمرو خورشید',
    }];
    this.unread = 1;
  }

  updateConfig(patch: Partial<BrainConfig>) {
    this.config = { ...this.config, ...patch };
    this.consecutiveFails = 0;
    this.retryAfterMs = 0;
  }

  markRead() { this.unread = 0; }

  private async callCoarena(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    maxTokens = 520,
    temperature = 0.72,
    isPulse = false,
  ): Promise<{ content: string; model: string } | null> {
    if (!this.config.aiEnabled || !this.config.apiKey.trim()) return null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.lastError = 'حالت آفلاین';
      this.apiMode = 'fallback';
      return null;
    }
    if (isPulse && Date.now() < this.retryAfterMs) return null;

    const candidates = [
      this.config.model || DEFAULT_COARENA_MODEL,
      ...FALLBACK_MODELS.filter((m) => m !== this.config.model),
    ];

    for (let ci = 0; ci < candidates.length; ci++) {
      const model = candidates[ci];
      const ctrl = new AbortController();
      const timeoutMs = isPulse ? 11000 : ci === 0 ? 14000 : 9500;
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(this.config.endpoint || DEFAULT_COARENA_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.apiKey.trim()}`,
          },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
          }),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          this.lastError = `HTTP ${res.status}`;
          if (res.status === 401 || res.status === 403) break;
          continue; // try next fallback candidate on 429/404/5xx
        }
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim()) {
          const used = String(data?.model || res.headers.get('x-coarena-model') || model);
          this.activeModel = used;
          this.apiMode = 'live';
          this.consecutiveFails = 0;
          this.retryAfterMs = 0;
          this.lastError = '';
          return { content, model: used };
        }
      } catch (err: any) {
        clearTimeout(timer);
        this.lastError = err?.name === 'AbortError' ? 'پاسخ‌گویی طولانی شد' : 'محدودیت شبکه/CORS';
        break; // network/CORS error affects all models on same host
      }
    }

    this.consecutiveFails++;
    // Cool down autonomous pulses if CORS/offline, while user chat still attempts fresh check every 45s
    this.retryAfterMs = Date.now() + Math.min(180_000, 30_000 * this.consecutiveFails);
    this.apiMode = 'fallback';
    return null;
  }

  /** Immediately append the player's outgoing message so UI renders it at 0ms latency. */
  pushPlayerMessage(text: string, simTime: number): ChatMessage {
    const clean = text.trim();
    const playerMsg: ChatMessage = {
      id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'player',
      text: clean,
      time: simTime,
    };
    this.messages.push(playerMsg);
    if (this.messages.length > 60) this.messages.shift();
    return playerMsg;
  }

  /** Send a player proposal, question, or counter-argument to the AI King. */
  async sendPlayerMessage(text: string, snap: KingdomSnapshot, simTime: number, alreadyAppended = false): Promise<BrainReplyResult> {
    const clean = text.trim();
    if (!alreadyAppended) {
      this.pushPlayerMessage(clean, simTime);
    }

    this.apiMode = 'thinking';
    const history = this.messages
      .slice(-11, -1)
      .filter((m) => m.role === 'player' || m.role === 'king')
      .map((m) => ({
        role: (m.role === 'player' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.role === 'king'
          ? `[${m.verdict || 'DISCUSS'}] ${m.text}`
          : m.text,
      }));

    const sys = buildChatSystemPrompt(snap, this.respect, this.mood, this.pendingVeto);
    const raw = await this.callCoarena(
      [{ role: 'system', content: sys }, ...history, { role: 'user', content: clean }],
      620,
      0.72,
      false,
    );

    let result: BrainReplyResult | null = null;
    const playerAcceptedVeto = Boolean(this.pendingVeto && isAcceptingVeto(clean));
    if (raw) {
      const parsed = extractJSON(raw.content);
      if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
        let verdict: Verdict =
          parsed.verdict === 'APPROVED' || parsed.verdict === 'VETOED' || parsed.verdict === 'COMPROMISE' || parsed.verdict === 'DISCUSS'
            ? parsed.verdict
            : 'DISCUSS';
        const domain: PowerDomain =
          parsed.domain === 'player' || parsed.domain === 'king' || parsed.domain === 'shared'
            ? parsed.domain
            : 'shared';
        let actions = verdict === 'APPROVED' || verdict === 'COMPROMISE' ? sanitizeActions(parsed.actions) : [];
        let respectDelta = Math.max(-8, Math.min(10, Math.round(Number(parsed.respectDelta) || 0)));
        const vetoAccepted = Boolean(
          this.pendingVeto &&
          (parsed.vetoAccepted === true || (playerAcceptedVeto && !parsed.vetoOverturned && actions.length === 0)),
        );
        const actionMatchesVeto = Boolean(
          this.pendingVeto?.requestedAction &&
          actions.some((a) => a.type === this.pendingVeto!.requestedAction!.type),
        );
        const vetoOverturned = Boolean(
          !vetoAccepted &&
          this.pendingVeto &&
          (verdict === 'APPROVED' || verdict === 'COMPROMISE') &&
          (parsed.vetoOverturned === true || actionMatchesVeto || (hasStrongLogic(clean).score >= 2 && domain === 'king')),
        );
        let reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning.trim().slice(0, 120) : undefined;
        let newPendingVeto: PendingVeto | null | undefined = undefined;
        if (vetoAccepted) {
          // Player accepted/withdrew the King's veto — ALWAYS clear pendingVeto and never double-count VETOED!
          if (verdict === 'VETOED') verdict = 'DISCUSS';
          actions = [];
          respectDelta = Math.max(3, respectDelta);
          if (!reasoning) reasoning = 'پذیرش محترمانه وتو (+۴ احترام)';
          newPendingVeto = null;
        } else if (verdict === 'VETOED') {
          const inferred = inferActionFromText(clean, snap);
          const sameDebate = Boolean(this.pendingVeto && (!inferred || inferred.type === this.pendingVeto.requestedAction?.type));
          newPendingVeto = {
            topic: String(parsed.vetoTopic || (sameDebate ? this.pendingVeto?.topic : '') || clean.slice(0, 42)),
            proposalText: sameDebate && this.pendingVeto ? this.pendingVeto.proposalText : clean,
            requestedAction: inferred ?? (sameDebate ? this.pendingVeto?.requestedAction ?? null : null),
            reason: String(parsed.reasoning || (sameDebate ? this.pendingVeto?.reason : '') || 'وتوی تاج‌وتخت'),
            askedAt: Date.now(),
            attempts: this.pendingVeto ? this.pendingVeto.attempts + 1 : 0,
          };
        } else if (vetoOverturned) {
          newPendingVeto = null;
        }
        result = {
          reply: parsed.reply.trim(),
          verdict,
          domain,
          mood: clampMood(parsed.mood, vetoAccepted ? 'خوشحال' : this.mood),
          respectDelta,
          reasoning,
          vetoOverturned,
          vetoAccepted,
          kingBubble: typeof parsed.kingBubble === 'string' ? parsed.kingBubble.trim().slice(0, 62) : undefined,
          actions,
          citizens: toCitizenLines(parsed.citizens),
          newPendingVeto,
          modelUsed: raw.model,
          viaFallback: false,
        };
      }
    }

    if (!result) {
      result = localFallbackReply(clean, snap, this.respect, this.pendingVeto);
    }

    // Apply internal political state
    this.respect = Math.max(0, Math.min(100, this.respect + result.respectDelta));
    this.mood = result.mood;
    if (result.newPendingVeto !== undefined) this.pendingVeto = result.newPendingVeto;
    if (result.verdict === 'APPROVED' || result.verdict === 'COMPROMISE') this.approvedCount++;
    if (result.verdict === 'VETOED') this.vetoedCount++;
    if (result.vetoOverturned) this.overturnedCount++;

    return result;
  }

  recordKingReply(result: BrainReplyResult, executed: ExecutedAction[], simTime: number, chatIsOpen: boolean): ChatMessage {
    const msg: ChatMessage = {
      id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'king',
      text: result.reply,
      time: simTime,
      verdict: result.verdict,
      domain: result.domain,
      reasoning: result.reasoning,
      actions: executed.length ? executed : undefined,
      vetoOverturned: result.vetoOverturned,
      vetoAccepted: result.vetoAccepted,
      respectDelta: result.respectDelta,
      modelUsed: result.modelUsed,
      viaFallback: result.viaFallback,
    };
    this.messages.push(msg);
    if (this.messages.length > 60) this.messages.shift();
    if (!chatIsOpen) this.unread = Math.min(9, this.unread + 1);
    return msg;
  }

  recordProactive(text: string, simTime: number, modelUsed: string, viaFallback: boolean, chatIsOpen: boolean) {
    const msg: ChatMessage = {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'king',
      text,
      time: simTime,
      verdict: 'PROACTIVE',
      domain: 'shared',
      modelUsed,
      viaFallback,
    };
    this.messages.push(msg);
    if (this.messages.length > 60) this.messages.shift();
    if (!chatIsOpen) this.unread = Math.min(9, this.unread + 1);
  }

  /** Periodic autonomous pulse giving the King & citizens live AI thoughts and rare organic decrees. */
  async autonomousPulse(snap: KingdomSnapshot, wantsProactive: boolean): Promise<BrainPulseResult | null> {
    if (this.inflight) return null;
    this.inflight = true;
    try {
      const prompt = buildPulsePrompt(snap, this.respect, this.mood, wantsProactive);
      const raw = await this.callCoarena(
        [{ role: 'system', content: 'خروجی را فقط JSON معتبر و کوتاه به فارسی برگردان.' }, { role: 'user', content: prompt }],
        300,
        0.85,
        true,
      );
      if (raw) {
        const parsed = extractJSON(raw.content);
        if (parsed && typeof parsed === 'object') {
          const mood = clampMood(parsed.mood, this.mood);
          this.mood = mood;
          return {
            kingLine: typeof parsed.kingLine === 'string' ? parsed.kingLine.trim().slice(0, 64) : undefined,
            citizens: toCitizenLines(parsed.citizens),
            actions: sanitizeActions(parsed.actions).slice(0, 1),
            proactiveMessage: wantsProactive && typeof parsed.proactiveMessage === 'string' && parsed.proactiveMessage.trim().length > 10
              ? parsed.proactiveMessage.trim().slice(0, 220)
              : undefined,
            mood,
            modelUsed: raw.model,
            viaFallback: false,
          };
        }
      }
      const fb = localFallbackPulse(snap, wantsProactive);
      if (fb.mood) this.mood = fb.mood;
      return fb;
    } finally {
      this.inflight = false;
    }
  }

  /** Contextual quick-prompt chips that immediately demonstrate equal power + veto & persuasion! */
  getSuggestedPrompts(snap: KingdomSnapshot): SuggestedPrompt[] {
    if (this.pendingVeto) {
      return [
        {
          icon: 'brain',
          label: 'استدلال + جیره جبرانی',
          text: `مالیات و خزانه برای رشد شهر ضروری است؛ این تصمیم را موقت اجرا کنیم و در عوض جیره مردم را بیشتر کنیم تا رضایتشان حفظ شود.`,
          tag: 'logic',
        },
        {
          icon: 'party',
          label: 'مصالحه با جشن سلطنتی',
          text: `قبول دارم نباید به مردم فشار بیاید؛ به‌شرطی اجرا کنیم که در کنارش یک جشن سلطنتی بگیریم تا روحیه شهر بالا برود.`,
          tag: 'logic',
        },
        {
          icon: 'chart',
          label: 'دلیل اقتصادی',
          text: `الان ${snap.gold} طلا داریم و برای ساخت حصار، سربازخانه و رونق بازار به درآمد پایدار نیاز داریم؛ در نتیجه این گام به سود آینده مردم است.`,
          tag: 'logic',
        },
        {
          icon: 'handshake',
          label: 'پذیرش وتوی شاه',
          text: 'درست می‌فرمایید، حق با شماست. از این پیشنهاد صرف‌نظر می‌کنم.',
          tag: 'king',
        },
      ];
    }
    const list: SuggestedPrompt[] = [
      { icon: 'swords', label: 'اعزام ۳ کماندار', text: '۳ کماندار جدید آموزش بده تا از دروازه‌ها و شهر محافظت کنند.', tag: 'player' },
      { icon: 'scale', label: 'افزایش مالیات (آزمون وتو)', text: 'مالیات مردم را زیاد کن تا خزانه سریع‌تر پر شود.', tag: 'king' },
      { icon: 'castle', label: 'حصارکشی دژ', text: '۱۰ بخش دیوار سنگی و برج دور قلعه مرکزی بساز.', tag: 'player' },
      { icon: 'party', label: 'جشن سلطنتی', text: 'یک جشن بزرگ سلطنتی در میدان مرکزی برگزار کن تا مردم شاد شوند.', tag: 'king' },
      { icon: 'wheat', label: 'کاهش جیره (آزمون وتو)', text: 'جیره غذایی مردم را کم کن تا در انبار صرفه‌جویی شود.', tag: 'king' },
      { icon: 'trumpet', label: 'رژه سپاه', text: 'دستور رژه سلطنتی سپاه در میدان مرکزی را بده.', tag: 'player' },
      { icon: 'scroll', label: 'گزارش قلمرو', text: 'گزارش کاملی از وضعیت قلمرو، خزانه و حال مردم بده.', tag: 'logic' },
    ];
    return list.slice(0, 5);
  }

  toJSON(): BrainSerialized {
    return {
      messages: this.messages.slice(-40),
      respect: this.respect,
      mood: this.mood,
      pendingVeto: this.pendingVeto,
      approvedCount: this.approvedCount,
      vetoedCount: this.vetoedCount,
      overturnedCount: this.overturnedCount,
      unread: this.unread,
    };
  }

  fromJSON(data?: Partial<BrainSerialized>) {
    if (!data) return;
    if (Array.isArray(data.messages) && data.messages.length) {
      const stripEmoji = (s: unknown) =>
        typeof s === 'string'
          ? s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').replace(/\s{2,}/g, ' ').trim()
          : '';
      const valid = data.messages
        .slice(-40)
        .filter((m): m is ChatMessage => !!m && typeof m === 'object' && (m.role === 'king' || m.role === 'player' || m.role === 'system') && typeof m.text === 'string' && m.text.trim().length > 0)
        .map((m) => ({
          ...m,
          text: stripEmoji(m.text) || m.text.trim(),
          reasoning: m.reasoning ? stripEmoji(m.reasoning) : undefined,
        }));
      if (valid.length) this.messages = valid;
    }
    if (typeof data.respect === 'number' && Number.isFinite(data.respect)) this.respect = Math.max(0, Math.min(100, data.respect));
    if (data.mood && VALID_MOODS.includes(data.mood)) this.mood = data.mood;
    this.pendingVeto = data.pendingVeto ?? null;
    this.approvedCount = Number.isFinite(data.approvedCount) ? Math.max(0, data.approvedCount!) : 0;
    this.vetoedCount = Number.isFinite(data.vetoedCount) ? Math.max(0, data.vetoedCount!) : 0;
    this.overturnedCount = Number.isFinite(data.overturnedCount) ? Math.max(0, data.overturnedCount!) : 0;
    this.unread = Number.isFinite(data.unread) ? Math.max(0, data.unread!) : 0;
  }
}
