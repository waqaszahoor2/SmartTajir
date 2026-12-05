import json
from decimal import Decimal, ROUND_HALF_UP
from threading import Lock

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import (
    AuditEvent,
    InventoryBalance,
    Product,
    Purchase,
    PurchaseApproval,
    PurchaseItem,
    PurchaseStatus,
    StockMovement,
    Supplier,
    SupplierQuotation,
)
from app.schemas.procurement import (
    PurchaseApprovalCreate,
    PurchaseCreate,
    PurchaseReceiveCreate,
    SupplierCreate,
    SupplierQuotationCreate,
    SupplierUpdate,
)


MONEY = Decimal("0.01")
_purchase_locks: dict[str, Lock] = {}
_locks_guard = Lock()


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY, rounding=ROUND_HALF_UP)


def get_purchase_lock(purchase_id: str) -> Lock:
    with _locks_guard:
        return _purchase_locks.setdefault(purchase_id, Lock())


class ProcurementService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def audit(
        self,
        principal: Principal,
        event_type: str,
        resource_id: str,
        details: dict,
    ) -> None:
        self.db.add(
            AuditEvent(
                actor_user_id=principal.user.id,
                event_type=event_type,
                resource_type="procurement",
                resource_id=resource_id,
                details=json.dumps(details, default=str, sort_keys=True),
            )
        )

    def create_supplier(
        self,
        payload: SupplierCreate,
        principal: Principal,
    ) -> Supplier:
        name = payload.name.strip()
        existing = self.db.scalar(
            select(Supplier).where(Supplier.name.ilike(name))
        )
        if existing is not None:
            raise AppError("DUPLICATE_SUPPLIER", "Supplier already exists", 409)
        supplier = Supplier(
            name=name,
            contact_name=payload.contact_name,
            phone=payload.phone,
            email=payload.email,
            is_active=payload.is_active,
        )
        self.db.add(supplier)
        self.db.flush()
        self.audit(
            principal,
            "procurement.supplier.created",
            supplier.id,
            {"name": supplier.name},
        )
        return supplier

    def update_supplier(
        self,
        supplier_id: str,
        payload: SupplierUpdate,
        principal: Principal,
    ) -> Supplier:
        supplier = self.db.get(Supplier, supplier_id)
        if supplier is None:
            raise AppError("SUPPLIER_NOT_FOUND", "Supplier not found", 404)
        if payload.name is not None:
            name = payload.name.strip()
            existing = self.db.scalar(
                select(Supplier).where(
                    Supplier.name.ilike(name),
                    Supplier.id != supplier.id,
                )
            )
            if existing is not None:
                raise AppError("DUPLICATE_SUPPLIER", "Supplier already exists", 409)
            supplier.name = name
        for field in ("contact_name", "phone", "email", "is_active"):
            value = getattr(payload, field)
            if value is not None:
                setattr(supplier, field, value)
        self.db.flush()
        self.audit(
            principal,
            "procurement.supplier.updated",
            supplier.id,
            {"name": supplier.name},
        )
        return supplier

    def create_quotation(
        self,
        payload: SupplierQuotationCreate,
        principal: Principal,
    ) -> SupplierQuotation:
        supplier = self.db.get(Supplier, payload.supplier_id)
        if supplier is None:
            raise AppError("SUPPLIER_NOT_FOUND", "Supplier not found", 404)
        product = self.db.get(Product, payload.product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
        quotation = SupplierQuotation(
            supplier_id=supplier.id,
            product_id=product.id,
            supplier_sku=payload.supplier_sku,
            unit_price=payload.unit_price,
        )
        self.db.add(quotation)
        self.db.flush()
        self.audit(
            principal,
            "procurement.quotation.created",
            quotation.id,
            {
                "supplier_id": supplier.id,
                "product_id": product.id,
                "unit_price": str(money(payload.unit_price)),
            },
        )
        return quotation

    def create_purchase(
        self,
        payload: PurchaseCreate,
        principal: Principal,
    ) -> Purchase:
        existing = self.db.scalar(
            select(Purchase).where(
                Purchase.idempotency_key == payload.idempotency_key
            )
        )
        if existing is not None:
            if existing.supplier_id != payload.supplier_id:
                raise AppError(
                    "IDEMPOTENCY_KEY_CONFLICT",
                    "Idempotency key belongs to a different purchase",
                    409,
                )
            return existing

        supplier = self.db.get(Supplier, payload.supplier_id)
        if supplier is None:
            raise AppError("SUPPLIER_NOT_FOUND", "Supplier not found", 404)

        purchase = Purchase(
            supplier_id=supplier.id,
            status=PurchaseStatus.DRAFT,
            total_amount=Decimal("0"),
            idempotency_key=payload.idempotency_key,
            created_by_user_id=principal.user.id,
        )
        self.db.add(purchase)
        self.db.flush()

        total = Decimal("0")
        seen_products: set[str] = set()
        for line_number, item in enumerate(payload.items, start=1):
            if item.product_id in seen_products:
                raise AppError(
                    "DUPLICATE_PURCHASE_LINE",
                    "A product can appear only once in a purchase draft",
                    422,
                )
            seen_products.add(item.product_id)
            product = self.db.get(Product, item.product_id)
            if product is None:
                raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
            line_total = money(item.quantity * item.unit_price)
            total += line_total
            self.db.add(
                PurchaseItem(
                    purchase_id=purchase.id,
                    product_id=product.id,
                    line_number=line_number,
                    quantity=item.quantity,
                    unit_price=money(item.unit_price),
                    line_total=line_total,
                )
            )
        purchase.total_amount = money(total)
        self.audit(
            principal,
            "procurement.purchase.created",
            purchase.id,
            {"supplier_id": supplier.id, "total": str(purchase.total_amount)},
        )
        self.db.flush()
        return purchase

    def approve_purchase(
        self,
        purchase_id: str,
        payload: PurchaseApprovalCreate,
        principal: Principal,
    ) -> Purchase:
        purchase = self.db.get(Purchase, purchase_id)
        if purchase is None:
            raise AppError("PURCHASE_NOT_FOUND", "Purchase not found", 404)
        if purchase.created_by_user_id == principal.user.id:
            raise AppError(
                "PURCHASE_SELF_APPROVAL_FORBIDDEN",
                "The purchase creator cannot approve their own purchase",
                403,
            )
        if purchase.status != PurchaseStatus.DRAFT:
            raise AppError(
                "INVALID_PURCHASE_STATE",
                "Only draft purchases can be approved",
                409,
            )

        lock = get_purchase_lock(purchase_id)
        with lock:
            existing = self.db.scalar(
                select(PurchaseApproval).where(
                    PurchaseApproval.purchase_id == purchase_id,
                    PurchaseApproval.actor_user_id == principal.user.id,
                )
            )
            if existing is not None:
                raise AppError(
                    "PURCHASE_ALREADY_DECIDED",
                    "This approver already decided on the purchase",
                    409,
                )
            decision = payload.decision
            self.db.add(
                PurchaseApproval(
                    purchase_id=purchase.id,
                    actor_user_id=principal.user.id,
                    decision=decision,
                    reason=payload.reason,
                )
            )
            purchase.status = (
                PurchaseStatus.APPROVED
                if decision == "approve"
                else PurchaseStatus.CANCELLED
            )
            event_name = (
                "procurement.purchase.approved"
                if decision == "approve"
                else "procurement.purchase.rejected"
            )
            self.audit(
                principal,
                event_name,
                purchase.id,
                {"reason": payload.reason},
            )
            self.db.flush()
            return purchase

    def receive_purchase(
        self,
        purchase_id: str,
        payload: PurchaseReceiveCreate,
        principal: Principal,
    ) -> Purchase:
        lock = get_purchase_lock(purchase_id)
        with lock:
            purchase = self.db.get(Purchase, purchase_id)
            if purchase is None:
                raise AppError("PURCHASE_NOT_FOUND", "Purchase not found", 404)
            if purchase.status == PurchaseStatus.RECEIVED:
                return purchase
            if purchase.status != PurchaseStatus.APPROVED:
                raise AppError(
                    "PURCHASE_NOT_APPROVED",
                    "Only approved purchases can be received",
                    409,
                )

            conflicting_movement = self.db.scalar(
                select(StockMovement).where(
                    StockMovement.idempotency_key.startswith(
                        f"{payload.idempotency_key}:"
                    ),
                    StockMovement.reference_id != purchase.id,
                )
            )
            if conflicting_movement is not None:
                raise AppError(
                    "IDEMPOTENCY_KEY_CONFLICT",
                    "Receiving idempotency key belongs to a different purchase",
                    409,
                )


            for item in purchase.items:
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == item.product_id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                if balance is None:
                    balance = InventoryBalance(
                        product_id=item.product_id,
                        branch_id=None,
                        quantity=Decimal("0"),
                        reserved_quantity=Decimal("0"),
                    )
                    self.db.add(balance)
                    self.db.flush()
                balance.quantity += item.quantity
                self.db.add(
                    StockMovement(
                        branch_id=None,
                        product_id=item.product_id,
                        quantity_delta=item.quantity,
                        movement_type="PURCHASE_RECEIVE",
                        reason="Approved purchase receiving",
                        reference_type="purchase",
                        reference_id=purchase.id,
                        actor_user_id=principal.user.id,
                        idempotency_key=(
                            f"{payload.idempotency_key}:"
                            f"{item.id}"
                        ),
                    )
                )
            purchase.status = PurchaseStatus.RECEIVED
            from app.models.base import utc_now
            purchase.received_at = utc_now()
            self.audit(
                principal,
                "procurement.purchase.received",
                purchase.id,
                {"idempotency_key": payload.idempotency_key},
            )
            self.db.flush()
            return purchase
