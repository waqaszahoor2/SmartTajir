from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.repositories.catalog_repository import CatalogRepository
from app.schemas.catalog import (
    CategoryCreate,
    CategoryResponse,
    CategoryUpdate,
    ProductCreate,
    ProductResponse,
    ProductUpdate,
)
from app.services.catalog_service import CatalogService
from app.api.v1.auth import validate_csrf, validate_mutation_origin, get_settings

router = APIRouter(prefix="/catalog", tags=["catalog"])


@router.post("/categories", response_model=CategoryResponse)
async def create_category(
    payload: CategoryCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.write")),
) -> CategoryResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CatalogService(db).create_category(payload, principal)


@router.get("/categories", response_model=list[CategoryResponse])
async def list_categories(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.read")),
) -> list[CategoryResponse]:
    del principal
    return list(CatalogRepository(db).list_categories())


@router.patch("/categories/{category_id}", response_model=CategoryResponse)
async def update_category(
    category_id: str,
    payload: CategoryUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.write")),
) -> CategoryResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CatalogService(db).update_category(category_id, payload, principal)


@router.post("/products", response_model=ProductResponse)
async def create_product(
    payload: ProductCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.write")),
) -> ProductResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CatalogService(db).create_product(payload, principal)


@router.get("/products/{product_id}", response_model=ProductResponse)
async def get_product(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.read")),
) -> ProductResponse:
    del principal
    product = CatalogRepository(db).get_product(product_id)
    if product is None:
        from app.core.errors import AppError
        raise AppError("PRODUCT_NOT_FOUND", "Product not found", 404)
    return product


@router.get("/products", response_model=dict)
async def search_products(
    q: str | None = None,
    category_id: str | None = None,
    is_active: bool | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.read")),
) -> dict:
    del principal
    products, total = CatalogRepository(db).search_products(
        q, category_id, is_active, page, page_size
    )
    return {
        "items": [ProductResponse.model_validate(product).model_dump(mode="json") for product in products],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.patch("/products/{product_id}", response_model=ProductResponse)
async def update_product(
    product_id: str,
    payload: ProductUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.write")),
) -> ProductResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CatalogService(db).update_product(product_id, payload, principal)
