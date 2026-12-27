from __future__ import annotations

from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings


def _ensure_sqlite_parent_dir(database_url: str) -> bool:
    """Create the parent directory for file-based SQLite databases and return True if file-based."""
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


def configure_sqlite_pragmas(
    dbapi_connection: Any,
    *,
    busy_timeout_ms: int,
    wal_enabled: bool,
    is_file_db: bool,
) -> None:
    """Apply SQLite integrity and concurrency PRAGMAs to a DBAPI connection."""
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
        if wal_enabled and is_file_db:
            cursor.execute("PRAGMA journal_mode = WAL")
            cursor.execute("PRAGMA synchronous = NORMAL")
    finally:
        cursor.close()


def create_db_engine(settings: Settings | None = None) -> Engine:
    """Create a configured SQLAlchemy engine for the single DeveloperHub SQLite database."""
    cfg = settings or get_settings()
    database_url = cfg.effective_database_url
    is_sqlite = make_url(database_url).drivername.startswith("sqlite")
    is_file_db = _ensure_sqlite_parent_dir(database_url) if is_sqlite else False

    connect_args: dict[str, Any] = {}
    if is_sqlite:
        connect_args = {
            "check_same_thread": False,
            "timeout": cfg.sqlite_busy_timeout_ms / 1000.0,
        }

    db_engine = create_engine(
        database_url,
        connect_args=connect_args,
        future=True,
        pool_pre_ping=True,
    )

    if is_sqlite:

        @event.listens_for(db_engine, "connect")
        def _on_connect(dbapi_connection: Any, _connection_record: Any) -> None:
            configure_sqlite_pragmas(
                dbapi_connection,
                busy_timeout_ms=cfg.sqlite_busy_timeout_ms,
                wal_enabled=cfg.sqlite_wal_enabled,
                is_file_db=is_file_db,
            )

    return db_engine


def create_session_factory(bind_engine: Engine) -> sessionmaker[Session]:
    """Create the SQLAlchemy 2.x session factory bound to the given engine."""
    return sessionmaker(
        bind=bind_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )


# Default process-wide engine and session factory.
# Schema creation is strictly managed by Alembic migrations (never Base.metadata.create_all()).
engine: Engine = create_db_engine()
SessionLocal: sessionmaker[Session] = create_session_factory(engine)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_health(db: Session) -> dict[str, Any]:
    """Execute a lightweight connectivity and SQLite pragma check."""
    db.execute(text("SELECT 1"))
    if db.bind is not None and db.bind.dialect.name == "sqlite":
        foreign_keys = bool(db.execute(text("PRAGMA foreign_keys")).scalar())
        journal_mode = str(db.execute(text("PRAGMA journal_mode")).scalar() or "").lower()
        busy_timeout_ms = int(db.execute(text("PRAGMA busy_timeout")).scalar() or 0)
        return {
            "status": "ok",
            "dialect": "sqlite",
            "foreign_keys": foreign_keys,
            "journal_mode": journal_mode,
            "busy_timeout_ms": busy_timeout_ms,
        }
    return {"status": "ok", "dialect": db.bind.dialect.name if db.bind else "unknown"}
