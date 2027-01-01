from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.db.session import create_db_engine
from app.models import CalendarEvent
from app.modules.calendar.models import (
    CALENDAR_EVENT_TYPES,
    CALENDAR_SERVICES,
    CALENDAR_STATUSES,
)
from tests.conftest import make_alembic_config

EXPECTED_GAMECUT_TABLES: set[str] = {
    "gamecut_games",
    "gamecut_storage_volumes",
    "gamecut_recordings",
    "gamecut_media_metadata",
    "gamecut_recording_file_versions",
    "gamecut_recording_fingerprint_tasks",
    "gamecut_projects",
    "gamecut_project_recordings",
    "gamecut_deliverables",
    "gamecut_productions",
    "gamecut_production_jobs",
    "gamecut_production_job_attempts",
    "gamecut_channel_assets",
    "gamecut_analysis_plans",
    "gamecut_transcriptions",
    "gamecut_evidence",
    "gamecut_gameplay_events",
    "gamecut_visual_samplings",
    "gamecut_vision_review_candidates",
    "gamecut_vision_review_revisions",
}

EXPECTED_VISION_REVIEW_TABLES: set[str] = {
    "gamecut_vision_reviews",
    "gamecut_vision_review_recordings",
    "gamecut_vision_review_proposed_edits",
    "gamecut_vision_review_edit_plan_revisions",
}

EXPECTED_CODEACADEMY_TABLES: set[str] = {
    "topics",
    "content_pieces",
    "production_runs",
    "workflow_templates",
    "workflow_stages",
    "workflow_stage_dependencies",
    "workflow_instances",
    "workflow_stage_instances",
    "workflow_stage_instance_dependencies",
    "workflow_activity_events",
}

EXPECTED_ANALYTICS_TABLES: set[str] = {
    "analytics_youtube_channels",
    "analytics_youtube_cache",
    "analytics_youtube_snapshots",
    "analytics_youtube_video_cache",
    "analytics_youtube_video_snapshots",
}

EXPECTED_PIPELINE_TABLES: set[str] = {"pipeline_links"}
EXPECTED_YOUTUBE_UPLOAD_TABLES: set[str] = {"gamecut_youtube_uploads"}
EXPECTED_SETTINGS_TABLES: set[str] = {
    "settings_app_settings",
    "settings_vault_credentials",
    "settings_vault_audit_events",
    "settings_integration_connections",
    "settings_oauth_authorization_flows",
    "settings_ai_providers",
    "settings_ai_task_routes",
    "settings_auth_config",
    "settings_sessions",
}

EXPECTED_LATER_GAMECUT_TABLES: set[str] = {"gamecut_recording_fingerprint_tasks"}
EXPECTED_PRE_CALENDAR_TABLES: set[str] = (
    (EXPECTED_GAMECUT_TABLES - EXPECTED_LATER_GAMECUT_TABLES) | EXPECTED_CODEACADEMY_TABLES
)
ALL_EXPECTED_TABLES: set[str] = (
    EXPECTED_PRE_CALENDAR_TABLES
    | EXPECTED_LATER_GAMECUT_TABLES
    | {"calendar_events"}
    | EXPECTED_VISION_REVIEW_TABLES
    | EXPECTED_ANALYTICS_TABLES
    | EXPECTED_PIPELINE_TABLES
    | EXPECTED_YOUTUBE_UPLOAD_TABLES
    | EXPECTED_SETTINGS_TABLES
)
CURRENT_MIGRATION_HEAD = "0016_recording_fingerprint_tasks"


def _base_event_kwargs(**overrides: object) -> dict[str, object]:
    data: dict[str, object] = {
        "title": "Publish Episode 1",
        "service": "codeacademy",
        "event_type": "publishing",
        "status": "scheduled",
        "start_at": datetime(2026, 12, 28, 14, 0, tzinfo=timezone.utc),
        "all_day": False,
        "timezone": "UTC",
    }
    data.update(overrides)
    return data


def test_calendar_registered_alongside_gamecut_and_codeacademy_models() -> None:
    registered = set(Base.metadata.tables.keys())
    assert "calendar_events" in registered
    assert EXPECTED_GAMECUT_TABLES.issubset(registered)
    assert EXPECTED_VISION_REVIEW_TABLES.issubset(registered)
    assert EXPECTED_CODEACADEMY_TABLES.issubset(registered)
    assert EXPECTED_ANALYTICS_TABLES.issubset(registered)
    assert EXPECTED_PIPELINE_TABLES.issubset(registered)
    assert registered == ALL_EXPECTED_TABLES


def test_alembic_upgrade_downgrade_and_reupgrade(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    engine = create_db_engine(test_settings)
    try:
        tables = set(inspect(engine).get_table_names())
        assert tables == ALL_EXPECTED_TABLES | {"alembic_version"}
        with engine.connect() as conn:
            revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert revision == CURRENT_MIGRATION_HEAD
        # Calendar table must have zero foreign keys to other modules.
        assert inspect(engine).get_foreign_keys("calendar_events") == []
    finally:
        engine.dispose()

    command.downgrade(alembic_cfg, "0004_codeacademy_models")
    engine = create_db_engine(test_settings)
    try:
        tables_after_down = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            down_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert down_revision == "0004_codeacademy_models"
        assert "calendar_events" not in tables_after_down
        assert EXPECTED_VISION_REVIEW_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_ANALYTICS_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_PIPELINE_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_YOUTUBE_UPLOAD_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_SETTINGS_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_LATER_GAMECUT_TABLES.isdisjoint(tables_after_down)
        assert tables_after_down == EXPECTED_PRE_CALENDAR_TABLES | {"alembic_version"}
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        with engine.connect() as conn:
            reup_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert reup_revision == CURRENT_MIGRATION_HEAD
        assert set(inspect(engine).get_table_names()) == ALL_EXPECTED_TABLES | {"alembic_version"}
    finally:
        engine.dispose()


def test_calendar_indexes_exist(migrated_engine: Engine) -> None:
    indexes = inspect(migrated_engine).get_indexes("calendar_events")
    by_cols = {tuple(idx["column_names"]): bool(idx["unique"]) for idx in indexes}
    assert ("start_at",) in by_cols
    assert ("service", "start_at") in by_cols
    assert ("status", "start_at") in by_cols
    assert ("source_type", "source_id") in by_cols
    assert by_cols[("source_type", "source_id", "event_type", "start_at")] is True


def test_required_fields_enforced(db_session_factory: sessionmaker[Session]) -> None:
    with db_session_factory() as db:
        db.add(CalendarEvent(service="gamecut", event_type="deadline", start_at=datetime(2026, 12, 28, tzinfo=timezone.utc)))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        db.add(CalendarEvent(title="No Start", service="gamecut", event_type="deadline"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_all_valid_service_event_type_and_status_values(
    db_session_factory: sessionmaker[Session],
) -> None:
    base_time = datetime(2026, 12, 28, 10, 0, tzinfo=timezone.utc)
    with db_session_factory() as db:
        offset = 0
        for svc in CALENDAR_SERVICES:
            db.add(CalendarEvent(**_base_event_kwargs(service=svc, start_at=base_time + timedelta(hours=offset))))
            offset += 1
        for evt_type in CALENDAR_EVENT_TYPES:
            db.add(CalendarEvent(**_base_event_kwargs(event_type=evt_type, start_at=base_time + timedelta(hours=offset))))
            offset += 1
        for st in CALENDAR_STATUSES:
            db.add(CalendarEvent(**_base_event_kwargs(status=st, start_at=base_time + timedelta(hours=offset))))
            offset += 1
        db.commit()
        count = len(db.execute(select(CalendarEvent)).scalars().all())
        assert count == len(CALENDAR_SERVICES) + len(CALENDAR_EVENT_TYPES) + len(CALENDAR_STATUSES)


@pytest.mark.parametrize(
    "column,invalid_value",
    [
        ("service", "youtube"),
        ("event_type", "party"),
        ("status", "pending"),
    ],
)
def test_invalid_enum_values_rejected_by_db_check_constraints(
    migrated_engine: Engine,
    column: str,
    invalid_value: str,
) -> None:
    row = {
        "title": "Bad Enum",
        "service": "developerhub",
        "event_type": "other",
        "status": "scheduled",
        "start_at": "2026-12-28 10:00:00",
        "all_day": 0,
        "timezone": "UTC",
        "created_at": "2026-12-28 09:00:00",
        "updated_at": "2026-12-28 09:00:00",
    }
    row[column] = invalid_value
    cols = ", ".join(row.keys())
    params = ", ".join(f":{k}" for k in row.keys())
    with migrated_engine.begin() as conn:
        with pytest.raises(IntegrityError):
            conn.execute(text(f"INSERT INTO calendar_events ({cols}) VALUES ({params})"), row)


def test_empty_title_rejected_by_orm_and_db(
    migrated_engine: Engine,
    db_session_factory: sessionmaker[Session],
) -> None:
    with pytest.raises(ValueError, match="title cannot be empty"):
        CalendarEvent(**_base_event_kwargs(title="   "))

    with migrated_engine.begin() as conn:
        with pytest.raises(IntegrityError):
            conn.execute(
                text(
                    "INSERT INTO calendar_events "
                    "(title, service, event_type, status, start_at, all_day, timezone, created_at, updated_at) "
                    "VALUES ('   ', 'developerhub', 'other', 'scheduled', '2026-12-28 10:00:00', 0, 'UTC', "
                    "'2026-12-28 09:00:00', '2026-12-28 09:00:00')"
                )
            )


def test_valid_and_invalid_start_end_window(
    migrated_engine: Engine,
    db_session_factory: sessionmaker[Session],
) -> None:
    start = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)
    end = datetime(2026, 12, 28, 13, 30, tzinfo=timezone.utc)

    with db_session_factory() as db:
        ev = CalendarEvent(**_base_event_kwargs(start_at=start, end_at=end))
        db.add(ev)
        db.commit()
        assert ev.end_at is not None and ev.start_at is not None

        bad = CalendarEvent(**_base_event_kwargs(start_at=start, end_at=start - timedelta(minutes=1)))
        db.add(bad)
        with pytest.raises(ValueError, match="end_at cannot be earlier than start_at"):
            db.flush()
        db.rollback()

    # DB CHECK also rejects end_at < start_at on raw SQL writes.
    with migrated_engine.begin() as conn:
        with pytest.raises(IntegrityError):
            conn.execute(
                text(
                    "INSERT INTO calendar_events "
                    "(title, service, event_type, status, start_at, end_at, all_day, timezone, created_at, updated_at) "
                    "VALUES ('Bad Window', 'developerhub', 'meeting', 'scheduled', "
                    "'2026-12-28 12:00:00', '2026-12-28 11:00:00', 0, 'UTC', "
                    "'2026-12-28 09:00:00', '2026-12-28 09:00:00')"
                )
            )


def test_all_day_event_and_boolean_validation(db_session_factory: sessionmaker[Session]) -> None:
    with pytest.raises(ValueError, match="all_day must be a boolean"):
        CalendarEvent(**_base_event_kwargs(all_day="yes"))  # type: ignore[arg-type]

    with db_session_factory() as db:
        ev = CalendarEvent(
            **_base_event_kwargs(
                title="Channel Launch Day",
                all_day=True,
                timezone="America/New_York",
                metadata_json={"campaign": "q1"},
            )
        )
        db.add(ev)
        db.commit()
        reloaded = db.execute(select(CalendarEvent).where(CalendarEvent.id == ev.id)).scalar_one()
        assert reloaded.all_day is True
        assert reloaded.timezone == "America/New_York"
        assert reloaded.metadata_json == {"campaign": "q1"}


def test_timezone_validation() -> None:
    ev = CalendarEvent(**_base_event_kwargs(timezone="Europe/London"))
    assert ev.timezone == "Europe/London"

    for bad_tz in ("", "   ", "Mars/Olympus_Mons", " UTC", "UTC "):
        with pytest.raises(ValueError, match="timezone"):
            CalendarEvent(**_base_event_kwargs(timezone=bad_tz))


def test_source_references_partial_uniqueness_and_multiple_events_per_source(
    db_session_factory: sessionmaker[Session],
) -> None:
    t1 = datetime(2026, 12, 28, 10, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)

    with db_session_factory() as db:
        # Unlinked manual events (source_type/id NULL) may share event_type & start_at freely.
        m1 = CalendarEvent(**_base_event_kwargs(title="Manual 1", start_at=t1))
        m2 = CalendarEvent(**_base_event_kwargs(title="Manual 2", start_at=t1))
        # Same source with different event_types -> allowed.
        s_prod = CalendarEvent(
            **_base_event_kwargs(
                title="Render Session",
                service="gamecut",
                event_type="production",
                start_at=t1,
                source_type="gamecut_production",
                source_id="123",
            )
        )
        s_pub = CalendarEvent(
            **_base_event_kwargs(
                title="Publish Video",
                service="gamecut",
                event_type="publishing",
                start_at=t1,
                source_type="gamecut_production",
                source_id="123",
            )
        )
        # Same source and event_type at a different start_at -> allowed.
        s_prod_rescheduled = CalendarEvent(
            **_base_event_kwargs(
                title="Render Session Part 2",
                service="gamecut",
                event_type="production",
                start_at=t2,
                source_type="gamecut_production",
                source_id="123",
            )
        )
        db.add_all([m1, m2, s_prod, s_pub, s_prod_rescheduled])
        db.commit()

        # Duplicate (source_type, source_id, event_type, start_at) -> rejected.
        dup = CalendarEvent(
            **_base_event_kwargs(
                title="Duplicate Sync",
                service="gamecut",
                event_type="production",
                start_at=t1,
                source_type="gamecut_production",
                source_id="123",
            )
        )
        db.add(dup)
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Half-specified source pair (source_type without source_id) -> rejected.
        db.add(CalendarEvent(**_base_event_kwargs(source_type="gamecut_production", source_id=None)))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()
