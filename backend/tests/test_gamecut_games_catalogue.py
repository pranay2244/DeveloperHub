from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path

from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.session import create_db_engine
from app.models import Game
from app.modules.gamecut.services import game_image_service
from tests.conftest import make_alembic_config

# Minimal valid 1x1 PNG bytes.
VALID_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    b"\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)
VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"


def test_games_empty_create_edit_slug_and_duplicate_validation(client: TestClient) -> None:
    empty = client.get("/api/gamecut/games")
    assert empty.status_code == 200
    assert empty.json()["items"] == []
    assert empty.json()["total"] == 0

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
    assert game["image_url"] == "https://cdn.example.com/elden-ring.jpg"
    assert game["image_asset_key"] is None
    assert game["resolved_image_url"] == "https://cdn.example.com/elden-ring.jpg"

    # Duplicate slug rejected with 409; original record preserved.
    dup = client.post(
        "/api/gamecut/games",
        json={"title": "Elden Ring Duplicate", "slug": "elden-ring"},
    )
    assert dup.status_code == 409
    assert dup.json()["code"] == "conflict"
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

    # Editing unrelated fields preserves existing image URL.
    patched = client.patch(
        f"/api/gamecut/games/{game['id']}",
        json={"description": "Updated description."},
    )
    assert patched.status_code == 200
    assert patched.json()["description"] == "Updated description."
    assert patched.json()["image_url"] == "https://cdn.example.com/elden-ring.jpg"


def test_game_image_upload_validation_persistence_replace_and_remove(
    client: TestClient,
    test_settings: Settings,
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
    assert re.fullmatch(r"[a-f0-9]{32}\.png", first_key)
    assert data["image_url"] is None
    assert data["resolved_image_url"] == f"/api/gamecut/games/{game_id}/image"

    # Serve stored image with nosniff header.
    served = client.get(f"/api/gamecut/games/{game_id}/image")
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.content == VALID_PNG_BYTES

    # Direct asset key injection via PATCH is rejected.
    inject = client.patch(
        f"/api/gamecut/games/{game_id}",
        json={"image_asset_key": "../other.png"},
    )
    assert inject.status_code == 422

    # Metadata update preserves uploaded image.
    kept = client.patch(f"/api/gamecut/games/{game_id}", json={"genre": "Metroidvania"})
    assert kept.status_code == 200
    assert kept.json()["image_asset_key"] == first_key

    images_dir = game_image_service.get_game_images_dir(test_settings, create=False)
    assert (images_dir / first_key).exists()

    # Replace with JPEG removes old unshared PNG.
    replaced = client.post(
        f"/api/gamecut/games/{game_id}/image",
        files={"file": ("new-cover.jpg", VALID_JPEG_BYTES, "image/jpeg")},
    )
    assert replaced.status_code == 200
    second_key = replaced.json()["image_asset_key"]
    assert second_key != first_key
    assert re.fullmatch(r"[a-f0-9]{32}\.jpg", second_key)
    assert not (images_dir / first_key).exists()
    assert (images_dir / second_key).exists()

    # Remove image clears DB fields and deletes unshared file.
    removed = client.delete(f"/api/gamecut/games/{game_id}/image")
    assert removed.status_code == 200
    assert removed.json()["image_asset_key"] is None
    assert removed.json()["resolved_image_url"] is None
    assert not (images_dir / second_key).exists()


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
