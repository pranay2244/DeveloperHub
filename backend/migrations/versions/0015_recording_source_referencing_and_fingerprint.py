"""Add source-referencing, filesystem identity, and fingerprint tracking to gamecut_recordings.

Revision ID: 0015_recording_source_referencing_and_fingerprint
Revises: 0014_recording_workflow_status_and_completed_at
Create Date: 2026-12-31 01:20:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0015_recording_source_referencing_and_fingerprint"
down_revision: str | Sequence[str] | None = "0014_recording_workflow_status_and_completed_at"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_AVAILABILITY_CHECK = (
    "availability IN ('available', 'missing', 'offline', 'archived', 'pending_ingest')"
)
_NEW_AVAILABILITY_CHECK = (
    "availability IN ('available', 'missing', 'offline', 'disconnected', "
    "'changed', 'unverified', 'archived', 'pending_ingest')"
)
_FINGERPRINT_STATUS_CHECK = "fingerprint_status IN ('pending', 'in_progress', 'ready', 'failed')"
_WORKFLOW_STATUS_CHECK = "workflow_status IN ('active', 'completed')"

_BASE_COLUMNS_0014 = (
    "id, game_id, storage_volume_id, filename, original_filename, relative_path, "
    "sha256, file_size_bytes, duration_seconds, availability, review_status, "
    "workflow_status, completed_at, recorded_at, ingested_at, is_deleted, notes, "
    "created_at, updated_at"
)

_NEW_COLUMNS_0015 = (
    "source_path, volume_identity, file_extension, media_type, source_mtime_ns, "
    "source_modified_at, source_device_id, source_inode, fingerprint_status, "
    "fingerprint_progress_pct, fingerprint_error, last_verified_at"
)


def _rebuild_sqlite_recordings_table(*, include_source_ref_fields: bool) -> None:
    """Rebuild gamecut_recordings on SQLite to add/remove source-reference columns and constraints."""
    source_cols_sql = (
        "\n            source_path VARCHAR(2048),"
        "\n            volume_identity VARCHAR(255),"
        "\n            file_extension VARCHAR(32),"
        "\n            media_type VARCHAR(120),"
        "\n            source_mtime_ns BIGINT,"
        "\n            source_modified_at DATETIME,"
        "\n            source_device_id VARCHAR(64),"
        "\n            source_inode VARCHAR(64),"
        "\n            fingerprint_status VARCHAR(32) NOT NULL DEFAULT 'pending',"
        "\n            fingerprint_progress_pct INTEGER,"
        "\n            fingerprint_error TEXT,"
        "\n            last_verified_at DATETIME,"
        if include_source_ref_fields
        else ""
    )
    availability_check_sql = (
        _NEW_AVAILABILITY_CHECK if include_source_ref_fields else _OLD_AVAILABILITY_CHECK
    )
    fp_check_sql = (
        f"\n            CONSTRAINT ck_gamecut_recordings_fingerprint_status_valid CHECK ({_FINGERPRINT_STATUS_CHECK}),"
        f"\n            CONSTRAINT ck_gamecut_recordings_fingerprint_progress_range CHECK (fingerprint_progress_pct IS NULL OR (fingerprint_progress_pct >= 0 AND fingerprint_progress_pct <= 100)),"
        if include_source_ref_fields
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
            relative_path VARCHAR(1024) NOT NULL,{source_cols_sql}
            sha256 VARCHAR(64),
            file_size_bytes BIGINT,
            duration_seconds FLOAT,
            availability VARCHAR(32) NOT NULL,
            review_status VARCHAR(32) NOT NULL,
            workflow_status VARCHAR(32) NOT NULL DEFAULT 'active',
            completed_at DATETIME,
            recorded_at DATETIME,
            ingested_at DATETIME,
            is_deleted BOOLEAN NOT NULL,
            notes TEXT,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            CONSTRAINT pk_gamecut_recordings PRIMARY KEY (id),
            CONSTRAINT uq_gamecut_recordings_volume_path UNIQUE (storage_volume_id, relative_path),
            CONSTRAINT ck_gamecut_recordings_availability_valid CHECK ({availability_check_sql}),
            CONSTRAINT ck_gamecut_recordings_review_status_valid CHECK (review_status IN ('unreviewed', 'in_review', 'reviewed', 'flagged', 'archived')),
            CONSTRAINT ck_gamecut_recordings_workflow_status_valid CHECK ({_WORKFLOW_STATUS_CHECK}),{fp_check_sql}
            CONSTRAINT ck_gamecut_recordings_file_size_non_negative CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
            CONSTRAINT ck_gamecut_recordings_duration_non_negative CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
            CONSTRAINT fk_gamecut_recordings_game_id_gamecut_games
                FOREIGN KEY(game_id) REFERENCES gamecut_games (id) ON DELETE SET NULL,
            CONSTRAINT fk_gamecut_recordings_storage_volume_id_gamecut_storage_volumes
                FOREIGN KEY(storage_volume_id) REFERENCES gamecut_storage_volumes (id) ON DELETE SET NULL
        )
        """
    )

    if include_source_ref_fields:
        op.execute(
            f"""
            INSERT INTO _gamecut_recordings_new ({_BASE_COLUMNS_0014}, {_NEW_COLUMNS_0015})
            SELECT {_BASE_COLUMNS_0014},
                   NULL,
                   NULL,
                   NULL,
                   NULL,
                   NULL,
                   NULL,
                   NULL,
                   NULL,
                   CASE WHEN sha256 IS NOT NULL AND LENGTH(sha256) = 64 THEN 'ready' ELSE 'pending' END,
                   CASE WHEN sha256 IS NOT NULL AND LENGTH(sha256) = 64 THEN 100 ELSE NULL END,
                   NULL,
                   NULL
            FROM gamecut_recordings
            """
        )
    else:
        op.execute(
            f"""
            INSERT INTO _gamecut_recordings_new ({_BASE_COLUMNS_0014})
            SELECT id, game_id, storage_volume_id, filename, original_filename, relative_path,
                   sha256, file_size_bytes, duration_seconds,
                   CASE
                     WHEN availability = 'disconnected' THEN 'offline'
                     WHEN availability = 'changed' THEN 'missing'
                     WHEN availability = 'unverified' THEN 'pending_ingest'
                     ELSE availability
                   END,
                   review_status, workflow_status, completed_at, recorded_at, ingested_at,
                   is_deleted, notes, created_at, updated_at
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
    if include_source_ref_fields:
        op.create_index(
            "ix_gamecut_recordings_source_path",
            "gamecut_recordings",
            ["source_path"],
            unique=False,
        )
        op.create_index(
            "ix_gamecut_recordings_volume_identity",
            "gamecut_recordings",
            ["volume_identity"],
            unique=False,
        )
        op.create_index(
            "ix_gamecut_recordings_source_inode",
            "gamecut_recordings",
            ["source_inode"],
            unique=False,
        )
        op.create_index(
            "ix_gamecut_recordings_fingerprint_status",
            "gamecut_recordings",
            ["fingerprint_status"],
            unique=False,
        )


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_recordings_table(include_source_ref_fields=True)
        return

    op.add_column("gamecut_recordings", sa.Column("source_path", sa.String(length=2048), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("volume_identity", sa.String(length=255), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("file_extension", sa.String(length=32), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("media_type", sa.String(length=120), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("source_mtime_ns", sa.BigInteger(), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("source_modified_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("source_device_id", sa.String(length=64), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("source_inode", sa.String(length=64), nullable=True))
    op.add_column(
        "gamecut_recordings",
        sa.Column("fingerprint_status", sa.String(length=32), nullable=False, server_default="pending"),
    )
    op.add_column("gamecut_recordings", sa.Column("fingerprint_progress_pct", sa.Integer(), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("fingerprint_error", sa.Text(), nullable=True))
    op.add_column("gamecut_recordings", sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True))

    op.execute(
        """
        UPDATE gamecut_recordings
        SET fingerprint_status = 'ready', fingerprint_progress_pct = 100
        WHERE sha256 IS NOT NULL AND LENGTH(sha256) = 64
        """
    )
    op.drop_constraint("ck_gamecut_recordings_availability_valid", "gamecut_recordings", type_="check")
    op.create_check_constraint(
        "ck_gamecut_recordings_availability_valid",
        "gamecut_recordings",
        _NEW_AVAILABILITY_CHECK,
    )
    op.create_check_constraint(
        "ck_gamecut_recordings_fingerprint_status_valid",
        "gamecut_recordings",
        _FINGERPRINT_STATUS_CHECK,
    )
    op.create_check_constraint(
        "ck_gamecut_recordings_fingerprint_progress_range",
        "gamecut_recordings",
        "fingerprint_progress_pct IS NULL OR (fingerprint_progress_pct >= 0 AND fingerprint_progress_pct <= 100)",
    )
    op.create_index("ix_gamecut_recordings_source_path", "gamecut_recordings", ["source_path"], unique=False)
    op.create_index(
        "ix_gamecut_recordings_volume_identity",
        "gamecut_recordings",
        ["volume_identity"],
        unique=False,
    )
    op.create_index("ix_gamecut_recordings_source_inode", "gamecut_recordings", ["source_inode"], unique=False)
    op.create_index(
        "ix_gamecut_recordings_fingerprint_status",
        "gamecut_recordings",
        ["fingerprint_status"],
        unique=False,
    )


def downgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_recordings_table(include_source_ref_fields=False)
        return

    op.drop_index("ix_gamecut_recordings_fingerprint_status", table_name="gamecut_recordings")
    op.drop_index("ix_gamecut_recordings_source_inode", table_name="gamecut_recordings")
    op.drop_index("ix_gamecut_recordings_volume_identity", table_name="gamecut_recordings")
    op.drop_index("ix_gamecut_recordings_source_path", table_name="gamecut_recordings")
    op.drop_constraint("ck_gamecut_recordings_fingerprint_progress_range", "gamecut_recordings", type_="check")
    op.drop_constraint("ck_gamecut_recordings_fingerprint_status_valid", "gamecut_recordings", type_="check")
    op.execute("UPDATE gamecut_recordings SET availability = 'offline' WHERE availability = 'disconnected'")
    op.execute("UPDATE gamecut_recordings SET availability = 'missing' WHERE availability = 'changed'")
    op.execute("UPDATE gamecut_recordings SET availability = 'pending_ingest' WHERE availability = 'unverified'")
    op.drop_constraint("ck_gamecut_recordings_availability_valid", "gamecut_recordings", type_="check")
    op.create_check_constraint(
        "ck_gamecut_recordings_availability_valid",
        "gamecut_recordings",
        _OLD_AVAILABILITY_CHECK,
    )
    for col in (
        "last_verified_at",
        "fingerprint_error",
        "fingerprint_progress_pct",
        "fingerprint_status",
        "source_inode",
        "source_device_id",
        "source_modified_at",
        "source_mtime_ns",
        "media_type",
        "file_extension",
        "volume_identity",
        "source_path",
    ):
        op.drop_column("gamecut_recordings", col)
