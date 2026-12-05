# SMART TAJIR Backend

SMART TAJIR is a local-first retail management system for a shop. This
repository area contains the Python API, business logic, database models,
authentication and authorization, audit logging, reporting, migrations, and
local encrypted backup features. The live operational database stays in local
SQLite; Google Drive is an optional destination for encrypted backup files,
not a database.

## What the backend provides

- **Authentication and sessions:** first-owner setup, login/logout, session
  listing and revocation, Argon2id password hashing, hashed session identifiers,
  CSRF protection, and secure cookie settings.
- **Role-based access control:** server-side permission checks for Owner,
  Manager, Accountant, and Employee roles. Client-supplied role values are not
  trusted.
- **Retail operations:** product and category catalog, inventory balances and
  movements, point-of-sale sales and payments, receipts, returns and
  cancellations, suppliers, quotations, purchase approvals and receiving,
  customers, and expenses.
- **Reports and audit:** sales, product, inventory, purchase, and employee
  activity reports, plus audit events for protected business actions.
- **NLP boundary:** narrowly scoped backend endpoints for approved NLP
  operations. The NLP component does not receive direct database connections
  or SQL execution access.
- **Local database and migrations:** SQLAlchemy 2.x models, SQLite transactions
  and constraints, and explicit Alembic migrations.
- **Encrypted backup and restore:** consistent SQLite online snapshots,
  AES-256-GCM encrypted `.stajir` files, checksums, retention, restore to a
  separate target, and explicitly confirmed production restore.
- **Optional Google Drive upload:** OAuth 2.0 connection, locally stored
  refreshable credentials, encrypted-only resumable uploads, upload status,
  and a persisted backup queue record.

Monetary values use decimal-compatible types rather than binary floating-point
calculations.

## Technology

- Python 3.12
- FastAPI and Pydantic 2
- SQLite and SQLAlchemy 2
- Alembic
- Argon2id password hashing
- AES-256-GCM backup encryption
- Pytest and Ruff

Runtime and development dependencies are listed in `requirements.txt` and
`pyproject.toml`.

## Run locally

Run commands from the `backend/` directory. On Windows PowerShell:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The API is available at `http://127.0.0.1:8000`; FastAPI's interactive API
documentation is at `/docs`.

Create the first owner through `POST /api/v1/auth/setup-owner`. There is no
default username or password. In production mode, initial owner setup is
restricted to a local/bootstrap client.

## Configuration

`Settings` reads environment variables and `.env`. The checked-in
`.env.example` contains names and safe defaults only. Keep real credentials,
tokens, encryption keys, and `.env` outside Git.

| Variable | Purpose |
|---|---|
| `APP_ENV` | `development`, `test`, or `production`. |
| `HOST`, `PORT` | Local server bind address and port. |
| `DATABASE_PATH` | Optional live SQLite file path. By default, the database is stored under the user's private application-data directory. |
| `DATABASE_BUSY_TIMEOUT_MS` | SQLite lock wait timeout. |
| `DATABASE_WAL_ENABLED` | Enables SQLite WAL mode outside tests. |
| `CORS_ORIGINS` | JSON list of allowed browser origins; wildcard origins are rejected. |
| `SESSION_TTL_HOURS` | Session lifetime. |
| `BACKUP_DIR` | Optional local backup directory. |
| `BACKUP_KEY_FILE` | Optional local file for the backup encryption key. |
| `BACKUP_MASTER_KEY` | Optional base64url-encoded 32-byte backup key. Never commit or share it. |
| `BACKUP_RETENTION_COUNT` | Number of local backups retained by the retention operation. |
| `BACKUP_INTERVAL_HOURS` | Scheduled local backup interval; `0` disables scheduling. |
| `DRIVE_CREDENTIALS_FILE` | Path to the Google OAuth client JSON file, stored outside the repository. |
| `DRIVE_TOKEN_FILE`, `DRIVE_TOKEN_KEY_FILE` | Local encrypted OAuth token file and its separate encryption key file. |
| `DRIVE_FOLDER_ID` | Optional existing Drive folder ID; otherwise the backend looks for or creates `SMART TAJIR Backups`. |
| `DRIVE_AUTO_UPLOAD` | Enables the in-process periodic Drive upload worker. |
| `DRIVE_UPLOAD_INTERVAL_MINUTES` | Period between automatic upload attempts. |
| `DRIVE_CALLBACK_URL` | OAuth callback URL; the default is a loopback URL for local use. |

The effective live database path defaults to
`%LOCALAPPDATA%\SMART_TAJIR\smart_tajir.db` on Windows and
`~/.local/share/SMART_TAJIR/smart_tajir.db` on other platforms. Test settings
use a separate test database.

## API areas

All versioned routes use `/api/v1`.

| Route family | Main operations |
|---|---|
| `/auth` | Owner setup, login/logout, current session, session management, role assignment. |
| `/catalog` | Product and category create, read, and update. |
| `/inventory` | Balances, adjustments, reconciliation, movements, low-stock and valuation. |
| `/pos` | Sales, payments, receipts, returns, and cancellation. |
| `/procurement` | Suppliers, quotations, purchases, approvals, and receiving. |
| `/customers`, `/expenses` | Customer and expense management. |
| `/reports` | Sales, daily/weekly/monthly, top-product, inventory, purchasing, and employee-activity reports. |
| `/nlp` | Approved sales, stock, low-stock, supplier comparison, purchase draft, and audit operations. |
| `/backups` | Local backup history, creation, restore, retention, Drive authorization/status/upload, and queue status. |
| `/health`, `/database/health` | Application and database health checks. |

Protected business writes use backend authentication, permission checks,
validation, CSRF/origin checks where applicable, database transactions, and
audit logging. See the `docs/` directory for detailed business and integration
contracts.

## Backup, restore, and Google Drive

### Local backup behavior

`POST /api/v1/backups` creates a consistent SQLite snapshot through SQLite's
online backup API, then encrypts it before it is retained or uploaded.
AES-256-GCM uses a fresh nonce and authenticated format data. The local
encryption key is either supplied using `BACKUP_MASTER_KEY` or stored outside
the repository in the configured/default key file. Losing the key makes
backups encrypted with it unrecoverable.

Production restore requires `settings.manage`, CSRF/origin checks, the explicit
confirmation value `OVERWRITE_PRODUCTION`, and a recovery copy of the current
database. Restore first authenticates/decrypts and validates the backup. A
restore gate pauses API and scheduled backup work during file replacement.
Only one backend process may use a production SQLite database; a process lock
rejects another backend instance using the same database.

### Google Drive behavior

Google Drive is optional. The current documented setup uses a Google OAuth
**Desktop app** client and a loopback callback. The backend requests the
`drive.file` scope, requests offline access, stores OAuth credentials locally
in encrypted form, and uploads encrypted SMART TAJIR backup files using
resumable Drive API uploads. Configure OAuth files and token key files outside
the repository; do not put credentials in frontend code or Git.

Relevant endpoints:

- `POST /api/v1/backups/drive/authorize`
- `GET /api/v1/backups/drive/callback` (Google redirect)
- `GET /api/v1/backups/drive/status`
- `POST /api/v1/backups/{file_name}/drive`
- `GET /api/v1/backups/queue`

See [backup and recovery](../docs/BACKUP_RECOVERY.md) for Google Cloud setup,
configuration, and operating guidance.

### Backup integration limitations

The backup queue model and status endpoint are present, and a queue processing
service exists. However, the automatic upload worker currently scans backup
metadata directly; full durable queue-worker integration, a retry API,
remote-backup listing, remote restore, and an owner-facing disconnect endpoint
are not exposed as complete workflows. Do not treat those capabilities as
production-verified.

OAuth state is held in the running process and expires after ten minutes.
Keep this service to one backend process per SQLite database, and complete the
OAuth callback against the same running process. Real Google credentials and
live Drive uploads have not been used by the automated test suite.

## Database migrations

Application startup does not automatically alter the database schema. Back up
important data before applying a migration, then run from `backend/`:

```powershell
.\.venv\Scripts\alembic.exe upgrade head
.\.venv\Scripts\alembic.exe check
```

## Tests and lint

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\ruff.exe check app tests
```

Tests use isolated SQLite databases and mock Google API interactions; they do
not require real OAuth credentials or overwrite the production database.

Most recent full backend run: **112 passed** with one upstream Starlette
deprecation warning. Ruff completed successfully.

## Project layout

```text
backend/
  app/
    api/v1/       FastAPI routers and versioned endpoints
    core/         Settings, errors, RBAC, authentication and restore coordination
    db/           SQLite engine, sessions and transaction helpers
    migrations/   Alembic environment and schema revisions
    models/       SQLAlchemy entities
    schemas/      Pydantic request/response validation
    services/     Authentication, commerce, backup and Drive logic
  tests/          Unit, API, database, integration and security tests
  .env.example    Safe configuration template
```

## Current deployment boundaries

- This is a local-first, single-shop backend. SQLite is not a shared database
  for multiple remote branches or concurrent backend processes.
- Do not run multiple Uvicorn workers against the same production database.
- Google Drive is backup storage only, never the live operational database.
- OAuth callback setup and Drive upload need manual verification with the
  intended Google Cloud project before production use.
- Protect both the backup encryption key and the OAuth token-encryption key.
  They are separate secrets with different purposes.
- The frontend and NLP code are separate project responsibilities; use the API
  contracts rather than accessing backend database files directly.
