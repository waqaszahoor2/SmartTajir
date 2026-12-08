from dataclasses import dataclass

from nlp_engine.models import Intent


@dataclass(frozen=True, slots=True)
class ConflictAssessment:
    intents: tuple[Intent, ...]
    has_conflict: bool
    reason: str | None = None


def detect_intent_conflicts(intents: tuple[Intent, ...]) -> ConflictAssessment:
    unique_intents = tuple(dict.fromkeys(intents))
    if len(unique_intents) > 1:
        return ConflictAssessment(
            intents=unique_intents,
            has_conflict=True,
            reason="A command matched multiple distinct intents.",
        )
    return ConflictAssessment(intents=unique_intents, has_conflict=False)
