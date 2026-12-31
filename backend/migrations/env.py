from __future__ import annotations

from logging.config import fileConfig
from pathlib import Path
from typing import Any

from alembic import context
from sqlalchemy import engine_from_config, event, pool
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.db.session import configure_sqlite_pragmas
from app.models import Base

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Single unified metadata shared across all DeveloperHub modules.
target_metadata = Base.metadata


def _get_database_url() -> str:
    configured = (config.get_main_option("sqlalchemy.url") or "").strip()
    if configured:
        return configured
    return get_settings().effective_database_url


def _prepare_sqlite_path(database_url: str) -> bool:
    """Ensure parent directory exists for file-based SQLite databases."""
    url = make_url(database_url)
    if not url.drivername.startswith("sqlite"):
        return False
    db_name = url.database
    if not db_name or db_name == ":memory:" or db_name.startswith("file::memory:"):
        return False
    db_path = Path(db_name)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return True


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode without creating a live DBAPI connection."""
    url = _get_database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=True,
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode against the configured database."""
    settings = get_settings()
    database_url = _get_database_url()
    is_sqlite = make_url(database_url).drivername.startswith("sqlite")
    is_file_db = _prepare_sqlite_path(database_url) if is_sqlite else False

    section = config.get_section(config.config_ini_section, {})
    section["sqlalchemy.url"] = database_url

    connectable = engine_from_config(
        section,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        future=True,
    )

    if is_sqlite:

        @event.listens_for(connectable, "connect")
        def _on_connect(dbapi_connection: Any, _connection_record: Any) -> None:
            configure_sqlite_pragmas(
                dbapi_connection,
                busy_timeout_ms=settings.sqlite_busy_timeout_ms,
                wal_enabled=settings.sqlite_wal_enabled,
                is_file_db=is_file_db,
            )
            # Disable FK checks during Alembic migrations so SQLite batch table rebuilds
            # do not trigger ON DELETE CASCADE on child tables.
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys = OFF")
            finally:
                cursor.close()

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            render_as_batch=True,
            compare_type=True,
        )

        with context.begin_transaction():
            context.run_migrations()

        if is_sqlite:
            fk_violations = connection.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
            if fk_violations:
                raise RuntimeError(
                    f"SQLite foreign_key_check failed after migration: {fk_violations}"
                )

    connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
