from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from nlp_engine.classification.conflict_detector import detect_intent_conflicts
from nlp_engine.dictionaries.intent_phrases import (
    INTENT_CATALOG,
    get_intent_definition,
)
from nlp_engine.models import ErrorCode, Intent, LanguageHint
from nlp_engine.normalization import NormalizationResult, normalize_command
from nlp_engine.normalization.tokenization import tokenize


class ClassificationStatus(StrEnum):
    MATCHED = "matched"
    CONFLICT = "conflict"
    UNKNOWN = "unknown"
    UNSUPPORTED = "unsupported"


@dataclass(frozen=True, slots=True)
class IntentMatch:
    intent: Intent
    phrase: str
    language_hint: LanguageHint


@dataclass(frozen=True, slots=True)
class ClassificationResult:
    status: ClassificationStatus
    intent: Intent | None
    candidate_intents: tuple[Intent, ...]
    matches: tuple[IntentMatch, ...]
    error_code: ErrorCode | None = None


def _contains_phrase(
    command_tokens: tuple[str, ...], phrase_tokens: tuple[str, ...]
) -> bool:
    width = len(phrase_tokens)
    return any(
        command_tokens[index : index + width] == phrase_tokens
        for index in range(len(command_tokens) - width + 1)
    )


def _normalized_tokens(text: str) -> tuple[str, ...]:
    return tuple(token.text.casefold() for token in tokenize(text))


def _catalogue_phrases() -> tuple[IntentMatch, ...]:
    phrases: list[IntentMatch] = []
    for definition in INTENT_CATALOG:
        for language_hint, entries in (
            (LanguageHint.ENGLISH, definition.english_phrases),
            (LanguageHint.URDU_SCRIPT, definition.urdu_phrases),
            (LanguageHint.ROMAN_URDU, definition.roman_urdu_phrases),
            (LanguageHint.MIXED, definition.mixed_phrases),
        ):
            phrases.extend(
                IntentMatch(definition.intent, phrase, language_hint)
                for phrase in entries
            )
        phrases.extend(
            IntentMatch(
                definition.intent,
                phrase,
                normalize_command(phrase).language_hints[0],
            )
            for phrase in definition.examples
        )
    return tuple(phrases)


_NORMALIZED_PHRASES = tuple(
    (match, _normalized_tokens(normalize_command(match.phrase).normalized_text))
    for match in _catalogue_phrases()
)


def classify_intent(
    command: str | NormalizationResult,
) -> ClassificationResult:
    normalized = normalize_command(command) if isinstance(command, str) else command
    if not isinstance(normalized, NormalizationResult):
        raise TypeError("command must be text or a NormalizationResult")

    command_tokens = _normalized_tokens(normalized.normalized_text)
    matches = tuple(
        match
        for match, phrase_tokens in _NORMALIZED_PHRASES
        if phrase_tokens and _contains_phrase(command_tokens, phrase_tokens)
    )
    candidates = tuple(dict.fromkeys(match.intent for match in matches))

    conflict = detect_intent_conflicts(candidates)
    if conflict.has_conflict:
        return ClassificationResult(
            ClassificationStatus.CONFLICT,
            intent=None,
            candidate_intents=conflict.intents,
            matches=matches,
            error_code=ErrorCode.CONFLICTING_INTENTS,
        )
    if not candidates:
        return ClassificationResult(
            ClassificationStatus.UNKNOWN,
            intent=None,
            candidate_intents=(),
            matches=(),
            error_code=ErrorCode.UNSUPPORTED_COMMAND,
        )

    intent = candidates[0]
    definition = get_intent_definition(intent)
    if not definition.backend_supported:
        return ClassificationResult(
            ClassificationStatus.UNSUPPORTED,
            intent=intent,
            candidate_intents=candidates,
            matches=matches,
            error_code=ErrorCode.UNSUPPORTED_INTENT,
        )
    return ClassificationResult(
        ClassificationStatus.MATCHED,
        intent=intent,
        candidate_intents=candidates,
        matches=matches,
    )
