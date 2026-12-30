from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.modules.calendar.models import CalendarEvent
from app.modules.codeacademy.models import (
    ContentPiece,
    ProductionRun,
    WorkflowActivityEvent,
    WorkflowInstance,
)
from app.modules.codeacademy.schemas.content import ProductionRunCreate
from app.modules.codeacademy.services import content_service, workflow_service
from app.modules.gamecut.models import Deliverable, Project, VisionReview
from app.modules.pipeline.models import PipelineLink
from app.modules.pipeline.schemas import PipelineInitiateRequest, validate_http_url
from app.modules.pipeline.services import (
    compute_workflow_rollup_status,
    orchestration_service,
)


def _create_topic(client: TestClient, title: str = "Pipeline Topic") -> dict:
    resp = client.post(
        "/api/codeacademy/topics",
        json={"title": title, "description": f"Notes for {title}", "status": "active"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_content_piece(
    client: TestClient,
    topic_id: int,
    *,
    title: str = "Unified Workflow Deep Dive",
    content_type: str = "long_form",
    status: str = "planned",
    target_duration_seconds: int = 600,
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
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_template(
    client: TestClient,
    *,
    content_type: str = "long_form",
    name: str = "Pipeline Standard",
    is_active: bool = True,
    with_approval_and_publish: bool = True,
) -> dict:
    stages: list[dict] = (
        [
            {
                "key": "script",
                "name": "Script Preparation",
                "position": 1,
                "execution_type": "manual",
                "is_required": True,
                "requires_approval": False,
            },
            {
                "key": "approval",
                "name": "Human Approval",
                "position": 2,
                "execution_type": "manual",
                "is_required": True,
                "requires_approval": True,
                "depends_on_keys": ["script"],
            },
            {
                "key": "publishing",
                "name": "Publishing",
                "position": 3,
                "execution_type": "manual",
                "is_required": True,
                "requires_approval": False,
                "depends_on_keys": ["approval"],
            },
        ]
        if with_approval_and_publish
        else [
            {
                "key": "script",
                "name": "Script Preparation",
                "position": 1,
                "execution_type": "manual",
                "is_required": True,
                "requires_approval": False,
            },
        ]
    )
    resp = client.post(
        "/api/codeacademy/workflow-templates",
        json={
            "name": name,
            "content_type": content_type,
            "version": 1,
            "is_active": is_active,
            "stages": stages,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_recording(client: TestClient, filename: str = "session.mp4") -> dict:
    resp = client.post(
        "/api/gamecut/recordings",
        json={
            "filename": filename,
            "relative_path": filename,
            "duration_seconds": 180.0,
            "availability": "available",
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _stage_by_key(view: dict, stage_key: str) -> dict:
    for stage in view["workflow"]["stage_instances"]:
        if stage["stage_key"] == stage_key:
            return stage
    raise AssertionError(f"Stage '{stage_key}' not found in workflow.")


# ---------------------------------------------------------------------------
# Pure helper unit tests
# ---------------------------------------------------------------------------


def test_compute_workflow_rollup_status_is_deterministic() -> None:
    def _stage(status: str, is_required: bool = True) -> SimpleNamespace:
        return SimpleNamespace(status=status, is_required=is_required)

    assert compute_workflow_rollup_status([]) == "pending"
    assert compute_workflow_rollup_status([_stage("pending"), _stage("pending")]) == "pending"
    assert compute_workflow_rollup_status([_stage("completed"), _stage("failed")]) == "failed"
    assert compute_workflow_rollup_status([_stage("pending"), _stage("in_progress")]) == "in_progress"
    assert (
        compute_workflow_rollup_status([_stage("completed"), _stage("awaiting_approval")])
        == "in_progress"
    )
    assert compute_workflow_rollup_status([_stage("completed"), _stage("pending")]) == "in_progress"
    assert (
        compute_workflow_rollup_status([_stage("completed"), _stage("skipped", is_required=False)])
        == "completed"
    )
    assert (
        compute_workflow_rollup_status([_stage("completed"), _stage("pending", is_required=False)])
        == "in_progress"
    )


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "   ",
        "javascript:alert(1)",
        "ftp://example.com/video.mp4",
        "file:///etc/passwd",
        "not-a-url",
        "https://",
    ],
)
def test_validate_http_url_rejects_unsafe_or_invalid_values(bad_url: str) -> None:
    with pytest.raises(ValueError):
        validate_http_url(bad_url)


def test_validate_http_url_accepts_http_and_https() -> None:
    assert validate_http_url("https://youtu.be/abc123") == "https://youtu.be/abc123"
    assert validate_http_url("  http://example.com/v/1  ") == "http://example.com/v/1"


# ---------------------------------------------------------------------------
# OpenAPI & initiation tests
# ---------------------------------------------------------------------------


def test_openapi_registers_pipeline_endpoints(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]
    assert "post" in paths["/api/pipeline/content-pieces/{content_piece_id}/initiate"]
    assert "post" in paths["/api/pipeline/runs/{run_id}/vision-review"]
    assert "get" in paths["/api/pipeline/runs/{run_id}"]
    assert "get" in paths["/api/pipeline/content-pieces/{content_piece_id}"]
    assert "patch" in paths["/api/pipeline/runs/{run_id}/stages/{stage_instance_id}"]
    assert "post" in paths["/api/pipeline/runs/{run_id}/publish"]


def test_initiate_validation_failures_leave_no_orphans(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    missing_piece = client.post("/api/pipeline/content-pieces/9999/initiate", json={})
    assert missing_piece.status_code == 404

    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"], content_type="long_form")

    # Missing active workflow template must fail cleanly with zero created rows.
    no_template = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"notes": "Should not create orphans"},
    )
    assert no_template.status_code == 422

    # Inactive template must be rejected.
    inactive = _create_template(client, content_type="long_form", name="Inactive", is_active=False)
    bad_inactive = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"template_id": inactive["id"]},
    )
    assert bad_inactive.status_code == 422

    # Content-type mismatch must be rejected.
    short_tpl = _create_template(client, content_type="short", name="Short Only")
    mismatch = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"template_id": short_tpl["id"]},
    )
    assert mismatch.status_code == 422

    with db_session_factory() as db:
        assert db.execute(select(func.count()).select_from(ProductionRun)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(WorkflowInstance)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(Project)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 0
        assert db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 0


@pytest.mark.parametrize(
    ("content_type", "expected_type", "expected_ratio"),
    [
        ("long_form", "full_video", "16:9"),
        ("short", "short", "9:16"),
        ("demo", "full_video", "16:9"),
    ],
)
def test_initiate_maps_content_type_and_is_idempotent(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
    content_type: str,
    expected_type: str,
    expected_ratio: str,
) -> None:
    topic = _create_topic(client, title=f"Topic {content_type}")
    piece = _create_content_piece(
        client,
        topic["id"],
        title=f"Piece {content_type}",
        content_type=content_type,
        status="idea",
    )
    _create_template(client, content_type=content_type, name=f"Tpl {content_type}")

    payload = {
        "run_number": 1,
        "notes": "Kickoff run",
        "schedule_start_at": "2027-01-10T10:00:00Z",
        "schedule_end_at": "2027-01-10T12:00:00Z",
        "target_publish_at": "2027-01-15T16:00:00Z",
        "timezone": "UTC",
    }
    first = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=payload)
    assert first.status_code == 201, first.text
    view = first.json()

    assert view["content_piece"]["status"] == "in_production"
    assert view["deliverable"]["deliverable_type"] == expected_type
    assert view["deliverable"]["aspect_ratio"] == expected_ratio
    assert view["primary_link"]["role"] == "primary"
    assert view["workflow_rollup_status"] == "pending"
    assert len(view["calendar_events"]) == 2
    assert {ev["event_type"] for ev in view["calendar_events"]} == {"production", "publishing"}
    assert view["can_publish"] is False

    # Replay by run_number -> 200 OK, zero duplicate records.
    replay_num = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=payload)
    assert replay_num.status_code == 200, replay_num.text
    assert replay_num.json()["production_run"]["id"] == view["production_run"]["id"]
    assert replay_num.json()["project"]["id"] == view["project"]["id"]
    assert replay_num.json()["deliverable"]["id"] == view["deliverable"]["id"]

    # Replay by production_run_id -> 200 OK, zero duplicate records.
    replay_id = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"production_run_id": view["production_run"]["id"]},
    )
    assert replay_id.status_code == 200, replay_id.text

    with db_session_factory() as db:
        assert db.execute(select(func.count()).select_from(ProductionRun)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(WorkflowInstance)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


# ---------------------------------------------------------------------------
# Vision Review, stage roll-up, approval gates, and publishing lifecycle
# ---------------------------------------------------------------------------


def test_full_manual_pipeline_with_vision_review_gates_and_publish(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client)
    piece = _create_content_piece(client, topic["id"])
    _create_template(client, content_type="long_form", with_approval_and_publish=True)

    init_resp = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={
            "target_publish_at": "2027-02-01T15:00:00Z",
            "timezone": "UTC",
        },
    )
    assert init_resp.status_code == 201, init_resp.text
    view = init_resp.json()
    run_id = view["production_run"]["id"]
    project_id = view["project"]["id"]
    deliverable_id = view["deliverable"]["id"]

    # Vision Review requires project recordings.
    no_recs = client.post(f"/api/pipeline/runs/{run_id}/vision-review", json={})
    assert no_recs.status_code == 422

    # Attach rec1 to project, keep rec2 unattached (cross-project guard).
    rec1 = _create_recording(client, "attached.mp4")
    rec2 = _create_recording(client, "other.mp4")
    attach = client.post(
        f"/api/gamecut/projects/{project_id}/recordings",
        json={"recording_id": rec1["id"], "role": "primary"},
    )
    assert attach.status_code == 201, attach.text

    bad_rec = client.post(
        f"/api/pipeline/runs/{run_id}/vision-review",
        json={"recording_ids": [rec2["id"]]},
    )
    assert bad_rec.status_code == 422

    vr_resp = client.post(
        f"/api/pipeline/runs/{run_id}/vision-review",
        json={"instructions": "Trim intro pause"},
    )
    assert vr_resp.status_code == 201, vr_resp.text
    vr_view = vr_resp.json()
    review_id = vr_view["vision_review"]["id"]
    assert vr_view["primary_link"]["vision_review_id"] == review_id
    assert vr_view["project"]["status"] == "in_review"
    assert vr_view["deliverable"]["lifecycle"] == "in_review"

    # Duplicate Vision Review creation must return 409.
    dup_vr = client.post(f"/api/pipeline/runs/{run_id}/vision-review", json={})
    assert dup_vr.status_code == 409

    # Add a pending proposed edit -> publishing must remain blocked.
    edit_resp = client.post(
        f"/api/gamecut/vision-review/reviews/{review_id}/edits",
        json={
            "recording_id": rec1["id"],
            "source": "manual",
            "action": "trim",
            "title": "Trim cold open",
            "start_seconds": 0.0,
            "end_seconds": 5.0,
        },
    )
    assert edit_resp.status_code == 201, edit_resp.text
    edit_id = edit_resp.json()["id"]

    # Reject unsafe external URLs before checking domain gates.
    unsafe_url = client.post(
        f"/api/pipeline/runs/{run_id}/publish",
        json={
            "external_url": "javascript:alert(1)",
            "external_video_id": "vid-123",
        },
    )
    assert unsafe_url.status_code == 422

    # Blocked by pending edit + unapproved review + unapproved approval stage.
    blocked_publish = client.post(
        f"/api/pipeline/runs/{run_id}/publish",
        json={
            "external_url": "https://youtu.be/vid-123",
            "external_video_id": "vid-123",
        },
    )
    assert blocked_publish.status_code == 422

    # Unified read endpoints expose blockers honestly.
    run_read = client.get(f"/api/pipeline/runs/{run_id}")
    assert run_read.status_code == 200
    assert run_read.json()["can_publish"] is False
    assert len(run_read.json()["publish_blockers"]) >= 2

    piece_read = client.get(f"/api/pipeline/content-pieces/{piece['id']}")
    assert piece_read.status_code == 200
    assert piece_read.json()["total_runs"] == 1
    assert piece_read.json()["runs"][0]["production_run"]["id"] == run_id

    # Advance publishing stage before gates pass -> blocked (422).
    publishing_stage = _stage_by_key(vr_view, "publishing")
    blocked_stage = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{publishing_stage['id']}",
        json={"status": "in_progress"},
    )
    assert blocked_stage.status_code == 422

    # Approve the proposed edit (moves VisionReview lifecycle to 'approved').
    approve_edit = client.patch(
        f"/api/gamecut/vision-review/reviews/{review_id}/edits/{edit_id}",
        json={"approval_status": "approved"},
    )
    assert approve_edit.status_code == 200, approve_edit.text

    # Complete script -> approval (awaiting_approval -> completed).
    script_stage = _stage_by_key(vr_view, "script")
    approval_stage = _stage_by_key(vr_view, "approval")

    r = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{script_stage['id']}",
        json={"status": "in_progress"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["workflow_rollup_status"] == "in_progress"
    assert r.json()["production_run"]["status"] == "in_progress"

    r = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{script_stage['id']}",
        json={"status": "completed"},
    )
    assert r.status_code == 200, r.text

    r = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{approval_stage['id']}",
        json={"status": "in_progress"},
    )
    assert r.status_code == 200, r.text
    r = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{approval_stage['id']}",
        json={"status": "awaiting_approval"},
    )
    assert r.status_code == 200, r.text
    # Still blocked until human approval stage is completed.
    still_blocked = client.post(
        f"/api/pipeline/runs/{run_id}/publish",
        json={"external_url": "https://youtu.be/vid-123", "external_video_id": "vid-123"},
    )
    assert still_blocked.status_code == 422

    r = client.patch(
        f"/api/pipeline/runs/{run_id}/stages/{approval_stage['id']}",
        json={"status": "completed"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["can_publish"] is True
    assert r.json()["publish_blockers"] == []

    # Publish succeeds now!
    publish = client.post(
        f"/api/pipeline/runs/{run_id}/publish",
        json={
            "external_url": "https://youtu.be/vid-123",
            "external_video_id": "vid-123",
            "published_at": "2027-02-01T15:30:00Z",
        },
    )
    assert publish.status_code == 200, publish.text
    pub_view = publish.json()

    assert pub_view["deliverable"]["lifecycle"] == "published"
    assert pub_view["deliverable"]["review_done"] is True
    assert pub_view["deliverable"]["external_url"] == "https://youtu.be/vid-123"
    assert pub_view["deliverable"]["external_video_id"] == "vid-123"
    assert pub_view["content_piece"]["status"] == "published"
    assert pub_view["workflow_rollup_status"] == "completed"
    assert pub_view["production_run"]["status"] == "completed"
    assert pub_view["can_publish"] is False
    assert _stage_by_key(pub_view, "publishing")["status"] == "completed"

    publishing_events = [
        ev for ev in pub_view["calendar_events"] if ev["event_type"] == "publishing"
    ]
    assert len(publishing_events) == 1
    assert publishing_events[0]["status"] == "completed"
    assert publishing_events[0]["external_url"] == "https://youtu.be/vid-123"

    # Duplicate publish must return 409.
    dup_publish = client.post(
        f"/api/pipeline/runs/{run_id}/publish",
        json={"external_url": "https://youtu.be/vid-999", "external_video_id": "vid-999"},
    )
    assert dup_publish.status_code == 409

    with db_session_factory() as db:
        events = list(db.execute(select(WorkflowActivityEvent.event_type)).scalars().all())
        assert "pipeline_initiated" in events
        assert "vision_review_linked" in events
        assert "deliverable_published" in events
        assert db.execute(select(func.count()).select_from(VisionReview)).scalar_one() == 1
        assert db.get(Deliverable, deliverable_id).lifecycle == "published"


# ---------------------------------------------------------------------------
# Initiation partial-failure recovery & retry idempotency tests
# ---------------------------------------------------------------------------


def _seed_run_and_workflow(
    db: Session,
    *,
    content_piece_id: int,
    template_id: int,
    run_number: int = 1,
) -> tuple[ProductionRun, WorkflowInstance]:
    run = content_service.create_production_run(
        db,
        content_piece_id,
        ProductionRunCreate(run_number=run_number, status="pending"),
    )
    workflow = workflow_service.create_workflow_for_production_run(db, run.id, template_id)
    return run, workflow


def test_initiate_rolls_back_project_and_deliverable_when_link_commit_fails(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client, title="Atomic Rollback Topic")
    piece = _create_content_piece(client, topic["id"], title="Atomic Rollback Piece", status="planned")
    _create_template(client, content_type="long_form", name="Atomic Tpl")

    def _fail_on_pipeline_link(session: Session, _flush_context: object, _instances: object) -> None:
        if any(isinstance(obj, PipelineLink) for obj in session.new):
            raise RuntimeError("Injected PipelineLink persistence failure")

    event.listen(Session, "before_flush", _fail_on_pipeline_link)
    try:
        with db_session_factory() as db:
            with pytest.raises(RuntimeError, match="Injected PipelineLink persistence failure"):
                orchestration_service.initiate_production(
                    db,
                    piece["id"],
                    PipelineInitiateRequest(
                        run_number=1,
                        schedule_start_at=datetime(2027, 3, 1, 10, 0, tzinfo=timezone.utc),
                        schedule_end_at=datetime(2027, 3, 1, 12, 0, tzinfo=timezone.utc),
                        target_publish_at=datetime(2027, 3, 5, 16, 0, tzinfo=timezone.utc),
                    ),
                )
    finally:
        event.remove(Session, "before_flush", _fail_on_pipeline_link)

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(ProductionRun)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(WorkflowInstance)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 0
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 0
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 0
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 0
        assert check_db.get(ContentPiece, piece["id"]).status == "planned"
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert "pipeline_initiated" not in activity_types

    retry_payload = {
        "run_number": 1,
        "schedule_start_at": "2027-03-01T10:00:00Z",
        "schedule_end_at": "2027-03-01T12:00:00Z",
        "target_publish_at": "2027-03-05T16:00:00Z",
    }
    retry = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=retry_payload)
    assert retry.status_code == 201, retry.text
    assert retry.json()["content_piece"]["status"] == "in_production"
    assert len(retry.json()["calendar_events"]) == 2

    replay = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=retry_payload)
    assert replay.status_code == 200, replay.text

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(ProductionRun)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(WorkflowInstance)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


def test_initiate_recovers_orphan_project_and_deliverable_without_duplicates(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client, title="Orphan Recovery Topic")
    piece = _create_content_piece(client, topic["id"], title="Orphan Recovery Piece", status="idea")
    template = _create_template(client, content_type="long_form", name="Orphan Tpl")

    with db_session_factory() as db:
        run, _ = _seed_run_and_workflow(
            db,
            content_piece_id=piece["id"],
            template_id=template["id"],
            run_number=1,
        )
        orphan_project = Project(
            name=f"{piece['title']} (Run 1)",
            slug=f"ca-cp{piece['id']}-r1-run{run.id}",
            status="draft",
        )
        db.add(orphan_project)
        db.flush()

        # Non-primary deliverable with lower sort_order must NOT be adopted as primary.
        non_primary_deliverable = Deliverable(
            project_id=orphan_project.id,
            title="Derived Video",
            deliverable_type="full_video",
            aspect_ratio="16:9",
            lifecycle="planned",
            platform="youtube",
            sort_order=0,
        )
        orphan_deliverable = Deliverable(
            project_id=orphan_project.id,
            title=piece["title"],
            deliverable_type="full_video",
            aspect_ratio="16:9",
            lifecycle="planned",
            platform="youtube",
            sort_order=1,
        )
        db.add_all([non_primary_deliverable, orphan_deliverable])
        db.flush()
        db.add(
            PipelineLink(
                content_piece_id=piece["id"],
                production_run_id=run.id,
                gamecut_project_id=orphan_project.id,
                gamecut_deliverable_id=non_primary_deliverable.id,
                role="derived_short",
            )
        )
        db.commit()
        run_id = run.id
        orphan_project_id = orphan_project.id
        orphan_deliverable_id = orphan_deliverable.id

    payload = {
        "production_run_id": run_id,
        "schedule_start_at": "2027-04-01T09:00:00Z",
        "target_publish_at": "2027-04-05T15:00:00Z",
    }
    resp = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=payload)
    assert resp.status_code == 201, resp.text
    view = resp.json()
    assert view["project"]["id"] == orphan_project_id
    assert view["deliverable"]["id"] == orphan_deliverable_id
    assert view["primary_link"]["gamecut_project_id"] == orphan_project_id
    assert view["primary_link"]["gamecut_deliverable_id"] == orphan_deliverable_id
    assert view["content_piece"]["status"] == "in_production"
    assert len(view["calendar_events"]) == 2

    replay = client.post(f"/api/pipeline/content-pieces/{piece['id']}/initiate", json=payload)
    assert replay.status_code == 200, replay.text

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 2
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 2
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


def test_initiate_recovers_orphan_project_without_deliverable(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client, title="Project Only Orphan Topic")
    piece = _create_content_piece(client, topic["id"], title="Project Only Orphan", status="planned")
    template = _create_template(client, content_type="long_form", name="Project Only Tpl")

    with db_session_factory() as db:
        run, _ = _seed_run_and_workflow(
            db,
            content_piece_id=piece["id"],
            template_id=template["id"],
            run_number=1,
        )
        orphan_project = Project(
            name=f"{piece['title']} (Run 1)",
            slug=f"ca-cp{piece['id']}-r1-run{run.id}",
            status="draft",
        )
        db.add(orphan_project)
        db.commit()
        orphan_project_id = orphan_project.id

    resp = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"run_number": 1},
    )
    assert resp.status_code == 201, resp.text
    view = resp.json()
    assert view["project"]["id"] == orphan_project_id
    assert view["content_piece"]["status"] == "in_production"

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


@pytest.mark.parametrize("link_mode", ["project_only", "deliverable_only"])
def test_initiate_repairs_partial_primary_links(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
    link_mode: str,
) -> None:
    topic = _create_topic(client, title=f"Partial Link {link_mode}")
    piece = _create_content_piece(
        client,
        topic["id"],
        title=f"Partial Piece {link_mode}",
        status="planned",
    )
    template = _create_template(client, content_type="long_form", name=f"Partial Tpl {link_mode}")

    with db_session_factory() as db:
        run, _ = _seed_run_and_workflow(
            db,
            content_piece_id=piece["id"],
            template_id=template["id"],
            run_number=1,
        )
        project = Project(
            name=f"{piece['title']} (Run 1)",
            slug=f"ca-cp{piece['id']}-r1-run{run.id}",
            status="draft",
        )
        db.add(project)
        db.flush()
        deliverable = Deliverable(
            project_id=project.id,
            title=piece["title"],
            deliverable_type="full_video",
            aspect_ratio="16:9",
            lifecycle="planned",
            platform="youtube",
        )
        db.add(deliverable)
        db.flush()
        db.add(
            PipelineLink(
                content_piece_id=piece["id"],
                production_run_id=run.id,
                gamecut_project_id=project.id if link_mode == "project_only" else None,
                gamecut_deliverable_id=deliverable.id if link_mode == "deliverable_only" else None,
                role="primary",
            )
        )
        db.commit()
        run_id = run.id
        project_id = project.id
        deliverable_id = deliverable.id

    resp = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"production_run_id": run_id},
    )
    assert resp.status_code == 201, resp.text
    view = resp.json()
    assert view["project"]["id"] == project_id
    assert view["deliverable"]["id"] == deliverable_id
    assert view["primary_link"]["gamecut_project_id"] == project_id
    assert view["primary_link"]["gamecut_deliverable_id"] == deliverable_id
    assert view["content_piece"]["status"] == "in_production"

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


def test_initiate_retry_reconciles_missing_side_effects_without_duplicates(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client, title="Reconcile Side Effects Topic")
    piece = _create_content_piece(client, topic["id"], title="Reconcile Piece", status="planned")
    _create_template(client, content_type="long_form", name="Reconcile Tpl")

    first = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={
            "run_number": 1,
            "schedule_start_at": "2027-05-01T10:00:00Z",
            "target_publish_at": "2027-05-10T16:00:00Z",
        },
    )
    assert first.status_code == 201, first.text
    run_id = first.json()["production_run"]["id"]

    # Simulate partial side-effect failures on an already-linked run.
    with db_session_factory() as db:
        db.get(ContentPiece, piece["id"]).status = "planned"
        db.execute(delete(CalendarEvent).where(CalendarEvent.event_type == "publishing"))
        db.execute(
            delete(WorkflowActivityEvent).where(
                WorkflowActivityEvent.event_type == "pipeline_initiated"
            )
        )
        db.commit()

    # Retry with a shifted production timestamp to ensure existing event_type is not duplicated.
    reconcile = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={
            "production_run_id": run_id,
            "schedule_start_at": "2027-05-02T11:00:00Z",
            "target_publish_at": "2027-05-10T16:00:00Z",
        },
    )
    assert reconcile.status_code == 200, reconcile.text
    reconcile_view = reconcile.json()
    assert reconcile_view["content_piece"]["status"] == "in_production"
    assert len(reconcile_view["calendar_events"]) == 2
    assert {ev["event_type"] for ev in reconcile_view["calendar_events"]} == {
        "production",
        "publishing",
    }

    # Terminal/later ContentPiece statuses must never be downgraded on replay.
    with db_session_factory() as db:
        db.get(ContentPiece, piece["id"]).status = "published"
        db.commit()

    after_publish = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={
            "production_run_id": run_id,
            "schedule_start_at": "2027-05-01T10:00:00Z",
            "target_publish_at": "2027-05-10T16:00:00Z",
        },
    )
    assert after_publish.status_code == 200, after_publish.text
    assert after_publish.json()["content_piece"]["status"] == "published"

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


def test_initiate_recovers_after_calendar_and_activity_failures(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    topic = _create_topic(client, title="Side Effect Failure Topic")
    piece = _create_content_piece(client, topic["id"], title="Side Effect Piece", status="idea")
    _create_template(client, content_type="long_form", name="Side Effect Tpl")

    real_create_source_event = orchestration_service.calendar_event_service.create_source_event
    call_count = 0

    def _fail_second_calendar_event(*args: object, **kwargs: object) -> CalendarEvent:
        nonlocal call_count
        call_count += 1
        if call_count == 2:
            raise RuntimeError("Calendar publishing outage")
        return real_create_source_event(*args, **kwargs)

    monkeypatch.setattr(
        orchestration_service.calendar_event_service,
        "create_source_event",
        _fail_second_calendar_event,
    )

    request_payload = PipelineInitiateRequest(
        run_number=1,
        schedule_start_at=datetime(2027, 6, 1, 10, 0, tzinfo=timezone.utc),
        schedule_end_at=datetime(2027, 6, 1, 12, 0, tzinfo=timezone.utc),
        target_publish_at=datetime(2027, 6, 5, 16, 0, tzinfo=timezone.utc),
    )

    with db_session_factory() as db:
        with pytest.raises(RuntimeError, match="Calendar publishing outage"):
            orchestration_service.initiate_production(db, piece["id"], request_payload)

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        assert check_db.get(ContentPiece, piece["id"]).status == "in_production"
        event_types = list(check_db.execute(select(CalendarEvent.event_type)).scalars().all())
        assert event_types == ["production"]
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert "pipeline_initiated" not in activity_types

    # Restore calendar service, now inject failure on pipeline_initiated activity insert.
    monkeypatch.setattr(
        orchestration_service.calendar_event_service,
        "create_source_event",
        real_create_source_event,
    )

    def _fail_on_initiated_activity(
        session: Session,
        _flush_context: object,
        _instances: object,
    ) -> None:
        if any(
            isinstance(obj, WorkflowActivityEvent) and obj.event_type == "pipeline_initiated"
            for obj in session.new
        ):
            raise RuntimeError("Activity commit outage")

    event.listen(Session, "before_flush", _fail_on_initiated_activity)
    try:
        with db_session_factory() as db:
            with pytest.raises(RuntimeError, match="Activity commit outage"):
                orchestration_service.initiate_production(db, piece["id"], request_payload)
    finally:
        event.remove(Session, "before_flush", _fail_on_initiated_activity)

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert "pipeline_initiated" not in activity_types

    # Final retry succeeds with 200 OK and completes the missing activity event once.
    final = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={
            "run_number": 1,
            "schedule_start_at": "2027-06-01T10:00:00Z",
            "schedule_end_at": "2027-06-01T12:00:00Z",
            "target_publish_at": "2027-06-05T16:00:00Z",
        },
    )
    assert final.status_code == 200, final.text

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(CalendarEvent)).scalar_one() == 2
        activity_types = list(
            check_db.execute(select(WorkflowActivityEvent.event_type)).scalars().all()
        )
        assert activity_types.count("pipeline_initiated") == 1


def test_initiate_adopts_winner_on_concurrent_pipeline_link_integrity_error(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    topic = _create_topic(client, title="Race Winner Topic")
    piece = _create_content_piece(client, topic["id"], title="Race Winner Piece", status="planned")
    _create_template(client, content_type="long_form", name="Race Tpl")

    first = client.post(
        f"/api/pipeline/content-pieces/{piece['id']}/initiate",
        json={"run_number": 1},
    )
    assert first.status_code == 201, first.text
    view = first.json()
    run_id = view["production_run"]["id"]
    winner_project_id = view["project"]["id"]
    winner_deliverable_id = view["deliverable"]["id"]

    # Pass stale empty link state so SQLite raises a real IntegrityError on uq_pipeline_links_run_primary.
    with db_session_factory() as db:
        piece_obj = db.get(ContentPiece, piece["id"])
        run_obj = db.get(ProductionRun, run_id)
        project_id, deliverable_id, mutated = orchestration_service._ensure_gamecut_and_primary_link(
            db,
            piece=piece_obj,
            run=run_obj,
            existing_links=[],
            primary_link=None,
            payload=PipelineInitiateRequest(run_number=1),
        )

    assert project_id == winner_project_id
    assert deliverable_id == winner_deliverable_id
    assert mutated is False

    with db_session_factory() as check_db:
        assert check_db.execute(select(func.count()).select_from(Project)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(Deliverable)).scalar_one() == 1
        assert check_db.execute(select(func.count()).select_from(PipelineLink)).scalar_one() == 1

