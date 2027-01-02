from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import BACKEND_DIR, Settings
from app.db.session import create_db_engine, create_session_factory, get_db
from app.main import create_app


def make_alembic_config(database_url: str) -> Config:
    """Build an Alembic Config targeting an isolated test database URL."""
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return cfg


def get_alembic_head_revision(alembic_cfg: Config) -> str:
    """Return the sole Alembic head revision, failing if migrations have branched."""
    script = ScriptDirectory.from_config(alembic_cfg)
    heads = script.get_heads()
    assert len(heads) == 1, f"Expected a single Alembic head revision, found {len(heads)}: {heads}"
    return heads[0]


@pytest.fixture()
def test_db_path(tmp_path: Path) -> Path:
    return tmp_path / "developerhub_test.db"


@pytest.fixture()
def test_media_root(tmp_path: Path) -> Path:
    root = tmp_path / "media"
    root.mkdir(parents=True, exist_ok=True)
    return root


@pytest.fixture()
def test_vision_review_dir(tmp_path: Path) -> Path:
    vr_dir = tmp_path / "vision_review"
    vr_dir.mkdir(parents=True, exist_ok=True)
    return vr_dir


@pytest.fixture()
def test_settings(
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> Settings:
    return Settings(
        app_env="test",
        database_url=f"sqlite:///{test_db_path.as_posix()}",
        sqlite_busy_timeout_ms=5000,
        sqlite_wal_enabled=True,
        cors_origins="http://localhost:5173,http://localhost:3000",
        vision_review_data_dir=test_vision_review_dir.as_posix(),
        vision_review_media_roots=test_media_root.as_posix(),
        media_stream_chunk_size=65536,
        gamecut_worker_enabled=False,
    )


@pytest.fixture()
def migrated_engine(test_settings: Settings) -> Generator[Engine, None, None]:
    """Migrate a fresh SQLite database strictly via Alembic (never create_all)."""
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    db_engine = create_db_engine(test_settings)
    try:
        yield db_engine
    finally:
        db_engine.dispose()


@pytest.fixture()
def db_session_factory(migrated_engine: Engine) -> sessionmaker[Session]:
    return create_session_factory(migrated_engine)


@pytest.fixture()
def db_session(db_session_factory: sessionmaker[Session]) -> Generator[Session, None, None]:
    """Yield a SQLAlchemy session bound to the isolated Alembic-migrated database."""
    session = db_session_factory()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> Generator[TestClient, None, None]:
    """Yield a FastAPI TestClient wired to the isolated Alembic-migrated database."""
    application = create_app(test_settings)

    def _override_get_db() -> Generator[Session, None, None]:
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    application.dependency_overrides[get_db] = _override_get_db
    with TestClient(application) as test_client:
        yield test_client
    application.dependency_overrides.clear()
