from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.repositories.procurement_repository import ProcurementRepository
from app.schemas.procurement import (
    PurchaseApprovalCreate,
    PurchaseCreate,
    PurchaseReceiveCreate,
    PurchaseResponse,
    SupplierCreate,
    SupplierQuotationCreate,
    SupplierQuotationResponse,
    SupplierResponse,
    SupplierUpdate,
)
from app.services.procurement_service import ProcurementService

router = APIRouter(prefix="/procurement", tags=["procurement"])


@router.post("/suppliers", response_model=SupplierResponse)
async def create_supplier(
    payload: SupplierCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> SupplierResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).create_supplier(payload, principal)


@router.get("/suppliers", response_model=list[SupplierResponse])
async def list_suppliers(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.read")),
) -> list[SupplierResponse]:
    del principal
    return list(ProcurementRepository(db).list_suppliers())


@router.patch("/suppliers/{supplier_id}", response_model=SupplierResponse)
async def update_supplier(
    supplier_id: str,
    payload: SupplierUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> SupplierResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).update_supplier(supplier_id, payload, principal)


@router.post("/quotations", response_model=SupplierQuotationResponse)
async def create_quotation(
    payload: SupplierQuotationCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> SupplierQuotationResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).create_quotation(payload, principal)


@router.get("/quotations/compare/{product_id}")
async def compare_quotations(
    product_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.read")),
) -> dict:
    del principal
    quotations = ProcurementRepository(db).compare_product_quotations(product_id)
    return {
        "items": [
            {
                "id": quotation.id,
                "supplier_id": quotation.supplier_id,
                "supplier_sku": quotation.supplier_sku,
                "unit_price": str(quotation.unit_price),
            }
            for quotation in quotations
        ]
    }


@router.post("/purchases", response_model=PurchaseResponse)
async def create_purchase(
    payload: PurchaseCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> PurchaseResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).create_purchase(payload, principal)


@router.get("/purchases", response_model=list[PurchaseResponse])
async def list_purchases(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.read")),
) -> list[PurchaseResponse]:
    del principal
    return list(ProcurementRepository(db).list_purchases())


@router.get("/purchases/{purchase_id}", response_model=PurchaseResponse)
async def get_purchase(
    purchase_id: str,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.read")),
) -> PurchaseResponse:
    del principal
    purchase = ProcurementRepository(db).get_purchase(purchase_id)
    if purchase is None:
        from app.core.errors import AppError
        raise AppError("PURCHASE_NOT_FOUND", "Purchase not found", 404)
    return purchase


@router.post("/purchases/{purchase_id}/approval", response_model=PurchaseResponse)
async def approve_purchase(
    purchase_id: str,
    payload: PurchaseApprovalCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.approve")),
) -> PurchaseResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).approve_purchase(purchase_id, payload, principal)


@router.post("/purchases/{purchase_id}/receive", response_model=PurchaseResponse)
async def receive_purchase(
    purchase_id: str,
    payload: PurchaseReceiveCreate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("procurement.write")),
) -> PurchaseResponse:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    return ProcurementService(db).receive_purchase(purchase_id, payload, principal)
