import json
import hashlib
from decimal import Decimal, ROUND_HALF_UP
from threading import Lock

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import (
    AuditEvent,
    BusinessSettings,
    InventoryBalance,
    Payment,
    Receipt,
    Sale,
    SaleItem,
    SaleReturn,
    SaleReturnItem,
    StockMovement,
)
from app.models import PaymentStatus, SaleStatus
from app.models import Product
from app.models import Customer
from app.schemas.pos import (
    PaymentCreate,
    SaleCreate,
)


MONEY = Decimal("0.01")
_sale_locks: dict[str, Lock] = {}
_product_locks: dict[str, Lock] = {}
_locks_guard = Lock()


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY, rounding=ROUND_HALF_UP)


def sale_payload_fingerprint(payload: SaleCreate) -> str:
    canonical = payload.model_dump(mode="json")
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _get_sale_lock(sale_key: str) -> Lock:
    with _locks_guard:
        return _sale_locks.setdefault(sale_key, Lock())


def _get_product_locks(product_ids: list[str]) -> list[Lock]:
    with _locks_guard:
        return [
            _product_locks.setdefault(product_id, Lock())
            for product_id in sorted(set(product_ids))
        ]


class POSService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def _audit(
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
                resource_type="pos",
                resource_id=resource_id,
                details=json.dumps(details, default=str, sort_keys=True),
            )
        )

    def _configured_methods(self) -> set[str]:
        setting = self.db.scalar(
            select(BusinessSettings).where(BusinessSettings.key == "payment_methods")
        )
        if setting is None:
            return {"cash", "card", "bank", "e-wallet", "mobile"}
        try:
            methods = json.loads(setting.value)
        except json.JSONDecodeError:
            return {"cash", "card", "bank", "e-wallet", "mobile"}
        return {str(method).strip().lower() for method in methods if str(method).strip()}

    def create_sale(
        self,
        payload: SaleCreate,
        principal: Principal,
    ) -> Sale:
        lock = _get_sale_lock(payload.idempotency_key)
        with lock:
            existing = self.db.scalar(
                select(Sale).where(Sale.idempotency_key == payload.idempotency_key)
            )
            if existing is not None:
                receipt = existing.receipt
                if receipt is not None:
                    try:
                        snapshot = json.loads(receipt.snapshot)
                        stored_fingerprint = snapshot.get("request_fingerprint")
                    except (json.JSONDecodeError, TypeError):
                        stored_fingerprint = None
                    if (
                        stored_fingerprint is not None
                        and stored_fingerprint != sale_payload_fingerprint(payload)
                    ):
                        raise AppError(
                            "IDEMPOTENCY_KEY_CONFLICT",
                            "Sale idempotency key belongs to a different request",
                            409,
                        )
                return existing

            product_locks: list[Lock] = _get_product_locks(
                [item.product_id for item in payload.items]
            )
            for product_lock in product_locks:
                product_lock.acquire()
            try:
                return self._create_sale_locked(payload, principal)
            finally:
                for product_lock in reversed(product_locks):
                    product_lock.release()

    def _create_sale_locked(
        self,
        payload: SaleCreate,
        principal: Principal,
    ) -> Sale:
            subtotal = Decimal("0")
            tax_total = Decimal("0")
            line_discounts = Decimal("0")
            item_rows: list[tuple[Product, SaleItem, Decimal]] = []

            if payload.customer_id is not None:
                customer = self.db.get(Customer, payload.customer_id)
                if customer is None or not customer.is_active:
                    raise AppError(
                        "CUSTOMER_NOT_FOUND",
                        "Customer not found or inactive",
                        404,
                    )

            quantities: dict[str, Decimal] = {}
            for item in payload.items:
                quantities[item.product_id] = quantities.get(item.product_id, Decimal("0")) + item.quantity
            for product_id, quantity in quantities.items():
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == product_id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                available = balance.quantity if balance is not None else Decimal("0")
                if quantity > available:
                    product = self.db.get(Product, product_id)
                    sku = product.sku if product is not None else product_id
                    raise AppError(
                        "INSUFFICIENT_STOCK",
                        f"Insufficient stock for SKU {sku}",
                        409,
                    )

            for line_number, item in enumerate(payload.items, start=1):
                product = self.db.get(Product, item.product_id)
                if product is None or not product.is_active:
                    raise AppError(
                        "PRODUCT_NOT_FOUND",
                        "Product not found or inactive",
                        404,
                    )

                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == product.id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                available = balance.quantity if balance is not None else Decimal("0")
                if item.quantity > available:
                    raise AppError(
                        "INSUFFICIENT_STOCK",
                        f"Insufficient stock for SKU {product.sku}",
                        409,
                    )

                gross = money(product.selling_price * item.quantity)
                line_discount = money(item.discount_amount)
                if line_discount > gross:
                    raise AppError(
                        "INVALID_DISCOUNT",
                        "Line discount exceeds line total",
                        422,
                    )
                taxable = gross - line_discount
                line_tax = money(taxable * product.tax_rate / Decimal("100"))
                line_total = money(taxable + line_tax)
                subtotal += gross
                line_discounts += line_discount
                tax_total += line_tax

                sale_item = SaleItem(
                    product_id=product.id,
                    line_number=line_number,
                    quantity=item.quantity,
                    unit_price=product.selling_price,
                    discount_amount=line_discount,
                    line_total=line_total,
                )
                item_rows.append((product, sale_item, item.quantity))

            discount_total = money(payload.discount_amount + line_discounts)
            if discount_total > subtotal:
                raise AppError(
                    "INVALID_DISCOUNT",
                    "Sale discount exceeds subtotal",
                    422,
                )
            subtotal = money(subtotal)
            total_amount = money(subtotal - discount_total + tax_total)

            sale = Sale(
                customer_id=payload.customer_id,
                status=SaleStatus.COMPLETED,
                subtotal=subtotal,
                discount_total=discount_total,
                tax_total=tax_total,
                total_amount=total_amount,
                idempotency_key=payload.idempotency_key,
            )
            self.db.add(sale)
            self.db.flush()

            for product, sale_item, quantity in item_rows:
                sale_item.sale_id = sale.id
                self.db.add(sale_item)
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == product.id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                if balance is None:
                    raise AppError("INVENTORY_NOT_FOUND", "Inventory balance not found", 409)
                balance.quantity -= quantity
                self.db.add(
                    StockMovement(
                        product_id=product.id,
                        quantity_delta=-quantity,
                        movement_type="SALE",
                        reason="Sale stock deduction",
                        reference_type="sale",
                        reference_id=sale.id,
                        idempotency_key=f"{payload.idempotency_key}:stock:{product.id}",
                    )
                )

            paid_amount = Decimal("0")
            configured = self._configured_methods()
            for payment_payload in payload.payments:
                paid_amount += self.add_payment(
                    sale,
                    payment_payload,
                    principal,
                    configured_methods=configured,
                )

            if paid_amount > total_amount:
                raise AppError(
                    "PAYMENT_EXCEEDS_TOTAL",
                    "Payment amount exceeds sale total",
                    422,
                )

            receipt_number = f"R-{sale.id[:8].upper()}"
            self.db.add(
                Receipt(
                    sale_id=sale.id,
                    receipt_number=receipt_number,
                    snapshot=json.dumps(
                        {
                            "sale_id": sale.id,
                            "subtotal": str(subtotal),
                            "discount": str(discount_total),
                            "tax": str(tax_total),
                            "total": str(total_amount),
                            "paid": str(paid_amount),
                            "request_fingerprint": sale_payload_fingerprint(payload),
                        },
                        sort_keys=True,
                    ),
                )
            )
            self._audit(
                principal,
                "pos.sale.created",
                sale.id,
                {
                    "total": str(total_amount),
                    "paid": str(paid_amount),
                    "items": len(item_rows),
                },
            )
            self.db.flush()
            return sale

    def add_payment(
        self,
        sale: Sale,
        payload: PaymentCreate,
        principal: Principal,
        configured_methods: set[str] | None = None,
    ) -> Decimal:
        existing = self.db.scalar(
            select(Payment).where(Payment.idempotency_key == payload.idempotency_key)
        )
        if existing is not None:
            if existing.sale_id != sale.id:
                raise AppError(
                    "IDEMPOTENCY_KEY_CONFLICT",
                    "Payment idempotency key belongs to a different sale",
                    409,
                )
            return Decimal("0")
        methods = configured_methods or self._configured_methods()
        if payload.method.lower().strip() not in methods:
            raise AppError(
                "INVALID_PAYMENT_METHOD",
                "Payment method is not configured",
                422,
            )
        already_paid = sum(
            (
                payment.amount
                for payment in self.db.scalars(
                    select(Payment).where(Payment.sale_id == sale.id)
                )
            ),
            Decimal("0"),
        )
        amount = money(payload.amount)
        if already_paid + amount > sale.total_amount:
            raise AppError(
                "PAYMENT_EXCEEDS_TOTAL",
                "Payment amount exceeds sale total",
                422,
            )
        status = (
            PaymentStatus.COMPLETED
            if already_paid + amount == sale.total_amount
            else PaymentStatus.PENDING
        )
        payment = Payment(
            sale_id=sale.id,
            method=payload.method.lower().strip(),
            status=status,
            amount=amount,
            reference=payload.reference,
            idempotency_key=payload.idempotency_key,
        )
        self.db.add(payment)
        self.db.flush()
        return amount

    def add_sale_payment(
        self,
        sale_id: str,
        payload: PaymentCreate,
        principal: Principal,
    ) -> Payment:
        sale = self.db.get(Sale, sale_id)
        if sale is None:
            raise AppError("SALE_NOT_FOUND", "Sale not found", 404)
        lock = _get_sale_lock(sale_id)
        with lock:
            existing = self.db.scalar(
                select(Payment).where(Payment.idempotency_key == payload.idempotency_key)
            )
            if existing is not None:
                if existing.sale_id != sale_id:
                    raise AppError("IDEMPOTENCY_KEY_CONFLICT", "Idempotency key conflict", 409)
                return existing
            self.add_payment(sale, payload, principal)
            payment = self.db.scalar(
                select(Payment).where(Payment.idempotency_key == payload.idempotency_key)
            )
            self._audit(
                principal,
                "pos.payment.created",
                sale.id,
                {"amount": str(payment.amount), "method": payment.method},
            )
            return payment

    def get_sale(self, sale_id: str) -> Sale:
        sale = self.db.get(Sale, sale_id)
        if sale is None:
            raise AppError("SALE_NOT_FOUND", "Sale not found", 404)
        return sale

    def cancel_sale(
        self,
        sale_id: str,
        principal: Principal,
        reason: str = "Sale cancelled",
    ) -> Sale:
        lock = _get_sale_lock(sale_id)
        with lock:
            sale = self.db.get(Sale, sale_id)
            if sale is None:
                raise AppError("SALE_NOT_FOUND", "Sale not found", 404)
            if sale.status == SaleStatus.VOIDED:
                return sale
            if sale.status != SaleStatus.COMPLETED:
                raise AppError(
                    "INVALID_SALE_STATE",
                    "Only completed sales can be cancelled",
                    409,
                )
            if sale.payments:
                raise AppError(
                    "SALE_HAS_PAYMENTS",
                    "Paid or partially paid sales cannot be cancelled",
                    409,
                )
            if sale.returns:
                raise AppError(
                    "SALE_HAS_RETURNS",
                    "Sales with returns cannot be cancelled",
                    409,
                )

            for sale_item in sale.items:
                existing_movement = self.db.scalar(
                    select(StockMovement).where(
                        StockMovement.idempotency_key
                        == f"cancel-sale:{sale.id}:{sale_item.id}"
                    )
                )
                if existing_movement is not None:
                    continue
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == sale_item.product_id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                if balance is None:
                    raise AppError(
                        "INVENTORY_NOT_FOUND",
                        "Inventory balance not found",
                        409,
                    )
                balance.quantity += sale_item.quantity
                self.db.add(
                    StockMovement(
                        product_id=sale_item.product_id,
                        quantity_delta=sale_item.quantity,
                        movement_type="SALE_CANCEL",
                        reason=reason,
                        reference_type="sale",
                        reference_id=sale.id,
                        actor_user_id=principal.user.id,
                        idempotency_key=f"cancel-sale:{sale.id}:{sale_item.id}",
                    )
                )
            sale.status = SaleStatus.VOIDED
            self._audit(
                principal,
                "pos.sale.cancelled",
                sale.id,
                {"reason": reason},
            )
            self.db.flush()
            return sale

    def list_sales(self, limit: int = 100, offset: int = 0) -> list[Sale]:
        return list(
            self.db.scalars(
                select(Sale).order_by(Sale.created_at.desc()).offset(offset).limit(limit)
            )
        )

    def create_return(
        self,
        sale_id: str,
        payload,
        principal: Principal,
    ) -> SaleReturn:
        lock = _get_sale_lock(sale_id)
        with lock:
            existing = self.db.scalar(
                select(SaleReturn).where(
                    SaleReturn.idempotency_key == payload.idempotency_key
                )
            )
            if existing is not None:
                if existing.sale_id != sale_id:
                    raise AppError(
                        "IDEMPOTENCY_KEY_CONFLICT",
                        "Return idempotency key belongs to a different sale",
                        409,
                    )
                return existing

            sale = self.db.get(Sale, sale_id)
            if sale is None:
                raise AppError("SALE_NOT_FOUND", "Sale not found", 404)
            return_items: list[tuple[object, Decimal]] = []
            refund_amount = Decimal("0")
            for request_item in payload.items:
                sale_item = self.db.get(SaleItem, request_item.sale_item_id)
                if sale_item is None or sale_item.sale_id != sale.id:
                    raise AppError("SALE_ITEM_NOT_FOUND", "Sale item not found", 404)
                already_refunded = sum(
                    (
                        existing_item.quantity
                        for existing_item in self.db.scalars(
                            select(SaleReturnItem).where(
                                SaleReturnItem.sale_item_id == sale_item.id
                            )
                        )
                    ),
                    Decimal("0"),
                )
                if already_refunded + request_item.quantity > sale_item.quantity:
                    raise AppError(
                        "INVALID_RETURN_QUANTITY",
                        "Return quantity exceeds sold quantity",
                        422,
                    )
                if sale_item.quantity == 0:
                    raise AppError("INVALID_SALE_ITEM", "Sale item has no quantity", 409)
                unit_refund = money(sale_item.line_total / sale_item.quantity)
                item_refund = money(unit_refund * request_item.quantity)
                refund_amount += item_refund
                return_items.append((sale_item, request_item.quantity))

            sale_return = SaleReturn(
                sale_id=sale.id,
                refund_amount=refund_amount,
                reason=payload.reason,
                approved_by_user_id=principal.user.id,
            )
            sale_return.idempotency_key = payload.idempotency_key
            self.db.add(sale_return)
            self.db.flush()

            for sale_item, quantity in return_items:
                self.db.add(
                    SaleReturnItem(
                        sale_return_id=sale_return.id,
                        sale_item_id=sale_item.id,
                        quantity=quantity,
                        refund_amount=money(
                            (sale_item.line_total / sale_item.quantity) * quantity
                        ),
                    )
                )
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == sale_item.product_id,
                        InventoryBalance.branch_id.is_(None),
                    )
                )
                if balance is None:
                    raise AppError("INVENTORY_NOT_FOUND", "Inventory balance not found", 409)
                balance.quantity += quantity
                self.db.add(
                    StockMovement(
                        product_id=sale_item.product_id,
                        quantity_delta=quantity,
                        movement_type="SALE_RETURN",
                        reason=payload.reason or "Approved sale return",
                        reference_type="sale_return",
                        reference_id=sale_return.id,
                        actor_user_id=principal.user.id,
                        idempotency_key=f"{payload.idempotency_key}:return:{sale_item.id}",
                    )
                )
            self._audit(
                principal,
                "pos.sale.returned",
                sale.id,
                {"refund": str(refund_amount), "items": len(return_items)},
            )
            self.db.flush()
            return sale_return
