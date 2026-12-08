from nlp_engine.normalization.tokenization import (
    TokenReplacement,
    replace_tokens,
)
from nlp_engine.dictionaries.units import ENGLISH_UNIT_NORMALIZATIONS

ENGLISH_TOKEN_NORMALIZATIONS = {
    "suger": ("sugar", "english_spelling"),
    **{
        alias: (canonical, "english_unit_plural")
        for alias, canonical in ENGLISH_UNIT_NORMALIZATIONS.items()
    },
}

_REPLACEMENTS = {
    original: normalized
    for original, (normalized, _) in ENGLISH_TOKEN_NORMALIZATIONS.items()
}


def normalize_english(
    text: str,
) -> tuple[str, tuple[TokenReplacement, ...]]:
    return replace_tokens(text, _REPLACEMENTS)
