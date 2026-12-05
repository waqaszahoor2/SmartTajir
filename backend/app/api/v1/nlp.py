from datetime import datetime

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import validate_csrf
from app.core.errors import AppError
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.models import AuditEvent
from app.schemas.nlp import (
    NLPResponse,
    ProductCreateCommand,
    PurchaseDraftCommand,
    StockAdjustmentCommand,
)
from app.services.nlp_boundary import NLPBoundaryError, NLPBoundaryService

router = APIRouter(prefix="/nlp", tags=["nlp-integration"])


def run_nlp_action(action):
    try:
        data = action()
        return NLPResponse(ok=True, data=data)
    except NLPBoundaryError as exc:
        return NLPResponse(
            ok=False,
            error={"code": exc.code, "message": exc.message},
        )
    except AppError as exc:
        return NLPResponse(
            ok=False,
            error={"code": exc.code, "message": exc.message},
        )


@router.get("/sales-report")
async def nlp_sales_report(
    start: datetime,
    end: datetime,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> NLPResponse:
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).get_sales_report(start, end)
    )


@router.get("/products/{product_id}/stock")
async def nlp_product_stock(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> NLPResponse:
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).get_product_stock(product_id)
    )


@router.get("/low-stock")
async def nlp_low_stock(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.read")),
) -> NLPResponse:
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).get_low_stock_products()
    )


@router.post("/products")
async def nlp_create_product(
    payload: ProductCreateCommand,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.write")),
) -> NLPResponse:
    validate_user, auth_session = validate_csrf(request, db)
    del validate_user, auth_session
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).create_product(payload)
    )


@router.post("/stock-adjustments")
async def nlp_stock_adjustment(
    payload: StockAdjustmentCommand,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("inventory.adjust")),
) -> NLPResponse:
    validate_user, auth_session = validate_csrf(request, db)
    del validate_user, auth_session
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).create_stock_adjustment(payload)
    )


@router.get("/suppliers/compare/{product_id}")
async def nlp_compare_supplier_prices(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.read")),
) -> NLPResponse:
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).compare_supplier_prices(product_id)
    )


@router.post("/purchases/drafts")
async def nlp_purchase_draft(
    payload: PurchaseDraftCommand,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> NLPResponse:
    validate_user, auth_session = validate_csrf(request, db)
    del validate_user, auth_session
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).create_purchase_draft(payload)
    )


@router.get("/audit")
async def list_audit_events(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("audit.read")),
) -> dict:
    del principal
    stmt = select(AuditEvent).order_by(AuditEvent.created_at.desc())
    events = db.scalars(stmt.offset((page - 1) * page_size).limit(page_size)).all()
    return {
        "items": [
            {
                "id": event.id,
                "actor_user_id": event.actor_user_id,
                "event_type": event.event_type,
                "resource_type": event.resource_type,
                "resource_id": event.resource_id,
                "created_at": event.created_at.isoformat(),
            }
            for event in events
        ],
        "page": page,
        "page_size": page_size,
    }
