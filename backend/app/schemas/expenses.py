from datetime import datetime
from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field


class ExpenseCreate(BaseModel):
    category: str = Field(min_length=1, max_length=100)
    amount: Decimal = Field(ge=Decimal("0"))
    description: Optional[str] = Field(default=None, max_length=255)
    incurred_at: datetime


class ExpenseUpdate(BaseModel):
    category: Optional[str] = Field(default=None, min_length=1, max_length=100)
    amount: Optional[Decimal] = Field(default=None, ge=Decimal("0"))
    description: Optional[str] = Field(default=None, max_length=255)
    incurred_at: Optional[datetime] = None


class ExpenseResponse(BaseModel):
    id: str
    category: str
    amount: Decimal
    description: Optional[str]
    incurred_at: datetime
    created_at: datetime

    model_config = {"from_attributes": True}
