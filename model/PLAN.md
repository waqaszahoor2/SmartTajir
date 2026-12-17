# SMART TAJIR — Model Training, API Keys & Encrypted Google Drive Backup Plan

Created: 2026-12-17 (Asia/Karachi)
Status: Phase 1 DONE 2026-12-17 — dataset 5,897 examples (20 intents, EN/Roman Urdu/Urdu), model v0 trained + compressed to 135 KB (model/model-v0.json.gz), held-out synthetic accuracy 98.4%, unseen phrasings 23/24. JS runtime in src/localModel.js tested. Encrypted backup format tested end-to-end with Google Drive (AES-256-GCM test file uploaded to "SMART TAJIR Backups" folder, downloaded, checksum matched, decrypted; wrong password rejected). Phase 3+4 DONE 2026-12-17 evening: model v0 joined into React app (src/services/assistant/localModel.ts, weights in public/model-v0.json.gz, assistant shows Local model/Cloud AI intent + confidence + slots, write intents flagged confirmation-required) and Settings -> AI Keys tab added (Gemini/Groq/Z.AI masked keys, test connection, daily caps 450/90/200, usage counters, cloud classify fallback sends command text only). Typecheck + production build PASS; packaged as smart-tajir-react-v2.9.zip. Not yet deployed to Vercel production (awaiting owner go-ahead). Voice replies DONE 2026-12-17: assistant speaks answers online (Gemini TTS gemini-3.8-flash-lite-tts, Groq Orpheus English fallback) and offline (browser speechSynthesis device voices, Urdu voice when installed); Voice replies toggle on Assistant page + Settings AI Keys voice section (mode auto/online/offline, speed, test voice). No extra libraries needed. Packaged smart-tajir-react-v2.10.zip, build PASS. Real-device voice test still pending. Next: Phase 2 XLM-RoBERTa fine-tune on Kaggle + Phase 5 in-app Drive auto-backup wiring.

## Goal

One assistant that works **offline first, online when available**:

1. A trained command model on the device understands English, Urdu and Roman Urdu
   shop commands and converts them into structured actions (intent + slots).
2. Free cloud APIs (Gemini, Groq, Z.AI) are only a fallback when the local model
   is unsure and internet is available. Daily cost target: **Rs. 0**.
3. Shop data is backed up **automatically to Google Drive, encrypted** before
   upload, so Google only ever stores ciphertext.

## Architecture

```
Voice ──► speech-to-text (browser / Whisper / Groq) ──► text command
Text command ──► LOCAL MODEL (on device, offline)
                    │  intent + slots + confidence
                    ├─ confidence high ──► app action (database does the real work)
                    ├─ confidence low + online ──► cloud router (Gemini → Groq → Z.AI)
                    └─ confidence low + offline ──► ask user to clarify (never guess a sale)
Write actions (sale, udhaar, expense, purchase) ──► confirmation card ──► execute
Shop database ──► AES-256-GCM encryption ──► Google Drive (auto, scheduled)
```

Rules that never change:

- The model never invents prices, stock, sales or balances. Those always come
  from the database.
- API keys never go into frontend code, the GitHub repo, or chat. They live in
  the backend environment / encrypted local storage, masked in the UI.
- Backup encryption key comes from the owner's backup password. If the
  password is lost, the backup cannot be recovered — the app must say this
  clearly at setup.

## Phase 1 — Dataset + compressed local model v0 (STARTED 2026-12-17)

Why a small model first: it runs in the browser today, offline, in kilobytes,
and proves the full pipeline (dataset → train → compress → join project →
test) before spending GPU time on the big model.

- Intents (20): sales today, sales by period, profit, product price, product
  stock, low stock, create sale, credit/udhaar check, add credit, customer
  balance, purchase order, supplier list, add expense, expense report,
  generate report, backup now, backup status, market rate, greeting, help.
- Slots: product, quantity, unit, customer, supplier, date/period, amount,
  payment method.
- Languages: English, Roman Urdu, Urdu script — same intent in all three.
- Dataset: template-generated with product/customer/quantity/date variation,
  plus spelling variants (udhar/udhaar, batao/btou). Target 15,000–25,000
  examples for v1; v0 seed set generated now.
- Model v0: multinomial Naive Bayes over word + character n-grams, pure
  Python training, exported as compressed JSON (`model.json.gz`) with a small
  JavaScript runtime so it runs inside the existing React app offline.
- Honest limit: v0 accuracy on synthetic held-out data will look high; the
  real test is unseen phrasings and real shopkeeper commands, which we collect
  and add every week (active learning from corrections).

## Phase 2 — XLM-RoBERTa command model v1 (GPU fine-tune)

- Base: `FacebookAI/xlm-roberta-base` (~279M params, MIT, 100 languages
  including Urdu). Fine-tune for intent classification + slot extraction.
- Training: free Kaggle GPU (T4). No laptop upgrade needed.
- Export: ONNX + INT8 quantization → target **250–300 MB** on device,
  peak RAM target ≤ 1.5 GB so 4 GB RAM / 64 GB devices run it easily.
- Voice: pretrained Whisper (small/base) for offline speech-to-text;
  fine-tune later only if Urdu accuracy needs it.
- Promotion rule: v1 replaces v0 only if it beats v0 on the same unseen
  test set (accuracy, size, speed on a 4 GB device).

## Phase 3 — Join the model with the project

- New service layer in the React app: `src/services/assistant/` with
  `localModel.ts` (v0 runtime now, ONNX runtime later), `slots.ts`
  (quantity/unit/date parsing + fuzzy product/customer matching against real
  shop data), `router.ts` (local → cloud fallback), `actions.ts`
  (intent → existing app/database actions).
- Assistant screen shows: heard command, understood action, extracted details,
  confidence, and a confirmation card before any write action.
- Works fully offline for local commands; online only adds cloud fallback,
  sync, market rates and Drive backup.

## Phase 4 — API key sections (Settings → AI Keys)

- Three key cards: **Gemini** (main, Flash-Lite), **Groq** (voice + fast),
  **Z.AI GLM Flash** (backup). Each card: masked key field, Save, Test
  connection, today's usage vs daily cap, enable/disable toggle.
- Hard daily caps inside the app (e.g. Gemini 450, Groq 90 calls) so free
  limits are never crossed into paid usage. Billing stays OFF on all
  providers; no card added anywhere.
- Keys stored in backend environment variables for the deployed app; in the
  offline/local build, encrypted local storage with a clear warning that a
  browser-stored key is per-device.
- Privacy: only the command text goes to the cloud, never customer lists,
  prices database, or sales history.

## Phase 5 — Encrypted automatic Google Drive backup

- Connect: owner signs in with Google once (OAuth, Drive `appDataFolder`
  scope preferred so backups stay in a hidden app folder).
- Encryption before upload: AES-256-GCM; key derived from the owner's backup
  password with PBKDF2 (600k iterations) or Argon2id; random salt + IV per
  backup; SHA-256 checksum stored with the file metadata.
- File naming: `smart-tajir-backup-YYYYMMDD-HHMM.enc` (+ `.meta.json` with
  checksum, app version, record counts — no shop data in metadata).
- Automatic schedule: daily at a chosen time (default 11:00 PM PKT), plus
  "Backup now" button, plus backup on app close if data changed since the
  last backup. If offline, queue it and upload when internet returns.
- Retention: keep last 7 daily + 4 weekly backups; older ones auto-deleted
  from Drive.
- Restore: pick a backup → enter backup password → decrypt → verify checksum
  → preview record counts → confirm → restore. Wrong password = clear error,
  nothing overwritten.
- Backup screen shows: last backup time, size, status (success/queued/failed),
  next scheduled backup, and restore history.

## Phase 6 — Testing, security, release

- Command test set: 300+ unseen commands (100 per language) scored before
  every model release; write-action intents need ≥ 98% precision or they
  always ask for confirmation.
- Device test: 4 GB RAM phone — model load time, command latency, RAM peak.
- Backup test: encrypt → upload → download → decrypt → restore on a clean
  install; wrong-password and corrupted-file cases.
- Security check: no keys/secrets in repo or frontend bundle; Drive scope is
  minimum; backup files contain only ciphertext.
- Backup of the work itself: model, dataset and code pushed to the GitHub
  repo backup folder after each phase.

## What I need from the owner

1. Connect Google Drive (link given in chat) — needed for Phase 5 testing.
2. Create free API keys (Gemini, Groq, Z.AI) and paste them into the app's
   AI Keys section when it is ready — never in chat.
3. Choose a backup password (only the owner knows it; not shared in chat).
4. Real commands: whenever the assistant misunderstands, note the exact
   sentence — those become training data.
