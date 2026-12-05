from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.schemas.customers import CustomerCreate, CustomerResponse, CustomerUpdate
from app.services.customer_expense_service import CustomerExpenseService

router = APIRouter(prefix="/customers", tags=["customers"])


@router.post("", response_model=CustomerResponse)
async def create_customer(
    payload: CustomerCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.write")),
) -> CustomerResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CustomerExpenseService(db).create_customer(payload, principal)


@router.patch("/{customer_id}", response_model=CustomerResponse)
async def update_customer(
    customer_id: str,
    payload: CustomerUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.write")),
) -> CustomerResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CustomerExpenseService(db).update_customer(
        customer_id, payload, principal
    )


@router.get("")
async def search_customers(
    q: str | None = None,
    is_active: bool | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.read")),
) -> dict:
    del principal
    customers, total = CustomerExpenseService(db).search_customers(
        q, is_active, page, page_size
    )
    return {
        "items": [CustomerResponse.model_validate(customer).model_dump(mode="json") for customer in customers],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/{customer_id}/purchases")
async def customer_purchases(
    customer_id: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("sales.read")),
) -> dict:
    del principal
    sales, total = CustomerExpenseService(db).customer_history(
        customer_id, page, page_size
    )
    return {
        "items": [
            {
                "id": sale.id,
                "status": sale.status.value,
                "total_amount": str(sale.total_amount),
                "created_at": sale.created_at.isoformat(),
            }
            for sale in sales
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
