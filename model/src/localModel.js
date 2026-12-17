// SMART TAJIR local command model v0 runtime (browser + Node, no dependencies).
// Loads model-v0.json weights, predicts intent + confidence, extracts basic slots.
// The database/app performs the real action; this only understands the command.

export function features(text) {
  const t = String(text).toLowerCase().trim();
  const words = t.split(/\s+/).filter(Boolean);
  const feats = [];
  for (const w of words) feats.push("w:" + w);
  for (let i = 0; i + 1 < words.length; i++) feats.push("w:" + words[i] + " " + words[i + 1]);
  const padded = " " + t + " ";
  for (const n of [3, 4, 5]) {
    for (let i = 0; i + n <= padded.length; i++) feats.push("c:" + padded.slice(i, i + n));
  }
  return feats;
}

export function predictIntent(model, text) {
  const feats = features(text);
  const scores = {};
  for (const intent of model.intents) {
    let s = model.log_prior[intent];
    const lp = model.log_prob[intent];
    const d = model.default_log_prob[intent];
    for (const f of feats) s += (f in lp ? lp[f] : d);
    scores[intent] = s;
  }
  let best = null, bestScore = -Infinity;
  for (const [k, v] of Object.entries(scores)) if (v > bestScore) { best = k; bestScore = v; }
  let sum = 0;
  for (const v of Object.values(scores)) sum += Math.exp(v - bestScore);
  return { intent: best, confidence: 1 / sum };
}

const UNITS = ["kilo", "kg", "packet", "bori", "darjan", "liter", "piece", "کلو", "پیکٹ"];
const QTY_WORDS = { aik: 1, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, panch: 5, das: 10, bees: 20 };
const PERIODS = ["pichlay haftay", "pichlay mahinay", "is haftay", "is mahinay",
  "last week", "this week", "last month", "this month", "yesterday", "today",
  "aaj", "kal", "آج", "کل", "اس ہفتے", "اس مہینے"];

// products/customers: real shop lists passed in by the app for fuzzy matching.
export function extractSlots(text, { products = [], customers = [] } = {}) {
  const t = " " + String(text).toLowerCase().trim() + " ";
  const slots = {};
  const num = t.match(/\d+(?:\.\d+)?/);
  if (num) slots.quantity = Number(num[0]);
  else for (const [w, v] of Object.entries(QTY_WORDS)) {
    if (t.includes(" " + w + " ")) { slots.quantity = v; break; }
  }
  for (const u of UNITS) if (t.includes(" " + u + " ") || t.includes(" " + u)) { slots.unit = u; break; }
  for (const p of PERIODS) if (t.includes(p)) { slots.period = p; break; }
  const findIn = (list) => {
    let hit = null;
    for (const name of list) {
      const n = String(name).toLowerCase();
      if (n && t.includes(n) && (!hit || n.length > hit.length)) hit = n;
    }
    return hit;
  };
  const product = findIn(products);
  if (product) slots.product = product;
  const customer = findIn(customers);
  if (customer) slots.customer = customer;
  return slots;
}

export function understand(model, text, shopLists) {
  const { intent, confidence } = predictIntent(model, text);
  return { text, intent, confidence, slots: extractSlots(text, shopLists),
           needsConfirmation: ["create_sale", "add_credit", "add_expense", "purchase_order"].includes(intent),
           useCloudFallback: confidence < 0.6 };
}
