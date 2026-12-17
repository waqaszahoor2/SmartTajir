// SMART TAJIR local command model v0 — trained Naive Bayes (word + char
// n-grams) over English / Roman Urdu / Urdu shop commands. Weights ship as
// public/model-v0.json.gz (135 KB) and load lazily on first assistant use;
// inference is fully offline. The app/database performs the real action —
// this only understands the command (intent + slots + confidence).
// Model v1 (XLM-RoBERTa ONNX) will replace the weights behind this same API.

export interface CommandModel {
  intents: string[];
  vocab_size: number;
  log_prior: Record<string, number>;
  log_prob: Record<string, Record<string, number>>;
  default_log_prob: Record<string, number>;
}

export interface CommandSlots {
  quantity?: number;
  unit?: string;
  period?: string;
  product?: string;
  customer?: string;
}

export interface Understanding {
  intent: string;
  confidence: number;
  slots: CommandSlots;
  needsConfirmation: boolean;
  source: 'local-model' | 'cloud' | 'rules';
}

let modelPromise: Promise<CommandModel | null> | null = null;

export function loadLocalModel(): Promise<CommandModel | null> {
  if (!modelPromise) {
    modelPromise = (async () => {
      try {
        const res = await fetch('/model-v0.json.gz');
        if (res.ok && res.body && typeof DecompressionStream !== 'undefined') {
          const text = await new Response(
            res.body.pipeThrough(new DecompressionStream('gzip')),
          ).text();
          return JSON.parse(text) as CommandModel;
        }
        throw new Error('gzip unavailable');
      } catch {
        try {
          const res = await fetch('/model-v0.json');
          if (res.ok) return (await res.json()) as CommandModel;
        } catch {
          /* model unavailable — rules fallback still works */
        }
        return null;
      }
    })();
  }
  return modelPromise;
}

function features(text: string): string[] {
  const t = text.toLowerCase().trim();
  const words = t.split(/\s+/).filter(Boolean);
  const feats: string[] = [];
  for (const w of words) feats.push('w:' + w);
  for (let i = 0; i + 1 < words.length; i++) feats.push('w:' + words[i] + ' ' + words[i + 1]);
  const padded = ' ' + t + ' ';
  for (const n of [3, 4, 5]) {
    for (let i = 0; i + n <= padded.length; i++) feats.push('c:' + padded.slice(i, i + n));
  }
  return feats;
}

export function predictIntent(
  model: CommandModel,
  text: string,
): { intent: string; confidence: number } {
  const feats = features(text);
  let best = model.intents[0];
  let bestScore = -Infinity;
  const scores: Record<string, number> = {};
  for (const intent of model.intents) {
    let s = model.log_prior[intent];
    const lp = model.log_prob[intent];
    const d = model.default_log_prob[intent];
    for (const f of feats) s += f in lp ? lp[f] : d;
    scores[intent] = s;
    if (s > bestScore) {
      bestScore = s;
      best = intent;
    }
  }
  let sum = 0;
  for (const v of Object.values(scores)) sum += Math.exp(v - bestScore);
  return { intent: best, confidence: 1 / sum };
}

const UNITS = ['kilo', 'kg', 'packet', 'bori', 'darjan', 'liter', 'piece', 'کلو', 'پیکٹ'];
const QTY_WORDS: Record<string, number> = {
  aik: 1, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, panch: 5, das: 10, bees: 20,
};
const PERIODS = [
  'pichlay haftay', 'pichlay mahinay', 'is haftay', 'is mahinay',
  'last week', 'this week', 'last month', 'this month', 'yesterday', 'today',
  'aaj', 'kal', 'آج', 'کل', 'اس ہفتے', 'اس مہینے',
];

export function extractSlots(
  text: string,
  shopLists: { products?: string[]; customers?: string[] } = {},
): CommandSlots {
  const t = ' ' + text.toLowerCase().trim() + ' ';
  const slots: CommandSlots = {};
  const num = t.match(/\d+(?:\.\d+)?/);
  if (num) slots.quantity = Number(num[0]);
  else {
    for (const [w, v] of Object.entries(QTY_WORDS)) {
      if (t.includes(' ' + w + ' ')) {
        slots.quantity = v;
        break;
      }
    }
  }
  for (const u of UNITS) {
    if (t.includes(' ' + u)) {
      slots.unit = u;
      break;
    }
  }
  for (const p of PERIODS) {
    if (t.includes(p)) {
      slots.period = p;
      break;
    }
  }
  const findIn = (list: string[] = []): string | undefined => {
    let hit: string | undefined;
    for (const name of list) {
      const n = name.toLowerCase();
      if (n && t.includes(n) && (!hit || n.length > hit.length)) hit = n;
    }
    return hit;
  };
  slots.product = findIn(shopLists.products);
  slots.customer = findIn(shopLists.customers);
  if (!slots.product) delete slots.product;
  if (!slots.customer) delete slots.customer;
  return slots;
}

const WRITE_INTENTS = ['create_sale', 'add_credit', 'add_expense', 'purchase_order'];

export async function understandLocally(
  text: string,
  shopLists: { products?: string[]; customers?: string[] } = {},
): Promise<Understanding | null> {
  const model = await loadLocalModel();
  if (!model) return null;
  const { intent, confidence } = predictIntent(model, text);
  return {
    intent,
    confidence,
    slots: extractSlots(text, shopLists),
    needsConfirmation: WRITE_INTENTS.includes(intent),
    source: 'local-model',
  };
}
