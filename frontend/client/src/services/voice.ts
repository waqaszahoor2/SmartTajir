// Voice service — matches the HTML EXACTLY (tajir-assistant, §5.7).
//
// STT: Web Speech API ONLY — window.SpeechRecognition ||
// window.webkitSpeechRecognition, interimResults false,
// maxAlternatives 1, continuous false. The recognition language follows the
// user's Settings language (localStorage 'smart-tajir.prefs.v1'): 'ur-PK'
// when the setting is Urdu, otherwise 'en-PK' — Chrome has no Roman Urdu
// locale, and en-PK is the closest match for Latin-script Urdu speech.
// There is NO Groq, NO Whisper, NO API key, NO audio upload, NO fetch
// anywhere in THIS module.
//
// NOTE (v2.5): Groq Whisper STT lives in services/speech.ts and is tried
// FIRST by AssistantPage (POST /api/v1/voice/transcribe, server-side key).
// This module remains the browser-voice fallback when the server route is
// unavailable — see AssistantPage toggleListen().
//
// v2.8 instant auto-submit: interim results are enabled and a 0.5-second timer
// restarts on every interim/final result. When the user finishes a command
// and pauses briefly (0.5 seconds), the timer stops the recognition and the final
// transcript is asked automatically — the user never has to tap the
// microphone to stop. Manual tap-to-stop (stopListening) still works and
// stops immediately.
//
// TTS / spoken replies: NONE. The assistant never speaks; replies are text
// only, rendered in the conversation panel. Do not add TTS here — that would
// be new work (the v18 Groq TTS approach is NOT in this HTML).
//
// Voice input is Chrome-only in practice: SpeechRecognition is absent or
// fragile in Firefox/Safari. isSupported() lets the UI show the fallback
// message ("Voice input is unavailable in this browser. Type your question
// below.") and focus the chat input instead.
//
// The local keyword reply() mirrors the HTML's reply() branches (§5.8) over
// the demo data. askAssistant() tries POST /api/v1/nlp/command first when the
// backend is reachable and falls back to the local reply — including when the
// NLP router 404s (it is absent on Vercel).

import { demoSummaryForRange } from '../data/demo';
import type { DemoDataSet } from '../data/demo';
import type { ChatMessage, Product, PurchaseOrder, Sale, ShopState } from '../types';
import { dateAgo, money, num } from '../utils/format';
import { ApiError, nlpApi } from './api';
import { understandLocally } from './assistant/localModel';

// ------------------------------------------------------- Web Speech API types
// (Not in TS's DOM lib — declare the minimal surface the HTML uses.)
interface SpeechRecognitionAlternative {
  transcript: string;
}
/** A result is an array-like of alternatives with an isFinal flag. */
interface SpeechRecognitionResult extends Array<SpeechRecognitionAlternative> {
  isFinal: boolean;
}
interface SpeechRecognitionEventLike {
  results: { [index: number]: SpeechRecognitionResult } & { length: number };
  resultIndex: number;
  error?: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export function isSupported(): boolean {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export type VoiceStatus = (message: string) => void;

/**
 * Speech-recognition language from the user's Settings language
 * (localStorage 'smart-tajir.prefs.v1'): 'ur-PK' when the setting is Urdu,
 * otherwise 'en-PK'. Roman Urdu has no Chrome locale, so it stays on
 * 'en-PK', which transcribes Latin-script Urdu best. Falls back to 'en-PK'
 * when the setting cannot be read. Typed commands in any of the three
 * languages work regardless of this setting.
 */
function recognitionLang(): string {
  try {
    const raw = localStorage.getItem('smart-tajir.prefs.v1');
    if (raw) {
      const prefs = JSON.parse(raw) as { language?: string };
      if (prefs.language === 'Urdu') return 'ur-PK';
    }
  } catch {
    /* fall through to en-PK */
  }
  return 'en-PK';
}

let recognition: SpeechRecognitionLike | null = null;
/**
 * 0.5 seconds — v2.8 instant auto-submit: the timer restarts on every interim/final
 * result and stops the recognition when it fires, so a finished command is
 * asked automatically after a brief 0.5-second pause.
 */
export const AUTO_STOP_SILENCE_MS = 500;
let silenceTimer: number | undefined;
/** Latest interim transcript, used if recognition ends without a final result. */
let lastInterim: string | null = null;

function clearSilenceTimer(): void {
  if (silenceTimer !== undefined) {
    window.clearTimeout(silenceTimer);
    silenceTimer = undefined;
  }
}

/** (Re)arm the 0.5-second auto-stop timer for the given recognition. */
function armSilenceTimer(r: SpeechRecognitionLike): void {
  clearSilenceTimer();
  silenceTimer = window.setTimeout(() => {
    // 0.5 seconds with no new result — stop so the final transcript is
    // delivered (onresult) or onend reports what was heard.
    try {
      r.stop();
    } catch {
      /* already stopped */
    }
  }, AUTO_STOP_SILENCE_MS);
}

export function stopListening(): void {
  clearSilenceTimer();
  lastInterim = null;
  if (recognition) {
    try {
      recognition.abort();
    } catch {
      /* already stopped */
    }
    recognition = null;
  }
}

export function isListening(): boolean {
  return recognition !== null;
}

export interface ListenOptions {
  /** Called with status text (mirrors the HTML's #speech-status updates). */
  onStatus: VoiceStatus;
  /** Called with the transcript when recognition returns a result. */
  onResult: (transcript: string) => void;
}

/**
 * Start/stop listening, mirroring startListening() in the HTML.
 * If already listening, calling again stops it. If the API is absent,
 * reports the HTML's exact unavailable message. Errors map to the HTML's
 * exact strings (not-allowed vs generic). onend with no result reports
 * "No speech detected…".
 *
 * v2.8 instant auto-submit: interim results are on and the 0.5-second silence timer
 * restarts on every result. When the user finishes a command and pauses
 * briefly (0.5 seconds), the timer stops the recognition and the final transcript
 * is asked automatically — no tap-to-stop needed. If recognition ends
 * without a final result but interim speech was heard, the last interim
 * transcript is asked instead of reporting "No speech detected".
 */
export function startListening({ onStatus, onResult }: ListenOptions): void {
  if (recognition) {
    stopListening();
    onStatus('');
    return;
  }
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    onStatus('Voice input is unavailable in this browser. Type your question below.');
    return;
  }
  try {
    const r: SpeechRecognitionLike = new Recognition();
    recognition = r;
    r.lang = recognitionLang();
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = false;
    lastInterim = null;
    onStatus('Listening… It stops automatically as soon as you pause (or tap the microphone to stop).');
    r.onresult = (e) => {
      if (recognition !== r) return;
      const last = e.results[e.results.length - 1];
      const transcript = last[0].transcript;
      if (last.isFinal) {
        clearSilenceTimer();
        lastInterim = null;
        recognition = null;
        onResult(transcript);
      } else {
        // Interim result — speech is in progress; restart the 0.5-second
        // auto-stop timer and remember the latest partial transcript.
        lastInterim = transcript;
        armSilenceTimer(r);
      }
    };
    r.onerror = (e) => {
      if (recognition !== r) return;
      clearSilenceTimer();
      lastInterim = null;
      onStatus(
        e.error === 'not-allowed'
          ? 'Microphone access is off. Allow it in the browser or type below.'
          : "I didn't catch that. Try the microphone again or type below.",
      );
    };
    r.onend = () => {
      if (recognition !== r) return;
      clearSilenceTimer();
      recognition = null;
      if (lastInterim) {
        // Speech was heard but no final result arrived (e.g. the browser
        // ended on the pause) — ask with what was heard.
        const heard = lastInterim;
        lastInterim = null;
        onResult(heard);
        return;
      }
      onStatus('No speech detected. Try again or type below.');
    };
    r.start();
  } catch {
    clearSilenceTimer();
    lastInterim = null;
    recognition = null;
    onStatus('Voice input is unavailable. Type your question below.');
  }
}

// ------------------------------------------------------------- local reply()
// Rule-based keyword matcher over the lowercased question; the FIRST matching
// branch wins — exactly the HTML's reply() decision table (HTML_SPEC §5.8).
// `day` = 30 when the text contains 'month' or '30 days', else 7.
// Returns the same {answer, action, label, val} shape the HTML stored on
// each history entry ({q, a, action, label, val, method}).

export interface LocalReply {
  answer: string;
  action: string;
  label: string;
  val: string | number;
}

// ------------------------------------------------- Roman Urdu + Urdu script
//
// The HTML's reply() only understood English keywords, so a Roman Urdu or
// Urdu-script command fell through to the fallback even though Web Speech
// can transcribe Roman Urdu speech into Latin script. This section adds a
// parallel branch table for the other two languages the shop uses. It
// mirrors the English branches 1–9 (same data, same actions) and answers in
// the language the command was written in. English behaviour and wording
// below are unchanged.
//
// Language detection: Urdu script is detected by the Arabic-script Unicode
// range; Roman Urdu by distinctive Roman Urdu words (aaj, batao, munafa,
// udhar, ...). English words shared across languages (sale, stock, rate)
// are deliberately NOT markers, so "low stock" stays English.
//
// Product aliases map the names shopkeepers actually say to the real demo
// products. Only aliases with a real product are listed — there is no Atta,
// no daal, no eggs, no butter, no shampoo and no juice in this shop's data,
// so those words are NOT mapped and must never be answered as if they were.
// "Mandi" / "gandum" rate questions are answered BEFORE the alias lookup
// (branch 0 in reply()) so a shop retail price is never presented as a
// mandi rate.

type ReplyLang = 'en' | 'roman' | 'urdu';

const URDU_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

const ROMAN_URDU_MARKERS =
  /\b(aaj|kal|batao|bataen|bataein|dikhao|dikhayen|dikhayein|kya|kitna|kitni|kitne|kam|khatam|munafa|faida|faiday|aamdani|bikri|udhar|baqaya|baki|grahak|grahakon|kharidari|nayi|naya|pichlay|pichle|pichla|haftay|hafte|hafta|mahina|maheena|gandum|chawal|chini|cheeni|khata|aata|atta|doodh|anday|anda|makhan|chai|sabun|tel|daal|mandi|saman|kul|kholo)\b/;

function detectLang(q: string): ReplyLang {
  if (URDU_SCRIPT_RE.test(q)) return 'urdu';
  if (ROMAN_URDU_MARKERS.test(q)) return 'roman';
  return 'en';
}

/** Roman Urdu product names → exact demo product names (demo.ts). */
const ROMAN_PRODUCT_ALIASES: Record<string, string> = {
  chini: 'White Sugar 1 kg',
  cheeni: 'White Sugar 1 kg',
  sugar: 'White Sugar 1 kg',
  chawal: 'Basmati Rice 5 kg',
  doodh: 'Milkpak Full Cream 1 L',
  chai: 'Tapal Danedar 190 g',
  sabun: 'Lifebuoy Soap 115 g',
  tel: 'Sufi Cooking Oil 1 L',
  surf: 'Surf Excel 1 kg',
  detergent: 'Surf Excel 1 kg',
  biscuit: 'Prince Biscuits',
  namak: 'National Salt 800 g',
  ghee: 'Dalda Banaspati 1 kg',
  banaspati: 'Dalda Banaspati 1 kg',
  cola: 'Coca-Cola 1.5 L',
  'cold drink': 'Coca-Cola 1.5 L',
  paani: 'Nestlé Pure Life 500 ml',
  bread: 'Dawn Bread Large',
  cream: 'Olpers Cream 200 ml',
  tissue: 'Tissue Box 150 sheets',
  handwash: 'Dettol Handwash 250 ml',
  dishwash: 'Sunlight Dishwash 500 ml',
};

/** Urdu-script product names → exact demo product names (demo.ts). */
const URDU_PRODUCT_ALIASES: Record<string, string> = {
  'چینی': 'White Sugar 1 kg',
  'چاول': 'Basmati Rice 5 kg',
  'دودھ': 'Milkpak Full Cream 1 L',
  'چائے': 'Tapal Danedar 190 g',
  'صابن': 'Lifebuoy Soap 115 g',
  'تیل': 'Sufi Cooking Oil 1 L',
  'سرف': 'Surf Excel 1 kg',
  'ڈٹرجنٹ': 'Surf Excel 1 kg',
  'بسکٹ': 'Prince Biscuits',
  'نمک': 'National Salt 800 g',
  'گھی': 'Dalda Banaspati 1 kg',
  'بناسپتی': 'Dalda Banaspati 1 kg',
  'کولا': 'Coca-Cola 1.5 L',
  'پانی': 'Nestlé Pure Life 500 ml',
  'بریڈ': 'Dawn Bread Large',
  'کریم': 'Olpers Cream 200 ml',
  'ٹشو': 'Tissue Box 150 sheets',
  'ہینڈ واش': 'Dettol Handwash 250 ml',
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findAliasProduct(
  q: string,
  lang: 'roman' | 'urdu',
  products: Product[],
): Product | undefined {
  const aliases = lang === 'urdu' ? URDU_PRODUCT_ALIASES : ROMAN_PRODUCT_ALIASES;
  for (const [alias, name] of Object.entries(aliases)) {
    // Roman aliases use word boundaries (so "tel" never matches "hotel");
    // Urdu script has no ASCII word boundaries, so plain substring is used
    // — the aliases are distinctive multi-letter words.
    const hit =
      lang === 'urdu'
        ? q.includes(alias)
        : new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(q);
    if (hit) return products.find((p) => p.name === name);
  }
  return undefined;
}

/** Honest not-available answer for mandi-rate questions (all languages). */
const MANDI_ANSWER: Record<ReplyLang, string> = {
  en: 'Live mandi rates are not available in the app yet. For the shop\'s own prices, ask for a product by name, e.g. "Basmati Rice price".',
  roman: 'Live mandi rate abhi app mein nahi hai. Dukan ke apne rate ke liye product ka naam poochhein, jaise "Chawal ka rate batao".',
  urdu: 'لائیو منڈی ریٹ ابھی ایپ میں نہیں ہے۔ دکان کے اپنے ریٹ کے لیے پروڈکٹ کا نام پوچھیں، جیسے "چاول کا ریٹ بتاؤ"۔',
};
const MANDI_LABEL: Record<ReplyLang, string> = {
  en: 'Check shop prices',
  roman: 'Dukan ka rate dekhein',
  urdu: 'دکان کا ریٹ دیکھیں',
};
const MANDI_VAL: Record<ReplyLang, string> = {
  en: 'Basmati Rice price',
  roman: 'Chawal ka rate batao',
  urdu: 'چاول کا ریٹ بتاؤ',
};

interface ReplyCtx {
  currency: string;
  day: number;
  set: DemoDataSet;
  rev: number;
  net: number;
  low: Product[];
  openOrders: PurchaseOrder[];
  pending: Sale[];
}

interface LangStrings {
  product: (p: Product, currency: string) => string;
  allAbove: string;
  lowStock: (n: number, list: string) => string;
  lowLeft: (qty: number) => string;
  noProducts: string;
  noCustomers: string;
  purchasesOpen: (n: number, worth: string) => string;
  purchasesNext: (n: number, worth: string, due: string) => string;
  unpaid: (n: number, total: string, detail: string) => string;
  customer: (name: string, points: string, spent: string) => string;
  newSale: string;
  today: (rev: string, profit: string) => string;
  yesterday: (rev: string, profit: string) => string;
  sales: (day: number, rev: string, orders: string, net: string, margin: string, change: number) => string;
  fallback: string;
  adjustStock: string;
  openInventory: string;
  draftReorder: string;
  viewPurchases: string;
  reviewInvoices: string;
  openLedger: string;
  openPos: string;
  salesHistory: string;
  viewReport: string;
  checkLowStock: string;
  lowStockExample: string;
}

const ROMAN_STRINGS: LangStrings = {
  product: (p, c) =>
    `${p.name} main branch par ${p.qty} units hai aur reserve mein ${p.back} units hain. Retail price ${money(p.price, c)} hai.`,
  allAbove: 'Sab products apne reorder level se upar hain.',
  lowStock: (n, list) => `${n} products par tawajjo ki zaroorat hai. ${list}.`,
  lowLeft: (qty) => `${qty} baki`,
  noProducts: 'Aap ki dukan mein abhi koi product nahi hai. Products page se apna pehla product add karein.',
  noCustomers: 'Aap ke abhi koi customers nahi hain.',
  purchasesOpen: (n, worth) => `${n} supplier orders khulay hain, kul ${worth}.`,
  purchasesNext: (n, worth, due) => `${n} supplier orders khulay hain, kul ${worth}. Agli delivery ${due} ko hai.`,
  unpaid: (n, total, detail) => `${n} invoices pending hain, kul ${total}. ${detail}.`,
  customer: (name, points, spent) =>
    `${name} customer directory mein sab se aagay hain, ${points} loyalty points aur ${spent} lifetime sales ke saath.`,
  newSale: 'Register agli sale ke liye tayyar hai.',
  today: (rev, profit) => `Aaj ki revenue ${rev} thi, net profit ${profit}.`,
  yesterday: (rev, profit) => `Kal ki revenue ${rev} thi, net profit ${profit}.`,
  sales: (day, rev, orders, net, margin, change) =>
    `Pichlay ${day} dinon mein revenue ${rev} rahi, ${orders} orders. Net profit ${net}, ${margin}% margin. Sales mein ${change}% izafa hua.`,
  fallback:
    'Main products, sales aur profit ka hisaab, deliveries aur unpaid invoices dekh sakta hoon. Koshish karein: "Kam stock dikhao".',
  adjustStock: 'Stock adjust karein',
  openInventory: 'Inventory kholein',
  draftReorder: 'Reorder banayein',
  viewPurchases: 'Purchases dekhein',
  reviewInvoices: 'Invoices dekhein',
  openLedger: 'Customer ledger kholein',
  openPos: 'Point of Sale kholein',
  salesHistory: 'Sales history',
  viewReport: 'Report dekhein',
  checkLowStock: 'Kam stock check karein',
  lowStockExample: 'Kam stock dikhao',
};

const URDU_STRINGS: LangStrings = {
  product: (p, c) =>
    `${p.name} مین برانچ پر ${p.qty} یونٹس ہے اور ریزرو میں ${p.back} یونٹس ہیں۔ ریٹیل قیمت ${money(p.price, c)} ہے۔`,
  allAbove: 'تمام پروڈکٹس اپنے ری آرڈر لیول سے اوپر ہیں۔',
  lowStock: (n, list) => `${n} پروڈکٹس پر توجہ کی ضرورت ہے۔ ${list}۔`,
  lowLeft: (qty) => `${qty} باقی`,
  noProducts: 'آپ کی دکان میں ابھی کوئی پروڈکٹ نہیں ہے۔ پروڈکٹس صفحے سے اپنا پہلا پروڈکٹ شامل کریں۔',
  noCustomers: 'آپ کے ابھی کوئی کسٹمر نہیں ہیں۔',
  purchasesOpen: (n, worth) => `${n} سپلائر آرڈرز کھلے ہیں، کل ${worth}۔`,
  purchasesNext: (n, worth, due) => `${n} سپلائر آرڈرز کھلے ہیں، کل ${worth}۔ اگلی ڈیلیوری ${due} کو ہے۔`,
  unpaid: (n, total, detail) => `${n} انوائسز زیر التوا ہیں، کل ${total}۔ ${detail}۔`,
  customer: (name, points, spent) =>
    `${name} کسٹمر ڈائریکٹری میں سب سے آگے ہیں، ${points} لائلٹی پوائنٹس اور ${spent} لائف ٹائم سیلز کے ساتھ۔`,
  newSale: 'رجسٹر اگلی سیل کے لیے تیار ہے۔',
  today: (rev, profit) => `آج کی آمدنی ${rev} تھی، خالص منافع ${profit}۔`,
  yesterday: (rev, profit) => `کل کی آمدنی ${rev} تھی، خالص منافع ${profit}۔`,
  sales: (day, rev, orders, net, margin, change) =>
    `پچھلے ${day} دنوں میں آمدنی ${rev} رہی، ${orders} آرڈرز۔ خالص منافع ${net}، ${margin}% مارجن۔ سیلز میں ${change}% اضافہ ہوا۔`,
  fallback:
    'میں پروڈکٹس، سیلز اور منافع کا حساب، ڈیلیوریز اور غیر ادا شدہ انوائسز دیکھ سکتا ہوں۔ کوشش کریں: "کم اسٹاک دکھاؤ"۔',
  adjustStock: 'اسٹاک ایڈجسٹ کریں',
  openInventory: 'انوینٹری کھولیں',
  draftReorder: 'ری آرڈر بنائیں',
  viewPurchases: 'خریداری دیکھیں',
  reviewInvoices: 'انوائسز دیکھیں',
  openLedger: 'کسٹمر لیجر کھولیں',
  openPos: 'پوائنٹ آف سیل کھولیں',
  salesHistory: 'سیلز ہسٹری',
  viewReport: 'رپورٹ دیکھیں',
  checkLowStock: 'کم اسٹاک چیک کریں',
  lowStockExample: 'کم اسٹاک دکھاؤ',
};

interface LangKeywords {
  lowStock: RegExp;
  purchases: RegExp;
  unpaid: RegExp;
  customers: RegExp;
  newSale: RegExp;
  today: RegExp;
  yesterday: RegExp;
  sales: RegExp;
}

const ROMAN_KEYWORDS: LangKeywords = {
  lowStock: /\bkam\s*stock\b|\bstock\s*kam\b|\bkhatam\b|\bsaman\b|\bkon\s*se\b.*\bkam\b/,
  purchases: /\bkharidari\b|\bpurchase\b|\border\b|\bsupplier\b|\bvendor\b/,
  unpaid: /\budhar\b|\budhaar\b|\bkhata\b|\bbaki\b|\bbaqaya\b|\bbill\b|\bunpaid\b/,
  customers: /\bcustomer\b|\bgrahak\b/,
  newSale: /\bnayi\s*sale\b|\bnew\s*sale\b|\bpos\s*kholo\b|\bcheckout\b/,
  today: /\baaj\b/,
  yesterday: /\bkal\b/,
  sales:
    /\bsale\b|\bbikri\b|\bmunafa\b|\bfaida\b|\baamdani\b|\brevenue\b|\bhafta\b|\bhaftay\b|\bhafte\b|\bmahina\b|\bmaheena\b|\bkul\b|\bpichlay\b|\bpichle\b|\bpichla\b|\breport\b|\bweek\b|\bmonth\b/,
};

const URDU_KEYWORDS: LangKeywords = {
  lowStock: /کم\s*اسٹاک|اسٹاک\s*کم|ختم|سامان/,
  purchases: /خریداری|آرڈر|سپلائر|خرید/,
  unpaid: /ادھار|باقی|بقایا|بل/,
  customers: /گاہک|کسٹمر/,
  newSale: /نئی\s*سیل|چیک\s*آؤٹ/,
  today: /آج/,
  // "کل" on its own means yesterday; "کل سیل / کل منافع" means total sales,
  // which belongs to the sales branch below — the lookahead keeps it out.
  yesterday: /کل(?!\s*(سیل|منافع|آمدنی|بکری))/,
  sales: /سیل|بکری|منافع|فائدہ|آمدنی|ہفتہ|ہفتے|مہینہ|پچھلے|کل/,
};

/**
 * Parallel branch table for Roman Urdu and Urdu-script commands. Same
 * branch order and data as the English table in reply() (1 product, 2 low
 * stock, 3 purchases, 4 unpaid, 5 customers, 6 new sale, 7 today/yesterday,
 * 8 sales/profit, 9 fallback), with language-specific keywords and answers.
 */
function replyNonEnglish(
  q: string,
  shop: ShopState,
  ctx: ReplyCtx,
  lang: 'roman' | 'urdu',
): LocalReply {
  const S = lang === 'urdu' ? URDU_STRINGS : ROMAN_STRINGS;
  const K = lang === 'urdu' ? URDU_KEYWORDS : ROMAN_KEYWORDS;

  // 1 — Product alias match, then the English name / SKU match (so
  // "Basmati Rice ka rate batao" also works) — answered in this language.
  const words = q.split(/\s+/).filter(Boolean);
  const twoWord = words.slice(0, 2).join(' ');
  const product =
    findAliasProduct(q, lang, shop.products) ??
    shop.products.find(
      (p) =>
        q.includes(p.sku.toLowerCase()) ||
        q.includes(p.name.toLowerCase()) ||
        (twoWord.length > 5 && p.name.toLowerCase().includes(twoWord)),
    );
  if (product) {
    return {
      answer: S.product(product, ctx.currency),
      action: 'stock-adjust',
      label: S.adjustStock,
      val: product.id,
    };
  }

  // 2 — Low stock.
  if (K.lowStock.test(q)) {
    // v2.6: a signed-in store with no products at all is not "all above
    // reorder level" — say so honestly. (Demo data always has products,
    // so this never fires in demo mode.)
    if (shop.products.length === 0) {
      return { answer: S.noProducts, action: 'go', label: S.openInventory, val: 'products' };
    }
    if (ctx.low.length === 0) {
      return { answer: S.allAbove, action: 'go', label: S.openInventory, val: 'inventory' };
    }
    const lowest = [...ctx.low].sort((a, b) => a.qty - b.qty)[0];
    const list = ctx.low.map((p) => `${p.name} (${S.lowLeft(p.qty)})`).join(', ');
    return {
      answer: S.lowStock(ctx.low.length, list),
      action: 'order-new',
      label: S.draftReorder,
      val: lowest.id,
    };
  }

  // 3 — Purchases / deliveries / suppliers.
  if (K.purchases.test(q)) {
    const worth = ctx.openOrders.reduce((a, o) => a + o.qty * o.unit, 0);
    const next = [...ctx.openOrders].sort((a, b) => a.due - b.due)[0];
    return {
      answer: next
        ? S.purchasesNext(ctx.openOrders.length, money(worth, ctx.currency), dateAgo(-next.due))
        : S.purchasesOpen(ctx.openOrders.length, money(worth, ctx.currency)),
      action: 'go',
      label: S.viewPurchases,
      val: 'purchases',
    };
  }

  // 4 — Unpaid / credit / invoices.
  if (K.unpaid.test(q)) {
    const total = ctx.pending.reduce((a, s) => a + s.total, 0);
    const detail = ctx.pending
      .map((s) => {
        const c = shop.contacts.find((x) => x.id === s.customer);
        return `#INV-${s.id} · ${c ? c.name : 'Walk-in customer'} · ${money(s.total, ctx.currency)}`;
      })
      .join('. ');
    return {
      answer: S.unpaid(ctx.pending.length, money(total, ctx.currency), detail),
      action: 'unpaid',
      label: S.reviewInvoices,
      val: '',
    };
  }

  // 5 — Customers / loyalty.
  if (K.customers.test(q)) {
    const top = [...shop.contacts]
      .filter((c) => c.kind === 'Customer')
      .sort((a, b) => b.points - a.points)[0];
    // v2.6: no customers at all — say so instead of crashing on top.name.
    if (!top) {
      return { answer: S.noCustomers, action: 'go', label: S.openLedger, val: 'contacts' };
    }
    return {
      answer: S.customer(top.name, num(top.points), money(top.spent, ctx.currency)),
      action: 'contact-view',
      label: S.openLedger,
      val: top.id,
    };
  }

  // 6 — New sale / POS.
  if (K.newSale.test(q)) {
    return { answer: S.newSale, action: 'go', label: S.openPos, val: 'pos' };
  }

  // 7 — Today / yesterday.
  if (K.today.test(q) || K.yesterday.test(q)) {
    const isYesterday = !K.today.test(q) && K.yesterday.test(q);
    const j = isYesterday ? 5 : 6;
    return {
      answer: isYesterday
        ? S.yesterday(money(ctx.set.revenue[j], ctx.currency), money(ctx.set.profit[j], ctx.currency))
        : S.today(money(ctx.set.revenue[j], ctx.currency), money(ctx.set.profit[j], ctx.currency)),
      action: 'go',
      label: S.salesHistory,
      val: 'sales',
    };
  }

  // 8 — Sales / profit / revenue / report.
  if (K.sales.test(q)) {
    const margin = ctx.rev ? ((ctx.net / ctx.rev) * 100).toFixed(1) : '0';
    return {
      answer: S.sales(
        ctx.day,
        money(ctx.rev, ctx.currency),
        num(ctx.set.orders),
        money(ctx.net, ctx.currency),
        margin,
        ctx.set.change[0],
      ),
      action: 'report-ai',
      label: S.viewReport,
      val: ctx.day,
    };
  }

  // 9 — Fallback.
  return {
    answer: S.fallback,
    action: 'ask',
    label: S.checkLowStock,
    val: S.lowStockExample,
  };
}

export function reply(question: string, shop: ShopState): LocalReply {
  const q = question.trim().toLowerCase();
  const currency = shop.store.currency;
  // `day` = 30 when the text mentions a month in any of the three
  // languages (English 'month' / '30 days', Roman Urdu 'mahina',
  // Urdu script 'مہینہ'), else 7.
  const day = /month|30 days|mahina|maheena|مہینہ/.test(q) ? 30 : 7;
  // v2.4: same single-source helper as the Dashboard, so the Assistant's
  // 7/30-day revenue and profit can never disagree with the Dashboard's.
  const summary = demoSummaryForRange(day as 7 | 30 | 90);
  const set = summary.set;
  const rev = summary.rev;
  const net = summary.net;
  const low = shop.products.filter((p) => p.qty <= p.min);
  const openOrders = shop.orders.filter((o) => o.status !== 'Received');
  const pending = shop.sales.filter((s) => s.status === 'Pending');
  const ctx: ReplyCtx = { currency, day, set, rev, net, low, openOrders, pending };

  // 0 — Mandi / gandum rates (all three languages). Live market rates are
  // NOT built yet, so this answers honestly instead of inventing a rate —
  // and it runs BEFORE the product lookup so "chawal ka mandi rate" is
  // never answered with the shop's own retail price as if it were a mandi
  // rate.
  if (/\bmandi\b|\bgandum\b|منڈی|گندم/.test(q)) {
    const lang = detectLang(q);
    return {
      answer: MANDI_ANSWER[lang],
      action: 'ask',
      label: MANDI_LABEL[lang],
      val: MANDI_VAL[lang],
    };
  }

  // Roman Urdu and Urdu-script commands are answered in the same language
  // by the parallel branch table above. English falls through to the
  // original branches (1–9), whose wording is unchanged.
  const lang = detectLang(q);
  if (lang !== 'en') return replyNonEnglish(q, shop, ctx, lang);

  // 1 — Product name / SKU match (or first-two-words prefix longer than 5 chars).
  const words = q.split(/\s+/).filter(Boolean);
  const twoWord = words.slice(0, 2).join(' ');
  const product = shop.products.find(
    (p) =>
      q.includes(p.sku.toLowerCase()) ||
      q.includes(p.name.toLowerCase()) ||
      (twoWord.length > 5 && p.name.toLowerCase().includes(twoWord)),
  );
  if (product) {
    return {
      answer: `${product.name} has ${product.qty} units at the main branch and ${product.back} in reserve. Retail price is ${money(product.price, currency)}.`,
      action: 'stock-adjust',
      label: 'Adjust stock',
      val: product.id,
    };
  }

  // 2 — Reorder / restock / low stock.
  if (/reorder|restock|stock|inventory|refill|running low/.test(q)) {
    // v2.6: a signed-in store with no products at all is not "all above
    // reorder level" — say so honestly. (Demo data always has products,
    // so this never fires in demo mode.)
    if (shop.products.length === 0) {
      return {
        answer: 'You have no products in your store yet. Add your first product from the Products page.',
        action: 'go',
        label: 'Open products',
        val: 'products',
      };
    }
    if (low.length === 0) {
      return {
        answer: 'All products are above their reorder levels.',
        action: 'go',
        label: 'Open inventory',
        val: 'inventory',
      };
    }
    const lowest = [...low].sort((a, b) => a.qty - b.qty)[0];
    const list = low.map((p) => `${p.name} (${p.qty} left)`).join(', ');
    return {
      answer: `${low.length} products need attention at the main branch. ${list}.`,
      action: 'order-new',
      label: 'Draft a reorder',
      val: lowest.id,
    };
  }

  // 3 — Purchases / deliveries / suppliers.
  if (/purchase|deliver|supplier|incoming|vendor/.test(q)) {
    const worth = openOrders.reduce((a, o) => a + o.qty * o.unit, 0);
    const next = [...openOrders].sort((a, b) => a.due - b.due)[0];
    return {
      answer: next
        ? `${openOrders.length} supplier orders are open, worth ${money(worth, currency)}. The next delivery is due ${dateAgo(-next.due)}.`
        : `${openOrders.length} supplier orders are open, worth ${money(worth, currency)}.`,
      action: 'go',
      label: 'View purchases',
      val: 'purchases',
    };
  }

  // 4 — Unpaid / credit / invoices.
  if (/unpaid|credit|invoice|overdue|owed|balance|dues/.test(q)) {
    const total = pending.reduce((a, s) => a + s.total, 0);
    const detail = pending
      .map((s) => {
        const c = shop.contacts.find((x) => x.id === s.customer);
        return `#INV-${s.id} for ${c ? c.name : 'Walk-in customer'} · ${money(s.total, currency)}`;
      })
      .join('. ');
    return {
      answer: `${pending.length} recent invoices are pending, totaling ${money(total, currency)}. ${detail}.`,
      action: 'unpaid',
      label: 'Review invoices',
      val: '',
    };
  }

  // 5 — Customers / loyalty.
  if (/customer|contact|loyal/.test(q)) {
    const top = [...shop.contacts]
      .filter((c) => c.kind === 'Customer')
      .sort((a, b) => b.points - a.points)[0];
    // v2.6: no customers at all — say so instead of crashing on top.name.
    if (!top) {
      return {
        answer: 'You have no customers yet.',
        action: 'go',
        label: 'Open contacts',
        val: 'contacts',
      };
    }
    return {
      answer: `${top.name} leads the customer directory with ${num(top.points)} loyalty points and ${money(top.spent, currency)} in lifetime sales.`,
      action: 'contact-view',
      label: 'Open customer ledger',
      val: top.id,
    };
  }

  // 6 — New sale / POS.
  if (/new sale|open pos|checkout|start sale/.test(q)) {
    return {
      answer: 'The register is ready for your next sale.',
      action: 'go',
      label: 'Open Point of Sale',
      val: 'pos',
    };
  }

  // 7 — Today / yesterday (from the demo dataSets, like summary()).
  if (/today|yesterday/.test(q)) {
    const j = q.includes('yesterday') ? 5 : 6;
    const label = q.includes('yesterday') ? 'Yesterday' : 'Today';
    return {
      answer: `${label} revenue was ${money(set.revenue[j], currency)}, with ${money(set.profit[j], currency)} in net profit.`,
      action: 'go',
      label: 'Sales history',
      val: 'sales',
    };
  }

  // 8 — Sales / profit / revenue / report.
  if (/sales?|profit|revenue|turnover|report|earn|week|growth|orders|loss|expenses|cost/.test(q)) {
    const margin = rev ? ((net / rev) * 100).toFixed(1) : '0';
    return {
      answer: `Over the last ${day} days, revenue reached ${money(rev, currency)} across ${num(set.orders)} orders. Net profit was ${money(net, currency)}, a ${margin}% margin. Sales grew ${set.change[0]}% from the previous period.`,
      action: 'report-ai',
      label: 'View report',
      val: day,
    };
  }

  // 9 — Fallback.
  return {
    answer:
      'I can look up products, summarize sales and profit, or check on deliveries and unpaid invoices. Try "Low stock"',
    action: 'ask',
    label: 'Check low stock',
    val: 'Low stock',
  };
}

export interface AskResult {
  entry: ChatMessage;
  /** True when the answer came from the backend NLP endpoint. */
  fromBackend: boolean;
}

/**
 * Shop state plus the signed-in flags useShop() exposes (optional here so
 * plain ShopState still type-checks). AssistantPage passes the full shop
 * context value.
 */
export interface AskShop extends ShopState {
  signedIn?: boolean;
  dataError?: string | null;
}

/**
 * Ask the assistant. Tries POST /api/v1/nlp/command first; on any failure —
 * including a 404 (the NLP router is absent on Vercel) — falls back to the
 * local keyword reply() over the demo data. An NLP envelope with ok: false
 * (HTTP 200 by design) also falls back to the local reply.
 *
 * NOTE: the HTML's reply() only ever answered from local demo data; the
 * backend NLP path is the integration seam for Teammate 3's offline
 * rule-based engine. Confirmation/clarification statuses are surfaced as
 * text, not executed — writes need the dedicated forms / confirmed endpoints.
 */
export async function askAssistant(
  question: string,
  shop: AskShop,
  method: 'text' | 'voice' = 'text',
): Promise<AskResult> {
  // v2.6: signed in but the live data could not be loaded — never answer
  // from empty data as if it were the store. Say so plainly instead of
  // falling back to demo figures.
  if (shop.signedIn === true && shop.dataError) {
    return {
      entry: {
        q: question.trim(),
        a: 'I could not load your live data — the backend is unreachable. Your store data is not available right now, so I cannot answer from it. Try again when the backend is reachable.',
        action: '',
        label: '',
        val: '',
        method,
      },
      fromBackend: false,
    };
  }
  const local = reply(question, shop);
  // Local command model v0 (offline): understand intent + slots first.
  // Trained local model only — no API keys, no cloud. Answers still come
  // from reply()/backend over real shop data — the model never invents figures.
  const understanding = await understandLocally(question.trim(), {
    products: shop.products.map((p) => p.name),
    customers: shop.contacts.map((c) => c.name),
  }).catch(() => null);
  const intent = understanding?.intent;
  const source: ChatMessage['source'] = understanding ? 'local-model' : 'rules';
  // Business-only assistant: trained model only, no API keys, no cloud.
  // Non-business or unclear commands are refused politely instead of guessed.
  const outOfScope =
    !understanding || understanding.intent === 'out_of_scope' || understanding.confidence < 0.6;
  const answer = outOfScope
    ? 'Main sirf business commands chala sakta hoon — sale, stock, rate, udhaar, kharcha, report aur backup. Masalan: "aaj ki sale batao" ya "kam stock dikhao".'
    : local.answer;
  const localEntry: ChatMessage = {
    q: question.trim(),
    a: answer,
    action: outOfScope ? '' : local.action,
    label: outOfScope ? '' : local.label,
    val: outOfScope ? '' : local.val,
    method,
    intent,
    confidence: understanding?.confidence,
    source,
    slots: understanding ? { ...understanding.slots } : undefined,
    needsConfirmation: understanding?.needsConfirmation,
  };
  try {
    const res = await nlpApi.command(question.trim());
    if (res.ok && res.data) {
      const data = res.data as Record<string, unknown>;
      const status = data.status as string | undefined;
      const result = (data.result ?? {}) as Record<string, unknown>;
      let answer: string;
      if (status === 'accepted' && result.items) {
        const items = result.items as { name: string; sku: string }[];
        answer =
          items.length > 0
            ? `${items.length} products are low on stock: ${items.map((i) => i.name).join(', ')}.`
            : 'No products are low on stock right now.';
      } else if (status === 'accepted' && typeof result.revenue !== 'undefined') {
        answer = `Revenue was ${result.revenue}, with an estimated net profit of ${result.estimated_net_profit} across ${result.sale_count} sales.`;
      } else if (status === 'clarification_required' || status === 'confirmation_required') {
        answer = String(data.message ?? local.answer);
      } else {
        answer = String(data.message ?? local.answer);
      }
      return {
        entry: { ...localEntry, a: answer, action: 'go', label: 'Open assistant', val: 'assistant' },
        fromBackend: true,
      };
    }
    return { entry: localEntry, fromBackend: false };
  } catch (err) {
    // 404 = NLP router not deployed (Vercel); 401 = session expired; 0 =
    // network error. All fall back to the local reply — the assistant must
    // never hard-fail the app because NLP is unavailable.
    if (err instanceof ApiError) {
      return { entry: localEntry, fromBackend: false };
    }
    return { entry: localEntry, fromBackend: false };
  }
}
