// AssistantPage — /assistant. Ported from the HTML's assistantView(),
// reply(), startListening(), suggested() and historyButtons().
//
// Voice (v2.5): Groq Whisper STT FIRST — the mic records with MediaRecorder
// (services/speech.ts) and posts the audio to POST /api/v1/voice/transcribe
// (server-side Groq key, whisper-large-v3-turbo); the transcript is sent as
// the question with method 'voice'. An audio file can be uploaded the same
// way. When the server route is unavailable (not configured, not signed in,
// network error), the page falls back to browser Web Speech input
// (services/voice.ts) with a short status note. There is NO TTS (the HTML
// has none). Status text lives in #speech-status. The layout's voice orb
// fires the window event 'tajir:listen', which this page listens for and
// starts listening (same toggleListen flow).
//
// Voice (v2.8 instant auto-submit): the user never has to tap the mic to stop.
// Once speech has been heard, a brief 0.5-second pause stops the recording
// (Groq path: silence detection in services/speech.ts) or the recognition
// (Web Speech fallback: interim results + 0.5-second timer in
// services/voice.ts) automatically, and the command is asked right away.
// Text replies go through askAssistant(): POST /api/v1/nlp/command first
// when reachable, falling back to the local keyword reply — which answers
// from the SIGNED-IN user's live data when signed in (never demo data),
// and from demo data only in the explicit demo preview. Action
// buttons on replies navigate to the right page (stock-adjust / order-new /
// contact-view deep-link into the target page).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShop } from '../hooks/useShop';
import { useToast } from '../hooks/useToast';
import { DEMO_ASSISTANT_STARTERS, DEMO_ASSISTANT_SUGGESTIONS } from '../data/demo';
import { ApiError } from '../services/api';
import {
  cancelRecording,
  groqLanguage,
  isRecording,
  startRecording,
  stopRecording,
  transcribeAudio,
  transcribeFile,
} from '../services/speech';
import { askAssistant, isListening, startListening, stopListening } from '../services/voice';
import {
  readVoiceSettings,
  speakAnswer,
  stopSpeaking,
  writeVoiceSettings,
} from '../services/assistant/tts';
import { money, num } from '../utils/format';
import { Avatar, Chip } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';

const WAVE_BARS = [10, 22, 38, 56, 30, 65, 42, 24, 12];

/** Simplified halo: concentric rings + the HTML's 9 wave-bars. The HTML
 *  generated 76 wobbly SVG paths; the ported CSS (.halo, .wave-bars)
 *  styles this the same way. */
function Halo() {
  return (
    <div className="halo">
      <svg viewBox="0 0 520 520" aria-hidden="true">
        <defs>
          <linearGradient id="halo-color" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#28fff4" />
            <stop offset="0.29" stopColor="#16d9ff" />
            <stop offset="0.55" stopColor="#4167ff" />
            <stop offset="0.8" stopColor="#9955ff" />
            <stop offset="1" stopColor="#fb63f5" />
          </linearGradient>
        </defs>
        {Array.from({ length: 13 }, (_, i) => (
          <circle
            key={i}
            cx="260"
            cy="260"
            r={42 + i * 16}
            fill="none"
            stroke="url(#halo-color)"
            strokeOpacity={Math.max(0.08, 0.55 - i * 0.035)}
            strokeWidth={i % 4 === 0 ? 1.25 : 0.64}
          />
        ))}
      </svg>
      <span className="wave-bars">
        {WAVE_BARS.map((h, i) => (
          <i
            key={i}
            style={{ '--h': `${h}px`, '--delay': `${-i * 0.3}s` } as CSSProperties}
          />
        ))}
      </span>
    </div>
  );
}

export function AssistantPage() {
  const shop = useShop();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [activeChat, setActiveChat] = useState(-1);
  const [input, setInput] = useState('');
  const [speechStatus, setSpeechStatus] = useState('');
  const [listening, setListening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voiceReplies, setVoiceReplies] = useState(() => readVoiceSettings().enabled);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const ask = useCallback(
    async (question: string, method: 'text' | 'voice' = 'text') => {
      const q = question.trim();
      if (!q) return;
      setProcessing(true);
      setSpeechStatus('');
      try {
        const { entry } = await askAssistant(q, shop, method);
        shop.setShop({ history: [entry, ...shop.history] });
        setActiveChat(0);
        // Voice reply: spoken answers in online and offline mode alike.
        // Voice commands always get a spoken answer when voice replies are
        // on; typed commands too, so the shopkeeper can keep hands free.
        if (readVoiceSettings().enabled && entry.a) {
          setSpeechStatus('Speaking answer…');
          const route = await speakAnswer(entry.a).catch(() => 'off' as const);
          setSpeechStatus(
            route === 'online'
              ? 'Voice reply: online AI voice'
              : route === 'offline'
                ? 'Voice reply: offline device voice'
                : '',
          );
        }
      } finally {
        setProcessing(false);
      }
    },
    [shop],
  );

  const handleStatus = useCallback((message: string) => {
    setSpeechStatus(message);
    if (
      !message ||
      message.startsWith('Voice input is unavailable') ||
      message.startsWith('Microphone access') ||
      message.startsWith("I didn't catch that") ||
      message.startsWith('No speech detected')
    ) {
      setListening(false);
    }
  }, []);

  /** Browser Web Speech fallback (voice.ts) with a note explaining why. */
  const startWebSpeech = useCallback(
    (note: string) => {
      setListening(true);
      startListening({
        onStatus: (message) => {
          // Keep the fallback note visible while listening.
          if (message.startsWith('Listening')) {
            setSpeechStatus(`${note} Listening… It stops automatically as soon as you pause (or tap the microphone to stop).`);
          } else {
            handleStatus(message);
          }
        },
        onResult: (transcript) => {
          setListening(false);
          setSpeechStatus('');
          void ask(transcript, 'voice');
        },
      });
    },
    [ask, handleStatus],
  );

  /**
   * Map a transcription failure to a status message. Server-side problems
   * (key not configured, not signed in, network, server error) fall back to
   * browser Web Speech; rate limit / too large / unsupported format are
   * terminal messages — the browser mic would not fix them.
   */
  const handleTranscribeError = useCallback(
    (err: unknown) => {
      setListening(false);
      if (err instanceof ApiError) {
        switch (err.code) {
          case 'RATE_LIMITED':
            setSpeechStatus(
              'Voice transcription is busy right now (rate limit). Try again in a moment or type below.',
            );
            return;
          case 'FILE_TOO_LARGE':
            setSpeechStatus(
              'That recording is over the 25 MB limit. Record a shorter clip or upload a smaller file.',
            );
            return;
          case 'UNSUPPORTED_AUDIO_FORMAT':
            setSpeechStatus(
              'That audio format is not supported. Use flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav or webm.',
            );
            return;
          case 'EMPTY_AUDIO':
            setSpeechStatus('The recording is empty. Try again or type below.');
            return;
          case 'VOICE_NOT_CONFIGURED':
          case 'VOICE_CONFIG_ERROR':
            startWebSpeech('Server voice transcription is not set up — using browser voice input.');
            return;
          case 'UNAUTHENTICATED':
            startWebSpeech('You are not signed in — using browser voice input.');
            return;
          default:
            // NETWORK_ERROR, TRANSCRIPTION_FAILED, HTTP_ERROR, ...
            startWebSpeech('Could not reach the voice service — using browser voice input.');
            return;
        }
      }
      startWebSpeech('Voice transcription failed — using browser voice input.');
    },
    [startWebSpeech],
  );

  /** Transcribe recorded/uploaded audio, then ask with the transcript. */
  const transcribeAndAsk = useCallback(
    async (blob: Blob, filename?: string) => {
      setSpeechStatus('Transcribing…');
      try {
        const result = await transcribeAudio(blob, groqLanguage(), filename);
        const text = result.text.trim();
        if (!text) {
          setSpeechStatus(result.note ?? 'No speech detected. Try again or type below.');
          return;
        }
        setSpeechStatus('');
        await ask(text, 'voice');
      } catch (err) {
        handleTranscribeError(err);
      }
    },
    [ask, handleTranscribeError],
  );

  const toggleListen = useCallback(() => {
    // A Groq recording is in progress — stop it; onResult transcribes it.
    if (isRecording()) {
      stopRecording();
      return;
    }
    // Browser voice input is in progress — stop it.
    if (isListening()) {
      stopListening();
      setListening(false);
      setSpeechStatus('');
      return;
    }
    setListening(true);
    // Groq Whisper first (server-side, whisper-large-v3-turbo); browser
    // Web Speech is the fallback when the server route is unavailable.
    startRecording({
      onStatus: (message) => {
        setSpeechStatus(message);
        if (
          message.startsWith('Microphone access') ||
          message.startsWith('Voice recording is unavailable') ||
          message.startsWith('No microphone')
        ) {
          setListening(false);
        }
      },
      onResult: (blob) => {
        setListening(false);
        void transcribeAndAsk(blob);
      },
      onError: (err) => {
        setListening(false);
        if (err.code === 'mic-denied' || err.code === 'no-mic') {
          setSpeechStatus(err.message);
          return;
        }
        startWebSpeech('Voice recording is unavailable — using browser voice input.');
      },
    });
  }, [startWebSpeech, transcribeAndAsk]);

  /** Transcribe a user-chosen audio file, then ask with the transcript. */
  const handleFileUpload = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = ''; // allow choosing the same file again
      if (!file) return;
      setSpeechStatus(`Transcribing ${file.name}…`);
      try {
        const result = await transcribeFile(file, groqLanguage());
        const text = result.text.trim();
        if (!text) {
          setSpeechStatus(result.note ?? 'No speech detected in that file. Try another file or type below.');
          return;
        }
        setSpeechStatus('');
        await ask(text, 'voice');
      } catch (err) {
        handleTranscribeError(err);
      }
    },
    [ask, handleTranscribeError],
  );

  // The layout's voice orb fires 'tajir:listen' when clicked on this page.
  useEffect(() => {
    const onListen = () => toggleListen();
    window.addEventListener('tajir:listen', onListen);
    return () => {
      window.removeEventListener('tajir:listen', onListen);
      stopListening();
      cancelRecording();
    };
  }, [toggleListen]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [activeChat, shop.history.length]);

  const combined = [...shop.history, ...DEMO_ASSISTANT_STARTERS.map((q) => ({ q, a: '', action: 'ask', label: '', val: q, method: 'text' as const }))];
  const activeEntry = activeChat >= 0 ? combined[activeChat] ?? null : null;

  const low = shop.lowStock();
  const openOrders = shop.orders.filter((o) => o.status !== 'Received');
  const pending = shop.sales.filter((s) => s.status === 'Pending');
  const pendingTotal = pending.reduce((a, s) => a + s.total, 0);

  const runAction = (action: string, label: string, val: string | number) => {
    setHistoryOpen(false);
    switch (action) {
      case 'go':
        navigate(`/${val}`);
        break;
      case 'stock-adjust':
        navigate(`/inventory?adjust=${val}`);
        break;
      case 'order-new':
        navigate(`/purchases?order=${val}`);
        break;
      case 'contact-view':
        navigate(`/contacts?view=${val}`);
        break;
      case 'unpaid':
        navigate('/sales');
        notify('Showing sales history — filter by Pending to see unpaid invoices.');
        break;
      case 'report-ai':
        navigate(`/analytics?days=${val}`);
        break;
      case 'ask':
        void ask(String(val));
        break;
      default:
        notify(label || 'Opening…');
        break;
    }
  };

  const submitQuestion = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    const q = input;
    setInput('');
    void ask(q, 'text');
  };

  const newChat = () => {
    stopSpeaking();
    stopListening();
    cancelRecording();
    setListening(false);
    setSpeechStatus('');
    setActiveChat(-1);
    inputRef.current?.focus();
  };

  const historyButton = (entry: (typeof combined)[number], index: number) => {
    const isStarter = entry.a === '';
    const isCurrent = index === activeChat;
    return (
      <button
        key={`${entry.q}-${index}`}
        type="button"
        className={`menu-item${isCurrent ? ' current' : ''}`}
        onClick={() => {
          if (isStarter) {
            setHistoryOpen(false);
            void ask(entry.q);
          } else {
            setActiveChat(index);
            setHistoryOpen(false);
          }
        }}
      >
        <Icon name={entry.method === 'voice' ? 'Mic' : 'MessageSquareText'} size={17} />
        <span>{entry.q}</span>
      </button>
    );
  };

  return (
    <div>
      <div className="heading">
        <div>
          <h1>AI Assistant</h1>
          <p>Ask about sales, inventory, orders and invoices — by typing or with the microphone.</p>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn"
            aria-pressed={voiceReplies}
            onClick={() => {
              const next = !voiceReplies;
              setVoiceReplies(next);
              writeVoiceSettings({ ...readVoiceSettings(), enabled: next });
              if (!next) stopSpeaking();
              notify(next ? 'Voice replies on' : 'Voice replies off');
            }}
          >
            <Icon name={voiceReplies ? 'Volume2' : 'VolumeX'} size={17} /> Voice replies{' '}
            {voiceReplies ? 'on' : 'off'}
          </button>
          <button type="button" className="btn primary" onClick={newChat}>
            <Icon name="Plus" size={17} /> New chat
          </button>
        </div>
      </div>

      <div className="assistant-layout">
        <section className="panel conversation">
          {activeEntry && activeEntry.a ? (
            <div className="conversation-body" ref={bodyRef}>
              <div className="chat-prompt">
                <Avatar name={shop.store.owner} color="violet" />
                <div>
                  <b>You</b>
                  <p>{activeEntry.q}</p>
                </div>
              </div>
              <div className="chat-reply">
                <Chip icon="Sparkles" color="violet" size={19} />
                <div>
                  <b>Tajir AI</b>
                  <p>{activeEntry.a}</p>
                  {'intent' in activeEntry && activeEntry.intent ? (
                    <p className="note" style={{ marginTop: 8 }}>
                      <span className="pill mint">
                        {activeEntry.source === 'cloud' ? 'Cloud AI' : 'Local model'} ·{' '}
                        {activeEntry.intent.replace(/_/g, ' ')}
                        {typeof activeEntry.confidence === 'number'
                          ? ` · ${Math.round(activeEntry.confidence * 100)}%`
                          : ''}
                      </span>{' '}
                      {activeEntry.slots
                        ? Object.entries(activeEntry.slots)
                            .filter(([, v]) => v !== undefined)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(' · ')
                        : ''}
                      {activeEntry.needsConfirmation
                        ? ' · Confirmation required before saving'
                        : ''}
                    </p>
                  ) : null}
                  {activeEntry.action ? (
                    <button
                      type="button"
                      className="btn small"
                      style={{ marginTop: 12 }}
                      onClick={() => runAction(activeEntry.action, activeEntry.label, activeEntry.val)}
                    >
                      {activeEntry.label}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="ai-intro">
              <button
                type="button"
                className="sound-mark"
                aria-label="Start voice input"
                onClick={toggleListen}
                title="Start voice input"
              >
                <Halo />
              </button>
              <h2>Ask Tajir AI</h2>
              <p>Speak or type a question.</p>
              <div className="suggestions">
                {DEMO_ASSISTANT_SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="btn" onClick={() => void ask(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="chat-footer">
            <div id="speech-status" aria-live="polite">
              {processing ? 'Thinking…' : speechStatus}
            </div>
            <form className="chat-input" onSubmit={submitQuestion}>
              <button
                type="button"
                className={`mic${listening ? ' listening' : ''}`}
                aria-label="Start voice input"
                onClick={toggleListen}
              >
                <Icon name="Mic" size={19} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".flac,.mp3,.mp4,.mpeg,.mpga,.m4a,.ogg,.wav,.webm"
                style={{ display: 'none' }}
                aria-label="Upload audio"
                onChange={handleFileUpload}
              />
              <button
                type="button"
                className="mic"
                aria-label="Upload audio"
                title="Upload audio"
                onClick={() => fileInputRef.current?.click()}
                disabled={processing || listening}
              >
                <Icon name="Upload" size={19} />
              </button>
              <input
                ref={inputRef}
                name="q"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about sales, inventory, orders..."
                required
                maxLength={240}
                autoComplete="off"
                aria-label="Ask Tajir AI"
              />
              <button type="submit" className="send" aria-label="Send question" disabled={processing}>
                <Icon name="SendHorizontal" size={19} />
              </button>
            </form>
            <small>
              {shop.signedIn
                ? shop.dataError
                  ? 'Could not load your live data — the assistant cannot answer from your store right now.'
                  : shop.refreshing
                    ? 'Loading your live data…'
                    : 'Live data — answers come from your store.'
                : shop.live
                  ? 'Live backend connected — some answers still use demo figures.'
                  : 'Based on demo data'}
            </small>
          </div>
        </section>

        <div className="ai-side">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Suggested actions</h2>
              </div>
            </div>
            <div className="suggested-actions">
              <button type="button" onClick={() => navigate('/inventory?filter=Alerts')}>
                <Chip icon="TriangleAlert" color="gold" size={19} />
                <span>
                  <b>Stock alerts</b>
                  <small>
                    {low.length} {low.length === 1 ? 'product needs' : 'products need'} restocking
                  </small>
                </span>
                <Icon name="ChevronRight" size={18} />
              </button>
              <button type="button" onClick={() => navigate('/purchases')}>
                <Chip icon="PackageCheck" color="violet" size={19} />
                <span>
                  <b>Incoming stock</b>
                  <small>
                    {openOrders.length} open {openOrders.length === 1 ? 'order' : 'orders'}
                  </small>
                </span>
                <Icon name="ChevronRight" size={18} />
              </button>
              <button type="button" onClick={() => navigate('/sales')}>
                <Chip icon="ReceiptText" color="mint" size={19} />
                <span>
                  <b>Unpaid invoices</b>
                  <small>
                    {money(pendingTotal, shop.store.currency)} due across {pending.length}{' '}
                    {pending.length === 1 ? 'invoice' : 'invoices'}
                  </small>
                </span>
                <Icon name="ChevronRight" size={18} />
              </button>
            </div>
          </section>

          <section className="panel command-panel">
            <div className="panel-head">
              <div>
                <h2>Command history</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="All commands" title="All commands" onClick={() => setHistoryOpen(true)}>
                <Icon name="History" size={18} />
              </button>
            </div>
            <div className="command-list">
              {combined.slice(0, 5).map((entry, i) => historyButton(entry, i))}
              {combined.length === 0 ? <p className="note">No commands yet — ask a question to start.</p> : null}
            </div>
            <p className="note" style={{ padding: '0 20px 14px' }}>
              {num(shop.history.length)} {shop.history.length === 1 ? 'command' : 'commands'} this session ·{' '}
              {num(DEMO_ASSISTANT_STARTERS.length)} starters
            </p>
          </section>
        </div>
      </div>

      <Modal open={historyOpen} title="Command history" icon="History" onClose={() => setHistoryOpen(false)}>
        <div className="command-list">
          {combined.map((entry, i) => historyButton(entry, i))}
          {combined.length === 0 ? <p className="note">No commands yet.</p> : null}
        </div>
      </Modal>
    </div>
  );
}

export default AssistantPage;
