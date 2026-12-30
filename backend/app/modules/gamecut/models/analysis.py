from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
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
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.gamecut.models.common import TimestampMixin

if TYPE_CHECKING:
    from app.modules.gamecut.models.catalog import Recording
    from app.modules.gamecut.models.production import Production
    from app.modules.gamecut.models.projects import Project


class AnalysisPlan(TimestampMixin, Base):
    """Structured analysis and editing plan revision associated with a recording/project."""

    __tablename__ = "gamecut_analysis_plans"
    __table_args__ = (
        UniqueConstraint("recording_id", "version", name="uq_gamecut_analysis_plans_rec_ver"),
        CheckConstraint("version >= 1", name="version_positive"),
        CheckConstraint(
            "mode IN ('manual', 'ai_generate', 'modify_existing', 'hybrid')",
            name="mode_valid",
        ),
        CheckConstraint(
            "status IN ('draft', 'active', 'approved', 'superseded', 'archived')",
            name="status_valid",
        ),
        CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="target_duration_positive",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_projects.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    mode: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="draft", index=True, nullable=False)
    schema_version: Mapped[str] = mapped_column(String(32), default="1.0", nullable=False)
    instructions_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_annotation_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    target_duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    model_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    plan_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped[Project | None] = relationship("Project", back_populates="analysis_plans")
    recording: Mapped[Recording] = relationship("Recording", back_populates="analysis_plans")
    productions: Mapped[list[Production]] = relationship("Production", back_populates="analysis_plan")
    transcriptions: Mapped[list[Transcription]] = relationship(
        "Transcription",
        back_populates="analysis_plan",
    )
    evidence_items: Mapped[list[Evidence]] = relationship(
        "Evidence",
        back_populates="analysis_plan",
    )
    gameplay_events: Mapped[list[GameplayEvent]] = relationship(
        "GameplayEvent",
        back_populates="analysis_plan",
    )
    visual_samplings: Mapped[list[VisualSampling]] = relationship(
        "VisualSampling",
        back_populates="analysis_plan",
    )


class Transcription(TimestampMixin, Base):
    """Time-aligned speech transcript segment extracted from a recording."""

    __tablename__ = "gamecut_transcriptions"
    __table_args__ = (
        Index("ix_gamecut_transcriptions_rec_time", "recording_id", "start_seconds", "end_seconds"),
        CheckConstraint("segment_index >= 0", name="segment_index_non_negative"),
        CheckConstraint("start_seconds >= 0", name="start_seconds_non_negative"),
        CheckConstraint("end_seconds >= start_seconds", name="end_after_start"),
        CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="confidence_unit_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    analysis_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_analysis_plans.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    segment_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    language: Mapped[str] = mapped_column(String(16), default="en", nullable=False)
    speaker: Mapped[str | None] = mapped_column(String(100), nullable=True)
    start_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    end_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    provider: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    words_json: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="transcriptions")
    analysis_plan: Mapped[AnalysisPlan | None] = relationship(
        "AnalysisPlan",
        back_populates="transcriptions",
    )


class Evidence(TimestampMixin, Base):
    """Atomic audio, visual, OCR, or manual signal supporting a gameplay event."""

    __tablename__ = "gamecut_evidence"
    __table_args__ = (
        Index("ix_gamecut_evidence_rec_time", "recording_id", "start_seconds", "end_seconds"),
        CheckConstraint(
            "evidence_type IN ('audio_peak', 'speech', 'visual_change', 'ocr', 'hud', "
            "'scoreboard', 'chat', 'motion', 'manual_note', 'other')",
            name="evidence_type_valid",
        ),
        CheckConstraint("start_seconds >= 0", name="start_seconds_non_negative"),
        CheckConstraint("end_seconds >= start_seconds", name="end_after_start"),
        CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="confidence_unit_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    analysis_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_analysis_plans.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    evidence_type: Mapped[str] = mapped_column(String(48), index=True, nullable=False)
    start_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    end_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(64), default="analyzer", nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    payload_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="evidence_items")
    analysis_plan: Mapped[AnalysisPlan | None] = relationship(
        "AnalysisPlan",
        back_populates="evidence_items",
    )
    gameplay_events: Mapped[list[GameplayEvent]] = relationship(
        "GameplayEvent",
        back_populates="evidence",
    )


class GameplayEvent(TimestampMixin, Base):
    """Detected or curated gameplay moment used for review decisions and editing plans."""

    __tablename__ = "gamecut_gameplay_events"
    __table_args__ = (
        Index("ix_gamecut_gameplay_events_rec_time", "recording_id", "start_seconds", "end_seconds"),
        CheckConstraint("start_seconds >= 0", name="start_seconds_non_negative"),
        CheckConstraint("end_seconds >= start_seconds", name="end_after_start"),
        CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove', 'ignored')",
            name="decision_valid",
        ),
        CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="confidence_unit_range",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    analysis_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_analysis_plans.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    evidence_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_evidence.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    event_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    start_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    end_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    severity_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    decision: Mapped[str] = mapped_column(String(32), default="candidate", index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(64), default="detector", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="gameplay_events")
    analysis_plan: Mapped[AnalysisPlan | None] = relationship(
        "AnalysisPlan",
        back_populates="gameplay_events",
    )
    evidence: Mapped[Evidence | None] = relationship(
        "Evidence",
        back_populates="gameplay_events",
    )


class VisualSampling(TimestampMixin, Base):
    """Sampled video frame and visual metrics extracted during analysis."""

    __tablename__ = "gamecut_visual_samplings"
    __table_args__ = (
        Index("ix_gamecut_visual_samplings_rec_ts", "recording_id", "timestamp_seconds"),
        CheckConstraint(
            "strategy IN ('uniform', 'scene_change', 'keyframe', 'event_window', 'manual')",
            name="strategy_valid",
        ),
        CheckConstraint("timestamp_seconds >= 0", name="timestamp_non_negative"),
        CheckConstraint("frame_index IS NULL OR frame_index >= 0", name="frame_index_non_negative"),
        CheckConstraint("width IS NULL OR width > 0", name="width_positive"),
        CheckConstraint("height IS NULL OR height > 0", name="height_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recording_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_recordings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    analysis_plan_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_analysis_plans.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    strategy: Mapped[str] = mapped_column(String(48), default="uniform", nullable=False)
    frame_index: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    timestamp_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    image_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    brightness_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    motion_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    scene_change_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    caption: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    recording: Mapped[Recording] = relationship("Recording", back_populates="visual_samplings")
    analysis_plan: Mapped[AnalysisPlan | None] = relationship(
        "AnalysisPlan",
        back_populates="visual_samplings",
    )
