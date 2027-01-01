from __future__ import annotations

from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.db.session import create_db_engine
from app.models import PipelineLink
from app.modules.pipeline.models import PIPELINE_LINK_ROLES
from tests.conftest import make_alembic_config

EXPECTED_PIPELINE_TABLES: set[str] = {"pipeline_links"}
PREVIOUS_MIGRATION_HEAD = "0007_youtube_analytics"
CURRENT_MIGRATION_HEAD = "0016_recording_fingerprint_tasks"


def test_pipeline_link_registered_on_shared_base_without_cross_module_fks(
    migrated_engine: Engine,
) -> None:
    registered = set(Base.metadata.tables.keys())
    assert EXPECTED_PIPELINE_TABLES.issubset(registered)

    inspector = inspect(migrated_engine)
    assert "pipeline_links" in set(inspector.get_table_names())
    # Must use ordinary integer references — zero cross-module foreign keys.
    assert inspector.get_foreign_keys("pipeline_links") == []


def test_pipeline_link_indexes_exist(migrated_engine: Engine) -> None:
    indexes = inspect(migrated_engine).get_indexes("pipeline_links")
    by_cols = {tuple(idx["column_names"]): bool(idx["unique"]) for idx in indexes}

    assert ("content_piece_id",) in by_cols
    assert ("gamecut_project_id",) in by_cols
    assert ("gamecut_deliverable_id",) in by_cols
    assert ("gamecut_production_id",) in by_cols
    assert ("vision_review_id",) in by_cols
    assert ("role",) in by_cols

    unique_by_name = {idx["name"]: (tuple(idx["column_names"]), bool(idx["unique"])) for idx in indexes}
    assert unique_by_name["uq_pipeline_links_run_primary"] == (("production_run_id",), True)
    assert unique_by_name["uq_pipeline_links_run_deliverable"] == (
        ("production_run_id", "gamecut_deliverable_id"),
        True,
    )


def test_pipeline_link_requires_content_piece_id(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as session:
        session.add(PipelineLink(role="primary"))
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()

    with db_session_factory() as session:
        with pytest.raises(IntegrityError):
            session.execute(
                text(
                    "INSERT INTO pipeline_links (content_piece_id, role, created_at, updated_at) "
                    "VALUES (0, 'primary', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
            session.commit()
        session.rollback()


def test_pipeline_link_allows_optional_references_and_rejects_non_positive(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as session:
        link = PipelineLink(content_piece_id=42)
        session.add(link)
        session.commit()
        session.refresh(link)

        assert link.id >= 1
        assert link.content_piece_id == 42
        assert link.production_run_id is None
        assert link.gamecut_project_id is None
        assert link.gamecut_deliverable_id is None
        assert link.gamecut_production_id is None
        assert link.vision_review_id is None
        assert link.role == "primary"
        assert link.created_at is not None
        assert link.updated_at is not None

    for column in (
        "production_run_id",
        "gamecut_project_id",
        "gamecut_deliverable_id",
        "gamecut_production_id",
        "vision_review_id",
    ):
        with db_session_factory() as session:
            with pytest.raises(IntegrityError):
                session.execute(
                    text(
                        f"INSERT INTO pipeline_links (content_piece_id, {column}, role, created_at, updated_at) "
                        "VALUES (1, 0, 'primary', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                    )
                )
                session.commit()
            session.rollback()


def test_pipeline_link_role_validation_orm_and_db(
    db_session_factory: sessionmaker[Session],
) -> None:
    assert PIPELINE_LINK_ROLES == ("primary", "derived_short", "teaser")

    with pytest.raises(ValueError, match="Invalid pipeline link role"):
        PipelineLink(content_piece_id=1, role="invalid_role")

    with db_session_factory() as session:
        with pytest.raises(IntegrityError):
            session.execute(
                text(
                    "INSERT INTO pipeline_links (content_piece_id, role, created_at, updated_at) "
                    "VALUES (1, 'invalid_role', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                )
            )
            session.commit()
        session.rollback()


def test_pipeline_link_prevents_duplicate_primary_and_duplicate_deliverable(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as session:
        session.add(
            PipelineLink(
                content_piece_id=10,
                production_run_id=100,
                gamecut_project_id=500,
                gamecut_deliverable_id=700,
                role="primary",
            )
        )
        session.commit()

    # Duplicate primary link for the same production run must fail.
    with db_session_factory() as session:
        session.add(
            PipelineLink(
                content_piece_id=10,
                production_run_id=100,
                gamecut_project_id=500,
                gamecut_deliverable_id=701,
                role="primary",
            )
        )
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()

    # Duplicate deliverable linked to the same production run must fail even with another role.
    with db_session_factory() as session:
        session.add(
            PipelineLink(
                content_piece_id=10,
                production_run_id=100,
                gamecut_project_id=500,
                gamecut_deliverable_id=700,
                role="teaser",
            )
        )
        with pytest.raises(IntegrityError):
            session.commit()
        session.rollback()


def test_pipeline_link_supports_multiple_deliverables_and_runs(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as session:
        session.add_all(
            [
                PipelineLink(
                    content_piece_id=10,
                    production_run_id=100,
                    gamecut_project_id=500,
                    gamecut_deliverable_id=700,
                    gamecut_production_id=900,
                    vision_review_id=300,
                    role="primary",
                ),
                PipelineLink(
                    content_piece_id=10,
                    production_run_id=100,
                    gamecut_project_id=500,
                    gamecut_deliverable_id=701,
                    role="derived_short",
                ),
                PipelineLink(
                    content_piece_id=10,
                    production_run_id=100,
                    gamecut_project_id=500,
                    gamecut_deliverable_id=702,
                    role="derived_short",
                ),
                PipelineLink(
                    content_piece_id=10,
                    production_run_id=100,
                    gamecut_project_id=500,
                    gamecut_deliverable_id=703,
                    role="teaser",
                ),
                # A second production run for the same content piece may have its own primary link.
                PipelineLink(
                    content_piece_id=10,
                    production_run_id=101,
                    gamecut_project_id=500,
                    gamecut_deliverable_id=700,
                    role="primary",
                ),
            ]
        )
        session.commit()

        run_100_links = list(
            session.execute(
                select(PipelineLink)
                .where(PipelineLink.production_run_id == 100)
                .order_by(PipelineLink.gamecut_deliverable_id.asc())
            )
            .scalars()
            .all()
        )
        assert [(l.gamecut_deliverable_id, l.role) for l in run_100_links] == [
            (700, "primary"),
            (701, "derived_short"),
            (702, "derived_short"),
            (703, "teaser"),
        ]


def test_alembic_upgrade_downgrade_and_reupgrade_pipeline_links(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    engine = create_db_engine(test_settings)
    try:
        tables_at_head = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert revision == CURRENT_MIGRATION_HEAD
        assert "pipeline_links" in tables_at_head
    finally:
        engine.dispose()

    command.downgrade(alembic_cfg, PREVIOUS_MIGRATION_HEAD)
    engine = create_db_engine(test_settings)
    try:
        tables_after_down = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            down_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert down_revision == PREVIOUS_MIGRATION_HEAD
        assert "pipeline_links" not in tables_after_down
        assert "gamecut_youtube_uploads" not in tables_after_down
        assert "gamecut_recording_fingerprint_tasks" not in tables_after_down
        # Existing tables must remain intact after downgrading past 0008, 0009, 0010, 0011, and 0016.
        assert tables_after_down == tables_at_head - {
            "pipeline_links",
            "gamecut_youtube_uploads",
            "analytics_youtube_video_cache",
            "analytics_youtube_video_snapshots",
            "settings_app_settings",
            "settings_vault_credentials",
            "settings_vault_audit_events",
            "settings_integration_connections",
            "settings_oauth_authorization_flows",
            "settings_ai_providers",
            "settings_ai_task_routes",
            "settings_auth_config",
            "settings_sessions",
            "gamecut_recording_fingerprint_tasks",
        }
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        tables_after_reup = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            reup_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert reup_revision == CURRENT_MIGRATION_HEAD
        assert tables_after_reup == tables_at_head
    finally:
        engine.dispose()
