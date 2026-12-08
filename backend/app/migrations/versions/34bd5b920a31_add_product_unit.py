"""add product unit

Revision ID: 34bd5b920a31
Revises: b7d1e6a4c921
Create Date: 2026-12-08
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "34bd5b920a31"
down_revision: Union[str, Sequence[str], None] = "b7d1e6a4c921"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "products",
        sa.Column("unit", sa.String(length=30), server_default="unit", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("products", "unit")
