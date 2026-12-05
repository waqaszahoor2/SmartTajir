from decimal import Decimal
from threading import Lock

from sqlalchemy import select

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import (
    AuditEvent,
    BusinessSettings,
    InventoryBalance,
    Product,
    StockMovement,
)
from sqlalchemy.orm import Session


_product_locks: dict[tuple[str, str | None], Lock] = {}
_locks_guard = Lock()


def _get_product_lock(product_id: str, branch_id: str | None) -> Lock:
    key = (product_id, branch_id)
    with _locks_guard:
        return _product_locks.setdefault(key, Lock())


class InventoryService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def _allow_negative_stock(self) -> bool:
        setting = self.db.scalar(
            select(BusinessSettings).where(BusinessSettings.key == "allow_negative_stock")
        )
        return setting is not None and setting.value.lower() == "true"

    def _get_or_create_balance(
        self,
        product_id: str,
        branch_id: str | None,
    ) -> InventoryBalance:
        balance = self.db.scalar(
            select(InventoryBalance).where(
                InventoryBalance.product_id == product_id,
                InventoryBalance.branch_id == branch_id,
            )
        )
        if balance is None:
            balance = InventoryBalance(
                product_id=product_id,
                branch_id=branch_id,
                quantity=Decimal("0"),
                reserved_quantity=Decimal("0"),
            )
            self.db.add(balance)
            self.db.flush()
        return balance

    def _audit(
        self,
        principal: Principal,
        event_type: str,
        product_id: str,
        details: dict,
    ) -> None:
        self.db.add(
            AuditEvent(
                branch_id=None,
                actor_user_id=principal.user.id,
                event_type=event_type,
                resource_type="inventory",
                resource_id=product_id,
                details=str(details),
            )
        )

    def adjust(
        self,
        product_id: str,
        quantity_delta: Decimal,
        reason: str,
        idempotency_key: str,
        movement_type: str,
        principal: Principal,
    ) -> tuple[InventoryBalance, StockMovement | None]:
        if quantity_delta == 0:
            raise AppError("INVALID_STOCK_CHANGE", "Stock change cannot be zero", 422)

        product = self.db.get(Product, product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)

        lock = _get_product_lock(product_id, None)
        with lock:
            existing = self.db.scalar(
                select(StockMovement).where(
                    StockMovement.idempotency_key == idempotency_key
                )
            )
            if existing is not None:
                if existing.product_id != product_id:
                    raise AppError(
                        "IDEMPOTENCY_KEY_CONFLICT",
                        "Idempotency key belongs to a different operation",
                        409,
                    )
                balance = self.db.scalar(
                    select(InventoryBalance).where(
                        InventoryBalance.product_id == product_id
                    )
                )
                if balance is None:
                    raise AppError("INVENTORY_NOT_FOUND", "Inventory balance not found", 404)
                return balance, existing
            balance = self._get_or_create_balance(product_id, None)
            new_quantity = balance.quantity + quantity_delta
            if new_quantity < 0 and not self._allow_negative_stock():
                raise AppError(
                    "INSUFFICIENT_STOCK",
                    "Stock cannot be negative",
                    409,
                )
            balance.quantity = new_quantity
            movement = StockMovement(
                branch_id=None,
                product_id=product_id,
                quantity_delta=quantity_delta,
                movement_type=movement_type,
                reason=reason.strip(),
                actor_user_id=principal.user.id,
                idempotency_key=idempotency_key,
            )
            self.db.add(movement)
            self._audit(
                principal,
                "inventory.adjusted",
                product_id,
                {
                    "quantity_delta": str(quantity_delta),
                    "reason": reason.strip(),
                    "idempotency_key": idempotency_key,
                },
            )
            self.db.flush()
            return balance, movement

    def reconcile(
        self,
        product_id: str,
        expected_quantity: Decimal,
        reason: str,
        idempotency_key: str,
        principal: Principal,
    ) -> tuple[InventoryBalance, StockMovement | None]:
        existing = self.db.scalar(
            select(StockMovement).where(
                StockMovement.idempotency_key == idempotency_key
            )
        )
        if existing is not None:
            if existing.product_id != product_id:
                raise AppError(
                    "IDEMPOTENCY_KEY_CONFLICT",
                    "Idempotency key belongs to a different operation",
                    409,
                )
            balance = self.db.scalar(
                select(InventoryBalance).where(
                    InventoryBalance.product_id == product_id
                )
            )
            if balance is None:
                raise AppError("INVENTORY_NOT_FOUND", "Inventory balance not found", 404)
            return balance, existing

        product = self.db.get(Product, product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)

        lock = _get_product_lock(product_id, None)
        with lock:
            balance = self._get_or_create_balance(product_id, None)
            delta = expected_quantity - balance.quantity
            if delta == 0:
                return balance, None
            balance.quantity = expected_quantity
            movement = StockMovement(
                branch_id=None,
                product_id=product_id,
                quantity_delta=delta,
                movement_type="RECONCILIATION",
                reason=reason.strip(),
                actor_user_id=principal.user.id,
                idempotency_key=idempotency_key,
            )
            self.db.add(movement)
            self._audit(
                principal,
                "inventory.reconciled",
                product_id,
                {
                    "quantity": str(expected_quantity),
                    "delta": str(delta),
                    "reason": reason.strip(),
                },
            )
            self.db.flush()
            return balance, movement

    def get_balance(self, product_id: str) -> InventoryBalance:
        product = self.db.get(Product, product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
        return self._get_or_create_balance(product_id, None)

    def history(self, product_id: str) -> list[StockMovement]:
        product = self.db.get(Product, product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
        return list(
            self.db.scalars(
                select(StockMovement)
                .where(StockMovement.product_id == product_id)
                .order_by(StockMovement.created_at.desc())
            )
        )

    def low_stock(self) -> list[Product]:
        products = self.db.scalars(select(Product).where(Product.is_active.is_(True))).all()
        result: list[Product] = []
        for product in products:
            balance = self.db.scalar(
                select(InventoryBalance).where(
                    InventoryBalance.product_id == product.id,
                    InventoryBalance.branch_id.is_(None),
                )
            )
            quantity = balance.quantity if balance is not None else Decimal("0")
            if quantity <= product.minimum_stock:
                result.append(product)
        return result

    def valuation(self) -> Decimal:
        total = Decimal("0")
        for product in self.db.scalars(select(Product)):
            balance = self.db.scalar(
                select(InventoryBalance).where(
                    InventoryBalance.product_id == product.id,
                    InventoryBalance.branch_id.is_(None),
                )
            )
            quantity = balance.quantity if balance is not None else Decimal("0")
            total += quantity * product.cost_price
        return total
