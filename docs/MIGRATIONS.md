# SMART TAJIR Database Migrations

## Configuration

Alembic is configured in `backend/alembic.ini`. The environment is in
`backend/app/migrations/env.py`, and all SQLAlchemy model metadata is imported
before migration comparison.

The database URL is resolved from `Settings.effective_database_path`. Test
commands must set `APP_ENV=test` and `TEST_DATABASE_PATH` to an isolated
temporary database.

## Safe Upgrade Procedure

1. Stop application writes and create a verified backup.
2. Review the migration diff and data impact.
3. Run `alembic upgrade head` on a copy of the database.
4. Run database tests and application health checks.
5. Apply the migration to the live database explicitly.

Never run migrations automatically during application startup.

## Safe Downgrade Policy

The initial migration intentionally refuses destructive downgrade. It does not
drop tables or delete records automatically. Future migrations must provide an
explicit, reviewed downgrade that preserves financial history. If a downgrade
cannot safely preserve data, it must raise an exception and require an
administrator-approved recovery procedure.

## Schema Drift

Detect schema drift before deployment:

```powershell
$env:APP_ENV="test"
$env:TEST_DATABASE_PATH="C:\Temp\smart_tajir_migration_check.db"
.venv\Scripts\alembic.exe check
```

The migration test suite verifies:

- Fresh database creation.
- Upgrade and head revision compatibility.
- Preservation of existing records.
- Refusal of destructive downgrade.
- Detection of schema drift.
