// Voice replies (text-to-speech) — online + offline.
//
// Online: Gemini TTS (gemini-3.8-flash-lite-tts, multilingual) using the
// Gemini key from Settings -> AI Keys; English answers can fall back to
// Groq Orpheus TTS. Offline / any failure: the browser's built-in
// speechSynthesis voices (no library, no download, works without internet
// when a voice for the language is installed on the device).
//
// Only the answer text is sent to a cloud TTS provider. Daily caps from
// aiKeys.ts apply, so voice replies stay inside free limits.

import { providerReady, readAiKeys } from './aiKeys';

export type VoiceMode = 'auto' | 'online' | 'offline';

export interface VoiceSettings {
  enabled: boolean;
  mode: VoiceMode;
  rate: number; // 0.7 - 1.3
}

const STORAGE_KEY = 'smart-tajir.voice-replies.v1';

export function readVoiceSettings(): VoiceSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { enabled: true, mode: 'auto', rate: 1, ...JSON.parse(raw) };
  } catch {
    /* fall through */
  }
  return { enabled: true, mode: 'auto', rate: 1 };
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

async function geminiTts(text: string): Promise<Blob | null> {
  const st = readAiKeys().gemini;
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': st.key.trim() },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { voice: 'Kore' } },
        },
      }),
    },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
  };
  const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) return null;
  const bytes = Uint8Array.from(atob(inline.data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: inline.mimeType || 'audio/wav' });
}

async function groqTts(text: string): Promise<Blob | null> {
  // Groq Orpheus is English-only and caps input at 200 characters.
  if (answerLang(text) !== 'en-PK' || text.length > 200) return null;
  const st = readAiKeys().groq;
  const res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${st.key.trim()}` },
    body: JSON.stringify({
      model: 'canopylabs/orpheus-v1-english',
      voice: 'troy',
      input: text,
      response_format: 'wav',
    }),
  });
  if (!res.ok) return null;
  return res.blob();
}

async function playBlob(blob: Blob): Promise<void> {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  currentAudio = audio;
  audio.onended = () => {
    URL.revokeObjectURL(url);
    if (currentAudio === audio) currentAudio = null;
  };
  await audio.play();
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
  const wantOnline = settings.mode !== 'offline' && navigator.onLine;
  if (wantOnline) {
    try {
      if (providerReady('gemini')) {
        const blob = await geminiTts(clean);
        if (blob) {
          await playBlob(blob);
          return 'online';
        }
      }
      if (providerReady('groq')) {
        const blob = await groqTts(clean);
        if (blob) {
          await playBlob(blob);
          return 'online';
        }
      }
    } catch {
      /* fall through to offline voice */
    }
  }
  return speakOffline(clean, settings.rate) ? 'offline' : 'off';
}
