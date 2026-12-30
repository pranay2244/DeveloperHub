"""Create YouTube Analytics channel, cache, and historical snapshot tables.

Revision ID: 0007_youtube_analytics
Revises: 0006_vision_reviews
Create Date: 2026-12-28 02:50:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0007_youtube_analytics"
down_revision: str | Sequence[str] | None = "0006_vision_reviews"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "analytics_youtube_channels",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_key", sa.String(length=80), nullable=False),
        sa.Column("service_scope", sa.String(length=32), nullable=False),
        sa.Column("youtube_channel_id", sa.String(length=64), nullable=True),
        sa.Column("channel_title", sa.String(length=200), nullable=True),
        sa.Column("custom_url", sa.String(length=200), nullable=True),
        sa.Column("last_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_code", sa.String(length=64), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(channel_key)) > 0",
            name="ck_analytics_youtube_channels_channel_key_non_empty",
        ),
        sa.CheckConstraint(
            "service_scope IN ('gamecut', 'codeacademy', 'shared')",
            name="ck_analytics_youtube_channels_service_scope_valid",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("channel_key"),
        sa.UniqueConstraint("youtube_channel_id"),
    )
    op.create_index(
        "ix_analytics_youtube_channels_channel_key",
        "analytics_youtube_channels",
        ["channel_key"],
        unique=True,
    )
    op.create_index(
        "ix_analytics_youtube_channels_service_scope",
        "analytics_youtube_channels",
        ["service_scope"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_channels_youtube_channel_id",
        "analytics_youtube_channels",
        ["youtube_channel_id"],
        unique=True,
    )

    op.create_table(
        "analytics_youtube_cache",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.Integer(), nullable=False),
        sa.Column("period_days", sa.Integer(), nullable=False),
        sa.Column("period_start", sa.String(length=10), nullable=False),
        sa.Column("period_end", sa.String(length=10), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("metrics_json", sa.JSON(), nullable=False),
        sa.Column("daily_series_json", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "period_days >= 1",
            name="ck_analytics_youtube_cache_period_days_positive",
        ),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["analytics_youtube_channels.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("channel_id", "period_days", name="uq_analytics_yt_cache_channel_period"),
    )
    op.create_index(
        "ix_analytics_youtube_cache_channel_id",
        "analytics_youtube_cache",
        ["channel_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_cache_fetched_at",
        "analytics_youtube_cache",
        ["fetched_at"],
        unique=False,
    )

    op.create_table(
        "analytics_youtube_snapshots",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.Integer(), nullable=False),
        sa.Column("period_days", sa.Integer(), nullable=False),
        sa.Column("period_start", sa.String(length=10), nullable=False),
        sa.Column("period_end", sa.String(length=10), nullable=False),
        sa.Column("views", sa.BigInteger(), nullable=True),
        sa.Column("watch_time_minutes", sa.Float(), nullable=True),
        sa.Column("average_view_duration_seconds", sa.Float(), nullable=True),
        sa.Column("subscribers_gained", sa.Integer(), nullable=True),
        sa.Column("subscribers_lost", sa.Integer(), nullable=True),
        sa.Column("net_subscribers", sa.Integer(), nullable=True),
        sa.Column("subscriber_count_total", sa.Integer(), nullable=True),
        sa.Column("video_count_total", sa.Integer(), nullable=True),
        sa.Column("total_view_count", sa.BigInteger(), nullable=True),
        sa.Column("metrics_json", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "period_days >= 1",
            name="ck_analytics_youtube_snapshots_period_days_positive",
        ),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["analytics_youtube_channels.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_analytics_youtube_snapshots_channel_id",
        "analytics_youtube_snapshots",
        ["channel_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_snapshots_fetched_at",
        "analytics_youtube_snapshots",
        ["fetched_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_analytics_youtube_snapshots_fetched_at", table_name="analytics_youtube_snapshots")
    op.drop_index("ix_analytics_youtube_snapshots_channel_id", table_name="analytics_youtube_snapshots")
    op.drop_table("analytics_youtube_snapshots")

    op.drop_index("ix_analytics_youtube_cache_fetched_at", table_name="analytics_youtube_cache")
    op.drop_index("ix_analytics_youtube_cache_channel_id", table_name="analytics_youtube_cache")
    op.drop_table("analytics_youtube_cache")

    op.drop_index(
        "ix_analytics_youtube_channels_youtube_channel_id",
        table_name="analytics_youtube_channels",
    )
    op.drop_index(
        "ix_analytics_youtube_channels_service_scope",
        table_name="analytics_youtube_channels",
    )
    op.drop_index(
        "ix_analytics_youtube_channels_channel_key",
        table_name="analytics_youtube_channels",
    )
    op.drop_table("analytics_youtube_channels")
