from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.errors import AppError
from app.core.rbac import Principal, get_principal, require_permission
from app.db.dependencies import get_db_session
from app.models import AuditEvent
from app.schemas.nlp import (
    NLPCommandRequest,
    NLPResponse,
    ProductCreateCommand,
    StockAdjustmentCommand,
)
from app.services.nlp_boundary import NLPBoundaryError, NLPBoundaryService

_REPO_ROOT = str(Path(__file__).resolve().parents[4])
if _REPO_ROOT not in sys.path:
    sys.path.append(_REPO_ROOT)

from nlp_engine.classification.intent_classifier import (  # noqa: E402
    ClassificationStatus,
    classify_intent,
)
from nlp_engine.models import Intent  # noqa: E402
from nlp_engine.normalization import normalize_command  # noqa: E402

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


@router.post("/command")
async def nlp_command(
    payload: NLPCommandRequest,
    request: Request,
    db: Session = Depends(get_db_session),
) -> NLPResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    principal = get_principal(db, request)

    normalized = normalize_command(payload.text)
    classification = classify_intent(normalized)
    base_data = {
        "original_input": normalized.original_input,
        "normalized_input": normalized.normalized_text,
        "language_hints": [hint.value for hint in normalized.language_hints],
        "classification_status": classification.status.value,
        "intent": classification.intent.value if classification.intent else None,
        "candidate_intents": [intent.value for intent in classification.candidate_intents],
    }

    if classification.status != ClassificationStatus.MATCHED or classification.intent is None:
        code = (
            classification.error_code.value
            if classification.error_code is not None
            else "UNSUPPORTED_COMMAND"
        )
        return NLPResponse(
            ok=False,
            data=base_data,
            error={"code": code, "message": f"Command could not be executed ({code})"},
        )

    boundary = NLPBoundaryService(db, principal)
    intent = classification.intent
    try:
        if intent == Intent.GET_LOW_STOCK:
            result = boundary.get_low_stock_products()
            return NLPResponse(ok=True, data={**base_data, "status": "accepted", "result": result})
        if intent == Intent.GET_SALES_REPORT:
            now = datetime.now(timezone.utc)
            start = now.replace(hour=0, minute=0, second=0, microsecond=0)
            if "week" in normalized.normalized_text or "pichlay" in normalized.normalized_text:
                start = now - timedelta(days=7)
            result = boundary.get_sales_report(start, now)
            return NLPResponse(ok=True, data={**base_data, "status": "accepted", "result": result})
        if intent == Intent.GET_PRODUCT_STOCK:
            boundary.require_permission("inventory.read")
            return NLPResponse(
                ok=True,
                data={
                    **base_data,
                    "status": "clarification_required",
                    "message": "Specify a product in Inventory or use /api/v1/nlp/products/{product_id}/stock.",
                },
            )
        if intent in (Intent.CREATE_PRODUCT, Intent.CREATE_STOCK_ADJUSTMENT):
            return NLPResponse(
                ok=True,
                data={
                    **base_data,
                    "status": "confirmation_required",
                    "requires_confirmation": True,
                    "message": "Write operations require explicit confirmation via the dedicated form or confirmed endpoint.",
                },
            )
    except NLPBoundaryError as exc:
        return NLPResponse(ok=False, data=base_data, error={"code": exc.code, "message": exc.message})

    return NLPResponse(
        ok=False,
        data=base_data,
        error={"code": "UNSUPPORTED_INTENT", "message": f"Intent {intent.value} is not enabled"},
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
    validate_mutation_origin(request, get_settings(request))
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
    validate_mutation_origin(request, get_settings(request))
    validate_user, auth_session = validate_csrf(request, db)
    del validate_user, auth_session
    return run_nlp_action(
        lambda: NLPBoundaryService(db, principal).create_stock_adjustment(payload)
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
