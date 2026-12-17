# SMART TAJIR — React v2

React + Vite + TypeScript conversion of the **dark-theme** single-file HTML
(`workspace/user/files/index.html`, 2,229 lines). Dark palette: base
`#070b17`, panel `#10182c`, cyan `#27def9` accent. This is **not** the v18
forest-green light theme.

Sources of truth: `../HTML_SPEC.md` (design, views, data model, voice) and
`../API_INVENTORY.md` (the real FastAPI backend — 65 routes, cookie-session
auth + CSRF, no suppliers/purchases API, no sale line items, no
notifications, no voice endpoint).

## Install / run / build

```bash
npm install
npm run dev      # Vite dev server on http://localhost:5173
npm run build    # tsc -b && vite build  -> dist/
npm run preview  # serve the production build
npm run typecheck
```

> **Build status (verified 2026-12-09):** `npx tsc -b` passes with 0 errors
> and `npm run build` succeeds (69 modules, dist ~812 kB total). All 11 page
> modules exist; see `../TEST_REPORT.md` for the full test report.

## How the API base URL works

`src/services/api.ts` uses `import.meta.env.VITE_API_BASE_URL ?? ""` +
`/api/v1`, with `credentials: 'include'` and an `X-CSRF-Token` header (read
from the `smart_tajir_csrf` cookie) on every mutation. Copy `.env.example`
to `.env.local` and set one of:

| Deployment | `VITE_API_BASE_URL` |
|---|---|
| Same-origin (recommended): frontend served by the backend itself from `GET /` | *(empty)* |
| Cloud backend on a separate origin, e.g. `https://tajir-com.vercel.app` | `https://tajir-com.vercel.app` |
| LAN shop server (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) | `http://192.168.1.10:8000` |

Two backend realities constrain this (see `API_INVENTORY.md` §4):

1. **CORS:** the backend's `CORS_ORIGINS` must list the frontend's exact
   origin (default is only `http://localhost:5173`).
2. **SameSite=Strict cookies:** both auth cookies are `SameSite=Strict`, so
   a cross-origin frontend will **not** receive the session cookie and every
   authenticated call 401s — even with correct CORS. Same-origin deployment
   avoids this entirely; a split deployment needs a backend cookie change
   (`SameSite=None; Secure`) and a real cross-origin login test first.

In dev, `vite.config.ts` proxies `/api` to `http://127.0.0.1:8000`, so the
default backend just works with an empty base URL.

## Demo mode

When the backend is unreachable, the app runs on the labelled **demo data**
in `src/data/demo.ts` — a verbatim port of the HTML's `seed()` (20 products,
14 contacts, 16 sales, 7 purchase orders, store City Mart / Main Branch,
Gulberg Lahore, PKR). Demo sign-in accepts any non-empty credentials,
is labelled **DEMO** in the topbar, and is stored in `sessionStorage` only.

The reporting constants (`DEMO_DATA_SETS`, category splits, loss ratios,
sparkline series) are **fictional** — they do not reconcile with the seed
sales ledger — and must be replaced by `reportsApi` (`GET
/api/v1/reports/sales*`, `/reports/products/top`, `/reports/inventory`)
before the dashboard/analytics are treated as real reports.

## Voice

Chrome-only **Web Speech API** input (`SpeechRecognition` /
`webkitSpeechRecognition`, `lang 'en-PK'`, non-continuous, one alternative),
exactly as in the HTML. **There is no spoken output (no TTS), no Groq, no
Whisper, no API key.** `src/services/voice.ts` mirrors the HTML's
`startListening()` lifecycle and `reply()` keyword branches over the demo
data, and `askAssistant()` tries `POST /api/v1/nlp/command` first (feature-
detected — it 404s on Vercel, where the NLP router is not deployed) and
falls back to the local reply.

## What the page workers must provide

Eleven files in `src/pages/`, each a **default-or-named export** matching
the import in `src/App.tsx` (named exports, as written there):

| File | Export | Route |
|---|---|---|
| `WelcomePage.tsx` | `WelcomePage` | `/welcome` (landing; no shell) |
| `DashboardPage.tsx` | `DashboardPage` | `/dashboard` |
| `PosPage.tsx` | `PosPage` | `/pos` |
| `SalesPage.tsx` | `SalesPage` | `/sales` |
| `InventoryPage.tsx` | `InventoryPage` | `/inventory` |
| `ProductsPage.tsx` | `ProductsPage` | `/products` |
| `PurchasesPage.tsx` | `PurchasesPage` | `/purchases` |
| `AnalyticsPage.tsx` | `AnalyticsPage` | `/analytics` |
| `ContactsPage.tsx` | `ContactsPage` | `/contacts` |
| `AssistantPage.tsx` | `AssistantPage` | `/assistant` |
| `SettingsPage.tsx` | `SettingsPage` | `/settings` |

Each page is rendered inside `<MainLayout>` (except `WelcomePage`) and can
use: `useShop()` (shop state, cart, filters, pagination), `useAuth()`
(user, `demoMode`, `openAuthModal`), `useToast()` (`notify`), `Icon`,
`Modal`, `Toast`, `DataTable`/`Pager`/`Pill`/`Avatar`/`Chip`,
`Spark`/`Plot`/`RevenueChart`/`Donut`/`CatRing`/`ExpenseSplit`/`Legend`,
`money`/`num`/`dateAgo`/`dateKey` from `utils/format`, the API layer in
`services/api.ts`, and the voice service in `services/voice.ts`
(`AssistantPage` should listen for the `tajir:listen` window event fired
by the voice orb). Class names from the HTML CSS are preserved
(`.panel`, `.kpi`, `.heading`, `.toolbar`, `.product-tile`, …) — use them
so the ported stylesheet applies unchanged. `src/pages/PlaceholderPage.tsx`
is a temporary fallback and must be replaced, not imported by `App.tsx`.

## Project layout

```
src/
  main.tsx            entry (imports tokens/fonts/global CSS)
  App.tsx             HashRouter + all 11 routes + AuthModal + Toast
  styles/             tokens.css (:root vars), fonts.css (embedded Tajir
                      woff2), global.css (HTML theme CSS, verbatim)
  types/              demo model + real API response types
  data/demo.ts        EXACT seed data + fictional reporting constants
  services/api.ts     real-endpoints-only API layer (auth, catalog,
                      inventory, pos, customers, expenses, reports,
                      settings, backups, nlp) + ApiError + toNum
  services/voice.ts   Web Speech API + local reply() + askAssistant()
  utils/format.ts     money/num/dateAgo/dateKey (real clock, not the
                      HTML's frozen 9 Dec 2026)
  hooks/              useAuth (cookie session + DEMO fallback),
                      useToast (3,200 ms), useShop (demo state, cart,
                      filters, pagination, refreshFromApi)
  components/         Icon (70 inline SVGs), Modal, Toast, AuthModal,
                      DataTable (+Pill/Avatar/Chip/Pager), Charts
                      (Spark/Plot/Donut/CatRing/ExpenseSplit, pure SVG)
  layouts/            MainLayout (sidebar, topbar, popovers, search,
                      all-screens, help, voice orb)
  pages/              all 11 real pages (Welcome, Dashboard, POS, Sales,
                      Inventory, Products, Purchases, Analytics, Contacts,
                      Assistant, Settings) + shared.tsx helpers;
                      PlaceholderPage.tsx is an unused temporary fallback
```

## Deploy (Vercel)

`vercel.json` sets framework `vite`, build `npm run build`, output `dist`,
and an SPA rewrite to `/index.html`. Note the backend has **no SPA fallback
route** — deep links to a client route only work if the hosting layer
rewrites to `/index.html` (this file does that for the Vercel deploy).
