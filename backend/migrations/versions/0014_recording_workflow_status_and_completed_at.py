"""Add workflow_status and completed_at to gamecut_recordings.

Revision ID: 0014_recording_workflow_status_and_completed_at
Revises: 0013_project_completed_at_and_on_hold
Create Date: 2026-12-31 00:40:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0014_recording_workflow_status_and_completed_at"
down_revision: str | Sequence[str] | None = "0013_project_completed_at_and_on_hold"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_WORKFLOW_STATUS_CHECK = "workflow_status IN ('active', 'completed')"

_BASE_COLUMNS = (
    "id, game_id, storage_volume_id, filename, original_filename, relative_path, "
    "sha256, file_size_bytes, duration_seconds, availability, review_status, "
    "recorded_at, ingested_at, is_deleted, notes, created_at, updated_at"
)


def _rebuild_sqlite_recordings_table(*, include_lifecycle_fields: bool) -> None:
    """Rebuild gamecut_recordings explicitly on SQLite to preserve CHECK constraints and indexes."""
    lifecycle_cols_sql = (
        "\n            workflow_status VARCHAR(32) NOT NULL DEFAULT 'active',"
        "\n            completed_at DATETIME,"
        if include_lifecycle_fields
        else ""
    )
    lifecycle_ck_sql = (
        f"\n            CONSTRAINT ck_gamecut_recordings_workflow_status_valid CHECK ({_WORKFLOW_STATUS_CHECK}),"
        if include_lifecycle_fields
        else ""
    )

    op.execute("DROP TABLE IF EXISTS _gamecut_recordings_new")
    op.execute(
        f"""
        CREATE TABLE _gamecut_recordings_new (
            id INTEGER NOT NULL,
            game_id INTEGER,
            storage_volume_id INTEGER,
            filename VARCHAR(255) NOT NULL,
            original_filename VARCHAR(255),
            relative_path VARCHAR(1024) NOT NULL,
            sha256 VARCHAR(64),
            file_size_bytes BIGINT,
            duration_seconds FLOAT,
            availability VARCHAR(32) NOT NULL,
            review_status VARCHAR(32) NOT NULL,{lifecycle_cols_sql}
            recorded_at DATETIME,
            ingested_at DATETIME,
            is_deleted BOOLEAN NOT NULL,
            notes TEXT,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            CONSTRAINT pk_gamecut_recordings PRIMARY KEY (id),
            CONSTRAINT uq_gamecut_recordings_volume_path UNIQUE (storage_volume_id, relative_path),
            CONSTRAINT ck_gamecut_recordings_availability_valid CHECK (availability IN ('available', 'missing', 'offline', 'archived', 'pending_ingest')),
            CONSTRAINT ck_gamecut_recordings_review_status_valid CHECK (review_status IN ('unreviewed', 'in_review', 'reviewed', 'flagged', 'archived')),{lifecycle_ck_sql}
            CONSTRAINT ck_gamecut_recordings_file_size_non_negative CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
            CONSTRAINT ck_gamecut_recordings_duration_non_negative CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
            CONSTRAINT fk_gamecut_recordings_game_id_gamecut_games
                FOREIGN KEY(game_id) REFERENCES gamecut_games (id) ON DELETE SET NULL,
            CONSTRAINT fk_gamecut_recordings_storage_volume_id_gamecut_storage_volumes
                FOREIGN KEY(storage_volume_id) REFERENCES gamecut_storage_volumes (id) ON DELETE SET NULL
        )
        """
    )

    if include_lifecycle_fields:
        op.execute(
            f"""
            INSERT INTO _gamecut_recordings_new ({_BASE_COLUMNS}, workflow_status, completed_at)
            SELECT {_BASE_COLUMNS}, 'active', NULL
            FROM gamecut_recordings
            """
        )
    else:
        op.execute(
            f"""
            INSERT INTO _gamecut_recordings_new ({_BASE_COLUMNS})
            SELECT {_BASE_COLUMNS}
            FROM gamecut_recordings
            """
        )

    op.execute("DROP TABLE gamecut_recordings")
    op.execute("ALTER TABLE _gamecut_recordings_new RENAME TO gamecut_recordings")
    op.create_index("ix_gamecut_recordings_game_id", "gamecut_recordings", ["game_id"], unique=False)
    op.create_index(
        "ix_gamecut_recordings_storage_volume_id",
        "gamecut_recordings",
        ["storage_volume_id"],
        unique=False,
    )
    op.create_index("ix_gamecut_recordings_filename", "gamecut_recordings", ["filename"], unique=False)
    op.create_index("ix_gamecut_recordings_sha256", "gamecut_recordings", ["sha256"], unique=False)
    op.create_index(
        "ix_gamecut_recordings_availability",
        "gamecut_recordings",
        ["availability"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_recordings_review_status",
        "gamecut_recordings",
        ["review_status"],
        unique=False,
    )
    if include_lifecycle_fields:
        op.create_index(
            "ix_gamecut_recordings_workflow_status",
            "gamecut_recordings",
            ["workflow_status"],
            unique=False,
        )
        op.create_index(
            "ix_gamecut_recordings_completed_at",
            "gamecut_recordings",
            ["completed_at"],
            unique=False,
        )


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_recordings_table(include_lifecycle_fields=True)
        return

    op.add_column(
        "gamecut_recordings",
        sa.Column(
            "workflow_status",
            sa.String(length=32),
            nullable=False,
            server_default="active",
        ),
    )
    op.add_column(
        "gamecut_recordings",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "ck_gamecut_recordings_workflow_status_valid",
        "gamecut_recordings",
        _WORKFLOW_STATUS_CHECK,
    )
    op.create_index(
        "ix_gamecut_recordings_workflow_status",
        "gamecut_recordings",
        ["workflow_status"],
        unique=False,
    )
    op.create_index(
        "ix_gamecut_recordings_completed_at",
        "gamecut_recordings",
        ["completed_at"],
        unique=False,
    )


def downgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_recordings_table(include_lifecycle_fields=False)
        return

    op.drop_index("ix_gamecut_recordings_completed_at", table_name="gamecut_recordings")
    op.drop_index("ix_gamecut_recordings_workflow_status", table_name="gamecut_recordings")
    op.drop_constraint(
        "ck_gamecut_recordings_workflow_status_valid",
        "gamecut_recordings",
        type_="check",
    )
    op.drop_column("gamecut_recordings", "completed_at")
    op.drop_column("gamecut_recordings", "workflow_status")
