from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.schemas.expenses import ExpenseCreate, ExpenseResponse, ExpenseUpdate
from app.services.customer_expense_service import CustomerExpenseService

router = APIRouter(prefix="/expenses", tags=["expenses"])


@router.post("", response_model=ExpenseResponse)
async def create_expense(
    payload: ExpenseCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("expenses.write")),
) -> ExpenseResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CustomerExpenseService(db).create_expense(payload, principal)


@router.patch("/{expense_id}", response_model=ExpenseResponse)
async def update_expense(
    expense_id: str,
    payload: ExpenseUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("expenses.write")),
) -> ExpenseResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return CustomerExpenseService(db).update_expense(
        expense_id, payload, principal
    )


@router.get("")
async def list_expenses(
    category: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.financial")),
) -> dict:
    del principal
    expenses, total = CustomerExpenseService(db).list_expenses(
        category, page, page_size
    )
    return {
        "items": [
            ExpenseResponse.model_validate(expense).model_dump(mode="json")
            for expense in expenses
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
