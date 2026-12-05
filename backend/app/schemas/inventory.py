from decimal import Decimal
from typing import Literal, Optional

from pydantic import BaseModel, Field


class StockAdjustment(BaseModel):
    quantity_delta: Decimal = Field(description="Positive or negative quantity change")
    reason: str = Field(min_length=3, max_length=255)
    idempotency_key: str = Field(min_length=1, max_length=100)
    movement_type: Literal["ADJUSTMENT", "CORRECTION"] = "ADJUSTMENT"


class StockReconciliation(BaseModel):
    expected_quantity: Decimal = Field(ge=Decimal("0"))
    reason: str = Field(min_length=3, max_length=255)
    idempotency_key: str = Field(min_length=1, max_length=100)


class InventoryBalanceResponse(BaseModel):
    product_id: str
    quantity: Decimal
    reserved_quantity: Decimal


class StockMovementResponse(BaseModel):
    id: str
    product_id: str
    quantity_delta: Decimal
    movement_type: str
    reason: Optional[str]
    reference_type: Optional[str]
    reference_id: Optional[str]
    actor_user_id: Optional[str]
    idempotency_key: Optional[str]
