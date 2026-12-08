# SMART TAJIR — Final QA Summary & Repair Plan (Phases 12–14)

**Audit Mode:** Read-Only (no source code modified)  
**Branch:** `feature/nlp-assistant` (`7a71011`)  
**Verdict:** **4. FUNCTIONALLY WORKING WITH KNOWN ISSUES**

---

## 1. Execution Summary

| Metric | Count |
|---|---|
| **Total Executed Tests** | **181** |
| **Passed** | **178** |
| **Failed** | **3** (`E2E-18`, `CONC-01`, `CONC-03`) |
| **Blocked** | **0** |
| **Not Implemented (Excluded from Pass Rate)** | NLP UI & `nlp_engine` backend wiring; Frontend unit/E2E suite |
| **Pass Rate (Executed)** | **98.34%** (`178 / 181`) |
| **Backend Coverage** | **74%** (target: 80%) |

---

## 2. Classified Issues Ledger

### HIGH Severity

- **`QA-001` | HIGH | NLP Integration (`nlp_engine/`, `backend/app/api/v1/nlp.py`, `frontend/client/src/`)**
  - **Description:** `nlp_engine/` is completely disconnected from both the FastAPI backend and the React frontend. No `/api/v1/nlp/parse` or command-execution bridge exists, and `frontend/client/` has no NLP assistant UI.
  - **Evidence:** `Select-String` across `backend/app/` and `frontend/client/src/` found zero imports of `nlp_engine` and zero calls to `/api/v1/nlp/*`.
  - **Recommended Correction:** Add a backend endpoint wiring `nlp_engine` to `NLPBoundaryService` (enforcing `docs/NLP_CONTRACT.md` confirmation and RBAC) and add an NLP command bar in `frontend/client/src/`.
  - **Regression Test:** Integration tests covering English, Urdu, Roman Urdu, mixed-language, ambiguous, and unconfirmed write commands end-to-end.

- **`QA-002` | HIGH | POS Payment Methods Mismatch (`frontend/client/src/pages.tsx:353`, `backend/app/services/pos_service.py:87`)**
  - **Description:** `PosPage` offers `"bank"` (`Bank transfer`) and `"e-wallet"` (`E-wallet`) in the payment method `<select>`, but `POSService._configured_methods()` defaults to `{"cash", "card", "mobile"}`.
  - **Reproduction:** Create a sale in POS, select `Bank transfer`, click `Record payment`.
  - **Expected:** Payment succeeds (`200`). **Actual:** `422 INVALID_PAYMENT_METHOD` (`Payment method is not configured`).
  - **Recommended Correction:** Align default configured payment methods or UI options (e.g., include `"bank"` and `"e-wallet"` or match `"mobile"`), and optionally expose payment methods in `SettingsPage`.
  - **Regression Test:** POS payment test for every dropdown option in `PosPage`.

- **`QA-003` | HIGH | HTTP 500 Under Concurrent Sale / Duplicate SKU Races (`backend/app/services/pos_service.py`, `inventory_service.py`, `catalog_service.py`)**
  - **Description:** Under concurrent requests (`CONC-01` two 4-unit sales on 5 stock; `CONC-03` two simultaneous identical SKUs), the losing request returns `500 INTERNAL_SERVER_ERROR` instead of `409`.
  - **Root Cause:** `InventoryService` and `POSService` use separate `_product_locks` dicts and release locks before `session.commit()` in `get_db_session()`. `CatalogService.create_product` does not catch `sqlalchemy.exc.IntegrityError` on concurrent SKU/barcode inserts.
  - **Recommended Correction:** Share a single product lock registry (or handle SQLite `OperationalError`/`IntegrityError` cleanly as `409` conflict / `INSUFFICIENT_STOCK` / `DUPLICATE_SKU`).
  - **Regression Test:** Multi-threaded concurrency tests asserting `409` (never `500`) on stock race and duplicate SKU race.

### MEDIUM Severity

- **`QA-004` | MEDIUM | Backend Line/Branch Coverage Below Target (`backend/tests/`)**
  - **Description:** Overall backend coverage is **74%** (target 80%), with `app/schemas/reports.py` at 0%, `backup_queue_service.py` at 15%, `drive_service.py` at 36%, `encryption_service.py` at 44%, and `catalog_service.py` at 50%.
  - **Recommended Correction:** Add unit/API tests for catalog update/edge paths, customer/expense updates, backup queue, and restore/encryption error paths.

- **`QA-005` | MEDIUM | `ExpensesPage` UI Restricts `Manager` (`frontend/client/src/pages.tsx:425`)**
  - **Description:** `ExpensesPage` sets `canWrite = user.roles.includes('Owner')`, hiding the expense form from `Manager` even though `backend/app/core/rbac.py:47` grants `expenses.write` to `Manager`.
  - **Recommended Correction:** Update `canWrite` to `user.roles.some((r) => r === 'Owner' || r === 'Manager')`.

- **`QA-006` | MEDIUM | Missing `validate_mutation_origin` on 3 Mutating Endpoints (`backend/app/api/v1/nlp.py:71,85`, `auth.py:154`)**
  - **Description:** `POST /api/v1/nlp/products`, `POST /api/v1/nlp/stock-adjustments`, and `POST /api/v1/auth/logout` validate CSRF tokens but omit `validate_mutation_origin(request, get_settings(request))`.
  - **Recommended Correction:** Call `validate_mutation_origin` consistently on all mutating endpoints.

- **`QA-007` | MEDIUM | `ReportsPage` `profit_methodology` Field Missing on Period Endpoints (`backend/app/api/v1/reports.py:21-33`)**
  - **Description:** `ReportsPage` reads `report?.profit_methodology` from `/reports/sales/{daily|weekly|monthly}`, but `sales_summary_response()` omits `profit_methodology` (only `/reports/sales` includes it).
  - **Recommended Correction:** Include `profit_methodology` in `sales_summary_response()`.

- **`QA-008` | MEDIUM | Frontend Lists Truncated at 100 Items & Missing Edit/Return/Cancel UI (`frontend/client/src/pages.tsx`)**
  - **Description:** `ProductsPage`, `PosPage`, and `CustomersPage` hardcode `page_size=100` without pagination or server-side search, and lack UI for product/category/customer/expense editing, POS sale returns/cancellations, and backup restore/retention.

### LOW Severity

- **`QA-009` | LOW | Frontend Dependency Audit & Untracked Root Artifacts**
  - **Description:** `npm audit` reports 12 vulnerabilities (`1` high, `11` moderate, `0` critical) in `frontend/client`. `SMART-TAJIR-0.1.0-win-x64.exe` and `SmartTajir/` are untracked in the repository root.

---

## 3. Proposed Repair Order (Awaiting User Approval)

1. **Group 1 — POS Payment Method & UI/Backend RBAC Alignment (Frontend + Backend):**
   - Fix `QA-002` (`frontend/client/src/pages.tsx`, `backend/app/services/pos_service.py`)
   - Fix `QA-005` (`frontend/client/src/pages.tsx`)
   - Fix `QA-007` (`backend/app/api/v1/reports.py`)
2. **Group 2 — Concurrency & Security Hardening (Backend):**
   - Fix `QA-003` (`backend/app/services/pos_service.py`, `inventory_service.py`, `catalog_service.py`)
   - Fix `QA-006` (`backend/app/api/v1/nlp.py`, `backend/app/api/v1/auth.py`)
3. **Group 3 — Coverage & Regression Tests (Backend Tests):**
   - Address `QA-004` (`backend/tests/`) to reach >= 80% coverage and add regression tests for Groups 1 & 2.
4. **Group 4 — NLP End-to-End Integration (Backend + Frontend, respecting `nlp_engine/` ownership):**
   - Address `QA-001` (`backend/app/api/v1/nlp.py`, `backend/app/services/nlp_boundary.py`, `frontend/client/src/pages.tsx` / `App.tsx`) if approved for this milestone.

**Audit is complete and remains strictly READ-ONLY. No source files have been modified. Please confirm which repair groups you approve to proceed with.**
