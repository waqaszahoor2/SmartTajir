from __future__ import annotations

import unicodedata
from dataclasses import dataclass

from nlp_engine.config import MAX_COMMAND_LENGTH
from nlp_engine.dictionaries.english_keywords import ENGLISH_INDICATORS
from nlp_engine.dictionaries.roman_urdu_keywords import (
    ROMAN_URDU_MARKERS,
    ROMAN_URDU_PARTICLES,
)
from nlp_engine.models import CommandRequest, LanguageHint
from nlp_engine.normalization.english import (
    ENGLISH_TOKEN_NORMALIZATIONS,
    normalize_english,
)
from nlp_engine.normalization.roman_urdu import (
    ROMAN_URDU_TOKEN_NORMALIZATIONS,
    normalize_roman_urdu,
)
from nlp_engine.normalization.tokenization import (
    TokenReplacement,
    normalize_punctuation,
    normalize_whitespace,
    tokenize,
)
from nlp_engine.normalization.urdu import (
    convert_urdu_digits,
    normalize_urdu_characters,
)


@dataclass(frozen=True, slots=True)
class NormalizationTransformation:
    rule: str
    original: str | None = None
    normalized: str | None = None


@dataclass(frozen=True, slots=True)
class NormalizationResult:
    original_input: str
    normalized_text: str
    language_hints: tuple[LanguageHint, ...]
    transformations: tuple[NormalizationTransformation, ...]


def _record_rule(
    changes: list[NormalizationTransformation],
    rule: str,
    original: str,
    normalized: str,
) -> None:
    if original != normalized:
        changes.append(NormalizationTransformation(rule))


def _record_token_changes(
    changes: list[NormalizationTransformation],
    replacements: tuple[TokenReplacement, ...],
    rules: dict[str, tuple[str, str]],
) -> None:
    for replacement in replacements:
        rule = rules[replacement.original.casefold()][1]
        changes.append(
            NormalizationTransformation(
                rule,
                original=replacement.original,
                normalized=replacement.normalized,
            )
        )


def detect_language_hints(text: str) -> tuple[LanguageHint, ...]:
    tokens = {
        token.text.casefold() for token in tokenize(unicodedata.normalize("NFKC", text))
    }
    has_urdu_script = any(
        "\u0600" <= character <= "\u06ff" and character.isalpha() for character in text
    )
    has_latin = any(character.isascii() and character.isalpha() for character in text)
    if has_urdu_script:
        return (LanguageHint.MIXED,) if has_latin else (LanguageHint.URDU_SCRIPT,)

    has_roman_urdu = bool(
        tokens.intersection(ROMAN_URDU_MARKERS | ROMAN_URDU_PARTICLES)
    )
    has_english = bool(tokens.intersection(ENGLISH_INDICATORS))
    if has_roman_urdu and has_english:
        return (LanguageHint.MIXED,)
    if has_roman_urdu:
        return (LanguageHint.ROMAN_URDU,)
    return (LanguageHint.ENGLISH,)


def normalize_command(text: str) -> NormalizationResult:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("text must be a non-empty string")
    if len(text) > MAX_COMMAND_LENGTH:
        raise ValueError(f"text exceeds the maximum of {MAX_COMMAND_LENGTH} characters")
    CommandRequest(text)

    language_hints = detect_language_hints(text)
    changes: list[NormalizationTransformation] = []

    normalized = unicodedata.normalize("NFKC", text)
    _record_rule(changes, "unicode_nfkc", text, normalized)

    normalized, character_changes = normalize_urdu_characters(normalized)
    changes.extend(
        NormalizationTransformation(
            "urdu_character_variant",
            original=item.original,
            normalized=item.normalized,
        )
        for item in character_changes
    )

    normalized, digit_changes = convert_urdu_digits(normalized)
    changes.extend(
        NormalizationTransformation(
            "urdu_digit",
            original=item.original,
            normalized=item.normalized,
        )
        for item in digit_changes
    )

    cased = normalized.casefold()
    _record_rule(changes, "casefold", normalized, cased)
    normalized = cased

    punctuated = normalize_punctuation(normalized)
    _record_rule(changes, "punctuation", normalized, punctuated)
    normalized = punctuated

    spaced = normalize_whitespace(normalized)
    _record_rule(changes, "whitespace", normalized, spaced)
    normalized = spaced

    if LanguageHint.ENGLISH in language_hints or LanguageHint.MIXED in language_hints:
        normalized, replacements = normalize_english(normalized)
        _record_token_changes(changes, replacements, ENGLISH_TOKEN_NORMALIZATIONS)
    if (
        LanguageHint.ROMAN_URDU in language_hints
        or LanguageHint.MIXED in language_hints
    ):
        normalized, replacements = normalize_roman_urdu(normalized)
        _record_token_changes(changes, replacements, ROMAN_URDU_TOKEN_NORMALIZATIONS)

    punctuated = normalize_punctuation(normalized)
    _record_rule(changes, "punctuation", normalized, punctuated)
    normalized = normalize_whitespace(punctuated)

    return NormalizationResult(
        original_input=text,
        normalized_text=normalized,
        language_hints=language_hints,
        transformations=tuple(changes),
    )
