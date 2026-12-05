from datetime import datetime, timezone
from sqlalchemy.orm import Session

from app.core.rbac import Principal
from app.models import AuditEvent
from app.repositories.procurement_repository import ProcurementRepository
from app.repositories.report_repository import ReportRepository
from app.schemas.catalog import ProductCreate
from app.schemas.procurement import PurchaseCreate, PurchaseItemCreate
from app.schemas.nlp import (
    ProductCreateCommand,
    PurchaseDraftCommand,
    StockAdjustmentCommand,
)
from app.services.catalog_service import CatalogService
from app.services.inventory_service import InventoryService
from app.services.procurement_service import ProcurementService


class NLPBoundaryError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class NLPBoundaryService:
    def __init__(self, db: Session, principal: Principal) -> None:
        self.db = db
        self.principal = principal

    def audit(self, event_type: str, resource_id: str | None, details: dict) -> None:
        self.db.add(
            AuditEvent(
                actor_user_id=self.principal.user.id,
                event_type=event_type,
                resource_type="nlp",
                resource_id=resource_id,
                details=str(details),
            )
        )

    def require_permission(self, code: str) -> None:
        if code not in self.principal.permissions:
            raise NLPBoundaryError("FORBIDDEN", f"Permission required: {code}")

    def get_sales_report(self, start: datetime, end: datetime) -> dict:
        self.require_permission("reports.sales")
        start_utc = start.astimezone(timezone.utc)
        end_utc = end.astimezone(timezone.utc)
        revenue, cost, sale_count = ReportRepository(self.db).sales_summary(
            start_utc, end_utc
        )
        expenses = ReportRepository(self.db).expenses_summary(start_utc, end_utc)
        gross_profit = revenue - cost
        return {
            "revenue": str(revenue),
            "cost": str(cost),
            "gross_profit": str(gross_profit),
            "expenses": str(expenses),
            "estimated_net_profit": str(gross_profit - expenses),
            "sale_count": sale_count,
        }

    def get_product_stock(self, product_id: str) -> dict:
        self.require_permission("inventory.read")
        balance = InventoryService(self.db).get_balance(product_id)
        return {
            "product_id": balance.product_id,
            "quantity": str(balance.quantity),
            "reserved_quantity": str(balance.reserved_quantity),
        }

    def get_low_stock_products(self) -> dict:
        self.require_permission("inventory.read")
        products = InventoryService(self.db).low_stock()
        return {
            "items": [
                {"id": product.id, "sku": product.sku, "name": product.name}
                for product in products
            ]
        }

    def create_product(self, command: ProductCreateCommand) -> dict:
        self.require_permission("catalog.write")
        if command.confirmation is not True:
            raise NLPBoundaryError("CONFIRMATION_REQUIRED", "Sensitive write requires confirmation")
        product = CatalogService(self.db).create_product(
            ProductCreate(
                sku=command.sku,
                barcode=command.barcode,
                name=command.name,
                selling_price=command.selling_price,
                cost_price=command.cost_price,
                tax_rate=command.tax_rate,
                minimum_stock=command.minimum_stock,
            ),
            self.principal,
        )
        self.audit("nlp.catalog.product.created", product.id, {"sku": product.sku})
        return {"id": product.id, "sku": product.sku, "name": product.name}

    def create_stock_adjustment(self, command: StockAdjustmentCommand) -> dict:
        self.require_permission("inventory.adjust")
        if command.confirmation is not True:
            raise NLPBoundaryError("CONFIRMATION_REQUIRED", "Sensitive write requires confirmation")
        balance, movement = InventoryService(self.db).adjust(
            command.product_id,
            command.quantity_delta,
            command.reason,
            command.idempotency_key,
            "ADJUSTMENT",
            self.principal,
        )
        self.audit(
            "nlp.inventory.adjusted",
            command.product_id,
            {
                "quantity_delta": str(command.quantity_delta),
                "movement_id": movement.id if movement is not None else None,
            },
        )
        return {
            "product_id": balance.product_id,
            "quantity": str(balance.quantity),
            "movement_id": movement.id if movement is not None else None,
        }

    def compare_supplier_prices(self, product_id: str) -> dict:
        self.require_permission("procurement.read")
        quotations = ProcurementRepository(self.db).compare_product_quotations(product_id)
        return {
            "items": [
                {
                    "supplier_id": quotation.supplier_id,
                    "supplier_sku": quotation.supplier_sku,
                    "unit_price": str(quotation.unit_price),
                }
                for quotation in quotations
            ]
        }

    def create_purchase_draft(self, command: PurchaseDraftCommand) -> dict:
        self.require_permission("procurement.write")
        if command.confirmation is not True:
            raise NLPBoundaryError("CONFIRMATION_REQUIRED", "Sensitive write requires confirmation")
        purchase = ProcurementService(self.db).create_purchase(
            PurchaseCreate(
                supplier_id=command.supplier_id,
                idempotency_key=command.idempotency_key,
                items=[
                    PurchaseItemCreate(
                        product_id=command.product_id,
                        quantity=command.quantity,
                        unit_price=command.unit_price,
                    )
                ],
            ),
            self.principal,
        )
        self.audit(
            "nlp.procurement.purchase.created",
            purchase.id,
            {"supplier_id": purchase.supplier_id, "total": str(purchase.total_amount)},
        )
        return {
            "id": purchase.id,
            "status": purchase.status.value,
            "total_amount": str(purchase.total_amount),
        }
