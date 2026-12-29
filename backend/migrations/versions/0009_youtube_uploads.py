"""Create gamecut_youtube_uploads resumable upload ledger table.

Revision ID: 0009_youtube_uploads
Revises: 0008_pipeline_links
Create Date: 2026-12-29 05:25:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0009_youtube_uploads"
down_revision: str | Sequence[str] | None = "0008_pipeline_links"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "gamecut_youtube_uploads",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("upload_key", sa.String(length=64), nullable=False),
        # Canonical foreign-key references
        sa.Column("deliverable_id", sa.Integer(), nullable=False),
        sa.Column("production_job_id", sa.Integer(), nullable=True),
        sa.Column("youtube_channel_id", sa.Integer(), nullable=False),
        sa.Column("source_asset_id", sa.Integer(), nullable=True),
        sa.Column("thumbnail_asset_id", sa.Integer(), nullable=True),
        # Enqueue-time source video snapshot
        sa.Column("source_file_path", sa.String(length=1024), nullable=False),
        sa.Column("source_sha256", sa.String(length=64), nullable=False),
        sa.Column("source_size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("source_mime_type", sa.String(length=120), nullable=False),
        # Upload metadata snapshot
        sa.Column("title", sa.String(length=100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("tags_json", sa.JSON(), nullable=False),
        sa.Column("category_id", sa.String(length=16), nullable=False),
        sa.Column("privacy_status", sa.String(length=16), nullable=False),
        sa.Column("self_declared_made_for_kids", sa.Boolean(), nullable=False),
        sa.Column("publish_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("default_language", sa.String(length=16), nullable=True),
        # Lifecycle and transfer progress
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("bytes_uploaded", sa.BigInteger(), nullable=False),
        sa.Column("total_bytes", sa.BigInteger(), nullable=False),
        sa.Column("progress_pct", sa.Integer(), nullable=False),
        sa.Column("last_heartbeat_at", sa.DateTime(timezone=True), nullable=True),
        # Dedicated server-side resumable upload session URI (never exposed in API/logs/repr)
        sa.Column("resumable_session_uri", sa.Text(), nullable=True),
        sa.Column("resumable_session_expires_at", sa.DateTime(timezone=True), nullable=True),
        # Confirmed remote YouTube identity and processing/visibility status
        sa.Column("youtube_video_id", sa.String(length=64), nullable=True),
        sa.Column("youtube_url", sa.String(length=512), nullable=True),
        sa.Column("youtube_upload_status", sa.String(length=32), nullable=True),
        sa.Column("youtube_processing_status", sa.String(length=32), nullable=True),
        sa.Column("youtube_privacy_status", sa.String(length=32), nullable=True),
        sa.Column("youtube_rejection_reason", sa.String(length=128), nullable=True),
        sa.Column("youtube_processing_failure_reason", sa.String(length=128), nullable=True),
        sa.Column("youtube_processing_parts_processed", sa.Integer(), nullable=True),
        sa.Column("youtube_processing_parts_total", sa.Integer(), nullable=True),
        sa.Column("youtube_published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_youtube_synced_at", sa.DateTime(timezone=True), nullable=True),
        # Thumbnail status and non-sensitive error details
        sa.Column("thumbnail_status", sa.String(length=32), nullable=False),
        sa.Column("thumbnail_error_code", sa.String(length=64), nullable=True),
        sa.Column("thumbnail_error_message", sa.Text(), nullable=True),
        sa.Column("last_error_code", sa.String(length=64), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("last_error_retryable", sa.Boolean(), nullable=True),
        # Idempotency, retry tracking, and timestamps
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("retry_count", sa.Integer(), nullable=False),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        # Constraints
        sa.CheckConstraint(
            "length(trim(upload_key)) > 0",
            name="ck_gamecut_youtube_uploads_upload_key_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(idempotency_key)) > 0",
            name="ck_gamecut_youtube_uploads_idempotency_key_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(source_file_path)) > 0",
            name="ck_gamecut_youtube_uploads_source_path_non_empty",
        ),
        sa.CheckConstraint(
            "length(source_sha256) = 64",
            name="ck_gamecut_youtube_uploads_source_sha256_len",
        ),
        sa.CheckConstraint(
            "source_size_bytes > 0",
            name="ck_gamecut_youtube_uploads_source_size_positive",
        ),
        sa.CheckConstraint(
            "length(trim(source_mime_type)) > 0",
            name="ck_gamecut_youtube_uploads_source_mime_non_empty",
        ),
        sa.CheckConstraint(
            "length(trim(title)) > 0 AND length(title) <= 100",
            name="ck_gamecut_youtube_uploads_title_valid",
        ),
        sa.CheckConstraint(
            "length(trim(category_id)) > 0",
            name="ck_gamecut_youtube_uploads_category_id_non_empty",
        ),
        sa.CheckConstraint(
            "privacy_status IN ('private', 'unlisted', 'public')",
            name="ck_gamecut_youtube_uploads_privacy_status_valid",
        ),
        sa.CheckConstraint(
            "publish_at IS NULL OR privacy_status = 'private'",
            name="ck_gamecut_youtube_uploads_publish_at_requires_private",
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'uploading', 'processing', 'uploaded', "
            "'scheduled', 'published', 'failed', 'cancelled')",
            name="ck_gamecut_youtube_uploads_status_valid",
        ),
        sa.CheckConstraint(
            "total_bytes > 0",
            name="ck_gamecut_youtube_uploads_total_bytes_positive",
        ),
        sa.CheckConstraint(
            "bytes_uploaded >= 0",
            name="ck_gamecut_youtube_uploads_bytes_uploaded_non_negative",
        ),
        sa.CheckConstraint(
            "bytes_uploaded <= total_bytes",
            name="ck_gamecut_youtube_uploads_bytes_uploaded_lte_total",
        ),
        sa.CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_gamecut_youtube_uploads_progress_pct_range",
        ),
        sa.CheckConstraint(
            "resumable_session_uri IS NULL OR resumable_session_uri LIKE 'https://%'",
            name="ck_gamecut_youtube_uploads_resumable_uri_https",
        ),
        sa.CheckConstraint(
            "youtube_video_id IS NULL OR length(trim(youtube_video_id)) > 0",
            name="ck_gamecut_youtube_uploads_youtube_video_id_non_empty",
        ),
        sa.CheckConstraint(
            "youtube_processing_parts_processed IS NULL OR youtube_processing_parts_processed >= 0",
            name="ck_gamecut_youtube_uploads_proc_parts_processed_non_neg",
        ),
        sa.CheckConstraint(
            "youtube_processing_parts_total IS NULL OR youtube_processing_parts_total >= 0",
            name="ck_gamecut_youtube_uploads_proc_parts_total_non_neg",
        ),
        sa.CheckConstraint(
            "thumbnail_status IN ('none', 'pending', 'uploading', 'uploaded', 'failed', 'skipped')",
            name="ck_gamecut_youtube_uploads_thumbnail_status_valid",
        ),
        sa.CheckConstraint(
            "retry_count >= 0",
            name="ck_gamecut_youtube_uploads_retry_count_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"],
            ["gamecut_deliverables.id"],
            name="fk_gamecut_youtube_uploads_deliverable_id_gamecut_deliverables",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["production_job_id"],
            ["gamecut_production_jobs.id"],
            name="fk_gamecut_youtube_uploads_production_job_id_gamecut_production_jobs",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["youtube_channel_id"],
            ["analytics_youtube_channels.id"],
            name="fk_gamecut_youtube_uploads_youtube_channel_id_analytics_youtube_channels",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["source_asset_id"],
            ["gamecut_channel_assets.id"],
            name="fk_gamecut_youtube_uploads_source_asset_id_gamecut_channel_assets",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["thumbnail_asset_id"],
            ["gamecut_channel_assets.id"],
            name="fk_gamecut_youtube_uploads_thumbnail_asset_id_gamecut_channel_assets",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_youtube_uploads"),
        sa.UniqueConstraint("upload_key", name="uq_gamecut_youtube_uploads_upload_key"),
        sa.UniqueConstraint("idempotency_key", name="uq_gamecut_youtube_uploads_idempotency_key"),
        sa.UniqueConstraint("production_job_id", name="uq_gamecut_youtube_uploads_production_job_id"),
        sa.UniqueConstraint("youtube_video_id", name="uq_gamecut_youtube_uploads_youtube_video_id"),
    )

    op.create_index(
        "ix_gamecut_youtube_uploads_upload_key",
        "gamecut_youtube_uploads",
        ["upload_key"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_deliverable_id",
        "gamecut_youtube_uploads",
        ["deliverable_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_production_job_id",
        "gamecut_youtube_uploads",
        ["production_job_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_youtube_channel_id",
        "gamecut_youtube_uploads",
        ["youtube_channel_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_source_asset_id",
        "gamecut_youtube_uploads",
        ["source_asset_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_thumbnail_asset_id",
        "gamecut_youtube_uploads",
        ["thumbnail_asset_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_source_sha256",
        "gamecut_youtube_uploads",
        ["source_sha256"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_status",
        "gamecut_youtube_uploads",
        ["status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_last_heartbeat_at",
        "gamecut_youtube_uploads",
        ["last_heartbeat_at"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_youtube_video_id",
        "gamecut_youtube_uploads",
        ["youtube_video_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_idempotency_key",
        "gamecut_youtube_uploads",
        ["idempotency_key"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_deliverable_created",
        "gamecut_youtube_uploads",
        ["deliverable_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_channel_status",
        "gamecut_youtube_uploads",
        ["youtube_channel_id", "status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_youtube_uploads_status_heartbeat",
        "gamecut_youtube_uploads",
        ["status", "last_heartbeat_at"],
        unique=False,
    )
    op.create_index(
        "uq_gamecut_youtube_uploads_active_deliverable",
        "gamecut_youtube_uploads",
        ["deliverable_id"],
        unique=True,
        sqlite_where=sa.text("status IN ('queued', 'uploading', 'processing')"),
        postgresql_where=sa.text("status IN ('queued', 'uploading', 'processing')"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_gamecut_youtube_uploads_active_deliverable",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_status_heartbeat",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_channel_status",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_deliverable_created",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_idempotency_key",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_youtube_video_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_last_heartbeat_at",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_status",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_source_sha256",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_thumbnail_asset_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_source_asset_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_youtube_channel_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_production_job_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_deliverable_id",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_index(
        "ix_gamecut_youtube_uploads_upload_key",
        table_name="gamecut_youtube_uploads",
    )
    op.drop_table("gamecut_youtube_uploads")
