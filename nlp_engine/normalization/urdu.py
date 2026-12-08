from nlp_engine.normalization.tokenization import TokenReplacement

URDU_CHARACTER_NORMALIZATIONS = {
    "ي": "ی",
    "ى": "ی",
    "ك": "ک",
    "ـ": "",
}

_URDU_DIGITS = "۰۱۲۳۴۵۶۷۸۹"
_ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
_ASCII_DIGITS = "0123456789"
_DIGIT_NORMALIZATIONS = dict(
    zip(_URDU_DIGITS + _ARABIC_DIGITS, _ASCII_DIGITS * 2, strict=True)
)


def normalize_urdu_characters(
    text: str,
) -> tuple[str, tuple[TokenReplacement, ...]]:
    normalized: list[str] = []
    changes: list[TokenReplacement] = []
    for character in text:
        replacement = URDU_CHARACTER_NORMALIZATIONS.get(character, character)
        normalized.append(replacement)
        if replacement != character:
            changes.append(TokenReplacement(character, replacement))
    return "".join(normalized), tuple(changes)


def convert_urdu_digits(
    text: str,
) -> tuple[str, tuple[TokenReplacement, ...]]:
    normalized: list[str] = []
    changes: list[TokenReplacement] = []
    for character in text:
        replacement = _DIGIT_NORMALIZATIONS.get(character, character)
        normalized.append(replacement)
        if replacement != character:
            changes.append(TokenReplacement(character, replacement))
    return "".join(normalized), tuple(changes)
