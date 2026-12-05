from decimal import Decimal

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.schemas.pos import PaymentCreate, SaleCreate, SaleResponse, SaleReturnCreate
from app.services.pos_service import POSService

router = APIRouter(prefix="/pos", tags=["pos"])


@router.post("/sales", response_model=SaleResponse)
async def create_sale(
    payload: SaleCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.write")),
) -> SaleResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    sale = POSService(db).create_sale(payload, principal)
    paid = sum((payment.amount for payment in sale.payments), Decimal("0"))
    receipt = sale.receipt
    return SaleResponse(
        id=sale.id,
        status=sale.status.value,
        subtotal=sale.subtotal,
        discount_total=sale.discount_total,
        tax_total=sale.tax_total,
        total_amount=sale.total_amount,
        paid_amount=paid,
        balance_due=sale.total_amount - paid,
        receipt_number=receipt.receipt_number if receipt is not None else None,
    )


@router.get("/sales")
async def list_sales(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.read")),
) -> list[dict]:
    del principal
    sales = POSService(db).list_sales()
    return [
        {
            "id": sale.id,
            "status": sale.status.value,
            "subtotal": str(sale.subtotal),
            "discount_total": str(sale.discount_total),
            "tax_total": str(sale.tax_total),
            "total_amount": str(sale.total_amount),
            "created_at": sale.created_at.isoformat(),
        }
        for sale in sales
    ]


@router.get("/sales/{sale_id}", response_model=SaleResponse)
async def get_sale(
    sale_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.read")),
) -> SaleResponse:
    del principal
    sale = POSService(db).get_sale(sale_id)
    paid = sum((payment.amount for payment in sale.payments), Decimal("0"))
    receipt = sale.receipt
    return SaleResponse(
        id=sale.id,
        status=sale.status.value,
        subtotal=sale.subtotal,
        discount_total=sale.discount_total,
        tax_total=sale.tax_total,
        total_amount=sale.total_amount,
        paid_amount=paid,
        balance_due=sale.total_amount - paid,
        receipt_number=receipt.receipt_number if receipt is not None else None,
    )


@router.post("/sales/{sale_id}/payments")
async def create_payment(
    sale_id: str,
    payload: PaymentCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.write")),
) -> dict:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    payment = POSService(db).add_sale_payment(sale_id, payload, principal)
    return {
        "id": payment.id,
        "method": payment.method,
        "status": payment.status.value,
        "amount": str(payment.amount),
    }


@router.post("/sales/{sale_id}/returns")
async def create_sale_return(
    sale_id: str,
    payload: SaleReturnCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.return")),
) -> dict:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    sale_return = POSService(db).create_return(sale_id, payload, principal)
    return {
        "id": sale_return.id,
        "refund_amount": str(sale_return.refund_amount),
        "reason": sale_return.reason,
    }


@router.post("/sales/{sale_id}/cancel")
async def cancel_sale(
    sale_id: str,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.write")),
) -> dict:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    sale = POSService(db).cancel_sale(sale_id, principal)
    return {"id": sale.id, "status": sale.status.value}
