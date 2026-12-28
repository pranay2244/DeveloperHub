"""Create first-class Vision Review, recordings join, proposed edits, and edit-plan revision tables.

Revision ID: 0006_vision_reviews
Revises: 0005_calendar_events
Create Date: 2026-12-28 01:45:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0006_vision_reviews"
down_revision: str | Sequence[str] | None = "0005_calendar_events"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "gamecut_vision_reviews",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=True),
        sa.Column("ai_review_enabled", sa.Boolean(), nullable=False),
        sa.Column("ai_analysis_status", sa.String(length=32), nullable=False),
        sa.Column("ai_analysis_error", sa.Text(), nullable=True),
        sa.Column("lifecycle_status", sa.String(length=32), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=True),
        sa.Column("deliverable_id", sa.Integer(), nullable=True),
        sa.Column("production_id", sa.Integer(), nullable=True),
        sa.Column("render_status", sa.String(length=32), nullable=False),
        sa.Column("render_output_path", sa.String(length=1024), nullable=True),
        sa.Column("scheduled_upload_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("current_revision_number", sa.Integer(), nullable=False),
        sa.Column("current_revision_sha256", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("length(trim(name)) > 0", name="ck_gamecut_vision_reviews_name_non_empty"),
        sa.CheckConstraint(
            "ai_analysis_status IN ('disabled', 'queued', 'running', 'completed', 'failed')",
            name="ck_gamecut_vision_reviews_ai_analysis_status_valid",
        ),
        sa.CheckConstraint(
            "lifecycle_status IN ('draft', 'queued_for_ai', 'manual_review', 'in_review', "
            "'approved', 'rendering', 'rendered', 'failed', 'archived')",
            name="ck_gamecut_vision_reviews_lifecycle_status_valid",
        ),
        sa.CheckConstraint(
            "render_status IN ('not_started', 'queued', 'rendering', 'completed', 'failed')",
            name="ck_gamecut_vision_reviews_render_status_valid",
        ),
        sa.CheckConstraint(
            "current_revision_number >= 0",
            name="ck_gamecut_vision_reviews_current_revision_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"],
            ["gamecut_deliverables.id"],
            name="fk_gamecut_vision_reviews_deliverable_id_gamecut_deliverables",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["production_id"],
            ["gamecut_productions.id"],
            name="fk_gamecut_vision_reviews_production_id_gamecut_productions",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_vision_reviews_project_id_gamecut_projects",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_reviews"),
    )
    op.create_index("ix_gamecut_vision_reviews_name", "gamecut_vision_reviews", ["name"], unique=False)
    op.create_index(
        "ix_gamecut_vision_reviews_ai_analysis_status",
        "gamecut_vision_reviews",
        ["ai_analysis_status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_reviews_lifecycle_status",
        "gamecut_vision_reviews",
        ["lifecycle_status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_reviews_project_id",
        "gamecut_vision_reviews",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_reviews_deliverable_id",
        "gamecut_vision_reviews",
        ["deliverable_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_reviews_production_id",
        "gamecut_vision_reviews",
        ["production_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_reviews_current_revision_sha256",
        "gamecut_vision_reviews",
        ["current_revision_sha256"],
        unique=False,
    )

    op.create_table(
        "gamecut_vision_review_recordings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("review_id", sa.Integer(), nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("sort_order >= 0", name="ck_gamecut_vision_review_recordings_sort_order_non_negative"),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_vision_review_recordings_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["review_id"],
            ["gamecut_vision_reviews.id"],
            name="fk_gamecut_vision_review_recordings_review_id_gamecut_vision_reviews",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_review_recordings"),
        sa.UniqueConstraint("review_id", "recording_id", name="uq_gamecut_vr_review_recordings_pair"),
    )
    op.create_index(
        "ix_gamecut_vision_review_recordings_review_id",
        "gamecut_vision_review_recordings",
        ["review_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_recordings_recording_id",
        "gamecut_vision_review_recordings",
        ["recording_id"],
        unique=False,
    )

    op.create_table(
        "gamecut_vision_review_proposed_edits",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("review_id", sa.Integer(), nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=True),
        sa.Column("candidate_id", sa.Integer(), nullable=True),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=True),
        sa.Column("start_seconds", sa.Float(), nullable=True),
        sa.Column("end_seconds", sa.Float(), nullable=True),
        sa.Column("approval_status", sa.String(length=32), nullable=False),
        sa.Column("alternative_group_key", sa.String(length=80), nullable=True),
        sa.Column("is_selected_alternative", sa.Boolean(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "source IN ('manual', 'ai_proposal', 'ai_alternative')",
            name="ck_gamecut_vision_review_proposed_edits_source_valid",
        ),
        sa.CheckConstraint(
            "action IN ('keep', 'trim', 'remove', 'cut', 'highlight', 'reorder', 'custom')",
            name="ck_gamecut_vision_review_proposed_edits_action_valid",
        ),
        sa.CheckConstraint(
            "approval_status IN ('pending', 'approved', 'rejected')",
            name="ck_gamecut_vision_review_proposed_edits_approval_status_valid",
        ),
        sa.CheckConstraint(
            "start_seconds IS NULL OR start_seconds >= 0",
            name="ck_gamecut_vision_review_proposed_edits_start_seconds_non_negative",
        ),
        sa.CheckConstraint(
            "end_seconds IS NULL OR start_seconds IS NULL OR end_seconds >= start_seconds",
            name="ck_gamecut_vision_review_proposed_edits_end_after_start",
        ),
        sa.CheckConstraint(
            "sort_order >= 0",
            name="ck_gamecut_vision_review_proposed_edits_sort_order_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["candidate_id"],
            ["gamecut_vision_review_candidates.id"],
            name="fk_gamecut_vision_review_proposed_edits_candidate_id_gamecut_vision_review_candidates",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_vision_review_proposed_edits_recording_id_gamecut_recordings",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["review_id"],
            ["gamecut_vision_reviews.id"],
            name="fk_gamecut_vision_review_proposed_edits_review_id_gamecut_vision_reviews",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_review_proposed_edits"),
    )
    op.create_index(
        "ix_gamecut_vision_review_proposed_edits_review_id",
        "gamecut_vision_review_proposed_edits",
        ["review_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_proposed_edits_recording_id",
        "gamecut_vision_review_proposed_edits",
        ["recording_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_proposed_edits_candidate_id",
        "gamecut_vision_review_proposed_edits",
        ["candidate_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_proposed_edits_approval_status",
        "gamecut_vision_review_proposed_edits",
        ["approval_status"],
        unique=False,
    )

    op.create_table(
        "gamecut_vision_review_edit_plan_revisions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("review_id", sa.Integer(), nullable=False),
        sa.Column("revision_number", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("parent_sha256", sa.String(length=64), nullable=True),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("lifecycle_status", sa.String(length=32), nullable=False),
        sa.Column("instructions_snapshot", sa.Text(), nullable=True),
        sa.Column("plan_json", sa.JSON(), nullable=False),
        sa.Column("summary_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "revision_number >= 1",
            name="ck_gamecut_vision_review_edit_plan_revisions_revision_number_positive",
        ),
        sa.CheckConstraint(
            "source IN ('manual', 'ai_proposal', 'approval_update')",
            name="ck_gamecut_vision_review_edit_plan_revisions_source_valid",
        ),
        sa.CheckConstraint(
            "lifecycle_status IN ('draft', 'queued_for_ai', 'manual_review', 'in_review', "
            "'approved', 'rendering', 'rendered', 'failed', 'archived')",
            name="ck_gamecut_vision_review_edit_plan_revisions_lifecycle_status_valid",
        ),
        sa.ForeignKeyConstraint(
            ["review_id"],
            ["gamecut_vision_reviews.id"],
            name="fk_gamecut_vision_review_edit_plan_revisions_review_id_gamecut_vision_reviews",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_review_edit_plan_revisions"),
        sa.UniqueConstraint("review_id", "revision_number", name="uq_gamecut_vr_plan_revisions_rev"),
    )
    op.create_index(
        "ix_gamecut_vision_review_edit_plan_revisions_review_id",
        "gamecut_vision_review_edit_plan_revisions",
        ["review_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_edit_plan_revisions_sha256",
        "gamecut_vision_review_edit_plan_revisions",
        ["sha256"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_table("gamecut_vision_review_edit_plan_revisions")
    op.drop_table("gamecut_vision_review_proposed_edits")
    op.drop_table("gamecut_vision_review_recordings")
    op.drop_table("gamecut_vision_reviews")
