from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.rbac import Principal
from app.models import AuditEvent, Customer, Expense, Sale
from app.schemas.customers import CustomerCreate, CustomerUpdate
from app.schemas.expenses import ExpenseCreate, ExpenseUpdate


class CustomerExpenseService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def audit(
        self,
        principal: Principal,
        event_type: str,
        resource_id: str,
        details: dict,
    ) -> None:
        self.db.add(
            AuditEvent(
                actor_user_id=principal.user.id,
                event_type=event_type,
                resource_type="retail",
                resource_id=resource_id,
                details=str(details),
            )
        )

    def create_customer(
        self,
        payload: CustomerCreate,
        principal: Principal,
    ) -> Customer:
        name = payload.name.strip()
        existing = self.db.scalar(
            select(Customer).where(func.lower(Customer.name) == name.lower())
        )
        if existing is not None:
            raise AppError("DUPLICATE_CUSTOMER", "Customer already exists", 409)
        customer = Customer(
            name=name,
            phone=payload.phone,
            email=payload.email,
            is_active=payload.is_active,
        )
        self.db.add(customer)
        self.db.flush()
        self.audit(principal, "customer.created", customer.id, {"name": name})
        return customer

    def update_customer(
        self,
        customer_id: str,
        payload: CustomerUpdate,
        principal: Principal,
    ) -> Customer:
        customer = self.db.get(Customer, customer_id)
        if customer is None:
            raise AppError("CUSTOMER_NOT_FOUND", "Customer not found", 404)
        if payload.name is not None:
            name = payload.name.strip()
            duplicate = self.db.scalar(
                select(Customer).where(
                    func.lower(Customer.name) == name.lower(),
                    Customer.id != customer.id,
                )
            )
            if duplicate is not None:
                raise AppError("DUPLICATE_CUSTOMER", "Customer already exists", 409)
            customer.name = name
        for field in ("phone", "email", "is_active"):
            value = getattr(payload, field)
            if value is not None:
                setattr(customer, field, value)
        self.db.flush()
        self.audit(principal, "customer.updated", customer.id, {"name": customer.name})
        return customer

    def search_customers(
        self,
        search: str | None,
        is_active: bool | None,
        page: int,
        page_size: int,
    ) -> tuple[list[Customer], int]:
        stmt = select(Customer)
        if search:
            pattern = f"%{search.lower()}%"
            stmt = stmt.where(
                func.lower(Customer.name).like(pattern)
                | func.lower(func.coalesce(Customer.phone, "")).like(pattern)
                | func.lower(func.coalesce(Customer.email, "")).like(pattern)
            )
        if is_active is not None:
            stmt = stmt.where(Customer.is_active == is_active)
        count = self.db.scalar(
            select(func.count()).select_from(stmt.order_by(None).subquery())
        )
        customers = self.db.scalars(
            stmt.order_by(Customer.name)
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
        return list(customers), count or 0

    def customer_history(
        self,
        customer_id: str,
        page: int,
        page_size: int,
    ) -> tuple[list[Sale], int]:
        customer = self.db.get(Customer, customer_id)
        if customer is None:
            raise AppError("CUSTOMER_NOT_FOUND", "Customer not found", 404)
        stmt = select(Sale).where(Sale.customer_id == customer_id)
        count = self.db.scalar(
            select(func.count()).select_from(stmt.order_by(None).subquery())
        )
        sales = self.db.scalars(
            stmt.order_by(Sale.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
        return list(sales), count or 0

    def create_expense(
        self,
        payload: ExpenseCreate,
        principal: Principal,
    ) -> Expense:
        expense = Expense(
            category=payload.category.strip(),
            amount=payload.amount,
            description=payload.description,
            incurred_at=payload.incurred_at,
            created_by_user_id=principal.user.id,
        )
        self.db.add(expense)
        self.db.flush()
        self.audit(
            principal,
            "expense.created",
            expense.id,
            {"category": expense.category, "amount": str(expense.amount)},
        )
        return expense

    def list_expenses(
        self,
        category: str | None,
        page: int,
        page_size: int,
    ) -> tuple[list[Expense], int]:
        stmt = select(Expense)
        if category:
            stmt = stmt.where(func.lower(Expense.category) == category.lower())
        count = self.db.scalar(
            select(func.count()).select_from(stmt.order_by(None).subquery())
        )
        expenses = self.db.scalars(
            stmt.order_by(Expense.incurred_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
        return list(expenses), count or 0

    def update_expense(
        self,
        expense_id: str,
        payload: ExpenseUpdate,
        principal: Principal,
    ) -> Expense:
        expense = self.db.get(Expense, expense_id)
        if expense is None:
            raise AppError("EXPENSE_NOT_FOUND", "Expense not found", 404)
        for field in ("category", "amount", "description", "incurred_at"):
            value = getattr(payload, field)
            if value is not None:
                setattr(expense, field, value.strip() if field == "category" and value else value)
        self.db.flush()
        self.audit(
            principal,
            "expense.updated",
            expense.id,
            {"category": expense.category, "amount": str(expense.amount)},
        )
        return expense
