from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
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
    from app.modules.gamecut.models.catalog import Game, Recording
    from app.modules.gamecut.models.production import Production
    from app.modules.gamecut.models.publishing import YouTubeUpload


class Project(TimestampMixin, Base):
    """Video production project grouping source recordings and multiple deliverables."""

    __tablename__ = "gamecut_projects"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'active', 'on_hold', 'in_review', 'completed', 'archived')",
            name="status_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_games.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    slug: Mapped[str | None] = mapped_column(String(200), unique=True, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    creative_direction: Mapped[str | None] = mapped_column(Text, nullable=True)
    editing_preferences: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="draft", index=True, nullable=False)
    target_publish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)

    game: Mapped[Game | None] = relationship("Game", back_populates="projects")
    recording_links: Mapped[list[ProjectRecording]] = relationship(
        "ProjectRecording",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="ProjectRecording.sort_order",
    )
    recordings: Mapped[list[Recording]] = relationship(
        "Recording",
        secondary="gamecut_project_recordings",
        viewonly=True,
        overlaps="recording_links,project_links,project,recording",
    )
    # One-to-many: a Project supports multiple Deliverables (e.g. full video + Shorts).
    deliverables: Mapped[list[Deliverable]] = relationship(
        "Deliverable",
        back_populates="project",
        cascade="all, delete-orphan",
        order_by="Deliverable.sort_order, Deliverable.id",
    )
    productions: Mapped[list[Production]] = relationship(
        "Production",
        back_populates="project",
        cascade="all, delete-orphan",
    )
    channel_assets: Mapped[list[ChannelAsset]] = relationship(
        "ChannelAsset",
        back_populates="project",
        cascade="all, delete-orphan",
    )
    analysis_plans: Mapped[list[AnalysisPlan]] = relationship(
        "AnalysisPlan",
        back_populates="project",
        cascade="all, delete-orphan",
    )


class ProjectRecording(Base):
    """Association table linking projects and source recordings (many-to-many)."""

    __tablename__ = "gamecut_project_recordings"
    __table_args__ = (
        UniqueConstraint("project_id", "recording_id", name="uq_gamecut_project_recordings_proj_rec"),
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
        CheckConstraint(
            "role IN ('primary', 'b_roll', 'audio_only', 'reference', 'supplemental')",
            name="role_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    role: Mapped[str] = mapped_column(String(32), default="primary", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    project: Mapped[Project] = relationship("Project", back_populates="recording_links")
    recording: Mapped[Recording] = relationship("Recording", back_populates="project_links")


class Deliverable(TimestampMixin, Base):
    """Output deliverable belonging to a Project (non-unique project_id supports multiple outputs)."""

    __tablename__ = "gamecut_deliverables"
    __table_args__ = (
        Index("ix_gamecut_deliverables_project_lifecycle", "project_id", "lifecycle"),
        Index("ix_gamecut_deliverables_project_type", "project_id", "deliverable_type"),
        CheckConstraint(
            "deliverable_type IN ('full_video', 'short', 'clip', 'teaser', 'compilation')",
            name="deliverable_type_valid",
        ),
        CheckConstraint(
            "aspect_ratio IN ('16:9', '9:16', '1:1', '4:5')",
            name="aspect_ratio_valid",
        ),
        CheckConstraint(
            "lifecycle IN ('planned', 'in_review', 'done', 'rendering', "
            "'rendered', 'ready_to_upload', 'scheduled', 'published', 'archived')",
            name="lifecycle_valid",
        ),
        CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="target_duration_positive",
        ),
        CheckConstraint("sort_order >= 0", name="sort_order_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # Intentionally NOT unique so a project can produce multiple full videos and Shorts.
    project_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(250), nullable=False)
    deliverable_type: Mapped[str] = mapped_column(String(32), default="full_video", index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    editing_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    aspect_ratio: Mapped[str] = mapped_column(String(16), default="16:9", nullable=False)
    target_duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    target_resolution: Mapped[str | None] = mapped_column(String(32), nullable=True)
    lifecycle: Mapped[str] = mapped_column(String(32), default="planned", index=True, nullable=False)
    review_done: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    platform: Mapped[str] = mapped_column(String(32), default="youtube", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    scheduled_for: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    external_video_id: Mapped[str | None] = mapped_column(String(128), index=True, nullable=True)
    external_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    project: Mapped[Project] = relationship("Project", back_populates="deliverables")
    productions: Mapped[list[Production]] = relationship(
        "Production",
        back_populates="deliverable",
    )
    channel_assets: Mapped[list[ChannelAsset]] = relationship(
        "ChannelAsset",
        back_populates="deliverable",
    )
    youtube_uploads: Mapped[list[YouTubeUpload]] = relationship(
        "YouTubeUpload",
        back_populates="deliverable",
        order_by="YouTubeUpload.created_at.desc(), YouTubeUpload.id.desc()",
    )


class ChannelAsset(TimestampMixin, Base):
    """Publishing and media asset (thumbnails, exports, banners, subtitles) tied to a project or deliverable."""

    __tablename__ = "gamecut_channel_assets"
    __table_args__ = (
        CheckConstraint(
            "asset_type IN ('thumbnail', 'video', 'short_video', 'audio', 'subtitle', "
            "'overlay', 'banner', 'metadata_pack', 'other')",
            name="asset_type_valid",
        ),
        CheckConstraint(
            "source IN ('generated', 'uploaded', 'extracted', 'ai_pending', 'external')",
            name="source_valid",
        ),
        CheckConstraint(
            "status IN ('draft', 'ready', 'approved', 'published', 'archived')",
            name="status_valid",
        ),
        CheckConstraint("file_size_bytes IS NULL OR file_size_bytes >= 0", name="file_size_non_negative"),
        CheckConstraint("width IS NULL OR width > 0", name="width_positive"),
        CheckConstraint("height IS NULL OR height > 0", name="height_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="CASCADE"),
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
    asset_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    platform: Mapped[str] = mapped_column(String(32), default="youtube", nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    file_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    mime_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    source: Mapped[str] = mapped_column(String(32), default="generated", nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="ready", nullable=False)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    project: Mapped[Project | None] = relationship("Project", back_populates="channel_assets")
    deliverable: Mapped[Deliverable | None] = relationship(
        "Deliverable",
        back_populates="channel_assets",
    )
    production: Mapped[Production | None] = relationship(
        "Production",
        back_populates="channel_assets",
    )
