from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Purchase, Supplier, SupplierQuotation


class ProcurementRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_supplier(self, supplier_id: str) -> Supplier | None:
        return self.db.get(Supplier, supplier_id)

    def get_supplier_by_name(self, name: str) -> Supplier | None:
        return self.db.scalar(
            select(Supplier).where(func.lower(Supplier.name) == name.lower())
        )

    def list_suppliers(self) -> Sequence[Supplier]:
        return self.db.scalars(select(Supplier).order_by(Supplier.name)).all()

    def get_purchase(self, purchase_id: str) -> Purchase | None:
        return self.db.get(Purchase, purchase_id)

    def list_purchases(self) -> Sequence[Purchase]:
        return self.db.scalars(
            select(Purchase).order_by(Purchase.created_at.desc())
        ).all()

    def list_supplier_quotations(self, supplier_id: str) -> Sequence[SupplierQuotation]:
        return self.db.scalars(
            select(SupplierQuotation)
            .where(SupplierQuotation.supplier_id == supplier_id)
            .order_by(SupplierQuotation.unit_price)
        ).all()

    def compare_product_quotations(self, product_id: str) -> Sequence[SupplierQuotation]:
        return self.db.scalars(
            select(SupplierQuotation)
            .where(SupplierQuotation.product_id == product_id)
            .order_by(SupplierQuotation.unit_price)
        ).all()
