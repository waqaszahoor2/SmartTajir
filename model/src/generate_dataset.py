"""Generate SMART TAJIR command dataset (English / Roman Urdu / Urdu script).

Template-based seed dataset for model v0. Each example: text, intent, lang, slots.
Real shopkeeper commands collected later get appended in the same format.
"""
import json, random, pathlib

random.seed(42)
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "commands.jsonl"

PRODUCTS = ["chawal", "cheeni", "aata", "daal", "ghee", "chai patti", "doodh",
            "anday", "sabun", "shampoo", "namak", "mirch", "haldi", "oil",
            "biscuit", "cold drink", "rice", "sugar", "flour", "tea", "milk",
            "eggs", "soap", "چاول", "چینی", "آٹا", "دال", "گھی", "چائے", "دودھ"]
CUSTOMERS = ["Ali", "Ahmed", "Bilal", "Usman", "Hassan", "Fatima", "Ayesha",
             "Imran", "Shahid", "Naveed", "علی", "احمد", "بلال"]
SUPPLIERS = ["Khan Traders", "Punjab Supply", "City Wholesale", "Al-Noor Traders"]
QTY = ["1", "2", "3", "5", "10", "20", "50", "aik", "do", "teen", "paanch", "das"]
UNITS = ["kilo", "kg", "packet", "bori", "darjan", "liter", "piece", "کلو", "پیکٹ"]
PERIODS = ["aaj", "kal", "pichlay haftay", "is haftay", "is mahinay", "pichlay mahinay",
           "today", "yesterday", "this week", "last week", "this month",
           "آج", "کل", "اس ہفتے", "اس مہینے"]
AMOUNTS = ["100", "500", "1000", "2500", "5000", "10000"]

# intent -> list of (lang, template) ; {p}=product {c}=customer {s}=supplier
# {q}=qty {u}=unit {t}=period {a}=amount
T = {
 "sales_today": [
  ("en","how much sale today"),("en","today's sales"),("en","show me today's sale"),
  ("en","what is today's total sale"),("en","sale report for today"),
  ("roman","aaj ki sale batao"),("roman","aaj kitni sale hui"),("roman","aaj ki bikri batao"),("roman","aj kitni bikri ho gayi"),("roman","aaj ka total sale bata do"),
  ("roman","aj ki sale kitni hai"),("roman","aaj ka sale total dikhao"),
  ("ur","آج کی سیل بتاؤ"),("ur","آج کتنی سیل ہوئی"),("ur","آج کی بکری بتاؤ")],
 "sales_period": [
  ("en","sales {t}"),("en","show sales of {t}"),("en","how much did we sell {t}"),
  ("roman","{t} ki sale batao"),("roman","{t} kitni sale hui"),("roman","{t} ki bikri dikhao"),
  ("ur","{t} کی سیل بتاؤ"),("ur","{t} کتنی سیل ہوئی")],
 "profit": [
  ("en","how much profit {t}"),("en","show profit {t}"),("en","what is the profit"),
  ("roman","{t} munafa kitna hai"),("roman","munafa batao"),("roman","{t} ka profit dikhao"),
  ("roman","kitna munafa hua {t}"),
  ("ur","منافع کتنا ہے"),("ur","{t} کا منافع بتاؤ")],
 "product_price": [
  ("en","price of {p}"),("en","what is the rate of {p}"),("en","{p} price"),
  ("roman","{p} ka rate batao"),("roman","{p} kitnay ka hai"),("roman","{p} ki qeemat batao"),
  ("roman","{p} ka rate kya hai"),
  ("ur","{p} کا ریٹ بتاؤ"),("ur","{p} کا بھاؤ بتاؤ"),("ur","{p} کا بھاؤ کیا ہے"),("ur","{p} کتنے کا ہے")],
 "product_stock": [
  ("en","stock of {p}"),("en","how much {p} in stock"),("en","{p} available quantity"),
  ("roman","{p} ka stock batao"),("roman","{p} kitna bacha hai"),("roman","{p} stock mein kitna hai"),
  ("ur","{p} کا اسٹاک بتاؤ"),("ur","{p} کتنا بچا ہے")],
 "low_stock": [
  ("en","show low stock items"),("en","which products are low in stock"),("en","low stock alerts"),
  ("roman","kam stock dikhao"),("roman","kon si cheezain khatam honay wali hain"),
  ("roman","low stock wali items batao"),
  ("ur","کم اسٹاک دکھاؤ"),("ur","کون سی چیزیں ختم ہونے والی ہیں")],
 "create_sale": [
  ("en","sell {q} {u} {p}"),("en","add {q} {u} {p} to bill"),("en","bill {q} {u} {p} for {c}"),
  ("roman","{q} {u} {p} bech do"),("roman","{c} ko {q} {u} {p} do"),
  ("roman","{q} {u} {p} bill mein dalo"),("roman","{p} {q} {u} sale karo"),
  ("ur","{q} {u} {p} بیچ دو"),("ur","{c} کو {q} {u} {p} دو")],
 "credit_check": [
  ("en","how much credit is pending"),("en","total udhaar"),("en","show pending credit"),
  ("roman","kitna udhar hai"),("roman","total udhaar batao"),("roman","kitna udhar baki hai"),
  ("ur","کتنا ادھار ہے"),("ur","کل ادھار بتاؤ")],
 "add_credit": [
  ("en","add {a} rupees credit for {c}"),("en","{c} took {q} {u} {p} on credit"),
  ("roman","{c} ko {q} {u} {p} udhaar par do"),("roman","{c} ke naam {a} udhar likho"),
  ("roman","{c} ko udhar day do {q} {u} {p}"),
  ("ur","{c} کو {q} {u} {p} ادھار پر دو"),("ur","{c} کے نام {a} ادھار لکھو")],
 "customer_balance": [
  ("en","balance of {c}"),("en","how much does {c} owe"),("en","{c} account details"),
  ("roman","{c} ka hisaab batao"),("roman","{c} ke kitnay paisay baki hain"),
  ("roman","{c} ka balance dikhao"),
  ("ur","{c} کا حساب بتاؤ"),("ur","{c} کے کتنے پیسے باقی ہیں")],
 "purchase_order": [
  ("en","order {q} {u} {p} from {s}"),("en","create purchase order for {p}"),
  ("roman","{s} se {q} {u} {p} mangwao"),("roman","{p} ka order banao {q} {u}"),
  ("ur","{s} سے {q} {u} {p} منگواؤ")],
 "supplier_list": [
  ("en","show suppliers"),("en","supplier list"),("en","who are our suppliers"),
  ("roman","supplier dikhao"),("roman","suppliers ki list batao"),
  ("ur","سپلائر دکھاؤ")],
 "add_expense": [
  ("en","add expense {a} rupees"),("en","record expense of {a}"),
  ("roman","{a} rupay kharcha likho"),("roman","kharcha add karo {a}"),
  ("roman","{a} ka kharcha dalo"),
  ("ur","{a} روپے خرچہ لکھو")],
 "expense_report": [
  ("en","expenses {t}"),("en","show expense report"),("en","how much expense {t}"),
  ("roman","{t} ka kharcha batao"),("roman","{t} kharcha kitna hua"),("roman","kharcha kitna hua {t}"),("roman","kharchay ki report dikhao"),
  ("ur","{t} کا خرچہ بتاؤ")],
 "generate_report": [
  ("en","generate report"),("en","monthly report banao"),("en","make sales report"),
  ("roman","report banao"),("roman","{t} ki report bana do"),("roman","report tayar karo"),
  ("ur","رپورٹ بناؤ"),("ur","{t} کی رپورٹ بنا دو")],
 "backup_now": [
  ("en","backup now"),("en","take backup"),("en","save backup to google drive"),
  ("roman","backup lo"),("roman","backup bana do"),("roman","data backup karo"),
  ("ur","بیک اپ لو"),("ur","بیک اپ بنا دو")],
 "backup_status": [
  ("en","backup status"),("en","when was last backup"),("en","is backup done"),
  ("roman","backup kab hua tha"),("roman","last backup batao"),("roman","backup ho gaya hai"),
  ("ur","بیک اپ کب ہوا تھا")],
 "market_rate": [
  ("en","mandi rate of {p}"),("en","market price of {p} today"),
  ("roman","{p} ka mandi rate batao"),("roman","aaj {p} ka mandi rate kya hai"),
  ("ur","{p} کا منڈی ریٹ بتاؤ")],
 "greeting": [
  ("en","hello"),("en","hi"),("en","good morning"),
  ("roman","assalam o alaikum"),("roman","salam"),("roman","kya haal hai"),
  ("ur","السلام علیکم"),("ur","سلام")],
 "help": [
  ("en","help"),("en","what can you do"),("en","show commands"),
  ("roman","madad karo"),("roman","tum kya kar saktay ho"),("roman","commands dikhao"),("roman","mujhe commands batao"),("roman","commands batao"),
  ("ur","مدد کرو"),("ur","تم کیا کر سکتے ہو")],
}

# --- Business keyword bank (minimum 100) + out-of-scope refusal training ---
# The assistant must ONLY run business commands. Non-business requests are
# trained as out_of_scope so the app can refuse them politely, offline,
# with no API key or cloud model involved.
BUSINESS_KEYWORDS = [
 "sale","bikri","revenue","aamdani","income","profit","munafa","faida","loss","nuqsan",
 "stock","inventory","godam","reserve","price","rate","qeemat","bhao","discount","offer",
 "bill","invoice","receipt","parchi","cash","naqad","card","payment","adaigi","balance",
 "udhar","udhaar","credit","khata","baqaya","baki","customer","grahak","supplier","vendor",
 "purchase","kharidari","order","mangwao","delivery","expense","kharcha","kharchay","rent","kiraya",
 "salary","tankhwah","bijli","bill payment","report","hisab","hisaab","ledger","account",
 "product","saman","item","cheez","quantity","miqdar","kilo","packet","bori","darjan",
 "liter","piece","dozen","wholesale","retail","mandi","market","backup","restore","data",
 "dashboard","summary","total","kul","aaj","kal","hafta","mahina","today","yesterday",
 "week","month","low stock","kam stock","khatam","expiry","expired","return","wapsi",
 "refund","exchange","tabdeeli","tax","gst","commission","margin","cost","lagat",
 "سیل","بکری","منافع","اسٹاک","ریٹ","قیمت","بھاؤ","ادھار","کھاتہ","بقایا",
 "خرچہ","رپورٹ","حساب","گودام","منڈی","بیک اپ","گاہک","سپلائر","آرڈر","بل",
]
assert len(BUSINESS_KEYWORDS) >= 100, len(BUSINESS_KEYWORDS)

T["out_of_scope"] = [
 ("en","what is the weather today"),("en","tell me a joke"),("en","play a song"),
 ("en","latest news"),("en","cricket score"),("en","who won the match"),
 ("en","write a poem"),("en","tell me a story"),("en","what time is it in london"),
 ("en","translate this sentence"),("en","who is the prime minister"),
 ("en","open youtube"),("en","play a movie"),("en","sing a song for me"),
 ("roman","aaj mausam kaisa hai"),("roman","koi joke sunao"),("roman","gana chalao"),
 ("roman","taaza khabrain batao"),("roman","cricket ka score batao"),
 ("roman","kahani sunao"),("roman","shayari sunao"),("roman","film lagao"),
 ("roman","youtube kholo"),("roman","match kon jeeta"),("roman","barish hogi kya"),
 ("ur","آج موسم کیسا ہے"),("ur","کوئی لطیفہ سناؤ"),("ur","گانا چلاؤ"),
 ("ur","تازہ خبریں بتاؤ"),("ur","کہانی سناؤ"),("ur","کرکٹ کا اسکور بتاؤ"),
]
# Extra business phrasings built on the keyword bank
T["sales_today"] += [("roman","aaj ki aamdani batao"),("roman","aj ka revenue kitna hai"),
 ("en","today revenue"),("roman","aaj kul sale kitni hui"),("ur","آج کی آمدنی بتاؤ")]
T["profit"] += [("roman","faida kitna hua"),("roman","nuqsan to nahi hua"),("en","net profit"),
 ("roman","margin kitna hai"),("ur","فائدہ کتنا ہوا")]
T["product_price"] += [("roman","{p} ka wholesale rate"),("roman","{p} par discount kitna hai"),
 ("en","retail price of {p}"),("roman","{p} kis bhao mil raha hai")]
T["product_stock"] += [("roman","godam mein {p} kitna hai"),("roman","reserve mein {p} batao"),
 ("en","inventory of {p}"),("roman","{p} ki miqdar batao")]
T["low_stock"] += [("roman","expiry wali cheezain dikhao"),("en","expiring items"),
 ("roman","stock khatam honay wala hai kya")]
T["create_sale"] += [("roman","parchi bana do {q} {u} {p}"),("en","make invoice for {p}"),
 ("roman","cash bill karo {p}"),("roman","{p} return kar do"),("en","refund {p}")]
T["credit_check"] += [("roman","khata kitna chal raha hai"),("en","receivables total"),
 ("roman","baqaya total batao"),("ur","کھاتہ کتنا ہے")]
T["customer_balance"] += [("roman","{c} ka khata dikhao"),("en","ledger of {c}"),
 ("roman","{c} ne payment ki hai kya")]
T["add_expense"] += [("roman","kiraya {a} likho"),("roman","bijli ka bill {a} add karo"),
 ("roman","tankhwah {a} expense dalo"),("en","add rent expense {a}")]
T["expense_report"] += [("roman","kul kharcha batao"),("en","total expenses"),
 ("roman","salary aur kiraya kitna gaya")]
T["generate_report"] += [("roman","hisab kitab ki report"),("en","profit and loss report"),
 ("roman","dashboard summary dikhao"),("roman","kul hisaab batao")]
T["purchase_order"] += [("roman","wholesale se {p} mangwao"),("en","reorder {p}"),
 ("roman","{p} ki delivery kab ayegi")]
T["market_rate"] += [("roman","mandi mein {p} ka bhao"),("en","wholesale market rate {p}")]

def fill(tpl):
    slots = {}
    vals = {"p": random.choice(PRODUCTS), "c": random.choice(CUSTOMERS),
            "s": random.choice(SUPPLIERS), "q": random.choice(QTY),
            "u": random.choice(UNITS), "t": random.choice(PERIODS),
            "a": random.choice(AMOUNTS)}
    names = {"p":"product","c":"customer","s":"supplier","q":"quantity",
             "u":"unit","t":"period","a":"amount"}
    text = tpl
    for k, v in vals.items():
        if "{"+k+"}" in text:
            text = text.replace("{"+k+"}", v)
            slots[names[k]] = v
    return text, slots

PREFIX = {"en": ["", "please ", "hey ", "can you "],
          "roman": ["", "bhai ", "zara ", "please ", "acha "],
          "ur": ["", "براہ کرم "]}
SUFFIX = {"en": ["", " please", " now"],
          "roman": ["", " zara", " bhai", " please", " jaldi"],
          "ur": ["", " ذرا"]}

def main(per_intent=400):
    rows = []
    for intent, templates in T.items():
        seen = set()
        attempts = 0
        while len(seen) < per_intent and attempts < per_intent * 60:
            attempts += 1
            lang, tpl = random.choice(templates)
            text, slots = fill(tpl)
            text = random.choice(PREFIX[lang]) + text + random.choice(SUFFIX[lang])
            if text in seen:
                continue
            seen.add(text)
            rows.append({"text": text, "intent": intent, "lang": lang, "slots": slots})
    random.shuffle(rows)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    from collections import Counter
    print("total", len(rows))
    print("by intent", dict(Counter(r["intent"] for r in rows)))
    print("by lang", dict(Counter(r["lang"] for r in rows)))
    print("wrote", OUT)

if __name__ == "__main__":
    main()
