from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict

T = TypeVar("T")

ContentType = Literal["long_form", "short", "demo"]
ContentPieceStatus = Literal[
    "idea",
    "planned",
    "in_production",
    "completed",
    "published",
    "archived",
]
ExecutionType = Literal["manual", "automated", "ai_assisted"]
StageInstanceStatus = Literal[
    "pending",
    "in_progress",
    "awaiting_approval",
    "completed",
    "failed",
    "skipped",
]
ActorType = Literal["human", "ai", "system"]
SortDirection = Literal["asc", "desc"]


class OrmSchema(BaseModel):
    """Base schema configured for SQLAlchemy 2.x ORM serialization."""

    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class PaginatedResponse(BaseModel, Generic[T]):
    """Consistent paginated list envelope across CodeAcademy list endpoints."""

    items: list[T]
    total: int
    limit: int
    offset: int
