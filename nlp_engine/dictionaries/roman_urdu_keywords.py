ROMAN_URDU_MARKERS = frozenset(
    {
        "aaj",
        "barhao",
        "batao",
        "batado",
        "btao",
        "cheeni",
        "chini",
        "dikha",
        "dikhao",
        "dikhado",
        "kal",
        "kar",
        "karo",
        "kitna",
        "kitni",
        "krdo",
        "maal",
        "pichlay",
        "pichle",
        "tel",
    }
)

ROMAN_URDU_PARTICLES = frozenset({"ka", "ki", "ke"})

ROMAN_URDU_INTENT_KEYWORDS = {
    "GET_SALES_REPORT": frozenset({"sales", "report", "bikri", "hisab"}),
    "GET_PRODUCT_STOCK": frozenset({"stock", "maal", "kitna", "kitni"}),
    "GET_LOW_STOCK": frozenset({"kam", "stock", "maal"}),
    "GET_SALES_HISTORY": frozenset({"pichlay", "pichle", "sales", "bikri"}),
    "GET_EXPENSE_REPORT": frozenset({"kharcha", "kharchay", "report"}),
    "GET_PRODUCT_REPORT": frozenset({"product", "maal", "report"}),
    "CREATE_PRODUCT": frozenset({"naya", "product", "shamil", "karo"}),
    "UPDATE_PRODUCT": frozenset({"badlo", "tabdeel", "update", "karo"}),
    "CREATE_SALE": frozenset({"sale", "bikri", "becho", "karo"}),
    "CREATE_STOCK_ADJUSTMENT": frozenset({"stock", "maal", "barhao", "kam", "karo"}),
}
