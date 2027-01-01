from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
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
    from app.modules.gamecut.models.analysis import AnalysisPlan
    from app.modules.gamecut.models.projects import ChannelAsset, Deliverable, Project
    from app.modules.gamecut.models.publishing import YouTubeUpload


class Production(TimestampMixin, Base):
    """Execution run producing an output for a Project (optionally linked to a Deliverable)."""

    __tablename__ = "gamecut_productions"
    __table_args__ = (
        UniqueConstraint("project_id", "run_number", name="uq_gamecut_productions_project_run"),
        CheckConstraint("run_number >= 1", name="run_number_positive"),
        CheckConstraint(
            "status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')",
            name="status_valid",
        ),
        CheckConstraint("progress_pct >= 0 AND progress_pct <= 100", name="progress_pct_range"),
        CheckConstraint("output_size_bytes IS NULL OR output_size_bytes >= 0", name="output_size_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    deliverable_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_deliverables.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    analysis_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_analysis_plans.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    run_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="queued", index=True, nullable=False)
    progress_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    output_size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped[Project] = relationship("Project", back_populates="productions")
    deliverable: Mapped[Deliverable | None] = relationship("Deliverable", back_populates="productions")
    analysis_plan: Mapped[AnalysisPlan | None] = relationship("AnalysisPlan", back_populates="productions")
    jobs: Mapped[list[ProductionJob]] = relationship(
        "ProductionJob",
        back_populates="production",
        cascade="all, delete-orphan",
        order_by="ProductionJob.sort_order, ProductionJob.id",
    )
    channel_assets: Mapped[list[ChannelAsset]] = relationship(
        "ChannelAsset",
        back_populates="production",
    )


class ProductionJob(TimestampMixin, Base):
    """Individual pipeline step belonging to a Production run."""

    __tablename__ = "gamecut_production_jobs"
    __table_args__ = (
        UniqueConstraint("production_id", "job_key", name="uq_gamecut_production_jobs_prod_key"),
        UniqueConstraint("vision_review_id", "job_key", name="uq_gamecut_production_jobs_review_key"),
        CheckConstraint(
            "((production_id IS NOT NULL AND vision_review_id IS NULL) OR "
            "(production_id IS NULL AND vision_review_id IS NOT NULL))",
            name="parent_owner_valid",
        ),
        CheckConstraint(
            "vision_review_id IS NULL OR job_type = 'plan'",
            name="review_job_type_valid",
        ),
        CheckConstraint(
            "job_type IN ('probe', 'transcribe', 'visual_sample', 'analyze', 'plan', "
            "'render', 'encode', 'thumbnail', 'export', 'upload', 'custom')",
            name="job_type_valid",
        ),
        CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped')",
            name="status_valid",
        ),
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
        CheckConstraint("max_attempts >= 1", name="max_attempts_positive"),
        CheckConstraint("progress_pct >= 0 AND progress_pct <= 100", name="progress_pct_range"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    production_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_productions.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    vision_review_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_vision_reviews.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    job_key: Mapped[str] = mapped_column(String(120), nullable=False)
    job_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="queued", index=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_attempts: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    progress_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    payload_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    result_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    production: Mapped[Production] = relationship("Production", back_populates="jobs")
    attempts: Mapped[list[ProductionJobAttempt]] = relationship(
        "ProductionJobAttempt",
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="ProductionJobAttempt.attempt_number",
    )
    youtube_upload: Mapped[YouTubeUpload | None] = relationship(
        "YouTubeUpload",
        back_populates="production_job",
        uselist=False,
    )


class ProductionJobAttempt(Base):
    """Recorded execution attempt for a ProductionJob (supports retries and diagnostics)."""

    __tablename__ = "gamecut_production_job_attempts"
    __table_args__ = (
        UniqueConstraint("production_job_id", "attempt_number", name="uq_gamecut_prod_job_attempts_job_num"),
        CheckConstraint("attempt_number >= 1", name="attempt_number_positive"),
        CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'timed_out')",
            name="status_valid",
        ),
        CheckConstraint("duration_ms IS NULL OR duration_ms >= 0", name="duration_ms_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    production_job_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_production_jobs.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    attempt_number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="running", index=True, nullable=False)
    worker_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    exit_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    log_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    metrics_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    job: Mapped[ProductionJob] = relationship("ProductionJob", back_populates="attempts")
