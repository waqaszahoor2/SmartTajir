from datetime import datetime
from decimal import Decimal
from pydantic import BaseModel, model_validator


class DateRange(BaseModel):
    start: datetime
    end: datetime

    @model_validator(mode="after")
    def validate_range(self):
        if self.end < self.start:
            raise ValueError("end must be after start")
        if self.start.tzinfo is None or self.end.tzinfo is None:
            raise ValueError("Date boundaries must include a timezone")
        return self


class SalesSummary(BaseModel):
    revenue: Decimal
    cost: Decimal
    gross_profit: Decimal
    expenses: Decimal
    estimated_net_profit: Decimal
    sale_count: int
