import pytest

from nlp_engine.models import LanguageHint
from nlp_engine.normalization import normalize_command
from nlp_engine.normalization.tokenization import normalize_punctuation, tokenize


def test_english_case_whitespace_punctuation_and_unit_plurals() -> None:
    result = normalize_command("  ADD 10 packets of suger, please! ")

    assert result.original_input == "  ADD 10 packets of suger, please! "
    assert result.normalized_text == "add 10 packet of sugar please"
    assert result.language_hints == (LanguageHint.ENGLISH,)
    assert {change.rule for change in result.transformations} >= {
        "casefold",
        "punctuation",
        "whitespace",
        "english_spelling",
        "english_unit_plural",
    }


def test_roman_urdu_variants_are_replaced_only_as_whole_tokens() -> None:
    result = normalize_command("Btao, chini ka stock dikhado!")
    unrelated = normalize_command("sbatadoes chini")

    assert result.normalized_text == "batao cheeni ka stock dikha do"
    assert result.language_hints == (LanguageHint.ROMAN_URDU,)
    assert any(
        change.original == "btao" and change.normalized == "batao"
        for change in result.transformations
    )
    assert unrelated.normalized_text == "sbatadoes cheeni"


def test_mixed_english_and_roman_urdu_is_not_mislabeled_as_english() -> None:
    result = normalize_command("Rice ka stock check karo")

    assert result.normalized_text == "rice ka stock check karo"
    assert result.language_hints == (LanguageHint.MIXED,)


@pytest.mark.parametrize(
    ("command", "expected"),
    [
        ("Show cooking oil ka stock.", "show cooking oil ka stock"),
        ("Add 10 packets cheeni.", "add 10 packet cheeni"),
        (
            "Pichlay week ki sales report dikhao.",
            "pichlay week ki sales report dikhao",
        ),
        ("Rice ka stock check karo.", "rice ka stock check karo"),
        ("Aaj ki sales report show karo.", "aaj ki sales report show karo"),
    ],
)
def test_prompt_mixed_language_examples(command: str, expected: str) -> None:
    result = normalize_command(command)

    assert result.normalized_text == expected
    assert result.language_hints == (LanguageHint.MIXED,)


def test_urdu_script_digits_variants_and_punctuation_are_normalized() -> None:
    result = normalize_command("كِتاب؟ ۱۲٣، ٠٤")

    assert result.normalized_text == "کِتاب 123 04"
    assert result.language_hints == (LanguageHint.URDU_SCRIPT,)
    assert any(
        change.rule == "urdu_character_variant" for change in result.transformations
    )
    assert any(change.rule == "urdu_digit" for change in result.transformations)


def test_punctuation_preserves_decimal_hyphen_and_negation_apostrophe() -> None:
    assert normalize_punctuation("10.5 kg, SKU-12, don't") == "10.5 kg  SKU-12  don't"


def test_tokenizer_reports_exact_spans_for_mixed_scripts_and_identifiers() -> None:
    text = "rice-5L 10.5 چینی"
    tokens = tokenize(text)

    assert [token.text for token in tokens] == ["rice", "5", "L", "10.5", "چینی"]
    assert all(text[token.start : token.end] == token.text for token in tokens)
