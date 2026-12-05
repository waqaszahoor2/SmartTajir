# SMART TAJIR NLP Backend Contract

## Boundary

The NLP component must call approved Python backend services through HTTP or
registered backend service functions. It must never access SQLite, SQLAlchemy,
database sessions, SQL text, or live database files.

## Approved operations

- `get_sales_report(start, end)`
- `get_product_stock(product_id)`
- `get_low_stock_products()`
- `create_product(...)`
- `create_stock_adjustment(...)`
- `compare_supplier_prices(product_id)`
- `create_purchase_draft(...)`

## HTTP endpoints

- `GET /api/v1/nlp/sales-report`
- `GET /api/v1/nlp/products/{product_id}/stock`
- `GET /api/v1/nlp/low-stock`
- `POST /api/v1/nlp/products`
- `POST /api/v1/nlp/stock-adjustments`
- `GET /api/v1/nlp/suppliers/compare/{product_id}`
- `POST /api/v1/nlp/purchases/drafts`

`GET /api/v1/nlp/audit` requires `audit.read`.

## Authentication and authorization

Every operation uses the authenticated server session. RBAC dependencies load
permissions from the database. Frontend or NLP role values are never trusted.

Sensitive NLP writes require `confirmation: true` and:

- `catalog.write` for product creation
- `inventory.adjust` for stock adjustments
- `procurement.write` for purchase drafts

## Response contract

Successful response:

```json
{"ok":true,"data":{},"error":null}
```

Failed response:

```json
{"ok":false,"data":null,"error":{"code":"ERROR_CODE","message":"Safe message"}}
```

All argument validation is performed with Pydantic. The backend audits important
NLP writes with the authenticated user identifier.

## Audit event access

`GET /api/v1/nlp/audit` is read-only and requires `audit.read`. It returns
event type, actor identifier, resource type, resource identifier, and UTC
timestamp. It never returns password hashes, session tokens, CSRF values,
SQL text, or database objects.
