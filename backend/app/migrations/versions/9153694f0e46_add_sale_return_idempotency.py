"""add sale return idempotency

Revision ID: 9153694f0e46
Revises: f1d01262631c
Create Date: 2026-12-05 14:25:38.586501
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '9153694f0e46'
down_revision: Union[str, Sequence[str], None] = 'f1d01262631c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('sale_returns', schema=None) as batch_op:
        batch_op.add_column(sa.Column('idempotency_key', sa.String(length=100), nullable=True))
        batch_op.create_unique_constraint('uq_sale_returns_idempotency', ['idempotency_key'])


def downgrade() -> None:
    raise RuntimeError(
        "SAFE DOWNGRADE REFUSED: removing sale return idempotency may allow "
        "duplicate refunds and destroy historical duplicate protection."
    )
