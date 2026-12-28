from __future__ import annotations

from collections.abc import Generator

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.session import get_db
from app.main import create_app


def _create_recording(
    client: TestClient,
    *,
    filename: str = "clip.mp4",
    relative_path: str | None = None,
    duration_seconds: float = 120.0,
    availability: str = "available",
) -> dict:
    resp = client.post(
        "/api/gamecut/recordings",
        json={
            "filename": filename,
            "relative_path": relative_path or filename,
            "duration_seconds": duration_seconds,
            "availability": availability,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_create_single_and_multi_video_review_lifecycle(client: TestClient) -> None:
    rec1 = _create_recording(client, filename="match_1.mp4")
    rec2 = _create_recording(client, filename="match_2.mp4")

    # Single-video Review with AI disabled -> manual_review / disabled
    single = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Solo Boss Run",
            "recording_ids": [rec1["id"]],
            "ai_review_enabled": False,
            "instructions": "Keep only clean boss phases.",
        },
    )
    assert single.status_code == 201, single.text
    single_data = single.json()
    assert single_data["name"] == "Solo Boss Run"
    assert single_data["ai_review_enabled"] is False
    assert single_data["ai_analysis_status"] == "disabled"
    assert single_data["lifecycle_status"] == "manual_review"
    assert single_data["recording_count"] == 1
    assert [r["recording_id"] for r in single_data["recordings"]] == [rec1["id"]]
    assert single_data["proposed_edits"] == []
    assert single_data["proposed_edit_count"] == 0
    assert single_data["approval_progress_pct"] == 0

    # Multi-video Review with AI enabled -> queued_for_ai / queued (no fake AI edits)
    multi = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Championship Highlight Pack",
            "recording_ids": [rec2["id"], rec1["id"]],
            "ai_review_enabled": True,
            "instructions": "Find comeback moments across both matches.",
        },
    )
    assert multi.status_code == 201, multi.text
    multi_data = multi.json()
    assert multi_data["ai_review_enabled"] is True
    assert multi_data["ai_analysis_status"] == "queued"
    assert multi_data["lifecycle_status"] == "queued_for_ai"
    assert multi_data["recording_count"] == 2
    assert [r["recording_id"] for r in multi_data["recordings"]] == [rec2["id"], rec1["id"]]
    assert [r["sort_order"] for r in multi_data["recordings"]] == [0, 1]
    assert multi_data["proposed_edits"] == []

    # Filtering & retrieval
    queued_list = client.get(
        "/api/gamecut/vision-review/reviews",
        params={"ai_analysis_status": "queued"},
    )
    assert queued_list.status_code == 200
    assert queued_list.json()["total"] == 1
    assert queued_list.json()["items"][0]["id"] == multi_data["id"]

    fetched = client.get(f"/api/gamecut/vision-review/reviews/{multi_data['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["recording_count"] == 2


def test_review_validation_rejects_invalid_and_unavailable_recordings(
    client: TestClient,
) -> None:
    avail_rec = _create_recording(client, filename="ok.mp4", availability="available")
    missing_rec = _create_recording(client, filename="gone.mp4", availability="missing")
    offline_rec = _create_recording(client, filename="unplugged.mp4", availability="offline")

    # Empty recording_ids
    empty_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "Empty", "recording_ids": []},
    )
    assert empty_resp.status_code == 422

    # Blank name
    blank_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "   ", "recording_ids": [avail_rec["id"]]},
    )
    assert blank_resp.status_code == 422

    # Duplicate recording IDs
    dup_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "Dup", "recording_ids": [avail_rec["id"], avail_rec["id"]]},
    )
    assert dup_resp.status_code == 422

    # Missing/nonexistent recording ID -> 404
    not_found_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "Unknown", "recording_ids": [999999]},
    )
    assert not_found_resp.status_code == 404

    # Unavailable recording (missing / offline) -> 422
    for bad_rec in (missing_rec, offline_rec):
        unavail_resp = client.post(
            "/api/gamecut/vision-review/reviews",
            json={"name": "Bad Media", "recording_ids": [bad_rec["id"]]},
        )
        assert unavail_resp.status_code == 422

    # Soft-deleted recording -> 404
    del_resp = client.delete(f"/api/gamecut/recordings/{avail_rec['id']}")
    assert del_resp.status_code in {200, 204}
    deleted_check = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "Deleted Rec", "recording_ids": [avail_rec["id"]]},
    )
    assert deleted_check.status_code == 404


def test_individual_proposed_edits_and_approval_independence(client: TestClient) -> None:
    rec1 = _create_recording(client, filename="ep1.mp4")
    rec2 = _create_recording(client, filename="ep2.mp4")
    other_rec = _create_recording(client, filename="other.mp4")

    review = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Dual Episode Edit",
            "recording_ids": [rec1["id"], rec2["id"]],
            "ai_review_enabled": False,
        },
    ).json()
    rid = review["id"]

    # Reject edit referencing recording not attached to this Review
    bad_edit = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={
            "recording_id": other_rec["id"],
            "title": "Unattached cut",
            "action": "cut",
            "start_seconds": 5.0,
            "end_seconds": 15.0,
        },
    )
    assert bad_edit.status_code == 422

    # Reject inverted time range
    bad_range = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={
            "recording_id": rec1["id"],
            "title": "Inverted",
            "action": "trim",
            "start_seconds": 30.0,
            "end_seconds": 10.0,
        },
    )
    assert bad_range.status_code == 422

    e1 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={
            "recording_id": rec1["id"],
            "title": "Keep opening duel",
            "action": "keep",
            "start_seconds": 12.0,
            "end_seconds": 48.0,
        },
    ).json()
    e2 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={
            "recording_id": rec2["id"],
            "title": "Trim loading screen",
            "action": "remove",
            "start_seconds": 0.0,
            "end_seconds": 18.0,
        },
    ).json()
    assert e1["approval_status"] == "pending"
    assert e2["approval_status"] == "pending"

    # Approving edit 1 must NOT affect edit 2
    upd1 = client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{e1['id']}",
        json={"approval_status": "approved"},
    )
    assert upd1.status_code == 200
    assert upd1.json()["approval_status"] == "approved"

    detail = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert detail["lifecycle_status"] == "in_review"
    assert detail["approved_edit_count"] == 1
    assert detail["pending_edit_count"] == 1
    assert detail["rejected_edit_count"] == 0
    assert detail["approval_progress_pct"] == 50

    statuses = {e["id"]: e["approval_status"] for e in detail["proposed_edits"]}
    assert statuses == {e1["id"]: "approved", e2["id"]: "pending"}


def test_edit_plan_revisions_concurrency_and_immutability(client: TestClient) -> None:
    rec = _create_recording(client, filename="rev.mp4")
    review = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Revision Test",
            "recording_ids": [rec["id"]],
            "instructions": "Initial instructions",
        },
    ).json()
    rid = review["id"]

    edit = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={
            "recording_id": rec["id"],
            "title": "Highlight clutch",
            "action": "highlight",
            "start_seconds": 60.0,
            "end_seconds": 90.0,
        },
    ).json()

    rev1 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={"expected_sha256": None, "summary_note": "Initial edit plan"},
    )
    assert rev1.status_code == 201, rev1.text
    rev1_data = rev1.json()
    assert rev1_data["revision_number"] == 1
    assert rev1_data["parent_sha256"] is None
    assert rev1_data["plan_json"]["proposed_edits"][0]["approval_status"] == "pending"

    # Stale SHA conflict -> 409
    conflict = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={"expected_sha256": None, "summary_note": "Stale save"},
    )
    assert conflict.status_code == 409

    # Approve edit and save rev 2
    client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{edit['id']}",
        json={"approval_status": "approved"},
    )
    rev2 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={
            "expected_sha256": rev1_data["sha256"],
            "source": "approval_update",
            "summary_note": "Approved clutch highlight",
        },
    )
    assert rev2.status_code == 201
    assert rev2.json()["revision_number"] == 2
    assert rev2.json()["parent_sha256"] == rev1_data["sha256"]

    # Rev 1 snapshot remains immutable
    old_rev1 = client.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions/1").json()
    assert old_rev1["sha256"] == rev1_data["sha256"]
    assert old_rev1["plan_json"]["proposed_edits"][0]["approval_status"] == "pending"

    rev_list = client.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions").json()
    assert [r["revision_number"] for r in rev_list] == [2, 1]


def test_review_persistence_survives_app_restart(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    def _make_client() -> Generator[TestClient, None, None]:
        app = create_app(test_settings)

        def _override_get_db() -> Generator[Session, None, None]:
            db = db_session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_get_db
        with TestClient(app) as tc:
            yield tc
        app.dependency_overrides.clear()

    gen1 = _make_client()
    client1 = next(gen1)
    rec = _create_recording(client1, filename="persist.mp4")
    created = client1.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Persistent Review",
            "recording_ids": [rec["id"]],
            "ai_review_enabled": True,
            "instructions": "Wait for local worker",
        },
    ).json()
    try:
        next(gen1)
    except StopIteration:
        pass

    gen2 = _make_client()
    client2 = next(gen2)
    loaded = client2.get(f"/api/gamecut/vision-review/reviews/{created['id']}")
    assert loaded.status_code == 200
    assert loaded.json()["name"] == "Persistent Review"
    assert loaded.json()["ai_analysis_status"] == "queued"
    assert loaded.json()["lifecycle_status"] == "queued_for_ai"
    assert loaded.json()["recording_count"] == 1
    try:
        next(gen2)
    except StopIteration:
        pass
