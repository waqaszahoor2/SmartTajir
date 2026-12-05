"""add backup queue

Revision ID: 8cfb3b564c00
Revises: 064620a09ded
Create Date: 2026-12-05 16:59:10.294186
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '8cfb3b564c00'
down_revision: Union[str, Sequence[str], None] = '064620a09ded'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('backup_queue',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('backup_id', sa.String(length=36), nullable=False),
    sa.Column('backup_metadata_id', sa.String(length=36), nullable=True),
    sa.Column('local_file_path', sa.String(length=2048), nullable=False),
    sa.Column('file_name', sa.String(length=255), nullable=False),
    sa.Column('checksum_sha256', sa.String(length=64), nullable=False),
    sa.Column('file_size', sa.Integer(), nullable=False),
    sa.Column('encryption_version', sa.String(length=20), nullable=False),
    sa.Column('status', sa.Enum('PENDING', 'UPLOADING', 'UPLOADED', 'RETRY_WAIT', 'FAILED', 'CANCELLED', name='backupqueuestatus'), nullable=False),
    sa.Column('retry_count', sa.Integer(), nullable=False),
    sa.Column('last_attempt_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_error', sa.String(length=1024), nullable=True),
    sa.Column('drive_file_id', sa.String(length=255), nullable=True),
    sa.Column('uploaded_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['backup_metadata_id'], ['backup_metadata.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('backup_id'),
    sa.UniqueConstraint('checksum_sha256'),
    sa.UniqueConstraint('file_name')
    )
    with op.batch_alter_table('backup_queue', schema=None) as batch_op:
        batch_op.create_index('ix_backup_queue_created', ['created_at'], unique=False)
        batch_op.create_index('ix_backup_queue_status', ['status'], unique=False)


def downgrade() -> None:
    raise RuntimeError(
        "SAFE DOWNGRADE REFUSED: removing the backup queue can lose pending "
        "offline uploads and their local recovery references."
    )
