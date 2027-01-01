from __future__ import annotations

import errno
import importlib.util
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, select, text

from app.core.config import Settings
from app.modules.gamecut.models import StorageVolume
from app.modules.gamecut.schemas.catalog import StorageVolumeRegisterRequest
from app.modules.gamecut.services import volume_discovery_service
from app.modules.gamecut.services.exceptions import ValidationError


def _create_game(client: TestClient, *, slug: str, title: str) -> dict:
    resp = client.post(
        "/api/gamecut/games",
        json={"slug": slug, "title": title, "platform": "PC"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_project(client: TestClient, *, name: str, slug: str, game_id: int | None = None) -> dict:
    resp = client.post(
        "/api/gamecut/projects",
        json={"name": name, "slug": slug, "game_id": game_id},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_discover_os_volumes_filters_system_and_never_auto_registers(
    db_session,
    test_settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_volumes = tmp_path / "Volumes"
    fake_volumes.mkdir()
    (fake_volumes / "FieldSSD").mkdir()
    (fake_volumes / "Macintosh HD").mkdir()
    (fake_volumes / "Preboot").mkdir()
    (fake_volumes / "com.apple.TimeMachine.localsnapshots").mkdir()
    (fake_volumes / ".Spotlight-V100").mkdir()

    root_symlink = fake_volumes / "SystemLink"
    try:
        root_symlink.symlink_to(Path("/"))
    except OSError:
        pass

    monkeypatch.setattr(volume_discovery_service, "get_external_mount_parents", lambda: [fake_volumes])

    discovered = volume_discovery_service.discover_os_volumes(
        db_session,
        test_settings,
        mount_parents=[fake_volumes],
    )
    names = [item.name for item in discovered]
    assert names == ["FieldSSD"]
    assert discovered[0].already_registered is False

    # Discovery must never auto-register volumes.
    registered_count = len(db_session.execute(select(StorageVolume)).scalars().all())
    assert registered_count == 0


def test_register_discovered_volume_deduplicates_and_rejects_system_or_game_images(
    db_session,
    test_settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_volumes = tmp_path / "Volumes"
    ext_drive = fake_volumes / "CaptureSSD"
    ext_drive.mkdir(parents=True)
    monkeypatch.setattr(volume_discovery_service, "get_external_mount_parents", lambda: [fake_volumes])

    first = volume_discovery_service.register_discovered_volume(
        db_session,
        test_settings,
        StorageVolumeRegisterRequest(mount_path=ext_drive.as_posix(), name="Capture SSD"),
    )
    # Re-registering via canonical path (or symlink) preserves stable volume ID.
    symlink_alias = tmp_path / "CaptureSSDAlias"
    symlink_alias.symlink_to(ext_drive)
    second = volume_discovery_service.register_discovered_volume(
        db_session,
        test_settings,
        StorageVolumeRegisterRequest(mount_path=symlink_alias.as_posix()),
    )
    assert second.id == first.id

    # System paths are rejected.
    with pytest.raises(ValidationError):
        volume_discovery_service.register_discovered_volume(
            db_session,
            test_settings,
            StorageVolumeRegisterRequest(mount_path="/System"),
        )

    # Arbitrary unapproved directories outside mount parents are rejected.
    arbitrary = tmp_path / "random_dir"
    arbitrary.mkdir()
    with pytest.raises(ValidationError):
        volume_discovery_service.register_discovered_volume(
            db_session,
            test_settings,
            StorageVolumeRegisterRequest(mount_path=arbitrary.as_posix()),
        )

    # game_images directory is reserved for artwork and rejected.
    game_images_dir = test_settings.effective_game_images_dir
    game_images_dir.mkdir(parents=True, exist_ok=True)
    with pytest.raises(ValidationError, match="game_images"):
        volume_discovery_service.register_discovered_volume(
            db_session,
            test_settings,
            StorageVolumeRegisterRequest(mount_path=game_images_dir.as_posix()),
        )


def test_probe_volume_access_distinguishes_permission_denied_from_unavailable(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = tmp_path / "SamsungT7"
    target.mkdir()

    def _raise_eperm(_path):
        raise PermissionError(errno.EPERM, "Operation not permitted")

    monkeypatch.setattr(volume_discovery_service.os, "scandir", _raise_eperm)
    monkeypatch.setenv("TERM_PROGRAM", "Apple_Terminal")
    result = volume_discovery_service.probe_volume_access(target)
    assert result.access_mode == "permission_denied"
    assert result.is_writable is False
    assert result.permission_guidance is not None
    assert "Removable Volumes" in result.permission_guidance
    assert "Terminal" in result.permission_guidance
    assert "Full Disk Access is not required" in result.permission_guidance

    missing = volume_discovery_service.probe_volume_access(tmp_path / "DoesNotExist")
    assert missing.access_mode == "unavailable"
    assert missing.permission_guidance is None


def test_game_images_isolated_from_browse_import_and_upload(
    client: TestClient,
    test_media_root: Path,
    test_settings: Settings,
) -> None:
    clips_dir = test_media_root / "clips"
    clips_dir.mkdir(parents=True)
    (clips_dir / "session.mp4").write_bytes(b"real-video-bytes")

    game_images_dir = test_settings.effective_game_images_dir
    game_images_dir.mkdir(parents=True, exist_ok=True)
    (game_images_dir / "cover.mp4").write_bytes(b"do-not-expose")

    # Root browse must hide game_images directory and recursive files inside it.
    root_listing = client.get("/api/gamecut/recordings/storage-files", params={"recursive": "true"})
    assert root_listing.status_code == 200, root_listing.text
    body = root_listing.json()
    assert [item["relative_path"] for item in body["items"]] == ["clips/session.mp4"]
    assert all(d["name"].lower() != "game_images" for d in body["directories"])

    # Direct subpath browse into game_images is rejected.
    blocked_browse = client.get("/api/gamecut/recordings/storage-files", params={"subpath": "game_images"})
    assert blocked_browse.status_code == 422, blocked_browse.text

    # Importing a file inside game_images returns an item error.
    blocked_import = client.post(
        "/api/gamecut/recordings/import",
        json={"relative_paths": ["game_images/cover.mp4"], "probe_metadata": False},
    )
    assert blocked_import.status_code == 200, blocked_import.text
    import_body = blocked_import.json()
    assert import_body["imported_count"] == 0
    assert import_body["error_count"] == 1
    assert "game_images" in (import_body["results"][0]["reason"] or "").lower()

    # Uploading directly into game_images is rejected.
    blocked_upload = client.post(
        "/api/gamecut/recordings/upload",
        data={"subdir": "game_images", "probe_metadata": "false"},
        files={"file": ("art.mp4", b"upload-bytes", "video/mp4")},
    )
    assert blocked_upload.status_code == 422, blocked_upload.text
    assert (game_images_dir / "art.mp4").exists() is False


def test_recording_lifecycle_complete_restore_and_cross_entity_search(
    client: TestClient,
    test_media_root: Path,
) -> None:
    game = _create_game(client, slug="baldur-gate-3", title="Baldur's Gate 3")
    project = _create_project(client, name="Act 3 Finale", slug="act-3-finale", game_id=game["id"])

    clip_path = test_media_root / "boss_cut.mp4"
    clip_path.write_bytes(b"boss-cut-video-payload")

    # Importing must leave workflow_status="active" and completed_at=None (never auto-complete).
    import_resp = client.post(
        "/api/gamecut/recordings/import",
        json={
            "game_id": game["id"],
            "relative_paths": ["boss_cut.mp4"],
            "probe_metadata": False,
        },
    )
    assert import_resp.status_code == 200, import_resp.text
    rec = import_resp.json()["results"][0]["recording"]
    assert rec["workflow_status"] == "active"
    assert rec["completed_at"] is None
    assert rec["game_title"] == "Baldur's Gate 3"

    # Link recording to project.
    link_resp = client.post(
        f"/api/gamecut/projects/{project['id']}/recordings",
        json={"recording_id": rec["id"]},
    )
    assert link_resp.status_code in (200, 201), link_resp.text

    # Manually complete recording; file remains untouched and completed_at uses UTC Z format.
    complete_resp = client.post(f"/api/gamecut/recordings/{rec['id']}/complete")
    assert complete_resp.status_code == 200, complete_resp.text
    completed = complete_resp.json()
    assert completed["workflow_status"] == "completed"
    assert completed["completed_at"] is not None
    assert completed["completed_at"].endswith("Z")
    assert clip_path.exists()

    # Cross-entity search matches game title and associated project name.
    by_game = client.get(
        "/api/gamecut/recordings",
        params={"workflow_status": "completed", "search": "Baldur"},
    )
    assert by_game.status_code == 200, by_game.text
    assert by_game.json()["total"] == 1
    assert by_game.json()["items"][0]["id"] == rec["id"]

    by_project = client.get(
        "/api/gamecut/recordings",
        params={"workflow_status": "completed", "search": "Act 3 Finale"},
    )
    assert by_project.status_code == 200, by_project.text
    assert by_project.json()["total"] == 1
    assert by_project.json()["items"][0]["associated_project_names"] == ["Act 3 Finale"]

    # Active filter excludes completed recording.
    active_list = client.get("/api/gamecut/recordings", params={"workflow_status": "active"})
    assert active_list.status_code == 200, active_list.text
    assert active_list.json()["total"] == 0

    # Projects search matches game title.
    proj_search = client.get("/api/gamecut/projects", params={"search": "Baldur"})
    assert proj_search.status_code == 200, proj_search.text
    assert proj_search.json()["total"] == 1
    assert proj_search.json()["items"][0]["id"] == project["id"]

    # Create a Vision Review linked to the project and verify review search matches project/game/id.
    rev_resp = client.post(
        "/api/gamecut/vision-review/reviews",
        json={"name": "Boss Cut Pass", "project_id": project["id"], "recording_ids": [rec["id"]]},
    )
    assert rev_resp.status_code == 201, rev_resp.text
    review_id = rev_resp.json()["id"]

    for query in ("Act 3 Finale", "Baldur", str(review_id)):
        rv_search = client.get("/api/gamecut/vision-review/reviews", params={"search": query})
        assert rv_search.status_code == 200, rv_search.text
        assert rv_search.json()["total"] == 1
        assert rv_search.json()["items"][0]["id"] == review_id

    # Restore recording back to active without duplicating rows or touching files.
    restore_resp = client.post(f"/api/gamecut/recordings/{rec['id']}/restore")
    assert restore_resp.status_code == 200, restore_resp.text
    restored = restore_resp.json()
    assert restored["id"] == rec["id"]
    assert restored["workflow_status"] == "active"
    assert restored["completed_at"] is None
    assert clip_path.exists()


def test_migration_0014_preserves_existing_recordings_and_downgrades_cleanly(tmp_path: Path) -> None:
    if importlib.util.find_spec("alembic") is None:
        pytest.skip("alembic not installed")

    db_path = tmp_path / "migration_0014.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config((backend_dir / "alembic.ini").as_posix())
    cfg.set_main_option("script_location", (backend_dir / "migrations").as_posix())
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "0013_project_completed_at_and_on_hold")
    engine = create_engine(db_url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO gamecut_recordings "
                "(filename, relative_path, availability, review_status, is_deleted, created_at, updated_at) "
                "VALUES ('legacy.mp4', 'legacy.mp4', 'available', 'unreviewed', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
            )
        )

    command.upgrade(cfg, "0014_recording_workflow_status_and_completed_at")
    cols = {col["name"] for col in inspect(engine).get_columns("gamecut_recordings")}
    assert "workflow_status" in cols
    assert "completed_at" in cols

    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT filename, workflow_status, completed_at FROM gamecut_recordings")
        ).fetchone()
        assert row == ("legacy.mp4", "active", None)

    command.downgrade(cfg, "0013_project_completed_at_and_on_hold")
    cols_after = {col["name"] for col in inspect(engine).get_columns("gamecut_recordings")}
    assert "workflow_status" not in cols_after
    assert "completed_at" not in cols_after
    engine.dispose()
