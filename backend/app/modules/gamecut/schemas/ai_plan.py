from __future__ import annotations

import json
import math
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.modules.gamecut.schemas.reviews import ProposedEditAction

AI_PLAN_SCHEMA_VERSION = "1.0"
MAX_AI_PROPOSED_EDITS_HARD_LIMIT = 50
_ALLOWED_ACTIONS: list[str] = ["keep", "trim", "remove", "cut", "highlight", "reorder", "custom"]


class AiProposedEditV1(BaseModel):
    """Strictly validated AI-proposed editing step.

    Paths, database IDs, approval_status, lifecycle_status, and source are intentionally
    excluded and rejected via ``extra='forbid'``.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    action: ProposedEditAction
    title: str = Field(..., min_length=1, max_length=200)
    rationale: str | None = Field(default=None, max_length=1000)
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)

    @field_validator("start_seconds", "end_seconds")
    @classmethod
    def _validate_finite(cls, value: float | None) -> float | None:
        if value is not None and not math.isfinite(value):
            raise ValueError("Timestamp must be a finite number.")
        return value

    @model_validator(mode="after")
    def _validate_range(self) -> AiProposedEditV1:
        if (
            self.start_seconds is not None
            and self.end_seconds is not None
            and self.end_seconds < self.start_seconds
        ):
            raise ValueError("end_seconds must be greater than or equal to start_seconds.")
        return self


class AiPlanOutputV1(BaseModel):
    """Versioned structured output contract expected from AI editing-plan generation."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(..., min_length=1, max_length=200)
    summary: str = Field(..., min_length=1, max_length=2000)
    target_duration_seconds: int | None = Field(default=None, gt=0, le=86400)
    proposed_edits: list[AiProposedEditV1] = Field(
        default_factory=list,
        max_length=MAX_AI_PROPOSED_EDITS_HARD_LIMIT,
    )


def ai_plan_json_schema(*, max_edits: int) -> dict[str, Any]:
    """Return a strict JSON Schema object suitable for Ollama's structured `format` field."""
    capped_edits = max(1, min(int(max_edits), MAX_AI_PROPOSED_EDITS_HARD_LIMIT))
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["title", "summary", "proposed_edits"],
        "properties": {
            "title": {"type": "string", "minLength": 1, "maxLength": 200},
            "summary": {"type": "string", "minLength": 1, "maxLength": 2000},
            "target_duration_seconds": {
                "type": ["integer", "null"],
                "minimum": 1,
                "maximum": 86400,
            },
            "proposed_edits": {
                "type": "array",
                "maxItems": capped_edits,
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["action", "title"],
                    "properties": {
                        "action": {"type": "string", "enum": _ALLOWED_ACTIONS},
                        "title": {"type": "string", "minLength": 1, "maxLength": 200},
                        "rationale": {"type": ["string", "null"], "maxLength": 1000},
                        "start_seconds": {"type": ["number", "null"], "minimum": 0},
                        "end_seconds": {"type": ["number", "null"], "minimum": 0},
                    },
                },
            },
        },
    }


def parse_and_validate_ai_plan(
    raw_text: str,
    *,
    max_edits: int,
    recording_duration_seconds: float | None = None,
) -> AiPlanOutputV1:
    """Parse raw model text strictly as JSON and validate against AiPlanOutputV1 + bounds."""
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise ValueError("AI response content is empty.")

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"AI response is not valid JSON: {exc.msg}.") from exc

    if not isinstance(parsed, dict):
        raise ValueError("AI response JSON root must be an object.")

    try:
        plan = AiPlanOutputV1.model_validate(parsed)
    except ValidationError as exc:
        first_err = exc.errors()[0] if exc.errors() else {}
        loc = ".".join(str(part) for part in first_err.get("loc", ()))
        msg = first_err.get("msg", "Invalid AI plan structure.")
        prefix = f"{loc}: " if loc else ""
        raise ValueError(f"AI plan schema validation failed ({prefix}{msg}).") from exc

    capped_edits = max(1, min(int(max_edits), MAX_AI_PROPOSED_EDITS_HARD_LIMIT))
    if len(plan.proposed_edits) > capped_edits:
        raise ValueError(
            f"AI returned {len(plan.proposed_edits)} proposed edit(s), exceeding limit of {capped_edits}."
        )

    if recording_duration_seconds is not None and math.isfinite(recording_duration_seconds):
        for idx, edit in enumerate(plan.proposed_edits):
            if edit.start_seconds is not None and edit.start_seconds > recording_duration_seconds:
                raise ValueError(
                    f"proposed_edits[{idx}].start_seconds ({edit.start_seconds}) exceeds "
                    f"recording duration ({recording_duration_seconds})."
                )
            if edit.end_seconds is not None and edit.end_seconds > recording_duration_seconds:
                raise ValueError(
                    f"proposed_edits[{idx}].end_seconds ({edit.end_seconds}) exceeds "
                    f"recording duration ({recording_duration_seconds})."
                )

    return plan
