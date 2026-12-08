import enum
from datetime import datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, new_uuid, utc_now


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_events_actor_created", "actor_user_id", "created_at"),
        Index("ix_audit_events_resource", "resource_type", "resource_id"),
        Index("ix_audit_events_type_created", "event_type", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    actor_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(100))
    resource_type: Mapped[str] = mapped_column(String(100))
    resource_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    details: Mapped[Optional[str]] = mapped_column(String(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Customer(Base):
    __tablename__ = "customers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    phone: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_expenses_amount"),
        Index("ix_expenses_branch_created", "branch_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    category: Mapped[str] = mapped_column(String(100))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    description: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    incurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class BackupMetadata(Base):
    __tablename__ = "backup_metadata"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    file_name: Mapped[str] = mapped_column(String(255), unique=True)
    checksum_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    encryption_algorithm: Mapped[str] = mapped_column(String(50))
    size_bytes: Mapped[int]
    drive_file_id: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )
    drive_uploaded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class BackupQueueStatus(str, enum.Enum):
    PENDING = "pending"
    UPLOADING = "uploading"
    UPLOADED = "uploaded"
    RETRY_WAIT = "retry_wait"
    FAILED = "failed"
    CANCELLED = "cancelled"


class BackupQueue(Base):
    __tablename__ = "backup_queue"
    __table_args__ = (
        Index("ix_backup_queue_status", "status"),
        Index("ix_backup_queue_created", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    backup_id: Mapped[str] = mapped_column(String(36), unique=True)
    backup_metadata_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("backup_metadata.id", ondelete="CASCADE"), nullable=True
    )
    local_file_path: Mapped[str] = mapped_column(String(2048))
    file_name: Mapped[str] = mapped_column(String(255), unique=True)
    checksum_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    file_size: Mapped[int]
    encryption_version: Mapped[str] = mapped_column(String(20), default="aes-256-gcm-v1")
    status: Mapped[BackupQueueStatus] = mapped_column(
        default=BackupQueueStatus.PENDING
    )
    retry_count: Mapped[int] = mapped_column(default=0)
    last_attempt_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_error: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    drive_file_id: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )
    uploaded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class BusinessSettings(Base):
    __tablename__ = "business_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    key: Mapped[str] = mapped_column(String(100), unique=True)
    value: Mapped[str] = mapped_column(String())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )


class LegacyProcurementArchive(Base):
    __tablename__ = "legacy_procurement_archive"
    __table_args__ = (
        UniqueConstraint(
            "record_type",
            "source_id",
            name="uq_legacy_procurement_archive_type_source",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    record_type: Mapped[str] = mapped_column(String(40))
    source_id: Mapped[str] = mapped_column(String(36))
    payload_json: Mapped[str] = mapped_column(String())
    archived_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
