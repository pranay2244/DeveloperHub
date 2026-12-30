"""Create CodeAcademy content and workflow tables.

Revision ID: 0004_codeacademy_models
Revises: 0003_vision_review_models
Create Date: 2026-12-27 20:36:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0004_codeacademy_models"
down_revision: str | Sequence[str] | None = "0003_vision_review_models"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. topics
    op.create_table(
        "topics",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_topics"),
    )
    op.create_index("ix_topics_status", "topics", ["status"], unique=False)

    # 2. content_pieces
    op.create_table(
        "content_pieces",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("topic_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("content_type", sa.String(length=32), nullable=False),
        sa.Column("target_duration_seconds", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "content_type IN ('long_form', 'short', 'demo')",
            name="ck_content_pieces_content_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('idea', 'planned', 'in_production', 'completed', 'published', 'archived')",
            name="ck_content_pieces_status_valid",
        ),
        sa.CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="ck_content_pieces_target_duration_positive",
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"],
            ["topics.id"],
            name="fk_content_pieces_topic_id_topics",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_content_pieces"),
    )
    op.create_index("ix_content_pieces_content_type", "content_pieces", ["content_type"], unique=False)
    op.create_index("ix_content_pieces_status", "content_pieces", ["status"], unique=False)
    op.create_index("ix_content_pieces_topic_id", "content_pieces", ["topic_id"], unique=False)

    # 3. production_runs
    op.create_table(
        "production_runs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("content_piece_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("run_number", sa.Integer(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("run_number >= 1", name="ck_production_runs_run_number_positive"),
        sa.ForeignKeyConstraint(
            ["content_piece_id"],
            ["content_pieces.id"],
            name="fk_production_runs_content_piece_id_content_pieces",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_production_runs"),
        sa.UniqueConstraint(
            "content_piece_id",
            "run_number",
            name="uq_production_runs_content_piece_run_number",
        ),
    )
    op.create_index(
        "ix_production_runs_content_piece_id",
        "production_runs",
        ["content_piece_id"],
        unique=False,
    )
    op.create_index("ix_production_runs_status", "production_runs", ["status"], unique=False)

    # 4. workflow_templates
    op.create_table(
        "workflow_templates",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("content_type", sa.String(length=32), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "content_type IN ('long_form', 'short', 'demo')",
            name="ck_workflow_templates_content_type_valid",
        ),
        sa.CheckConstraint("version >= 1", name="ck_workflow_templates_version_positive"),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_templates"),
    )
    op.create_index(
        "ix_workflow_templates_content_type",
        "workflow_templates",
        ["content_type"],
        unique=False,
    )

    # 5. workflow_stages
    op.create_table(
        "workflow_stages",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("template_id", sa.Integer(), nullable=False),
        sa.Column("key", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("execution_type", sa.String(length=32), nullable=False),
        sa.Column("completion_criteria", sa.Text(), nullable=True),
        sa.Column("is_required", sa.Boolean(), nullable=False),
        sa.Column("requires_approval", sa.Boolean(), nullable=False),
        sa.CheckConstraint("position > 0", name="ck_workflow_stages_position_positive"),
        sa.CheckConstraint(
            "execution_type IN ('manual', 'automated', 'ai_assisted')",
            name="ck_workflow_stages_execution_type_valid",
        ),
        sa.ForeignKeyConstraint(
            ["template_id"],
            ["workflow_templates.id"],
            name="fk_workflow_stages_template_id_workflow_templates",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_stages"),
        sa.UniqueConstraint("template_id", "key", name="uq_workflow_stages_template_key"),
        sa.UniqueConstraint("template_id", "position", name="uq_workflow_stages_template_position"),
    )
    op.create_index("ix_workflow_stages_template_id", "workflow_stages", ["template_id"], unique=False)

    # 6. workflow_stage_dependencies
    op.create_table(
        "workflow_stage_dependencies",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("stage_id", sa.Integer(), nullable=False),
        sa.Column("depends_on_stage_id", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "stage_id != depends_on_stage_id",
            name="ck_workflow_stage_dependencies_no_self_dependency",
        ),
        sa.ForeignKeyConstraint(
            ["depends_on_stage_id"],
            ["workflow_stages.id"],
            name="fk_workflow_stage_dependencies_depends_on_stage_id_workflow_stages",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["stage_id"],
            ["workflow_stages.id"],
            name="fk_workflow_stage_dependencies_stage_id_workflow_stages",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_stage_dependencies"),
        sa.UniqueConstraint(
            "stage_id",
            "depends_on_stage_id",
            name="uq_workflow_stage_deps_stage_depends_on",
        ),
    )
    op.create_index(
        "ix_workflow_stage_dependencies_depends_on_stage_id",
        "workflow_stage_dependencies",
        ["depends_on_stage_id"],
        unique=False,
    )
    op.create_index(
        "ix_workflow_stage_dependencies_stage_id",
        "workflow_stage_dependencies",
        ["stage_id"],
        unique=False,
    )

    # 7. workflow_instances
    op.create_table(
        "workflow_instances",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("production_run_id", sa.Integer(), nullable=False),
        sa.Column("template_id", sa.Integer(), nullable=True),
        sa.Column("template_name", sa.String(length=200), nullable=False),
        sa.Column("template_version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "template_version >= 1",
            name="ck_workflow_instances_template_version_positive",
        ),
        sa.ForeignKeyConstraint(
            ["production_run_id"],
            ["production_runs.id"],
            name="fk_workflow_instances_production_run_id_production_runs",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["template_id"],
            ["workflow_templates.id"],
            name="fk_workflow_instances_template_id_workflow_templates",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_instances"),
        sa.UniqueConstraint(
            "production_run_id",
            name="uq_workflow_instances_production_run_id",
        ),
    )
    op.create_index("ix_workflow_instances_status", "workflow_instances", ["status"], unique=False)
    op.create_index(
        "ix_workflow_instances_template_id",
        "workflow_instances",
        ["template_id"],
        unique=False,
    )

    # 8. workflow_stage_instances
    op.create_table(
        "workflow_stage_instances",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workflow_instance_id", sa.Integer(), nullable=False),
        sa.Column("stage_key", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("execution_type", sa.String(length=32), nullable=False),
        sa.Column("completion_criteria", sa.Text(), nullable=True),
        sa.Column("is_required", sa.Boolean(), nullable=False),
        sa.Column("requires_approval", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("position > 0", name="ck_workflow_stage_instances_position_positive"),
        sa.CheckConstraint(
            "execution_type IN ('manual', 'automated', 'ai_assisted')",
            name="ck_workflow_stage_instances_execution_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'in_progress', 'awaiting_approval', 'completed', 'failed', 'skipped')",
            name="ck_workflow_stage_instances_status_valid",
        ),
        sa.ForeignKeyConstraint(
            ["workflow_instance_id"],
            ["workflow_instances.id"],
            name="fk_workflow_stage_instances_workflow_instance_id_workflow_instances",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_stage_instances"),
        sa.UniqueConstraint(
            "workflow_instance_id",
            "stage_key",
            name="uq_workflow_stage_instances_wf_stage_key",
        ),
        sa.UniqueConstraint(
            "workflow_instance_id",
            "position",
            name="uq_workflow_stage_instances_wf_position",
        ),
    )
    op.create_index(
        "ix_workflow_stage_instances_status",
        "workflow_stage_instances",
        ["status"],
        unique=False,
    )
    op.create_index(
        "ix_workflow_stage_instances_workflow_instance_id",
        "workflow_stage_instances",
        ["workflow_instance_id"],
        unique=False,
    )

    # 9. workflow_stage_instance_dependencies
    op.create_table(
        "workflow_stage_instance_dependencies",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("stage_instance_id", sa.Integer(), nullable=False),
        sa.Column("depends_on_stage_instance_id", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "stage_instance_id != depends_on_stage_instance_id",
            name="ck_workflow_stage_instance_dependencies_no_self_dependency",
        ),
        sa.ForeignKeyConstraint(
            ["depends_on_stage_instance_id"],
            ["workflow_stage_instances.id"],
            name="fk_workflow_stage_instance_dependencies_depends_on_stage_instance_id_workflow_stage_instances",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["stage_instance_id"],
            ["workflow_stage_instances.id"],
            name="fk_workflow_stage_instance_dependencies_stage_instance_id_workflow_stage_instances",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_stage_instance_dependencies"),
        sa.UniqueConstraint(
            "stage_instance_id",
            "depends_on_stage_instance_id",
            name="uq_wf_stage_inst_deps_inst_depends_on",
        ),
    )
    op.create_index(
        "ix_workflow_stage_instance_dependencies_depends_on_stage_instance_id",
        "workflow_stage_instance_dependencies",
        ["depends_on_stage_instance_id"],
        unique=False,
    )
    op.create_index(
        "ix_workflow_stage_instance_dependencies_stage_instance_id",
        "workflow_stage_instance_dependencies",
        ["stage_instance_id"],
        unique=False,
    )

    # 10. workflow_activity_events
    op.create_table(
        "workflow_activity_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("workflow_instance_id", sa.Integer(), nullable=False),
        sa.Column("stage_instance_id", sa.Integer(), nullable=True),
        sa.Column("event_type", sa.String(length=80), nullable=False),
        sa.Column("actor_type", sa.String(length=16), nullable=False),
        sa.Column("actor_name", sa.String(length=120), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "actor_type IN ('human', 'ai', 'system')",
            name="ck_workflow_activity_events_actor_type_valid",
        ),
        sa.ForeignKeyConstraint(
            ["stage_instance_id"],
            ["workflow_stage_instances.id"],
            name="fk_workflow_activity_events_stage_instance_id_workflow_stage_instances",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["workflow_instance_id"],
            ["workflow_instances.id"],
            name="fk_workflow_activity_events_workflow_instance_id_workflow_instances",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_workflow_activity_events"),
    )
    op.create_index(
        "ix_workflow_activity_events_created_at",
        "workflow_activity_events",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_workflow_activity_events_stage_instance_id",
        "workflow_activity_events",
        ["stage_instance_id"],
        unique=False,
    )
    op.create_index(
        "ix_workflow_activity_events_workflow_instance_id",
        "workflow_activity_events",
        ["workflow_instance_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_table("workflow_activity_events")
    op.drop_table("workflow_stage_instance_dependencies")
    op.drop_table("workflow_stage_instances")
    op.drop_table("workflow_instances")
    op.drop_table("workflow_stage_dependencies")
    op.drop_table("workflow_stages")
    op.drop_table("workflow_templates")
    op.drop_table("production_runs")
    op.drop_table("content_pieces")
    op.drop_table("topics")
