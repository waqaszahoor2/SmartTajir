from datetime import date, datetime, timezone

import pytest

from nlp_engine import (
    CommandRequest,
    ConversationContext,
    ErrorCode,
    Intent,
    LanguageHint,
    NLPError,
    NLPResult,
    ResultStatus,
)
from nlp_engine.models import Clarification


def make_result(**overrides) -> NLPResult:
    values = {
        "original_input": "Show cooking oil stock",
        "normalized_input": "show cooking oil stock",
        "intent": Intent.GET_PRODUCT_STOCK,
        "confidence": 0.9,
        "negated": False,
        "requires_confirmation": False,
        "status": ResultStatus.ACCEPTED,
        "action_description": "Interpret as a product stock query",
        "language_hints": (LanguageHint.ENGLISH,),
        "entities": {"product_name": "cooking oil"},
        "confidence_details": {"intent_match": 0.9},
    }
    values.update(overrides)
    return NLPResult(**values)


def test_result_serializes_enums_tuples_and_unicode_as_json() -> None:
    result = make_result(
        original_input="چینی کا اسٹاک دکھاؤ",
        normalized_input="چینی کا اسٹاک دکھاؤ",
        language_hints=(LanguageHint.URDU_SCRIPT, LanguageHint.MIXED),
    )

    payload = result.to_dict()

    assert payload["schema_version"] == "1.0"
    assert payload["intent"] == "GET_PRODUCT_STOCK"
    assert payload["language_hints"] == ["urdu_script", "mixed"]
    assert "چینی" in result.to_json()


def test_write_confirmation_and_negation_invariants() -> None:
    with pytest.raises(ValueError, match="write intent and confirmation"):
        make_result(
            intent=Intent.CREATE_PRODUCT,
            status=ResultStatus.CONFIRMATION_REQUIRED,
            requires_confirmation=False,
        )

    with pytest.raises(ValueError, match="negated write"):
        make_result(
            intent=Intent.CREATE_SALE,
            status=ResultStatus.CONFIRMATION_REQUIRED,
            requires_confirmation=True,
            negated=True,
        )


def test_clarification_and_rejection_require_structured_details() -> None:
    with pytest.raises(ValueError, match="need a clarification"):
        make_result(status=ResultStatus.CLARIFICATION_REQUIRED)

    with pytest.raises(ValueError, match="need a structured error"):
        make_result(status=ResultStatus.REJECTED, intent=None)

    result = make_result(
        status=ResultStatus.REJECTED,
        intent=None,
        error=NLPError(ErrorCode.UNSUPPORTED_COMMAND, "Command is out of scope"),
    )
    assert result.to_dict()["error"] == {
        "code": "UNSUPPORTED_COMMAND",
        "message": "Command is out of scope",
    }


def test_request_validates_size_timezone_and_explicit_context() -> None:
    with pytest.raises(ValueError, match="non-empty"):
        CommandRequest("  ")
    with pytest.raises(ValueError, match="maximum"):
        CommandRequest("x" * 2_001)
    with pytest.raises(ValueError, match="supplied together"):
        CommandRequest("sales today", reference_date=date(2026, 12, 8))
    with pytest.raises(ValueError, match="valid IANA timezone key"):
        CommandRequest(
            "sales today",
            reference_date=date(2026, 12, 8),
            shop_timezone="../Not-A_Zone",
        )

    context = ConversationContext(
        pending_intent=Intent.GET_PRODUCT_STOCK,
        expires_at=datetime(2026, 12, 8, tzinfo=timezone.utc),
        entities={"product_name": "oil"},
    )
    request = CommandRequest(
        "five litre",
        context=context,
        reference_date=date(2026, 12, 8),
        shop_timezone="Asia/Karachi",
    )
    assert request.to_dict()["context"]["expires_at"] == "2026-12-08T00:00:00+00:00"


def test_invalid_context_values_and_non_json_entities_are_rejected() -> None:
    with pytest.raises(ValueError, match="timezone-aware"):
        ConversationContext(
            pending_intent=Intent.GET_PRODUCT_STOCK,
            expires_at=datetime(2026, 12, 8),
        )
    with pytest.raises(TypeError, match="non-JSON"):
        ConversationContext(
            pending_intent=Intent.GET_PRODUCT_STOCK,
            expires_at=datetime(2026, 12, 8, tzinfo=timezone.utc),
            entities={"invalid": object()},
        )


def test_clarification_serializes_pending_intent_without_identity_fields() -> None:
    clarification = Clarification(
        reason="product ambiguity",
        question="Which oil size?",
        ambiguous_fields=("product_name",),
        pending_intent=Intent.GET_PRODUCT_STOCK,
    )

    assert clarification.to_dict() == {
        "reason": "product ambiguity",
        "question": "Which oil size?",
        "missing_fields": [],
        "ambiguous_fields": ["product_name"],
        "pending_intent": "GET_PRODUCT_STOCK",
        "awaiting_confirmation": False,
    }
