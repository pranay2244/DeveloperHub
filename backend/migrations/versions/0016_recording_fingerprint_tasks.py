"""Add durable recording fingerprint task queue table.

Revision ID: 0016_recording_fingerprint_tasks
Revises: 0015_recording_source_referencing_and_fingerprint
Create Date: 2027-01-01 08:40:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0016_recording_fingerprint_tasks"
down_revision: str | Sequence[str] | None = "0015_recording_source_referencing_and_fingerprint"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE_NAME = "gamecut_recording_fingerprint_tasks"


def upgrade() -> None:
    op.create_table(
        _TABLE_NAME,
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=32), server_default="queued", nullable=False),
        sa.Column("priority", sa.Integer(), server_default="0", nullable=False),
        sa.Column("attempt_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default="3", nullable=False),
        sa.Column("progress_pct", sa.Integer(), nullable=True),
        sa.Column("lease_owner", sa.String(length=120), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("available_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_code", sa.String(length=64), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("source_path_snapshot", sa.String(length=2048), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'completed', 'failed', 'cancelled')",
            name=op.f("ck_gamecut_recording_fingerprint_tasks_status_valid"),
        ),
        sa.CheckConstraint(
            "attempt_count >= 0",
            name=op.f("ck_gamecut_recording_fingerprint_tasks_attempt_count_non_negative"),
        ),
        sa.CheckConstraint(
            "max_attempts >= 1",
            name=op.f("ck_gamecut_recording_fingerprint_tasks_max_attempts_positive"),
        ),
        sa.CheckConstraint(
            "progress_pct IS NULL OR (progress_pct >= 0 AND progress_pct <= 100)",
            name=op.f("ck_gamecut_recording_fingerprint_tasks_progress_pct_range"),
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name=op.f("fk_gamecut_recording_fingerprint_tasks_recording_id_gamecut_recordings"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_gamecut_recording_fingerprint_tasks")),
    )
    op.create_index(
        "ix_gamecut_recording_fingerprint_tasks_recording_id",
        _TABLE_NAME,
        ["recording_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_recording_fingerprint_tasks_status",
        _TABLE_NAME,
        ["status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_rec_fp_tasks_status_available",
        _TABLE_NAME,
        ["status", "available_at", "priority"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_rec_fp_tasks_status_lease",
        _TABLE_NAME,
        ["status", "lease_expires_at"],
        unique=False,
    )
    op.create_index(
        "uq_gamecut_rec_fp_tasks_active_recording",
        _TABLE_NAME,
        ["recording_id"],
        unique=True,
        sqlite_where=sa.text("status IN ('queued', 'running')"),
        postgresql_where=sa.text("status IN ('queued', 'running')"),
    )


def downgrade() -> None:
    op.drop_index("uq_gamecut_rec_fp_tasks_active_recording", table_name=_TABLE_NAME)
    op.drop_index("ix_gamecut_rec_fp_tasks_status_lease", table_name=_TABLE_NAME)
    op.drop_index("ix_gamecut_rec_fp_tasks_status_available", table_name=_TABLE_NAME)
    op.drop_index("ix_gamecut_recording_fingerprint_tasks_status", table_name=_TABLE_NAME)
    op.drop_index("ix_gamecut_recording_fingerprint_tasks_recording_id", table_name=_TABLE_NAME)
    op.drop_table(_TABLE_NAME)
