from dataclasses import dataclass
from enum import StrEnum

from nlp_engine.config import INTENT_CATALOG_VERSION
from nlp_engine.models import Intent


class IntentKind(StrEnum):
    READ = "read"
    WRITE = "write"


@dataclass(frozen=True, slots=True)
class IntentDefinition:
    intent: Intent
    description: str
    kind: IntentKind
    english_phrases: tuple[str, ...]
    urdu_phrases: tuple[str, ...]
    roman_urdu_phrases: tuple[str, ...]
    mixed_phrases: tuple[str, ...]
    required_entities: tuple[str, ...]
    optional_entities: tuple[str, ...]
    conditional_entities: tuple[str, ...]
    requires_confirmation: bool
    supported_patterns: tuple[str, ...]
    examples: tuple[str, ...]
    negative_examples: tuple[str, ...]
    backend_supported: bool
    version: str = INTENT_CATALOG_VERSION


INTENT_CATALOG = (
    IntentDefinition(
        Intent.GET_SALES_REPORT,
        "Retrieve a sales summary for a requested period.",
        IntentKind.READ,
        ("show sales report", "sales summary", "show today's sales"),
        ("فروخت کی رپورٹ دکھائیں", "آج کی فروخت بتائیں"),
        ("sales report dikhao", "aaj ki sales batao"),
        ("Aaj ki sales report show karo", "Pichlay week ki sales report dikhao"),
        ("start_date", "end_date"),
        (),
        (),
        False,
        ("sales/report [date range]", "show [date range] sales"),
        ("Show this week's sales report", "Aaj ki sales report dikhao"),
        ("Add a sale", "Create a product"),
        True,
    ),
    IntentDefinition(
        Intent.GET_PRODUCT_STOCK,
        "Read the current stock balance of one product.",
        IntentKind.READ,
        ("show product stock", "check stock for a product"),
        ("مصنوعات کا اسٹاک دکھائیں", "چینی کا اسٹاک دکھاؤ"),
        ("maal ka stock dikhao", "chini ka stock check karo"),
        ("Show cooking oil ka stock", "Rice ka stock check karo"),
        ("product_reference",),
        (),
        (),
        False,
        ("stock for <product>", "show <product> stock"),
        ("Show rice stock", "Chini ka stock dikhao"),
        ("Add stock to rice", "Show low-stock products"),
        True,
    ),
    IntentDefinition(
        Intent.GET_LOW_STOCK,
        "List products at or below their configured low-stock threshold.",
        IntentKind.READ,
        ("show low stock", "list low-stock products"),
        ("کم اسٹاک والی چیزیں دکھائیں", "کم اسٹاک مصنوعات بتائیں"),
        ("low stock walay products dikhao", "kon sa maal kam hai"),
        ("Low stock items dikhao", "Show low stock products"),
        (),
        (),
        (),
        False,
        ("show/list low-stock products",),
        ("Show low stock items", "Kam stock walay products dikhao"),
        ("Show rice stock", "Increase stock for sugar"),
        True,
    ),
    IntentDefinition(
        Intent.GET_SALES_HISTORY,
        "List individual sales for a requested period.",
        IntentKind.READ,
        ("show sales history", "list past sales"),
        ("فروخت کی تاریخ دکھائیں", "پچھلی فروخت دکھائیں"),
        ("pichlay sales dikhao", "purani sales ki list dikhao"),
        ("Pichlay hafte ki sales list show karo",),
        ("start_date", "end_date"),
        (),
        (),
        False,
        ("sales history/list [date range]",),
        ("Show yesterday's sales history", "Pichlay haftay ki sales dikhao"),
        ("Show sales report", "Record a sale"),
        False,
    ),
    IntentDefinition(
        Intent.GET_EXPENSE_REPORT,
        "Summarize operating expenses for a requested period.",
        IntentKind.READ,
        ("show expense report", "list expenses"),
        ("اخراجات کی رپورٹ دکھائیں", "آج کے اخراجات بتائیں"),
        ("kharchon ki report dikhao", "aaj ka kharcha batao"),
        ("Aaj ke expenses report dikhao",),
        ("start_date", "end_date"),
        (),
        (),
        False,
        ("expense report/list [date range]",),
        ("Show this month's expenses", "Aaj ke kharchay batao"),
        ("Show sales report", "Create an expense"),
        False,
    ),
    IntentDefinition(
        Intent.GET_PRODUCT_REPORT,
        "Retrieve a product-focused report supported by the backend.",
        IntentKind.READ,
        ("show product report", "show top products"),
        ("مصنوعات کی رپورٹ دکھائیں", "زیادہ فروخت ہونے والی مصنوعات دکھائیں"),
        ("products ki report dikhao", "sab se zyada biknay wala maal dikhao"),
        ("Top products ki report show karo",),
        (),
        ("start_date", "end_date"),
        (),
        False,
        ("product report [date range]", "show top products"),
        ("Show top products", "Show product stock"),
        ("Show sales report", "Update product price"),
        False,
    ),
    IntentDefinition(
        Intent.CREATE_PRODUCT,
        "Create a product catalogue record.",
        IntentKind.WRITE,
        ("create product", "add a new product"),
        ("نئی مصنوعات شامل کریں", "نیا پروڈکٹ بنائیں"),
        ("naya product shamil karo", "naya maal add karo"),
        ("Add a new product banao",),
        ("sku", "product_name", "selling_price"),
        ("barcode", "cost_price", "tax_rate", "minimum_stock"),
        ("category",),
        True,
        ("create/add product <name> with <price>",),
        ("Add a new product called tea", "Naya product banao"),
        ("Add 10 packets of sugar", "Adjust sugar stock"),
        True,
    ),
    IntentDefinition(
        Intent.UPDATE_PRODUCT,
        "Update one or more fields on an existing product.",
        IntentKind.WRITE,
        ("update product", "change product price"),
        ("مصنوعات کی قیمت تبدیل کریں", "پروڈکٹ کا نام اپڈیٹ کریں"),
        ("product ki qeemat badlo", "is maal ka price update karo"),
        ("Rice ka price update karo",),
        ("product_reference", "fields", "new_values"),
        (),
        ("field",),
        True,
        ("update <product> <field> to <value>",),
        ("Change sugar price to 80", "Product ka naam badlo"),
        ("Create a product", "Show product stock"),
        False,
    ),
    IntentDefinition(
        Intent.CREATE_SALE,
        "Record a sale containing one or more product items.",
        IntentKind.WRITE,
        ("create sale", "record a sale"),
        ("فروخت درج کریں", "نئی سیل بنائیں"),
        ("sale darj karo", "yeh cheezen bech do"),
        ("3 oil bottles ki sale banao",),
        ("items",),
        ("customer_reference",),
        ("payment",),
        True,
        ("create/record sale with <items>",),
        ("Create sale of 3 oil bottles", "3 cheezen bech do"),
        ("Show sales report", "Create a product"),
        False,
    ),
    IntentDefinition(
        Intent.CREATE_STOCK_ADJUSTMENT,
        "Change the stock balance of an existing product.",
        IntentKind.WRITE,
        ("adjust stock", "increase stock", "decrease stock"),
        ("اسٹاک میں اضافہ کریں", "اسٹاک کم کریں"),
        ("stock barhao", "maal barhao", "maal kam karo"),
        ("Sugar ka stock 10 packet barhao",),
        ("product_reference", "quantity_delta", "reason"),
        ("unit",),
        (),
        True,
        ("adjust <product> stock by <quantity>",),
        ("Add 10 packets sugar to stock", "Chini ka stock 5 kam karo"),
        ("Create a sale", "Show product stock"),
        True,
    ),
)


def get_intent_definition(intent: Intent) -> IntentDefinition:
    for definition in INTENT_CATALOG:
        if definition.intent is intent:
            return definition
    raise KeyError(f"No intent definition for {intent!r}")
