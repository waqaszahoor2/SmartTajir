"""add audit event type index

Revision ID: 3d61dd00417a
Revises: 9153694f0e46
Create Date: 2026-12-05 14:41:59.798792
"""

from typing import Sequence, Union

from alembic import op


revision: str = '3d61dd00417a'
down_revision: Union[str, Sequence[str], None] = '9153694f0e46'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('audit_events', schema=None) as batch_op:
        batch_op.create_index('ix_audit_events_type_created', ['event_type', 'created_at'], unique=False)


def downgrade() -> None:
    raise RuntimeError(
        "SAFE DOWNGRADE REFUSED: removing the audit event index reduces audit "
        "traceability and query performance."
    )
