from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.modules.codeacademy.models import (
    WorkflowActivityEvent,
    WorkflowInstance,
    WorkflowStageInstance,
    WorkflowStageInstanceDependency,
)
from app.modules.codeacademy.services import workflow_service


def _create_topic(client: TestClient, title: str = "FastAPI Architecture", status: str = "active") -> dict:
    resp = client.post(
        "/api/codeacademy/topics",
        json={"title": title, "description": f"Notes for {title}", "status": status},
    )
    assert resp.status_code == 201
    return resp.json()


def _create_content_piece(
    client: TestClient,
    topic_id: int,
    *,
    title: str = "SQLAlchemy 2.x Patterns",
    content_type: str = "long_form",
    status: str = "idea",
    target_duration_seconds: int | None = 900,
) -> dict:
    resp = client.post(
        "/api/codeacademy/content-pieces",
        json={
            "topic_id": topic_id,
            "title": title,
            "content_type": content_type,
            "status": status,
            "target_duration_seconds": target_duration_seconds,
        },
    )
    assert resp.status_code == 201
    return resp.json()


def _create_production_run(
    client: TestClient,
    content_piece_id: int,
    **kwargs: object,
) -> dict:
    resp = client.post(
        f"/api/codeacademy/content-pieces/{content_piece_id}/production-runs",
        json=kwargs,
    )
    assert resp.status_code == 201
    return resp.json()


def _create_rich_template(client: TestClient) -> dict:
    resp = client.post(
        "/api/codeacademy/workflow-templates",
        json={
            "name": "Standard Long Form",
            "description": "Default tutorial workflow",
            "content_type": "long_form",
            "version": 2,
            "is_active": True,
            "stages": [
                {
                    "key": "outline",
                    "name": "Outline",
                    "position": 1,
                    "execution_type": "ai_assisted",
                    "is_required": True,
                    "requires_approval": True,
                },
                {
                    "key": "record",
                    "name": "Record Demo",
                    "position": 2,
                    "execution_type": "manual",
                    "is_required": True,
                    "requires_approval": False,
                    "depends_on_keys": ["outline"],
                },
                {
                    "key": "b_roll",
                    "name": "Optional B-Roll",
                    "position": 3,
                    "execution_type": "manual",
                    "is_required": False,
                    "requires_approval": False,
                },
            ],
        },
    )
    assert resp.status_code == 201
    return resp.json()


def test_topic_crud_and_missing_handling(client: TestClient) -> None:
    created = _create_topic(client, title="Python Typing")
    topic_id = created["id"]

    fetched = client.get(f"/api/codeacademy/topics/{topic_id}")
    assert fetched.status_code == 200
    assert fetched.json()["title"] == "Python Typing"

    _create_topic(client, title="SQLite Internals", status="archived")
    listed = client.get("/api/codeacademy/topics", params={"status": "active", "search": "Typing"})
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == topic_id

    updated = client.patch(
        f"/api/codeacademy/topics/{topic_id}",
        json={"title": "Python 3.12 Typing", "status": "completed"},
    )
    assert updated.status_code == 200
    assert updated.json()["title"] == "Python 3.12 Typing"
    assert updated.json()["status"] == "completed"

    null_title = client.patch(f"/api/codeacademy/topics/{topic_id}", json={"title": None})
    assert null_title.status_code == 422

    deleted = client.delete(f"/api/codeacademy/topics/{topic_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/codeacademy/topics/{topic_id}").status_code == 404
    assert client.patch(f"/api/codeacademy/topics/{topic_id}", json={"title": "X"}).status_code == 404
    assert client.delete(f"/api/codeacademy/topics/{topic_id}").status_code == 404


def test_content_piece_crud_topic_validation_and_filtering(client: TestClient) -> None:
    # Missing topic -> 404
    missing_topic_resp = client.post(
        "/api/codeacademy/content-pieces",
        json={"topic_id": 9999, "title": "Orphan", "content_type": "short"},
    )
    assert missing_topic_resp.status_code == 404

    t1 = _create_topic(client, title="Backend")
    t2 = _create_topic(client, title="DevOps")

    p1 = _create_content_piece(client, t1["id"], title="Alembic Guide", content_type="long_form", status="planned")
    p2 = _create_content_piece(client, t1["id"], title="FastAPI Tip", content_type="short", status="idea")
    _create_content_piece(client, t2["id"], title="Docker Demo", content_type="demo", status="in_production")

    # Filtering by topic_id, content_type, status
    by_topic = client.get("/api/codeacademy/content-pieces", params={"topic_id": t1["id"]})
    assert by_topic.status_code == 200
    assert by_topic.json()["total"] == 2

    by_type = client.get("/api/codeacademy/content-pieces", params={"content_type": "short"})
    assert by_type.status_code == 200
    assert [i["id"] for i in by_type.json()["items"]] == [p2["id"]]

    by_status = client.get("/api/codeacademy/content-pieces", params={"status": "in_production"})
    assert by_status.status_code == 200
    assert by_status.json()["total"] == 1

    # PATCH to invalid topic -> 404
    assert client.patch(f"/api/codeacademy/content-pieces/{p1['id']}", json={"topic_id": 9999}).status_code == 404

    # PATCH valid fields
    patched = client.patch(
        f"/api/codeacademy/content-pieces/{p1['id']}",
        json={"status": "completed", "target_duration_seconds": 1200},
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "completed"
    assert patched.json()["target_duration_seconds"] == 1200

    # Delete
    assert client.delete(f"/api/codeacademy/content-pieces/{p2['id']}").status_code == 204
    assert client.get(f"/api/codeacademy/content-pieces/{p2['id']}").status_code == 404


def test_production_runs_timestamps_and_run_number_uniqueness(client: TestClient) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])

    run1 = _create_production_run(client, piece["id"], status="pending", notes="First attempt")
    assert run1["run_number"] == 1

    run2 = _create_production_run(client, piece["id"], status="running")
    assert run2["run_number"] == 2

    # Duplicate run_number -> 409
    dup = client.post(
        f"/api/codeacademy/content-pieces/{piece['id']}/production-runs",
        json={"run_number": 1},
    )
    assert dup.status_code == 409

    # completed_at < started_at rejected on POST and PATCH
    bad_ts = client.post(
        f"/api/codeacademy/content-pieces/{piece['id']}/production-runs",
        json={
            "run_number": 3,
            "started_at": "2026-12-27T12:00:00Z",
            "completed_at": "2026-12-27T11:00:00Z",
        },
    )
    assert bad_ts.status_code == 422

    patched = client.patch(
        f"/api/codeacademy/production-runs/{run1['id']}",
        json={"status": "running", "started_at": "2026-12-27T10:00:00Z"},
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "running"

    bad_patch_ts = client.patch(
        f"/api/codeacademy/production-runs/{run1['id']}",
        json={"completed_at": "2026-12-27T09:00:00Z"},
    )
    assert bad_patch_ts.status_code == 422

    ok_complete = client.patch(
        f"/api/codeacademy/production-runs/{run1['id']}",
        json={"status": "completed", "completed_at": "2026-12-27T10:45:00Z"},
    )
    assert ok_complete.status_code == 200

    # List production runs ordered by run_number
    listed = client.get(f"/api/codeacademy/content-pieces/{piece['id']}/production-runs")
    assert listed.status_code == 200
    assert listed.json()["total"] == 2
    assert [r["run_number"] for r in listed.json()["items"]] == [1, 2]

    # Workflow instance is NOT automatically created on ProductionRun creation
    assert client.get(f"/api/codeacademy/production-runs/{run1['id']}/workflow").status_code == 404


def test_production_run_timestamp_comparison_handles_naive_and_aware_utc(
    client: TestClient,
) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])

    # POST: naive started_at (treated as UTC) vs aware completed_at earlier in UTC -> 422
    assert (
        client.post(
            f"/api/codeacademy/content-pieces/{piece['id']}/production-runs",
            json={
                "run_number": 1,
                "started_at": "2026-12-27T10:00:00",
                "completed_at": "2026-12-27T09:59:59Z",
            },
        ).status_code
        == 422
    )

    # POST: non-UTC offset where completed_at is earlier in UTC (+02:00) -> 422
    # 12:00+02:00 == 10:00Z, 11:30+02:00 == 09:30Z
    assert (
        client.post(
            f"/api/codeacademy/content-pieces/{piece['id']}/production-runs",
            json={
                "run_number": 2,
                "started_at": "2026-12-27T10:00:00Z",
                "completed_at": "2026-12-27T11:30:00+02:00",
            },
        ).status_code
        == 422
    )

    # POST: naive started_at (10:00Z) vs offset completed_at (12:30+02:00 == 10:30Z) -> 201
    created_resp = client.post(
        f"/api/codeacademy/content-pieces/{piece['id']}/production-runs",
        json={
            "run_number": 3,
            "started_at": "2026-12-27T10:00:00",
        },
    )
    assert created_resp.status_code == 201
    run_id = created_resp.json()["id"]

    # PATCH: stored naive UTC started_at (10:00) vs aware completed_at (11:30+02:00 == 09:30Z) -> 422
    assert (
        client.patch(
            f"/api/codeacademy/production-runs/{run_id}",
            json={"completed_at": "2026-12-27T11:30:00+02:00"},
        ).status_code
        == 422
    )

    # PATCH: stored naive UTC started_at (10:00) vs naive completed_at earlier (09:00) -> 422
    assert (
        client.patch(
            f"/api/codeacademy/production-runs/{run_id}",
            json={"completed_at": "2026-12-27T09:00:00"},
        ).status_code
        == 422
    )

    # PATCH: stored naive UTC started_at (10:00) vs offset completed_at later (12:30+02:00 == 10:30Z) -> 200
    ok_patch = client.patch(
        f"/api/codeacademy/production-runs/{run_id}",
        json={"completed_at": "2026-12-27T12:30:00+02:00"},
    )
    assert ok_patch.status_code == 200
    assert ok_patch.json()["completed_at"].startswith("2026-12-27T10:30:00")

    # PATCH: updating started_at later than stored completed_at (10:30Z) -> 422
    assert (
        client.patch(
            f"/api/codeacademy/production-runs/{run_id}",
            json={"started_at": "2026-12-27T11:00:00Z"},
        ).status_code
        == 422
    )


def test_workflow_template_stage_and_dependency_crud_and_validation(client: TestClient) -> None:
    tpl = client.post(
        "/api/codeacademy/workflow-templates",
        json={"name": "Short Flow", "content_type": "short", "version": 1},
    ).json()
    other_tpl = client.post(
        "/api/codeacademy/workflow-templates",
        json={"name": "Other Flow", "content_type": "demo", "version": 1},
    ).json()

    s1 = client.post(
        f"/api/codeacademy/workflow-templates/{tpl['id']}/stages",
        json={"key": "hook", "name": "Hook", "position": 1, "execution_type": "ai_assisted"},
    )
    assert s1.status_code == 201
    s1_id = s1.json()["id"]

    s2 = client.post(
        f"/api/codeacademy/workflow-templates/{tpl['id']}/stages",
        json={"key": "edit", "name": "Edit", "position": 2, "execution_type": "manual"},
    )
    assert s2.status_code == 201
    s2_id = s2.json()["id"]

    other_stage = client.post(
        f"/api/codeacademy/workflow-templates/{other_tpl['id']}/stages",
        json={"key": "other", "name": "Other", "position": 1, "execution_type": "manual"},
    ).json()

    # Duplicate key / position -> 409
    assert (
        client.post(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages",
            json={"key": "hook", "name": "Dup", "position": 3, "execution_type": "manual"},
        ).status_code
        == 409
    )

    # Self-dependency -> 422
    assert (
        client.post(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s1_id}/dependencies",
            json={"depends_on_stage_id": s1_id},
        ).status_code
        == 422
    )

    # Cross-template dependency -> 422
    assert (
        client.post(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s1_id}/dependencies",
            json={"depends_on_stage_id": other_stage["id"]},
        ).status_code
        == 422
    )

    # Valid dependency s2 -> s1
    dep = client.post(
        f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s2_id}/dependencies",
        json={"depends_on_stage_id": s1_id},
    )
    assert dep.status_code == 201

    # Duplicate dependency -> 409
    assert (
        client.post(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s2_id}/dependencies",
            json={"depends_on_stage_id": s1_id},
        ).status_code
        == 409
    )

    # Cycle s1 -> s2 -> s1 rejected -> 422
    assert (
        client.post(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s1_id}/dependencies",
            json={"depends_on_stage_id": s2_id},
        ).status_code
        == 422
    )

    # Remove dependency and delete stage / template
    assert (
        client.delete(
            f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s2_id}/dependencies/{s1_id}"
        ).status_code
        == 204
    )
    assert client.delete(f"/api/codeacademy/workflow-templates/{tpl['id']}/stages/{s2_id}").status_code == 204
    assert client.delete(f"/api/codeacademy/workflow-templates/{tpl['id']}").status_code == 204
    assert client.get(f"/api/codeacademy/workflow-templates/{tpl['id']}").status_code == 404


def test_workflow_creation_copies_stages_dependencies_and_enforces_singleton(client: TestClient) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])
    run = _create_production_run(client, piece["id"])
    tpl = _create_rich_template(client)

    wf_resp = client.post(
        f"/api/codeacademy/production-runs/{run['id']}/workflow",
        json={"template_id": tpl["id"]},
    )
    assert wf_resp.status_code == 201
    wf = wf_resp.json()
    assert wf["template_id"] == tpl["id"]
    assert wf["template_name"] == tpl["name"]
    assert wf["template_version"] == tpl["version"]
    assert [s["stage_key"] for s in wf["stage_instances"]] == ["outline", "record", "b_roll"]

    outline = wf["stage_instances"][0]
    record = wf["stage_instances"][1]
    assert record["depends_on_stage_instance_ids"] == [outline["id"]]
    assert outline["requires_approval"] is True
    assert outline["execution_type"] == "ai_assisted"

    # Duplicate workflow creation for same ProductionRun -> 409
    dup = client.post(
        f"/api/codeacademy/production-runs/{run['id']}/workflow",
        json={"template_id": tpl["id"]},
    )
    assert dup.status_code == 409

    # Deleting source template preserves snapshot metadata on WorkflowInstance
    assert client.delete(f"/api/codeacademy/workflow-templates/{tpl['id']}").status_code == 204
    reloaded = client.get(f"/api/codeacademy/workflows/{wf['id']}").json()
    assert reloaded["template_id"] is None
    assert reloaded["template_name"] == "Standard Long Form"
    assert reloaded["template_version"] == 2


def test_stage_transitions_approval_prerequisites_skipping_and_activity(client: TestClient) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])
    run = _create_production_run(client, piece["id"])
    tpl = _create_rich_template(client)
    wf = client.post(
        f"/api/codeacademy/production-runs/{run['id']}/workflow",
        json={"template_id": tpl["id"]},
    ).json()
    wf_id = wf["id"]
    outline, record, b_roll = wf["stage_instances"]

    # Required stage cannot be skipped -> 422
    assert (
        client.patch(
            f"/api/codeacademy/workflows/{wf_id}/stages/{outline['id']}",
            json={"status": "skipped"},
        ).status_code
        == 422
    )

    # Optional stage CAN be skipped
    skip_ok = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{b_roll['id']}",
        json={"status": "skipped", "actor_type": "human", "actor_name": "Editor"},
    )
    assert skip_ok.status_code == 200
    assert skip_ok.json()["status"] == "skipped"

    # Prerequisite incomplete blocks completing 'record'
    client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
        json={"status": "in_progress"},
    )
    # Non-approval stage cannot enter awaiting_approval -> 422
    assert (
        client.patch(
            f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
            json={"status": "awaiting_approval"},
        ).status_code
        == 422
    )
    blocked = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
        json={"status": "completed"},
    )
    assert blocked.status_code == 422
    assert "outline" in blocked.json()["detail"]

    # Stage requiring approval cannot jump from in_progress -> completed
    client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{outline['id']}",
        json={"status": "in_progress", "notes": "Drafting outline"},
    )
    bypass = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{outline['id']}",
        json={"status": "completed"},
    )
    assert bypass.status_code == 422

    # Valid approval flow: in_progress -> awaiting_approval -> completed
    awaiting = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{outline['id']}",
        json={"status": "awaiting_approval", "actor_type": "ai", "actor_name": "DraftHelper"},
    )
    assert awaiting.status_code == 200
    done_outline = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{outline['id']}",
        json={"status": "completed", "actor_type": "human", "actor_name": "Reviewer"},
    )
    assert done_outline.status_code == 200

    # Notes-only update creates an activity event
    notes_upd = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
        json={"notes": "Recorded take 2"},
    )
    assert notes_upd.status_code == 200
    assert notes_upd.json()["notes"] == "Recorded take 2"

    # Now prerequisite is complete, so 'record' can complete
    done_record = client.patch(
        f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
        json={"status": "completed"},
    )
    assert done_record.status_code == 200

    # Invalid transition completed -> skipped rejected
    assert (
        client.patch(
            f"/api/codeacademy/workflows/{wf_id}/stages/{record['id']}",
            json={"status": "skipped"},
        ).status_code
        == 422
    )

    # Chronological activity ordering & pagination
    act_page_1 = client.get(
        f"/api/codeacademy/workflows/{wf_id}/activity",
        params={"limit": 3, "offset": 0},
    )
    assert act_page_1.status_code == 200
    body = act_page_1.json()
    assert body["total"] == 8
    assert len(body["items"]) == 3
    assert body["items"][0]["event_type"] == "workflow_created"
    assert body["items"][0]["actor_type"] == "system"
    assert body["items"][1]["event_type"] == "stage_skipped"

    all_events = client.get(f"/api/codeacademy/workflows/{wf_id}/activity").json()["items"]
    assert all_events[-2]["event_type"] == "stage_notes_updated"
    assert all_events[-1]["event_type"] == "stage_completed"
    # Verify monotonic id order matching chronological insertion
    assert [e["id"] for e in all_events] == sorted(e["id"] for e in all_events)


def test_missing_resources_and_invalid_ids(client: TestClient) -> None:
    assert client.get("/api/codeacademy/topics/0").status_code == 422
    assert client.get("/api/codeacademy/topics/-5").status_code == 422
    assert client.get("/api/codeacademy/topics/abc").status_code == 422
    assert client.get("/api/codeacademy/content-pieces/99999").status_code == 404
    assert client.get("/api/codeacademy/production-runs/99999").status_code == 404
    assert client.get("/api/codeacademy/workflow-templates/99999").status_code == 404
    assert client.get("/api/codeacademy/workflows/99999").status_code == 404
    assert client.get("/api/codeacademy/workflows/99999/stages").status_code == 404
    assert client.get("/api/codeacademy/workflows/99999/activity").status_code == 404


def test_workflow_creation_rolls_back_cleanly_on_failure(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])
    run = _create_production_run(client, piece["id"])
    tpl = _create_rich_template(client)

    def _fail_event(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("simulated activity insert failure")

    monkeypatch.setattr(workflow_service, "WorkflowActivityEvent", _fail_event)

    with pytest.raises(RuntimeError, match="simulated activity insert failure"):
        with db_session_factory() as db:
            workflow_service.create_workflow_for_production_run(db, run["id"], tpl["id"])

    monkeypatch.undo()

    # Zero orphan workflow, stage instance, dependency, or event rows should remain.
    with db_session_factory() as db:
        assert db.execute(select(WorkflowInstance)).scalars().all() == []
        assert db.execute(select(WorkflowStageInstance)).scalars().all() == []
        assert db.execute(select(WorkflowStageInstanceDependency)).scalars().all() == []
        assert db.execute(select(WorkflowActivityEvent)).scalars().all() == []
