# SMART TAJIR Product and Category API

## Categories

- `POST /api/v1/catalog/categories`
- `GET /api/v1/catalog/categories`
- `PATCH /api/v1/catalog/categories/{category_id}`

Category writes require `catalog.write`. Reads require `catalog.read`.

## Products

- `POST /api/v1/catalog/products`
- `GET /api/v1/catalog/products/{product_id}`
- `GET /api/v1/catalog/products`
- `PATCH /api/v1/catalog/products/{product_id}`

Product writes require `catalog.write`. Reads require `catalog.read`.

## Search and pagination

`GET /api/v1/catalog/products?q=tea&category_id=<id>&is_active=true&page=1&page_size=20`

The response contains `items`, `total`, `page`, and `page_size`.

## Validation and uniqueness

- SKU and barcode are trimmed and normalized by lookup.
- SKU is always unique.
- Barcode is optional and unique when provided.
- Selling price, cost price, tax rate, and minimum stock use Pydantic decimal
  validation and `Decimal` storage/calculation types.
- Tax rate is constrained to 0 through 100 percent.
- Negative prices or stock thresholds are rejected.

## Audit

Category and product create/update operations record
`catalog.category.*` or `catalog.product.*` audit events with the actor user
and resource identifier.
