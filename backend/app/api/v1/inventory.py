from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.repositories.report_repository import ReportRepository
from app.schemas.inventory import (
    InventoryBalanceResponse,
    StockAdjustment,
    StockMovementResponse,
    StockReconciliation,
)
from app.services.inventory_service import InventoryService

router = APIRouter(prefix="/inventory", tags=["inventory"])


@router.get("/balances")
async def list_balances(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> dict[str, list[dict[str, object]]]:
    del principal
    return {"items": ReportRepository(db).inventory_status()}


@router.get("/balances/{product_id}", response_model=InventoryBalanceResponse)
async def get_balance(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> InventoryBalanceResponse:
    del principal
    balance = InventoryService(db).get_balance(product_id)
    return InventoryBalanceResponse(
        product_id=balance.product_id,
        quantity=balance.quantity,
        reserved_quantity=balance.reserved_quantity,
    )


@router.post("/adjustments/{product_id}", response_model=InventoryBalanceResponse)
async def adjust_stock(
    product_id: str,
    payload: StockAdjustment,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.adjust")),
) -> InventoryBalanceResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    balance, _ = InventoryService(db).adjust(
        product_id,
        payload.quantity_delta,
        payload.reason,
        payload.idempotency_key,
        payload.movement_type,
        principal,
    )
    return InventoryBalanceResponse(
        product_id=balance.product_id,
        quantity=balance.quantity,
        reserved_quantity=balance.reserved_quantity,
    )


@router.post("/reconcile/{product_id}", response_model=InventoryBalanceResponse)
async def reconcile_stock(
    product_id: str,
    payload: StockReconciliation,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.adjust")),
) -> InventoryBalanceResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    balance, _ = InventoryService(db).reconcile(
        product_id,
        payload.expected_quantity,
        payload.reason,
        payload.idempotency_key,
        principal,
    )
    return InventoryBalanceResponse(
        product_id=balance.product_id,
        quantity=balance.quantity,
        reserved_quantity=balance.reserved_quantity,
    )


@router.get("/movements/{product_id}", response_model=list[StockMovementResponse])
async def stock_history(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> list[StockMovementResponse]:
    del principal
    movements = InventoryService(db).history(product_id)
    return [StockMovementResponse.model_validate(movement) for movement in movements]


@router.get("/low-stock")
async def low_stock(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> dict[str, list[dict[str, str]]]:
    del principal
    products = InventoryService(db).low_stock()
    return {
        "items": [
            {
                "product_id": product.id,
                "sku": product.sku,
                "name": product.name,
            }
            for product in products
        ]
    }


@router.get("/valuation")
async def inventory_valuation(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> dict[str, str]:
    del principal
    return {"valuation": str(InventoryService(db).valuation())}
