# SMART TAJIR — Performance & Concurrency Test Report (Phases 9 & 10)

**Test Environment:** Isolated local Windows 11 host, Python 3.12.10, Uvicorn (`127.0.0.1:8014`), SQLite (`WAL` mode enabled, `PRAGMA foreign_keys=ON`, `NullPool`, `busy_timeout=5000ms`), temporary database (`smart_tajir_qa_perf.db`).  
**Scope Note:** Results reflect local single-machine behavior and do not represent multi-node production capacity.

---

## 1. Phase 9 — Concurrency & Data Consistency Results

| Test ID | Scenario | Expected Result | Actual Result | Status |
|---|---|---|---|---|
| `CONC-01` | Two concurrent users attempt to sell 4 units each when stock is 5 | One succeeds (`200`, balance `1.000`); second rejected cleanly (`409 INSUFFICIENT_STOCK`); no overselling | One succeeded (`200`), final balance `1.000` (no oversell); **second returned `500 INTERNAL_SERVER_ERROR`** instead of `409` | **FAIL** |
| `CONC-02` | Two simultaneous stock adjustments (`+5` and `+7` from `10`) | Both succeed (`200`), final balance `22.000` with no lost updates | Both returned `200`, final balance `22.000` | **PASS** |
| `CONC-03` | Two concurrent requests creating the same unique SKU | One succeeds (`200`), second rejected with `409 DUPLICATE_SKU` | One succeeded (`200`), **second returned `500 INTERNAL_SERVER_ERROR`** (unhandled `IntegrityError`) | **FAIL** |
| `CONC-04` | Concurrent POS sale (`-3`) and stock adjustment (`+10`) from `10` | Both succeed, final balance `17.000` | Both returned `200`, final balance `17.000` | **PASS** |
| `CONC-05` | Idempotent retry on `POST /api/v1/pos/sales` with identical `idempotency_key` | Both return `200` with same `sale.id`; inventory deducted once | Both returned `200`, `same_id=True`, balance `16.000` | **PASS** |

### Concurrency & SQLite Observations
- **Lock Release Before Commit:** `InventoryService` and `POSService` maintain separate in-process `threading.Lock` dictionaries (`inventory_service._product_locks` vs `pos_service._product_locks`), and both release locks *before* `get_db_session()` commits the SQLite transaction. Under concurrent writes, SQLite serialization or `IntegrityError` surfaces as HTTP `500` instead of `409`.
- **Single-Process Lock:** `Database._acquire_instance_lock()` enforces one backend process per SQLite file; multi-worker Uvicorn (`--workers > 1`) is unsupported by design.

---

## 2. Phase 10 — Performance Test Results

**Synthetic Dataset:** 1,000 products, 100 inventory-tracked items, 100 completed sales, 50 operating expenses (seeded in `67.03s`).  
**Workload:** 20 sequential HTTP requests per endpoint via `httpx.Client`.

| Endpoint | Requests | Avg (ms) | Min (ms) | Max (ms) | Errors | Timeouts |
|---|---|---|---|---|---|---|
| `GET /api/v1/catalog/products?page_size=100` | 20 | 24.77 | 22.41 | 32.66 | 0 | 0 |
| `GET /api/v1/catalog/products?q=0500` | 20 | 24.26 | 21.45 | 34.44 | 0 | 0 |
| `GET /api/v1/inventory/balances` | 20 | 43.17 | 36.04 | 89.16 | 0 | 0 |
| `GET /api/v1/pos/sales` | 20 | 27.82 | 20.50 | 56.72 | 0 | 0 |
| `GET /api/v1/reports/sales/monthly` | 20 | 213.71 | 114.17 | 441.78 | 0 | 0 |

### Performance Observations
- Catalog, inventory, and POS list endpoints respond in `< 50ms` on average with 1,000 products.
- `GET /api/v1/reports/sales/monthly` averages `213.71ms` (max `441.78ms`) with only 100 sales, indicating heavier aggregation/query overhead that should be monitored as sales volume grows.
- Frontend `ProductsPage`, `PosPage`, and `CustomersPage` cap fetches at `page_size=100` with no pagination UI, meaning catalogs >100 items are truncated in the UI.
