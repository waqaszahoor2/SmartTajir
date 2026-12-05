# SMART TAJIR Customers, Expenses, and Reports

## Customers

- `POST /api/v1/customers`
- `PATCH /api/v1/customers/{customer_id}`
- `GET /api/v1/customers?q=<text>&is_active=true&page=1&page_size=20`
- `GET /api/v1/customers/{customer_id}/purchases?page=1&page_size=20`

## Expenses

- `POST /api/v1/expenses`
- `GET /api/v1/expenses?category=<category>&page=1&page_size=20`

Expense writes and reads require `reports.financial`.

## Reports

- `GET /api/v1/reports/sales?start=<UTC>&end=<UTC>`
- `GET /api/v1/reports/products/top?start=<UTC>&end=<UTC>&limit=10`
- `GET /api/v1/reports/inventory`
- `GET /api/v1/reports/purchases`
- `GET /api/v1/reports/employee-activity?start=<UTC>&end=<UTC>`

Sales and inventory reports require `reports.sales`. Financial reports require
`reports.financial`. Employee activity requires `reports.employee`.

## Profit methodology

This system reports estimated profit only:

1. **Revenue**: completed-sale subtotal minus sale discount.
2. **Sales cost**: sold quantity multiplied by the product's current cost.
3. **Gross profit**: revenue minus sales cost.
4. **Operating expenses**: expenses incurred in the UTC date range.
5. **Estimated net profit**: gross profit minus operating expenses.

Tax is excluded from revenue. Revenue is not reported as profit. Historical
product cost is not preserved in sales items, so cost is an estimate using
the current catalog cost. Replace this with historical cost when procurement
receipt costing is fully implemented.
