import pytest

from nlp_engine.classification import (
    ClassificationStatus,
    classify_intent,
)
from nlp_engine.models import ErrorCode, Intent
from nlp_engine.normalization import normalize_command


@pytest.mark.parametrize(
    ("command", "intent"),
    [
        ("Show today's sales", Intent.GET_SALES_REPORT),
        ("چینی کا اسٹاک دکھاؤ", Intent.GET_PRODUCT_STOCK),
        ("low stock walay products dikhao", Intent.GET_LOW_STOCK),
        ("Pichlay sales dikhao", Intent.GET_SALES_HISTORY),
        ("اخراجات کی رپورٹ دکھائیں", Intent.GET_EXPENSE_REPORT),
        ("show top products", Intent.GET_PRODUCT_REPORT),
        ("نئی مصنوعات شامل کریں", Intent.CREATE_PRODUCT),
        ("change product price", Intent.UPDATE_PRODUCT),
        ("فروخت درج کریں", Intent.CREATE_SALE),
        ("stock barhao", Intent.CREATE_STOCK_ADJUSTMENT),
    ],
)
def test_classifier_matches_catalogue_intents(command: str, intent: Intent) -> None:
    result = classify_intent(command)

    assert intent in result.candidate_intents
    assert result.status in {
        ClassificationStatus.MATCHED,
        ClassificationStatus.UNSUPPORTED,
    }


def test_classifier_marks_unapproved_backend_intent_unsupported() -> None:
    result = classify_intent("show sales history")

    assert result.intent is Intent.GET_SALES_HISTORY
    assert result.status is ClassificationStatus.UNSUPPORTED
    assert result.error_code is ErrorCode.UNSUPPORTED_INTENT


def test_classifier_marks_multiple_distinct_intents_as_conflicting() -> None:
    result = classify_intent("show sales report and create sale")

    assert result.status is ClassificationStatus.CONFLICT
    assert result.intent is None
    assert result.candidate_intents == (
        Intent.GET_SALES_REPORT,
        Intent.CREATE_SALE,
    )
    assert result.error_code is ErrorCode.CONFLICTING_INTENTS


def test_classifier_rejects_unknown_and_near_substring_commands() -> None:
    for command in ("run SQL query", "showcase"):
        result = classify_intent(command)
        assert result.status is ClassificationStatus.UNKNOWN
        assert result.error_code is ErrorCode.UNSUPPORTED_COMMAND


def test_classifier_uses_token_boundaries_and_accepts_normalized_input() -> None:
    normalized = normalize_command("Rice ka stock check karo")

    result = classify_intent(normalized)

    assert result.intent is Intent.GET_PRODUCT_STOCK
    assert result.status is ClassificationStatus.MATCHED
