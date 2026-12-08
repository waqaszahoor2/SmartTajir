from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass, field, fields, is_dataclass
from datetime import date, datetime
from enum import StrEnum
from typing import TypeAlias

from nlp_engine.config import MAX_COMMAND_LENGTH, MAX_ENTITY_DEPTH, SCHEMA_VERSION

JSONScalar: TypeAlias = str | int | float | bool | None
JSONValue: TypeAlias = JSONScalar | list["JSONValue"] | dict[str, "JSONValue"]


class Intent(StrEnum):
    GET_SALES_REPORT = "GET_SALES_REPORT"
    GET_PRODUCT_STOCK = "GET_PRODUCT_STOCK"
    GET_LOW_STOCK = "GET_LOW_STOCK"
    GET_SALES_HISTORY = "GET_SALES_HISTORY"
    GET_EXPENSE_REPORT = "GET_EXPENSE_REPORT"
    GET_PRODUCT_REPORT = "GET_PRODUCT_REPORT"
    CREATE_PRODUCT = "CREATE_PRODUCT"
    UPDATE_PRODUCT = "UPDATE_PRODUCT"
    CREATE_SALE = "CREATE_SALE"
    CREATE_STOCK_ADJUSTMENT = "CREATE_STOCK_ADJUSTMENT"


WRITE_INTENTS = frozenset(
    {
        Intent.CREATE_PRODUCT,
        Intent.UPDATE_PRODUCT,
        Intent.CREATE_SALE,
        Intent.CREATE_STOCK_ADJUSTMENT,
    }
)


class LanguageHint(StrEnum):
    ENGLISH = "english"
    URDU_SCRIPT = "urdu_script"
    ROMAN_URDU = "roman_urdu"
    MIXED = "mixed"


class ResultStatus(StrEnum):
    ACCEPTED = "accepted"
    CLARIFICATION_REQUIRED = "clarification_required"
    CONFIRMATION_REQUIRED = "confirmation_required"
    REJECTED = "rejected"


class ErrorCode(StrEnum):
    INVALID_INPUT = "INVALID_INPUT"
    INVALID_CONTEXT = "INVALID_CONTEXT"
    UNSUPPORTED_COMMAND = "UNSUPPORTED_COMMAND"
    UNSUPPORTED_INTENT = "UNSUPPORTED_INTENT"
    CONFLICTING_INTENTS = "CONFLICTING_INTENTS"
    NEGATED_ACTION = "NEGATED_ACTION"
    MISSING_REQUIRED_FIELD = "MISSING_REQUIRED_FIELD"
    AMBIGUOUS_COMMAND = "AMBIGUOUS_COMMAND"


def _validate_text(name: str, value: str, *, max_length: int | None = None) -> None:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a non-empty string")
    if max_length is not None and len(value) > max_length:
        raise ValueError(f"{name} exceeds the maximum of {max_length} characters")


def _validate_json_value(value: object, *, path: str, depth: int = 0) -> None:
    if depth > MAX_ENTITY_DEPTH:
        raise ValueError(f"{path} exceeds the maximum nesting depth")
    if value is None or isinstance(value, (str, bool, int)):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"{path} must not contain NaN or infinity")
        return
    if isinstance(value, list):
        for index, item in enumerate(value):
            _validate_json_value(item, path=f"{path}[{index}]", depth=depth + 1)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise TypeError(f"{path} keys must be strings")
            _validate_json_value(item, path=f"{path}.{key}", depth=depth + 1)
        return
    raise TypeError(f"{path} contains a non-JSON value")


def _validate_json_object(name: str, value: dict[str, JSONValue]) -> None:
    if not isinstance(value, dict):
        raise TypeError(f"{name} must be a JSON object")
    _validate_json_value(value, path=name)


def _is_timezone_key(value: str) -> bool:
    segments = value.split("/")
    return all(
        segment not in {"", ".", ".."}
        and all(
            character.isascii() and (character.isalnum() or character in "._+-")
            for character in segment
        )
        for segment in segments
    )


def _to_json_value(value: object) -> object:
    if isinstance(value, StrEnum):
        return value.value
    if is_dataclass(value) and not isinstance(value, type):
        return {
            item.name: _to_json_value(getattr(value, item.name))
            for item in fields(value)
        }
    if isinstance(value, Mapping):
        if any(not isinstance(key, str) for key in value):
            raise TypeError("JSON object keys must be strings")
        return {key: _to_json_value(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [_to_json_value(item) for item in value]
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("JSON numbers must be finite")
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    raise TypeError(f"Cannot serialize {type(value).__name__} to JSON")


class JsonModel:
    def to_dict(self) -> dict[str, object]:
        value = _to_json_value(self)
        if not isinstance(value, dict):
            raise TypeError("Model did not serialize to a JSON object")
        return value

    def to_json(self) -> str:
        return json.dumps(
            self.to_dict(),
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )


@dataclass(frozen=True, slots=True)
class Clarification(JsonModel):
    reason: str
    question: str
    missing_fields: tuple[str, ...] = ()
    ambiguous_fields: tuple[str, ...] = ()
    pending_intent: Intent | None = None
    awaiting_confirmation: bool = False

    def __post_init__(self) -> None:
        _validate_text("reason", self.reason)
        _validate_text("question", self.question)
        _validate_field_names("missing_fields", self.missing_fields)
        _validate_field_names("ambiguous_fields", self.ambiguous_fields)
        if self.pending_intent is not None and not isinstance(
            self.pending_intent, Intent
        ):
            raise TypeError("pending_intent must be an Intent or None")
        if not isinstance(self.awaiting_confirmation, bool):
            raise TypeError("awaiting_confirmation must be a boolean")


@dataclass(frozen=True, slots=True)
class ConversationContext(JsonModel):
    pending_intent: Intent
    expires_at: datetime
    entities: dict[str, JSONValue] = field(default_factory=dict)
    clarification: Clarification | None = None
    awaiting_confirmation: bool = False

    def __post_init__(self) -> None:
        if not isinstance(self.pending_intent, Intent):
            raise TypeError("pending_intent must be an Intent")
        if (
            not isinstance(self.expires_at, datetime)
            or self.expires_at.tzinfo is None
            or self.expires_at.utcoffset() is None
        ):
            raise ValueError("expires_at must be a timezone-aware datetime")
        _validate_json_object("entities", self.entities)
        if self.clarification is not None and not isinstance(
            self.clarification, Clarification
        ):
            raise TypeError("clarification must be a Clarification or None")
        if not isinstance(self.awaiting_confirmation, bool):
            raise TypeError("awaiting_confirmation must be a boolean")


@dataclass(frozen=True, slots=True)
class CommandRequest(JsonModel):
    text: str
    context: ConversationContext | None = None
    reference_date: date | None = None
    shop_timezone: str | None = None
    schema_version: str = SCHEMA_VERSION

    def __post_init__(self) -> None:
        _validate_text("text", self.text, max_length=MAX_COMMAND_LENGTH)
        if self.schema_version != SCHEMA_VERSION:
            raise ValueError(f"schema_version must be {SCHEMA_VERSION}")
        if self.context is not None and not isinstance(
            self.context, ConversationContext
        ):
            raise TypeError("context must be a ConversationContext or None")
        if self.reference_date is not None and (
            not isinstance(self.reference_date, date)
            or isinstance(self.reference_date, datetime)
        ):
            raise TypeError("reference_date must be a date or None")
        if (self.reference_date is None) != (self.shop_timezone is None):
            raise ValueError(
                "reference_date and shop_timezone must be supplied together"
            )
        if self.shop_timezone is not None:
            if (
                not isinstance(self.shop_timezone, str)
                or not self.shop_timezone.strip()
            ):
                raise ValueError("shop_timezone must be a non-empty IANA timezone")
            if not _is_timezone_key(self.shop_timezone):
                raise ValueError("shop_timezone must be a valid IANA timezone key")


@dataclass(frozen=True, slots=True)
class NLPError(JsonModel):
    code: ErrorCode
    message: str

    def __post_init__(self) -> None:
        if not isinstance(self.code, ErrorCode):
            raise TypeError("code must be an ErrorCode")
        _validate_text("message", self.message)


@dataclass(frozen=True, slots=True)
class NLPResult(JsonModel):
    original_input: str
    normalized_input: str
    intent: Intent | None
    confidence: float
    negated: bool
    requires_confirmation: bool
    status: ResultStatus
    action_description: str
    schema_version: str = SCHEMA_VERSION
    language_hints: tuple[LanguageHint, ...] = ()
    entities: dict[str, JSONValue] = field(default_factory=dict)
    confidence_details: dict[str, float] = field(default_factory=dict)
    missing_fields: tuple[str, ...] = ()
    ambiguous_fields: tuple[str, ...] = ()
    clarification: Clarification | None = None
    warnings: tuple[str, ...] = ()
    error: NLPError | None = None

    def __post_init__(self) -> None:
        _validate_text(
            "original_input", self.original_input, max_length=MAX_COMMAND_LENGTH
        )
        _validate_text(
            "normalized_input", self.normalized_input, max_length=MAX_COMMAND_LENGTH
        )
        _validate_text("action_description", self.action_description)
        if self.schema_version != SCHEMA_VERSION:
            raise ValueError(f"schema_version must be {SCHEMA_VERSION}")
        if self.intent is not None and not isinstance(self.intent, Intent):
            raise TypeError("intent must be an Intent or None")
        if not isinstance(self.status, ResultStatus):
            raise TypeError("status must be a ResultStatus")
        if not isinstance(self.negated, bool) or not isinstance(
            self.requires_confirmation, bool
        ):
            raise TypeError("negated and requires_confirmation must be booleans")
        if (
            isinstance(self.confidence, bool)
            or not isinstance(self.confidence, (int, float))
            or not math.isfinite(self.confidence)
            or not 0 <= self.confidence <= 1
        ):
            raise ValueError("confidence must be a finite number between 0 and 1")
        if not isinstance(self.language_hints, tuple) or any(
            not isinstance(hint, LanguageHint) for hint in self.language_hints
        ):
            raise TypeError("language_hints must be a tuple of LanguageHint values")
        _validate_json_object("entities", self.entities)
        _validate_field_names("missing_fields", self.missing_fields)
        _validate_field_names("ambiguous_fields", self.ambiguous_fields)
        _validate_field_names("warnings", self.warnings)
        if not isinstance(self.confidence_details, dict):
            raise TypeError("confidence_details must be a JSON object")
        for component, score in self.confidence_details.items():
            if not isinstance(component, str) or not component:
                raise ValueError("confidence_details keys must be non-empty strings")
            if (
                isinstance(score, bool)
                or not isinstance(score, (int, float))
                or not math.isfinite(score)
                or not 0 <= score <= 1
            ):
                raise ValueError("confidence component scores must be between 0 and 1")
        if self.clarification is not None and not isinstance(
            self.clarification, Clarification
        ):
            raise TypeError("clarification must be a Clarification or None")
        if self.error is not None and not isinstance(self.error, NLPError):
            raise TypeError("error must be an NLPError or None")
        if self.status is ResultStatus.CLARIFICATION_REQUIRED:
            if self.clarification is None:
                raise ValueError("clarification_required results need a clarification")
        elif self.clarification is not None:
            raise ValueError("clarification is only valid for clarification_required")
        if self.status is ResultStatus.CONFIRMATION_REQUIRED:
            if not self.requires_confirmation or self.intent not in WRITE_INTENTS:
                raise ValueError(
                    "confirmation_required results need a write intent and confirmation"
                )
        if self.status is ResultStatus.ACCEPTED:
            if self.intent is None:
                raise ValueError("accepted results need a supported intent")
            if (
                self.requires_confirmation
                or self.missing_fields
                or self.ambiguous_fields
            ):
                raise ValueError(
                    "accepted results cannot need confirmation or clarification"
                )
        if (
            self.negated
            and self.intent in WRITE_INTENTS
            and self.status
            in {
                ResultStatus.ACCEPTED,
                ResultStatus.CONFIRMATION_REQUIRED,
            }
        ):
            raise ValueError("a negated write must never be accepted")
        if self.status is ResultStatus.REJECTED:
            if self.error is None:
                raise ValueError("rejected results need a structured error")
        elif self.error is not None:
            raise ValueError("structured errors are only valid for rejected results")


def _validate_field_names(name: str, values: tuple[str, ...]) -> None:
    if not isinstance(values, tuple) or any(
        not isinstance(value, str) or not value.strip() for value in values
    ):
        raise TypeError(f"{name} must be a tuple of non-empty strings")
