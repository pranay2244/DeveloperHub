from __future__ import annotations

import hashlib
import os
import stat
from collections.abc import Generator
from pathlib import Path

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import Recording
from app.modules.gamecut.services import source_reference_service, volume_discovery_service
from app.modules.gamecut.services.exceptions import VolumeUnavailableError
from tests.conftest import make_alembic_config


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _create_volume(
    client: TestClient,
    *,
    name: str,
    volume_key: str,
    mount_path: Path,
    is_online: bool = True,
    is_default: bool = True,
    volume_type: str = "local",
) -> dict:
    resp = client.post(
        "/api/gamecut/storage-volumes",
        json={
            "name": name,
            "volume_key": volume_key,
            "mount_path": mount_path.as_posix(),
            "volume_type": volume_type,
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


def _snapshot_tree(root: Path) -> dict[str, tuple[int, str]]:
    if not root.exists():
        return {}
    out: dict[str, tuple[int, str]] = {}
    for path in sorted(root.rglob("*")):
        if path.is_file():
            data = path.read_bytes()
            out[path.relative_to(root).as_posix()] = (len(data), _sha256(data))
    return out


def test_register_single_multi_and_folder_zero_copy_and_dedupe(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
) -> None:
    folder = test_media_root / "2026" / "bosses"
    folder.mkdir(parents=True)
    nested = folder / "attempts"
    nested.mkdir(parents=True)
    gi = test_media_root / "game_images"
    gi.mkdir(parents=True)

    single_bytes = b"single-video-bytes-001"
    multi_a_bytes = b"multi-video-bytes-002"
    nested_bytes = b"nested-video-bytes-003"
    (folder / "single.mp4").write_bytes(single_bytes)
    (folder / "multi_a.mkv").write_bytes(multi_a_bytes)
    (nested / "try1.mov").write_bytes(nested_bytes)
    (folder / "notes.txt").write_text("not a video", encoding="utf-8")
    (gi / "cover.mp4").write_bytes(b"should-be-excluded")

    before_media = _snapshot_tree(test_media_root)
    before_workspace = _snapshot_tree(test_settings.effective_editing_workspace_dir)

    vol = _create_volume(client, name="Primary SSD", volume_key="primary-ssd", mount_path=test_media_root)
    game = _create_game(client)

    # Single file registration (zero copy, canonical identity persisted)
    single_resp = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["2026/bosses/single.mp4"],
            "game_id": game["id"],
            "notes": "Boss kill",
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    )
    assert single_resp.status_code == 200, single_resp.text
    single_body = single_resp.json()
    assert single_body["registered_count"] == 1
    assert single_body["skipped_count"] == 0
    assert single_body["error_count"] == 0
    rec = single_body["results"][0]["recording"]
    assert rec["source_path"] == os.path.realpath(folder / "single.mp4")
    assert rec["relative_path"] == "2026/bosses/single.mp4"
    assert rec["volume_identity"] == "vol:primary-ssd"
    assert rec["file_extension"] == ".mp4"
    assert rec["media_type"] == "video/mp4"
    assert rec["file_size_bytes"] == len(single_bytes)
    assert rec["source_mtime_ns"] is not None
    assert rec["source_device_id"] is not None
    assert rec["source_inode"] is not None
    assert rec["sha256"] == _sha256(single_bytes)
    assert rec["fingerprint_status"] == "ready"
    assert rec["fingerprint_progress_pct"] == 100
    assert rec["availability"] == "available"
    assert rec["workflow_status"] == "active"

    # Re-registering the same file updates the existing row cleanly (upsert)
    dup_resp = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["2026/bosses/single.mp4"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    )
    assert dup_resp.status_code == 200, dup_resp.text
    assert dup_resp.json()["registered_count"] == 0
    assert dup_resp.json()["updated_count"] == 1
    assert dup_resp.json()["skipped_count"] == 0

    # Whole folder recursive registration updates already-registered single.mp4 and ignores game_images
    folder_resp = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "folder_subpath": "2026/bosses",
            "recursive": True,
            "game_id": game["id"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    )
    assert folder_resp.status_code == 200, folder_resp.text
    folder_body = folder_resp.json()
    assert folder_body["registered_count"] == 2
    assert folder_body["updated_count"] == 1
    assert folder_body["skipped_count"] == 0
    assert folder_body["error_count"] == 0
    registered_rel_paths = {
        r["relative_path"] for r in folder_body["results"] if r["status"] == "registered"
    }
    assert registered_rel_paths == {
        "2026/bosses/multi_a.mkv",
        "2026/bosses/attempts/try1.mov",
    }

    # Verify zero bytes copied into media_root or editing_workspace
    assert _snapshot_tree(test_media_root) == before_media
    assert _snapshot_tree(test_settings.effective_editing_workspace_dir) == before_workspace


def test_register_allows_read_only_volume_and_rejects_traversal_and_symlink_escape(
    client: TestClient,
    test_media_root: Path,
    tmp_path: Path,
) -> None:
    ro_dir = test_media_root / "archive_ro"
    ro_dir.mkdir(parents=True)
    clip = ro_dir / "readonly.mp4"
    clip_bytes = b"readonly-source-video-bytes"
    clip.write_bytes(clip_bytes)

    outside_file = tmp_path / "secret.mp4"
    outside_file.write_bytes(b"outside-secret")
    escape_link = test_media_root / "escape.mp4"
    escape_link.symlink_to(outside_file)

    vol = _create_volume(client, name="Archive RO", volume_key="archive-ro", mount_path=test_media_root)

    # Make clip read-only to confirm registration only needs read access
    clip.chmod(stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)
    try:
        reg_ok = client.post(
            "/api/gamecut/recordings/register",
            json={
                "storage_volume_id": vol["id"],
                "relative_paths": ["archive_ro/readonly.mp4"],
                "probe_metadata": False,
                "wait_for_fingerprint": True,
            },
        )
        assert reg_ok.status_code == 200, reg_ok.text
        assert reg_ok.json()["registered_count"] == 1
        assert reg_ok.json()["results"][0]["recording"]["sha256"] == _sha256(clip_bytes)

        # Traversal and symlink escape are rejected
        bad_resp = client.post(
            "/api/gamecut/recordings/register",
            json={
                "storage_volume_id": vol["id"],
                "relative_paths": ["../secret.mp4", "escape.mp4"],
                "probe_metadata": False,
            },
        )
        assert bad_resp.status_code == 200, bad_resp.text
        assert bad_resp.json()["registered_count"] == 0
        assert bad_resp.json()["error_count"] == 2
        assert all(item["status"] == "error" for item in bad_resp.json()["results"])
    finally:
        clip.chmod(stat.S_IRUSR | stat.S_IWUSR)


def test_fingerprint_status_verify_fast_path_missing_changed_and_relink(
    client: TestClient,
    test_media_root: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    original_bytes = b"authentic-gameplay-recording-data" * 16
    alt_bytes = b"completely-different-recording-data" * 16
    orig_file = test_media_root / "run_01.mp4"
    other_file = test_media_root / "other_clip.mp4"
    orig_file.write_bytes(original_bytes)
    other_file.write_bytes(alt_bytes)

    vol = _create_volume(client, name="Main", volume_key="main-vol", mount_path=test_media_root)
    game = _create_game(client, slug="hades-2", title="Hades II")

    reg = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["run_01.mp4"],
            "game_id": game["id"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    ).json()
    rec_id = reg["results"][0]["recording_id"]
    baseline_sha = _sha256(original_bytes)

    # Fingerprint status endpoint reports ready state and baseline hash
    fp_resp = client.get(f"/api/gamecut/recordings/{rec_id}/fingerprint-status")
    assert fp_resp.status_code == 200, fp_resp.text
    fp = fp_resp.json()
    assert fp["fingerprint_status"] == "ready"
    assert fp["fingerprint_progress_pct"] == 100
    assert fp["sha256"] == baseline_sha
    assert fp["availability"] == "available"

    # Metadata fast-path verify skips re-hashing when identity matches
    hash_calls = {"count": 0}
    real_stream = source_reference_service.stream_sha256_file

    def _counting_stream(*args, **kwargs):
        hash_calls["count"] += 1
        return real_stream(*args, **kwargs)

    monkeypatch.setattr(source_reference_service, "stream_sha256_file", _counting_stream)

    fast_verify = client.post(f"/api/gamecut/recordings/{rec_id}/verify")
    assert fast_verify.status_code == 200, fast_verify.text
    assert fast_verify.json()["verified"] is True
    assert fast_verify.json()["rehashed"] is False
    assert hash_calls["count"] == 0

    # Forced hash verification streams SHA-256
    forced_verify = client.post(f"/api/gamecut/recordings/{rec_id}/verify?force_hash=true")
    assert forced_verify.status_code == 200, forced_verify.text
    assert forced_verify.json()["verified"] is True
    assert forced_verify.json()["rehashed"] is True
    assert hash_calls["count"] == 1

    # Content changed -> marks 'changed' and preserves original baseline sha256
    orig_file.write_bytes(b"corrupted-or-replaced-bytes")
    changed_verify = client.post(f"/api/gamecut/recordings/{rec_id}/verify")
    assert changed_verify.status_code == 200, changed_verify.text
    changed = changed_verify.json()
    assert changed["availability"] == "changed"
    assert changed["verified"] is False
    assert changed["stored_sha256"] == baseline_sha
    assert changed["computed_sha256"] != baseline_sha
    assert changed["recording"]["sha256"] == baseline_sha

    # Move authentic file to renamed location; old path missing -> 'missing'
    renamed_file = test_media_root / "renamed" / "run_01_moved.mp4"
    renamed_file.parent.mkdir(parents=True)
    orig_file.unlink()
    renamed_file.write_bytes(original_bytes)

    missing_verify = client.post(f"/api/gamecut/recordings/{rec_id}/verify")
    assert missing_verify.status_code == 200, missing_verify.text
    assert missing_verify.json()["availability"] == "missing"

    # Relink rejects mismatched file without overwriting original record
    mismatch_resp = client.post(
        f"/api/gamecut/recordings/{rec_id}/relink",
        json={"storage_volume_id": vol["id"], "relative_path": "other_clip.mp4"},
    )
    assert mismatch_resp.status_code == 200, mismatch_resp.text
    mismatch = mismatch_resp.json()
    assert mismatch["status"] == "hash_mismatch"
    assert mismatch["matched"] is False
    assert mismatch["recording"]["availability"] == "missing"
    assert mismatch["recording"]["sha256"] == baseline_sha

    # Explicit register_as_new creates a separate recording and leaves original untouched
    as_new_resp = client.post(
        f"/api/gamecut/recordings/{rec_id}/relink",
        json={
            "storage_volume_id": vol["id"],
            "relative_path": "other_clip.mp4",
            "register_as_new": True,
        },
    )
    assert as_new_resp.status_code == 200, as_new_resp.text
    as_new = as_new_resp.json()
    assert as_new["status"] == "registered_new"
    assert as_new["recording"]["id"] != rec_id
    assert as_new["recording"]["sha256"] == _sha256(alt_bytes)

    # Relink to matching SHA-256 succeeds and preserves ID & game link
    relink_ok = client.post(
        f"/api/gamecut/recordings/{rec_id}/relink",
        json={"storage_volume_id": vol["id"], "relative_path": "renamed/run_01_moved.mp4"},
    )
    assert relink_ok.status_code == 200, relink_ok.text
    relinked = relink_ok.json()
    assert relinked["status"] == "relinked"
    assert relinked["matched"] is True
    assert relinked["recording"]["id"] == rec_id
    assert relinked["recording"]["game_id"] == game["id"]
    assert relinked["recording"]["availability"] == "available"
    assert relinked["recording"]["source_path"] == os.path.realpath(renamed_file)


def test_batch_relink_reports_relinked_ambiguous_unmatched(
    client: TestClient,
    test_media_root: Path,
) -> None:
    data_unique = b"unique-recording-payload-111"
    data_dup = b"duplicate-recording-payload-222"
    data_lost = b"lost-recording-payload-333"

    f_unique = test_media_root / "u.mp4"
    f_dup = test_media_root / "d.mp4"
    f_lost = test_media_root / "l.mp4"
    f_unique.write_bytes(data_unique)
    f_dup.write_bytes(data_dup)
    f_lost.write_bytes(data_lost)

    vol = _create_volume(client, name="Vault", volume_key="vault-vol", mount_path=test_media_root)
    reg = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["u.mp4", "d.mp4", "l.mp4"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    ).json()
    by_name = {item["filename"]: item["recording_id"] for item in reg["results"]}

    # Remove originals and place relocated copies in 'moved/'
    f_unique.unlink()
    f_dup.unlink()
    f_lost.unlink()
    moved = test_media_root / "moved"
    moved.mkdir(parents=True)
    (moved / "u_new.mp4").write_bytes(data_unique)
    (moved / "d_copy1.mp4").write_bytes(data_dup)
    (moved / "d_copy2.mp4").write_bytes(data_dup)
    (moved / "extra.mp4").write_bytes(b"unrelated-file-444")

    for rec_id in by_name.values():
        v = client.post(f"/api/gamecut/recordings/{rec_id}/verify").json()
        assert v["availability"] == "missing"

    batch = client.post(
        "/api/gamecut/recordings/relink-batch",
        json={"storage_volume_id": vol["id"], "folder_subpath": "moved", "recursive": True},
    )
    assert batch.status_code == 200, batch.text
    body = batch.json()
    assert [i["recording_id"] for i in body["relinked"]] == [by_name["u.mp4"]]
    assert [i["recording_id"] for i in body["ambiguous"]] == [by_name["d.mp4"]]
    assert len(body["ambiguous"][0]["candidate_paths"]) == 2
    assert [i["recording_id"] for i in body["unmatched_recordings"]] == [by_name["l.mp4"]]
    assert "moved/extra.mp4" in body["unmatched_files"]


def test_verify_distinguishes_disconnected_and_permission_denied(
    client: TestClient,
    test_media_root: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clip = test_media_root / "ext.mp4"
    clip.write_bytes(b"external-drive-content")
    vol = _create_volume(client, name="External T7", volume_key="ext-t7", mount_path=test_media_root)

    reg = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["ext.mp4"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    ).json()
    rec_id = reg["results"][0]["recording_id"]

    # Simulate macOS permission denied -> preserves availability, returns Removable Volumes guidance
    def _raise_perm(*args, **kwargs):
        raise VolumeUnavailableError(volume_discovery_service.build_macos_permission_guidance())

    monkeypatch.setattr(source_reference_service.ingest_service, "resolve_storage_root", _raise_perm)
    perm_resp = client.post(f"/api/gamecut/recordings/{rec_id}/verify")
    assert perm_resp.status_code == 200, perm_resp.text
    assert perm_resp.json()["verified"] is False
    assert perm_resp.json()["availability"] == "available"
    assert "Removable Volumes" in (perm_resp.json()["permission_guidance"] or "")

    # Simulate disconnected/unmounted drive -> marks 'disconnected', NOT 'missing'
    def _raise_offline(*args, **kwargs):
        raise VolumeUnavailableError("Drive is unmounted or offline.")

    monkeypatch.setattr(source_reference_service.ingest_service, "resolve_storage_root", _raise_offline)
    disc_resp = client.post(f"/api/gamecut/recordings/{rec_id}/verify")
    assert disc_resp.status_code == 200, disc_resp.text
    assert disc_resp.json()["availability"] == "disconnected"
    assert disc_resp.json()["verified"] is False


def test_editing_workspace_staging_copies_only_selected_reuses_and_cleans_up(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
) -> None:
    a_bytes = b"stage-clip-alpha"
    b_bytes = b"stage-clip-beta"
    (test_media_root / "alpha.mp4").write_bytes(a_bytes)
    (test_media_root / "beta.mp4").write_bytes(b_bytes)

    vol = _create_volume(client, name="SourceVol", volume_key="source-vol", mount_path=test_media_root)
    reg = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["alpha.mp4", "beta.mp4"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    ).json()
    alpha_id = reg["results"][0]["recording_id"]

    # Stage ONLY alpha
    stage_1 = client.post(
        "/api/gamecut/recordings/stage",
        json={"job_key": "edit-job-1", "recording_ids": [alpha_id], "reuse_existing": True},
    )
    assert stage_1.status_code == 200, stage_1.text
    s1 = stage_1.json()
    assert len(s1["staged"]) == 1
    assert s1["staged"][0]["recording_id"] == alpha_id
    assert s1["staged"][0]["reused"] is False
    staged_file = Path(s1["staged"][0]["staged_path"])
    assert staged_file.exists()
    assert staged_file.read_bytes() == a_bytes

    # Re-staging same job reuses verified SHA-256 copy
    stage_2 = client.post(
        "/api/gamecut/recordings/stage",
        json={"job_key": "edit-job-1", "recording_ids": [alpha_id], "reuse_existing": True},
    )
    assert stage_2.status_code == 200, stage_2.text
    assert stage_2.json()["staged"][0]["reused"] is True

    # Cleanup removes staged workspace folder without modifying source files
    cleanup = client.delete("/api/gamecut/recordings/stage/edit-job-1")
    assert cleanup.status_code == 204
    assert not staged_file.exists()
    assert (test_media_root / "alpha.mp4").read_bytes() == a_bytes
    assert (test_media_root / "beta.mp4").read_bytes() == b_bytes


def test_complete_and_restore_preserve_source_reference_metadata(
    client: TestClient,
    test_media_root: Path,
) -> None:
    clip = test_media_root / "done_clip.mp4"
    clip.write_bytes(b"completed-clip-bytes")
    vol = _create_volume(client, name="Main", volume_key="main-life", mount_path=test_media_root)
    reg = client.post(
        "/api/gamecut/recordings/register",
        json={
            "storage_volume_id": vol["id"],
            "relative_paths": ["done_clip.mp4"],
            "probe_metadata": False,
            "wait_for_fingerprint": True,
        },
    ).json()
    rec_id = reg["results"][0]["recording_id"]

    completed = client.post(f"/api/gamecut/recordings/{rec_id}/complete")
    assert completed.status_code == 200, completed.text
    assert completed.json()["workflow_status"] == "completed"
    assert completed.json()["availability"] == "available"
    assert completed.json()["source_path"] == os.path.realpath(clip)

    restored = client.post(f"/api/gamecut/recordings/{rec_id}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["workflow_status"] == "active"
    assert restored.json()["completed_at"] is None
    assert restored.json()["source_path"] == os.path.realpath(clip)


def test_migration_0015_upgrade_downgrade_adds_source_reference_columns(
    tmp_path: Path,
    db_session_factory: sessionmaker[Session],
) -> None:
    db_path = tmp_path / "mig0015.db"
    cfg = make_alembic_config(f"sqlite:///{db_path.as_posix()}")
    command.upgrade(cfg, "0015_recording_source_referencing_and_fingerprint")

    from sqlalchemy import create_engine

    engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    try:
        cols = {c["name"] for c in inspect(engine).get_columns("gamecut_recordings")}
        for required in (
            "source_path",
            "volume_identity",
            "file_extension",
            "media_type",
            "source_mtime_ns",
            "source_modified_at",
            "source_device_id",
            "source_inode",
            "fingerprint_status",
            "fingerprint_progress_pct",
            "fingerprint_error",
            "last_verified_at",
        ):
            assert required in cols

        command.downgrade(cfg, "0014_recording_workflow_status_and_completed_at")
        cols_after_down = {c["name"] for c in inspect(engine).get_columns("gamecut_recordings")}
        assert "source_path" not in cols_after_down
        assert "fingerprint_status" not in cols_after_down

        command.upgrade(cfg, "head")
        cols_after_up = {c["name"] for c in inspect(engine).get_columns("gamecut_recordings")}
        assert "source_path" in cols_after_up
    finally:
        engine.dispose()

    with db_session_factory() as db:
        assert isinstance(db.execute(select(Recording)).all(), list)
