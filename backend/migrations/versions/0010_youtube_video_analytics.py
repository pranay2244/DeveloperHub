"""Create per-video YouTube analytics cache and daily snapshot tables.

Revision ID: 0010_youtube_video_analytics
Revises: 0009_youtube_uploads
Create Date: 2026-12-29 06:05:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0010_youtube_video_analytics"
down_revision: str | Sequence[str] | None = "0009_youtube_uploads"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "analytics_youtube_video_cache",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.Integer(), nullable=False),
        sa.Column("video_id", sa.String(length=64), nullable=False),
        sa.Column("period_days", sa.Integer(), nullable=False),
        sa.Column("period_start", sa.String(length=10), nullable=False),
        sa.Column("period_end", sa.String(length=10), nullable=False),
        sa.Column("youtube_url", sa.String(length=512), nullable=True),
        sa.Column("video_title", sa.String(length=250), nullable=True),
        sa.Column("privacy_status", sa.String(length=32), nullable=True),
        sa.Column("upload_status", sa.String(length=32), nullable=True),
        sa.Column("processing_status", sa.String(length=32), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("analytics_available", sa.Boolean(), nullable=False),
        sa.Column("data_status", sa.String(length=32), nullable=False),
        sa.Column("metrics_json", sa.JSON(), nullable=False),
        sa.Column("status_json", sa.JSON(), nullable=False),
        sa.Column("last_error_code", sa.String(length=64), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "period_days >= 1",
            name="ck_analytics_youtube_video_cache_period_days_positive",
        ),
        sa.CheckConstraint(
            "length(trim(video_id)) > 0",
            name="ck_analytics_youtube_video_cache_video_id_non_empty",
        ),
        sa.CheckConstraint(
            "data_status IN ('available', 'delayed', 'partial', 'unavailable')",
            name="ck_analytics_youtube_video_cache_data_status_valid",
        ),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["analytics_youtube_channels.id"],
            name="fk_analytics_youtube_video_cache_channel_id_analytics_youtube_channels",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_analytics_youtube_video_cache"),
        sa.UniqueConstraint(
            "channel_id",
            "video_id",
            "period_days",
            name="uq_analytics_yt_video_cache_ch_vid_period",
        ),
    )
    op.create_index(
        "ix_analytics_youtube_video_cache_channel_id",
        "analytics_youtube_video_cache",
        ["channel_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_video_cache_video_id",
        "analytics_youtube_video_cache",
        ["video_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_video_cache_fetched_at",
        "analytics_youtube_video_cache",
        ["fetched_at"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_yt_video_cache_channel_video",
        "analytics_youtube_video_cache",
        ["channel_id", "video_id"],
        unique=False,
    )

    op.create_table(
        "analytics_youtube_video_snapshots",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("channel_id", sa.Integer(), nullable=False),
        sa.Column("video_id", sa.String(length=64), nullable=False),
        sa.Column("report_date", sa.String(length=10), nullable=False),
        sa.Column("views", sa.BigInteger(), nullable=True),
        sa.Column("watch_time_minutes", sa.Float(), nullable=True),
        sa.Column("average_view_duration_seconds", sa.Float(), nullable=True),
        sa.Column("likes", sa.Integer(), nullable=True),
        sa.Column("comments", sa.Integer(), nullable=True),
        sa.Column("subscribers_gained", sa.Integer(), nullable=True),
        sa.Column("subscribers_lost", sa.Integer(), nullable=True),
        sa.Column("metrics_json", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(trim(video_id)) > 0",
            name="ck_analytics_youtube_video_snapshots_video_id_non_empty",
        ),
        sa.CheckConstraint(
            "length(report_date) = 10",
            name="ck_analytics_youtube_video_snapshots_report_date_len",
        ),
        sa.CheckConstraint(
            "views IS NULL OR views >= 0",
            name="ck_analytics_youtube_video_snapshots_views_non_negative",
        ),
        sa.CheckConstraint(
            "watch_time_minutes IS NULL OR watch_time_minutes >= 0",
            name="ck_analytics_youtube_video_snapshots_watch_time_non_negative",
        ),
        sa.CheckConstraint(
            "average_view_duration_seconds IS NULL OR average_view_duration_seconds >= 0",
            name="ck_analytics_youtube_video_snapshots_avg_duration_non_negative",
        ),
        sa.CheckConstraint(
            "likes IS NULL OR likes >= 0",
            name="ck_analytics_youtube_video_snapshots_likes_non_negative",
        ),
        sa.CheckConstraint(
            "comments IS NULL OR comments >= 0",
            name="ck_analytics_youtube_video_snapshots_comments_non_negative",
        ),
        sa.CheckConstraint(
            "subscribers_gained IS NULL OR subscribers_gained >= 0",
            name="ck_analytics_youtube_video_snapshots_subs_gained_non_negative",
        ),
        sa.CheckConstraint(
            "subscribers_lost IS NULL OR subscribers_lost >= 0",
            name="ck_analytics_youtube_video_snapshots_subs_lost_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["analytics_youtube_channels.id"],
            name="fk_analytics_youtube_video_snapshots_channel_id_analytics_youtube_channels",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_analytics_youtube_video_snapshots"),
        sa.UniqueConstraint(
            "channel_id",
            "video_id",
            "report_date",
            name="uq_analytics_yt_video_snap_ch_vid_date",
        ),
    )
    op.create_index(
        "ix_analytics_youtube_video_snapshots_channel_id",
        "analytics_youtube_video_snapshots",
        ["channel_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_video_snapshots_video_id",
        "analytics_youtube_video_snapshots",
        ["video_id"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_youtube_video_snapshots_fetched_at",
        "analytics_youtube_video_snapshots",
        ["fetched_at"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_yt_video_snap_video_date",
        "analytics_youtube_video_snapshots",
        ["video_id", "report_date"],
        unique=False,
    )
    op.create_index(
        "ix_analytics_yt_video_snap_channel_date",
        "analytics_youtube_video_snapshots",
        ["channel_id", "report_date"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_analytics_yt_video_snap_channel_date",
        table_name="analytics_youtube_video_snapshots",
    )
    op.drop_index(
        "ix_analytics_yt_video_snap_video_date",
        table_name="analytics_youtube_video_snapshots",
    )
    op.drop_index(
        "ix_analytics_youtube_video_snapshots_fetched_at",
        table_name="analytics_youtube_video_snapshots",
    )
    op.drop_index(
        "ix_analytics_youtube_video_snapshots_video_id",
        table_name="analytics_youtube_video_snapshots",
    )
    op.drop_index(
        "ix_analytics_youtube_video_snapshots_channel_id",
        table_name="analytics_youtube_video_snapshots",
    )
    op.drop_table("analytics_youtube_video_snapshots")

    op.drop_index(
        "ix_analytics_yt_video_cache_channel_video",
        table_name="analytics_youtube_video_cache",
    )
    op.drop_index(
        "ix_analytics_youtube_video_cache_fetched_at",
        table_name="analytics_youtube_video_cache",
    )
    op.drop_index(
        "ix_analytics_youtube_video_cache_video_id",
        table_name="analytics_youtube_video_cache",
    )
    op.drop_index(
        "ix_analytics_youtube_video_cache_channel_id",
        table_name="analytics_youtube_video_cache",
    )
    op.drop_table("analytics_youtube_video_cache")
