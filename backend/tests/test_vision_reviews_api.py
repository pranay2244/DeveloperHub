from __future__ import annotations

from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.modules.gamecut.models import ProductionJob
from app.modules.gamecut.services import review_service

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


def test_create_single_and_multi_video_review_lifecycle(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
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

    # AI-enabled multi-video reviews enqueue one real plan job per attached recording.
    with db_session_factory() as db:
        ai_jobs = list(
            db.execute(
                select(ProductionJob)
                .where(ProductionJob.vision_review_id == multi_data["id"])
                .order_by(ProductionJob.sort_order.asc())
            ).scalars().all()
        )
        assert len(ai_jobs) == 2
        assert all(job.production_id is None for job in ai_jobs)
        assert all(job.job_type == "plan" and job.status == "queued" for job in ai_jobs)
        assert [job.payload_json["recording_id"] for job in ai_jobs] == [rec2["id"], rec1["id"]]

    # Queue endpoint is idempotent while this generation is already active.
    queued_again = client.post(f"/api/gamecut/vision-review/reviews/{multi_data['id']}/analyze")
    assert queued_again.status_code == 202, queued_again.text
    assert queued_again.json()["ai_analysis_status"] == "queued"
    with db_session_factory() as db:
        assert db.scalar(
            select(ProductionJob.id).where(
                ProductionJob.vision_review_id == multi_data["id"],
                ProductionJob.status == "queued",
            )
        ) is not None
        assert len(
            db.execute(
                select(ProductionJob.id).where(ProductionJob.vision_review_id == multi_data["id"])
            ).scalars().all()
        ) == 2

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

    # Adding an edit automatically records rev 1 in immutable history
    rev_after_add = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert rev_after_add["current_revision_number"] == 1
    sha_after_add = rev_after_add["current_revision_sha256"]
    assert sha_after_add is not None

    rev_manual = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={"expected_sha256": sha_after_add, "summary_note": "Initial edit plan"},
    )
    assert rev_manual.status_code == 201, rev_manual.text
    rev_manual_data = rev_manual.json()
    assert rev_manual_data["revision_number"] == 2
    assert rev_manual_data["parent_sha256"] == sha_after_add
    assert rev_manual_data["plan_json"]["proposed_edits"][0]["approval_status"] == "pending"

    # Stale SHA conflict -> 409
    conflict = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={"expected_sha256": None, "summary_note": "Stale save"},
    )
    assert conflict.status_code == 409

    # Approving the sole edit auto-transitions to approved & auto-records rev 3
    approve_resp = client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{edit['id']}",
        json={
            "approval_status": "approved",
            "expected_sha256": rev_manual_data["sha256"],
        },
    )
    assert approve_resp.status_code == 200
    after_approve = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert after_approve["lifecycle_status"] == "approved"
    assert after_approve["render_status"] == "not_started"
    assert after_approve["current_revision_number"] == 3

    rev_final = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/revisions",
        json={
            "expected_sha256": after_approve["current_revision_sha256"],
            "source": "approval_update",
            "summary_note": "Approved clutch highlight snapshot",
        },
    )
    assert rev_final.status_code == 201
    assert rev_final.json()["revision_number"] == 4
    assert rev_final.json()["parent_sha256"] == after_approve["current_revision_sha256"]

    # Earlier snapshots remain completely immutable
    old_rev2 = client.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions/2").json()
    assert old_rev2["sha256"] == rev_manual_data["sha256"]
    assert old_rev2["plan_json"]["proposed_edits"][0]["approval_status"] == "pending"
    assert old_rev2["lifecycle_status"] == "in_review"

    rev_list = client.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions").json()
    assert [r["revision_number"] for r in rev_list] == [4, 3, 2, 1]


def test_approval_lifecycle_mixed_reset_pending_guard_and_no_auto_render(
    client: TestClient,
) -> None:
    rec = _create_recording(client, filename="lifecycle.mp4")
    created = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Lifecycle Guard Review",
            "recording_ids": [rec["id"]],
            "ai_review_enabled": True,
            "instructions": "Wait for local worker while doing manual edits",
        },
    ).json()
    rid = created["id"]
    assert created["ai_analysis_status"] == "queued"
    assert created["lifecycle_status"] == "queued_for_ai"
    assert created["render_status"] == "not_started"

    e1 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={"recording_id": rec["id"], "title": "Keep opener", "action": "keep"},
    ).json()
    e2 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={"recording_id": rec["id"], "title": "Drop dead air", "action": "remove"},
    ).json()

    # Cannot explicitly mark ready/approved/rendering while edits are pending
    for blocked in ("approved", "rendering", "rendered"):
        bad = client.patch(
            f"/api/gamecut/vision-review/reviews/{rid}",
            json={"lifecycle_status": blocked},
        )
        assert bad.status_code == 422, f"Expected 422 for {blocked}, got {bad.status_code}"

    # Approve edit 1 -> still in_review because edit 2 is pending
    assert (
        client.patch(
            f"/api/gamecut/vision-review/reviews/{rid}/edits/{e1['id']}",
            json={"approval_status": "approved"},
        ).status_code
        == 200
    )
    mid = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert mid["lifecycle_status"] == "in_review"
    assert mid["approved_edit_count"] == 1
    assert mid["pending_edit_count"] == 1
    assert mid["rejected_edit_count"] == 0
    assert mid["ai_analysis_status"] == "queued"
    assert mid["render_status"] == "not_started"

    # Reject edit 2 -> mixed approved/rejected, ALL edits resolved -> auto-approved, NO auto-render
    assert (
        client.patch(
            f"/api/gamecut/vision-review/reviews/{rid}/edits/{e2['id']}",
            json={"approval_status": "rejected"},
        ).status_code
        == 200
    )
    resolved = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert resolved["lifecycle_status"] == "approved"
    assert resolved["approved_edit_count"] == 1
    assert resolved["rejected_edit_count"] == 1
    assert resolved["pending_edit_count"] == 0
    assert resolved["approval_progress_pct"] == 50
    assert resolved["ai_analysis_status"] == "queued"
    assert resolved["render_status"] == "not_started"

    # No-op PATCH must NOT create a duplicate revision
    rev_count_before_noop = resolved["current_revision_number"]
    noop = client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{e2['id']}",
        json={"approval_status": "rejected"},
    )
    assert noop.status_code == 200
    assert client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()["current_revision_number"] == rev_count_before_noop

    # Reset edit 1 back to pending -> Review returns to in_review
    reset = client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{e1['id']}",
        json={"approval_status": "pending"},
    )
    assert reset.status_code == 200
    after_reset = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert after_reset["lifecycle_status"] == "in_review"
    assert after_reset["pending_edit_count"] == 1
    assert after_reset["render_status"] == "not_started"

    # Re-resolve edit 1 -> approved again, then adding a new pending edit returns to in_review
    client.patch(
        f"/api/gamecut/vision-review/reviews/{rid}/edits/{e1['id']}",
        json={"approval_status": "approved"},
    )
    assert client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()["lifecycle_status"] == "approved"

    e3 = client.post(
        f"/api/gamecut/vision-review/reviews/{rid}/edits",
        json={"recording_id": rec["id"], "title": "Add outro card", "action": "custom"},
    ).json()
    assert e3["approval_status"] == "pending"
    after_new_edit = client.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
    assert after_new_edit["lifecycle_status"] == "in_review"
    assert after_new_edit["pending_edit_count"] == 1

    # Verify full immutable revision history chain
    revisions = client.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions").json()
    asc = list(reversed(revisions))
    assert [r["revision_number"] for r in asc] == list(range(1, len(asc) + 1))
    assert asc[0]["parent_sha256"] is None
    for prev, curr in zip(asc, asc[1:]):
        assert curr["parent_sha256"] == prev["sha256"]
    assert any(r["lifecycle_status"] == "approved" for r in asc)
    assert any(
        r["plan_json"].get("change_event", {}).get("event_type") == "edit_reset"
        for r in asc
    )


def test_concurrent_approval_requests_safe(
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    def _make_client() -> TestClient:
        app = create_app(test_settings)

        def _override_get_db() -> Generator[Session, None, None]:
            db = db_session_factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_get_db
        return TestClient(app)

    setup = _make_client()
    with setup:
        rec = _create_recording(setup, filename="concurrent.mp4")
        rid = setup.post(
            "/api/gamecut/vision-review/reviews",
            json={"name": "Concurrent Approval Review", "recording_ids": [rec["id"]]},
        ).json()["id"]
        e1 = setup.post(
            f"/api/gamecut/vision-review/reviews/{rid}/edits",
            json={"recording_id": rec["id"], "title": "Edit A", "action": "keep"},
        ).json()
        e2 = setup.post(
            f"/api/gamecut/vision-review/reviews/{rid}/edits",
            json={"recording_id": rec["id"], "title": "Edit B", "action": "trim"},
        ).json()
        shared_sha = setup.get(f"/api/gamecut/vision-review/reviews/{rid}").json()[
            "current_revision_sha256"
        ]

    # Case 1: Two concurrent approvals using the SAME expected_sha256 -> exactly 1 succeeds, 1 gets 409
    def _approve_with_sha(edit_id: int, status_val: str) -> int:
        with _make_client() as tc:
            resp = tc.patch(
                f"/api/gamecut/vision-review/reviews/{rid}/edits/{edit_id}",
                json={"approval_status": status_val, "expected_sha256": shared_sha},
            )
            return resp.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(
            pool.map(lambda args: _approve_with_sha(*args), [(e1["id"], "approved"), (e2["id"], "rejected")])
        )
    assert statuses == [200, 409]

    # Case 2: Concurrent approvals of BOTH edits without expected_sha256 -> both commit safely and Review becomes approved
    def _approve_latest(edit_id: int, status_val: str) -> int:
        with _make_client() as tc:
            resp = tc.patch(
                f"/api/gamecut/vision-review/reviews/{rid}/edits/{edit_id}",
                json={"approval_status": status_val},
            )
            return resp.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses2 = sorted(
            pool.map(lambda args: _approve_latest(*args), [(e1["id"], "approved"), (e2["id"], "rejected")])
        )
    assert statuses2 == [200, 200]

    with _make_client() as verify:
        final = verify.get(f"/api/gamecut/vision-review/reviews/{rid}").json()
        assert final["lifecycle_status"] == "approved"
        assert final["approved_edit_count"] == 1
        assert final["rejected_edit_count"] == 1
        assert final["pending_edit_count"] == 0
        assert final["render_status"] == "not_started"
        revs = verify.get(f"/api/gamecut/vision-review/reviews/{rid}/revisions").json()
        rev_nums = [r["revision_number"] for r in reversed(revs)]
        assert rev_nums == list(range(1, len(rev_nums) + 1))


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



def test_failed_ai_analysis_returns_queued_review_to_manual_review(
    client: TestClient,
    db_session_factory: sessionmaker[Session],
) -> None:
    recording = _create_recording(client, filename="ai-failure-recovery.mp4")
    created = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "AI failure recovery",
            "recording_ids": [recording["id"]],
            "ai_review_enabled": True,
        },
    )
    assert created.status_code == 201, created.text
    review_id = created.json()["id"]

    with db_session_factory() as db:
        review_service.set_ai_analysis_state(
            db,
            review_id,
            status="failed",
            error="AI assistance is disabled (AI_ENABLED=false).",
        )

    detail = client.get(f"/api/gamecut/vision-review/reviews/{review_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["ai_analysis_status"] == "failed"
    assert detail.json()["ai_analysis_error"] == "AI assistance is disabled (AI_ENABLED=false)."
    assert detail.json()["lifecycle_status"] == "manual_review"
