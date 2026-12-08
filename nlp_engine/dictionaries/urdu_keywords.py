URDU_COMMAND_MARKERS = frozenset(
    {
        "دکھائیں",
        "دکھاؤ",
        "بتائیں",
        "بتاؤ",
        "شامل",
        "بنائیں",
        "تبدیل",
        "کم",
        "زیادہ",
    }
)

URDU_INTENT_KEYWORDS = {
    "GET_SALES_REPORT": frozenset({"فروخت", "رپورٹ", "آمدنی", "خلاصہ"}),
    "GET_PRODUCT_STOCK": frozenset({"اسٹاک", "ذخیرہ", "مقدار"}),
    "GET_LOW_STOCK": frozenset({"کم", "اسٹاک", "ختم"}),
    "GET_SALES_HISTORY": frozenset({"فروخت", "تاریخ", "سابقہ"}),
    "GET_EXPENSE_REPORT": frozenset({"اخراجات", "خرچ", "رپورٹ"}),
    "GET_PRODUCT_REPORT": frozenset({"مصنوعات", "رپورٹ", "فروخت"}),
    "CREATE_PRODUCT": frozenset({"شامل", "بنائیں", "نیا", "مصنوعات"}),
    "UPDATE_PRODUCT": frozenset({"تبدیل", "اپڈیٹ", "مصنوعات", "قیمت"}),
    "CREATE_SALE": frozenset({"فروخت", "درج", "سیل"}),
    "CREATE_STOCK_ADJUSTMENT": frozenset({"اسٹاک", "اضافہ", "کم"}),
}
