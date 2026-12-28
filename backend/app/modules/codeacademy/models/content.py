from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.codeacademy.models.common import TimestampMixin, utcnow

if TYPE_CHECKING:
    from app.modules.codeacademy.models.workflow import WorkflowInstance


class Topic(TimestampMixin, Base):
    """Top-level CodeAcademy subject/curriculum topic containing content pieces."""

    __tablename__ = "topics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True, nullable=False)

    content_pieces: Mapped[list[ContentPiece]] = relationship(
        "ContentPiece",
        back_populates="topic",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ContentPiece.id",
    )


class ContentPiece(TimestampMixin, Base):
    """Planned or produced CodeAcademy content item belonging to a Topic."""

    __tablename__ = "content_pieces"
    __table_args__ = (
        CheckConstraint(
            "content_type IN ('long_form', 'short', 'demo')",
            name="content_type_valid",
        ),
        CheckConstraint(
            "status IN ('idea', 'planned', 'in_production', 'completed', 'published', 'archived')",
            name="status_valid",
        ),
        CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="target_duration_positive",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    topic_id: Mapped[int] = mapped_column(
        ForeignKey("topics.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    target_duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="idea", index=True, nullable=False)

    topic: Mapped[Topic] = relationship("Topic", back_populates="content_pieces")
    production_runs: Mapped[list[ProductionRun]] = relationship(
        "ProductionRun",
        back_populates="content_piece",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProductionRun.run_number",
    )


class ProductionRun(Base):
    """A numbered production execution attempt for a CodeAcademy ContentPiece."""

    __tablename__ = "production_runs"
    __table_args__ = (
        UniqueConstraint(
            "content_piece_id",
            "run_number",
            name="uq_production_runs_content_piece_run_number",
        ),
        CheckConstraint("run_number >= 1", name="run_number_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    content_piece_id: Mapped[int] = mapped_column(
        ForeignKey("content_pieces.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)
    run_number: Mapped[int] = mapped_column(Integer, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )

    content_piece: Mapped[ContentPiece] = relationship(
        "ContentPiece",
        back_populates="production_runs",
    )
    workflow_instance: Mapped[WorkflowInstance | None] = relationship(
        "WorkflowInstance",
        back_populates="production_run",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
