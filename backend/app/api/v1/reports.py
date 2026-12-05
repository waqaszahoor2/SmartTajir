from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.rbac import Principal, require_permission
from app.db.dependencies import get_db_session
from app.models import AuditEvent
from app.repositories.report_repository import ReportRepository
from app.repositories.procurement_repository import ProcurementRepository
from app.services.inventory_service import InventoryService

router = APIRouter(prefix="/reports", tags=["reports"])


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def sales_summary_response(db: Session, start: datetime, end: datetime) -> dict:
    validate_report_range(start, end)
    revenue, cost, sale_count = ReportRepository(db).sales_summary(start, end)
    expenses = ReportRepository(db).expenses_summary(start, end)
    gross_profit = revenue - cost
    return {
        "revenue": str(revenue),
        "cost": str(cost),
        "gross_profit": str(gross_profit),
        "expenses": str(expenses),
        "estimated_net_profit": str(gross_profit - expenses),
        "sale_count": sale_count,
    }


def validate_report_range(start: datetime, end: datetime) -> None:
    if start.tzinfo is None or end.tzinfo is None:
        raise AppError(
            "INVALID_DATE_RANGE",
            "Date boundaries must include a timezone",
            422,
        )
    if end < start:
        raise AppError(
            "INVALID_DATE_RANGE",
            "end must be after start",
            422,
        )


@router.get("/sales")
async def sales_report(
    start: datetime,
    end: datetime,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    validate_report_range(start, end)
    revenue, cost, sale_count = ReportRepository(db).sales_summary(start, end)
    expenses = ReportRepository(db).expenses_summary(start, end)
    gross_profit = revenue - cost
    return {
        "revenue": str(revenue),
        "cost": str(cost),
        "gross_profit": str(gross_profit),
        "expenses": str(expenses),
        "estimated_net_profit": str(gross_profit - expenses),
        "sale_count": sale_count,
        "profit_methodology": (
            "estimated = net sales revenue excluding tax - sold item cost "
            "- operating expenses; sold item cost uses current product cost"
        ),
    }


@router.get("/sales/daily")
async def daily_sales_report(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    now = utc_now()
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return sales_summary_response(db, start, now)


@router.get("/sales/weekly")
async def weekly_sales_report(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    now = utc_now()
    return sales_summary_response(db, now - timedelta(days=7), now)


@router.get("/sales/monthly")
async def monthly_sales_report(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    now = utc_now()
    return sales_summary_response(db, now - timedelta(days=30), now)


@router.get("/products/top")
async def top_products(
    start: datetime,
    end: datetime,
    limit: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    validate_report_range(start, end)
    return {
        "items": ReportRepository(db).top_products(start, end, limit)
    }


@router.get("/inventory")
async def inventory_report(
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.sales")),
) -> dict:
    del principal
    return {
        "items": ReportRepository(db).inventory_status(),
        "valuation": str(InventoryService(db).valuation()),
        "low_stock": [
            {"id": product.id, "sku": product.sku, "name": product.name}
            for product in InventoryService(db).low_stock()
        ],
    }


@router.get("/purchases")
async def purchase_history(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.financial")),
) -> dict:
    del principal
    purchases = ProcurementRepository(db).list_purchases()
    start = (page - 1) * page_size
    paged = purchases[start:start + page_size]
    return {
        "items": [
            {
                "id": purchase.id,
                "supplier_id": purchase.supplier_id,
                "status": purchase.status.value,
                "total_amount": str(purchase.total_amount),
                "created_at": purchase.created_at.isoformat(),
            }
            for purchase in paged
        ],
        "total": len(purchases),
        "page": page,
        "page_size": page_size,
    }


@router.get("/employee-activity")
async def employee_activity(
    start: datetime,
    end: datetime,
    db: Session = Depends(get_db_session),
    principal: Principal = Depends(require_permission("reports.employee")),
) -> dict:
    del principal
    validate_report_range(start, end)
    start = start.astimezone(timezone.utc)
    end = end.astimezone(timezone.utc)
    events = db.scalars(
        select(AuditEvent)
        .where(AuditEvent.created_at >= start, AuditEvent.created_at <= end)
        .order_by(AuditEvent.created_at.desc())
    ).all()
    return {
        "items": [
            {
                "id": event.id,
                "actor_user_id": event.actor_user_id,
                "event_type": event.event_type,
                "resource_type": event.resource_type,
                "resource_id": event.resource_id,
                "created_at": event.created_at.isoformat(),
            }
            for event in events
        ]
    }
