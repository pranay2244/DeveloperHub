from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.codeacademy.models.common import TimestampMixin, utcnow

if TYPE_CHECKING:
    from app.modules.codeacademy.models.content import ProductionRun


class WorkflowTemplate(TimestampMixin, Base):
    """Reusable versioned workflow definition for a CodeAcademy content type."""

    __tablename__ = "workflow_templates"
    __table_args__ = (
        CheckConstraint(
            "content_type IN ('long_form', 'short', 'demo')",
            name="content_type_valid",
        ),
        CheckConstraint("version >= 1", name="version_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    content_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    stages: Mapped[list[WorkflowStage]] = relationship(
        "WorkflowStage",
        back_populates="template",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WorkflowStage.position",
    )
    instances: Mapped[list[WorkflowInstance]] = relationship(
        "WorkflowInstance",
        back_populates="template",
        passive_deletes=True,
    )


class WorkflowStage(Base):
    """Stage template belonging to a WorkflowTemplate."""

    __tablename__ = "workflow_stages"
    __table_args__ = (
        UniqueConstraint("template_id", "key", name="uq_workflow_stages_template_key"),
        UniqueConstraint("template_id", "position", name="uq_workflow_stages_template_position"),
        CheckConstraint("position > 0", name="position_positive"),
        CheckConstraint(
            "execution_type IN ('manual', 'automated', 'ai_assisted')",
            name="execution_type_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    template_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_templates.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    key: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    execution_type: Mapped[str] = mapped_column(String(32), nullable=False)
    completion_criteria: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_required: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    template: Mapped[WorkflowTemplate] = relationship("WorkflowTemplate", back_populates="stages")
    dependency_links: Mapped[list[WorkflowStageDependency]] = relationship(
        "WorkflowStageDependency",
        foreign_keys="WorkflowStageDependency.stage_id",
        back_populates="stage",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    dependent_links: Mapped[list[WorkflowStageDependency]] = relationship(
        "WorkflowStageDependency",
        foreign_keys="WorkflowStageDependency.depends_on_stage_id",
        back_populates="depends_on_stage",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    dependencies: Mapped[list[WorkflowStage]] = relationship(
        "WorkflowStage",
        secondary="workflow_stage_dependencies",
        primaryjoin="WorkflowStage.id == WorkflowStageDependency.stage_id",
        secondaryjoin="WorkflowStage.id == WorkflowStageDependency.depends_on_stage_id",
        viewonly=True,
    )
    dependents: Mapped[list[WorkflowStage]] = relationship(
        "WorkflowStage",
        secondary="workflow_stage_dependencies",
        primaryjoin="WorkflowStage.id == WorkflowStageDependency.depends_on_stage_id",
        secondaryjoin="WorkflowStage.id == WorkflowStageDependency.stage_id",
        viewonly=True,
    )


class WorkflowStageDependency(Base):
    """Directed dependency edge between two WorkflowStages (stage depends on prerequisite)."""

    __tablename__ = "workflow_stage_dependencies"
    __table_args__ = (
        UniqueConstraint(
            "stage_id",
            "depends_on_stage_id",
            name="uq_workflow_stage_deps_stage_depends_on",
        ),
        CheckConstraint("stage_id != depends_on_stage_id", name="no_self_dependency"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stage_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_stages.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    depends_on_stage_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_stages.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )

    stage: Mapped[WorkflowStage] = relationship(
        "WorkflowStage",
        foreign_keys=[stage_id],
        back_populates="dependency_links",
    )
    depends_on_stage: Mapped[WorkflowStage] = relationship(
        "WorkflowStage",
        foreign_keys=[depends_on_stage_id],
        back_populates="dependent_links",
    )


class WorkflowInstance(TimestampMixin, Base):
    """Concrete workflow instance attached 1:1 to a ProductionRun with template snapshot metadata."""

    __tablename__ = "workflow_instances"
    __table_args__ = (
        CheckConstraint("template_version >= 1", name="template_version_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    production_run_id: Mapped[int] = mapped_column(
        ForeignKey("production_runs.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    template_id: Mapped[int | None] = mapped_column(
        ForeignKey("workflow_templates.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    template_name: Mapped[str] = mapped_column(String(200), nullable=False)
    template_version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)

    production_run: Mapped[ProductionRun] = relationship(
        "ProductionRun",
        back_populates="workflow_instance",
    )
    template: Mapped[WorkflowTemplate | None] = relationship(
        "WorkflowTemplate",
        back_populates="instances",
    )
    stage_instances: Mapped[list[WorkflowStageInstance]] = relationship(
        "WorkflowStageInstance",
        back_populates="workflow_instance",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WorkflowStageInstance.position",
    )
    activity_events: Mapped[list[WorkflowActivityEvent]] = relationship(
        "WorkflowActivityEvent",
        back_populates="workflow_instance",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="WorkflowActivityEvent.created_at",
    )


class WorkflowStageInstance(TimestampMixin, Base):
    """Snapshotted stage state inside a concrete WorkflowInstance."""

    __tablename__ = "workflow_stage_instances"
    __table_args__ = (
        UniqueConstraint(
            "workflow_instance_id",
            "stage_key",
            name="uq_workflow_stage_instances_wf_stage_key",
        ),
        UniqueConstraint(
            "workflow_instance_id",
            "position",
            name="uq_workflow_stage_instances_wf_position",
        ),
        CheckConstraint("position > 0", name="position_positive"),
        CheckConstraint(
            "execution_type IN ('manual', 'automated', 'ai_assisted')",
            name="execution_type_valid",
        ),
        CheckConstraint(
            "status IN ('pending', 'in_progress', 'awaiting_approval', 'completed', 'failed', 'skipped')",
            name="status_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workflow_instance_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_instances.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    stage_key: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    execution_type: Mapped[str] = mapped_column(String(32), nullable=False)
    completion_criteria: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_required: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    workflow_instance: Mapped[WorkflowInstance] = relationship(
        "WorkflowInstance",
        back_populates="stage_instances",
    )
    dependency_links: Mapped[list[WorkflowStageInstanceDependency]] = relationship(
        "WorkflowStageInstanceDependency",
        foreign_keys="WorkflowStageInstanceDependency.stage_instance_id",
        back_populates="stage_instance",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    dependent_links: Mapped[list[WorkflowStageInstanceDependency]] = relationship(
        "WorkflowStageInstanceDependency",
        foreign_keys="WorkflowStageInstanceDependency.depends_on_stage_instance_id",
        back_populates="depends_on_stage_instance",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    dependencies: Mapped[list[WorkflowStageInstance]] = relationship(
        "WorkflowStageInstance",
        secondary="workflow_stage_instance_dependencies",
        primaryjoin="WorkflowStageInstance.id == WorkflowStageInstanceDependency.stage_instance_id",
        secondaryjoin="WorkflowStageInstance.id == WorkflowStageInstanceDependency.depends_on_stage_instance_id",
        viewonly=True,
    )
    dependents: Mapped[list[WorkflowStageInstance]] = relationship(
        "WorkflowStageInstance",
        secondary="workflow_stage_instance_dependencies",
        primaryjoin="WorkflowStageInstance.id == WorkflowStageInstanceDependency.depends_on_stage_instance_id",
        secondaryjoin="WorkflowStageInstance.id == WorkflowStageInstanceDependency.stage_instance_id",
        viewonly=True,
    )
    activity_events: Mapped[list[WorkflowActivityEvent]] = relationship(
        "WorkflowActivityEvent",
        back_populates="stage_instance",
        passive_deletes=True,
    )


class WorkflowStageInstanceDependency(Base):
    """Directed dependency edge between two WorkflowStageInstances."""

    __tablename__ = "workflow_stage_instance_dependencies"
    __table_args__ = (
        UniqueConstraint(
            "stage_instance_id",
            "depends_on_stage_instance_id",
            name="uq_wf_stage_inst_deps_inst_depends_on",
        ),
        CheckConstraint(
            "stage_instance_id != depends_on_stage_instance_id",
            name="no_self_dependency",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    stage_instance_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_stage_instances.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    depends_on_stage_instance_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_stage_instances.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )

    stage_instance: Mapped[WorkflowStageInstance] = relationship(
        "WorkflowStageInstance",
        foreign_keys=[stage_instance_id],
        back_populates="dependency_links",
    )
    depends_on_stage_instance: Mapped[WorkflowStageInstance] = relationship(
        "WorkflowStageInstance",
        foreign_keys=[depends_on_stage_instance_id],
        back_populates="dependent_links",
    )


class WorkflowActivityEvent(Base):
    """Append-only activity log event for a WorkflowInstance and optional stage instance."""

    __tablename__ = "workflow_activity_events"
    __table_args__ = (
        CheckConstraint("actor_type IN ('human', 'ai', 'system')", name="actor_type_valid"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    workflow_instance_id: Mapped[int] = mapped_column(
        ForeignKey("workflow_instances.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    stage_instance_id: Mapped[int | None] = mapped_column(
        ForeignKey("workflow_stage_instances.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        index=True,
        nullable=False,
    )

    workflow_instance: Mapped[WorkflowInstance] = relationship(
        "WorkflowInstance",
        back_populates="activity_events",
    )
    stage_instance: Mapped[WorkflowStageInstance | None] = relationship(
        "WorkflowStageInstance",
        back_populates="activity_events",
    )
