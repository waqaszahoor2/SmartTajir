import enum
from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, new_uuid, utc_now

if TYPE_CHECKING:
    from app.models.retail import Product


class SaleStatus(str, enum.Enum):
    DRAFT = "draft"
    COMPLETED = "completed"
    VOIDED = "voided"


class PaymentStatus(str, enum.Enum):
    PENDING = "pending"
    COMPLETED = "completed"
    FAILED = "failed"
    REFUNDED = "refunded"


class Sale(Base):
    __tablename__ = "sales"
    __table_args__ = (
        CheckConstraint("subtotal >= 0", name="ck_sales_subtotal"),
        CheckConstraint("discount_total >= 0", name="ck_sales_discount"),
        CheckConstraint("tax_total >= 0", name="ck_sales_tax"),
        CheckConstraint("total_amount >= 0", name="ck_sales_total"),
        Index("ix_sales_created_branch", "branch_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    customer_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("customers.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[SaleStatus] = mapped_column(default=SaleStatus.COMPLETED)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    discount_total: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0"))
    tax_total: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0"))
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(100), unique=True, nullable=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    items: Mapped[list["SaleItem"]] = relationship(back_populates="sale")
    payments: Mapped[list["Payment"]] = relationship(back_populates="sale")
    receipt: Mapped[Optional["Receipt"]] = relationship(back_populates="sale", uselist=False)
    returns: Mapped[list["SaleReturn"]] = relationship(back_populates="sale")


class SaleItem(Base):
    __tablename__ = "sale_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_sale_items_quantity"),
        CheckConstraint("unit_price >= 0", name="ck_sale_items_unit_price"),
        CheckConstraint("line_total >= 0", name="ck_sale_items_line_total"),
        UniqueConstraint("sale_id", "line_number", name="uq_sale_items_line"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    sale_id: Mapped[str] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"))
    product_id: Mapped[str] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"))
    line_number: Mapped[int]
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 3))
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    discount_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0"))
    line_total: Mapped[Decimal] = mapped_column(Numeric(18, 2))

    sale: Mapped["Sale"] = relationship(back_populates="items")
    product: Mapped["Product"] = relationship(back_populates="sale_items")


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount >= 0", name="ck_payments_amount"),
        Index("ix_payments_sale_status", "sale_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    sale_id: Mapped[str] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"))
    method: Mapped[str] = mapped_column(String(50))
    status: Mapped[PaymentStatus] = mapped_column(default=PaymentStatus.COMPLETED)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    reference: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(100), unique=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    sale: Mapped["Sale"] = relationship(back_populates="payments")


class Receipt(Base):
    __tablename__ = "receipts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    sale_id: Mapped[str] = mapped_column(
        ForeignKey("sales.id", ondelete="RESTRICT"), unique=True
    )
    receipt_number: Mapped[str] = mapped_column(String(100), unique=True)
    snapshot: Mapped[str] = mapped_column(String())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    sale: Mapped["Sale"] = relationship(back_populates="receipt")


class SaleReturn(Base):
    __tablename__ = "sale_returns"
    __table_args__ = (
        CheckConstraint("refund_amount >= 0", name="ck_sale_returns_refund"),
        Index("ix_sale_returns_sale_created", "sale_id", "created_at"),
        UniqueConstraint("idempotency_key", name="uq_sale_returns_idempotency"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    idempotency_key: Mapped[Optional[str]] = mapped_column(
        String(100), unique=True, nullable=True
    )
    branch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    sale_id: Mapped[str] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"))
    refund_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    approved_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    sale: Mapped["Sale"] = relationship(back_populates="returns")
    items: Mapped[list["SaleReturnItem"]] = relationship(back_populates="sale_return")


class SaleReturnItem(Base):
    __tablename__ = "sale_return_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_sale_return_items_quantity"),
        UniqueConstraint("sale_return_id", "sale_item_id", name="uq_sale_return_item"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    sale_return_id: Mapped[str] = mapped_column(
        ForeignKey("sale_returns.id", ondelete="RESTRICT")
    )
    sale_item_id: Mapped[str] = mapped_column(
        ForeignKey("sale_items.id", ondelete="RESTRICT")
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 3))
    refund_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))

    sale_return: Mapped["SaleReturn"] = relationship(back_populates="items")
