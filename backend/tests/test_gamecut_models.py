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
from app.models import (
    AnalysisPlan,
    ChannelAsset,
    Deliverable,
    Evidence,
    Game,
    GameplayEvent,
    MediaMetadata,
    Production,
    ProductionJob,
    ProductionJobAttempt,
    Project,
    ProjectRecording,
    Recording,
    RecordingFileVersion,
    StorageVolume,
    Transcription,
    VisualSampling,
)
from tests.conftest import get_alembic_head_revision, make_alembic_config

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
    "gamecut_vision_reviews",
    "gamecut_vision_review_recordings",
    "gamecut_vision_review_proposed_edits",
    "gamecut_vision_review_edit_plan_revisions",
    "gamecut_youtube_uploads",
}

EXPECTED_OTHER_MODULE_TABLES: set[str] = {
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
    "calendar_events",
    "analytics_youtube_channels",
    "analytics_youtube_cache",
    "analytics_youtube_snapshots",
    "analytics_youtube_video_cache",
    "analytics_youtube_video_snapshots",
    "pipeline_links",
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

def test_all_gamecut_tables_registered_on_shared_base() -> None:
    registered_tables = set(Base.metadata.tables.keys())
    assert EXPECTED_GAMECUT_TABLES.issubset(registered_tables)


def test_alembic_upgrades_fresh_db_with_all_gamecut_tables(
    test_settings: Settings,
    migrated_engine: Engine,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    expected_head = get_alembic_head_revision(alembic_cfg)
    inspector = inspect(migrated_engine)
    db_tables = set(inspector.get_table_names())
    assert EXPECTED_GAMECUT_TABLES.issubset(db_tables)
    assert db_tables == set(Base.metadata.tables.keys()) | {"alembic_version"}

    with migrated_engine.connect() as conn:
        revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    assert revision == expected_head


def test_alembic_downgrade_to_phase1_and_reupgrade(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    expected_head = get_alembic_head_revision(alembic_cfg)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    command.downgrade(alembic_cfg, "0001_initial_schema")
    engine = create_db_engine(test_settings)
    try:
        with engine.connect() as conn:
            down_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert down_revision == "0001_initial_schema"
        assert set(inspect(engine).get_table_names()) == {"alembic_version"}
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        with engine.connect() as conn:
            reup_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert reup_revision == expected_head
        assert set(inspect(engine).get_table_names()) == set(Base.metadata.tables.keys()) | {"alembic_version"}
    finally:
        engine.dispose()


def test_foreign_keys_resolve_and_enforcement_is_enabled(migrated_engine: Engine) -> None:
    with migrated_engine.connect() as conn:
        fk_enabled = conn.execute(text("PRAGMA foreign_keys")).scalar()
    assert bool(fk_enabled) is True

    inspector = inspect(migrated_engine)
    existing_tables = set(inspector.get_table_names())
    for table_name in EXPECTED_GAMECUT_TABLES:
        for fk in inspector.get_foreign_keys(table_name):
            referred_table = fk["referred_table"]
            assert referred_table in existing_tables, (
                f"{table_name} references missing table {referred_table}"
            )
            referred_cols = {col["name"] for col in inspector.get_columns(referred_table)}
            for col in fk["referred_columns"]:
                assert col in referred_cols, (
                    f"{table_name} references missing column {referred_table}.{col}"
                )


def test_invalid_foreign_key_is_rejected_by_sqlite(db_session_factory: sessionmaker[Session]) -> None:
    with db_session_factory() as db:
        db.add(
            Deliverable(
                project_id=999999,
                title="Orphan deliverable",
                deliverable_type="short",
                aspect_ratio="9:16",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_project_recording_many_to_many_and_unique_constraint(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        game = Game(slug="elden-ring", title="Elden Ring", platform="PC")
        volume = StorageVolume(
            name="Primary SSD",
            volume_key="primary-ssd",
            mount_path="/Volumes/Captures",
            volume_type="local",
            is_default=True,
        )
        db.add_all([game, volume])
        db.flush()

        rec_a = Recording(
            game_id=game.id,
            storage_volume_id=volume.id,
            filename="boss_fight_1.mkv",
            relative_path="elden_ring/boss_fight_1.mkv",
            duration_seconds=600.0,
        )
        rec_b = Recording(
            game_id=game.id,
            storage_volume_id=volume.id,
            filename="boss_fight_2.mkv",
            relative_path="elden_ring/boss_fight_2.mkv",
            duration_seconds=420.0,
        )
        project = Project(
            game_id=game.id,
            name="Boss Run Highlight",
            status="active",
        )
        db.add_all([rec_a, rec_b, project])
        db.flush()

        db.add_all(
            [
                ProjectRecording(project_id=project.id, recording_id=rec_a.id, sort_order=0, role="primary"),
                ProjectRecording(project_id=project.id, recording_id=rec_b.id, sort_order=1, role="supplemental"),
            ]
        )
        db.commit()

        reloaded_project = db.execute(select(Project).where(Project.id == project.id)).scalar_one()
        assert [r.filename for r in reloaded_project.recordings] == [
            "boss_fight_1.mkv",
            "boss_fight_2.mkv",
        ]
        assert len(reloaded_project.recording_links) == 2

        db.add(ProjectRecording(project_id=project.id, recording_id=rec_a.id, sort_order=2))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_project_supports_multiple_deliverables_without_unique_constraint(
    migrated_engine: Engine,
    db_session_factory: sessionmaker[Session],
) -> None:
    inspector = inspect(migrated_engine)
    for uq in inspector.get_unique_constraints("gamecut_deliverables"):
        assert uq["column_names"] != ["project_id"]
    for idx in inspector.get_indexes("gamecut_deliverables"):
        if idx["unique"]:
            assert idx["column_names"] != ["project_id"]

    with db_session_factory() as db:
        project = Project(name="Multi-Deliverable Project", status="in_review")
        db.add(project)
        db.flush()

        full_video = Deliverable(
            project_id=project.id,
            title="Full Boss Guide",
            deliverable_type="full_video",
            aspect_ratio="16:9",
            target_duration_seconds=900,
            sort_order=0,
        )
        short_one = Deliverable(
            project_id=project.id,
            title="Clutch Parry Short",
            deliverable_type="short",
            aspect_ratio="9:16",
            target_duration_seconds=45,
            sort_order=1,
        )
        short_two = Deliverable(
            project_id=project.id,
            title="Phase 2 Fail Short",
            deliverable_type="short",
            aspect_ratio="9:16",
            target_duration_seconds=35,
            sort_order=2,
        )
        db.add_all([full_video, short_one, short_two])
        db.commit()

        reloaded = db.execute(select(Project).where(Project.id == project.id)).scalar_one()
        assert len(reloaded.deliverables) == 3
        assert [d.deliverable_type for d in reloaded.deliverables] == [
            "full_video",
            "short",
            "short",
        ]

        # Deleting parent project cascades to all deliverables.
        db.delete(reloaded)
        db.commit()
        remaining = db.execute(select(Deliverable).where(Deliverable.project_id == project.id)).scalars().all()
        assert remaining == []


@pytest.mark.parametrize(
    "kwargs",
    [
        {"deliverable_type": "invalid_type", "aspect_ratio": "16:9"},
        {"deliverable_type": "short", "aspect_ratio": "21:9"},
        {"deliverable_type": "short", "aspect_ratio": "9:16", "lifecycle": "unknown_state"},
        {"deliverable_type": "short", "aspect_ratio": "9:16", "target_duration_seconds": 0},
    ],
)
def test_deliverable_check_constraints(
    db_session_factory: sessionmaker[Session],
    kwargs: dict[str, object],
) -> None:
    with db_session_factory() as db:
        project = Project(name="Constraint Check Project")
        db.add(project)
        db.flush()

        db.add(Deliverable(project_id=project.id, title="Bad Deliverable", **kwargs))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_production_job_attempt_relationships_and_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        project = Project(name="Render Pipeline Project", status="active")
        db.add(project)
        db.flush()

        deliverable = Deliverable(
            project_id=project.id,
            title="Main Edit",
            deliverable_type="full_video",
            aspect_ratio="16:9",
        )
        db.add(deliverable)
        db.flush()

        production = Production(
            project_id=project.id,
            deliverable_id=deliverable.id,
            run_number=1,
            name="Initial Render",
            status="running",
            progress_pct=50,
        )
        db.add(production)
        db.flush()

        job = ProductionJob(
            production_id=production.id,
            job_key="render-main-video",
            job_type="render",
            status="running",
            sort_order=0,
            max_attempts=3,
        )
        db.add(job)
        db.flush()

        attempt_1 = ProductionJobAttempt(
            production_job_id=job.id,
            attempt_number=1,
            status="failed",
            exit_code=1,
            error_message="ffmpeg exited early",
        )
        attempt_2 = ProductionJobAttempt(
            production_job_id=job.id,
            attempt_number=2,
            status="succeeded",
            exit_code=0,
            duration_ms=12500,
        )
        db.add_all([attempt_1, attempt_2])
        db.commit()

        reloaded_prod = db.execute(select(Production).where(Production.id == production.id)).scalar_one()
        assert reloaded_prod.deliverable is not None
        assert reloaded_prod.deliverable.id == deliverable.id
        assert len(reloaded_prod.jobs) == 1
        assert [a.attempt_number for a in reloaded_prod.jobs[0].attempts] == [1, 2]

        # Duplicate attempt_number on same job violates unique constraint.
        db.add(ProductionJobAttempt(production_job_id=job.id, attempt_number=1, status="failed"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Cascade delete from production removes jobs and attempts.
        prod_to_delete = db.execute(select(Production).where(Production.id == production.id)).scalar_one()
        db.delete(prod_to_delete)
        db.commit()
        assert db.execute(select(ProductionJob)).scalars().all() == []
        assert db.execute(select(ProductionJobAttempt)).scalars().all() == []


def test_catalog_assets_and_analysis_models_roundtrip(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        game = Game(slug="hollow-knight", title="Hollow Knight")
        volume = StorageVolume(name="Archive", volume_key="archive", mount_path="/mnt/archive")
        db.add_all([game, volume])
        db.flush()

        recording = Recording(
            game_id=game.id,
            storage_volume_id=volume.id,
            filename="pantheon.mkv",
            relative_path="hk/pantheon.mkv",
            duration_seconds=300.0,
        )
        project = Project(game_id=game.id, name="Pantheon Run")
        db.add_all([recording, project])
        db.flush()

        meta = MediaMetadata(
            recording_id=recording.id,
            video_codec="hevc",
            width=3840,
            height=2160,
            fps=60.0,
            is_hdr=True,
            hdr_format="HDR10",
        )
        file_ver = RecordingFileVersion(
            recording_id=recording.id,
            storage_volume_id=volume.id,
            version_number=1,
            role="source",
            relative_path="hk/pantheon.mkv",
            filename="pantheon.mkv",
            is_current=True,
        )
        plan = AnalysisPlan(
            project_id=project.id,
            recording_id=recording.id,
            version=1,
            title="Initial Cut Plan",
            mode="manual",
            status="draft",
            schema_version="1.0",
        )
        db.add_all([meta, file_ver, plan])
        db.flush()

        transcript = Transcription(
            recording_id=recording.id,
            analysis_plan_id=plan.id,
            segment_index=0,
            start_seconds=1.5,
            end_seconds=5.0,
            text="Here comes the final boss.",
            confidence=0.94,
        )
        evidence = Evidence(
            recording_id=recording.id,
            analysis_plan_id=plan.id,
            evidence_type="audio_peak",
            start_seconds=120.0,
            end_seconds=125.0,
            confidence=0.88,
            summary="Sharp audio spike during finisher",
        )
        db.add_all([transcript, evidence])
        db.flush()

        event = GameplayEvent(
            recording_id=recording.id,
            analysis_plan_id=plan.id,
            evidence_id=evidence.id,
            event_type="boss_defeat",
            label="Pure Vessel defeated",
            start_seconds=118.0,
            end_seconds=128.0,
            decision="keep",
        )
        sample = VisualSampling(
            recording_id=recording.id,
            analysis_plan_id=plan.id,
            strategy="event_window",
            frame_index=7200,
            timestamp_seconds=120.0,
            width=1920,
            height=1080,
        )
        asset = ChannelAsset(
            project_id=project.id,
            asset_type="thumbnail",
            label="Primary Thumbnail",
            source="uploaded",
            width=1280,
            height=720,
            is_primary=True,
        )
        db.add_all([event, sample, asset])
        db.commit()

        reloaded_rec = db.execute(select(Recording).where(Recording.id == recording.id)).scalar_one()
        assert reloaded_rec.media_metadata is not None
        assert reloaded_rec.media_metadata.is_hdr is True
        assert len(reloaded_rec.file_versions) == 1
        assert len(reloaded_rec.analysis_plans) == 1
        assert len(reloaded_rec.transcriptions) == 1
        assert len(reloaded_rec.evidence_items) == 1
        assert reloaded_rec.gameplay_events[0].evidence_id == evidence.id
        assert len(reloaded_rec.visual_samplings) == 1

        # 1:1 MediaMetadata unique constraint rejects duplicate row for same recording.
        db.add(MediaMetadata(recording_id=recording.id, video_codec="h264"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()
