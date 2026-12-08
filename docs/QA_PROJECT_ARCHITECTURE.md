# SMART TAJIR — QA Project Architecture Report (Phase 1)

**Audit Phase:** Phase 1 — Repository and Architecture Inspection (Read-Only)  
**Repository:** `d:\Smart_Tajir`  
**Active Git Branch:** `feature/nlp-assistant`  
**Latest Commit:** `7a71011` (`Fix desktop bundle UI and responsive layout`)

---

## 1. Git Status & Workspace Observations

- **Branch:** `feature/nlp-assistant` (ahead of/diverged from `origin/main` and `feature/backend-core`).
- **Tracked Modifications:** None (`working tree` has no modified tracked files).
- **Untracked Artifacts in Root:**
  - `SMART-TAJIR-0.1.0-win-x64.exe` (150,449,196 bytes — portable Windows build artifact)
  - `SmartTajir/` (contains `.gitattributes`)
- **Ownership Boundaries Observed:**
  - Frontend: `frontend/` (`frontend/client/` React/Electron app + `frontend/index.html`, `frontend/prototype.html`)
  - Backend: `backend/` (`backend/app/`, `backend/tests/`, `backend/desktop_server.py`)
  - NLP: `nlp_engine/` and `docs/NLP_CONTRACT.md`

---

## 2. Technologies Discovered

### Backend (`backend/pyproject.toml`, `backend/requirements.txt`, `backend/requirements-desktop.txt`)
- **Language:** Python `>=3.12,<3.13`
- **Web Framework:** FastAPI `0.115.12`, Uvicorn `[standard]` `0.34.2`
- **Validation & Config:** Pydantic `2.11.5`, `pydantic-settings` `2.9.1`
- **ORM & Migrations:** SQLAlchemy `2.0.41`, Alembic `1.16.1`
- **Security & Crypto:** `argon2-cffi` `23.1.0` (password hashing), `cryptography` `45.0.3` (backup encryption)
- **Cloud Backup (optional/dev):** `google-auth-oauthlib` `1.2.2`, `google-api-python-client` `2.170.0`
- **Packaging:** PyInstaller `6.22.3`
- **Testing & Linting:** `pytest` `8.3.5`, `httpx` `0.28.1`, `pytest-cov` `6.1.1`, `ruff` `0.11.10`

### Frontend & Desktop (`frontend/client/package.json`)
- **UI Framework:** React `^19.3.1`, React DOM `^19.3.1`
- **Language & Build:** TypeScript `~7.0.2`, Vite `^8.4.0`, `@vitejs/plugin-react` `^6.3.0`
- **Desktop Shell:** Electron `^45.6.1`, `electron-builder` `^26.18.0` (Windows portable `.exe`, macOS `.zip`, Linux `.AppImage`)
- **Linting:** `oxlint` `^1.94.0`
- **CI/CD:** `.github/workflows/desktop-build.yml` (`workflow_dispatch` matrix for Windows, macOS, Linux)

### Database
- **Engine:** SQLite (local-first file database; `NullPool`, `PRAGMA foreign_keys=ON`, WAL mode enabled in non-test environments)

### NLP Engine (`nlp_engine/`)
- **Runtime:** Pure Python 3.12+ standard library / dataclasses / enums (no external ML/LLM dependencies; offline deterministic rule-based engine)

---

## 3. Folder Structure

```text
d:\Smart_Tajir\
├── .github/workflows/desktop-build.yml   # Multi-OS Electron portable build workflow
├── backend/
│   ├── alembic.ini                       # Alembic configuration
│   ├── desktop_server.py                 # PyInstaller/Electron backend entrypoint
│   ├── pyproject.toml                    # Backend dependencies, pytest, coverage, ruff config
│   ├── requirements.txt                  # Pinned runtime + dev dependencies
│   ├── requirements-desktop.txt          # PyInstaller desktop build dependencies
│   ├── .env.example                      # Environment variable template
│   ├── app/
│   │   ├── main.py                       # FastAPI app factory, lifespan, middleware, static serving
│   │   ├── api/v1/                       # 12 REST routers (auth, backups, catalog, customers, database, expenses, health, inventory, nlp, pos, reports, settings)
│   │   ├── core/                         # auth.py (Argon2), config.py (Settings), errors.py, logging.py, rbac.py, restore_guard.py
│   │   ├── db/                           # database.py (SQLite engine + lock), dependencies.py
│   │   ├── migrations/                   # env.py + 10 Alembic version scripts
│   │   ├── models/                       # SQLAlchemy ORM models (identity, retail, sales, other)
│   │   ├── repositories/                 # catalog_repository.py, report_repository.py
│   │   ├── schemas/                      # Pydantic request/response schemas
│   │   └── services/                     # Business logic (auth, backup, catalog, customer/expense, drive, encryption, inventory, nlp_boundary, pos, restore, retention)
│   └── tests/                            # Pytest suite (unit, api, database, security, integration)
├── docs/                                 # Architecture, API contracts, testing & setup docs
├── frontend/
│   ├── index.html                        # Standalone single-file demo prototype (embedded demo data)
│   ├── prototype.html                    # Legacy prototype HTML
│   └── client/                           # Production React + TypeScript + Vite + Electron app
│       ├── electron/main.cjs             # Electron main process (spawns bundled backend on random localhost port)
│       ├── scripts/build_backend.py      # PyInstaller packager for smart-tajir-service
│       ├── src/
│       │   ├── main.tsx                  # React root mount
│       │   ├── App.tsx                   # Auth gate, sidebar navigation, role-based page visibility
│       │   ├── pages.tsx                 # 12 page views (Dashboard, Products, Categories, Inventory, POS, Sales, Customers, Expenses, Reports, Employees, Settings, Backups)
│       │   └── api.ts                    # Typed fetch wrapper with cookie credentials + CSRF header
│       ├── package.json
│       ├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
│       └── vite.config.ts                # Proxies /api -> http://127.0.0.1:8000; builds to ../dist
└── nlp_engine/
    ├── config.py                         # Schema/catalogue version constants (1.0)
    ├── models.py                         # CommandRequest, ConversationContext, NLPResult, Intent, ErrorCode, etc.
    ├── normalization/                    # Unicode NFKC, English/Urdu/Roman Urdu normalization & tokenization
    ├── dictionaries/                     # Separate English, Urdu-script, Roman Urdu, synonyms, units, number words, intent phrases
    ├── classification/                   # Deterministic token-sequence intent classifier & conflict detector
    └── tests/                            # 4 pytest test modules
```

---

## 4. Frontend Architecture

- **Primary Application (`frontend/client/`):**
  - Entry point: `frontend/client/src/main.tsx` mounts `App` into `#root`.
  - `App.tsx` checks authentication on mount via `GET /api/v1/auth/me`. If unauthenticated (`401`), it renders `LoginPage` supporting both sign-in (`POST /api/v1/auth/login`) and initial owner bootstrap (`POST /api/v1/auth/setup-owner`).
  - Navigation (`App.tsx`) exposes 12 pages in `frontend/client/src/pages.tsx`, filtered client-side by `user.roles`:
    - **Overview:** `DashboardPage`
    - **Catalog:** `ProductsPage`, `CategoriesPage`, `InventoryPage`
    - **Sales:** `PosPage`, `SalesPage`, `CustomersPage`
    - **Finance:** `ExpensesPage` (Owner/Manager/Accountant), `ReportsPage` (Owner/Manager/Accountant)
    - **Admin:** `EmployeesPage` (Owner/Manager), `SettingsPage` (Owner), `BackupsPage` (Owner)
  - **API Client (`frontend/client/src/api.ts`):** Uses `fetch('/api/v1' + path, { credentials: 'include' })` and reads `smart_tajir_csrf` from `document.cookie` to attach `X-CSRF-Token` on non-GET requests (except when `csrf: false`).
- **Desktop Wrapper (`frontend/client/electron/main.cjs`):**
  - Enforces single-instance lock (`app.requestSingleInstanceLock()`).
  - Allocates a free port on `127.0.0.1`, generates a 32-byte `SMART_TAJIR_DESKTOP_TOKEN`, and spawns `smart-tajir-service(.exe)` with `APP_ENV=production`, `DATABASE_PATH` in Electron `userData`, and `CORS_ORIGINS=[origin]`.
  - Polls `/_desktop/health` with `X-Smart-Tajir-Instance` header up to 60s before loading the local origin in `BrowserWindow`.
- **Legacy Prototypes (`frontend/index.html`, `frontend/prototype.html`):**
  - Self-contained HTML files with embedded demo data; separate from the React client in `frontend/client/`.

---

## 5. Backend Architecture

- **Application Factory (`backend/app/main.py`):**
  - `create_app(settings)` configures logging, instantiates `Database(settings)` and `RestoreCoordinator()`, registers `RestoreCoordinationMiddleware` and `CORSMiddleware`, registers exception handlers (`AppError`, `RequestValidationError`, `HTTPException`, `Exception`), and mounts 12 routers under `/api/v1`:
    1. `health` (`/health`)
    2. `database` (`/database/health`)
    3. `auth` (`/auth/*`)
    4. `catalog` (`/catalog/*`)
    5. `inventory` (`/inventory/*`)
    6. `pos` (`/pos/*`)
    7. `customers` (`/customers/*`)
    8. `expenses` (`/expenses/*`)
    9. `reports` (`/reports/*`)
    10. `nlp` (`/nlp/*`)
    11. `backups` (`/backups/*`)
    12. `settings` (`/settings`)
  - Serves built frontend assets from `frontend/dist/assets` at `/assets` and `frontend/dist/index.html` at `/` (returning `503` if `frontend/dist/index.html` is missing).
  - Lifespan hook initializes SQLite, binds session dependency, and optionally starts background asyncio tasks for scheduled backups (`backup_interval_hours > 0`) and Google Drive auto-upload (`drive_auto_upload=True`).
- **Desktop Entrypoint (`backend/desktop_server.py`):**
  - Enforces `APP_ENV=production`, `HOST=127.0.0.1`, and `SMART_TAJIR_DESKTOP_TOKEN`.
  - Runs `alembic.command.upgrade(..., "head")` automatically on startup, then starts Uvicorn (`ws="none"`, `http="h11"`).
- **Restore Coordination (`backend/app/core/restore_guard.py`):**
  - Middleware blocks normal HTTP requests while `POST /api/v1/backups/{file_name}/restore-production` is draining/running.

---

## 6. Database Architecture

- **Engine & Concurrency (`backend/app/db/database.py`):**
  - SQLite via SQLAlchemy `NullPool` with `check_same_thread=False` and `PRAGMA busy_timeout` (default `5000` ms).
  - Enforces `PRAGMA foreign_keys=ON` on every connection and `PRAGMA journal_mode=WAL` (when `app_env != "test"` and not `:memory:`).
  - Uses an OS-level non-blocking file lock (`msvcrt.locking` on Windows, `fcntl.flock` on POSIX) on `<db_path>.app.lock` in non-test mode to prevent multiple backend processes from opening the same SQLite file simultaneously.
  - Default path (when `DATABASE_PATH` is unset): `%LOCALAPPDATA%\SMART_TAJIR\smart_tajir.db` on Windows (`~/.local/share/SMART_TAJIR/smart_tajir.db` elsewhere). When `APP_ENV=test`, uses `TEST_DATABASE_PATH` (default `<tempdir>/smart_tajir_test.db`).
- **ORM Models (`backend/app/models/`):**
  - **Identity (`identity.py`):** `User`, `Role`, `Permission`, `UserRole`, `RolePermission`, `Session`
  - **Retail (`retail.py`):** `Category`, `Product`, `InventoryBalance`, `StockMovement`
  - **Sales (`sales.py`):** `Sale`, `SaleItem`, `Payment`, `Receipt`, `SaleReturn`, `SaleReturnItem`
  - **Other (`other.py`):** `AuditEvent`, `Customer`, `Expense`, `BackupMetadata`, `BackupQueue`, `BusinessSettings`, `LegacyProcurementArchive`
  - Financial and quantity fields use `sqlalchemy.Numeric(18, 2)` / `Numeric(18, 3)` mapped to Python `Decimal`.
- **Migrations (`backend/app/migrations/`):**
  - Alembic configured with `render_as_batch=True` and `transaction_per_migration=True`.
  - 10 migration revisions from `a32a568edfe5_initial_schema.py` through `0263e583728b_add_auth_session_secrets.py`, `3d61dd00417a_add_audit_event_type_index.py`, `b7d1e6a4c921_archive_legacy_procurement.py`, etc.
  - `env.py` overrides `sqlalchemy.url` dynamically from `Settings().effective_database_path`.

---

## 7. API Communication Architecture

- **Development Mode:** Vite dev server (`frontend/client/vite.config.ts`) proxies `/api` to `http://127.0.0.1:8000`.
- **Production / Desktop Mode:** FastAPI serves the static React build at `/` and `/assets`, and handles API calls at `/api/v1/*` on the same origin (`127.0.0.1:<port>`).
- **CORS (`backend/app/main.py`, `backend/app/core/config.py`):**
  - `allow_credentials=True`, `allow_origins` defaults to `["http://localhost:5173"]`, wildcard `"*"` is explicitly rejected by `Settings.validate_origins`.
- **Headers & Cookies:** `credentials: 'include'`, `Content-Type: application/json`, `X-CSRF-Token` on mutating requests.

---

## 8. Authentication & Authorization Flow

- **Password Hashing (`backend/app/core/auth.py`):** Argon2 (`argon2-cffi` `PasswordHasher`).
- **Session & CSRF (`backend/app/services/auth_service.py`, `backend/app/api/v1/auth.py`):**
  - Login / Owner setup generates two 32-byte URL-safe random tokens (`session_token`, `csrf_token`), stores their SHA-256 hex digests in `sessions` (`token_hash`, `csrf_hash`), and sets two `SameSite=Strict` cookies:
    - `smart_tajir_session` (`HttpOnly=True`, `path="/api"`)
    - `smart_tajir_csrf` (`HttpOnly=False`, `path="/"`)
  - Both cookies set `secure = (settings.app_env == "production")`.
  - Mutating endpoints call `validate_csrf(request, db)` which compares `smart_tajir_csrf` cookie against `X-CSRF-Token` header and verifies against the session's `csrf_hash`.
  - Rate limiting: in-memory `LoginRateLimiter` (`login_max_attempts=5`, `login_window_minutes=15`).
- **RBAC (`backend/app/core/rbac.py`):**
  - 4 roles (`Owner`, `Manager`, `Accountant`, `Employee`) and 17 permission codes (`catalog.read`, `catalog.write`, `inventory.read`, `inventory.write`, `inventory.adjust`, `sales.read`, `sales.write`, `sales.return`, `reports.sales`, `reports.financial`, `expenses.write`, `reports.employee`, `users.read`, `users.write`, `users.manage`, `audit.read`, `settings.manage`).
  - Enforced backend-side via `Depends(require_permission("..."))`.

---

## 9. NLP Integration Architecture

- **Contract (`docs/NLP_CONTRACT.md`):** Version `1.0`. Defines `nlp_engine` as an untrusted, offline, deterministic parser (no DB/SQL/file/network/auth access) that outputs structured `NLPResult` JSON (`GET_SALES_REPORT`, `GET_PRODUCT_STOCK`, `GET_LOW_STOCK`, `GET_SALES_HISTORY`, `GET_EXPENSE_REPORT`, `GET_PRODUCT_REPORT`, `CREATE_PRODUCT`, `UPDATE_PRODUCT`, `CREATE_SALE`, `CREATE_STOCK_ADJUSTMENT`), where 5 operations are approved for backend execution and 5 must be rejected as `UNSUPPORTED_INTENT`.
- **NLP Engine (`nlp_engine/`):**
  - Implements `CommandRequest`, `ConversationContext`, `NLPResult`, normalization (`english.py`, `urdu.py`, `roman_urdu.py`, `tokenization.py`), retail dictionaries, `detect_intent_conflicts`, and `classify_intent`.
- **Backend NLP Boundary (`backend/app/api/v1/nlp.py`, `backend/app/services/nlp_boundary.py`):**
  - Exposes 6 endpoints under `/api/v1/nlp`: `GET /sales-report`, `GET /products/{product_id}/stock`, `GET /low-stock`, `POST /products`, `POST /stock-adjustments`, `GET /audit`.
  - Enforces RBAC permissions, CSRF validation on POSTs, explicit `confirmation is True` for write commands, and audit logging.

---

## 10. Existing Test Infrastructure

- **Backend (`backend/tests/`):**
  - Configured in `backend/pyproject.toml` (`pytest`, `pytest-cov` with branch coverage on `app` excluding `app/migrations/*`, `ruff`).
  - Contains 18+ test modules covering auth, RBAC, catalog, inventory, POS, customers/reports, backup/recovery, migrations, models, NLP boundary, database, foundation, and security matrices.
- **NLP Engine (`nlp_engine/tests/`):**
  - Contains 4 test modules: `test_classification.py`, `test_dictionaries.py`, `test_models.py`, `test_normalization.py`.
- **Frontend (`frontend/client/`):**
  - Has `npm run check` (`tsc -b`) and `npm run lint` (`oxlint`).
  - **No automated unit, component, or E2E test suite** (no Vitest, Jest, or Playwright configuration present in `frontend/client/package.json`).

---

## 11. Missing or Unclear Components / Initial Risks Identified

1. **NLP Engine Disconnected from Backend & Frontend:**
   - Searching `backend/app/` and `frontend/client/src/` for `nlp_engine` and `nlp` returned **zero** imports or references. `nlp_engine/` is not wired into any FastAPI command-parsing endpoint, and `frontend/client/` has no NLP command bar or `/api/v1/nlp/*` integration.
2. **Production Cookie `Secure` Flag on Localhost HTTP (Electron):**
   - `backend/app/api/v1/auth.py` sets `secure=(settings.app_env == "production")` on `smart_tajir_session` and `smart_tajir_csrf`, while `frontend/client/electron/main.cjs` launches the backend with `APP_ENV=production` over `http://127.0.0.1:<port>`. Requires runtime verification in Phase 3/4 to confirm whether Electron/Chromium accepts `Secure` cookies over `http://127.0.0.1` and whether `document.cookie` exposes `smart_tajir_csrf`.
3. **No Frontend Automated Tests:**
   - `frontend/client/package.json` has no test runner or E2E framework configured; browser verification will need Playwright/browser automation in Phase 3.
4. **Untracked Root Artifacts:**
   - `SMART-TAJIR-0.1.0-win-x64.exe` and `SmartTajir/` are untracked in the repository root.
5. **Offline Sync / Multi-Shop Scope:**
   - `frontend/README.md` notes that the React frontend currently requires a connection to the local/hosted FastAPI server and offline sync is future work. Models carry nullable `branch_id` columns, whose enforcement across services needs verification in Phase 4/11.
