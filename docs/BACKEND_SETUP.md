# SMART TAJIR Backend Setup

## Scope

The first implementation phase establishes only the backend architecture.
It does not create a database, models, API endpoints, authentication,
or retail business logic.

## Local-first architecture

The backend is a Python FastAPI application backed by a local SQLite database.
Live operational data must remain outside frontend/public storage and outside
the source tree.

The confirmed first-deployment scope is **multiple branches from the beginning**.

Architecture conflict:

- A separate SQLite database per branch would split operational records and
  require synchronization or conflict resolution.
- A shared SQLite database across remote branches is not a suitable primary
  database design for concurrent remote writers.
- This scope requires a server database or a separately approved replication
  architecture before database schema finalization.
- Live operational data must remain in authoritative local or server storage;
  encrypted backups must never become the primary database.

Prompt 3 and later database work must stop until the deployment architecture
is approved. This prompt identifies the conflict only and implements no
database or synchronization behavior.

## Package structure

The application package separates transport, configuration, persistence,
models, schemas, repositories, services, middleware, migrations, and tests.
The separation allows HTTP contracts to depend on stable backend services
without exposing SQLAlchemy or SQLite to the frontend or NLP component.

## Security baseline

- Pydantic validation at API trust boundaries.
- Argon2id password hashing.
- Server-managed authentication sessions.
- Role-based server-side authorization.
- AES-256-GCM encrypted backups.
- Decimal values for monetary calculations.
- Centralized, structured error responses.
- Auditing of sensitive operations.
- Separate test database configuration.

## Not yet configured

- Python environment and dependencies.
- FastAPI application startup.
- Environment and secrets configuration.
- SQLAlchemy engine and sessions.
- Alembic migrations.
- API implementations.
- Test runner configuration.

## SQLite database configuration

Prompt 3 provides the temporary local SQLite foundation:

- Production data path: Windows `%LOCALAPPDATA%\SMART_TAJIR\smart_tajir.db`
- Test data path: separate temporary database
- Foreign-key enforcement enabled per SQLite connection.
- Configurable busy timeout and WAL mode.
- SQLAlchemy 2 typed sessions and transaction rollback.
- No automatic production database deletion or recreation.

This is not the approved multi-branch production architecture. Multiple
branches require a server database or an explicitly designed synchronization
system. SQLite remains a temporary implementation and must not be used as an
authoritative shared database across branches.

## Backend branch

The workspace is initialized on `feature/backend-core`, tracking
`origin/main`. Git changes remain uncommitted until explicitly approved.
