# SMART TAJIR API Contract

## Scope

This document describes the currently implemented online API. Offline device
registration and synchronization are not implemented by this contract.

## Base convention

Versioned routes use `/api/v1` under FastAPI. JSON is the primary request and
response format. Authentication sessions and role-based authorization are
enforced by the backend.

## Shared response principles

- Pydantic schemas validate incoming and outgoing data.
- Monetary values are represented by validated decimal-compatible strings.
- Errors use centralized, structured error codes and safe messages.
- Authentication sessions are server-managed.
- Sensitive writes require explicit authorization and audit logging.
- The frontend and NLP integration must call approved backend APIs or
  backend services; neither may access SQLite or execute SQL directly.

## Endpoint families

- `/api/v1/health`, `/api/v1/database/health` - application and database health
- `/api/v1/auth/*` - owner setup, login/logout, current user, users, roles, and
  sessions
- `/api/v1/settings` - read and update store name, address, city, and tax rate
- `/api/v1/catalog/*` - category and product search, read, create, and update
- `/api/v1/inventory/*` - balances, stock adjustments, reconciliation,
  movements, low-stock products, and valuation
- `/api/v1/pos/*` - sales, payments, returns, and cancellation
- `/api/v1/customers/*` - customer management and purchase history
- `/api/v1/expenses/*` - operating expenses
- `/api/v1/reports/*` - sales, product, inventory, and employee reports
- `/api/v1/nlp/*` - approved NLP backend boundary, including sales/stock
  queries, product creation, stock adjustment, and audit access
- `/api/v1/backups/*` - encrypted backup, restore, retention, and Google Drive

## Browser authentication

Login and owner setup return a CSRF token and set two same-site cookies. The
session cookie is HttpOnly and scoped to `/api`; the CSRF cookie is readable
by same-origin frontend code and scoped to `/`. Mutating requests send the CSRF
cookie value in the `X-CSRF-Token` header. The current-user endpoint returns
identity and roles, not the CSRF token.

## Offline support status

The current API is online-only. Device registration/leases, stable
operation IDs for offline sales, push acknowledgements, pull cursors,
tombstones, conflict resolution, and a dedicated offline-sales acceptance
policy are not implemented. Existing online sale creation validates stock;
offline queued sales must not be replayed as though those sync guarantees
already exist. The frontend is served by FastAPI at `/`; its static assets are
available under `/assets` from the generated production build. Until
`npm run build` has created that build, the root route returns HTTP 503; API
routes remain available.

The approved offline design is single-store, multi-device. It will cover
cached sign-in, POS/sales, product lookup, inventory adjustments, customers,
and expenses; reports are read-only while offline. Offline authorization lasts
12 hours without reconnection. After expiry, cached data remains read-only
until online reauthentication. Each app installation will have a unique,
server-revocable device identity; reinstalling requires registration again.
Native clients will use OS secure storage. The web client will cache minimal
customer data and rely on browser/OS profile protection, without separate
application-level cache encryption.

Offline sales will use stable operation IDs for idempotent synchronization.
Completed offline sales are retained even if they produce negative stock;
those quantities are flagged for reconciliation. This policy is a design
decision only and requires a sync API and persistence implementation before
clients may submit offline writes.

## Error contract

Application errors use:

```json
{"error":{"code":"ERROR_CODE","message":"Safe message","details":null}}
```

NLP responses use:

```json
{"ok":true,"data":{},"error":null}
```

or:

```json
{"ok":false,"data":null,"error":{"code":"ERROR_CODE","message":"Safe message"}}
```
