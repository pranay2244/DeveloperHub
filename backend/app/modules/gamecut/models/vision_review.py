from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.gamecut.models.common import TimestampMixin, utcnow

if TYPE_CHECKING:
    from app.modules.gamecut.models.analysis import GameplayEvent
    from app.modules.gamecut.models.catalog import Recording
    from app.modules.gamecut.models.projects import Deliverable, Project


class VisionReviewCandidate(TimestampMixin, Base):
    """Vision Review candidate tied to a Recording and optional Project/Deliverable/Event."""

    __tablename__ = "gamecut_vision_review_candidates"
    __table_args__ = (
        CheckConstraint(
            "review_status IN ('pending', 'in_review', 'approved', 'rejected', 'needs_revision')",
            name="review_status_valid",
        ),
        CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove')",
            name="decision_valid",
        ),
        CheckConstraint(
            "source_start_seconds IS NULL OR source_start_seconds >= 0",
            name="source_start_non_negative",
        ),
        CheckConstraint(
            "source_end_seconds IS NULL OR source_start_seconds IS NULL "
            "OR source_end_seconds >= source_start_seconds",
            name="source_end_after_start",
        ),
        CheckConstraint("current_revision_number >= 0", name="current_revision_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    candidate_key: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    deliverable_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_deliverables.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    gameplay_event_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_gameplay_events.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)
    decision: Mapped[str] = mapped_column(String(32), default="candidate", index=True, nullable=False)
    source_start_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    source_end_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Relative paths resolved strictly against approved media roots (never arbitrary client paths).
    review_clip_rel_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    thumbnail_rel_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    current_revision_number: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    annotation_rel_path: Mapped[str | None] = mapped_column(String(512), nullable=True)

    recording: Mapped[Recording] = relationship("Recording")
    project: Mapped[Project | None] = relationship("Project")
    deliverable: Mapped[Deliverable | None] = relationship("Deliverable")
    gameplay_event: Mapped[GameplayEvent | None] = relationship("GameplayEvent")
    revisions: Mapped[list[VisionReviewRevision]] = relationship(
        "VisionReviewRevision",
        back_populates="candidate",
        cascade="all, delete-orphan",
        order_by="VisionReviewRevision.revision_number",
    )


class VisionReviewRevision(Base):
    """Immutable append-only annotation revision history for a VisionReviewCandidate."""

    __tablename__ = "gamecut_vision_review_revisions"
    __table_args__ = (
        UniqueConstraint("candidate_id", "revision_number", name="uq_gamecut_vr_revisions_cand_rev"),
        CheckConstraint("revision_number >= 1", name="revision_number_positive"),
        CheckConstraint(
            "review_status IN ('pending', 'in_review', 'approved', 'rejected', 'needs_revision')",
            name="review_status_valid",
        ),
        CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove')",
            name="decision_valid",
        ),
        CheckConstraint(
            "timestamp_mode IN ('source', 'clip')",
            name="timestamp_mode_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    candidate_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_vision_review_candidates.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    parent_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    review_status: Mapped[str] = mapped_column(String(32), nullable=False)
    decision: Mapped[str] = mapped_column(String(32), nullable=False)
    timestamp_mode: Mapped[str] = mapped_column(String(16), default="source", nullable=False)
    annotation_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    snapshot_rel_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    backup_rel_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    summary_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    candidate: Mapped[VisionReviewCandidate] = relationship(
        "VisionReviewCandidate",
        back_populates="revisions",
    )
