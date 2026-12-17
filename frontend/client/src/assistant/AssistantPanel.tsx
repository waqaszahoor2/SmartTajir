// SMART TAJIR assistant panel — self-contained, no existing code changed.
// Connect it by importing this one component anywhere in the frontend:
//
//   import { AssistantPanel } from './assistant/AssistantPanel';
//   // then render: <AssistantPanel onAnswer={(q) => yourAnswer(q)} />
//
// onAnswer receives the understood command and returns the answer text from
// the shop's real data. The local model only understands (intent + slots);
// it never invents prices, stock or balances. Voice replies speak online
// (Gemini/Groq keys) or offline (device voice).

import { useState } from 'react';
import { understandLocally } from './localModel';
import type { Understanding } from './localModel';
import { classifyWithCloud } from './aiKeys';
import { speakAnswer, stopSpeaking } from './tts';

export function AssistantPanel({
  onAnswer,
  products = [],
  customers = [],
}: {
  onAnswer: (command: string, understanding: Understanding | null) => string | Promise<string>;
  products?: string[];
  customers?: string[];
}) {
  const [input, setInput] = useState('');
  const [answer, setAnswer] = useState('');
  const [understanding, setUnderstanding] = useState<Understanding | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = async () => {
    const q = input.trim();
    if (!q || busy) return;
    setBusy(true);
    stopSpeaking();
    try {
      let u = await understandLocally(q, { products, customers }).catch(() => null);
      if ((!u || u.confidence < 0.6) && navigator.onLine) {
        const cloud = await classifyWithCloud(q).catch(() => null);
        if (cloud) {
          u = {
            intent: cloud.intent,
            confidence: u?.confidence ?? 0,
            slots: u?.slots ?? {},
            needsConfirmation: u?.needsConfirmation ?? false,
            source: 'cloud',
          };
        }
      }
      setUnderstanding(u);
      const text = await onAnswer(q, u);
      setAnswer(text);
      if (text) await speakAnswer(text).catch(() => 'off');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void ask();
          }}
          placeholder="Command likhein — e.g. aaj ki sale batao"
          style={{ flex: 1 }}
        />
        <button type="button" onClick={() => void ask()} disabled={busy}>
          {busy ? '…' : 'Ask'}
        </button>
      </div>
      {understanding ? (
        <p>
          {understanding.source === 'cloud' ? 'Cloud AI' : 'Local model'} ·{' '}
          {understanding.intent.replace(/_/g, ' ')} ·{' '}
          {Math.round(understanding.confidence * 100)}%
          {understanding.needsConfirmation ? ' · Confirmation required before saving' : ''}
        </p>
      ) : null}
      {answer ? <p>{answer}</p> : null}
    </div>
  );
}
