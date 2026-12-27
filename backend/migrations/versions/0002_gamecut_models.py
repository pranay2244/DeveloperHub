"""Create GameCut SQLAlchemy ORM tables.

Revision ID: 0002_gamecut_models
Revises: 0001_initial_schema
Create Date: 2026-12-27 10:25:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0002_gamecut_models"
down_revision: str | Sequence[str] | None = "0001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. gamecut_games
    op.create_table(
        "gamecut_games",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("slug", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("platform", sa.String(length=64), nullable=True),
        sa.Column("genre", sa.String(length=100), nullable=True),
        sa.Column("developer", sa.String(length=150), nullable=True),
        sa.Column("release_year", sa.Integer(), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("default_tags", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_games"),
    )
    op.create_index("ix_gamecut_games_slug", "gamecut_games", ["slug"], unique=True)
    op.create_index("ix_gamecut_games_title", "gamecut_games", ["title"], unique=False)

    # 2. gamecut_storage_volumes
    op.create_table(
        "gamecut_storage_volumes",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("volume_key", sa.String(length=120), nullable=False),
        sa.Column("mount_path", sa.String(length=512), nullable=False),
        sa.Column("volume_type", sa.String(length=32), nullable=False),
        sa.Column("is_online", sa.Boolean(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("total_bytes", sa.BigInteger(), nullable=True),
        sa.Column("free_bytes", sa.BigInteger(), nullable=True),
        sa.Column("last_scanned_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "volume_type IN ('local', 'external', 'nas', 'cloud_cache', 'archive')",
            name="ck_gamecut_storage_volumes_volume_type_valid",
        ),
        sa.CheckConstraint(
            "total_bytes IS NULL OR total_bytes >= 0",
            name="ck_gamecut_storage_volumes_total_bytes_non_negative",
        ),
        sa.CheckConstraint(
            "free_bytes IS NULL OR free_bytes >= 0",
            name="ck_gamecut_storage_volumes_free_bytes_non_negative",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_storage_volumes"),
        sa.UniqueConstraint("name", name="uq_gamecut_storage_volumes_name"),
    )
    op.create_index("ix_gamecut_storage_volumes_volume_key", "gamecut_storage_volumes", ["volume_key"], unique=True)

    # 3. gamecut_recordings
    op.create_table(
        "gamecut_recordings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("game_id", sa.Integer(), nullable=True),
        sa.Column("storage_volume_id", sa.Integer(), nullable=True),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=True),
        sa.Column("relative_path", sa.String(length=1024), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=True),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
        sa.Column("availability", sa.String(length=32), nullable=False),
        sa.Column("review_status", sa.String(length=32), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ingested_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_deleted", sa.Boolean(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "availability IN ('available', 'missing', 'offline', 'archived', 'pending_ingest')",
            name="ck_gamecut_recordings_availability_valid",
        ),
        sa.CheckConstraint(
            "review_status IN ('unreviewed', 'in_review', 'reviewed', 'flagged', 'archived')",
            name="ck_gamecut_recordings_review_status_valid",
        ),
        sa.CheckConstraint(
            "file_size_bytes IS NULL OR file_size_bytes >= 0",
            name="ck_gamecut_recordings_file_size_non_negative",
        ),
        sa.CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="ck_gamecut_recordings_duration_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["game_id"],
            ["gamecut_games.id"],
            name="fk_gamecut_recordings_game_id_gamecut_games",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["storage_volume_id"],
            ["gamecut_storage_volumes.id"],
            name="fk_gamecut_recordings_storage_volume_id_gamecut_storage_volumes",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_recordings"),
        sa.UniqueConstraint("storage_volume_id", "relative_path", name="uq_gamecut_recordings_volume_path"),
    )
    op.create_index("ix_gamecut_recordings_availability", "gamecut_recordings", ["availability"], unique=False)
    op.create_index("ix_gamecut_recordings_filename", "gamecut_recordings", ["filename"], unique=False)
    op.create_index("ix_gamecut_recordings_game_id", "gamecut_recordings", ["game_id"], unique=False)
    op.create_index("ix_gamecut_recordings_review_status", "gamecut_recordings", ["review_status"], unique=False)
    op.create_index("ix_gamecut_recordings_sha256", "gamecut_recordings", ["sha256"], unique=False)
    op.create_index(
        "ix_gamecut_recordings_storage_volume_id",
        "gamecut_recordings",
        ["storage_volume_id"],
        unique=False,
    )

    # 4. gamecut_media_metadata
    op.create_table(
        "gamecut_media_metadata",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("container_format", sa.String(length=64), nullable=True),
        sa.Column("video_codec", sa.String(length=64), nullable=True),
        sa.Column("video_profile", sa.String(length=64), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("fps", sa.Float(), nullable=True),
        sa.Column("frame_count", sa.BigInteger(), nullable=True),
        sa.Column("bit_rate_bps", sa.BigInteger(), nullable=True),
        sa.Column("pixel_format", sa.String(length=64), nullable=True),
        sa.Column("color_space", sa.String(length=64), nullable=True),
        sa.Column("color_transfer", sa.String(length=64), nullable=True),
        sa.Column("color_primaries", sa.String(length=64), nullable=True),
        sa.Column("is_hdr", sa.Boolean(), nullable=False),
        sa.Column("hdr_format", sa.String(length=64), nullable=True),
        sa.Column("audio_codec", sa.String(length=64), nullable=True),
        sa.Column("audio_sample_rate_hz", sa.Integer(), nullable=True),
        sa.Column("audio_channels", sa.Integer(), nullable=True),
        sa.Column("audio_track_count", sa.Integer(), nullable=True),
        sa.Column("subtitle_track_count", sa.Integer(), nullable=True),
        sa.Column("raw_probe_json", sa.JSON(), nullable=True),
        sa.Column("probed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("width IS NULL OR width > 0", name="ck_gamecut_media_metadata_width_positive"),
        sa.CheckConstraint("height IS NULL OR height > 0", name="ck_gamecut_media_metadata_height_positive"),
        sa.CheckConstraint("fps IS NULL OR fps > 0", name="ck_gamecut_media_metadata_fps_positive"),
        sa.CheckConstraint(
            "frame_count IS NULL OR frame_count >= 0",
            name="ck_gamecut_media_metadata_frame_count_non_negative",
        ),
        sa.CheckConstraint(
            "bit_rate_bps IS NULL OR bit_rate_bps >= 0",
            name="ck_gamecut_media_metadata_bit_rate_non_negative",
        ),
        sa.CheckConstraint(
            "audio_sample_rate_hz IS NULL OR audio_sample_rate_hz > 0",
            name="ck_gamecut_media_metadata_audio_sample_rate_positive",
        ),
        sa.CheckConstraint(
            "audio_channels IS NULL OR audio_channels > 0",
            name="ck_gamecut_media_metadata_audio_channels_positive",
        ),
        sa.CheckConstraint(
            "audio_track_count IS NULL OR audio_track_count >= 0",
            name="ck_gamecut_media_metadata_audio_track_count_non_negative",
        ),
        sa.CheckConstraint(
            "subtitle_track_count IS NULL OR subtitle_track_count >= 0",
            name="ck_gamecut_media_metadata_subtitle_track_count_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_media_metadata_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_media_metadata"),
        sa.UniqueConstraint("recording_id", name="uq_gamecut_media_metadata_recording_id"),
    )

    # 5. gamecut_recording_file_versions
    op.create_table(
        "gamecut_recording_file_versions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("storage_volume_id", sa.Integer(), nullable=True),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("relative_path", sa.String(length=1024), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=True),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
        sa.Column("is_current", sa.Boolean(), nullable=False),
        sa.Column("is_available", sa.Boolean(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "version_number >= 1",
            name="ck_gamecut_recording_file_versions_version_number_positive",
        ),
        sa.CheckConstraint(
            "role IN ('source', 'proxy', 'remux', 'trimmed', 'archive', 'backup')",
            name="ck_gamecut_recording_file_versions_role_valid",
        ),
        sa.CheckConstraint(
            "file_size_bytes IS NULL OR file_size_bytes >= 0",
            name="ck_gamecut_recording_file_versions_file_size_non_negative",
        ),
        sa.CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="ck_gamecut_recording_file_versions_duration_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_recording_file_versions_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["storage_volume_id"],
            ["gamecut_storage_volumes.id"],
            name="fk_gamecut_recording_file_versions_storage_volume_id_gamecut_storage_volumes",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_recording_file_versions"),
        sa.UniqueConstraint("recording_id", "version_number", name="uq_gamecut_rec_file_versions_rec_ver"),
    )
    op.create_index(
        "ix_gamecut_recording_file_versions_recording_id",
        "gamecut_recording_file_versions",
        ["recording_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_recording_file_versions_sha256",
        "gamecut_recording_file_versions",
        ["sha256"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_recording_file_versions_storage_volume_id",
        "gamecut_recording_file_versions",
        ["storage_volume_id"],
        unique=False,
    )

    # 6. gamecut_projects
    op.create_table(
        "gamecut_projects",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("game_id", sa.Integer(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("slug", sa.String(length=200), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("creative_direction", sa.Text(), nullable=True),
        sa.Column("editing_preferences", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("target_publish_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('draft', 'active', 'in_review', 'completed', 'archived')",
            name="ck_gamecut_projects_status_valid",
        ),
        sa.ForeignKeyConstraint(
            ["game_id"],
            ["gamecut_games.id"],
            name="fk_gamecut_projects_game_id_gamecut_games",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_projects"),
        sa.UniqueConstraint("slug", name="uq_gamecut_projects_slug"),
    )
    op.create_index("ix_gamecut_projects_game_id", "gamecut_projects", ["game_id"], unique=False)
    op.create_index("ix_gamecut_projects_name", "gamecut_projects", ["name"], unique=False)
    op.create_index("ix_gamecut_projects_status", "gamecut_projects", ["status"], unique=False)

    # 7. gamecut_project_recordings
    op.create_table(
        "gamecut_project_recordings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "sort_order >= 0",
            name="ck_gamecut_project_recordings_sort_order_non_negative",
        ),
        sa.CheckConstraint(
            "role IN ('primary', 'b_roll', 'audio_only', 'reference', 'supplemental')",
            name="ck_gamecut_project_recordings_role_valid",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_project_recordings_project_id_gamecut_projects",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_project_recordings_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_project_recordings"),
        sa.UniqueConstraint("project_id", "recording_id", name="uq_gamecut_project_recordings_proj_rec"),
    )
    op.create_index(
        "ix_gamecut_project_recordings_project_id",
        "gamecut_project_recordings",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_project_recordings_recording_id",
        "gamecut_project_recordings",
        ["recording_id"],
        unique=False,
    )

    # 8. gamecut_deliverables (intentionally NO unique constraint on project_id)
    op.create_table(
        "gamecut_deliverables",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=250), nullable=False),
        sa.Column("deliverable_type", sa.String(length=32), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("editing_instructions", sa.Text(), nullable=True),
        sa.Column("aspect_ratio", sa.String(length=16), nullable=False),
        sa.Column("target_duration_seconds", sa.Integer(), nullable=True),
        sa.Column("target_resolution", sa.String(length=32), nullable=True),
        sa.Column("lifecycle", sa.String(length=32), nullable=False),
        sa.Column("review_done", sa.Boolean(), nullable=False),
        sa.Column("platform", sa.String(length=32), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("scheduled_for", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("external_video_id", sa.String(length=128), nullable=True),
        sa.Column("external_url", sa.String(length=1024), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "deliverable_type IN ('full_video', 'short', 'clip', 'teaser', 'compilation')",
            name="ck_gamecut_deliverables_deliverable_type_valid",
        ),
        sa.CheckConstraint(
            "aspect_ratio IN ('16:9', '9:16', '1:1', '4:5')",
            name="ck_gamecut_deliverables_aspect_ratio_valid",
        ),
        sa.CheckConstraint(
            "lifecycle IN ('planned', 'in_review', 'done', 'rendering', "
            "'rendered', 'ready_to_upload', 'scheduled', 'published', 'archived')",
            name="ck_gamecut_deliverables_lifecycle_valid",
        ),
        sa.CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="ck_gamecut_deliverables_target_duration_positive",
        ),
        sa.CheckConstraint(
            "sort_order >= 0",
            name="ck_gamecut_deliverables_sort_order_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_deliverables_project_id_gamecut_projects",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_deliverables"),
    )
    op.create_index(
        "ix_gamecut_deliverables_deliverable_type",
        "gamecut_deliverables",
        ["deliverable_type"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_deliverables_external_video_id",
        "gamecut_deliverables",
        ["external_video_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_deliverables_lifecycle", "gamecut_deliverables", ["lifecycle"], unique=False)
    op.create_index("ix_gamecut_deliverables_project_id", "gamecut_deliverables", ["project_id"], unique=False)
    op.create_index(
        "ix_gamecut_deliverables_project_lifecycle",
        "gamecut_deliverables",
        ["project_id", "lifecycle"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_deliverables_project_type",
        "gamecut_deliverables",
        ["project_id", "deliverable_type"],
        unique=False,
    )

    # 9. gamecut_analysis_plans
    op.create_table(
        "gamecut_analysis_plans",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=True),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("mode", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("schema_version", sa.String(length=32), nullable=False),
        sa.Column("instructions_text", sa.Text(), nullable=True),
        sa.Column("source_annotation_sha256", sa.String(length=64), nullable=True),
        sa.Column("target_duration_seconds", sa.Integer(), nullable=True),
        sa.Column("model_name", sa.String(length=120), nullable=True),
        sa.Column("plan_json", sa.JSON(), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("version >= 1", name="ck_gamecut_analysis_plans_version_positive"),
        sa.CheckConstraint(
            "mode IN ('manual', 'ai_generate', 'modify_existing', 'hybrid')",
            name="ck_gamecut_analysis_plans_mode_valid",
        ),
        sa.CheckConstraint(
            "status IN ('draft', 'active', 'approved', 'superseded', 'archived')",
            name="ck_gamecut_analysis_plans_status_valid",
        ),
        sa.CheckConstraint(
            "target_duration_seconds IS NULL OR target_duration_seconds > 0",
            name="ck_gamecut_analysis_plans_target_duration_positive",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_analysis_plans_project_id_gamecut_projects",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_analysis_plans_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_analysis_plans"),
        sa.UniqueConstraint("recording_id", "version", name="uq_gamecut_analysis_plans_rec_ver"),
    )
    op.create_index("ix_gamecut_analysis_plans_project_id", "gamecut_analysis_plans", ["project_id"], unique=False)
    op.create_index(
        "ix_gamecut_analysis_plans_recording_id",
        "gamecut_analysis_plans",
        ["recording_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_analysis_plans_status", "gamecut_analysis_plans", ["status"], unique=False)

    # 10. gamecut_productions
    op.create_table(
        "gamecut_productions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("deliverable_id", sa.Integer(), nullable=True),
        sa.Column("analysis_plan_id", sa.Integer(), nullable=True),
        sa.Column("run_number", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("progress_pct", sa.Integer(), nullable=False),
        sa.Column("output_path", sa.String(length=1024), nullable=True),
        sa.Column("output_size_bytes", sa.BigInteger(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("run_number >= 1", name="ck_gamecut_productions_run_number_positive"),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')",
            name="ck_gamecut_productions_status_valid",
        ),
        sa.CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_gamecut_productions_progress_pct_range",
        ),
        sa.CheckConstraint(
            "output_size_bytes IS NULL OR output_size_bytes >= 0",
            name="ck_gamecut_productions_output_size_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["analysis_plan_id"],
            ["gamecut_analysis_plans.id"],
            name="fk_gamecut_productions_analysis_plan_id_gamecut_analysis_plans",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"],
            ["gamecut_deliverables.id"],
            name="fk_gamecut_productions_deliverable_id_gamecut_deliverables",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_productions_project_id_gamecut_projects",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_productions"),
        sa.UniqueConstraint("project_id", "run_number", name="uq_gamecut_productions_project_run"),
    )
    op.create_index(
        "ix_gamecut_productions_analysis_plan_id",
        "gamecut_productions",
        ["analysis_plan_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_productions_deliverable_id",
        "gamecut_productions",
        ["deliverable_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_productions_project_id", "gamecut_productions", ["project_id"], unique=False)
    op.create_index("ix_gamecut_productions_status", "gamecut_productions", ["status"], unique=False)

    # 11. gamecut_production_jobs
    op.create_table(
        "gamecut_production_jobs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("production_id", sa.Integer(), nullable=False),
        sa.Column("job_key", sa.String(length=120), nullable=False),
        sa.Column("job_type", sa.String(length=64), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("priority", sa.Integer(), nullable=False),
        sa.Column("max_attempts", sa.Integer(), nullable=False),
        sa.Column("progress_pct", sa.Integer(), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=True),
        sa.Column("result_json", sa.JSON(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "job_type IN ('probe', 'transcribe', 'visual_sample', 'analyze', 'plan', "
            "'render', 'encode', 'thumbnail', 'export', 'upload', 'custom')",
            name="ck_gamecut_production_jobs_job_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped')",
            name="ck_gamecut_production_jobs_status_valid",
        ),
        sa.CheckConstraint(
            "sort_order >= 0",
            name="ck_gamecut_production_jobs_sort_order_non_negative",
        ),
        sa.CheckConstraint(
            "max_attempts >= 1",
            name="ck_gamecut_production_jobs_max_attempts_positive",
        ),
        sa.CheckConstraint(
            "progress_pct >= 0 AND progress_pct <= 100",
            name="ck_gamecut_production_jobs_progress_pct_range",
        ),
        sa.ForeignKeyConstraint(
            ["production_id"],
            ["gamecut_productions.id"],
            name="fk_gamecut_production_jobs_production_id_gamecut_productions",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_production_jobs"),
        sa.UniqueConstraint("production_id", "job_key", name="uq_gamecut_production_jobs_prod_key"),
    )
    op.create_index("ix_gamecut_production_jobs_job_type", "gamecut_production_jobs", ["job_type"], unique=False)
    op.create_index(
        "ix_gamecut_production_jobs_production_id",
        "gamecut_production_jobs",
        ["production_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_production_jobs_status", "gamecut_production_jobs", ["status"], unique=False)

    # 12. gamecut_production_job_attempts
    op.create_table(
        "gamecut_production_job_attempts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("production_job_id", sa.Integer(), nullable=False),
        sa.Column("attempt_number", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("worker_id", sa.String(length=120), nullable=True),
        sa.Column("exit_code", sa.Integer(), nullable=True),
        sa.Column("error_code", sa.String(length=64), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("log_path", sa.String(length=1024), nullable=True),
        sa.Column("metrics_json", sa.JSON(), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "attempt_number >= 1",
            name="ck_gamecut_production_job_attempts_attempt_number_positive",
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'timed_out')",
            name="ck_gamecut_production_job_attempts_status_valid",
        ),
        sa.CheckConstraint(
            "duration_ms IS NULL OR duration_ms >= 0",
            name="ck_gamecut_production_job_attempts_duration_ms_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["production_job_id"],
            ["gamecut_production_jobs.id"],
            name="fk_gamecut_production_job_attempts_production_job_id_gamecut_production_jobs",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_production_job_attempts"),
        sa.UniqueConstraint("production_job_id", "attempt_number", name="uq_gamecut_prod_job_attempts_job_num"),
    )
    op.create_index(
        "ix_gamecut_production_job_attempts_production_job_id",
        "gamecut_production_job_attempts",
        ["production_job_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_production_job_attempts_status",
        "gamecut_production_job_attempts",
        ["status"],
        unique=False,
    )

    # 13. gamecut_channel_assets
    op.create_table(
        "gamecut_channel_assets",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=True),
        sa.Column("deliverable_id", sa.Integer(), nullable=True),
        sa.Column("production_id", sa.Integer(), nullable=True),
        sa.Column("asset_type", sa.String(length=32), nullable=False),
        sa.Column("platform", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=200), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=True),
        sa.Column("file_path", sa.String(length=1024), nullable=True),
        sa.Column("mime_type", sa.String(length=120), nullable=True),
        sa.Column("file_size_bytes", sa.BigInteger(), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "asset_type IN ('thumbnail', 'video', 'short_video', 'audio', 'subtitle', "
            "'overlay', 'banner', 'metadata_pack', 'other')",
            name="ck_gamecut_channel_assets_asset_type_valid",
        ),
        sa.CheckConstraint(
            "source IN ('generated', 'uploaded', 'extracted', 'ai_pending', 'external')",
            name="ck_gamecut_channel_assets_source_valid",
        ),
        sa.CheckConstraint(
            "status IN ('draft', 'ready', 'approved', 'published', 'archived')",
            name="ck_gamecut_channel_assets_status_valid",
        ),
        sa.CheckConstraint(
            "file_size_bytes IS NULL OR file_size_bytes >= 0",
            name="ck_gamecut_channel_assets_file_size_non_negative",
        ),
        sa.CheckConstraint(
            "width IS NULL OR width > 0",
            name="ck_gamecut_channel_assets_width_positive",
        ),
        sa.CheckConstraint(
            "height IS NULL OR height > 0",
            name="ck_gamecut_channel_assets_height_positive",
        ),
        sa.ForeignKeyConstraint(
            ["deliverable_id"],
            ["gamecut_deliverables.id"],
            name="fk_gamecut_channel_assets_deliverable_id_gamecut_deliverables",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["production_id"],
            ["gamecut_productions.id"],
            name="fk_gamecut_channel_assets_production_id_gamecut_productions",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["gamecut_projects.id"],
            name="fk_gamecut_channel_assets_project_id_gamecut_projects",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_channel_assets"),
    )
    op.create_index("ix_gamecut_channel_assets_asset_type", "gamecut_channel_assets", ["asset_type"], unique=False)
    op.create_index(
        "ix_gamecut_channel_assets_deliverable_id",
        "gamecut_channel_assets",
        ["deliverable_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_channel_assets_production_id",
        "gamecut_channel_assets",
        ["production_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_channel_assets_project_id", "gamecut_channel_assets", ["project_id"], unique=False)
    op.create_index("ix_gamecut_channel_assets_sha256", "gamecut_channel_assets", ["sha256"], unique=False)

    # 14. gamecut_transcriptions
    op.create_table(
        "gamecut_transcriptions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("analysis_plan_id", sa.Integer(), nullable=True),
        sa.Column("segment_index", sa.Integer(), nullable=False),
        sa.Column("language", sa.String(length=16), nullable=False),
        sa.Column("speaker", sa.String(length=100), nullable=True),
        sa.Column("start_seconds", sa.Float(), nullable=False),
        sa.Column("end_seconds", sa.Float(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("provider", sa.String(length=64), nullable=True),
        sa.Column("model_name", sa.String(length=120), nullable=True),
        sa.Column("words_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "segment_index >= 0",
            name="ck_gamecut_transcriptions_segment_index_non_negative",
        ),
        sa.CheckConstraint(
            "start_seconds >= 0",
            name="ck_gamecut_transcriptions_start_seconds_non_negative",
        ),
        sa.CheckConstraint(
            "end_seconds >= start_seconds",
            name="ck_gamecut_transcriptions_end_after_start",
        ),
        sa.CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="ck_gamecut_transcriptions_confidence_unit_range",
        ),
        sa.ForeignKeyConstraint(
            ["analysis_plan_id"],
            ["gamecut_analysis_plans.id"],
            name="fk_gamecut_transcriptions_analysis_plan_id_gamecut_analysis_plans",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_transcriptions_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_transcriptions"),
    )
    op.create_index(
        "ix_gamecut_transcriptions_analysis_plan_id",
        "gamecut_transcriptions",
        ["analysis_plan_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_transcriptions_rec_time",
        "gamecut_transcriptions",
        ["recording_id", "start_seconds", "end_seconds"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_transcriptions_recording_id",
        "gamecut_transcriptions",
        ["recording_id"],
        unique=False,
    )

    # 15. gamecut_evidence
    op.create_table(
        "gamecut_evidence",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("analysis_plan_id", sa.Integer(), nullable=True),
        sa.Column("evidence_type", sa.String(length=48), nullable=False),
        sa.Column("start_seconds", sa.Float(), nullable=False),
        sa.Column("end_seconds", sa.Float(), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("score", sa.Float(), nullable=True),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("payload_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "evidence_type IN ('audio_peak', 'speech', 'visual_change', 'ocr', 'hud', "
            "'scoreboard', 'chat', 'motion', 'manual_note', 'other')",
            name="ck_gamecut_evidence_evidence_type_valid",
        ),
        sa.CheckConstraint(
            "start_seconds >= 0",
            name="ck_gamecut_evidence_start_seconds_non_negative",
        ),
        sa.CheckConstraint(
            "end_seconds >= start_seconds",
            name="ck_gamecut_evidence_end_after_start",
        ),
        sa.CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="ck_gamecut_evidence_confidence_unit_range",
        ),
        sa.ForeignKeyConstraint(
            ["analysis_plan_id"],
            ["gamecut_analysis_plans.id"],
            name="fk_gamecut_evidence_analysis_plan_id_gamecut_analysis_plans",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_evidence_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_evidence"),
    )
    op.create_index("ix_gamecut_evidence_analysis_plan_id", "gamecut_evidence", ["analysis_plan_id"], unique=False)
    op.create_index("ix_gamecut_evidence_evidence_type", "gamecut_evidence", ["evidence_type"], unique=False)
    op.create_index(
        "ix_gamecut_evidence_rec_time",
        "gamecut_evidence",
        ["recording_id", "start_seconds", "end_seconds"],
        unique=False,
    )
    op.create_index("ix_gamecut_evidence_recording_id", "gamecut_evidence", ["recording_id"], unique=False)

    # 16. gamecut_gameplay_events
    op.create_table(
        "gamecut_gameplay_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("analysis_plan_id", sa.Integer(), nullable=True),
        sa.Column("evidence_id", sa.Integer(), nullable=True),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("label", sa.String(length=200), nullable=False),
        sa.Column("start_seconds", sa.Float(), nullable=False),
        sa.Column("end_seconds", sa.Float(), nullable=False),
        sa.Column("severity_score", sa.Float(), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("decision", sa.String(length=32), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "start_seconds >= 0",
            name="ck_gamecut_gameplay_events_start_seconds_non_negative",
        ),
        sa.CheckConstraint(
            "end_seconds >= start_seconds",
            name="ck_gamecut_gameplay_events_end_after_start",
        ),
        sa.CheckConstraint(
            "decision IN ('candidate', 'keep', 'trim', 'remove', 'ignored')",
            name="ck_gamecut_gameplay_events_decision_valid",
        ),
        sa.CheckConstraint(
            "confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
            name="ck_gamecut_gameplay_events_confidence_unit_range",
        ),
        sa.ForeignKeyConstraint(
            ["analysis_plan_id"],
            ["gamecut_analysis_plans.id"],
            name="fk_gamecut_gameplay_events_analysis_plan_id_gamecut_analysis_plans",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["evidence_id"],
            ["gamecut_evidence.id"],
            name="fk_gamecut_gameplay_events_evidence_id_gamecut_evidence",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_gameplay_events_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_gameplay_events"),
    )
    op.create_index(
        "ix_gamecut_gameplay_events_analysis_plan_id",
        "gamecut_gameplay_events",
        ["analysis_plan_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_gameplay_events_decision", "gamecut_gameplay_events", ["decision"], unique=False)
    op.create_index("ix_gamecut_gameplay_events_event_type", "gamecut_gameplay_events", ["event_type"], unique=False)
    op.create_index("ix_gamecut_gameplay_events_evidence_id", "gamecut_gameplay_events", ["evidence_id"], unique=False)
    op.create_index(
        "ix_gamecut_gameplay_events_rec_time",
        "gamecut_gameplay_events",
        ["recording_id", "start_seconds", "end_seconds"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_gameplay_events_recording_id",
        "gamecut_gameplay_events",
        ["recording_id"],
        unique=False,
    )

    # 17. gamecut_visual_samplings
    op.create_table(
        "gamecut_visual_samplings",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("recording_id", sa.Integer(), nullable=False),
        sa.Column("analysis_plan_id", sa.Integer(), nullable=True),
        sa.Column("strategy", sa.String(length=48), nullable=False),
        sa.Column("frame_index", sa.BigInteger(), nullable=True),
        sa.Column("timestamp_seconds", sa.Float(), nullable=False),
        sa.Column("image_path", sa.String(length=1024), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("sha256", sa.String(length=64), nullable=True),
        sa.Column("brightness_score", sa.Float(), nullable=True),
        sa.Column("motion_score", sa.Float(), nullable=True),
        sa.Column("scene_change_score", sa.Float(), nullable=True),
        sa.Column("caption", sa.Text(), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "strategy IN ('uniform', 'scene_change', 'keyframe', 'event_window', 'manual')",
            name="ck_gamecut_visual_samplings_strategy_valid",
        ),
        sa.CheckConstraint(
            "timestamp_seconds >= 0",
            name="ck_gamecut_visual_samplings_timestamp_non_negative",
        ),
        sa.CheckConstraint(
            "frame_index IS NULL OR frame_index >= 0",
            name="ck_gamecut_visual_samplings_frame_index_non_negative",
        ),
        sa.CheckConstraint(
            "width IS NULL OR width > 0",
            name="ck_gamecut_visual_samplings_width_positive",
        ),
        sa.CheckConstraint(
            "height IS NULL OR height > 0",
            name="ck_gamecut_visual_samplings_height_positive",
        ),
        sa.ForeignKeyConstraint(
            ["analysis_plan_id"],
            ["gamecut_analysis_plans.id"],
            name="fk_gamecut_visual_samplings_analysis_plan_id_gamecut_analysis_plans",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["recording_id"],
            ["gamecut_recordings.id"],
            name="fk_gamecut_visual_samplings_recording_id_gamecut_recordings",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_gamecut_visual_samplings"),
    )
    op.create_index(
        "ix_gamecut_visual_samplings_analysis_plan_id",
        "gamecut_visual_samplings",
        ["analysis_plan_id"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_visual_samplings_rec_ts",
        "gamecut_visual_samplings",
        ["recording_id", "timestamp_seconds"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_visual_samplings_recording_id",
        "gamecut_visual_samplings",
        ["recording_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_visual_samplings_sha256", "gamecut_visual_samplings", ["sha256"], unique=False)


def downgrade() -> None:
    op.drop_table("gamecut_visual_samplings")
    op.drop_table("gamecut_gameplay_events")
    op.drop_table("gamecut_evidence")
    op.drop_table("gamecut_transcriptions")
    op.drop_table("gamecut_channel_assets")
    op.drop_table("gamecut_production_job_attempts")
    op.drop_table("gamecut_production_jobs")
    op.drop_table("gamecut_productions")
    op.drop_table("gamecut_analysis_plans")
    op.drop_table("gamecut_deliverables")
    op.drop_table("gamecut_project_recordings")
    op.drop_table("gamecut_projects")
    op.drop_table("gamecut_recording_file_versions")
    op.drop_table("gamecut_media_metadata")
    op.drop_table("gamecut_recordings")
    op.drop_table("gamecut_storage_volumes")
    op.drop_table("gamecut_games")
