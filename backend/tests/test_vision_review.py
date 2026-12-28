from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.session import get_db
from app.main import create_app
from app.modules.gamecut.services import annotation_store


def _setup_recording_and_candidate(
    client: TestClient,
    *,
    filename: str = "boss_fight.mp4",
    relative_path: str = "boss_fight.mp4",
    storage_volume_id: int | None = None,
    candidate_key: str = "C001",
    review_clip_rel_path: str | None = None,
    thumbnail_rel_path: str | None = None,
) -> tuple[dict, dict, dict, dict]:
    project = client.post(
        "/api/gamecut/projects",
        json={"name": "Boss Guide", "status": "in_review"},
    ).json()
    deliverable = client.post(
        f"/api/gamecut/projects/{project['id']}/deliverables",
        json={"title": "Full Cut", "deliverable_type": "full_video", "aspect_ratio": "16:9"},
    ).json()
    recording = client.post(
        "/api/gamecut/recordings",
        json={
            "storage_volume_id": storage_volume_id,
            "filename": filename,
            "relative_path": relative_path,
            "duration_seconds": 120.0,
        },
    ).json()
    cand_resp = client.post(
        "/api/gamecut/vision-review/candidates",
        json={
            "candidate_key": candidate_key,
            "recording_id": recording["id"],
            "project_id": project["id"],
            "deliverable_id": deliverable["id"],
            "title": "Opening Boss Encounter",
            "source_start_seconds": 10.0,
            "source_end_seconds": 45.0,
            "review_clip_rel_path": review_clip_rel_path,
            "thumbnail_rel_path": thumbnail_rel_path,
        },
    )
    assert cand_resp.status_code == 201
    return project, deliverable, recording, cand_resp.json()


def test_review_state_includes_candidates_recordings_and_links(client: TestClient) -> None:
    project, deliverable, recording, candidate = _setup_recording_and_candidate(client)
    resp = client.get("/api/gamecut/vision-review/state")
    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store"

    data = resp.json()
    assert data["total_candidates"] == 1
    assert data["status_counts"] == {"pending": 1}
    assert data["candidates"][0]["candidate_key"] == candidate["candidate_key"]
    assert data["candidates"][0]["project"]["id"] == project["id"]
    assert data["candidates"][0]["deliverable"]["id"] == deliverable["id"]
    assert data["recordings"][0]["id"] == recording["id"]
    assert data["media_roots_configured"] == 1


def test_annotation_create_update_validation_backup_and_revisions(
    client: TestClient,
    test_vision_review_dir: Path,
) -> None:
    _setup_recording_and_candidate(client)

    # Initial annotation state is unpersisted with null sha256.
    initial = client.get("/api/gamecut/vision-review/candidates/C001/annotations")
    assert initial.status_code == 200
    assert initial.headers.get("cache-control") == "no-store"
    assert initial.json()["persisted"] is False
    assert initial.json()["sha256"] is None

    # Invalid segment order rejected (422).
    bad_seg = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={
            "expected_sha256": None,
            "segments": [{"segment_id": "s1", "start_seconds": 30.0, "end_seconds": 10.0}],
        },
    )
    assert bad_seg.status_code == 422

    # Save revision 1.
    r1 = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={
            "expected_sha256": None,
            "review_status": "in_review",
            "decision": "keep",
            "timestamp_mode": "source",
            "summary_note": "Initial pass",
            "labels": ["boss", "intro"],
            "segments": [
                {"segment_id": "s1", "action": "keep", "start_seconds": 10.0, "end_seconds": 25.0}
            ],
        },
    )
    assert r1.status_code == 200
    r1_data = r1.json()
    assert r1_data["revision_number"] == 1
    assert r1_data["parent_sha256"] is None
    assert r1_data["backup_rel_path"] is None
    sha_1 = r1_data["sha256"]
    assert sha_1 and len(sha_1) == 64

    # Stale expected_sha256 returns 409 Conflict with current version info.
    conflict = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={
            "expected_sha256": "0" * 64,
            "review_status": "approved",
            "decision": "keep",
        },
    )
    assert conflict.status_code == 409
    c_body = conflict.json()
    assert c_body["code"] == "conflict"
    assert c_body["current_sha256"] == sha_1
    assert c_body["current_revision_number"] == 1
    assert c_body["expected_sha256"] == "0" * 64

    # Null expected_sha256 on existing annotation also returns 409.
    conflict_null = client.put(
        "/api/gamecut/vision-review/annotations",
        json={"candidate_key": "C001", "expected_sha256": None, "decision": "remove"},
    )
    assert conflict_null.status_code == 409
    assert conflict_null.json()["current_sha256"] == sha_1

    # Save revision 2 with matching sha_1; creates backup of revision 1.
    r2 = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={
            "expected_sha256": sha_1,
            "review_status": "approved",
            "decision": "trim",
            "summary_note": "Trimmed pause",
            "segments": [
                {"segment_id": "s1", "action": "trim", "start_seconds": 12.0, "end_seconds": 25.0}
            ],
        },
    )
    assert r2.status_code == 200
    r2_data = r2.json()
    assert r2_data["revision_number"] == 2
    assert r2_data["parent_sha256"] == sha_1
    assert r2_data["backup_rel_path"] is not None
    backup_file = test_vision_review_dir / r2_data["backup_rel_path"]
    assert backup_file.is_file()
    assert annotation_store.compute_sha256(backup_file.read_bytes()) == sha_1

    # Reopen creates revision 3 without destroying revisions 1 or 2.
    reopened = client.post(
        "/api/gamecut/vision-review/candidates/C001/reopen",
        json={"expected_sha256": r2_data["sha256"], "summary_note": "Second look"},
    )
    assert reopened.status_code == 200
    assert reopened.json()["revision_number"] == 3
    assert reopened.json()["review_status"] == "in_review"

    revisions = client.get("/api/gamecut/vision-review/candidates/C001/revisions")
    assert revisions.status_code == 200
    assert [r["revision_number"] for r in revisions.json()] == [3, 2, 1]

    rev1 = client.get("/api/gamecut/vision-review/candidates/C001/revisions/1")
    assert rev1.status_code == 200
    assert rev1.json()["sha256"] == sha_1
    assert rev1.json()["decision"] == "keep"

    # No stray temp files left in annotations directory.
    ann_dir = test_vision_review_dir / "annotations"
    assert [p.name for p in ann_dir.iterdir()] == ["C001.json"]


def test_atomic_write_failure_preserves_existing_file_and_detects_corruption(
    client: TestClient,
    test_vision_review_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _setup_recording_and_candidate(client)
    saved = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={"expected_sha256": None, "decision": "keep"},
    ).json()
    target_file = test_vision_review_dir / "annotations" / "C001.json"
    original_bytes = target_file.read_bytes()

    # Simulate failure during os.replace: original file must stay intact and no .tmp files remain.
    def _boom(_src: object, _dst: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(annotation_store.os, "replace", _boom)
    with pytest.raises(OSError, match="disk full"):
        annotation_store.atomic_write_bytes(target_file, b'{"broken": true}')
    monkeypatch.undo()
    assert target_file.read_bytes() == original_bytes
    assert [p.name for p in target_file.parent.iterdir()] == ["C001.json"]

    # Corrupt stored JSON: backend must refuse to silently overwrite.
    target_file.write_text("{corrupt-json", encoding="utf-8")
    corrupt_read = client.get("/api/gamecut/vision-review/candidates/C001/annotations")
    assert corrupt_read.status_code == 409
    assert corrupt_read.json()["code"] == "corrupted_annotation"

    corrupt_write = client.put(
        "/api/gamecut/vision-review/candidates/C001/annotations",
        json={"expected_sha256": saved["sha256"], "decision": "remove"},
    )
    assert corrupt_write.status_code == 409
    assert corrupt_write.json()["code"] == "corrupted_annotation"
    assert target_file.read_text(encoding="utf-8") == "{corrupt-json"


def test_annotation_persistence_survives_app_restart(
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
    _setup_recording_and_candidate(client1, candidate_key="C_RESTART")
    saved = client1.put(
        "/api/gamecut/vision-review/candidates/C_RESTART/annotations",
        json={"expected_sha256": None, "decision": "keep", "notes": "persist me"},
    ).json()
    try:
        next(gen1)
    except StopIteration:
        pass

    gen2 = _make_client()
    client2 = next(gen2)
    loaded = client2.get("/api/gamecut/vision-review/candidates/C_RESTART/annotations")
    assert loaded.status_code == 200
    assert loaded.json()["persisted"] is True
    assert loaded.json()["sha256"] == saved["sha256"]
    assert loaded.json()["annotation"]["notes"] == "persist me"
    try:
        next(gen2)
    except StopIteration:
        pass


def test_media_streaming_range_requests_and_errors(
    client: TestClient,
    test_media_root: Path,
) -> None:
    payload = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    media_file = test_media_root / "boss_fight.mp4"
    media_file.write_bytes(payload)

    _, _, recording, _ = _setup_recording_and_candidate(
        client,
        filename="boss_fight.mp4",
        relative_path="boss_fight.mp4",
        review_clip_rel_path="boss_fight.mp4",
    )

    # Full 200 response
    full = client.get(f"/api/gamecut/vision-review/media/recordings/{recording['id']}")
    assert full.status_code == 200
    assert full.content == payload
    assert full.headers["accept-ranges"] == "bytes"
    assert int(full.headers["content-length"]) == len(payload)

    # HEAD response
    head = client.head(f"/api/gamecut/vision-review/media/recordings/{recording['id']}")
    assert head.status_code == 200
    assert int(head.headers["content-length"]) == len(payload)
    assert head.content == b""

    # Partial 206 byte range
    part = client.get(
        f"/api/gamecut/vision-review/media/recordings/{recording['id']}",
        headers={"Range": "bytes=0-9"},
    )
    assert part.status_code == 206
    assert part.content == payload[0:10]
    assert part.headers["content-range"] == f"bytes 0-9/{len(payload)}"
    assert part.headers["accept-ranges"] == "bytes"
    assert int(part.headers["content-length"]) == 10

    # Open-ended 206 byte range
    tail = client.get(
        "/api/gamecut/vision-review/media/candidates/C001/clip",
        headers={"Range": "bytes=30-"},
    )
    assert tail.status_code == 206
    assert tail.content == payload[30:]
    assert tail.headers["content-range"] == f"bytes 30-{len(payload) - 1}/{len(payload)}"

    # Suffix 206 byte range
    suffix = client.get(
        f"/api/gamecut/vision-review/media/recordings/{recording['id']}",
        headers={"Range": "bytes=-6"},
    )
    assert suffix.status_code == 206
    assert suffix.content == payload[-6:]

    # Invalid and unsatisfiable ranges -> 416
    for bad_range in ("bytes=999-1000", "bytes=10-5", "bytes=-0", "items=0-5", "bytes=-"):
        r416 = client.get(
            f"/api/gamecut/vision-review/media/recordings/{recording['id']}",
            headers={"Range": bad_range},
        )
        assert r416.status_code == 416, bad_range
        assert r416.headers["content-range"] == f"bytes */{len(payload)}"


def test_media_security_traversal_missing_file_and_offline_volume(
    client: TestClient,
    test_media_root: Path,
    tmp_path: Path,
) -> None:
    # Missing media file -> 404
    _, _, missing_rec, _ = _setup_recording_and_candidate(
        client,
        filename="does_not_exist.mp4",
        relative_path="does_not_exist.mp4",
        candidate_key="C_MISSING",
    )
    assert (
        client.get(f"/api/gamecut/vision-review/media/recordings/{missing_rec['id']}").status_code == 404
    )

    # Traversal recording relative_path -> 422
    trav_rec = client.post(
        "/api/gamecut/recordings",
        json={"filename": "secret", "relative_path": "../secret.mp4"},
    ).json()
    assert client.get(f"/api/gamecut/vision-review/media/recordings/{trav_rec['id']}").status_code == 422

    # Traversal candidate key rejected -> 422
    bad_cand = client.post(
        "/api/gamecut/vision-review/candidates",
        json={
            "candidate_key": "../escape",
            "recording_id": missing_rec["id"],
            "title": "Bad",
        },
    )
    assert bad_cand.status_code == 422

    # Symlink escaping approved root -> 422
    outside_file = tmp_path / "outside.mp4"
    outside_file.write_bytes(b"secret")
    escape_link = test_media_root / "escape.mp4"
    escape_link.symlink_to(outside_file)
    sym_rec = client.post(
        "/api/gamecut/recordings",
        json={"filename": "escape.mp4", "relative_path": "escape.mp4"},
    ).json()
    assert client.get(f"/api/gamecut/vision-review/media/recordings/{sym_rec['id']}").status_code == 422

    # Offline storage volume -> 503
    offline_vol = client.post(
        "/api/gamecut/storage-volumes",
        json={
            "name": "Offline Drive",
            "volume_key": "offline-drive",
            "mount_path": test_media_root.as_posix(),
            "is_online": False,
        },
    ).json()
    offline_rec = client.post(
        "/api/gamecut/recordings",
        json={
            "storage_volume_id": offline_vol["id"],
            "filename": "offline.mp4",
            "relative_path": "offline.mp4",
        },
    ).json()
    r503 = client.get(f"/api/gamecut/vision-review/media/recordings/{offline_rec['id']}")
    assert r503.status_code == 503
    assert r503.json()["code"] == "volume_unavailable"

    # Online volume with nonexistent mount path inside approved root -> 503
    missing_mount = test_media_root / "unmounted_subvol"
    unmounted_vol = client.post(
        "/api/gamecut/storage-volumes",
        json={
            "name": "Unmounted Subvol",
            "volume_key": "unmounted-subvol",
            "mount_path": missing_mount.as_posix(),
            "is_online": True,
        },
    ).json()
    unmounted_rec = client.post(
        "/api/gamecut/recordings",
        json={
            "storage_volume_id": unmounted_vol["id"],
            "filename": "clip.mp4",
            "relative_path": "clip.mp4",
        },
    ).json()
    r503_mount = client.get(f"/api/gamecut/vision-review/media/recordings/{unmounted_rec['id']}")
    assert r503_mount.status_code == 503
    assert r503_mount.json()["code"] == "volume_unavailable"
