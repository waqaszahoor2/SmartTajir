from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field


class NLPError(BaseModel):
    code: str
    message: str


class NLPResponse(BaseModel):
    ok: bool
    data: Optional[dict] = None
    error: Optional[NLPError] = None


class ProductCreateCommand(BaseModel):
    sku: str = Field(min_length=1, max_length=80)
    barcode: Optional[str] = Field(default=None, max_length=100)
    name: str = Field(min_length=1, max_length=200)
    selling_price: Decimal = Field(ge=Decimal("0"))
    cost_price: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    tax_rate: Decimal = Field(default=Decimal("0"), ge=Decimal("0"), le=Decimal("100"))
    minimum_stock: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    confirmation: Literal[True]


class StockAdjustmentCommand(BaseModel):
    product_id: str
    quantity_delta: Decimal
    reason: str = Field(min_length=3, max_length=255)
    idempotency_key: str = Field(min_length=1, max_length=100)
    confirmation: Literal[True]


class SupplierPriceComparisonCommand(BaseModel):
    product_id: str


class PurchaseDraftCommand(BaseModel):
    supplier_id: str
    product_id: str
    quantity: Decimal = Field(gt=Decimal("0"))
    unit_price: Decimal = Field(ge=Decimal("0"))
    idempotency_key: str = Field(min_length=1, max_length=100)
    confirmation: Literal[True]
