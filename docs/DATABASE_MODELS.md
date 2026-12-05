# SMART TAJIR Database Models

## Ownership

These SQLAlchemy 2.x models are the backend-only persistence contract. They do
not create API endpoints or run migrations. Live database creation is
controlled by Prompt 3's database service.

## Entity Groups

### Identity

`User`, `Role`, `Permission`, `UserRole`, `RolePermission`, and `Session`
represent server-managed authentication and authorization data.

### Retail

`Category`, `Product`, `InventoryBalance`, and `StockMovement` represent
catalog and stock state. Stock movements preserve quantity history.

### Sales

`Sale`, `SaleItem`, `Payment`, `Receipt`, `SaleReturn`, and `SaleReturnItem`
preserve sale totals and line-level historical prices.

### Procurement

`Supplier`, `SupplierQuotation`, `Purchase`, `PurchaseItem`, and
`PurchaseApproval` preserve purchasing and approval history.

### Other

`Customer`, `Expense`, `AuditEvent`, `BackupMetadata`, and `BusinessSettings`
cover operational customers, expenses, audit, backup metadata, and local
configuration.

## Relationships

- A user can have multiple roles and sessions.
- A role can have multiple permissions.
- A category can contain products and child categories.
- A product has one inventory balance and many stock movements.
- A sale has multiple items and payments.
- A sale return references the original sale and return line items.
- A purchase belongs to a supplier and has purchase lines and approvals.
- A stock movement and audit event may reference the actor user.

## Financial Record Preservation

Monetary values use `Numeric(18, 2)`, while stock quantities use
`Numeric(18, 3)`. Sale, purchase, and receipt records retain server-calculated
values rather than recalculating historical totals from mutable product prices.

## Deletion Policies

- User, role, and permission junction records: cascade delete only when the
  parent identity record is explicitly removed.
- Audit events: no routine deletion. Retention is a later policy.
- Sales, sale lines, payments, purchases, stock movements, and purchase lines:
  restrict deletion to preserve financial and inventory history.
- Categories and customers: retain inactive records where possible.
- Backup metadata: retain until the documented backup-retention policy removes
  it with a corresponding backup file.

## Branch Preparation

Operational models include nullable `branch_id` fields for future branch
support. This initial phase does not implement branch routing, synchronization,
or remote branch databases. SQLite remains unsuitable as a shared primary
database across remote branches.
