from __future__ import annotations

from datetime import datetime, timezone

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.core.config import Settings
from tests.conftest import make_alembic_config


def test_project_on_hold_completion_reopen_and_history_filtering(client: TestClient) -> None:
    game_resp = client.post(
        "/api/gamecut/games",
        json={"title": "Hollow Knight", "slug": "hollow-knight", "platform": "PC"},
    )
    assert game_resp.status_code == 201
    game_id = game_resp.json()["id"]

    rec_resp = client.post(
        "/api/gamecut/recordings",
        json={
            "game_id": game_id,
            "filename": "hk_run.mkv",
            "relative_path": "hk/hk_run.mkv",
            "duration_seconds": 600,
        },
    )
    assert rec_resp.status_code == 201
    recording_id = rec_resp.json()["id"]

    # Create project with on_hold status and UTC target_publish_at.
    create_resp = client.post(
        "/api/gamecut/projects",
        json={
            "name": "Pantheon Run",
            "slug": "pantheon-run",
            "game_id": game_id,
            "status": "on_hold",
            "target_publish_at": "2027-01-15T18:30:00+02:00",
        },
    )
    assert create_resp.status_code == 201
    project = create_resp.json()
    project_id = project["id"]
    assert project["status"] == "on_hold"
    assert project["completed_at"] is None
    assert project["target_publish_at"].startswith("2027-01-15T16:30:00")

    # Attach recording and deliverable so we verify they survive completion & reopen.
    attach_resp = client.post(
        f"/api/gamecut/projects/{project_id}/recordings",
        json={"recording_id": recording_id, "role": "primary", "sort_order": 0},
    )
    assert attach_resp.status_code == 201

    deliv_resp = client.post(
        f"/api/gamecut/projects/{project_id}/deliverables",
        json={"title": "Full Pantheon Video", "deliverable_type": "full_video"},
    )
    assert deliv_resp.status_code == 201
    deliverable_id = deliv_resp.json()["id"]

    # Duplicate slug returns 409 Conflict.
    dup_resp = client.post(
        "/api/gamecut/projects",
        json={"name": "Duplicate", "slug": "pantheon-run", "status": "draft"},
    )
    assert dup_resp.status_code == 409

    # Active listing includes on_hold project before completion.
    active_before = client.get("/api/gamecut/projects", params={"exclude_status": "completed"})
    assert active_before.status_code == 200
    assert [p["id"] for p in active_before.json()["items"]] == [project_id]

    # Mark project completed -> completed_at populated automatically.
    complete_resp = client.patch(
        f"/api/gamecut/projects/{project_id}",
        json={"status": "completed"},
    )
    assert complete_resp.status_code == 200
    completed = complete_resp.json()
    assert completed["status"] == "completed"
    first_completed_at = completed["completed_at"]
    assert first_completed_at is not None

    # Active listing excludes completed; History listing includes it sorted by completed_at.
    active_after = client.get("/api/gamecut/projects", params={"exclude_status": "completed"})
    assert active_after.status_code == 200
    assert active_after.json()["items"] == []

    history_list = client.get(
        "/api/gamecut/projects",
        params={"status": "completed", "sort_by": "completed_at", "sort_dir": "desc"},
    )
    assert history_list.status_code == 200
    assert [p["id"] for p in history_list.json()["items"]] == [project_id]

    # Unrelated edit while completed preserves original completed_at and manual slug.
    edit_resp = client.patch(
        f"/api/gamecut/projects/{project_id}",
        json={"name": "Pantheon Run Final", "description": "Updated notes"},
    )
    assert edit_resp.status_code == 200
    edited = edit_resp.json()
    assert edited["name"] == "Pantheon Run Final"
    assert edited["slug"] == "pantheon-run"
    assert edited["completed_at"] == first_completed_at

    # Reopen project -> status active, completed_at cleared, ID & relations intact, no duplicates.
    reopen_resp = client.patch(
        f"/api/gamecut/projects/{project_id}",
        json={"status": "active"},
    )
    assert reopen_resp.status_code == 200
    reopened = reopen_resp.json()
    assert reopened["id"] == project_id
    assert reopened["status"] == "active"
    assert reopened["completed_at"] is None
    assert [r["recording_id"] for r in reopened["recordings"]] == [recording_id]
    assert [d["id"] for d in reopened["deliverables"]] == [deliverable_id]

    all_projects = client.get("/api/gamecut/projects")
    assert all_projects.status_code == 200
    assert all_projects.json()["total"] == 1


def test_migration_0013_preserves_existing_projects_and_children(
    test_settings: Settings,
) -> None:
    cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(cfg, "0012_game_catalogue_images")

    engine = create_engine(test_settings.effective_database_url, future=True)
    now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat(sep=" ")

    with engine.begin() as conn:
        game_id = conn.execute(
            text(
                "INSERT INTO gamecut_games (slug, title, created_at, updated_at) "
                "VALUES (:slug, :title, :created_at, :updated_at)"
            ),
            {"slug": "celeste", "title": "Celeste", "created_at": now, "updated_at": now},
        ).lastrowid
        rec_id = conn.execute(
            text(
                "INSERT INTO gamecut_recordings "
                "(game_id, filename, relative_path, availability, review_status, is_deleted, created_at, updated_at) "
                "VALUES (:game_id, :filename, :relative_path, :availability, :review_status, :is_deleted, :created_at, :updated_at)"
            ),
            {
                "game_id": game_id,
                "filename": "celeste.mkv",
                "relative_path": "celeste/celeste.mkv",
                "availability": "available",
                "review_status": "unreviewed",
                "is_deleted": False,
                "created_at": now,
                "updated_at": now,
            },
        ).lastrowid
        project_id = conn.execute(
            text(
                "INSERT INTO gamecut_projects "
                "(game_id, name, slug, status, created_at, updated_at) "
                "VALUES (:game_id, :name, :slug, :status, :created_at, :updated_at)"
            ),
            {
                "game_id": game_id,
                "name": "Legacy Run",
                "slug": "legacy-run",
                "status": "in_review",
                "created_at": now,
                "updated_at": now,
            },
        ).lastrowid
        conn.execute(
            text(
                "INSERT INTO gamecut_project_recordings "
                "(project_id, recording_id, sort_order, role, created_at) "
                "VALUES (:project_id, :recording_id, :sort_order, :role, :created_at)"
            ),
            {
                "project_id": project_id,
                "recording_id": rec_id,
                "sort_order": 0,
                "role": "primary",
                "created_at": now,
            },
        )
        conn.execute(
            text(
                "INSERT INTO gamecut_deliverables "
                "(project_id, title, deliverable_type, aspect_ratio, lifecycle, review_done, platform, sort_order, created_at, updated_at) "
                "VALUES (:project_id, :title, :deliverable_type, :aspect_ratio, :lifecycle, :review_done, :platform, :sort_order, :created_at, :updated_at)"
            ),
            {
                "project_id": project_id,
                "title": "Main Cut",
                "deliverable_type": "full_video",
                "aspect_ratio": "16:9",
                "lifecycle": "planned",
                "review_done": False,
                "platform": "youtube",
                "sort_order": 0,
                "created_at": now,
                "updated_at": now,
            },
        )

    engine.dispose()

    command.upgrade(cfg, "0013_project_completed_at_and_on_hold")
    engine = create_engine(test_settings.effective_database_url, future=True)

    with engine.connect() as conn:
        rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert rev == "0013_project_completed_at_and_on_hold"
        columns = {col["name"] for col in inspect(engine).get_columns("gamecut_projects")}
        assert "completed_at" in columns

        row = conn.execute(
            text("SELECT id, name, slug, status, completed_at FROM gamecut_projects WHERE id = :id"),
            {"id": project_id},
        ).mappings().one()
        assert row["name"] == "Legacy Run"
        assert row["slug"] == "legacy-run"
        assert row["status"] == "in_review"
        assert row["completed_at"] is None

        rec_link_count = conn.execute(
            text("SELECT COUNT(*) FROM gamecut_project_recordings WHERE project_id = :id"),
            {"id": project_id},
        ).scalar()
        deliv_count = conn.execute(
            text("SELECT COUNT(*) FROM gamecut_deliverables WHERE project_id = :id"),
            {"id": project_id},
        ).scalar()
        assert rec_link_count == 1
        assert deliv_count == 1

        # Verify on_hold is accepted by the updated CHECK constraint.
        conn.execute(
            text("UPDATE gamecut_projects SET status = 'on_hold' WHERE id = :id"),
            {"id": project_id},
        )
        conn.commit()
    engine.dispose()


def _assert_sqlite_healthy(engine) -> None:
    with engine.connect() as conn:
        assert conn.execute(text("PRAGMA integrity_check")).fetchall() == [("ok",)]
        assert conn.execute(text("PRAGMA foreign_key_check")).fetchall() == []
        temp_tables = conn.execute(
            text(
                "SELECT name FROM sqlite_master "
                "WHERE type = 'table' AND name = '_gamecut_projects_new'"
            )
        ).fetchall()
        assert temp_tables == []


def test_migration_0013_downgrade_and_reupgrade_without_on_hold(
    test_settings: Settings,
) -> None:
    cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(cfg, "0013_project_completed_at_and_on_hold")

    engine = create_engine(test_settings.effective_database_url, future=True)
    now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat(sep=" ")
    with engine.begin() as conn:
        game_id = conn.execute(
            text(
                "INSERT INTO gamecut_games (slug, title, created_at, updated_at) "
                "VALUES (:slug, :title, :created_at, :updated_at)"
            ),
            {"slug": "hades", "title": "Hades", "created_at": now, "updated_at": now},
        ).lastrowid
        project_id = conn.execute(
            text(
                "INSERT INTO gamecut_projects "
                "(game_id, name, slug, status, completed_at, created_at, updated_at) "
                "VALUES (:game_id, :name, :slug, :status, :completed_at, :created_at, :updated_at)"
            ),
            {
                "game_id": game_id,
                "name": "Escape Attempt",
                "slug": "escape-attempt",
                "status": "completed",
                "completed_at": now,
                "created_at": now,
                "updated_at": now,
            },
        ).lastrowid
        conn.execute(
            text(
                "INSERT INTO gamecut_deliverables "
                "(project_id, title, deliverable_type, aspect_ratio, lifecycle, review_done, platform, sort_order, created_at, updated_at) "
                "VALUES (:project_id, :title, :deliverable_type, :aspect_ratio, :lifecycle, :review_done, :platform, :sort_order, :created_at, :updated_at)"
            ),
            {
                "project_id": project_id,
                "title": "Run Cut",
                "deliverable_type": "full_video",
                "aspect_ratio": "16:9",
                "lifecycle": "planned",
                "review_done": False,
                "platform": "youtube",
                "sort_order": 0,
                "created_at": now,
                "updated_at": now,
            },
        )
    engine.dispose()

    command.downgrade(cfg, "-1")
    engine = create_engine(test_settings.effective_database_url, future=True)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == (
            "0012_game_catalogue_images"
        )
        columns = {col["name"] for col in inspect(engine).get_columns("gamecut_projects")}
        assert "completed_at" not in columns
        row = conn.execute(
            text("SELECT name, slug, status FROM gamecut_projects WHERE id = :id"),
            {"id": project_id},
        ).mappings().one()
        assert dict(row) == {
            "name": "Escape Attempt",
            "slug": "escape-attempt",
            "status": "completed",
        }
        deliv_count = conn.execute(
            text("SELECT COUNT(*) FROM gamecut_deliverables WHERE project_id = :id"),
            {"id": project_id},
        ).scalar()
        assert deliv_count == 1
    _assert_sqlite_healthy(engine)
    engine.dispose()

    command.upgrade(cfg, "0013_project_completed_at_and_on_hold")
    engine = create_engine(test_settings.effective_database_url, future=True)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == (
            "0013_project_completed_at_and_on_hold"
        )
        columns = {col["name"] for col in inspect(engine).get_columns("gamecut_projects")}
        assert "completed_at" in columns
        row = conn.execute(
            text("SELECT name, slug, status, completed_at FROM gamecut_projects WHERE id = :id"),
            {"id": project_id},
        ).mappings().one()
        assert row["name"] == "Escape Attempt"
        assert row["slug"] == "escape-attempt"
        assert row["status"] == "completed"
        assert row["completed_at"] is None
    _assert_sqlite_healthy(engine)
    engine.dispose()


def test_migration_0013_downgrade_refuses_on_hold_projects(
    test_settings: Settings,
) -> None:
    cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(cfg, "0013_project_completed_at_and_on_hold")

    engine = create_engine(test_settings.effective_database_url, future=True)
    now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat(sep=" ")
    with engine.begin() as conn:
        game_id = conn.execute(
            text(
                "INSERT INTO gamecut_games (slug, title, created_at, updated_at) "
                "VALUES (:slug, :title, :created_at, :updated_at)"
            ),
            {"slug": "silksong", "title": "Silksong", "created_at": now, "updated_at": now},
        ).lastrowid
        project_id = conn.execute(
            text(
                "INSERT INTO gamecut_projects "
                "(game_id, name, slug, status, created_at, updated_at) "
                "VALUES (:game_id, :name, :slug, :status, :created_at, :updated_at)"
            ),
            {
                "game_id": game_id,
                "name": "Paused Series",
                "slug": "paused-series",
                "status": "on_hold",
                "created_at": now,
                "updated_at": now,
            },
        ).lastrowid
        conn.execute(
            text(
                "INSERT INTO gamecut_deliverables "
                "(project_id, title, deliverable_type, aspect_ratio, lifecycle, review_done, platform, sort_order, created_at, updated_at) "
                "VALUES (:project_id, :title, :deliverable_type, :aspect_ratio, :lifecycle, :review_done, :platform, :sort_order, :created_at, :updated_at)"
            ),
            {
                "project_id": project_id,
                "title": "Episode 1",
                "deliverable_type": "full_video",
                "aspect_ratio": "16:9",
                "lifecycle": "planned",
                "review_done": False,
                "platform": "youtube",
                "sort_order": 0,
                "created_at": now,
                "updated_at": now,
            },
        )
    engine.dispose()

    with pytest.raises(RuntimeError, match="on_hold"):
        command.downgrade(cfg, "-1")

    engine = create_engine(test_settings.effective_database_url, future=True)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == (
            "0013_project_completed_at_and_on_hold"
        )
        columns = {col["name"] for col in inspect(engine).get_columns("gamecut_projects")}
        assert "completed_at" in columns
        row = conn.execute(
            text("SELECT name, slug, status FROM gamecut_projects WHERE id = :id"),
            {"id": project_id},
        ).mappings().one()
        assert dict(row) == {
            "name": "Paused Series",
            "slug": "paused-series",
            "status": "on_hold",
        }
        deliv_count = conn.execute(
            text("SELECT COUNT(*) FROM gamecut_deliverables WHERE project_id = :id"),
            {"id": project_id},
        ).scalar()
        assert deliv_count == 1
    _assert_sqlite_healthy(engine)
    engine.dispose()
