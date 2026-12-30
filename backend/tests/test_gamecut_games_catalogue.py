from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.session import create_db_engine
from app.models import Game
from app.modules.gamecut.backfill_game_images import backfill_game_images
from app.modules.gamecut.services import catalog_service, game_image_service
from app.modules.gamecut.services.exceptions import (
    PayloadTooLargeError,
    UnsupportedMediaTypeError,
    ValidationError,
)
from app.modules.gamecut.services.game_image_service import RemoteFetchResponse
from tests.conftest import make_alembic_config

# Minimal valid 1x1 PNG bytes.
VALID_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    b"\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)
VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
ASSET_KEY_PATTERN = re.compile(r"^[a-f0-9]{32}\.(jpg|png|webp|gif)$")


def _public_resolver(hostname: str, port: int) -> str:
    return "93.184.216.34"


def _make_static_fetcher(
    body: bytes = VALID_PNG_BYTES,
    *,
    status_code: int = 200,
    content_type: str = "image/png",
    location: str | None = None,
):
    def _fetch(**_kwargs: object) -> RemoteFetchResponse:
        headers = {"content-type": content_type}
        if location is not None:
            headers["location"] = location
        return RemoteFetchResponse(status_code=status_code, headers=headers, body=body)

    return _fetch


def test_games_empty_create_edit_slug_and_duplicate_validation(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    empty = client.get("/api/gamecut/games")
    assert empty.status_code == 200
    assert empty.json()["items"] == []
    assert empty.json()["total"] == 0

    fetch_calls = 0

    def _counting_ingest(settings: Settings, raw_url: str, **_kwargs: object) -> tuple[str, str]:
        nonlocal fetch_calls
        fetch_calls += 1
        return game_image_service.ingest_remote_game_image(
            settings,
            raw_url,
            fetcher=_make_static_fetcher(VALID_JPEG_BYTES, content_type="image/jpeg"),
            resolver=_public_resolver,
        )

    with patch.object(game_image_service, "ingest_remote_game_image", side_effect=_counting_ingest):
        created = client.post(
            "/api/gamecut/games",
            json={
                "title": "Elden Ring",
                "slug": "elden-ring",
                "platform": "PC",
                "genre": "Action RPG",
                "developer": "FromSoftware",
                "release_year": 2022,
                "description": "Open-world action RPG.",
                "default_tags": ["souls", "boss-rush"],
                "image_url": "https://cdn.example.com/elden-ring.jpg",
            },
        )
        assert created.status_code == 201
        game = created.json()
        assert fetch_calls == 1
        assert game["image_url"] is None
        assert game["image_asset_key"] is not None
        assert ASSET_KEY_PATTERN.fullmatch(game["image_asset_key"])
        assert game["resolved_image_url"] == (
            f"/api/gamecut/games/{game['id']}/image?v={game['image_asset_key']}"
        )

        # Verify persisted DB row also cleared image_url and stores only image_asset_key.
        with db_session_factory() as db_session:
            row = db_session.execute(select(Game).where(Game.id == game["id"])).scalar_one()
            assert row.image_url is None
            assert row.image_asset_key == game["image_asset_key"]

        # Duplicate slug rejected with 409 BEFORE any outbound image download.
        dup = client.post(
            "/api/gamecut/games",
            json={
                "title": "Elden Ring Duplicate",
                "slug": "elden-ring",
                "image_url": "https://cdn.example.com/dup.jpg",
            },
        )
        assert dup.status_code == 409
        assert dup.json()["code"] == "conflict"
        assert fetch_calls == 1
        assert client.get(f"/api/gamecut/games/{game['id']}").json()["title"] == "Elden Ring"

    # Unsafe slugs and non-http(s) image URLs rejected with 422.
    bad_slug = client.post(
        "/api/gamecut/games",
        json={"title": "Bad Slug", "slug": "../escape/path"},
    )
    assert bad_slug.status_code == 422

    bad_url = client.post(
        "/api/gamecut/games",
        json={"title": "Bad URL", "slug": "bad-url", "image_url": "javascript:alert(1)"},
    )
    assert bad_url.status_code == 422

    local_path = client.post(
        "/api/gamecut/games",
        json={"title": "Local Path", "slug": "local-path", "image_url": "file:///Users/me/cover.png"},
    )
    assert local_path.status_code == 422

    # Editing unrelated fields preserves managed image asset without re-fetching.
    patched = client.patch(
        f"/api/gamecut/games/{game['id']}",
        json={"description": "Updated description."},
    )
    assert patched.status_code == 200
    assert patched.json()["description"] == "Updated description."
    assert patched.json()["image_url"] is None
    assert patched.json()["image_asset_key"] == game["image_asset_key"]
    assert patched.json()["resolved_image_url"] == game["resolved_image_url"]


def test_remote_image_ssrf_redirects_invalid_and_oversized_guards(
    test_settings: Settings,
) -> None:
    # Reject unsafe URLs and non-public IP addresses.
    for unsafe_url in (
        "http://localhost/cover.png",
        "http://127.0.0.1/cover.png",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/secret.png",
        "http://user:pass@cdn.example.com/cover.png",
        "file:///etc/passwd",
    ):
        with pytest.raises(ValidationError):
            game_image_service.ingest_remote_game_image(
                test_settings,
                unsafe_url,
                fetcher=_make_static_fetcher(VALID_PNG_BYTES),
            )

    # Reject redirect pointing to loopback/private host.
    def _redirect_to_internal(**kwargs: object) -> RemoteFetchResponse:
        if kwargs.get("hostname") == "cdn.example.com":
            return RemoteFetchResponse(
                status_code=302,
                headers={"location": "http://127.0.0.1:8000/internal.png"},
                body=b"",
            )
        return RemoteFetchResponse(
            status_code=200,
            headers={"content-type": "image/png"},
            body=VALID_PNG_BYTES,
        )

    with pytest.raises(ValidationError):
        game_image_service.ingest_remote_game_image(
            test_settings,
            "https://cdn.example.com/start.png",
            fetcher=_redirect_to_internal,
            resolver=_public_resolver,
        )

    # Reject SVG/HTML responses and spoofed MIME content.
    with pytest.raises(UnsupportedMediaTypeError):
        game_image_service.ingest_remote_game_image(
            test_settings,
            "https://cdn.example.com/evil.svg",
            fetcher=_make_static_fetcher(b"<svg></svg>", content_type="image/svg+xml"),
            resolver=_public_resolver,
        )

    with pytest.raises(UnsupportedMediaTypeError):
        game_image_service.ingest_remote_game_image(
            test_settings,
            "https://cdn.example.com/fake.png",
            fetcher=_make_static_fetcher(b"<!doctype html><html>no</html>", content_type="image/png"),
            resolver=_public_resolver,
        )

    # Reject oversized download.
    oversized = VALID_PNG_BYTES + b"\x00" * (test_settings.max_game_image_upload_bytes + 1)
    with pytest.raises(PayloadTooLargeError):
        game_image_service.ingest_remote_game_image(
            test_settings,
            "https://cdn.example.com/huge.png",
            fetcher=_make_static_fetcher(oversized, content_type="image/png"),
            resolver=_public_resolver,
        )

    # Follow safe public redirect and persist into managed storage.
    def _safe_redirect(**kwargs: object) -> RemoteFetchResponse:
        if kwargs.get("target_path") == "/old.png":
            return RemoteFetchResponse(
                status_code=301,
                headers={"location": "/new.png"},
                body=b"",
            )
        return RemoteFetchResponse(
            status_code=200,
            headers={"content-type": "image/png"},
            body=VALID_PNG_BYTES,
        )

    key, _mime = game_image_service.ingest_remote_game_image(
        test_settings,
        "https://cdn.example.com/old.png",
        fetcher=_safe_redirect,
        resolver=_public_resolver,
    )
    assert ASSET_KEY_PATTERN.fullmatch(key)
    storage = game_image_service.get_game_image_storage(test_settings)
    assert storage.exists(key)


def test_game_image_upload_validation_persistence_replace_caching_and_rollback(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    resp = client.post(
        "/api/gamecut/games",
        json={"title": "Hollow Knight", "slug": "hollow-knight"},
    )
    assert resp.status_code == 201
    game_id = resp.json()["id"]

    # Reject SVG, spoofed extension, empty file, and oversize upload.
    svg = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={"file": ("cover.svg", b"<svg></svg>", "image/svg+xml")},
    )
    assert svg.status_code == 415

    spoofed = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={"file": ("cover.png", b"not-a-real-png", "image/png")},
    )
    assert spoofed.status_code == 415

    empty = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={"file": ("cover.png", b"", "image/png")},
    )
    assert empty.status_code == 422

    oversize = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={
            "file": (
                "big.png",
                VALID_PNG_BYTES + b"\x00" * (test_settings.max_game_image_upload_bytes + 1),
                "image/png",
            )
        },
    )
    assert oversize.status_code == 413

    # Upload with traversal-like original filename stores under safe generated key.
    uploaded = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={"file": ("../../secret.png", VALID_PNG_BYTES, "image/png")},
    )
    assert uploaded.status_code == 200
    data = uploaded.json()
    first_key = data["image_asset_key"]
    assert first_key is not None
    assert ASSET_KEY_PATTERN.fullmatch(first_key)
    assert data["image_url"] is None
    assert data["resolved_image_url"] == f"/api/gamecut/games/{game_id}/image?v={first_key}"

    # Versioned URL returns immutable caching + ETag + nosniff.
    served = client.get(f"/api/gamecut/games/{game_id}/image?v={first_key}")
    assert served.status_code == 200
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["etag"] == f'"{first_key}"'
    assert served.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert served.headers["content-type"] in {"image/webp", "image/png"}

    # Unversioned URL uses revalidate cache policy.
    unversioned = client.get(f"/api/gamecut/games/{game_id}/image")
    assert unversioned.status_code == 200
    assert unversioned.headers["cache-control"] == "public, max-age=300, must-revalidate"

    # Matching If-None-Match returns 304 Not Modified.
    not_mod = client.get(
        f"/api/gamecut/games/{game_id}/image?v={first_key}",
        headers={"If-None-Match": f'"{first_key}"'},
    )
    assert not_mod.status_code == 304

    # Direct asset key injection via PATCH is rejected.
    inject = client.patch(
        f"/api/gamecut/games/{game_id}",
        json={"image_asset_key": "../other.png"},
    )
    assert inject.status_code == 422

    images_dir = game_image_service.get_game_images_dir(test_settings, create=False)
    assert (images_dir / first_key).exists()

    # Replace via external URL ingest removes old unshared file after commit.
    def _ingest_replacement(settings: Settings, raw_url: str, **_kwargs: object) -> tuple[str, str]:
        return game_image_service.ingest_remote_game_image(
            settings,
            raw_url,
            fetcher=_make_static_fetcher(VALID_JPEG_BYTES, content_type="image/jpeg"),
            resolver=_public_resolver,
        )

    with patch.object(game_image_service, "ingest_remote_game_image", side_effect=_ingest_replacement):
        replaced = client.patch(
            f"/api/gamecut/games/{game_id}",
            json={"image_url": "https://cdn.example.com/new-cover.jpg"},
        )
    assert replaced.status_code == 200
    second_key = replaced.json()["image_asset_key"]
    assert second_key != first_key
    assert ASSET_KEY_PATTERN.fullmatch(second_key)
    assert not (images_dir / first_key).exists()
    assert (images_dir / second_key).exists()

    # DB commit failure cleans up newly written image and preserves old image.
    with db_session_factory() as db_session:
        with (
            patch.object(game_image_service, "ingest_remote_game_image", side_effect=_ingest_replacement),
            patch.object(catalog_service, "commit_or_conflict", side_effect=RuntimeError("db failure")),
        ):
            before_files = set(p.name for p in images_dir.iterdir() if p.is_file())
            with pytest.raises(RuntimeError, match="db failure"):
                from app.modules.gamecut.schemas.catalog import GameUpdate

                catalog_service.update_game(
                    db_session,
                    game_id,
                    GameUpdate(image_url="https://cdn.example.com/rollback.jpg"),
                    settings=test_settings,
                )
            after_files = set(p.name for p in images_dir.iterdir() if p.is_file())
            assert after_files == before_files

    # Remove image clears DB fields and deletes unshared file.
    removed = client.delete(f"/api/gamecut/games/{game_id}/image")
    assert removed.status_code == 200
    assert removed.json()["image_asset_key"] is None
    assert removed.json()["resolved_image_url"] is None
    assert not (images_dir / second_key).exists()


def test_backfill_game_images_dry_run_and_idempotency(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    created = client.post(
        "/api/gamecut/games",
        json={"title": "Legacy Cover", "slug": "legacy-cover"},
    ).json()

    # Simulate legacy DB row with external image_url and no image_asset_key.
    with db_session_factory() as db_session:
        row = db_session.execute(select(Game).where(Game.id == created["id"])).scalar_one()
        row.image_url = "https://cdn.example.com/legacy.png"
        row.image_asset_key = None
        db_session.commit()

        # API response must never expose raw external image_url even before backfill runs.
        api_game = client.get(f"/api/gamecut/games/{created['id']}").json()
        assert api_game["image_url"] is None
        assert api_game["resolved_image_url"] is None

        # Dry run reports candidate without mutating DB.
        dry = backfill_game_images(
            db_session,
            test_settings,
            dry_run=True,
            fetcher=_make_static_fetcher(VALID_PNG_BYTES, content_type="image/png"),
            resolver=_public_resolver,
        )
        assert dry.scanned == 1
        assert dry.migrated == 1
        assert dry.failed == 0
        db_session.refresh(row)
        assert row.image_url == "https://cdn.example.com/legacy.png"
        assert row.image_asset_key is None

        # First real run migrates row to managed storage.
        first = backfill_game_images(
            db_session,
            test_settings,
            dry_run=False,
            fetcher=_make_static_fetcher(VALID_PNG_BYTES, content_type="image/png"),
            resolver=_public_resolver,
        )
        assert first.scanned == 1
        assert first.migrated == 1
        assert first.failed == 0
        db_session.refresh(row)
        assert row.image_url is None
        assert row.image_asset_key is not None
        assert ASSET_KEY_PATTERN.fullmatch(row.image_asset_key)

        # Second run is a clean idempotent no-op.
        second = backfill_game_images(
            db_session,
            test_settings,
            dry_run=False,
            fetcher=_make_static_fetcher(VALID_PNG_BYTES, content_type="image/png"),
            resolver=_public_resolver,
        )
        assert second.scanned == 0
        assert second.migrated == 0
        assert second.failed == 0


def test_referenced_game_cannot_be_deleted_and_shared_asset_is_preserved(
    client: TestClient,
    test_settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> None:
    game_a = client.post("/api/gamecut/games", json={"title": "Game A", "slug": "game-a"}).json()
    game_b = client.post("/api/gamecut/games", json={"title": "Game B", "slug": "game-b"}).json()

    # Create project referencing Game A.
    project = client.post(
        "/api/gamecut/projects",
        json={"name": "Boss Run", "game_id": game_a["id"]},
    )
    assert project.status_code == 201
    assert project.json()["game_id"] == game_a["id"]

    blocked = client.delete(f"/api/gamecut/games/{game_a['id']}")
    assert blocked.status_code == 409

    # Simulate two games referencing the same managed asset key.
    uploaded = client.post(
        f"/api/gamecut/games/{game_a['id']}/image",
        files={"file": ("shared.png", VALID_PNG_BYTES, "image/png")},
    ).json()
    shared_key = uploaded["image_asset_key"]
    images_dir = game_image_service.get_game_images_dir(test_settings, create=False)

    with db_session_factory() as db_session:
        row_b = db_session.execute(select(Game).where(Game.id == game_b["id"])).scalar_one()
        row_b.image_asset_key = shared_key
        db_session.commit()

    # Removing image from Game A must NOT delete the file while Game B references it.
    client.delete(f"/api/gamecut/games/{game_a['id']}/image")
    assert (images_dir / shared_key).exists()

    # Removing image from Game B now cleans up the unreferenced file.
    client.delete(f"/api/gamecut/games/{game_b['id']}/image")
    assert not (images_dir / shared_key).exists()


def test_migration_0012_preserves_existing_games_and_references(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "0011_settings_and_credential_vault")

    now = datetime.now(timezone.utc).isoformat()
    engine = create_db_engine(test_settings)
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO gamecut_games (slug, title, platform, created_at, updated_at) "
                    "VALUES (:slug, :title, :platform, :created_at, :updated_at)"
                ),
                {
                    "slug": "legacy-game",
                    "title": "Legacy Game",
                    "platform": "PC",
                    "created_at": now,
                    "updated_at": now,
                },
            )
            game_id = conn.execute(
                text("SELECT id FROM gamecut_games WHERE slug = 'legacy-game'")
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO gamecut_projects (game_id, name, status, created_at, updated_at) "
                    "VALUES (:game_id, :name, :status, :created_at, :updated_at)"
                ),
                {
                    "game_id": game_id,
                    "name": "Legacy Project",
                    "status": "draft",
                    "created_at": now,
                    "updated_at": now,
                },
            )
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    upgraded_engine = create_db_engine(test_settings)
    try:
        columns = {col["name"] for col in inspect(upgraded_engine).get_columns("gamecut_games")}
        assert "image_url" in columns
        assert "image_asset_key" in columns

        session_factory = sessionmaker(bind=upgraded_engine, future=True)
        with session_factory() as session:
            game = session.execute(select(Game).where(Game.slug == "legacy-game")).scalar_one()
            assert game.title == "Legacy Game"
            assert game.platform == "PC"
            assert game.image_url is None
            assert game.image_asset_key is None
            proj_count = session.execute(
                text("SELECT count(*) FROM gamecut_projects WHERE game_id = :gid"),
                {"gid": game.id},
            ).scalar_one()
            assert proj_count == 1
    finally:
        upgraded_engine.dispose()
