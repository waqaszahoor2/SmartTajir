# SMART TAJIR Backend

The backend owns the retail database, APIs, authentication, authorization,
business services, audit trail, reports, migrations, and encrypted backups.

## Python setup

Python 3.12 is required.

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Copy `.env.example` to `.env` and adjust only values required for the local
environment. Never commit `.env` or live database files.

Run the application:

```powershell
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Run checks:

```powershell
pytest
ruff check .
```

## Package layout

- `app/api/` - HTTP routes and API versioning
- `app/core/` - shared configuration and framework primitives
- `app/db/` - SQLAlchemy engine, sessions, and transaction infrastructure
- `app/models/` - persisted SQLAlchemy entities
- `app/schemas/` - Pydantic request and response contracts
- `app/repositories/` - database access operations
- `app/services/` - backend business operations
- `app/middleware/` - cross-cutting HTTP behavior
- `app/migrations/` - Alembic migration environment and revisions
- `tests/` - unit and integration tests

## Ownership boundaries

Backend work is limited to `backend/` and backend-specific files in `docs/`.
Frontend code and `nlp_engine/` must not be changed directly.

## SQLite database

The production database is stored at a private application-data path:

- Windows: `%LOCALAPPDATA%\SMART_TAJIR\smart_tajir.db`
- Other platforms: `%HOME%/.local/share/SMART_TAJIR/smart_tajir.db`

Tests use a separate temporary SQLite database and never initialize or delete
the production database. SQLite foreign keys, busy timeout, WAL mode, session
dependencies, and transaction helpers are configured in `app/db/database.py`.

SQLite is appropriate only as a temporary local-first implementation for this
phase. It is not suitable as the shared primary database for multiple remote
branches with concurrent writers. A server database or approved synchronization
architecture is required before multi-branch rollout.

## Alembic migrations

Use [migration procedures](../docs/MIGRATIONS.md) for details.
Alembic metadata includes every backend model. Production upgrades require an
explicit command and backup; application startup never runs migrations.

## Authentication

Authentication endpoints are available under `/api/v1/auth`. The first owner
is created by setup-owner; later owner registration is rejected. Passwords use
Argon2id, session identifiers are cryptographically random and stored only as
SHA-256 hashes, and CSRF uses a separate random double-submit token.

The session cookie is HTTP-only and Strict; the CSRF cookie is readable by the
frontend and must be returned as `X-CSRF-Token` on logout and session
revocation. API responses never include password hashes or session secrets.

## Role-based access control

The server role and permission matrix is documented in
[RBAC documentation](../docs/RBAC.md). Protected endpoints must use
`require_permission(...)`; frontend role values are never trusted.

## Product and category API

Catalog endpoints and validation rules are documented in
[catalog API documentation](../docs/CATALOG_API.md).

## Inventory

Inventory operations and consistency rules are documented in
[inventory API documentation](../docs/INVENTORY_API.md).

## POS

Sales, payments, receipts, and returns are documented in
[POS API documentation](../docs/POS_API.md).

## Procurement

Supplier, quotation, purchase, approval, and receiving operations are
documented in [procurement API documentation](../docs/PROCUREMENT_API.md).

## Customers, expenses, and reports

Customer, expense, sales, inventory, purchase, and employee reports are
documented in [customer and report documentation](../docs/RETURNS_REPORTS.md).

## Backup and recovery

Backup, encryption, restore, retention, and optional Drive behavior are
documented in [backup and recovery documentation](../docs/BACKUP_RECOVERY.md).

## NLP integration boundary

NLP integrations use only [NLP contract documentation](../docs/NLP_CONTRACT.md).
The backend boundary rejects direct SQL/SQLAlchemy access and requires
authentication, RBAC, Pydantic validation, confirmation for writes, and audit
logging.
