from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Category, Product


class CatalogRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_category(self, category_id: str) -> Category | None:
        return self.db.get(Category, category_id)

    def get_category_by_name(self, name: str) -> Category | None:
        return self.db.scalar(select(Category).where(func.lower(Category.name) == name.lower()))

    def list_categories(self) -> Sequence[Category]:
        return self.db.scalars(select(Category).order_by(Category.name)).all()

    def get_product(self, product_id: str) -> Product | None:
        return self.db.get(Product, product_id)

    def get_product_by_sku(self, sku: str) -> Product | None:
        return self.db.scalar(select(Product).where(func.lower(Product.sku) == sku.lower()))

    def get_product_by_barcode(self, barcode: str) -> Product | None:
        return self.db.scalar(
            select(Product).where(func.lower(Product.barcode) == barcode.lower())
        )

    def search_products(
        self,
        search: str | None,
        category_id: str | None,
        is_active: bool | None,
        page: int,
        page_size: int,
    ) -> tuple[list[Product], int]:
        stmt = select(Product)
        if search:
            pattern = f"%{search.lower()}%"
            stmt = stmt.where(
                func.lower(Product.name).like(pattern)
                | func.lower(Product.sku).like(pattern)
                | func.lower(Product.barcode).like(pattern)
            )
        if category_id:
            stmt = stmt.where(Product.category_id == category_id)
        if is_active is not None:
            stmt = stmt.where(Product.is_active == is_active)

        count = self.db.scalar(
            select(func.count()).select_from(stmt.order_by(None).subquery())
        )
        products = self.db.scalars(
            stmt.order_by(Product.name).offset((page - 1) * page_size).limit(page_size)
        ).all()
        return list(products), count or 0
