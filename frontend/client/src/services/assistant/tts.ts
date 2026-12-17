// Voice replies (text-to-speech) — OFFLINE ONLY, no API keys.
//
// The browser's built-in speechSynthesis voices speak every answer
// (no library, no download, no internet, no API key). Urdu answers use an
// Urdu device voice when installed, otherwise the default voice.


export type VoiceMode = 'offline';

export interface VoiceSettings {
  enabled: boolean;
  mode: VoiceMode;
  rate: number; // 0.7 - 1.3
}

const STORAGE_KEY = 'smart-tajir.voice-replies.v1';

export function readVoiceSettings(): VoiceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) { const parsed = JSON.parse(raw); return { enabled: true, rate: 1, ...parsed, mode: 'offline' as const }; }
  } catch {
    /* fall through */
  }
  return { enabled: true, mode: 'offline', rate: 1 };
}

export function writeVoiceSettings(s: VoiceSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

const URDU_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ROMAN_URDU_RE =
  /\b(aaj|kal|batao|dikhao|kitna|kitni|munafa|udhar|bikri|kharcha|chawal|cheeni|aata|doodh|hai|hain|ka|ki|ke|mein|par|se)\b/i;

export function answerLang(text: string): 'ur-PK' | 'en-PK' {
  if (URDU_SCRIPT_RE.test(text)) return 'ur-PK';
  if (ROMAN_URDU_RE.test(text)) return 'ur-PK';
  return 'en-PK';
}

let currentAudio: HTMLAudioElement | null = null;

export function stopSpeaking(): void {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* ignore */
  }
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  return (
    voices.find((v) => v.lang === lang) ??
    voices.find((v) => v.lang.startsWith(lang.slice(0, 2))) ??
    voices.find((v) => v.lang.startsWith('en'))
  );
}

function speakOffline(text: string, rate: number): boolean {
  if (!('speechSynthesis' in window)) return false;
  const lang = answerLang(text);
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang;
  utter.rate = rate;
  const voice = pickVoice(lang);
  if (voice) utter.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
  return true;
}


/** Speak an assistant answer. Returns which route was used. */
export async function speakAnswer(
  text: string,
  opts: { force?: boolean } = {},
): Promise<'online' | 'offline' | 'off'> {
  const clean = text.trim();
  if (!clean) return 'off';
  const settings = readVoiceSettings();
  if (!settings.enabled && !opts.force) return 'off';
  stopSpeaking();
  return speakOffline(clean, settings.rate) ? 'offline' : 'off';
}
