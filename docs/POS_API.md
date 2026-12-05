# SMART TAJIR POS API

## Create sale

`POST /api/v1/pos/sales`

The server loads product prices and tax rates, validates stock, recalculates
discounted subtotals and tax, and creates stock movements for the sale.

## Partial payments

`POST /api/v1/pos/sales/{sale_id}/payments`

Payment methods must be configured in `BusinessSettings.payment_methods`.
The default temporary methods are `cash`, `card`, and `mobile`.

Payment and sale operations use idempotency keys. A payment cannot exceed the
historical sale total.

## Returns

`POST /api/v1/pos/sales/{sale_id}/returns`

Approved returns must reference original sale items and quantities. Returned
quantity restores stock and creates an audited `SALE_RETURN` movement. Refund
amounts use historical server-calculated sale line totals.

## Financial rules

- Money and quantities use `Decimal`, never floating-point arithmetic.
- Historical unit prices and totals are preserved.
- Totals are recalculated by the backend.
- Sale, payment, stock movement, and receipt operations use transactions.
- Duplicate sale/payment/return keys do not create duplicate records.
