from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
import hashlib
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.session import create_db_engine, create_session_factory, get_db
from app.main import create_app
from app.modules.gamecut.models import AnalysisPlan
from app.modules.gamecut.services import (
    native_picker_service,
    source_reference_service,
    thumbnail_service,
    volume_discovery_service,
)
from tests.conftest import make_alembic_config


def _make_settings(tmp_path: Path) -> Settings:
    media_root = tmp_path / "media"
    media_root.mkdir(parents=True, exist_ok=True)
    db_file = tmp_path / "test.db"
    return Settings(
        app_env="test",
        database_url=f"sqlite:///{db_file.as_posix()}",
        vision_review_media_roots=str(media_root),
        game_images_storage_dir=str(media_root / "game_images"),
        editing_workspace_dir=str(tmp_path / "editing_workspace"),
        thumbnails_cache_dir=str(tmp_path / "thumbnails"),
    )


@contextmanager
def _isolated_client(tmp_path: Path) -> Generator[tuple[TestClient, Settings], None, None]:
    settings = _make_settings(tmp_path)
    command.upgrade(make_alembic_config(settings.effective_database_url), "head")
    db_engine = create_db_engine(settings)
    session_factory = create_session_factory(db_engine)
    app = create_app(settings)
    app.state.session_factory = session_factory

    def _override_get_db() -> Generator[Session, None, None]:
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    try:
        with TestClient(app) as test_client:
            yield test_client, settings
    finally:
        app.dependency_overrides.clear()
        db_engine.dispose()


def test_native_picker_macos_and_windows_mocked(tmp_path: Path) -> None:
    chosen = tmp_path / "captures"
    chosen.mkdir()

    ok_proc = subprocess.CompletedProcess(args=[], returncode=0, stdout=f"{chosen.as_posix()}\n", stderr="")
    cancel_proc = subprocess.CompletedProcess(args=[], returncode=1, stdout="", stderr="User canceled. (-128)")
    perm_proc = subprocess.CompletedProcess(
        args=[], returncode=1, stdout="", stderr="Not authorized to send Apple events. (-1743)"
    )

    with patch.object(native_picker_service, "_run_subprocess", return_value=ok_proc):
        assert native_picker_service.pick_folder(platform_name="darwin") == chosen.resolve()

    with patch.object(native_picker_service, "_run_subprocess", return_value=cancel_proc):
        with pytest.raises(native_picker_service.NativePickerCancelledError):
            native_picker_service.pick_folder(platform_name="darwin")

    with patch.object(native_picker_service, "_run_subprocess", return_value=perm_proc):
        with pytest.raises(native_picker_service.NativePickerPermissionError):
            native_picker_service.pick_folder(platform_name="darwin")

    win_cancel = subprocess.CompletedProcess(args=[], returncode=2, stdout="", stderr="")
    with patch.object(native_picker_service, "_run_subprocess", return_value=win_cancel):
        with pytest.raises(native_picker_service.NativePickerCancelledError):
            native_picker_service.pick_folder(platform_name="win32")

    with patch.object(native_picker_service, "_run_subprocess", return_value=ok_proc):
        assert native_picker_service.pick_file(platform_name="win32") == chosen.resolve()

    with patch.dict("os.environ", {"DISPLAY": "", "WAYLAND_DISPLAY": ""}):
        caps = native_picker_service.get_native_picker_capabilities("linux")
        assert caps.supported is False
        assert caps.supports_folder is False
        with pytest.raises(native_picker_service.NativePickerUnavailableError):
            native_picker_service.pick_folder(platform_name="linux")


def test_thumbnail_cache_isolation_and_reuse(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    cache_dir = thumbnail_service.resolve_thumbnails_cache_dir(settings)
    assert cache_dir == (tmp_path / "thumbnails").resolve()

    bad_settings = settings.model_copy(update={"thumbnails_cache_dir": str(settings.effective_game_images_dir)})
    with pytest.raises(ValueError, match="isolated"):
        thumbnail_service.resolve_thumbnails_cache_dir(bad_settings)

    key_a = thumbnail_service.build_thumbnail_cache_key(source_path="/a.mp4", sha256="abc123")
    key_b = thumbnail_service.build_thumbnail_cache_key(source_path="/renamed.mp4", sha256="abc123")
    assert key_a == key_b

    video = tmp_path / "clip.mp4"
    video.write_bytes(b"fake-video-bytes")
    with patch("shutil.which", return_value=None):
        assert thumbnail_service.get_or_generate_thumbnail(settings, video) is None


def test_approve_internal_folder_scan_register_no_copy_and_health_privacy(tmp_path: Path) -> None:
    with _isolated_client(tmp_path) as (client, settings):
        volume_discovery_service.invalidate_storage_health_cache()

        internal_dir = tmp_path / "DesktopClips"
        nested = internal_dir / "session1"
        nested.mkdir(parents=True)
        clip = nested / "match01.mp4"
        payload_bytes = b"zero-copy-recording-data-12345"
        clip.write_bytes(payload_bytes)

        # First scan reports needs_approval without copying anything.
        scan1 = client.post("/api/gamecut/recordings/scan-folder", json={"folder_path": internal_dir.as_posix()})
        assert scan1.status_code == 200
        body1 = scan1.json()
        assert body1["status"] == "needs_approval"
        assert body1["needs_approval"] is True

        # Approve forbidden OS directory rejected.
        bad = client.post("/api/gamecut/storage-volumes/approve-folder", json={"folder_path": "/etc"})
        assert bad.status_code == 422

        # Approve game_images rejected.
        gi = settings.effective_game_images_dir
        gi.mkdir(parents=True, exist_ok=True)
        bad_gi = client.post("/api/gamecut/storage-volumes/approve-folder", json={"folder_path": gi.as_posix()})
        assert bad_gi.status_code == 422

        # Approve valid internal folder.
        approved = client.post(
            "/api/gamecut/storage-volumes/approve-folder",
            json={"folder_path": internal_dir.as_posix(), "name": "Desktop Clips"},
        )
        assert approved.status_code == 201
        vol_id = approved.json()["id"]

        # Re-scan discovers nested video.
        scan2 = client.post("/api/gamecut/recordings/scan-folder", json={"folder_path": internal_dir.as_posix()})
        assert scan2.status_code == 200
        body2 = scan2.json()
        assert body2["status"] == "ok"
        assert body2["total_count"] == 1
        assert body2["items"][0]["relative_folder"] == "session1"
        assert body2["items"][0]["already_registered"] is False

        # Register zero-copy reference.
        reg = client.post(
            "/api/gamecut/recordings/register",
            json={
                "storage_volume_id": vol_id,
                "relative_paths": [body2["items"][0]["relative_path"]],
                "probe_metadata": False,
                "wait_for_fingerprint": True,
            },
        )
        assert reg.status_code == 200
        reg_body = reg.json()
        assert reg_body["registered_count"] == 1
        rec_id = reg_body["results"][0]["recording_id"]

        # Ensure zero-copy: nothing copied into backend media root.
        media_files = list(settings.effective_vision_review_media_roots[0].rglob("*.mp4"))
        assert media_files == []

        # Health API exposes storage status from DB only (NO live drive probing, NO absolute paths).
        with patch.object(volume_discovery_service, "probe_volume_access") as mock_probe:
            health = client.get("/api/health")
            mock_probe.assert_not_called()
        assert health.status_code == 200
        h_json = health.json()
        assert h_json["status"] == "ok"
        assert len(h_json["storage"]) >= 1
        serialized_health = str(h_json["storage"])
        assert internal_dir.as_posix() not in serialized_health
        assert tmp_path.as_posix() not in serialized_health
        entry = next(item for item in h_json["storage"] if item["display_name"] == "Desktop Clips")
        assert entry["status"] in {"connected", "read_only"}
        assert "mount_path" not in entry

        # Unregistering volume preserves existing recordings.
        delete_resp = client.delete(f"/api/gamecut/storage-volumes/{vol_id}")
        assert delete_resp.status_code == 204
        rec_resp = client.get(f"/api/gamecut/recordings/{rec_id}")
        assert rec_resp.status_code == 200
        assert rec_resp.json()["storage_volume_id"] is None


def test_relink_exact_match_and_replace_preview_confirm(tmp_path: Path) -> None:
    with _isolated_client(tmp_path) as (client, _settings):
        folder = tmp_path / "Library"
        folder.mkdir()
        orig = folder / "original.mp4"
        moved = folder / "renamed_original.mp4"
        different = folder / "different.mp4"
        orig_bytes = b"exact-content-aaa"
        diff_bytes = b"different-content-bbb"
        orig.write_bytes(orig_bytes)
        moved.write_bytes(orig_bytes)
        different.write_bytes(diff_bytes)

        vol_resp = client.post("/api/gamecut/storage-volumes/approve-folder", json={"folder_path": folder.as_posix()})
        assert vol_resp.status_code == 201, vol_resp.text
        vol = vol_resp.json()
        game_resp = client.post("/api/gamecut/games", json={"slug": "test-game", "title": "Test Game"})
        assert game_resp.status_code == 201, game_resp.text
        game = game_resp.json()
        reg = client.post(
            "/api/gamecut/recordings/register",
            json={
                "storage_volume_id": vol["id"],
                "relative_paths": ["original.mp4"],
                "game_id": game["id"],
                "probe_metadata": False,
                "wait_for_fingerprint": True,
            },
        ).json()
        rec_id = reg["results"][0]["recording_id"]

        # Seed an active AnalysisPlan to verify intentional replace marks it superseded.
        session_factory = client.app.state.session_factory  # type: ignore[attr-defined]
        with session_factory() as db:
            db.add(
                AnalysisPlan(
                    recording_id=rec_id,
                    version=1,
                    title="Initial Plan",
                    mode="manual",
                    status="approved",
                )
            )
            db.commit()

        # Relink with mismatched file is refused.
        mismatch = client.post(
            f"/api/gamecut/recordings/{rec_id}/relink-file",
            json={"candidate_path": different.as_posix()},
        )
        assert mismatch.status_code == 200
        assert mismatch.json()["status"] == "hash_mismatch"

        # Relink with identical content succeeds and appends a file_version entry.
        relinked = client.post(
            f"/api/gamecut/recordings/{rec_id}/relink-file",
            json={"candidate_path": moved.as_posix()},
        )
        assert relinked.status_code == 200
        r_body = relinked.json()
        assert r_body["status"] == "relinked"
        assert r_body["recording"]["id"] == rec_id
        assert r_body["recording"]["game_id"] == game["id"]
        assert r_body["recording"]["source_path"] == moved.resolve().as_posix()
        assert len(r_body["recording"]["file_versions"]) == 2

        # Replace preview does NOT modify DB.
        preview = client.post(
            f"/api/gamecut/recordings/{rec_id}/replace-source",
            json={"candidate_path": different.as_posix(), "confirmed": False},
        )
        assert preview.status_code == 200
        p_body = preview.json()
        assert p_body["status"] == "preview"
        assert p_body["preview"]["hashes_match"] is False
        assert p_body["preview"]["dependent_analysis_plans_count"] == 1
        assert client.get(f"/api/gamecut/recordings/{rec_id}").json()["sha256"] == hashlib.sha256(orig_bytes).hexdigest()

        # Replace confirmed updates source, fingerprint, file_versions, and marks AnalysisPlan superseded.
        replaced = client.post(
            f"/api/gamecut/recordings/{rec_id}/replace-source",
            json={"candidate_path": different.as_posix(), "confirmed": True},
        )
        assert replaced.status_code == 200
        rep_body = replaced.json()
        assert rep_body["status"] == "replaced"
        assert rep_body["stale_analysis_plans_marked"] == 1
        assert rep_body["recording"]["sha256"] == hashlib.sha256(diff_bytes).hexdigest()
        assert len(rep_body["recording"]["file_versions"]) == 3

        with session_factory() as db:
            plan = db.query(AnalysisPlan).filter(AnalysisPlan.recording_id == rec_id).one()
            assert plan.status == "superseded"


def test_batch_register_52_videos_upserts_duplicates_and_sorts_by_modified_date(tmp_path: Path) -> None:
    import os

    with _isolated_client(tmp_path) as (client, _settings):
        folder = tmp_path / "LargeBatch"
        folder.mkdir()

        rel_paths: list[str] = []
        for i in range(52):
            name = f"clip_{52 - i:02d}.mp4"
            fp = folder / name
            fp.write_bytes(f"video-{i}".encode("utf-8"))
            # Stagger mtime so sorting by source_modified_at is deterministic and distinct from filename order.
            mtime = 1_700_000_000 + i * 60
            os.utime(fp, (mtime, mtime))
            rel_paths.append(name)

        vol_resp = client.post("/api/gamecut/storage-volumes/approve-folder", json={"folder_path": folder.as_posix()})
        assert vol_resp.status_code == 201, vol_resp.text
        vol = vol_resp.json()

        # Batch register all 52 without blocking on ffmpeg/ffprobe or racing background worker threads.
        with (
            patch.object(source_reference_service, "enqueue_fingerprint_task") as mock_enqueue,
            patch("app.modules.gamecut.services.ingest_service.probe_media_metadata") as mock_probe,
        ):
            reg1 = client.post(
                "/api/gamecut/recordings/register",
                json={
                    "storage_volume_id": vol["id"],
                    "relative_paths": rel_paths,
                    "wait_for_fingerprint": False,
                },
            )
            assert reg1.status_code == 200
            body1 = reg1.json()
            assert body1["registered_count"] == 52
            assert body1["updated_count"] == 0
            assert body1["error_count"] == 0
            assert body1["fingerprints_queued"] == 52
            assert mock_enqueue.call_count == 52
            assert all(
                item["recording"]["availability"] == "unverified"
                and item["recording"]["last_verified_at"] is None
                for item in body1["results"]
            )
            mock_probe.assert_not_called()

            # Re-registering all 52 updates existing rows cleanly instead of erroring or duplicating.
            reg2 = client.post(
                "/api/gamecut/recordings/register",
                json={
                    "storage_volume_id": vol["id"],
                    "relative_paths": rel_paths,
                    "notes": "re-imported",
                    "wait_for_fingerprint": False,
                },
            )
            assert reg2.status_code == 200
            body2 = reg2.json()
            assert body2["registered_count"] == 0
            assert body2["updated_count"] == 52
            assert body2["error_count"] == 0

        # Verify sorting by filename A-Z and by file modified date (newest first).
        by_name = client.get("/api/gamecut/recordings?sort_by=filename&sort_dir=asc&limit=100")
        assert by_name.status_code == 200
        name_items = by_name.json()["items"]
        assert by_name.json()["total"] == 52
        assert name_items[0]["filename"] == "clip_01.mp4"
        assert name_items[-1]["filename"] == "clip_52.mp4"

        by_mtime = client.get("/api/gamecut/recordings?sort_by=source_modified_at&sort_dir=asc&limit=100")
        assert by_mtime.status_code == 200
        mtime_items = by_mtime.json()["items"]
        # i=0 had the oldest mtime (clip_52.mp4); i=51 had the newest mtime (clip_01.mp4)
        assert mtime_items[0]["filename"] == "clip_52.mp4"
        assert mtime_items[-1]["filename"] == "clip_01.mp4"


def test_register_new_discovered_volume_succeeds(tmp_path: Path) -> None:
    with _isolated_client(tmp_path) as (client, _settings):
        ssd_dir = tmp_path / "MySSD"
        ssd_dir.mkdir()

        with patch.object(volume_discovery_service, "is_eligible_external_mount_path", return_value=True):
            resp = client.post(
                "/api/gamecut/storage-volumes/register",
                json={"mount_path": ssd_dir.as_posix(), "name": "MySSD"},
            )
        assert resp.status_code == 201
        body = resp.json()
        assert body["name"] == "MySSD"
        assert body["is_online"] is True


