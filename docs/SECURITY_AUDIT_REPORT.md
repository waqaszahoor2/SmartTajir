# SMART TAJIR — Security Audit Report (Phase 11)

**Audit Mode:** Read-only code inspection + isolated runtime verification (no destructive penetration testing).

---

## 1. Authentication & Session Security

- **Password Hashing (`backend/app/core/auth.py`):** Uses Argon2 (`argon2-cffi` `PasswordHasher`). **PASS.**
- **Session & CSRF Tokens (`backend/app/services/auth_service.py`, `backend/app/api/v1/auth.py`):**
  - 32-byte URL-safe random tokens (`secrets.token_urlsafe(32)`); only SHA-256 hex digests stored in `sessions` table.
  - `smart_tajir_session` is `HttpOnly=True`, `SameSite=Strict`, `path="/api"`.
  - `smart_tajir_csrf` is `SameSite=Strict`, `path="/"`, verified against `X-CSRF-Token` header and DB `csrf_hash`.
  - `login()` revokes prior active sessions for the same user.
  - `logout()` revokes the session in DB and deletes cookies; verified in E2E (`E2E-03`) that subsequent protected requests return `401`.
- **Production `Secure` Cookie on Localhost HTTP (Verified):**
  - `auth.py:75` sets `secure=(settings.app_env == "production")`. Verified in Chromium against `http://127.0.0.1:8013` with `APP_ENV=production` that `127.0.0.1` is treated as a potentially trustworthy origin and cookies are persisted/sent.
- **Rate Limiting:** In-memory `LoginRateLimiter` (`5` attempts / `15` min). Resets on process restart (acceptable for single-node desktop, documented limitation).

---

## 2. Authorization & RBAC

- **Backend Enforcement (`backend/app/core/rbac.py`):**
  - 4 roles (`Owner`, `Manager`, `Accountant`, `Employee`) and 17 permissions enforced via `Depends(require_permission(...))`.
  - Verified via `tests/security/test_auth_rbac_matrix.py` and live E2E (`E2E-16`: `Employee` role receives `403` on `POST /api/v1/catalog/products`).
- **UI vs Backend RBAC Mismatch (MEDIUM):**
  - `ExpensesPage` (`frontend/client/src/pages.tsx:425`) restricts expense creation to `Owner`, while backend grants `expenses.write` to both `Owner` and `Manager`.
- **Multi-Shop / Branch Isolation:**
  - Models carry nullable `branch_id` columns, but services (e.g., `inventory_service.py`) hardcode `branch_id=None`. This is a single-store local-first design; multi-branch isolation is not implemented.

---

## 3. Application & Input Security

- **Origin Validation Gap (MEDIUM):**
  - `POST /api/v1/nlp/products`, `POST /api/v1/nlp/stock-adjustments`, and `POST /api/v1/auth/logout` call `validate_csrf(request, db)` but omit `validate_mutation_origin(request, get_settings(request))`, unlike all other mutating endpoints.
- **CORS (`backend/app/core/config.py`, `main.py`):**
  - `allow_credentials=True` with explicit `cors_origins` (defaults to `http://localhost:5173`; wildcard `"*"` is rejected by validator). **PASS.**
- **SQL Injection & XSS:**
  - All ORM queries use SQLAlchemy parameterized statements; `text()` is used only for static SQLite `PRAGMA`/`SELECT 1` statements.
  - Zero `dangerouslySetInnerHTML`, `innerHTML`, or `eval(` found in `frontend/client/src/`. **PASS.**
- **Error Handling (`backend/app/core/errors.py`):**
  - Unhandled exceptions return generic `INTERNAL_SERVER_ERROR` without stack traces or internal paths. **PASS.**
- **Frontend Dependency Audit (`npm audit`):**
  - Reported **12 vulnerabilities** (`0` critical, `1` high, `11` moderate) in `frontend/client` dependency tree.

---

## 4. Data Protection & Encryption

- **Backups (`backend/app/services/encryption_service.py`):**
  - Encrypted with AES-256-GCM (`STAJIRBK` / `STAJIRBK2` with Argon2id key derivation `time=3, memory=64MB, parallelism=2`), key files written with `0o600` permissions.
  - Path traversal on backup file names is blocked in `backups.py:_resolve_backup_file`. **PASS.**
- **Desktop Instance Health (`backend/desktop_server.py`):**
  - `/_desktop/health` uses constant-time `secrets.compare_digest` on `X-Smart-Tajir-Instance` and returns `404` on mismatch. **PASS.**
