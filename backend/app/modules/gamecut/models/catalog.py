from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.gamecut.models.common import TimestampMixin

if TYPE_CHECKING:
    from app.modules.gamecut.models.analysis import (
        AnalysisPlan,
        Evidence,
        GameplayEvent,
        Transcription,
        VisualSampling,
    )
    from app.modules.gamecut.models.projects import Project, ProjectRecording


class Game(TimestampMixin, Base):
    """Canonical game catalog entry referenced by recordings and projects."""

    __tablename__ = "gamecut_games"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), index=True, nullable=False)
    platform: Mapped[str | None] = mapped_column(String(64), nullable=True)
    genre: Mapped[str | None] = mapped_column(String(100), nullable=True)
    developer: Mapped[str | None] = mapped_column(String(150), nullable=True)
    release_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    default_tags: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    image_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    image_asset_key: Mapped[str | None] = mapped_column(String(255), nullable=True)

    recordings: Mapped[list[Recording]] = relationship(
        "Recording",
        back_populates="game",
    )
    projects: Mapped[list[Project]] = relationship(
        "Project",
        back_populates="game",
    )


class StorageVolume(TimestampMixin, Base):
    """Logical storage location where raw recordings and file versions reside."""

    __tablename__ = "gamecut_storage_volumes"
    __table_args__ = (
        CheckConstraint(
            "volume_type IN ('local', 'external', 'nas', 'cloud_cache', 'archive')",
            name="volume_type_valid",
        ),
        CheckConstraint("total_bytes IS NULL OR total_bytes >= 0", name="total_bytes_non_negative"),
        CheckConstraint("free_bytes IS NULL OR free_bytes >= 0", name="free_bytes_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    volume_key: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    mount_path: Mapped[str] = mapped_column(String(512), nullable=False)
    volume_type: Mapped[str] = mapped_column(String(32), default="local", nullable=False)
    is_online: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    total_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    free_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    last_scanned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    recordings: Mapped[list[Recording]] = relationship(
        "Recording",
        back_populates="storage_volume",
    )
    file_versions: Mapped[list[RecordingFileVersion]] = relationship(
        "RecordingFileVersion",
        back_populates="storage_volume",
    )


class Recording(TimestampMixin, Base):
    """Source gameplay capture tracked in the GameCut recording library."""

    __tablename__ = "gamecut_recordings"
    __table_args__ = (
        UniqueConstraint("storage_volume_id", "relative_path", name="uq_gamecut_recordings_volume_path"),
        CheckConstraint(
            "availability IN ('available', 'missing', 'offline', 'disconnected', "
            "'changed', 'unverified', 'archived', 'pending_ingest')",
            name="availability_valid",
        ),
        CheckConstraint(
            "review_status IN ('unreviewed', 'in_review', 'reviewed', 'flagged', 'archived')",
            name="review_status_valid",
        ),
        CheckConstraint(
            "workflow_status IN ('active', 'completed')",
            name="workflow_status_valid",
        ),
        CheckConstraint(
            "fingerprint_status IN ('pending', 'in_progress', 'ready', 'failed')",
            name="fingerprint_status_valid",
        ),
        CheckConstraint(
            "fingerprint_progress_pct IS NULL OR (fingerprint_progress_pct >= 0 AND fingerprint_progress_pct <= 100)",
            name="fingerprint_progress_range",
        ),
        CheckConstraint("file_size_bytes IS NULL OR file_size_bytes >= 0", name="file_size_non_negative"),
        CheckConstraint("duration_seconds IS NULL OR duration_seconds >= 0", name="duration_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_games.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    storage_volume_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_storage_volumes.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    filename: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    relative_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    source_path: Mapped[str | None] = mapped_column(String(2048), index=True, nullable=True)
    volume_identity: Mapped[str | None] = mapped_column(String(255), index=True, nullable=True)
    file_extension: Mapped[str | None] = mapped_column(String(32), nullable=True)
    media_type: Mapped[str | None] = mapped_column(String(120), nullable=True)
    source_mtime_ns: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    source_modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    source_device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_inode: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    fingerprint_status: Mapped[str] = mapped_column(
        String(32),
        default="pending",
        server_default="pending",
        index=True,
        nullable=False,
    )
    fingerprint_progress_pct: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fingerprint_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    availability: Mapped[str] = mapped_column(String(32), default="available", index=True, nullable=False)
    review_status: Mapped[str] = mapped_column(String(32), default="unreviewed", index=True, nullable=False)
    workflow_status: Mapped[str] = mapped_column(
        String(32),
        default="active",
        server_default="active",
        index=True,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        index=True,
        nullable=True,
    )
    recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ingested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    game: Mapped[Game | None] = relationship("Game", back_populates="recordings")
    storage_volume: Mapped[StorageVolume | None] = relationship(
        "StorageVolume",
        back_populates="recordings",
    )
    media_metadata: Mapped[MediaMetadata | None] = relationship(
        "MediaMetadata",
        back_populates="recording",
        uselist=False,
        cascade="all, delete-orphan",
    )
    file_versions: Mapped[list[RecordingFileVersion]] = relationship(
        "RecordingFileVersion",
        back_populates="recording",
        cascade="all, delete-orphan",
        order_by="RecordingFileVersion.version_number",
    )
    project_links: Mapped[list[ProjectRecording]] = relationship(
        "ProjectRecording",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    projects: Mapped[list[Project]] = relationship(
        "Project",
        secondary="gamecut_project_recordings",
        viewonly=True,
        overlaps="project_links,recording_links,project,recording",
    )
    analysis_plans: Mapped[list[AnalysisPlan]] = relationship(
        "AnalysisPlan",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    transcriptions: Mapped[list[Transcription]] = relationship(
        "Transcription",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    evidence_items: Mapped[list[Evidence]] = relationship(
        "Evidence",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    gameplay_events: Mapped[list[GameplayEvent]] = relationship(
        "GameplayEvent",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    visual_samplings: Mapped[list[VisualSampling]] = relationship(
        "VisualSampling",
        back_populates="recording",
        cascade="all, delete-orphan",
    )
    fingerprint_tasks: Mapped[list[RecordingFingerprintTask]] = relationship(
        "RecordingFingerprintTask",
        back_populates="recording",
        cascade="all, delete-orphan",
    )


class MediaMetadata(TimestampMixin, Base):
    """Technical video, HDR, audio, and container probe metadata (1:1 with Recording)."""

    __tablename__ = "gamecut_media_metadata"
    __table_args__ = (
        CheckConstraint("width IS NULL OR width > 0", name="width_positive"),
        CheckConstraint("height IS NULL OR height > 0", name="height_positive"),
        CheckConstraint("fps IS NULL OR fps > 0", name="fps_positive"),
        CheckConstraint("frame_count IS NULL OR frame_count >= 0", name="frame_count_non_negative"),
        CheckConstraint("bit_rate_bps IS NULL OR bit_rate_bps >= 0", name="bit_rate_non_negative"),
        CheckConstraint(
            "audio_sample_rate_hz IS NULL OR audio_sample_rate_hz > 0",
            name="audio_sample_rate_positive",
        ),
        CheckConstraint("audio_channels IS NULL OR audio_channels > 0", name="audio_channels_positive"),
        CheckConstraint(
            "audio_track_count IS NULL OR audio_track_count >= 0",
            name="audio_track_count_non_negative",
        ),
        CheckConstraint(
            "subtitle_track_count IS NULL OR subtitle_track_count >= 0",
            name="subtitle_track_count_non_negative",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    container_format: Mapped[str | None] = mapped_column(String(64), nullable=True)
    video_codec: Mapped[str | None] = mapped_column(String(64), nullable=True)
    video_profile: Mapped[str | None] = mapped_column(String(64), nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fps: Mapped[float | None] = mapped_column(Float, nullable=True)
    frame_count: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    bit_rate_bps: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    pixel_format: Mapped[str | None] = mapped_column(String(64), nullable=True)
    color_space: Mapped[str | None] = mapped_column(String(64), nullable=True)
    color_transfer: Mapped[str | None] = mapped_column(String(64), nullable=True)
    color_primaries: Mapped[str | None] = mapped_column(String(64), nullable=True)
    is_hdr: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    hdr_format: Mapped[str | None] = mapped_column(String(64), nullable=True)
    audio_codec: Mapped[str | None] = mapped_column(String(64), nullable=True)
    audio_sample_rate_hz: Mapped[int | None] = mapped_column(Integer, nullable=True)
    audio_channels: Mapped[int | None] = mapped_column(Integer, nullable=True)
    audio_track_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    subtitle_track_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    raw_probe_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    probed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="media_metadata")


class RecordingFileVersion(TimestampMixin, Base):
    """Tracked file revision for a recording (source, proxy, remux, trimmed, or archive)."""

    __tablename__ = "gamecut_recording_file_versions"
    __table_args__ = (
        UniqueConstraint("recording_id", "version_number", name="uq_gamecut_rec_file_versions_rec_ver"),
        CheckConstraint("version_number >= 1", name="version_number_positive"),
        CheckConstraint(
            "role IN ('source', 'proxy', 'remux', 'trimmed', 'archive', 'backup')",
            name="role_valid",
        ),
        CheckConstraint("file_size_bytes IS NULL OR file_size_bytes >= 0", name="file_size_non_negative"),
        CheckConstraint("duration_seconds IS NULL OR duration_seconds >= 0", name="duration_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    storage_volume_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_storage_volumes.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(32), default="source", nullable=False)
    relative_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_available: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="file_versions")
    storage_volume: Mapped[StorageVolume | None] = relationship(
        "StorageVolume",
        back_populates="file_versions",
    )


FINGERPRINT_TASK_STATUSES: tuple[str, ...] = (
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
)

FINGERPRINT_TASK_ACTIVE_STATUSES: tuple[str, ...] = ("queued", "running")


class RecordingFingerprintTask(TimestampMixin, Base):
    """Durable, recording-scoped background task for source SHA-256 fingerprinting.

    Executed by the standalone GameCut worker with lease-based ownership, heartbeats,
    stale-task recovery, and retry limits. Intentionally decoupled from Production so
    no fake Production rows are created for recording ingestion/fingerprint work.
    """

    __tablename__ = "gamecut_recording_fingerprint_tasks"
    __table_args__ = (
        Index(
            "uq_gamecut_rec_fp_tasks_active_recording",
            "recording_id",
            unique=True,
            sqlite_where=text("status IN ('queued', 'running')"),
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
        Index(
            "ix_gamecut_rec_fp_tasks_status_available",
            "status",
            "available_at",
            "priority",
        ),
        Index(
            "ix_gamecut_rec_fp_tasks_status_lease",
            "status",
            "lease_expires_at",
        ),
        CheckConstraint(
            "status IN ('queued', 'running', 'completed', 'failed', 'cancelled')",
            name="status_valid",
        ),
        CheckConstraint("attempt_count >= 0", name="attempt_count_non_negative"),
        CheckConstraint("max_attempts >= 1", name="max_attempts_positive"),
        CheckConstraint(
            "progress_pct IS NULL OR (progress_pct >= 0 AND progress_pct <= 100)",
            name="progress_pct_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        default="queued",
        server_default="queued",
        index=True,
        nullable=False,
    )
    priority: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    max_attempts: Mapped[int] = mapped_column(Integer, default=3, server_default="3", nullable=False)
    progress_pct: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lease_owner: Mapped[str | None] = mapped_column(String(120), nullable=True)
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    available_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_path_snapshot: Mapped[str | None] = mapped_column(String(2048), nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="fingerprint_tasks")

