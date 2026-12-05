# SMART TAJIR Role-Based Access Control

## Roles

- **Owner**: complete administrative, financial, procurement, audit, and settings access.
- **Manager**: catalog, inventory, sales, reports, and procurement operations.
- **Accountant**: read-only catalog/inventory/sales and sales/financial reports.
- **Employee**: catalog and inventory reads plus sales reads/writes.

## Permission Matrix

| Permission | Owner | Manager | Accountant | Employee |
|---|---|---|---|---|
| catalog.read/write | Yes | read/write | read | read |
| inventory.read/write/adjust | Yes | read/write/adjust | read | read |
| sales.read/write/return | Yes | read/write/return | read | read/write |
| reports.sales/financial | Yes | sales/financial | sales/financial | No |
| reports.employee | Yes | No | No | No |
| procurement.read/write/approve | Yes | read/write/approve | read | No |
| users.read/write/manage | Yes | read | No | No |
| audit.read/settings.manage | Yes | No | No | No |
| expenses.write | Yes | Yes | No | No |

The source of truth is `app/core/rbac.py`. Database role and permission records
must not be treated as frontend input.

## Authorization Dependencies

Use `require_permission("permission.code")` on protected FastAPI routes. The
dependency:

1. Validates the authenticated session server-side.
2. Loads roles and permissions from SQLAlchemy relationships.
3. Returns a `Principal` when the permission is present.
4. Returns `403 FORBIDDEN` for direct unauthorized requests.

## Sensitive Role Changes

Users cannot change their own role assignments. Only users with
`users.manage` may grant or revoke roles. The final Owner role cannot be
removed. Role changes are recorded in `audit_events`.
