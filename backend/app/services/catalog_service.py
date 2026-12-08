from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import AuditEvent, Category, Product
from app.repositories.catalog_repository import CatalogRepository
from app.schemas.catalog import (
    CategoryCreate,
    CategoryUpdate,
    ProductCreate,
    ProductUpdate,
)


class CatalogService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.repository = CatalogRepository(db)

    def _flush_or_conflict(self, message: str) -> None:
        try:
            self.db.flush()
        except IntegrityError as exc:
            raise AppError("CONFLICT", message, 409) from exc

    def audit(self, principal: Principal, event_type: str, resource_id: str, details: dict) -> None:
        self.db.add(
            AuditEvent(
                actor_user_id=principal.user.id,
                event_type=event_type,
                resource_type="catalog",
                resource_id=resource_id,
                details=str(details),
            )
        )

    def create_category(self, payload: CategoryCreate, principal: Principal) -> Category:
        if payload.parent_id:
            parent = self.repository.get_category(payload.parent_id)
            if parent is None:
                raise AppError("CATEGORY_NOT_FOUND", "Category not found", 404)
        if self.repository.get_category_by_name(payload.name):
            raise AppError("DUPLICATE_CATEGORY", "Category name already exists", 409)
        category = Category(
            name=payload.name.strip(),
            parent_id=payload.parent_id,
            is_active=payload.is_active,
        )
        self.db.add(category)
        self._flush_or_conflict("Category name already exists")
        self.audit(principal, "catalog.category.created", category.id, {"name": category.name})
        return category

    def update_category(
        self, category_id: str, payload: CategoryUpdate, principal: Principal
    ) -> Category:
        category = self.repository.get_category(category_id)
        if category is None:
            raise AppError("CATEGORY_NOT_FOUND", "Category not found", 404)
        if payload.parent_id == category_id:
            raise AppError("INVALID_CATEGORY_PARENT", "A category cannot be its own parent", 422)
        if payload.parent_id:
            if self.repository.get_category(payload.parent_id) is None:
                raise AppError("CATEGORY_NOT_FOUND", "Parent category not found", 404)
        if payload.name is not None:
            duplicate = self.repository.get_category_by_name(payload.name)
            if duplicate is not None and duplicate.id != category.id:
                raise AppError("DUPLICATE_CATEGORY", "Category name already exists", 409)
            category.name = payload.name.strip()
        if payload.parent_id is not None:
            category.parent_id = payload.parent_id
        if payload.is_active is not None:
            category.is_active = payload.is_active
        self._flush_or_conflict("Category name already exists")
        self.audit(principal, "catalog.category.updated", category.id, {"name": category.name})
        return category

    def create_product(self, payload: ProductCreate, principal: Principal) -> Product:
        if payload.category_id:
            if self.repository.get_category(payload.category_id) is None:
                raise AppError("CATEGORY_NOT_FOUND", "Category not found", 404)
        if self.repository.get_product_by_sku(payload.sku):
            raise AppError("DUPLICATE_SKU", "SKU already exists", 409)
        if payload.barcode:
            if self.repository.get_product_by_barcode(payload.barcode):
                raise AppError("DUPLICATE_BARCODE", "Barcode already exists", 409)
        product = Product(
            category_id=payload.category_id,
            sku=payload.sku.strip(),
            barcode=payload.barcode,
            name=payload.name.strip(),
            unit=payload.unit.strip(),
            selling_price=payload.selling_price,
            cost_price=payload.cost_price,
            tax_rate=payload.tax_rate,
            minimum_stock=payload.minimum_stock,
            is_active=payload.is_active,
        )
        self.db.add(product)
        self._flush_or_conflict("SKU or barcode already exists")
        self.audit(principal, "catalog.product.created", product.id, {"sku": product.sku})
        return product

    def update_product(
        self, product_id: str, payload: ProductUpdate, principal: Principal
    ) -> Product:
        product = self.repository.get_product(product_id)
        if product is None:
            raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
        if payload.category_id:
            if self.repository.get_category(payload.category_id) is None:
                raise AppError("CATEGORY_NOT_FOUND", "Category not found", 404)
        if payload.sku is not None:
            duplicate = self.repository.get_product_by_sku(payload.sku)
            if duplicate is not None and duplicate.id != product.id:
                raise AppError("DUPLICATE_SKU", "SKU already exists", 409)
            product.sku = payload.sku.strip()
        if payload.barcode is not None:
            duplicate = (
                self.repository.get_product_by_barcode(payload.barcode)
                if payload.barcode
                else None
            )
            if duplicate is not None and duplicate.id != product.id:
                raise AppError("DUPLICATE_BARCODE", "Barcode already exists", 409)
            product.barcode = payload.barcode.strip() or None
        for field in (
            "category_id",
            "name",
            "unit",
            "selling_price",
            "cost_price",
            "tax_rate",
            "minimum_stock",
            "is_active",
        ):
            value = getattr(payload, field)
            if value is not None:
                setattr(
                    product,
                    field,
                    value.strip() if field in {"name", "unit"} and value else value,
                )
        self._flush_or_conflict("SKU or barcode already exists")
        self.audit(principal, "catalog.product.updated", product.id, {"sku": product.sku})
        return product
