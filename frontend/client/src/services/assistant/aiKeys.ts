// AI provider keys + free-tier router (Settings → AI Keys).
//
// Free fallback only: the local model handles most commands offline. Cloud
// is used when local confidence is low AND internet is available. Only the
// command text is sent — never customer lists, prices or sales history.
//
// Keys are stored in this browser's localStorage (per-device) for the local
// build and masked in the UI. They must never be committed to the repo or
// shipped in frontend code. Hard daily caps stop calls before free limits
// are crossed, so usage can never turn into a paid bill from this app.

export type AiProviderId = 'gemini' | 'groq' | 'zai';

export interface AiProviderConfig {
  id: AiProviderId;
  name: string;
  role: string;
  model: string;
  dailyCap: number;
  keyHint: string;
}

export const AI_PROVIDERS: AiProviderConfig[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    role: 'Main cloud fallback (Flash-Lite)',
    model: 'gemini-3.5-flash-lite',
    dailyCap: 450,
    keyHint: 'AIza…',
  },
  {
    id: 'groq',
    name: 'Groq',
    role: 'Voice + fast reasoning fallback',
    model: 'llama-3.3-70b-versatile',
    dailyCap: 90,
    keyHint: 'gsk_…',
  },
  {
    id: 'zai',
    name: 'Z.AI GLM Flash',
    role: 'Backup fallback (free Flash model)',
    model: 'glm-4.7-flash',
    dailyCap: 200,
    keyHint: '…',
  },
];

interface ProviderState {
  key: string;
  enabled: boolean;
  model: string;
  usageDate: string;
  usageCount: number;
}

type AiKeysState = Record<AiProviderId, ProviderState>;

const STORAGE_KEY = 'smart-tajir.ai-keys.v1';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaults(): AiKeysState {
  const out = {} as AiKeysState;
  for (const p of AI_PROVIDERS) {
    out[p.id] = { key: '', enabled: true, model: p.model, usageDate: today(), usageCount: 0 };
  }
  return out;
}

export function readAiKeys(): AiKeysState {
  const base = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiKeysState>;
      for (const p of AI_PROVIDERS) {
        if (parsed[p.id]) base[p.id] = { ...base[p.id], ...parsed[p.id] };
        if (base[p.id].usageDate !== today()) {
          base[p.id].usageDate = today();
          base[p.id].usageCount = 0;
        }
      }
    }
  } catch {
    /* storage unavailable */
  }
  return base;
}

export function writeAiKeys(state: AiKeysState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

export function maskKey(key: string): string {
  if (!key) return 'Not set';
  if (key.length <= 8) return '••••';
  return key.slice(0, 4) + '••••' + key.slice(-4);
}

function recordUse(id: AiProviderId): void {
  const state = readAiKeys();
  state[id].usageCount += 1;
  writeAiKeys(state);
}

export function providerReady(id: AiProviderId): boolean {
  const cfg = AI_PROVIDERS.find((p) => p.id === id);
  const st = readAiKeys()[id];
  return Boolean(cfg && st.enabled && st.key.trim() && st.usageCount < cfg.dailyCap);
}

async function callProvider(id: AiProviderId, prompt: string): Promise<string> {
  const st = readAiKeys()[id];
  const key = st.key.trim();
  if (!key) throw new Error('API key not set');
  let res: Response;
  if (id === 'gemini') {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(st.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      },
    );
  } else if (id === 'groq') {
    res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: st.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      }),
    });
  } else {
    res = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: st.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      }),
    });
  }
  recordUse(id);
  if (!res.ok) throw new Error(`${id} returned ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  if (id === 'gemini') {
    const candidates = data.candidates as
      | { content?: { parts?: { text?: string }[] } }[]
      | undefined;
    return candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  }
  const choices = data.choices as { message?: { content?: string } }[] | undefined;
  return choices?.[0]?.message?.content ?? '';
}

export async function testProvider(id: AiProviderId): Promise<string> {
  const text = await callProvider(id, 'Reply with exactly: OK');
  return text.trim().slice(0, 40) || 'Connected';
}

const INTENTS = [
  'sales_today', 'sales_period', 'profit', 'product_price', 'product_stock',
  'low_stock', 'create_sale', 'credit_check', 'add_credit', 'customer_balance',
  'purchase_order', 'supplier_list', 'add_expense', 'expense_report',
  'generate_report', 'backup_now', 'backup_status', 'market_rate', 'greeting', 'help',
];

/** Cloud fallback classification. Sends only the command text. */
export async function classifyWithCloud(
  command: string,
): Promise<{ intent: string; provider: AiProviderId } | null> {
  const prompt =
    'Classify this retail shop command (English, Urdu or Roman Urdu) into exactly one intent ' +
    `from this list: ${INTENTS.join(', ')}. Reply with only the intent name, nothing else.\n` +
    `Command: ${command}`;
  for (const p of AI_PROVIDERS) {
    if (!providerReady(p.id)) continue;
    try {
      const text = (await callProvider(p.id, prompt)).trim().toLowerCase();
      const intent = INTENTS.find((i) => text.includes(i));
      if (intent) return { intent, provider: p.id };
    } catch {
      /* try next provider */
    }
  }
  return null;
}
