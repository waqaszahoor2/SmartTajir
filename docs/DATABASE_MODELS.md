# SMART TAJIR Database Models

## Ownership

These SQLAlchemy 2.x models describe backend persistence. Schema changes are
managed by Alembic migrations; application code does not create tables at
request time.

## Entity Groups

### Identity

`User`, `Role`, `Permission`, `UserRole`, `RolePermission`, and `Session`
represent server-managed authentication and authorization data.

### Retail

`Category`, `Product`, `InventoryBalance`, and `StockMovement` represent
catalog and stock state. Products include a unit of measure, and stock
movements preserve quantity history.

### Sales

`Sale`, `SaleItem`, `Payment`, `Receipt`, `SaleReturn`, and `SaleReturnItem`
preserve sale totals and line-level historical prices.

### Other

`Customer`, `Expense`, `AuditEvent`, `BackupMetadata`, `BusinessSettings`,
and `LegacyProcurementArchive` cover operational customers, expenses, audit,
backup metadata, local configuration, and archived legacy procurement data.

## Relationships

- A user can have multiple roles and sessions.
- A role can have multiple permissions.
- A category can contain products and child categories.
- A product has one inventory balance and many stock movements.
- A sale has multiple items and payments.
- A sale return references the original sale and return line items.
- A stock movement and audit event may reference the actor user.
- Legacy supplier, quotation, purchase, item, and approval rows are preserved
  as JSON records in `legacy_procurement_archive`; they are not active features.

## Financial Record Preservation

Monetary values use `Numeric(18, 2)`, while stock quantities use
`Numeric(18, 3)`. Sale and receipt records retain server-calculated values
rather than recalculating historical totals from mutable product prices.

## Deletion Policies

- User, role, and permission junction records: cascade delete only when the
  parent identity record is explicitly removed.
- Audit events: no routine deletion. Retention is a later policy.
- Sales, sale lines, payments, and stock movements: restrict deletion to
  preserve financial and inventory history.
- Categories and customers: retain inactive records where possible.
- Backup metadata: retain until the documented backup-retention policy removes
  it with a corresponding backup file.
- Legacy procurement records are archived before their active tables are
  removed. The migration refuses downgrade; restore a verified backup to
  return to the previous schema.

## Branch Preparation

Operational models include nullable `branch_id` fields for future branch
support. This initial phase does not implement branch routing, synchronization,
or remote branch databases. SQLite remains unsuitable as a shared primary
database across remote branches.

## Offline Readiness

Persistent offline client storage and API synchronization are not implemented.
There are no device registrations or leases, server change cursors,
operation-deduplication records for offline sales, tombstones, or version-based
conflict records for customer and expense edits. The existing inventory and
sales records support online transactions only; adding offline synchronization
requires an explicit sync contract and migrations before clients queue writes.

The approved design is single-store and multi-device, with a 12-hour offline
authorization lease, read-only cached access after lease expiry, and a
server-revocable identity per app installation. Native clients will use
platform secure storage; the web cache will contain minimal customer data and
rely on browser/OS profile protection. These are approved design constraints,
not implemented model fields or sync behavior.
