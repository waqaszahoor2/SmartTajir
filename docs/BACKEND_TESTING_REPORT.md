# SMART TAJIR Backend Testing Report

## Architecture inspected

- FastAPI application with API routes under `backend/app/api/v1/`
- Pydantic 2 schemas and centralized error handling
- SQLAlchemy 2 typed models and SQLite database sessions
- Alembic migrations
- Argon2id authentication and server-managed sessions
- RBAC role-permission matrix
- Decimal-based POS and report calculations
- AES-256-GCM encrypted backup and restore services
- Google OAuth authorization and pending encrypted backup upload
- Backend-only NLP integration boundary
- No frontend or `nlp_engine/` files were modified

## Features verified

- Application health, configuration, CORS, startup and shutdown
- First-owner setup and login protection
- Session expiration, logout and revocation
- Owner, Manager, Accountant and Employee permissions
- Product/category CRUD and deactivation
- Stock balance, adjustment, reconciliation, movement and valuation
- Sale creation, payment, receipt, duplicate protection and returns
- Supplier, quotation, purchase draft, approval/rejection and receiving
- Customer, expense, purchase and sales report operations
- Audit event recording and audit report access
- NLP service boundary without SQL or SQLAlchemy exposure
- AES-256-GCM snapshot, integrity, retention and restore operations

## Test structure

Test infrastructure:

- `backend/tests/conftest.py`
- `backend/tests/unit/`
- `backend/tests/integration/`
- `backend/tests/security/`
- `backend/tests/database/`
- `backend/tests/backup/`
- `backend/tests/api/`

Current test modules remain in both the structured folders and existing flat
test modules. This report does not claim that every test was moved into the
new hierarchy.

## Bugs discovered and fixed

- Centralized validation details containing `Decimal` could not be JSON encoded.
- Procurement test helper did not return its isolated database settings.
- Expense update functionality was missing and was added.
- Daily, weekly and monthly report endpoints were missing and were added.
- Production first-owner setup was restricted to local/bootstrap clients.
- Sale cancellation and stock restoration were added.
- Payment and sale idempotency conflicts were tightened.
- Restore production and separate-target paths were tightened.
- Product validation returned a serializable JSON error.
- Test fixtures now initialize model metadata before application lifecycle.

## Security findings

1. Production first-owner setup could be called by a remote client.
   Status: fixed; production setup requires a loopback client.
2. Wildcard CORS origin could be configured with credentialed CORS.
   Status: fixed; wildcard origins are rejected.
3. Expense writes used a financial read/report permission.
   Status: fixed with `expenses.write`.

No SQL injection payload executed as owner authentication.

## Commands executed

```powershell
cd D:\Smart_Tajir\backend
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m compileall -q app tests
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\alembic.exe check
```

## Actual results

- Full suite: 109 passed, 1 warning
- Overall coverage: 81%
- Ruff lint: passed
- Dependency check: no broken requirements
- Alembic migration upgrade: passed
- Alembic drift check: no new upgrade operations
- Python compilation: passed

The 109-test count includes all existing tests and new application, security,
edge-test, and Google Drive OAuth/backup modules.

## Coverage limitations

The requested 85% overall target was not reached. Coverage is 81%.

Additional missing coverage includes:

- Backup API endpoints
- RBAC role-change helper branches
- Catalog update service branches
- Customer and expense update branches
- Drive retry and HTTP failure branches
- Restore failure branches
- POS cancellation edge branches
- NLP write and stock-adjustment branches
- Procurement approval branches

Coverage is not inflated with meaningless assertions.

## Skipped tests

- Real Google Drive upload was not called.
- No real external network attack or destructive attack was performed.
- No real remote multi-computer SQLite concurrency test was performed.
- No production database was used or overwritten.

## Known vulnerabilities and risks

- SQLite is not suitable as a shared primary database across remote branches.
- Distributed lock protection is not implemented.
- Google Drive requires a separately issued OAuth access token.
- Backup key loss makes encrypted backups permanently unreadable.
- Current product cost is used for estimated report profit; historical sale
  cost is not preserved.
- Starlette emits one upstream deprecation warning.
- No production deployment certificate was produced.

## Missing functionality

- Category deletion and product hard deletion are not implemented.
- Expense deletion is not implemented.
- Direct supplier purchase-history pagination is not implemented as a dedicated
  route; purchase history is available through purchases.
- Full external OAuth setup and real Drive account verification are not included.
- Distributed POS, inventory, and procurement concurrency are not implemented.

## Run instructions

```powershell
cd D:\Smart_Tajir\backend
.\.venv\Scripts\Activate.ps1
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Migration instructions

```powershell
cd D:\Smart_Tajir\backend
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\alembic.exe check
```

## Backup and restore instructions

Use `POST /api/v1/backups` to create an encrypted snapshot. Restore to a
separate test target with `/restore-target`. Production replacement requires
`settings.manage`, CSRF, and explicit `OVERWRITE_PRODUCTION` confirmation.

Backup and restore details are in `docs/BACKUP_RECOVERY.md`.
