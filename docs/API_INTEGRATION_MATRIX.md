# SMART TAJIR — Frontend-to-Backend API Integration Matrix (Phase 5)

**Frontend API Client:** `frontend/client/src/api.ts` (`apiRequest<T>('/api/v1' + path)`)  
**Auth Transport:** `credentials: 'include'` (`smart_tajir_session` HttpOnly cookie) + `X-CSRF-Token` header (from `smart_tajir_csrf` cookie) on mutating requests.

---

## 1. Active Frontend-to-Backend Integrations

| # | Frontend Component | API Service Call | Backend Route | Method | Auth / Permission | Request Schema / Params | Response Schema / Shape | Status / Mismatch Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | `LoginPage` (`App.tsx`) | `apiRequest('/auth/login', { method: 'POST', csrf: false })` | `/api/v1/auth/login` | `POST` | Public (rate-limited) | `{ username, password }` (`LoginRequest`) | `{ csrf_token }` (`AuthResponse`) + Set-Cookie | **MATCH** (verified in contract & E2E) |
| 2 | `LoginPage` (`App.tsx`) | `apiRequest('/auth/setup-owner', { method: 'POST', csrf: false })` | `/api/v1/auth/setup-owner` | `POST` | Public (first-user bootstrap; localhost in prod) | `{ username, password }` (`OwnerSetupRequest`, min 12 chars) | `{ csrf_token }` (`AuthResponse`) + Set-Cookie | **MATCH** |
| 3 | `App` / `LoginPage` (`App.tsx`) | `apiRequest<AuthUser>('/auth/me')` | `/api/v1/auth/me` | `GET` | `smart_tajir_session` cookie | None | `{ id, username, status, roles }` (`AuthUserResponse`) | **MATCH** |
| 4 | `App` (`App.tsx`) | `apiRequest('/auth/logout', { method: 'POST' })` | `/api/v1/auth/logout` | `POST` | Session + CSRF | None | `{ ok: boolean }` | **MATCH** |
| 5 | `DashboardPage` (`pages.tsx`) | `apiRequest<Sale[]>('/pos/sales')` | `/api/v1/pos/sales` | `GET` | `sales.read` | None | `[{ id, status, subtotal, discount_total, tax_total, total_amount, created_at }]` | **MATCH** |
| 6 | `DashboardPage` (`pages.tsx`) | `apiRequest<{ items: InventoryRow[] }>('/inventory/balances')` | `/api/v1/inventory/balances` | `GET` | `inventory.read` | None | `{ items: [{ product_id, name, sku, quantity, minimum_stock, low_stock }] }` | **MATCH** |
| 7 | `ProductsPage` (`pages.tsx`) | `apiRequest<{ items: Product[] }>('/catalog/products?page_size=100')` | `/api/v1/catalog/products` | `GET` | `catalog.read` | Query: `page_size=100` | `{ items: Product[], total, page, page_size }` | **PARTIAL** — Frontend ignores `total`/`page` (caps at 100, client-side search only) |
| 8 | `ProductsPage` (`pages.tsx`) | `apiRequest<Category[]>('/catalog/categories')` | `/api/v1/catalog/categories` | `GET` | `catalog.read` | None | `CategoryResponse[]` | **MATCH** |
| 9 | `ProductsPage` (`pages.tsx`) | `apiRequest<Product>('/catalog/products', { method: 'POST' })` | `/api/v1/catalog/products` | `POST` | `catalog.write` + CSRF | `{ sku, name, unit, selling_price, cost_price, tax_rate, minimum_stock, category_id, is_active }` | `ProductResponse` | **PARTIAL** — Frontend omits optional `barcode` field |
| 10 | `CategoriesPage` (`pages.tsx`) | `apiRequest<Category[]>('/catalog/categories')` | `/api/v1/catalog/categories` | `GET` | `catalog.read` | None | `CategoryResponse[]` | **MATCH** |
| 11 | `CategoriesPage` (`pages.tsx`) | `apiRequest<Category>('/catalog/categories', { method: 'POST' })` | `/api/v1/catalog/categories` | `POST` | `catalog.write` + CSRF | `{ name, is_active: true }` | `CategoryResponse` | **MATCH** |
| 12 | `InventoryPage` (`pages.tsx`) | `apiRequest<{ items: InventoryRow[] }>('/inventory/balances')` | `/api/v1/inventory/balances` | `GET` | `inventory.read` | None | `{ items: InventoryRow[] }` | **MATCH** |
| 13 | `InventoryPage` (`pages.tsx`) | `apiRequest('/inventory/adjustments/' + productId, { method: 'POST' })` | `/api/v1/inventory/adjustments/{product_id}` | `POST` | `inventory.adjust` + CSRF | `{ quantity_delta, reason, idempotency_key }` | `InventoryBalanceResponse` | **MATCH** |
| 14 | `PosPage` (`pages.tsx`) | `apiRequest<{ items: Product[] }>('/catalog/products?is_active=true&page_size=100')` | `/api/v1/catalog/products` | `GET` | `catalog.read` | Query: `is_active=true&page_size=100` | `{ items: Product[], total, page, page_size }` | **PARTIAL** — Capped at 100 products; no search/pagination |
| 15 | `PosPage` (`pages.tsx`) | `apiRequest<{ items: Customer[] }>('/customers?is_active=true&page_size=100')` | `/api/v1/customers` | `GET` | `sales.read` | Query: `is_active=true&page_size=100` | `{ items: Customer[], total, page, page_size }` | **PARTIAL** — Capped at 100 customers |
| 16 | `PosPage` (`pages.tsx`) | `apiRequest<SaleResult>('/pos/sales', { method: 'POST' })` | `/api/v1/pos/sales` | `POST` | `sales.write` + CSRF | `{ customer_id, items: [{ product_id, quantity }], idempotency_key, payments: [] }` | `SaleResponse` (`SaleResult`) | **MATCH** |
| 17 | `PosPage` (`pages.tsx`) | `apiRequest('/pos/sales/' + id + '/payments', { method: 'POST' })` | `/api/v1/pos/sales/{sale_id}/payments` | `POST` | `sales.write` + CSRF | `{ method, amount, idempotency_key }` | `{ id, method, status, amount }` | **MATCH** |
| 18 | `SalesPage` (`pages.tsx`) | `apiRequest<Sale[]>('/pos/sales')` | `/api/v1/pos/sales` | `GET` | `sales.read` | None | `Sale[]` | **MATCH** |
| 19 | `CustomersPage` (`pages.tsx`) | `apiRequest<{ items: Customer[] }>('/customers?page_size=100')` | `/api/v1/customers` | `GET` | `sales.read` | Query: `page_size=100` | `{ items: Customer[], total, page, page_size }` | **PARTIAL** — Capped at 100; no search/pagination |
| 20 | `CustomersPage` (`pages.tsx`) | `apiRequest<Customer>('/customers', { method: 'POST' })` | `/api/v1/customers` | `POST` | `sales.write` + CSRF | `{ name, phone, email, is_active: true }` | `CustomerResponse` | **PARTIAL** — Empty `phone`/`email` sent as `""` instead of `null` |
| 21 | `ExpensesPage` (`pages.tsx`) | `apiRequest<{ items: Expense[] }>('/expenses?page_size=100')` | `/api/v1/expenses` | `GET` | `reports.financial` | Query: `page_size=100` | `{ items: Expense[], total, page, page_size }` | **MATCH** |
| 22 | `ExpensesPage` (`pages.tsx`) | `apiRequest<Expense>('/expenses', { method: 'POST' })` | `/api/v1/expenses` | `POST` | `expenses.write` + CSRF | `{ category, amount, description, incurred_at }` | `ExpenseResponse` | **MISMATCH (RBAC UI)** — Frontend hides form unless `Owner`, but backend `expenses.write` is also granted to `Manager` |
| 23 | `ReportsPage` (`pages.tsx`) | `apiRequest<SalesReport>('/reports/sales/' + period)` | `/api/v1/reports/sales/{daily\|weekly\|monthly}` | `GET` | `reports.sales` | Path: `daily` \| `weekly` \| `monthly` | `{ revenue, cost, gross_profit, expenses, estimated_net_profit, sale_count }` | **MISMATCH (Schema)** — Frontend expects optional `profit_methodology`, which backend only returns on `/reports/sales`, not `/reports/sales/{period}` |
| 24 | `EmployeesPage` (`pages.tsx`) | `apiRequest<{ items: UserRecord[] }>('/auth/users')` | `/api/v1/auth/users` | `GET` | `users.read` | None | `{ items: [{ id, username, status, roles }] }` | **MATCH** |
| 25 | `EmployeesPage` (`pages.tsx`) | `apiRequest('/auth/users', { method: 'POST' })` | `/api/v1/auth/users` | `POST` | `users.manage` + CSRF | `{ username, password, role }` | `{ id, username, status, roles }` | **MATCH** |
| 26 | `SettingsPage` (`pages.tsx`) | `apiRequest<StoreSettings>('/settings')` | `/api/v1/settings` | `GET` | `catalog.read` | None | `{ name, city, address, tax_rate }` | **MATCH** |
| 27 | `SettingsPage` (`pages.tsx`) | `apiRequest<StoreSettings>('/settings', { method: 'PATCH' })` | `/api/v1/settings` | `PATCH` | `settings.manage` + CSRF | `{ name, city, address, tax_rate }` | `{ name, city, address, tax_rate }` | **MATCH** |
| 28 | `BackupsPage` (`pages.tsx`) | `apiRequest<{ items: BackupRecord[] }>('/backups')` | `/api/v1/backups` | `GET` | `settings.manage` | None | `{ items: BackupRecord[] }` | **MATCH** |
| 29 | `BackupsPage` (`pages.tsx`) | `apiRequest('/backups', { method: 'POST' })` | `/api/v1/backups` | `POST` | `settings.manage` + CSRF | None | `{ id, file_name, checksum_sha256, size_bytes, algorithm }` | **MATCH** |

---

## 2. Backend Endpoints With No Frontend Integration

The following backend endpoints exist and are not called by `frontend/client/src/`:

- **Health & DB:** `GET /api/v1/health`, `GET /api/v1/database/health`
- **Auth & Sessions:** `GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/{session_id}`, `POST /api/v1/auth/users/{user_id}/roles/{role_name}`, `DELETE /api/v1/auth/users/{user_id}/roles/{role_name}`
- **Catalog:** `PATCH /api/v1/catalog/categories/{category_id}`, `GET /api/v1/catalog/products/{product_id}`, `PATCH /api/v1/catalog/products/{product_id}`
- **Inventory:** `GET /api/v1/inventory/balances/{product_id}`, `POST /api/v1/inventory/reconcile/{product_id}`, `GET /api/v1/inventory/movements/{product_id}`, `GET /api/v1/inventory/low-stock`, `GET /api/v1/inventory/valuation`
- **POS:** `GET /api/v1/pos/sales/{sale_id}`, `POST /api/v1/pos/sales/{sale_id}/returns`, `POST /api/v1/pos/sales/{sale_id}/cancel`
- **Customers & Expenses:** `PATCH /api/v1/customers/{customer_id}`, `GET /api/v1/customers/{customer_id}/purchases`, `PATCH /api/v1/expenses/{expense_id}`
- **Reports:** `GET /api/v1/reports/sales` (custom date range), `GET /api/v1/reports/products/top`, `GET /api/v1/reports/inventory`, `GET /api/v1/reports/employee-activity`
- **Backups:** `POST /api/v1/backups/{file_name}/restore-target`, `POST /api/v1/backups/{file_name}/restore-production`, `GET /api/v1/backups/drive/status`, `POST /api/v1/backups/drive/authorize`, `GET /api/v1/backups/drive/callback`, `POST /api/v1/backups/{file_name}/drive`, `POST /api/v1/backups/retention/apply`, `GET /api/v1/backups/queue`
- **NLP:** `GET /api/v1/nlp/sales-report`, `GET /api/v1/nlp/products/{product_id}/stock`, `GET /api/v1/nlp/low-stock`, `POST /api/v1/nlp/products`, `POST /api/v1/nlp/stock-adjustments`, `GET /api/v1/nlp/audit` (**0% frontend integration; `nlp_engine/` is not wired to backend or frontend**).
