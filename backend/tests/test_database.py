from __future__ import annotations

from pathlib import Path

from alembic import command
from sqlalchemy import Engine, inspect, text

from app.core.config import Settings
from app.db.base import Base as DbBase
from app.models import Base as RegistryBase
from tests.conftest import make_alembic_config


def test_single_shared_declarative_base() -> None:
    assert RegistryBase is DbBase


def test_sqlite_pragmas_enabled(migrated_engine: Engine) -> None:
    with migrated_engine.connect() as conn:
        foreign_keys = conn.execute(text("PRAGMA foreign_keys")).scalar()
        journal_mode = str(conn.execute(text("PRAGMA journal_mode")).scalar() or "").lower()
        busy_timeout = int(conn.execute(text("PRAGMA busy_timeout")).scalar() or 0)

    assert bool(foreign_keys) is True
    assert journal_mode == "wal"
    assert busy_timeout >= 5000


def test_alembic_upgrade_downgrade_roundtrip(test_settings: Settings, test_db_path: Path) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    command.downgrade(alembic_cfg, "base")
    command.upgrade(alembic_cfg, "head")

    from app.db.session import create_db_engine

    engine = create_db_engine(test_settings)
    try:
        table_names = set(inspect(engine).get_table_names())
        assert "alembic_version" in table_names
    finally:
        engine.dispose()
