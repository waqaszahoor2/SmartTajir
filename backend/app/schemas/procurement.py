from datetime import datetime
from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field


class SupplierCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    contact_name: Optional[str] = Field(default=None, max_length=100)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=255)
    is_active: bool = True


class SupplierUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    contact_name: Optional[str] = Field(default=None, max_length=100)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=255)
    is_active: Optional[bool] = None


class SupplierQuotationCreate(BaseModel):
    supplier_id: str
    product_id: str
    supplier_sku: Optional[str] = Field(default=None, max_length=100)
    unit_price: Decimal = Field(ge=Decimal("0"))


class PurchaseItemCreate(BaseModel):
    product_id: str
    quantity: Decimal = Field(gt=Decimal("0"))
    unit_price: Decimal = Field(ge=Decimal("0"))


class PurchaseCreate(BaseModel):
    supplier_id: str
    items: list[PurchaseItemCreate] = Field(min_length=1)
    idempotency_key: str = Field(min_length=1, max_length=100)


class PurchaseApprovalCreate(BaseModel):
    decision: Literal["approve", "reject"]
    reason: Optional[str] = Field(default=None, max_length=255)


class PurchaseReceiveCreate(BaseModel):
    idempotency_key: str = Field(min_length=1, max_length=100)


class SupplierResponse(BaseModel):
    id: str
    name: str
    contact_name: Optional[str]
    phone: Optional[str]
    email: Optional[str]
    is_active: bool

    model_config = {"from_attributes": True}


class SupplierQuotationResponse(BaseModel):
    id: str
    supplier_id: str
    product_id: str
    supplier_sku: Optional[str]
    unit_price: Decimal

    model_config = {"from_attributes": True}


class PurchaseItemResponse(BaseModel):
    id: str
    product_id: str
    line_number: int
    quantity: Decimal
    unit_price: Decimal
    line_total: Decimal

    model_config = {"from_attributes": True}


class PurchaseResponse(BaseModel):
    id: str
    supplier_id: str
    status: str
    total_amount: Decimal
    received_at: Optional[datetime]
    items: list[PurchaseItemResponse]

    model_config = {"from_attributes": True}
