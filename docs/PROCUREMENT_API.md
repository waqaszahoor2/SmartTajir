# SMART TAJIR Supplier and Procurement API

## Suppliers

- `POST /api/v1/procurement/suppliers`
- `GET /api/v1/procurement/suppliers`
- `PATCH /api/v1/procurement/suppliers/{supplier_id}`

Supplier writes require `procurement.write`.

## Quotations

- `POST /api/v1/procurement/quotations`
- `GET /api/v1/procurement/quotations/compare/{product_id}`

Quotations reference an equivalent product and preserve supplier-specific SKUs.
Comparison is ordered by unit price.

## Purchases

- `POST /api/v1/procurement/purchases`
- `GET /api/v1/procurement/purchases`
- `GET /api/v1/procurement/purchases/{purchase_id}`
- `POST /api/v1/procurement/purchases/{purchase_id}/approval`
- `POST /api/v1/procurement/purchases/{purchase_id}/receive`

Purchase totals are recalculated server-side from quantity and unit price.
Historical unit prices remain in `PurchaseItem` records.

## Separation of duties

The purchase creator cannot approve their own purchase. Approval is restricted
to `procurement.approve`, and the current Owner-only matrix does not grant
approval to Manager or Accountant roles.

## Receiving

Receiving is allowed only for approved purchases. It creates stock movements
and increases balances only once. Repeated receiving returns the already
received purchase. Purchase and stock operations are transaction-backed.
