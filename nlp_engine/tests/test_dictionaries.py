from nlp_engine.config import INTENT_CATALOG_VERSION
from nlp_engine.dictionaries.english_keywords import ENGLISH_INTENT_KEYWORDS
from nlp_engine.dictionaries.intent_phrases import (
    INTENT_CATALOG,
    IntentKind,
    get_intent_definition,
)
from nlp_engine.dictionaries.number_words import (
    ENGLISH_NUMBER_WORDS,
    ROMAN_URDU_NUMBER_WORDS,
    URDU_NUMBER_WORDS,
)
from nlp_engine.dictionaries.retail_terms import PRODUCT_TERMS, RETAIL_CONCEPTS
from nlp_engine.dictionaries.roman_urdu_keywords import ROMAN_URDU_INTENT_KEYWORDS
from nlp_engine.dictionaries.synonyms import TERM_SYNONYMS
from nlp_engine.dictionaries.units import ENGLISH_UNIT_NORMALIZATIONS, UNIT_ALIASES
from nlp_engine.dictionaries.urdu_keywords import URDU_INTENT_KEYWORDS
from nlp_engine.models import Intent


def test_catalogue_contains_only_the_ten_versioned_supported_intents() -> None:
    definitions = {definition.intent: definition for definition in INTENT_CATALOG}

    assert set(definitions) == set(Intent)
    assert len(definitions) == 10
    assert all(
        definition.version == INTENT_CATALOG_VERSION
        for definition in definitions.values()
    )
    assert {
        intent
        for intent, definition in definitions.items()
        if definition.backend_supported
    } == {
        Intent.GET_SALES_REPORT,
        Intent.GET_PRODUCT_STOCK,
        Intent.GET_LOW_STOCK,
        Intent.CREATE_PRODUCT,
        Intent.CREATE_STOCK_ADJUSTMENT,
    }


def test_each_intent_has_multilingual_phrases_and_contract_metadata() -> None:
    for definition in INTENT_CATALOG:
        assert definition.english_phrases
        assert definition.urdu_phrases
        assert definition.roman_urdu_phrases
        assert definition.mixed_phrases
        assert definition.supported_patterns
        assert definition.examples
        assert definition.negative_examples
        assert definition.requires_confirmation is (definition.kind is IntentKind.WRITE)

    assert get_intent_definition(Intent.CREATE_SALE).backend_supported is False


def test_language_keyword_dictionaries_cover_the_same_catalogue() -> None:
    expected_ids = {intent.value for intent in Intent}

    assert set(ENGLISH_INTENT_KEYWORDS) == expected_ids
    assert set(URDU_INTENT_KEYWORDS) == expected_ids
    assert set(ROMAN_URDU_INTENT_KEYWORDS) == expected_ids


def test_retail_synonyms_units_and_number_words_have_canonical_targets() -> None:
    canonical_terms = set(PRODUCT_TERMS) | set(RETAIL_CONCEPTS)

    assert set(TERM_SYNONYMS.values()) <= canonical_terms
    assert set(UNIT_ALIASES) == {
        "piece",
        "packet",
        "box",
        "kilogram",
        "gram",
        "litre",
        "bottle",
        "dozen",
    }
    assert ENGLISH_UNIT_NORMALIZATIONS["packets"] == "packet"
    assert ENGLISH_NUMBER_WORDS["twelve"] == 12
    assert URDU_NUMBER_WORDS["بارہ"] == 12
    assert ROMAN_URDU_NUMBER_WORDS["barah"] == 12
