from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field, field_validator


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: Optional[str] = None
    is_active: bool = True


class CategoryUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    parent_id: Optional[str] = None
    is_active: Optional[bool] = None


class CategoryResponse(BaseModel):
    id: str
    name: str
    parent_id: Optional[str]
    is_active: bool

    model_config = {"from_attributes": True}


class ProductCreate(BaseModel):
    category_id: Optional[str] = None
    sku: str = Field(min_length=1, max_length=80)
    barcode: Optional[str] = Field(default=None, max_length=100)
    name: str = Field(min_length=1, max_length=200)
    unit: str = Field(default="unit", min_length=1, max_length=30)
    selling_price: Decimal = Field(ge=Decimal("0"))
    cost_price: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    tax_rate: Decimal = Field(default=Decimal("0"), ge=Decimal("0"), le=Decimal("100"))
    minimum_stock: Decimal = Field(default=Decimal("0"), ge=Decimal("0"))
    is_active: bool = True

    @field_validator("sku", "barcode")
    @classmethod
    def normalize_identifiers(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        return value or None


class ProductUpdate(BaseModel):
    category_id: Optional[str] = None
    sku: Optional[str] = Field(default=None, min_length=1, max_length=80)
    barcode: Optional[str] = Field(default=None, max_length=100)
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    unit: Optional[str] = Field(default=None, min_length=1, max_length=30)
    selling_price: Optional[Decimal] = Field(default=None, ge=Decimal("0"))
    cost_price: Optional[Decimal] = Field(default=None, ge=Decimal("0"))
    tax_rate: Optional[Decimal] = Field(
        default=None, ge=Decimal("0"), le=Decimal("100")
    )
    minimum_stock: Optional[Decimal] = Field(default=None, ge=Decimal("0"))
    is_active: Optional[bool] = None


class ProductResponse(BaseModel):
    id: str
    category_id: Optional[str]
    sku: str
    barcode: Optional[str]
    name: str
    unit: str
    selling_price: Decimal
    cost_price: Decimal
    tax_rate: Decimal
    minimum_stock: Decimal
    is_active: bool

    model_config = {"from_attributes": True}
