"""Add nullable completed_at and on_hold status to gamecut_projects.

Revision ID: 0013_project_completed_at_and_on_hold
Revises: 0012_game_catalogue_images
Create Date: 2026-12-30 11:00:00.000000

"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0013_project_completed_at_and_on_hold"
down_revision: str | Sequence[str] | None = "0012_game_catalogue_images"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_STATUS_CHECK = "status IN ('draft', 'active', 'in_review', 'completed', 'archived')"
_NEW_STATUS_CHECK = "status IN ('draft', 'active', 'on_hold', 'in_review', 'completed', 'archived')"

_BASE_COLUMNS = (
    "id, game_id, name, slug, description, creative_direction, "
    "editing_preferences, status, target_publish_at, created_at, updated_at"
)


def _rebuild_sqlite_projects_table(
    *,
    include_completed_at: bool,
    status_check: str,
) -> None:
    """Rebuild gamecut_projects explicitly on SQLite to avoid lossy CHECK reflection."""
    completed_col_sql = "\n            completed_at DATETIME," if include_completed_at else ""
    op.execute("DROP TABLE IF EXISTS _gamecut_projects_new")
    op.execute(
        f"""
        CREATE TABLE _gamecut_projects_new (
            id INTEGER NOT NULL,
            game_id INTEGER,
            name VARCHAR(200) NOT NULL,
            slug VARCHAR(200),
            description TEXT,
            creative_direction TEXT,
            editing_preferences TEXT,
            status VARCHAR(32) NOT NULL,
            target_publish_at DATETIME,{completed_col_sql}
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            CONSTRAINT pk_gamecut_projects PRIMARY KEY (id),
            CONSTRAINT ck_gamecut_projects_status_valid CHECK ({status_check}),
            CONSTRAINT fk_gamecut_projects_game_id_gamecut_games
                FOREIGN KEY(game_id) REFERENCES gamecut_games (id) ON DELETE SET NULL,
            CONSTRAINT uq_gamecut_projects_slug UNIQUE (slug)
        )
        """
    )
    op.execute(
        f"""
        INSERT INTO _gamecut_projects_new ({_BASE_COLUMNS})
        SELECT {_BASE_COLUMNS}
        FROM gamecut_projects
        """
    )
    op.execute("DROP TABLE gamecut_projects")
    op.execute("ALTER TABLE _gamecut_projects_new RENAME TO gamecut_projects")
    op.create_index("ix_gamecut_projects_game_id", "gamecut_projects", ["game_id"], unique=False)
    op.create_index("ix_gamecut_projects_name", "gamecut_projects", ["name"], unique=False)
    op.create_index("ix_gamecut_projects_status", "gamecut_projects", ["status"], unique=False)
    if include_completed_at:
        op.create_index(
            "ix_gamecut_projects_completed_at",
            "gamecut_projects",
            ["completed_at"],
            unique=False,
        )


def upgrade() -> None:
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_projects_table(
            include_completed_at=True,
            status_check=_NEW_STATUS_CHECK,
        )
        return

    op.add_column(
        "gamecut_projects",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_gamecut_projects_completed_at",
        "gamecut_projects",
        ["completed_at"],
        unique=False,
    )
    op.drop_constraint(
        "ck_gamecut_projects_status_valid",
        "gamecut_projects",
        type_="check",
    )
    op.create_check_constraint(
        "ck_gamecut_projects_status_valid",
        "gamecut_projects",
        _NEW_STATUS_CHECK,
    )


def _assert_no_on_hold_projects() -> None:
    """Abort downgrade if any project uses status='on_hold' so no data is altered or lost."""
    bind = op.get_bind()
    on_hold_count = int(
        bind.execute(
            sa.text("SELECT COUNT(*) FROM gamecut_projects WHERE status = :status"),
            {"status": "on_hold"},
        ).scalar_one()
    )
    if on_hold_count > 0:
        noun = "project has" if on_hold_count == 1 else "projects have"
        raise RuntimeError(
            f"Cannot downgrade migration {revision}: {on_hold_count} {noun} status='on_hold', "
            "which is not supported by revision 0012_game_catalogue_images. "
            "Change those projects to a status supported by 0012 ('draft', 'active', "
            "'in_review', or 'completed') and re-run the downgrade."
        )


def downgrade() -> None:
    _assert_no_on_hold_projects()
    dialect = op.get_bind().dialect.name
    if dialect == "sqlite":
        _rebuild_sqlite_projects_table(
            include_completed_at=False,
            status_check=_OLD_STATUS_CHECK,
        )
        return

    op.drop_constraint(
        "ck_gamecut_projects_status_valid",
        "gamecut_projects",
        type_="check",
    )
    op.create_check_constraint(
        "ck_gamecut_projects_status_valid",
        "gamecut_projects",
        _OLD_STATUS_CHECK,
    )
    op.drop_index("ix_gamecut_projects_completed_at", table_name="gamecut_projects")
    op.drop_column("gamecut_projects", "completed_at")
