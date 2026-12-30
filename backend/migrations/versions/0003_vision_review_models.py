"""Create Vision Review candidate and immutable revision history tables.

Revision ID: 0003_vision_review_models
Revises: 0002_gamecut_models
Create Date: 2026-12-27 20:00:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0003_vision_review_models"
down_revision: str | Sequence[str] | None = "0002_gamecut_models"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "gamecut_vision_review_candidates",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("candidate_key", sa.String(length=80), nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=True),
        sa.Column("deliverable_id", sa.Integer(), nullable=True),
        sa.Column("gameplay_event_id", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("review_status", sa.String(length=32), nullable=False),
        sa.Column("decision", sa.String(length=32), nullable=False),
        sa.Column("source_start_seconds", sa.Float(), nullable=True),
        sa.Column("source_end_seconds", sa.Float(), nullable=True),
        sa.Column("review_clip_rel_path", sa.String(length=1024), nullable=True),
        sa.Column("thumbnail_rel_path", sa.String(length=1024), nullable=True),
        sa.Column("current_revision_number", sa.Integer(), nullable=False),
        sa.Column("current_sha256", sa.String(length=64), nullable=True),
        sa.Column("annotation_rel_path", sa.String(length=512), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "review_status IN ('pending', 'in_review', 'approved', 'rejected', 'needs_revision')",
            name="ck_gamecut_vision_review_candidates_review_status_valid",
        ),
        sa.CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove')",
            name="ck_gamecut_vision_review_candidates_decision_valid",
        ),
        sa.CheckConstraint(
            "source_start_seconds IS NULL OR source_start_seconds >= 0",
            name="ck_gamecut_vision_review_candidates_source_start_non_negative",
        ),
        sa.CheckConstraint(
            "source_end_seconds IS NULL OR source_start_seconds IS NULL "
            "OR source_end_seconds >= source_start_seconds",
            name="ck_gamecut_vision_review_candidates_source_end_after_start",
        ),
        sa.CheckConstraint(
            "current_revision_number >= 0",
            name="ck_gamecut_vision_review_candidates_current_revision_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"],
            ["gamecut_deliverables.id"],
            name="fk_gamecut_vision_review_candidates_deliverable_id_gamecut_deliverables",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["gameplay_event_id"],
            ["gamecut_gameplay_events.id"],
            name="fk_gamecut_vision_review_candidates_gameplay_event_id_gamecut_gameplay_events",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_vision_review_candidates_project_id_gamecut_projects",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_vision_review_candidates_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_review_candidates"),
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_candidate_key",
        "gamecut_vision_review_candidates",
        ["candidate_key"],
        unique=True,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_current_sha256",
        "gamecut_vision_review_candidates",
        ["current_sha256"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_decision",
        "gamecut_vision_review_candidates",
        ["decision"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_deliverable_id",
        "gamecut_vision_review_candidates",
        ["deliverable_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_gameplay_event_id",
        "gamecut_vision_review_candidates",
        ["gameplay_event_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_project_id",
        "gamecut_vision_review_candidates",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_recording_id",
        "gamecut_vision_review_candidates",
        ["recording_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_candidates_review_status",
        "gamecut_vision_review_candidates",
        ["review_status"],
        unique=False,
    )

    op.create_table(
        "gamecut_vision_review_revisions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("candidate_id", sa.Integer(), nullable=False),
        sa.Column("revision_number", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("parent_sha256", sa.String(length=64), nullable=True),
        sa.Column("review_status", sa.String(length=32), nullable=False),
        sa.Column("decision", sa.String(length=32), nullable=False),
        sa.Column("timestamp_mode", sa.String(length=16), nullable=False),
        sa.Column("annotation_json", sa.JSON(), nullable=False),
        sa.Column("snapshot_rel_path", sa.String(length=512), nullable=True),
        sa.Column("backup_rel_path", sa.String(length=512), nullable=True),
        sa.Column("summary_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "revision_number >= 1",
            name="ck_gamecut_vision_review_revisions_revision_number_positive",
        ),
        sa.CheckConstraint(
            "review_status IN ('pending', 'in_review', 'approved', 'rejected', 'needs_revision')",
            name="ck_gamecut_vision_review_revisions_review_status_valid",
        ),
        sa.CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove')",
            name="ck_gamecut_vision_review_revisions_decision_valid",
        ),
        sa.CheckConstraint(
            "timestamp_mode IN ('source', 'clip')",
            name="ck_gamecut_vision_review_revisions_timestamp_mode_valid",
        ),
        sa.ForeignKeyConstraint(
            ["candidate_id"],
            ["gamecut_vision_review_candidates.id"],
            name="fk_gamecut_vision_review_revisions_candidate_id_gamecut_vision_review_candidates",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_vision_review_revisions"),
        sa.UniqueConstraint("candidate_id", "revision_number", name="uq_gamecut_vr_revisions_cand_rev"),
    )
    op.create_index(
        "ix_gamecut_vision_review_revisions_candidate_id",
        "gamecut_vision_review_revisions",
        ["candidate_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_vision_review_revisions_sha256",
        "gamecut_vision_review_revisions",
        ["sha256"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_table("gamecut_vision_review_revisions")
    op.drop_table("gamecut_vision_review_candidates")
