"""Create shared calendar_events table.

Revision ID: 0005_calendar_events
Revises: 0004_codeacademy_models
Create Date: 2026-12-27 21:06:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0005_calendar_events"
down_revision: str | Sequence[str] | None = "0004_codeacademy_models"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "calendar_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("service", sa.String(length=32), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("start_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("end_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("all_day", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("location", sa.String(length=255), nullable=True),
        sa.Column("external_url", sa.String(length=2048), nullable=True),
        sa.Column("source_type", sa.String(length=64), nullable=True),
        sa.Column("source_id", sa.String(length=128), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "service IN ('gamecut', 'codeacademy', 'developerhub')",
            name="ck_calendar_events_service_valid",
        ),
        sa.CheckConstraint(
            "event_type IN ('deadline', 'milestone', 'production', 'publishing', 'meeting', 'reminder', 'other')",
            name="ck_calendar_events_event_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('scheduled', 'completed', 'cancelled')",
            name="ck_calendar_events_status_valid",
        ),
        sa.CheckConstraint(
            "length(trim(title)) > 0",
            name="ck_calendar_events_title_non_empty",
        ),
        sa.CheckConstraint(
            "end_at IS NULL OR end_at >= start_at",
            name="ck_calendar_events_end_after_start",
        ),
        sa.CheckConstraint(
            "length(trim(timezone)) > 0",
            name="ck_calendar_events_timezone_non_empty",
        ),
        sa.CheckConstraint(
            "all_day IN (0, 1)",
            name="ck_calendar_events_all_day_bool",
        ),
        sa.CheckConstraint(
            "(source_type IS NULL AND source_id IS NULL) OR "
            "(source_type IS NOT NULL AND source_id IS NOT NULL "
            "AND length(trim(source_type)) > 0 AND length(trim(source_id)) > 0)",
            name="ck_calendar_events_source_pair_valid",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_calendar_events"),
    )
    op.create_index("ix_calendar_events_start_at", "calendar_events", ["start_at"], unique=False)
    op.create_index(
        "ix_calendar_events_service_start_at",
        "calendar_events",
        ["service", "start_at"],
        unique=False,
    )
    op.create_index(
        "ix_calendar_events_status_start_at",
        "calendar_events",
        ["status", "start_at"],
        unique=False,
    )
    op.create_index(
        "ix_calendar_events_source_type_source_id",
        "calendar_events",
        ["source_type", "source_id"],
        unique=False,
    )
    op.create_index(
        "uq_calendar_events_source_event_schedule",
        "calendar_events",
        ["source_type", "source_id", "event_type", "start_at"],
        unique=True,
        sqlite_where=sa.text("source_type IS NOT NULL AND source_id IS NOT NULL"),
        postgresql_where=sa.text("source_type IS NOT NULL AND source_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_table("calendar_events")
