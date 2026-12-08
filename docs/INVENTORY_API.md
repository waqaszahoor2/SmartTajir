# SMART TAJIR Inventory API

## Stock operations

- `GET /api/v1/inventory/balances/{product_id}`
- `GET /api/v1/inventory/balances` - all product balances and minimum-stock status
- `POST /api/v1/inventory/adjustments/{product_id}`
- `POST /api/v1/inventory/reconcile/{product_id}`
- `GET /api/v1/inventory/movements/{product_id}`
- `GET /api/v1/inventory/low-stock`
- `GET /api/v1/inventory/valuation`

## Adjustment request

```json
{
  "quantity_delta": "5.000",
  "reason": "Opening stock",
  "idempotency_key": "adjustment-2026-001",
  "movement_type": "ADJUSTMENT"
}
```

Mutations require `inventory.adjust`, a session cookie, and a matching CSRF
cookie/header pair. Reads require `inventory.read`.

## Consistency rules

- Every stock change creates exactly one `StockMovement`.
- Adjustment and reconciliation operations use idempotency keys.
- Reusing an idempotency key for the same product returns the existing state.
- Reusing a key for a different product is rejected.
- Negative stock is rejected unless `allow_negative_stock=true`.
- Decimal quantities use `Numeric(18, 3)`.
- Inventory valuation is quantity multiplied by cost price.

## Reconciliation

Reconciliation sets the balance to a physical count and creates the difference
as a movement. Repeating the same reconciliation key does not create duplicate
changes.

## Transfers

No location or branch transfer entity exists in the initial supported scope.
Cross-location transfers are intentionally excluded until branch/location
architecture is approved. Existing `branch_id` fields reserve the model shape
for future implementation.
