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
    ContentPiece,
    ProductionRun,
    Topic,
    WorkflowActivityEvent,
    WorkflowInstance,
    WorkflowStage,
    WorkflowStageDependency,
    WorkflowStageInstance,
    WorkflowStageInstanceDependency,
    WorkflowTemplate,
)
from tests.conftest import make_alembic_config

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

EXPECTED_CALENDAR_TABLES: set[str] = {"calendar_events"}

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

ALL_EXPECTED_TABLES: set[str] = (
    EXPECTED_GAMECUT_TABLES
    | EXPECTED_CODEACADEMY_TABLES
    | EXPECTED_CALENDAR_TABLES
    | EXPECTED_VISION_REVIEW_TABLES
    | EXPECTED_ANALYTICS_TABLES
    | EXPECTED_PIPELINE_TABLES
    | EXPECTED_YOUTUBE_UPLOAD_TABLES
    | EXPECTED_SETTINGS_TABLES
)
CURRENT_MIGRATION_HEAD = "0016_recording_fingerprint_tasks"


def test_all_codeacademy_tables_registered_on_shared_base() -> None:
    registered_tables = set(Base.metadata.tables.keys())
    assert EXPECTED_CODEACADEMY_TABLES.issubset(registered_tables)
    assert EXPECTED_GAMECUT_TABLES.issubset(registered_tables)
    assert registered_tables == ALL_EXPECTED_TABLES


def test_alembic_upgrades_and_reaches_codeacademy_head(migrated_engine: Engine) -> None:
    inspector = inspect(migrated_engine)
    db_tables = set(inspector.get_table_names())
    assert db_tables == ALL_EXPECTED_TABLES | {"alembic_version"}

    with migrated_engine.connect() as conn:
        revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
    assert revision == CURRENT_MIGRATION_HEAD


def test_alembic_downgrade_to_phase4_and_reupgrade(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    command.downgrade(alembic_cfg, "0003_vision_review_models")
    engine = create_db_engine(test_settings)
    try:
        tables_after_down = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            down_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert down_revision == "0003_vision_review_models"
        assert "gamecut_recording_fingerprint_tasks" not in tables_after_down
        assert tables_after_down == (
            (EXPECTED_GAMECUT_TABLES - {"gamecut_recording_fingerprint_tasks"})
            | {"alembic_version"}
        )
        assert EXPECTED_CODEACADEMY_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_CALENDAR_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_VISION_REVIEW_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_ANALYTICS_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_PIPELINE_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_YOUTUBE_UPLOAD_TABLES.isdisjoint(tables_after_down)
        assert EXPECTED_SETTINGS_TABLES.isdisjoint(tables_after_down)
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        tables_after_up = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            reup_revision = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert reup_revision == CURRENT_MIGRATION_HEAD
        assert tables_after_up == ALL_EXPECTED_TABLES | {"alembic_version"}
    finally:
        engine.dispose()


def test_codeacademy_foreign_keys_resolve_and_indexes_exist(migrated_engine: Engine) -> None:
    inspector = inspect(migrated_engine)
    existing_tables = set(inspector.get_table_names())
    for table_name in EXPECTED_CODEACADEMY_TABLES:
        for fk in inspector.get_foreign_keys(table_name):
            assert fk["referred_table"] in existing_tables
            referred_cols = {c["name"] for c in inspector.get_columns(fk["referred_table"])}
            for col in fk["referred_columns"]:
                assert col in referred_cols

    event_index_cols = {tuple(idx["column_names"]) for idx in inspector.get_indexes("workflow_activity_events")}
    assert ("workflow_instance_id",) in event_index_cols
    assert ("stage_instance_id",) in event_index_cols
    assert ("created_at",) in event_index_cols


def test_topic_content_piece_production_run_cascade(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        topic = Topic(title="FastAPI Deep Dive", description="Backend series", status="active")
        db.add(topic)
        db.flush()

        piece = ContentPiece(
            topic_id=topic.id,
            title="Async SQLAlchemy 2.x",
            content_type="long_form",
            target_duration_seconds=900,
            status="planned",
        )
        db.add(piece)
        db.flush()

        run = ProductionRun(content_piece_id=piece.id, run_number=1, status="pending")
        db.add(run)
        db.flush()

        wf_instance = WorkflowInstance(
            production_run_id=run.id,
            template_name="Long Form Default",
            template_version=1,
            status="pending",
        )
        db.add(wf_instance)
        db.commit()

        reloaded_topic = db.execute(select(Topic).where(Topic.id == topic.id)).scalar_one()
        assert len(reloaded_topic.content_pieces) == 1
        assert len(reloaded_topic.content_pieces[0].production_runs) == 1
        assert reloaded_topic.content_pieces[0].production_runs[0].workflow_instance is not None

        # Deleting Topic cascades to ContentPieces -> ProductionRuns -> WorkflowInstance.
        db.delete(reloaded_topic)
        db.commit()
        assert db.execute(select(ContentPiece)).scalars().all() == []
        assert db.execute(select(ProductionRun)).scalars().all() == []
        assert db.execute(select(WorkflowInstance)).scalars().all() == []


@pytest.mark.parametrize(
    "kwargs",
    [
        {"content_type": "podcast", "status": "idea"},
        {"content_type": "short", "status": "unknown"},
        {"content_type": "demo", "status": "planned", "target_duration_seconds": 0},
    ],
)
def test_content_piece_check_constraints(
    db_session_factory: sessionmaker[Session],
    kwargs: dict[str, object],
) -> None:
    with db_session_factory() as db:
        topic = Topic(title="Constraints Topic")
        db.add(topic)
        db.flush()
        db.add(ContentPiece(topic_id=topic.id, title="Bad Piece", **kwargs))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_workflow_template_stages_dependencies_and_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        tpl = WorkflowTemplate(
            name="Short Video Flow",
            content_type="short",
            version=1,
            is_active=True,
        )
        db.add(tpl)
        db.flush()

        s1 = WorkflowStage(
            template_id=tpl.id,
            key="script",
            name="Script",
            position=1,
            execution_type="ai_assisted",
            is_required=True,
            requires_approval=True,
        )
        s2 = WorkflowStage(
            template_id=tpl.id,
            key="record",
            name="Record",
            position=2,
            execution_type="manual",
            is_required=True,
            requires_approval=False,
        )
        db.add_all([s1, s2])
        db.flush()

        # Unique (template_id, key).
        db.add(
            WorkflowStage(
                template_id=tpl.id,
                key="script",
                name="Duplicate Key",
                position=3,
                execution_type="manual",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        tpl = WorkflowTemplate(name="Stage Constraint Flow", content_type="demo", version=1)
        db.add(tpl)
        db.flush()
        s1 = WorkflowStage(template_id=tpl.id, key="plan", name="Plan", position=1, execution_type="manual")
        s2 = WorkflowStage(template_id=tpl.id, key="build", name="Build", position=2, execution_type="automated")
        db.add_all([s1, s2])
        db.flush()

        # Unique (template_id, position).
        db.add(WorkflowStage(template_id=tpl.id, key="qa", name="QA", position=1, execution_type="manual"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        tpl = WorkflowTemplate(name="Stage Dep Flow", content_type="long_form", version=2)
        db.add(tpl)
        db.flush()

        # Non-positive position rejected.
        db.add(
            WorkflowStage(
                template_id=tpl.id,
                key="bad_pos",
                name="Bad Pos",
                position=0,
                execution_type="manual",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        tpl = WorkflowTemplate(name="Exec Type Flow", content_type="long_form", version=1)
        db.add(tpl)
        db.flush()

        # Invalid execution_type rejected.
        db.add(
            WorkflowStage(
                template_id=tpl.id,
                key="bad_exec",
                name="Bad Exec",
                position=1,
                execution_type="hybrid",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        tpl = WorkflowTemplate(name="Dep Cascade Flow", content_type="long_form", version=1)
        db.add(tpl)
        db.flush()
        s1 = WorkflowStage(template_id=tpl.id, key="outline", name="Outline", position=1, execution_type="ai_assisted")
        s2 = WorkflowStage(template_id=tpl.id, key="edit", name="Edit", position=2, execution_type="manual")
        db.add_all([s1, s2])
        db.flush()

        # Self-dependency rejected.
        db.add(WorkflowStageDependency(stage_id=s1.id, depends_on_stage_id=s1.id))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        tpl = WorkflowTemplate(name="Dep Valid Flow", content_type="long_form", version=1)
        db.add(tpl)
        db.flush()
        s1 = WorkflowStage(template_id=tpl.id, key="outline", name="Outline", position=1, execution_type="ai_assisted")
        s2 = WorkflowStage(template_id=tpl.id, key="edit", name="Edit", position=2, execution_type="manual")
        db.add_all([s1, s2])
        db.flush()

        dep = WorkflowStageDependency(stage_id=s2.id, depends_on_stage_id=s1.id)
        db.add(dep)
        db.commit()

        # Duplicate dependency rejected.
        db.add(WorkflowStageDependency(stage_id=s2.id, depends_on_stage_id=s1.id))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Relationship traversal works in both directions.
        reloaded_s2 = db.execute(select(WorkflowStage).where(WorkflowStage.id == s2.id)).scalar_one()
        reloaded_s1 = db.execute(select(WorkflowStage).where(WorkflowStage.id == s1.id)).scalar_one()
        assert [s.key for s in reloaded_s2.dependencies] == ["outline"]
        assert [s.key for s in reloaded_s1.dependents] == ["edit"]

        # Deleting referenced prerequisite stage cascades to dependency row.
        db.delete(reloaded_s1)
        db.commit()
        assert db.execute(select(WorkflowStageDependency)).scalars().all() == []


def test_one_workflow_instance_per_production_run_and_template_set_null(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        topic = Topic(title="SQLAlchemy")
        tpl = WorkflowTemplate(name="Default Long Form", content_type="long_form", version=3)
        db.add_all([topic, tpl])
        db.flush()

        piece = ContentPiece(topic_id=topic.id, title="Migrations", content_type="long_form")
        db.add(piece)
        db.flush()

        run = ProductionRun(content_piece_id=piece.id, run_number=1)
        db.add(run)
        db.flush()

        wf = WorkflowInstance(
            production_run_id=run.id,
            template_id=tpl.id,
            template_name=tpl.name,
            template_version=tpl.version,
            status="in_progress",
        )
        db.add(wf)
        db.commit()

        # Second WorkflowInstance for same ProductionRun violates unique constraint.
        db.add(
            WorkflowInstance(
                production_run_id=run.id,
                template_name="Duplicate",
                template_version=1,
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Deleting template sets template_id=NULL while preserving snapshot metadata.
        tpl_to_delete = db.execute(select(WorkflowTemplate).where(WorkflowTemplate.id == tpl.id)).scalar_one()
        db.delete(tpl_to_delete)
        db.commit()
        db.expire_all()

        reloaded_wf = db.execute(select(WorkflowInstance).where(WorkflowInstance.id == wf.id)).scalar_one()
        assert reloaded_wf.template_id is None
        assert reloaded_wf.template_name == "Default Long Form"
        assert reloaded_wf.template_version == 3


def test_stage_instance_dependencies_and_activity_events_relationships(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        topic = Topic(title="Python Testing")
        db.add(topic)
        db.flush()
        piece = ContentPiece(topic_id=topic.id, title="Pytest Fixtures", content_type="demo")
        db.add(piece)
        db.flush()
        run = ProductionRun(content_piece_id=piece.id, run_number=1)
        db.add(run)
        db.flush()
        wf = WorkflowInstance(
            production_run_id=run.id,
            template_name="Demo Flow",
            template_version=1,
            status="in_progress",
        )
        db.add(wf)
        db.flush()

        si_1 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="script",
            name="Script",
            position=1,
            execution_type="ai_assisted",
            status="completed",
        )
        si_2 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="record",
            name="Record",
            position=2,
            execution_type="manual",
            status="awaiting_approval",
        )
        db.add_all([si_1, si_2])
        db.flush()

        # Duplicate stage_key or position in same workflow_instance rejected.
        db.add(
            WorkflowStageInstance(
                workflow_instance_id=wf.id,
                stage_key="script",
                name="Dup Key",
                position=3,
                execution_type="manual",
                status="pending",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        topic = Topic(title="Event Semantics")
        db.add(topic)
        db.flush()
        piece = ContentPiece(topic_id=topic.id, title="Events Demo", content_type="short")
        db.add(piece)
        db.flush()
        run = ProductionRun(content_piece_id=piece.id, run_number=1)
        db.add(run)
        db.flush()
        wf = WorkflowInstance(
            production_run_id=run.id,
            template_name="Short Flow",
            template_version=1,
            status="in_progress",
        )
        db.add(wf)
        db.flush()

        si_1 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="hook",
            name="Hook",
            position=1,
            execution_type="ai_assisted",
            status="in_progress",
        )
        si_2 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="cut",
            name="Cut",
            position=2,
            execution_type="manual",
            status="pending",
        )
        db.add_all([si_1, si_2])
        db.flush()

        # Self-dependency rejected.
        db.add(
            WorkflowStageInstanceDependency(
                stage_instance_id=si_1.id,
                depends_on_stage_instance_id=si_1.id,
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

    with db_session_factory() as db:
        topic = Topic(title="Full Workflow Lifecycle")
        db.add(topic)
        db.flush()
        piece = ContentPiece(topic_id=topic.id, title="Lifecycle Demo", content_type="demo")
        db.add(piece)
        db.flush()
        run = ProductionRun(content_piece_id=piece.id, run_number=1)
        db.add(run)
        db.flush()
        wf = WorkflowInstance(
            production_run_id=run.id,
            template_name="Demo Flow",
            template_version=1,
            status="in_progress",
        )
        db.add(wf)
        db.flush()

        si_1 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="hook",
            name="Hook",
            position=1,
            execution_type="ai_assisted",
            status="completed",
        )
        si_2 = WorkflowStageInstance(
            workflow_instance_id=wf.id,
            stage_key="cut",
            name="Cut",
            position=2,
            execution_type="manual",
            status="pending",
        )
        db.add_all([si_1, si_2])
        db.flush()

        db.add(
            WorkflowStageInstanceDependency(
                stage_instance_id=si_2.id,
                depends_on_stage_instance_id=si_1.id,
            )
        )
        ev_stage = WorkflowActivityEvent(
            workflow_instance_id=wf.id,
            stage_instance_id=si_1.id,
            event_type="stage_completed",
            actor_type="human",
            actor_name="Alice",
            message="Completed hook stage.",
        )
        ev_system = WorkflowActivityEvent(
            workflow_instance_id=wf.id,
            stage_instance_id=None,
            event_type="workflow_started",
            actor_type="system",
            message="Workflow started.",
        )
        db.add_all([ev_stage, ev_system])
        db.commit()

        # Invalid actor_type rejected.
        db.add(
            WorkflowActivityEvent(
                workflow_instance_id=wf.id,
                event_type="invalid",
                actor_type="bot",
                message="Bad actor",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Invalid stage instance status rejected.
        db.add(
            WorkflowStageInstance(
                workflow_instance_id=wf.id,
                stage_key="bad",
                name="Bad",
                position=9,
                execution_type="manual",
                status="cancelled",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Dependency traversal works.
        reloaded_si2 = db.execute(select(WorkflowStageInstance).where(WorkflowStageInstance.id == si_2.id)).scalar_one()
        assert [s.stage_key for s in reloaded_si2.dependencies] == ["hook"]

        # Deleting a stage instance sets event.stage_instance_id to NULL and cascades dependency link.
        reloaded_si1 = db.execute(select(WorkflowStageInstance).where(WorkflowStageInstance.id == si_1.id)).scalar_one()
        db.delete(reloaded_si1)
        db.commit()
        db.expire_all()

        reloaded_ev_stage = db.execute(
            select(WorkflowActivityEvent).where(WorkflowActivityEvent.id == ev_stage.id)
        ).scalar_one()
        assert reloaded_ev_stage.stage_instance_id is None
        assert db.execute(select(WorkflowStageInstanceDependency)).scalars().all() == []

        # Deleting WorkflowInstance cascades to remaining stage instances and all activity events.
        reloaded_wf = db.execute(select(WorkflowInstance).where(WorkflowInstance.id == wf.id)).scalar_one()
        db.delete(reloaded_wf)
        db.commit()
        assert db.execute(select(WorkflowStageInstance)).scalars().all() == []
        assert db.execute(select(WorkflowActivityEvent)).scalars().all() == []
