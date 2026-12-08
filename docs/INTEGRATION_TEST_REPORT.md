# SMART TAJIR — Integration & End-to-End Test Report (Phases 2, 3, 4, 6, 8)

**Test Environment:** Isolated temporary SQLite databases (`smart_tajir_qa_phase2.db`, `smart_tajir_qa_e2e.db`, `smart_tajir_qa_prod_cookie.db`) and isolated backend/Pytest runs. Real business data was never touched.

---

## 1. Phase 2 — Environment & Startup Verification

| Test ID | Module | Procedure / Command | Expected | Actual | Status |
|---|---|---|---|---|---|
| `ENV-01` | Frontend Typecheck | `cd frontend/client; npm run check` | Exit 0 | Exit 0 (`tsc -b`) | **PASS** |
| `ENV-02` | Frontend Lint | `cd frontend/client; npm run lint` | Exit 0, 0 errors | Exit 0 (0 warnings, 0 errors on 6 files) | **PASS** |
| `ENV-03` | Frontend Prod Build | `cd frontend/client; npm run build` | `frontend/dist` built | Built in 467ms (`index.html`, CSS, JS) | **PASS** |
| `ENV-04` | Backend Lint | `cd backend; .\.venv\Scripts\ruff.exe check app tests` | Exit 0 | `All checks passed!` (Exit 0) | **PASS** |
| `ENV-05` | DB Migrations | `alembic upgrade head` on isolated `smart_tajir_qa_phase2.db` | Exit 0 | `alembic_exit=0` | **PASS** |
| `ENV-06` | Backend Startup & Health | `uvicorn app.main:app --port 8011` + `GET /api/v1/health`, `/database/health`, `/` | HTTP 200, FK on, WAL | `health={"status":"ok"}`, `foreign_keys="enabled"`, `journal_mode="wal"`, `/` 200 | **PASS** |
| `ENV-07` | Vite Dev Server | `npm run dev -- --port 5174` | HTTP 200 | `vite_started=True` | **PASS** |

---

## 2. Phase 8 — Automated Test Suites & Coverage

| Suite | Command | Executed | Passed | Failed | Coverage / Notes |
|---|---|---|---|---|---|
| Backend Pytest | `cd backend; .\.venv\Scripts\pytest.exe --cov=app --cov-report=term-missing` | 111 | 111 | 0 | **74% total** (3015 stmts, 651 miss, 522 branches, 102 brpart). Below 80% target. |
| NLP Engine Pytest | `backend\.venv\Scripts\python.exe -m pytest nlp_engine/tests -v` | 35 | 35 | 0 | Note: bare `pytest nlp_engine/tests` fails collection without `-m pytest` / `PYTHONPATH=.` |
| Frontend Unit/E2E | — | 0 | 0 | 0 | **NOT IMPLEMENTED** — no JS/TS test runner in `frontend/client/package.json` |

### Low-Coverage Backend Modules (< 80%)
- `app/schemas/reports.py`: **0%** (20 stmts)
- `app/services/backup_queue_service.py`: **15%**
- `app/services/drive_service.py`: **36%**
- `app/services/encryption_service.py`: **44%**
- `app/services/catalog_service.py`: **50%**
- `app/api/v1/backups.py`: **55%**
- `app/services/restore_service.py`: **55%**
- `app/main.py`: **58%**
- `app/services/customer_expense_service.py`: **63%**
- `app/core/rbac.py`: **66%**
- `app/services/nlp_boundary.py`: **68%**
- `app/api/v1/inventory.py`: **77%**

---

## 3. Phases 3 & 6 — Browser E2E Workflow Results (Playwright Chromium)

Executed against isolated backend (`http://127.0.0.1:8012`) serving `frontend/dist` + isolated `smart_tajir_qa_e2e.db`, plus `http://127.0.0.1:8013` with `APP_ENV=production`.

| Test ID | Workflow / Screen | Description | Expected | Actual | Status |
|---|---|---|---|---|---|
| `E2E-01` | Login | Initial login page renders | Heading `Welcome back` | `h1="Welcome back"` | **PASS** |
| `E2E-02` | Workflow A (Auth) | Owner bootstrap setup | Redirects to Dashboard | Dashboard loaded, 0 `pageerror`s | **PASS** |
| `E2E-03` | Workflow A (Auth) | Sign out revokes session | Subsequent `/catalog/products` returns 401 | Returned `401` | **PASS** |
| `E2E-04` | Workflow A (Auth) | Owner sign in | Redirects to Dashboard | Dashboard loaded | **PASS** |
| `E2E-05` | Categories | Add category `"Beverages"` | Appears in list | Rendered in `.simple-list` | **PASS** |
| `E2E-06` | Workflow B (Products) | Add `"Cola 500ml"` + search `"COLA"` | Saved & filtered to 1 row | 1 matching row | **PASS** |
| `E2E-07` | Workflow C (Inventory) | Adjust stock `+10` | Balance `10.000`, status `Low` -> `OK` | Updated to `10.000` | **PASS** |
| `E2E-08` | Customers | Add `"Ali Khan"` | Appears in customer table | Rendered in table | **PASS** |
| `E2E-09` | Workflow D (POS) | Add 2× Cola (`120` + `5%` tax), create sale, pay cash | Server total `PKR 252.00`, payment recorded | `Sale R-8018B14E · PKR 252.00`, notice `Payment recorded.` | **PASS** |
| `E2E-10` | Workflow D (POS) | Inventory deduction after sale | Stock reduced from `10` to `8` | `8.000` shown in Inventory | **PASS** |
| `E2E-11` | Sales History | Completed sale visible | Shows `PKR 252.00` | Visible in Sales table | **PASS** |
| `E2E-12` | Expenses | Record `"Rent"` `5000` | Appears in Expenses table | Rendered in table | **PASS** |
| `E2E-13` | Workflow E (Reports) | Daily sales report | Revenue `240.00`, Cost `160.00`, Expenses `5,000.00` | Exact match rendered | **PASS** |
| `E2E-14` | Settings | Update store name to `"QA Store"` | Notice `Store settings saved.` | Notice displayed | **PASS** |
| `E2E-15` | Backups | Create encrypted backup | Backup row `aes-256-gcm` appears | Row rendered | **PASS** |
| `E2E-16` | Workflow F (RBAC) | Create `Employee`, login, check nav + direct API | Admin nav hidden; `POST /catalog/products` -> `403` | `settingsBtn=0`, `apiStatus=403` | **PASS** |
| `E2E-17` | Electron Cookie Check | `APP_ENV=production` over `http://127.0.0.1:8013` | `smart_tajir_csrf` cookie set & readable | `smart_tajir_csrf` present, Dashboard loaded | **PASS** |
| `E2E-18` | POS Payment Method | Pay sale using `"bank"` option from POS UI dropdown | `200 OK` | **`422 INVALID_PAYMENT_METHOD`** (`Payment method is not configured`) | **FAIL** |
| `NLP-E2E` | Workflow G (NLP) | End-to-end NLP command bar in UI -> `nlp_engine` -> `/api/v1/nlp/*` | Multilingual commands parsed & confirmed | No NLP UI exists; `nlp_engine` not wired to backend | **NOT IMPLEMENTED** |
