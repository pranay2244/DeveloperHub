from __future__ import annotations

from fastapi.testclient import TestClient


def _create_game(client: TestClient, *, slug: str = "elden-ring", title: str = "Elden Ring") -> dict:
    resp = client.post(
        "/api/gamecut/games",
        json={"slug": slug, "title": title, "platform": "PC", "genre": "Action RPG"},
    )
    assert resp.status_code == 201
    return resp.json()


def _create_volume(
    client: TestClient,
    *,
    name: str = "Primary Captures",
    volume_key: str = "primary-captures",
    mount_path: str = "/Volumes/Captures",
) -> dict:
    resp = client.post(
        "/api/gamecut/storage-volumes",
        json={
            "name": name,
            "volume_key": volume_key,
            "mount_path": mount_path,
            "volume_type": "local",
        },
    )
    assert resp.status_code == 201
    return resp.json()


def _create_recording(
    client: TestClient,
    *,
    game_id: int | None = None,
    storage_volume_id: int | None = None,
    filename: str = "capture_01.mkv",
    relative_path: str = "elden_ring/capture_01.mkv",
    duration_seconds: float = 600.0,
    with_metadata: bool = True,
) -> dict:
    body: dict = {
        "game_id": game_id,
        "storage_volume_id": storage_volume_id,
        "filename": filename,
        "relative_path": relative_path,
        "duration_seconds": duration_seconds,
        "file_size_bytes": 1024 * 1024 * 500,
    }
    if with_metadata:
        body["media_metadata"] = {
            "container_format": "mkv",
            "video_codec": "hevc",
            "width": 3840,
            "height": 2160,
            "fps": 60.0,
            "is_hdr": True,
            "hdr_format": "HDR10",
        }
        body["file_versions"] = [
            {
                "storage_volume_id": storage_volume_id,
                "version_number": 1,
                "role": "source",
                "relative_path": relative_path,
                "filename": filename,
                "is_current": True,
            }
        ]
    resp = client.post("/api/gamecut/recordings", json=body)
    assert resp.status_code == 201
    return resp.json()


def _create_project(
    client: TestClient,
    *,
    game_id: int | None = None,
    name: str = "Boss Highlight Project",
    slug: str | None = None,
) -> dict:
    body: dict = {"game_id": game_id, "name": name, "status": "active"}
    if slug is not None:
        body["slug"] = slug
    resp = client.post("/api/gamecut/projects", json=body)
    assert resp.status_code == 201
    return resp.json()


def test_games_crud_filter_paginate_and_conflicts(client: TestClient) -> None:
    game_a = _create_game(client, slug="elden-ring", title="Elden Ring")
    game_b = _create_game(client, slug="hollow-knight", title="Hollow Knight")

    # Duplicate slug returns 409
    dup = client.post("/api/gamecut/games", json={"slug": "elden-ring", "title": "Dup"})
    assert dup.status_code == 409
    assert dup.json()["code"] == "conflict"

    # Retrieve
    got = client.get(f"/api/gamecut/games/{game_a['id']}")
    assert got.status_code == 200
    assert got.json()["title"] == "Elden Ring"

    # List with pagination & search
    page = client.get("/api/gamecut/games?limit=1&offset=0&sort_by=title&sort_dir=asc")
    assert page.status_code == 200
    data = page.json()
    assert data["total"] == 2
    assert len(data["items"]) == 1
    assert data["items"][0]["slug"] == "elden-ring"

    filtered = client.get("/api/gamecut/games?search=hollow")
    assert filtered.status_code == 200
    assert [g["id"] for g in filtered.json()["items"]] == [game_b["id"]]

    # Unsupported sort_by returns 422
    bad_sort = client.get("/api/gamecut/games?sort_by=nonexistent")
    assert bad_sort.status_code == 422

    # Update
    upd = client.patch(f"/api/gamecut/games/{game_a['id']}", json={"release_year": 2022})
    assert upd.status_code == 200
    assert upd.json()["release_year"] == 2022

    # Explicit null on required field returns 422
    null_title = client.patch(f"/api/gamecut/games/{game_a['id']}", json={"title": None})
    assert null_title.status_code == 422

    # Delete and verify 404
    deleted = client.delete(f"/api/gamecut/games/{game_a['id']}")
    assert deleted.status_code == 204
    missing = client.get(f"/api/gamecut/games/{game_a['id']}")
    assert missing.status_code == 404
    assert missing.json()["code"] == "not_found"


def test_storage_volumes_crud_and_unverified_mount_flag(client: TestClient) -> None:
    volume = _create_volume(client)
    assert volume["is_online"] is False
    assert volume["mount_verified"] is False

    # Duplicate volume_key returns 409
    dup = client.post(
        "/api/gamecut/storage-volumes",
        json={"name": "Other Name", "volume_key": "primary-captures", "mount_path": "/mnt/other"},
    )
    assert dup.status_code == 409

    # Update metadata
    upd = client.patch(
        f"/api/gamecut/storage-volumes/{volume['id']}",
        json={"volume_type": "external", "total_bytes": 4_000_000_000, "free_bytes": 1_500_000_000},
    )
    assert upd.status_code == 200
    assert upd.json()["volume_type"] == "external"
    assert upd.json()["mount_verified"] is False

    # Filter list
    listed = client.get("/api/gamecut/storage-volumes?volume_type=external&is_online=false")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    # Delete & 404
    assert client.delete(f"/api/gamecut/storage-volumes/{volume['id']}").status_code == 204
    assert client.get(f"/api/gamecut/storage-volumes/{volume['id']}").status_code == 404


def test_recordings_crud_filters_metadata_and_unverified_files(client: TestClient) -> None:
    game = _create_game(client)
    volume = _create_volume(client)
    rec = _create_recording(client, game_id=game["id"], storage_volume_id=volume["id"])

    assert rec["availability"] == "pending_ingest"
    assert rec["file_verified"] is False
    assert rec["media_metadata"]["video_codec"] == "hevc"
    assert rec["media_metadata"]["is_hdr"] is True
    assert len(rec["file_versions"]) == 1
    assert rec["file_versions"][0]["file_verified"] is False

    # Duplicate (storage_volume_id, relative_path) returns 409
    dup = client.post(
        "/api/gamecut/recordings",
        json={
            "storage_volume_id": volume["id"],
            "filename": "capture_01.mkv",
            "relative_path": "elden_ring/capture_01.mkv",
        },
    )
    assert dup.status_code == 409

    # Missing FK parent returns 404
    bad_fk = client.post(
        "/api/gamecut/recordings",
        json={"game_id": 99999, "filename": "x.mkv", "relative_path": "x.mkv"},
    )
    assert bad_fk.status_code == 404

    # Add second recording to test filters/sorting/pagination
    _create_recording(
        client,
        game_id=game["id"],
        storage_volume_id=volume["id"],
        filename="capture_02.mkv",
        relative_path="elden_ring/capture_02.mkv",
        duration_seconds=120.0,
        with_metadata=False,
    )
    listed = client.get(
        f"/api/gamecut/recordings?game_id={game['id']}&sort_by=duration_seconds&sort_dir=asc&limit=1&offset=0"
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 2
    assert listed.json()["items"][0]["filename"] == "capture_02.mkv"

    # Partial PATCH updates nested media_metadata without dropping untouched fields
    upd = client.patch(
        f"/api/gamecut/recordings/{rec['id']}",
        json={"review_status": "in_review", "media_metadata": {"audio_codec": "opus"}},
    )
    assert upd.status_code == 200
    assert upd.json()["review_status"] == "in_review"
    assert upd.json()["media_metadata"]["audio_codec"] == "opus"
    assert upd.json()["media_metadata"]["video_codec"] == "hevc"

    # Delete
    assert client.delete(f"/api/gamecut/recordings/{rec['id']}").status_code == 204
    assert client.get(f"/api/gamecut/recordings/{rec['id']}").status_code == 404


def test_projects_and_recording_associations(client: TestClient) -> None:
    game = _create_game(client)
    rec_a = _create_recording(
        client,
        game_id=game["id"],
        filename="a.mkv",
        relative_path="a.mkv",
        with_metadata=False,
    )
    rec_b = _create_recording(
        client,
        game_id=game["id"],
        filename="b.mkv",
        relative_path="b.mkv",
        with_metadata=False,
    )
    project = _create_project(client, game_id=game["id"], slug="boss-run")

    # Associate two recordings
    link_a = client.post(
        f"/api/gamecut/projects/{project['id']}/recordings",
        json={"recording_id": rec_a["id"], "sort_order": 1, "role": "supplemental"},
    )
    assert link_a.status_code == 201
    link_b = client.post(
        f"/api/gamecut/projects/{project['id']}/recordings",
        json={"recording_id": rec_b["id"], "sort_order": 0, "role": "primary"},
    )
    assert link_b.status_code == 201

    # Duplicate association returns 409
    dup = client.post(
        f"/api/gamecut/projects/{project['id']}/recordings",
        json={"recording_id": rec_a["id"]},
    )
    assert dup.status_code == 409

    # Project detail returns ordered recordings under "recordings" key
    got = client.get(f"/api/gamecut/projects/{project['id']}")
    assert got.status_code == 200
    assert [r["recording"]["filename"] for r in got.json()["recordings"]] == ["b.mkv", "a.mkv"]

    # Detach one recording and verify 404 on repeat detach
    assert (
        client.delete(f"/api/gamecut/projects/{project['id']}/recordings/{rec_a['id']}").status_code == 204
    )
    assert (
        client.delete(f"/api/gamecut/projects/{project['id']}/recordings/{rec_a['id']}").status_code == 404
    )
    remaining = client.get(f"/api/gamecut/projects/{project['id']}/recordings")
    assert remaining.status_code == 200
    assert [r["recording_id"] for r in remaining.json()] == [rec_b["id"]]


def test_multiple_deliverables_per_project_and_validation(client: TestClient) -> None:
    project = _create_project(client, name="Multi Output Project")

    full_vid = client.post(
        f"/api/gamecut/projects/{project['id']}/deliverables",
        json={
            "title": "Full Episode",
            "deliverable_type": "full_video",
            "aspect_ratio": "16:9",
            "target_duration_seconds": 900,
            "sort_order": 0,
        },
    )
    assert full_vid.status_code == 201

    short_1 = client.post(
        "/api/gamecut/deliverables",
        json={
            "project_id": project["id"],
            "title": "Short #1",
            "deliverable_type": "short",
            "aspect_ratio": "9:16",
            "target_duration_seconds": 45,
            "sort_order": 1,
        },
    )
    assert short_1.status_code == 201

    short_2 = client.post(
        "/api/gamecut/deliverables",
        json={
            "project_id": project["id"],
            "title": "Short #2",
            "deliverable_type": "short",
            "aspect_ratio": "9:16",
            "target_duration_seconds": 30,
            "sort_order": 2,
        },
    )
    assert short_2.status_code == 201

    # Invalid duration rejected by Pydantic (422)
    bad_dur = client.post(
        "/api/gamecut/deliverables",
        json={
            "project_id": project["id"],
            "title": "Zero Duration",
            "target_duration_seconds": 0,
        },
    )
    assert bad_dur.status_code == 422

    # Missing project returns 404
    bad_proj = client.post(
        "/api/gamecut/deliverables",
        json={"project_id": 99999, "title": "Orphan"},
    )
    assert bad_proj.status_code == 404

    # All 3 deliverables appear on the project and are independently editable
    proj_resp = client.get(f"/api/gamecut/projects/{project['id']}")
    assert proj_resp.status_code == 200
    assert len(proj_resp.json()["deliverables"]) == 3

    upd = client.patch(
        f"/api/gamecut/deliverables/{short_1.json()['id']}",
        json={"review_done": True, "lifecycle": "done"},
    )
    assert upd.status_code == 200
    assert upd.json()["review_done"] is True
    assert client.get(f"/api/gamecut/deliverables/{short_2.json()['id']}").json()["review_done"] is False

    # Filter deliverables by type
    shorts = client.get(f"/api/gamecut/deliverables?project_id={project['id']}&deliverable_type=short")
    assert shorts.status_code == 200
    assert shorts.json()["total"] == 2

    # Delete one deliverable; siblings remain
    assert client.delete(f"/api/gamecut/deliverables/{short_2.json()['id']}").status_code == 204
    assert len(client.get(f"/api/gamecut/projects/{project['id']}/deliverables").json()) == 2


def test_productions_jobs_and_attempts_lifecycle(client: TestClient) -> None:
    project_a = _create_project(client, name="Project A")
    project_b = _create_project(client, name="Project B")
    deliv_a = client.post(
        f"/api/gamecut/projects/{project_a['id']}/deliverables",
        json={"title": "Main Cut", "deliverable_type": "full_video", "aspect_ratio": "16:9"},
    ).json()
    deliv_b = client.post(
        f"/api/gamecut/projects/{project_b['id']}/deliverables",
        json={"title": "Other Cut", "deliverable_type": "full_video", "aspect_ratio": "16:9"},
    ).json()

    # Cross-project deliverable rejected (422)
    bad_ref = client.post(
        "/api/gamecut/productions",
        json={
            "project_id": project_a["id"],
            "deliverable_id": deliv_b["id"],
            "name": "Mismatched Run",
        },
    )
    assert bad_ref.status_code == 422

    # Create production with inline job
    prod = client.post(
        "/api/gamecut/productions",
        json={
            "project_id": project_a["id"],
            "deliverable_id": deliv_a["id"],
            "name": "Render Pass",
            "jobs": [
                {
                    "job_key": "encode-main",
                    "job_type": "encode",
                    "sort_order": 0,
                    "max_attempts": 2,
                }
            ],
        },
    )
    assert prod.status_code == 201
    prod_data = prod.json()
    assert prod_data["run_number"] == 1
    assert len(prod_data["jobs"]) == 1
    job_id = prod_data["jobs"][0]["id"]

    # Add second job & reject duplicate job_key
    extra_job = client.post(
        f"/api/gamecut/productions/{prod_data['id']}/jobs",
        json={"job_key": "thumbnail", "job_type": "thumbnail", "sort_order": 1},
    )
    assert extra_job.status_code == 201
    dup_job = client.post(
        f"/api/gamecut/productions/{prod_data['id']}/jobs",
        json={"job_key": "thumbnail", "job_type": "thumbnail"},
    )
    assert dup_job.status_code == 409

    # Record two attempts (auto-numbered 1, 2) and reject attempt 3 (> max_attempts=2)
    a1 = client.post(
        f"/api/gamecut/production-jobs/{job_id}/attempts",
        json={"status": "failed", "exit_code": 1, "error_message": "transient error"},
    )
    assert a1.status_code == 201
    assert a1.json()["attempt_number"] == 1

    a2 = client.post(
        f"/api/gamecut/production-jobs/{job_id}/attempts",
        json={"status": "running", "worker_id": "worker-1"},
    )
    assert a2.status_code == 201
    assert a2.json()["attempt_number"] == 2

    a3 = client.post(
        f"/api/gamecut/production-jobs/{job_id}/attempts",
        json={"status": "queued"},
    )
    assert a3.status_code == 422

    # Update attempt & job status
    a2_done = client.patch(
        f"/api/gamecut/production-jobs/{job_id}/attempts/{a2.json()['id']}",
        json={"status": "succeeded", "exit_code": 0, "duration_ms": 8400},
    )
    assert a2_done.status_code == 200
    assert a2_done.json()["status"] == "succeeded"

    job_done = client.patch(
        f"/api/gamecut/production-jobs/{job_id}",
        json={"status": "succeeded", "progress_pct": 100},
    )
    assert job_done.status_code == 200
    assert len(job_done.json()["attempts"]) == 2

    # List jobs with filter & pagination
    jobs_list = client.get(f"/api/gamecut/production-jobs?production_id={prod_data['id']}&status=succeeded")
    assert jobs_list.status_code == 200
    assert jobs_list.json()["total"] == 1
    assert jobs_list.json()["items"][0]["id"] == job_id

    # Next production auto-increments run_number
    prod2 = client.post(
        "/api/gamecut/productions",
        json={"project_id": project_a["id"], "name": "Second Pass"},
    )
    assert prod2.status_code == 201
    assert prod2.json()["run_number"] == 2

    # Delete production cascades to its jobs and attempts
    assert client.delete(f"/api/gamecut/productions/{prod_data['id']}").status_code == 204
    assert client.get(f"/api/gamecut/production-jobs/{job_id}").status_code == 404


def test_missing_resources_return_404(client: TestClient) -> None:
    for path in (
        "/api/gamecut/games/99999",
        "/api/gamecut/storage-volumes/99999",
        "/api/gamecut/recordings/99999",
        "/api/gamecut/projects/99999",
        "/api/gamecut/deliverables/99999",
        "/api/gamecut/deliverables/99999/history",
        "/api/gamecut/productions/99999",
        "/api/gamecut/production-jobs/99999",
    ):
        resp = client.get(path)
        assert resp.status_code == 404, path
        assert resp.json()["code"] == "not_found"


def test_deliverable_history_aggregates_candidate_and_review_revisions(client: TestClient) -> None:
    game = _create_game(client)
    rec = _create_recording(
        client,
        game_id=game["id"],
        filename="del_hist.mkv",
        relative_path="del_hist.mkv",
        with_metadata=False,
    )
    project = _create_project(client, game_id=game["id"], slug="del-hist-proj")
    del_resp = client.post(
        f"/api/gamecut/projects/{project['id']}/deliverables",
        json={"title": "Full Cut", "deliverable_type": "full_video"},
    )
    assert del_resp.status_code == 201
    deliverable_id = del_resp.json()["id"]

    # Empty history returns []
    empty_resp = client.get(f"/api/gamecut/deliverables/{deliverable_id}/history")
    assert empty_resp.status_code == 200
    assert empty_resp.json() == []

    # Candidate revision linked to deliverable (summary_note omitted -> None)
    cand_resp = client.post(
        "/api/gamecut/vision-review/candidates",
        json={
            "candidate_key": "DH-C001",
            "recording_id": rec["id"],
            "deliverable_id": deliverable_id,
            "title": "Opening moment",
        },
    )
    assert cand_resp.status_code == 201
    save1 = client.put(
        "/api/gamecut/vision-review/candidates/DH-C001/annotations",
        json={
            "expected_sha256": None,
            "review_status": "in_review",
            "decision": "candidate",
            "timestamp_mode": "source",
            "segments": [],
        },
    )
    assert save1.status_code == 200
    rev1_sha = save1.json()["sha256"]

    # Review edit-plan revision linked to same deliverable
    review_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={
            "name": "Full Cut Review",
            "recording_ids": [rec["id"]],
            "deliverable_id": deliverable_id,
            "ai_review_enabled": False,
        },
    )
    assert review_resp.status_code == 201
    review_id = review_resp.json()["id"]
    edit_resp = client.post(
        f"/api/gamecut/vision-review/reviews/{review_id}/edits",
        json={
            "recording_id": rec["id"],
            "title": "Keep opening",
            "action": "keep",
        },
    )
    assert edit_resp.status_code == 201

    # Second candidate revision with summary_note
    save2 = client.put(
        "/api/gamecut/vision-review/candidates/DH-C001/annotations",
        json={
            "expected_sha256": rev1_sha,
            "review_status": "approved",
            "decision": "keep",
            "timestamp_mode": "clip",
            "summary_note": "Approved opening",
            "segments": [],
        },
    )
    assert save2.status_code == 200

    # Stale candidate save still returns 409 and does not pollute history
    stale = client.put(
        "/api/gamecut/vision-review/candidates/DH-C001/annotations",
        json={
            "expected_sha256": rev1_sha,
            "review_status": "rejected",
            "decision": "remove",
            "timestamp_mode": "source",
            "segments": [],
        },
    )
    assert stale.status_code == 409

    # Unified history returns both record types newest first
    hist_resp = client.get(f"/api/gamecut/deliverables/{deliverable_id}/history")
    assert hist_resp.status_code == 200
    items = hist_resp.json()
    assert len(items) == 3
    record_types = {item["record_type"] for item in items}
    assert record_types == {"candidate_revision", "review_edit_plan_revision"}

    # Optional fields are None when absent
    first_cand = next(
        item
        for item in items
        if item["record_type"] == "candidate_revision" and item["revision_number"] == 1
    )
    assert first_cand["parent_sha256"] is None
    assert first_cand["summary_note"] is None
    assert first_cand["candidate_key"] == "DH-C001"
    assert first_cand["review_id"] is None

    plan_item = next(item for item in items if item["record_type"] == "review_edit_plan_revision")
    assert plan_item["review_id"] == review_id
    assert plan_item["review_name"] == "Full Cut Review"
    assert plan_item["candidate_id"] is None
    assert plan_item["decision"] is None
    assert plan_item["timestamp_mode"] is None

    # Chronological descending order
    timestamps = [item["created_at"] for item in items]
    assert timestamps == sorted(timestamps, reverse=True)

    # Existing candidate-level revision endpoint remains intact
    cand_revs = client.get("/api/gamecut/vision-review/candidates/DH-C001/revisions")
    assert cand_revs.status_code == 200
    assert [r["revision_number"] for r in cand_revs.json()] == [2, 1]
