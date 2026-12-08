"""archive legacy procurement records

Revision ID: b7d1e6a4c921
Revises: 8cfb3b564c00
Create Date: 2026-12-08
"""

import json
from datetime import datetime, timezone
from typing import Sequence, Union
from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision: str = "b7d1e6a4c921"
down_revision: Union[str, Sequence[str], None] = "8cfb3b564c00"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


PROCUREMENT_TABLES = (
    ("supplier", "suppliers"),
    ("supplier_quotation", "supplier_quotations"),
    ("purchase", "purchases"),
    ("purchase_item", "purchase_items"),
    ("purchase_approval", "purchase_approvals"),
)


def upgrade() -> None:
    op.create_table(
        "legacy_procurement_archive",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("record_type", sa.String(length=40), nullable=False),
        sa.Column("source_id", sa.String(length=36), nullable=False),
        sa.Column("payload_json", sa.String(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "record_type",
            "source_id",
            name="uq_legacy_procurement_archive_type_source",
        ),
    )
    connection = op.get_bind()
    metadata = sa.MetaData()
    archive = sa.table(
        "legacy_procurement_archive",
        sa.column("id", sa.String()),
        sa.column("record_type", sa.String()),
        sa.column("source_id", sa.String()),
        sa.column("payload_json", sa.String()),
        sa.column("archived_at", sa.DateTime(timezone=True)),
    )
    for record_type, table_name in PROCUREMENT_TABLES:
        table = sa.Table(table_name, metadata, autoload_with=connection)
        rows = connection.execute(sa.select(table)).mappings()
        for row in rows:
            payload = dict(row)
            connection.execute(
                archive.insert().values(
                    id=str(uuid4()),
                    record_type=record_type,
                    source_id=str(payload["id"]),
                    payload_json=json.dumps(payload, default=str, sort_keys=True),
                    archived_at=datetime.now(timezone.utc),
                )
            )

    for table_name in (
        "purchase_approvals",
        "purchase_items",
        "supplier_quotations",
        "purchases",
        "suppliers",
    ):
        op.drop_table(table_name)

    permissions = sa.table(
        "permissions",
        sa.column("id", sa.String()),
        sa.column("code", sa.String()),
    )
    role_permissions = sa.table(
        "role_permissions",
        sa.column("permission_id", sa.String()),
    )
    procurement_permission_ids = sa.select(permissions.c.id).where(
        permissions.c.code.like("procurement.%")
    )
    connection.execute(
        role_permissions.delete().where(
            role_permissions.c.permission_id.in_(procurement_permission_ids)
        )
    )
    connection.execute(
        permissions.delete().where(permissions.c.code.like("procurement.%"))
    )


def downgrade() -> None:
    raise RuntimeError(
        "SAFE DOWNGRADE REFUSED: procurement tables were archived. Restore the "
        "database from a verified backup before reverting this migration."
    )
