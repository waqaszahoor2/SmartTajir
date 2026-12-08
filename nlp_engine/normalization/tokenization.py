from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass

_TOKEN_PATTERN = re.compile(
    r"\d+(?:\.\d+)*|[^\W\d_]+(?:['’][^\W\d_]+)*",
    flags=re.UNICODE,
)


@dataclass(frozen=True, slots=True)
class Token:
    text: str
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class TokenReplacement:
    original: str
    normalized: str


def tokenize(text: str) -> tuple[Token, ...]:
    return tuple(
        Token(match.group(), match.start(), match.end())
        for match in _TOKEN_PATTERN.finditer(text)
    )


def normalize_punctuation(text: str) -> str:
    normalized: list[str] = []
    for index, character in enumerate(text):
        if not unicodedata.category(character).startswith("P"):
            normalized.append(character)
            continue

        previous = text[index - 1] if index > 0 else ""
        following = text[index + 1] if index + 1 < len(text) else ""
        if character in {"'", "’"} and previous.isalnum() and following.isalnum():
            normalized.append("'")
        elif (
            character in {"-", "‐", "‑"} and previous.isalnum() and following.isalnum()
        ):
            normalized.append("-")
        elif character == "." and previous.isdigit() and following.isdigit():
            normalized.append(character)
        else:
            normalized.append(" ")
    return "".join(normalized)


def normalize_whitespace(text: str) -> str:
    return " ".join(text.split())


def replace_tokens(
    text: str, replacements: Mapping[str, str]
) -> tuple[str, tuple[TokenReplacement, ...]]:
    changes: list[TokenReplacement] = []
    for token in reversed(tokenize(text)):
        replacement = replacements.get(token.text.casefold())
        if replacement is None or replacement == token.text:
            continue
        changes.append(TokenReplacement(token.text, replacement))
        text = f"{text[: token.start]}{replacement}{text[token.end :]}"
    return text, tuple(reversed(changes))
