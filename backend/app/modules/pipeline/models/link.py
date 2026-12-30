from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import CheckConstraint, DateTime, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.db.base import Base

PIPELINE_LINK_ROLES: tuple[str, ...] = ("primary", "derived_short", "teaser")


def utcnow() -> datetime:
    """Return a timezone-aware UTC timestamp for ORM defaults."""
    return datetime.now(timezone.utc)


class PipelineLink(Base):
    """Cross-module link tying CodeAcademy content/runs to GameCut artifacts without cross-module FKs."""

    __tablename__ = "pipeline_links"
    __table_args__ = (
        CheckConstraint(
            "role IN ('primary', 'derived_short', 'teaser')",
            name="role_valid",
        ),
        CheckConstraint("content_piece_id >= 1", name="content_piece_id_positive"),
        CheckConstraint(
            "production_run_id IS NULL OR production_run_id >= 1",
            name="production_run_id_positive",
        ),
        CheckConstraint(
            "gamecut_project_id IS NULL OR gamecut_project_id >= 1",
            name="gamecut_project_id_positive",
        ),
        CheckConstraint(
            "gamecut_deliverable_id IS NULL OR gamecut_deliverable_id >= 1",
            name="gamecut_deliverable_id_positive",
        ),
        CheckConstraint(
            "gamecut_production_id IS NULL OR gamecut_production_id >= 1",
            name="gamecut_production_id_positive",
        ),
        CheckConstraint(
            "vision_review_id IS NULL OR vision_review_id >= 1",
            name="vision_review_id_positive",
        ),
        # At most one primary link per production run.
        Index(
            "uq_pipeline_links_run_primary",
            "production_run_id",
            unique=True,
            sqlite_where=text("production_run_id IS NOT NULL AND role = 'primary'"),
            postgresql_where=text("production_run_id IS NOT NULL AND role = 'primary'"),
        ),
        # Prevent linking the same deliverable twice to the same production run,
        # while allowing multiple deliverables with different roles per run.
        Index(
            "uq_pipeline_links_run_deliverable",
            "production_run_id",
            "gamecut_deliverable_id",
            unique=True,
            sqlite_where=text("production_run_id IS NOT NULL AND gamecut_deliverable_id IS NOT NULL"),
            postgresql_where=text("production_run_id IS NOT NULL AND gamecut_deliverable_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    content_piece_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    production_run_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    gamecut_project_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    gamecut_deliverable_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    gamecut_production_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    vision_review_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    role: Mapped[str] = mapped_column(String(32), default="primary", index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    @validates("role")
    def _validate_role(self, _key: str, value: str) -> str:
        if not isinstance(value, str) or value not in PIPELINE_LINK_ROLES:
            allowed = ", ".join(PIPELINE_LINK_ROLES)
            raise ValueError(f"Invalid pipeline link role '{value}'. Allowed values: {allowed}.")
        return value
