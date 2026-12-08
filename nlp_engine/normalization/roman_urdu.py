from nlp_engine.normalization.tokenization import (
    TokenReplacement,
    replace_tokens,
)

ROMAN_URDU_TOKEN_NORMALIZATIONS = {
    "dikhado": ("dikha do", "roman_urdu_spelling"),
    "batado": ("bata do", "roman_urdu_spelling"),
    "btao": ("batao", "roman_urdu_spelling"),
    "krdo": ("kar do", "roman_urdu_spelling"),
    "pichle": ("pichlay", "roman_urdu_spelling"),
    "chini": ("cheeni", "roman_urdu_spelling"),
}

_REPLACEMENTS = {
    original: normalized
    for original, (normalized, _) in ROMAN_URDU_TOKEN_NORMALIZATIONS.items()
}


def normalize_roman_urdu(
    text: str,
) -> tuple[str, tuple[TokenReplacement, ...]]:
    return replace_tokens(text, _REPLACEMENTS)
