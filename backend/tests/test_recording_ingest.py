from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import Recording


def _create_volume(
    client: TestClient,
    *,
    name: str,
    volume_key: str,
    mount_path: Path,
    is_online: bool = True,
    is_default: bool = True,
) -> dict:
    resp = client.post(
        "/api/gamecut/storage-volumes",
        json={
            "name": name,
            "volume_key": volume_key,
            "mount_path": mount_path.as_posix(),
            "volume_type": "local",
            "is_online": is_online,
            "is_default": is_default,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_game(client: TestClient, *, slug: str = "elden-ring", title: str = "Elden Ring") -> dict:
    resp = client.post(
        "/api/gamecut/games",
        json={"slug": slug, "title": title, "platform": "PC"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_list_storage_files_filters_and_flags_imported(
    client: TestClient,
    test_media_root: Path,
) -> None:
    sub = test_media_root / "2026"
    sub.mkdir(parents=True)
    (test_media_root / "clip_a.mp4").write_bytes(b"mp4-content-a")
    (sub / "boss_run.mkv").write_bytes(b"mkv-content-b")
    (test_media_root / "notes.txt").write_text("ignore me", encoding="utf-8")
    (test_media_root / ".hidden.mp4").write_bytes(b"hidden")
    (test_media_root / "partial.mp4.part").write_bytes(b"partial")

    listing = client.get("/api/gamecut/recordings/storage-files")
    assert listing.status_code == 200, listing.text
    body = listing.json()
    paths = [item["relative_path"] for item in body["items"]]
    assert paths == ["2026/boss_run.mkv", "clip_a.mp4"]
    assert all(not item["already_imported"] for item in body["items"])

    # Subpath filtering works.
    sub_listing = client.get("/api/gamecut/recordings/storage-files", params={"subpath": "2026"})
    assert sub_listing.status_code == 200, sub_listing.text
    assert [item["relative_path"] for item in sub_listing.json()["items"]] == ["2026/boss_run.mkv"]

    # Path traversal is rejected.
    traversal = client.get("/api/gamecut/recordings/storage-files", params={"subpath": "../outside"})
    assert traversal.status_code == 422, traversal.text


def test_storage_paths_reject_unsafe_components_but_allow_nested_paths(
    client: TestClient,
    test_media_root: Path,
) -> None:
    nested = test_media_root / "2026" / "boss_run.mkv"
    nested.parent.mkdir(parents=True)
    nested.write_bytes(b"valid nested video")

    valid_listing = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"subpath": "2026"},
    )
    assert valid_listing.status_code == 200, valid_listing.text
    assert valid_listing.json()["items"][0]["relative_path"] == "2026/boss_run.mkv"

    unsafe_listing = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"subpath": "unsafe folder"},
    )
    assert unsafe_listing.status_code == 422, unsafe_listing.text

    unsafe_import = client.post(
        "/api/gamecut/recordings/import",
        json={"relative_paths": ["unsafe folder/clip.mp4"], "probe_metadata": False},
    )
    assert unsafe_import.status_code == 200, unsafe_import.text
    assert unsafe_import.json()["error_count"] == 1

    unsafe_upload = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("clip.mp4", b"valid-video-bytes", "video/mp4")},
        data={"subdir": "unsafe folder", "probe_metadata": "false"},
    )
    assert unsafe_upload.status_code == 422, unsafe_upload.text
    assert not (test_media_root / "unsafe folder").exists()


def test_storage_paths_reject_symlinks_escaping_approved_root(
    client: TestClient,
    test_media_root: Path,
) -> None:
    outside_dir = test_media_root.parent / "outside-media"
    outside_dir.mkdir()
    outside_file = outside_dir / "secret.mp4"
    outside_file.write_bytes(b"outside-media")

    (test_media_root / "linked-dir").symlink_to(outside_dir, target_is_directory=True)
    (test_media_root / "linked-file.mp4").symlink_to(outside_file)

    # A symlink used as a requested subdirectory must not escape the storage root.
    listing = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"subpath": "linked-dir"},
    )
    assert listing.status_code == 422, listing.text

    # Escaping symlink entries are omitted from the root listing.
    root_listing = client.get("/api/gamecut/recordings/storage-files")
    assert root_listing.status_code == 200, root_listing.text
    listed_paths = {item["relative_path"] for item in root_listing.json()["items"]}
    assert "linked-file.mp4" not in listed_paths

    # Importing through an escaping symlink is reported as an item error.
    imported = client.post(
        "/api/gamecut/recordings/import",
        json={"relative_paths": ["linked-file.mp4"], "probe_metadata": False},
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["error_count"] == 1


def test_import_recordings_persists_metadata_and_skips_duplicates(
    client: TestClient,
    test_media_root: Path,
) -> None:
    game = _create_game(client)
    volume = _create_volume(
        client,
        name="Primary Captures",
        volume_key="primary-captures",
        mount_path=test_media_root,
    )
    payload_a = b"unique-video-bytes-alpha"
    payload_b = b"unique-video-bytes-beta"
    (test_media_root / "alpha.mp4").write_bytes(payload_a)
    (test_media_root / "alpha_copy.mp4").write_bytes(payload_a)
    (test_media_root / "beta.mkv").write_bytes(payload_b)

    resp = client.post(
        "/api/gamecut/recordings/import",
        json={
            "storage_volume_id": volume["id"],
            "game_id": game["id"],
            "relative_paths": ["alpha.mp4", "alpha_copy.mp4", "beta.mkv", "alpha.mp4"],
            "notes": "Batch import",
            "probe_metadata": False,
        },
    )
    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert result["imported_count"] == 2
    assert result["skipped_count"] == 2
    assert result["error_count"] == 0

    statuses = [(item["relative_path"], item["status"]) for item in result["results"]]
    assert statuses == [
        ("alpha.mp4", "imported"),
        ("alpha_copy.mp4", "skipped_duplicate"),
        ("beta.mkv", "imported"),
        ("alpha.mp4", "skipped_duplicate"),
    ]

    alpha_rec = result["results"][0]["recording"]
    assert result["results"][1]["recording_id"] == alpha_rec["id"]
    assert alpha_rec["file_verified"] is True
    assert alpha_rec["availability"] == "available"
    assert alpha_rec["game_id"] == game["id"]
    assert alpha_rec["storage_volume_id"] == volume["id"]
    assert alpha_rec["sha256"] == hashlib.sha256(payload_a).hexdigest()
    assert alpha_rec["file_size_bytes"] == len(payload_a)
    assert alpha_rec["ingested_at"] is not None
    assert len(alpha_rec["file_versions"]) == 1
    assert alpha_rec["file_versions"][0]["file_verified"] is True

    # Storage listing now marks alpha.mp4 and beta.mkv as already imported.
    after_listing = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"storage_volume_id": volume["id"]},
    )
    assert after_listing.status_code == 200
    imported_map = {item["relative_path"]: item["already_imported"] for item in after_listing.json()["items"]}
    assert imported_map["alpha.mp4"] is True
    assert imported_map["beta.mkv"] is True
    assert imported_map["alpha_copy.mp4"] is False

    # Re-importing alpha.mp4 skips duplicate without creating another row.
    repeat = client.post(
        "/api/gamecut/recordings/import",
        json={
            "storage_volume_id": volume["id"],
            "relative_paths": ["alpha.mp4"],
            "probe_metadata": False,
        },
    )
    assert repeat.status_code == 200
    assert repeat.json()["imported_count"] == 0
    assert repeat.json()["skipped_count"] == 1


def test_import_handles_null_volume_duplicates_and_item_errors(
    client: TestClient,
    test_media_root: Path,
) -> None:
    (test_media_root / "null_vol.mp4").write_bytes(b"null-volume-bytes")

    first = client.post(
        "/api/gamecut/recordings/import",
        json={
            "relative_paths": ["null_vol.mp4", "missing.mp4", "../escape.mp4"],
            "probe_metadata": False,
        },
    )
    assert first.status_code == 200, first.text
    assert first.json()["imported_count"] == 1
    assert first.json()["error_count"] == 2

    # SQLite UNIQUE allows duplicate NULL storage_volume_id unless service explicitly guards it.
    second = client.post(
        "/api/gamecut/recordings/import",
        json={"relative_paths": ["null_vol.mp4"], "probe_metadata": False},
    )
    assert second.status_code == 200, second.text
    assert second.json()["imported_count"] == 0
    assert second.json()["skipped_count"] == 1


def test_import_rejects_offline_volume(
    client: TestClient,
    test_media_root: Path,
) -> None:
    offline_volume = _create_volume(
        client,
        name="Offline Archive",
        volume_key="offline-archive",
        mount_path=test_media_root,
        is_online=False,
        is_default=False,
    )
    resp = client.post(
        "/api/gamecut/recordings/import",
        json={
            "storage_volume_id": offline_volume["id"],
            "relative_paths": ["clip.mp4"],
            "probe_metadata": False,
        },
    )
    assert resp.status_code == 503, resp.text


def test_upload_recording_success_and_duplicate_conflict(
    client: TestClient,
    test_media_root: Path,
) -> None:
    game = _create_game(client, slug="hades-ii", title="Hades II")
    content = b"uploaded-video-payload-123456"

    resp = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("run_01.mp4", content, "video/mp4")},
        data={
            "game_id": str(game["id"]),
            "subdir": "uploads/2026",
            "notes": "First upload",
            "probe_metadata": "false",
        },
    )
    assert resp.status_code == 201, resp.text
    rec = resp.json()
    assert rec["filename"] == "run_01.mp4"
    assert rec["relative_path"] == "uploads/2026/run_01.mp4"
    assert rec["file_size_bytes"] == len(content)
    assert rec["sha256"] == hashlib.sha256(content).hexdigest()
    assert rec["availability"] == "available"
    assert rec["file_verified"] is True
    assert rec["game_id"] == game["id"]
    assert rec["media_metadata"]["container_format"] == "mp4"

    saved_path = test_media_root / "uploads" / "2026" / "run_01.mp4"
    assert saved_path.is_file()
    assert saved_path.read_bytes() == content

    # Uploading identical bytes again returns 409 and leaves no temp files behind.
    dup = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("run_01_duplicate.mp4", content, "video/mp4")},
        data={"subdir": "uploads/2026", "probe_metadata": "false"},
    )
    assert dup.status_code == 409, dup.text
    leftover_parts = list(test_media_root.rglob("*.part"))
    assert leftover_parts == []
    assert not (test_media_root / "uploads" / "2026" / "run_01_duplicate.mp4").exists()

    # Uploading different content with the same filename avoids overwriting the original file.
    different_content = b"brand-new-payload-with-same-name"
    same_name = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("run_01.mp4", different_content, "video/mp4")},
        data={"subdir": "uploads/2026", "probe_metadata": "false"},
    )
    assert same_name.status_code == 201, same_name.text
    assert same_name.json()["relative_path"] != "uploads/2026/run_01.mp4"
    assert saved_path.read_bytes() == content


def test_upload_validation_and_size_limit(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    bad_ext = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("script.exe", b"nope", "application/octet-stream")},
        data={"probe_metadata": "false"},
    )
    assert bad_ext.status_code == 415, bad_ext.text

    bad_mime = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("fake.mp4", b"nope", "text/plain")},
        data={"probe_metadata": "false"},
    )
    assert bad_mime.status_code == 415, bad_mime.text

    empty = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("empty.mp4", b"", "video/mp4")},
        data={"probe_metadata": "false"},
    )
    assert empty.status_code == 422, empty.text

    traversal = client.post(
        "/api/gamecut/recordings/upload",
        files={"file": ("clip.mp4", b"valid-bytes", "video/mp4")},
        data={"subdir": "../escape", "probe_metadata": "false"},
    )
    assert traversal.status_code == 422, traversal.text

    # Temporarily lower max_recording_upload_bytes to verify 413 cleanup without DB row.
    original_limit = test_settings.max_recording_upload_bytes
    test_settings.max_recording_upload_bytes = 1024
    try:
        oversized = client.post(
            "/api/gamecut/recordings/upload",
            files={"file": ("huge.mp4", b"x" * 2048, "video/mp4")},
            data={"probe_metadata": "false"},
        )
    finally:
        test_settings.max_recording_upload_bytes = original_limit
    assert oversized.status_code == 413, oversized.text
    assert list(test_media_root.rglob("*.part")) == []
    assert not (test_media_root / "huge.mp4").exists()

    with db_session_factory() as db:
        rows = db.execute(select(Recording)).scalars().all()
        assert rows == []


def test_upload_cleans_up_file_when_db_commit_fails(
    client: TestClient,
    test_media_root: Path,
    db_session_factory: sessionmaker[Session],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _boom(*args, **kwargs):
        raise RuntimeError("simulated database failure")

    monkeypatch.setattr(Session, "commit", _boom)

    with pytest.raises(RuntimeError, match="simulated database failure"):
        client.post(
            "/api/gamecut/recordings/upload",
            files={"file": ("rollback.mp4", b"should-be-cleaned-up", "video/mp4")},
            data={"probe_metadata": "false"},
        )

    assert not (test_media_root / "rollback.mp4").exists()
    assert list(test_media_root.rglob("*.part")) == []
    with db_session_factory() as db:
        assert db.execute(select(Recording)).scalars().all() == []


def test_storage_volumes_sync_approved_roots_and_preserve_existing_records(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
    tmp_path: Path,
) -> None:
    external_root = tmp_path / "external_ssd"
    external_root.mkdir()
    missing_root = tmp_path / "disconnected_drive"

    existing = _create_volume(
        client,
        name="Custom Primary Name",
        volume_key="custom-primary-key",
        mount_path=test_media_root,
        is_online=True,
        is_default=True,
    )

    original_roots = test_settings.vision_review_media_roots
    test_settings.vision_review_media_roots = json.dumps(
        [test_media_root.as_posix(), external_root.as_posix(), missing_root.as_posix()]
    )
    try:
        listed = client.get("/api/gamecut/storage-volumes")
        assert listed.status_code == 200, listed.text
        items = listed.json()["items"]
        assert len(items) == 3

        by_path = {Path(v["mount_path"]).resolve(): v for v in items}
        primary = by_path[test_media_root.resolve()]
        assert primary["id"] == existing["id"]
        assert primary["name"] == "Custom Primary Name"
        assert primary["volume_key"] == "custom-primary-key"
        assert primary["mount_verified"] is True
        assert primary["is_approved"] is True
        assert primary["total_bytes"] is not None
        assert primary["used_bytes"] is not None
        assert primary["free_bytes"] is not None

        external = by_path[external_root.resolve()]
        assert external["mount_verified"] is True
        assert external["is_online"] is True
        assert external["access_mode"] in {"read_write", "read_only"}

        disconnected = by_path[missing_root.resolve()]
        assert disconnected["mount_verified"] is False
        assert disconnected["is_online"] is False
        assert disconnected["is_writable"] is False
        assert disconnected["access_mode"] == "unavailable"
        assert disconnected["unavailable_reason"] is not None

        # Repeating GET does not duplicate rows or alter existing IDs.
        listed_again = client.get("/api/gamecut/storage-volumes")
        assert listed_again.status_code == 200
        assert [v["id"] for v in listed_again.json()["items"]] == [v["id"] for v in items]
    finally:
        test_settings.vision_review_media_roots = original_roots


def test_upload_rejects_read_only_volume_without_falling_back(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.modules.gamecut.services import ingest_service

    readonly_root = tmp_path / "readonly_archive"
    readonly_root.mkdir()
    original_roots = test_settings.vision_review_media_roots
    test_settings.vision_review_media_roots = json.dumps(
        [test_media_root.as_posix(), readonly_root.as_posix()]
    )
    try:
        readonly_vol = _create_volume(
            client,
            name="Read Only Archive",
            volume_key="readonly-archive",
            mount_path=readonly_root,
            is_online=True,
            is_default=False,
        )

        def _fake_writable(directory: Path) -> bool:
            return directory.resolve() != readonly_root.resolve()

        monkeypatch.setattr(ingest_service, "_is_directory_writable", _fake_writable)

        got = client.get(f"/api/gamecut/storage-volumes/{readonly_vol['id']}")
        assert got.status_code == 200, got.text
        assert got.json()["is_writable"] is False
        assert got.json()["access_mode"] == "read_only"

        resp = client.post(
            "/api/gamecut/recordings/upload",
            files={"file": ("blocked.mp4", b"video-data", "video/mp4")},
            data={"storage_volume_id": str(readonly_vol["id"]), "probe_metadata": "false"},
        )
        assert resp.status_code == 503, resp.text
        assert "read-only" in resp.text.lower()
        # Verify no silent fallback wrote into the default volume or read-only volume.
        assert not (readonly_root / "blocked.mp4").exists()
        assert not (test_media_root / "blocked.mp4").exists()
    finally:
        test_settings.vision_review_media_roots = original_roots


def test_list_storage_files_supports_non_recursive_folder_browsing(
    client: TestClient,
    test_media_root: Path,
) -> None:
    nested = test_media_root / "2026" / "bosses"
    nested.mkdir(parents=True)
    root_clip = test_media_root / "root_clip.mp4"
    root_clip.write_bytes(b"root-clip-bytes")
    year_clip = test_media_root / "2026" / "year_clip.mkv"
    year_clip.write_bytes(b"year-clip-bytes")
    boss_clip = nested / "malenia.mov"
    boss_clip.write_bytes(b"boss-clip-bytes")
    (test_media_root / "2026" / "notes.txt").write_text("ignore", encoding="utf-8")

    # Non-recursive root listing returns only direct files and immediate child directory summaries.
    root_resp = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"recursive": "false"},
    )
    assert root_resp.status_code == 200, root_resp.text
    root_body = root_resp.json()
    assert root_body["recursive"] is False
    assert root_body["parent_subpath"] is None
    assert [item["relative_path"] for item in root_body["items"]] == ["root_clip.mp4"]
    assert len(root_body["directories"]) == 1
    assert root_body["directories"][0]["name"] == "2026"
    assert root_body["directories"][0]["relative_path"] == "2026"
    assert root_body["directories"][0]["video_count"] == 2
    assert root_body["directories"][0]["direct_video_count"] == 1
    assert root_body["directories"][0]["has_subdirectories"] is True

    # Recursive listing inside 2026 returns both direct and nested videos and preserves parent_subpath.
    sub_resp = client.get(
        "/api/gamecut/recordings/storage-files",
        params={"subpath": "2026", "recursive": "true"},
    )
    assert sub_resp.status_code == 200, sub_resp.text
    sub_body = sub_resp.json()
    assert sub_body["parent_subpath"] == ""
    assert [item["relative_path"] for item in sub_body["items"]] == [
        "2026/bosses/malenia.mov",
        "2026/year_clip.mkv",
    ]

    # Importing leaves original files untouched on disk.
    imported = client.post(
        "/api/gamecut/recordings/import",
        json={"relative_paths": ["2026/bosses/malenia.mov"], "probe_metadata": False},
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["imported_count"] == 1
    assert boss_clip.exists() and boss_clip.read_bytes() == b"boss-clip-bytes"


def test_probe_media_metadata_falls_back_gracefully_without_ffprobe(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.modules.gamecut.services import ingest_service

    sample = tmp_path / "sample.mkv"
    sample.write_bytes(b"not-a-real-video")
    monkeypatch.setattr(ingest_service.shutil, "which", lambda _cmd: None)

    duration, metadata = ingest_service.probe_media_metadata(sample, fallback_extension=".mkv")
    assert duration is None
    assert metadata["container_format"] == "mkv"
    assert metadata["is_hdr"] is False
    assert "probed_at" not in metadata

