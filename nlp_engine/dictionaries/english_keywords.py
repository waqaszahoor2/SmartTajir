ENGLISH_INDICATORS = frozenset(
    {
        "add",
        "bottle",
        "bottles",
        "box",
        "boxes",
        "check",
        "cooking",
        "create",
        "display",
        "expense",
        "low",
        "month",
        "oil",
        "packet",
        "packets",
        "product",
        "report",
        "rice",
        "sale",
        "sales",
        "show",
        "sugar",
        "today",
        "tomorrow",
        "update",
        "week",
        "yesterday",
    }
)

ENGLISH_INTENT_KEYWORDS = {
    "GET_SALES_REPORT": frozenset({"sales", "report", "revenue", "summary"}),
    "GET_PRODUCT_STOCK": frozenset({"stock", "inventory", "quantity"}),
    "GET_LOW_STOCK": frozenset({"low", "stock", "reorder"}),
    "GET_SALES_HISTORY": frozenset({"sales", "history", "transactions"}),
    "GET_EXPENSE_REPORT": frozenset({"expense", "expenses", "costs"}),
    "GET_PRODUCT_REPORT": frozenset({"product", "products", "top", "report"}),
    "CREATE_PRODUCT": frozenset({"add", "create", "new", "product"}),
    "UPDATE_PRODUCT": frozenset({"update", "change", "edit", "product"}),
    "CREATE_SALE": frozenset({"sale", "sell", "checkout", "record"}),
    "CREATE_STOCK_ADJUSTMENT": frozenset(
        {"adjust", "increase", "decrease", "stock", "inventory"}
    ),
}
