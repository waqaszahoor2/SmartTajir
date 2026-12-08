from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.auth import get_settings, validate_csrf, validate_mutation_origin
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.models import BusinessSettings

router = APIRouter(prefix="/settings", tags=["settings"])


class StoreSettingsUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    city: str = Field(min_length=1, max_length=100)
    address: str = Field(default="", max_length=255)
    tax_rate: str = Field(default="5%", pattern=r"^(0|5|10|15|17)%$")


@router.get("")
async def get_store_settings(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("catalog.read")),
) -> dict[str, str]:
    del principal
    records = db.scalars(
        select(BusinessSettings).where(
            BusinessSettings.key.in_(
                ("store_name", "store_city", "store_address", "sales_tax_rate")
            )
        )
    )
    values = {record.key: record.value for record in records}
    return {
        "name": values.get("store_name", "Al-Noor General Store"),
        "city": values.get("store_city", "Multan"),
        "address": values.get("store_address", ""),
        "tax_rate": values.get("sales_tax_rate", "5%"),
    }


@router.patch("")
async def update_store_settings(
    payload: StoreSettingsUpdate,
    request: Request,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("settings.manage")),
) -> dict[str, str]:
    validate_mutation_origin(request, get_settings(request))
    validate_csrf(request, db)
    values = {
        "store_name": payload.name.strip(),
        "store_city": payload.city.strip(),
        "store_address": payload.address.strip(),
        "sales_tax_rate": payload.tax_rate,
    }
    for key, value in values.items():
        record = db.scalar(
            select(BusinessSettings).where(BusinessSettings.key == key)
        )
        if record is None:
            db.add(BusinessSettings(branch_id=None, key=key, value=value))
        else:
            record.value = value
    from app.services.auth_service import audit

    audit(db, "settings.store_updated", principal.user.id, {"keys": sorted(values)})
    db.flush()
    return {
        "name": values["store_name"],
        "city": values["store_city"],
        "address": values["store_address"],
        "tax_rate": values["sales_tax_rate"],
    }
