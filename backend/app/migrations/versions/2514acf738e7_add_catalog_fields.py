"""add catalog fields

Revision ID: 2514acf738e7
Revises: 0263e583728b
Create Date: 2026-12-05 14:15:03.104794
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '2514acf738e7'
down_revision: Union[str, Sequence[str], None] = '0263e583728b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('categories', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                'is_active',
                sa.Boolean(),
                nullable=False,
                server_default=sa.text('1'),
            )
        )

    with op.batch_alter_table('products', schema=None) as batch_op:
        batch_op.add_column(sa.Column('barcode', sa.String(length=100), nullable=True))
        batch_op.add_column(
            sa.Column(
                'tax_rate',
                sa.Numeric(precision=5, scale=2),
                nullable=False,
                server_default=sa.text('0'),
            )
        )
        batch_op.add_column(
            sa.Column(
                'minimum_stock',
                sa.Numeric(precision=18, scale=3),
                nullable=False,
                server_default=sa.text('0'),
            )
        )
        batch_op.create_unique_constraint('uq_products_barcode', ['barcode'])
        batch_op.create_check_constraint(
            'ck_products_tax_rate',
            'tax_rate >= 0',
        )
        batch_op.create_check_constraint(
            'ck_products_minimum_stock',
            'minimum_stock >= 0',
        )

    with op.batch_alter_table('categories', schema=None) as batch_op:
        batch_op.alter_column('is_active', server_default=None)
    with op.batch_alter_table('products', schema=None) as batch_op:
        batch_op.alter_column('tax_rate', server_default=None)
        batch_op.alter_column('minimum_stock', server_default=None)


def downgrade() -> None:
    raise RuntimeError(
        "SAFE DOWNGRADE REFUSED: removing catalog fields may destroy SKU, "
        "barcode, tax, and stock configuration data."
    )
