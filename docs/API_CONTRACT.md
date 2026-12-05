# SMART TAJIR API Contract

## Scope

This document defines the initial contract location. Concrete endpoints are
not implemented in the architecture phase.

## Base convention

Versioned API routes will use `/api/v1` under FastAPI. JSON is the primary
request and response format. Authentication and authorization will be
enforced on the backend.

## Shared response principles

- Pydantic schemas validate incoming and outgoing data.
- Monetary values are represented by validated decimal-compatible strings.
- Errors use centralized, structured error codes and safe messages.
- Authentication sessions are server-managed.
- Sensitive writes require explicit authorization and audit logging.
- The frontend and NLP integration must call approved backend APIs or
  backend services; neither may access SQLite or execute SQL directly.

## Endpoint families

- `/api/v1/auth/*` - authentication and session management
- `/api/v1/catalog/*` - products and categories
- `/api/v1/inventory/*` - balances, movements, reconciliation
- `/api/v1/pos/*` - sales, payments, and returns
- `/api/v1/procurement/*` - suppliers, quotations, purchases
- `/api/v1/customers/*` - customer management
- `/api/v1/expenses/*` - operating expenses
- `/api/v1/reports/*` - reports and analytics
- `/api/v1/nlp/*` - approved NLP backend boundary
- `/api/v1/backups/*` - encrypted backup, restore, retention and Google Drive
- `/api/v1/audit/*` - audit event access is exposed through `/api/v1/nlp/audit`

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
