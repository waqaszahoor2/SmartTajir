from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Expense, Sale, SaleItem, SaleStatus
from app.models import InventoryBalance, Product


MONEY = Decimal("0.01")


class ReportRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def utc_boundaries(self, start: datetime, end: datetime) -> tuple[datetime, datetime]:
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError("Date boundaries must be timezone-aware")
        return (
            start.astimezone(timezone.utc),
            end.astimezone(timezone.utc),
        )

    def sales_summary(self, start: datetime, end: datetime) -> tuple[Decimal, Decimal, int]:
        start, end = self.utc_boundaries(start, end)
        sales = self.db.scalars(
            select(Sale).where(
                Sale.created_at >= start,
                Sale.created_at <= end,
                Sale.status == SaleStatus.COMPLETED,
            )
        ).all()
        revenue = sum(
            (sale.subtotal - sale.discount_total for sale in sales),
            Decimal("0"),
        )
        cost = Decimal("0")
        for sale in sales:
            for item in sale.items:
                cost += item.quantity * item.product.cost_price
        return revenue.quantize(MONEY), cost.quantize(MONEY), len(sales)

    def expenses_summary(self, start: datetime, end: datetime) -> Decimal:
        start, end = self.utc_boundaries(start, end)
        amount = self.db.scalar(
            select(func.coalesce(func.sum(Expense.amount), Decimal("0"))).where(
                Expense.incurred_at >= start,
                Expense.incurred_at <= end,
            )
        )
        return Decimal(amount).quantize(MONEY)

    def top_products(self, start: datetime, end: datetime, limit: int = 10):
        start, end = self.utc_boundaries(start, end)
        rows = self.db.execute(
            select(
                Product.id,
                Product.name,
                Product.sku,
                func.sum(SaleItem.quantity).label("quantity"),
                func.sum(SaleItem.line_total).label("sales_value"),
            )
            .join(SaleItem, SaleItem.product_id == Product.id)
            .join(Sale, Sale.id == SaleItem.sale_id)
            .where(
                Sale.created_at >= start,
                Sale.created_at <= end,
                Sale.status == SaleStatus.COMPLETED,
            )
            .group_by(Product.id, Product.name, Product.sku)
            .order_by(func.sum(SaleItem.quantity).desc())
            .limit(limit)
        ).all()
        return [
            {
                "product_id": row.id,
                "name": row.name,
                "sku": row.sku,
                "quantity": str(Decimal(row.quantity).normalize()),
                "sales_value": str(Decimal(row.sales_value).quantize(MONEY)),
            }
            for row in rows
        ]

    def inventory_status(self):
        rows = self.db.execute(
            select(
                Product.id,
                Product.name,
                Product.sku,
                Product.minimum_stock,
                func.coalesce(InventoryBalance.quantity, Decimal("0")).label("quantity"),
            )
            .outerjoin(
                InventoryBalance,
                InventoryBalance.product_id == Product.id,
            )
            .order_by(Product.name)
        ).all()
        return [
            {
                "product_id": row.id,
                "name": row.name,
                "sku": row.sku,
                "quantity": str(row.quantity),
                "minimum_stock": str(row.minimum_stock),
                "low_stock": row.quantity <= row.minimum_stock,
            }
            for row in rows
        ]
