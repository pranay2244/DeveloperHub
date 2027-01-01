from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    Boolean,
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
    from app.modules.gamecut.models.catalog import Recording
    from app.modules.gamecut.models.production import Production
    from app.modules.gamecut.models.projects import Deliverable, Project
    from app.modules.gamecut.models.vision_review import VisionReviewCandidate


class VisionReview(TimestampMixin, Base):
    """First-class Vision Review entity grouping one or more recordings and proposed edits."""

    __tablename__ = "gamecut_vision_reviews"
    __table_args__ = (
        CheckConstraint("length(trim(name)) > 0", name="name_non_empty"),
        CheckConstraint(
            "ai_analysis_status IN ('disabled', 'queued', 'running', 'completed', 'failed')",
            name="ai_analysis_status_valid",
        ),
        CheckConstraint(
            "lifecycle_status IN ('draft', 'queued_for_ai', 'manual_review', 'in_review', "
            "'approved', 'rendering', 'rendered', 'failed', 'archived')",
            name="lifecycle_status_valid",
        ),
        CheckConstraint(
            "render_status IN ('not_started', 'queued', 'rendering', 'completed', 'failed')",
            name="render_status_valid",
        ),
        CheckConstraint("current_revision_number >= 0", name="current_revision_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_review_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ai_analysis_status: Mapped[str] = mapped_column(
        String(32),
        default="disabled",
        index=True,
        nullable=False,
    )
    ai_analysis_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_analysis_generation: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        nullable=False,
    )
    lifecycle_status: Mapped[str] = mapped_column(
        String(32),
        default="manual_review",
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
    production_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_productions.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    render_status: Mapped[str] = mapped_column(String(32), default="not_started", nullable=False)
    render_output_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    scheduled_upload_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    current_revision_number: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_revision_sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)

    project: Mapped[Project | None] = relationship("Project")
    deliverable: Mapped[Deliverable | None] = relationship("Deliverable")
    production: Mapped[Production | None] = relationship("Production")
    recording_links: Mapped[list[VisionReviewRecording]] = relationship(
        "VisionReviewRecording",
        back_populates="review",
        cascade="all, delete-orphan",
        order_by="VisionReviewRecording.sort_order, VisionReviewRecording.id",
    )
    proposed_edits: Mapped[list[VisionReviewProposedEdit]] = relationship(
        "VisionReviewProposedEdit",
        back_populates="review",
        cascade="all, delete-orphan",
        order_by="VisionReviewProposedEdit.sort_order, VisionReviewProposedEdit.id",
    )
    revisions: Mapped[list[VisionReviewEditPlanRevision]] = relationship(
        "VisionReviewEditPlanRevision",
        back_populates="review",
        cascade="all, delete-orphan",
        order_by="VisionReviewEditPlanRevision.revision_number.desc()",
    )


class VisionReviewRecording(Base):
    """Ordered source recordings attached to a VisionReview (supports 1 or many videos)."""

    __tablename__ = "gamecut_vision_review_recordings"
    __table_args__ = (
        UniqueConstraint("review_id", "recording_id", name="uq_gamecut_vr_review_recordings_pair"),
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    review_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_vision_reviews.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    review: Mapped[VisionReview] = relationship("VisionReview", back_populates="recording_links")
    recording: Mapped[Recording] = relationship("Recording")


class VisionReviewProposedEdit(TimestampMixin, Base):
    """Individual reviewable edit proposal belonging to a VisionReview."""

    __tablename__ = "gamecut_vision_review_proposed_edits"
    __table_args__ = (
        CheckConstraint(
            "source IN ('manual', 'ai_proposal', 'ai_alternative')",
            name="source_valid",
        ),
        CheckConstraint(
            "action IN ('keep', 'trim', 'remove', 'cut', 'highlight', 'reorder', 'custom')",
            name="action_valid",
        ),
        CheckConstraint(
            "approval_status IN ('pending', 'approved', 'rejected')",
            name="approval_status_valid",
        ),
        CheckConstraint(
            "start_seconds IS NULL OR start_seconds >= 0",
            name="start_seconds_non_negative",
        ),
        CheckConstraint(
            "end_seconds IS NULL OR start_seconds IS NULL OR end_seconds >= start_seconds",
            name="end_after_start",
        ),
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    review_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_vision_reviews.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    recording_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    candidate_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_vision_review_candidates.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    source: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    action: Mapped[str] = mapped_column(String(32), default="keep", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    rationale: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    end_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    approval_status: Mapped[str] = mapped_column(
        String(32),
        default="pending",
        index=True,
        nullable=False,
    )
    alternative_group_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    is_selected_alternative: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    review: Mapped[VisionReview] = relationship("VisionReview", back_populates="proposed_edits")
    recording: Mapped[Recording | None] = relationship("Recording")
    candidate: Mapped[VisionReviewCandidate | None] = relationship("VisionReviewCandidate")


class VisionReviewEditPlanRevision(Base):
    """Immutable append-only edit-plan revision history scoped to a VisionReview."""

    __tablename__ = "gamecut_vision_review_edit_plan_revisions"
    __table_args__ = (
        UniqueConstraint("review_id", "revision_number", name="uq_gamecut_vr_plan_revisions_rev"),
        CheckConstraint("revision_number >= 1", name="revision_number_positive"),
        CheckConstraint(
            "source IN ('manual', 'ai_proposal', 'approval_update')",
            name="source_valid",
        ),
        CheckConstraint(
            "lifecycle_status IN ('draft', 'queued_for_ai', 'manual_review', 'in_review', "
            "'approved', 'rendering', 'rendered', 'failed', 'archived')",
            name="lifecycle_status_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    review_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_vision_reviews.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    parent_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    lifecycle_status: Mapped[str] = mapped_column(String(32), nullable=False)
    instructions_snapshot: Mapped[str | None] = mapped_column(Text, nullable=True)
    plan_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    summary_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    review: Mapped[VisionReview] = relationship("VisionReview", back_populates="revisions")
