from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field


class SaleItemCreate(BaseModel):
    product_id: str
    quantity: Decimal = Field(gt=Decimal("0"))
    discount_amount: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))


class SaleCreate(BaseModel):
    customer_id: Optional[str] = None
    items: list[SaleItemCreate] = Field(min_length=1)
    discount_amount: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    idempotency_key: str = Field(min_length=1, max_length=100)
    payments: list["PaymentCreate"] = Field(default_factory=list)


class PaymentCreate(BaseModel):
    method: str = Field(min_length=1, max_length=50)
    amount: Decimal = Field(gt=Decimal("0"))
    reference: Optional[str] = Field(default=None, max_length=100)
    idempotency_key: str = Field(min_length=1, max_length=100)


class SaleResponse(BaseModel):
    id: str
    status: str
    subtotal: Decimal
    discount_total: Decimal
    tax_total: Decimal
    total_amount: Decimal
    paid_amount: Decimal
    balance_due: Decimal
    receipt_number: Optional[str]

    model_config = {"from_attributes": True}


class SaleReturnCreate(BaseModel):
    items: list["SaleReturnItemCreate"] = Field(min_length=1)
    reason: Optional[str] = Field(default=None, max_length=255)
    idempotency_key: str = Field(min_length=1, max_length=100)


class SaleReturnItemCreate(BaseModel):
    sale_item_id: str
    quantity: Decimal = Field(gt=Decimal("0"))


SaleCreate.model_rebuild()
