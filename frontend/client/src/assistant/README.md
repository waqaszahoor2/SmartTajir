# SMART TAJIR Assistant merge (2026-12-17)

Added WITHOUT changing any existing code. Only new files:

- `src/assistant/localModel.ts` — trained local command model v0 runtime
  (English / Roman Urdu / Urdu intent + slots, fully offline).
- `src/assistant/aiKeys.ts` — Gemini / Groq / Z.AI free fallback router,
  masked per-device keys, hard daily caps (450 / 90 / 200).
- `src/assistant/tts.ts` — voice replies: online Gemini TTS (Groq Orpheus
  English fallback), offline device voices.
- `src/assistant/AssistantPanel.tsx` — ready component to connect.
- `public/model-v0.json.gz` (135 KB) + `public/model-v0.json` — compressed
  model weights, lazy-loaded.

## Connect (3 lines, in any page)

```tsx
import { AssistantPanel } from './assistant/AssistantPanel';
// render:
<AssistantPanel onAnswer={(command, understanding) => yourAnswerFromShopData(command)} />
```

The fully integrated version (Assistant page + Settings AI Keys tab +
voice replies toggle) is in the React v2.10 package; this folder is the
same engine as a drop-in module for this repo's frontend.

## Security rules kept

- No API key, password or secret in any file. Keys are entered by the owner
  in the app only, stored per-device, shown masked, never committed.
- Cloud calls send only the command/answer text — never customer lists,
  prices or sales history.
- Hard daily caps stop calls before free limits; keep provider billing OFF.
- Write intents (sale, credit, expense, purchase) are flagged
  confirmation-required; the model never invents figures — answers come
  from the shop database.
- No existing frontend/backend/nlp_engine file was modified by this merge.
