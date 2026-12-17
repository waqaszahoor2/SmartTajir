"""Train SMART TAJIR command model v0: multinomial Naive Bayes.

Word unigrams+bigrams and character 3-5 grams. Pure Python, no dependencies.
Exports compressed JSON weights + a JS-compatible model file, evaluates on a
held-out split and on hand-written unseen phrasings.
"""
import json, math, re, gzip, random, pathlib
from collections import Counter, defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
random.seed(7)

def features(text):
    t = text.lower().strip()
    words = re.findall(r"[^\s]+", t)
    feats = []
    for w in words:
        feats.append("w:" + w)
    for a, b in zip(words, words[1:]):
        feats.append("w:" + a + " " + b)
    padded = " " + t + " "
    for n in (3, 4, 5):
        for i in range(len(padded) - n + 1):
            feats.append("c:" + padded[i:i+n])
    return feats

def train(rows):
    intents = sorted({r["intent"] for r in rows})
    doc_count = Counter(r["intent"] for r in rows)
    feat_count = {i: Counter() for i in intents}
    total = Counter()
    vocab = set()
    for r in rows:
        for f in features(r["text"]):
            feat_count[r["intent"]][f] += 1
            total[r["intent"]] += 1
            vocab.add(f)
    V = len(vocab)
    model = {"intents": intents, "vocab_size": V,
             "log_prior": {}, "log_prob": {}, "default_log_prob": {}}
    N = len(rows)
    for i in intents:
        model["log_prior"][i] = math.log(doc_count[i] / N)
        denom = total[i] + V  # Laplace alpha=1
        model["default_log_prob"][i] = math.log(1 / denom)
        model["log_prob"][i] = {f: round(math.log((c + 1) / denom), 4)
                                for f, c in feat_count[i].items()}
    return model

def predict(model, text):
    feats = features(text)
    scores = {}
    for i in model["intents"]:
        s = model["log_prior"][i]
        lp = model["log_prob"][i]
        d = model["default_log_prob"][i]
        for f in feats:
            s += lp.get(f, d)
        scores[i] = s
    best = max(scores, key=scores.get)
    # softmax confidence
    m = max(scores.values())
    exps = {k: math.exp(v - m) for k, v in scores.items()}
    conf = exps[best] / sum(exps.values())
    return best, conf

UNSEEN = [
 ("aj kitni bikri ho gayi hai", "sales_today"),
 ("bhai aaj ka total sale bata do", "sales_today"),
 ("pichlay mahinay ki sales dikha do", "sales_period"),
 ("is month profit kitna bana", "profit"),
 ("cheeni kis rate par mil rahi hai", "product_price"),
 ("aata kitna para hai godam mein", "product_stock"),
 ("khatam honay wali cheezain batao", "low_stock"),
 ("do kilo ghee bill kar do", "create_sale"),
 ("total kitna udhar chal raha hai", "credit_check"),
 ("Bilal ko paanch kilo chawal udhar de do", "add_credit"),
 ("Usman ke paisay kitnay reh gaye", "customer_balance"),
 ("supplier se cheeni mangwani hai", "purchase_order"),
 ("hamaray suppliers kon kon hain", "supplier_list"),
 ("bijli ka bill 5000 kharchay mein likho", "add_expense"),
 ("is haftay kharcha kitna hua", "expense_report"),
 ("mahinay ki report tayar kar do", "generate_report"),
 ("data ka backup le lo", "backup_now"),
 ("aakhri backup kab liya tha", "backup_status"),
 ("mandi mein chawal ka bhao kya hai", "market_rate"),
 ("salam bhai", "greeting"),
 ("mujhe commands batao", "help"),
 ("آج کی بکری کتنی ہے", "sales_today"),
 ("چینی کا بھاؤ بتاؤ", "product_price"),
 ("کتنا ادھار باقی ہے", "credit_check"),
]

def main():
    rows = [json.loads(l) for l in (ROOT/"data"/"commands.jsonl").read_text(encoding="utf-8").splitlines()]
    random.shuffle(rows)
    split = int(len(rows) * 0.85)
    train_rows, test_rows = rows[:split], rows[split:]
    model = train(train_rows)
    correct = sum(1 for r in test_rows if predict(model, r["text"])[0] == r["intent"])
    acc = correct / len(test_rows)
    # retrain on all data for shipped model
    full = train(rows)
    unseen_results = []
    u_correct = 0
    for text, expected in UNSEEN:
        pred, conf = predict(full, text)
        ok = pred == expected
        u_correct += ok
        unseen_results.append({"text": text, "expected": expected,
                               "predicted": pred, "confidence": round(conf, 3), "ok": ok})
    out_json = ROOT/"model"/"model-v0.json"
    out_gz = ROOT/"model"/"model-v0.json.gz"
    payload = json.dumps(full, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out_json.write_bytes(payload)
    out_gz.write_bytes(gzip.compress(payload, compresslevel=9))
    report = {
        "dataset_examples": len(rows),
        "intents": full["intents"],
        "vocab_features": full["vocab_size"],
        "held_out_examples": len(test_rows),
        "held_out_accuracy_synthetic": round(acc, 4),
        "unseen_phrasings": len(UNSEEN),
        "unseen_correct": u_correct,
        "unseen_accuracy": round(u_correct/len(UNSEEN), 4),
        "model_json_bytes": len(payload),
        "model_gz_bytes": out_gz.stat().st_size,
        "unseen_results": unseen_results,
    }
    (ROOT/"reports"/"model-v0-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "unseen_results"},
                     ensure_ascii=False, indent=2))
    for r in unseen_results:
        if not r["ok"]:
            print("MISS:", r)

if __name__ == "__main__":
    main()
