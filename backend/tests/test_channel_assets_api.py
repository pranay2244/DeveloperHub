from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.modules.gamecut.models import ChannelAsset, Deliverable, Production, Project

VALID_SHA = "A" * 32 + "b" * 32
VALID_SHA_LOWER = VALID_SHA.lower()
OTHER_SHA = "c" * 64


def _create_project(client: TestClient, name: str = "Channel Asset Project") -> dict:
    resp = client.post("/api/gamecut/projects", json={"name": name, "status": "active"})
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_deliverable(client: TestClient, project_id: int, title: str = "Main Edit") -> dict:
    resp = client.post(
        f"/api/gamecut/projects/{project_id}/deliverables",
        json={"title": title, "deliverable_type": "full_video", "aspect_ratio": "16:9"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _create_production(
    client: TestClient,
    project_id: int,
    *,
    deliverable_id: int | None = None,
    name: str = "Render Run 1",
) -> dict:
    resp = client.post(
        "/api/gamecut/productions",
        json={
            "project_id": project_id,
            "deliverable_id": deliverable_id,
            "name": name,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_openapi_registers_channel_asset_endpoints(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]
    assert "post" in paths["/api/gamecut/channel-assets"]
    assert "get" in paths["/api/gamecut/channel-assets"]
    assert "get" in paths["/api/gamecut/channel-assets/{asset_id}"]
    assert "patch" in paths["/api/gamecut/channel-assets/{asset_id}"]
    assert "delete" in paths["/api/gamecut/channel-assets/{asset_id}"]
    assert "get" in paths["/api/gamecut/projects/{project_id}/channel-assets"]
    assert "get" in paths["/api/gamecut/productions/{production_id}/channel-assets"]


@pytest.mark.parametrize(
    "kwargs",
    [
        {"asset_type": "invalid_type"},
        {"asset_type": "thumbnail", "source": "invalid_source"},
        {"asset_type": "thumbnail", "status": "invalid_status"},
        {"asset_type": "thumbnail", "file_size_bytes": -1},
        {"asset_type": "thumbnail", "width": 0},
        {"asset_type": "thumbnail", "height": -10},
    ],
)
def test_channel_asset_model_check_constraints(
    db_session_factory: sessionmaker[Session],
    kwargs: dict[str, object],
) -> None:
    with db_session_factory() as db:
        db.add(ChannelAsset(label="Invalid Asset", **kwargs))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_channel_asset_model_cascade_and_set_null(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        project = Project(name="Cascade Project")
        db.add(project)
        db.flush()

        deliverable = Deliverable(
            project_id=project.id,
            title="Full Video",
            deliverable_type="full_video",
            aspect_ratio="16:9",
        )
        db.add(deliverable)
        db.flush()

        production = Production(
            project_id=project.id,
            deliverable_id=deliverable.id,
            run_number=1,
            name="Run 1",
        )
        db.add(production)
        db.flush()

        asset = ChannelAsset(
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
            asset_type="thumbnail",
            label="Thumb",
            sha256=VALID_SHA_LOWER,
        )
        db.add(asset)
        db.commit()
        asset_id = asset.id

        # Deleting production/deliverable sets references to NULL while keeping asset.
        db.delete(production)
        db.commit()
        db.delete(deliverable)
        db.commit()

        reloaded = db.get(ChannelAsset, asset_id)
        assert reloaded is not None
        assert reloaded.production_id is None
        assert reloaded.deliverable_id is None

        # Deleting owning project cascades delete to ChannelAsset.
        db.delete(project)
        db.commit()
        assert db.get(ChannelAsset, asset_id) is None


def test_channel_assets_crud_filtering_and_integrity_metadata(client: TestClient) -> None:
    project = _create_project(client)
    deliverable = _create_deliverable(client, project["id"])
    production = _create_production(client, project["id"], deliverable_id=deliverable["id"])

    thumb_resp = client.post(
        "/api/gamecut/channel-assets",
        json={
            "project_id": project["id"],
            "deliverable_id": deliverable["id"],
            "production_id": production["id"],
            "asset_type": "thumbnail",
            "platform": "youtube",
            "label": "Hero Thumbnail",
            "filename": "hero_thumb.png",
            "file_path": "exports/hero_thumb.png",
            "mime_type": "image/png",
            "file_size_bytes": 204800,
            "width": 1280,
            "height": 720,
            "sha256": VALID_SHA,
            "source": "uploaded",
            "is_primary": True,
            "status": "approved",
            "metadata_json": {"color_profile": "sRGB"},
        },
    )
    assert thumb_resp.status_code == 201, thumb_resp.text
    thumb = thumb_resp.json()
    assert thumb["sha256"] == VALID_SHA_LOWER
    assert thumb["file_size_bytes"] == 204800
    assert thumb["width"] == 1280
    assert thumb["height"] == 720
    assert thumb["is_primary"] is True
    assert thumb["metadata_json"] == {"color_profile": "sRGB"}

    sub_resp = client.post(
        "/api/gamecut/channel-assets",
        json={
            "project_id": project["id"],
            "deliverable_id": deliverable["id"],
            "asset_type": "subtitle",
            "platform": "youtube",
            "label": "English Captions",
            "filename": "captions_en.srt",
            "file_path": "exports/captions_en.srt",
            "mime_type": "application/x-subrip",
            "file_size_bytes": 4096,
            "sha256": OTHER_SHA,
            "source": "extracted",
            "status": "ready",
        },
    )
    assert sub_resp.status_code == 201, sub_resp.text
    sub = sub_resp.json()

    # Detail read
    detail = client.get(f"/api/gamecut/channel-assets/{thumb['id']}")
    assert detail.status_code == 200
    assert detail.json()["label"] == "Hero Thumbnail"

    # Filter by sha256 (case-insensitive normalization)
    by_sha = client.get(f"/api/gamecut/channel-assets?sha256={VALID_SHA}")
    assert by_sha.status_code == 200
    assert [a["id"] for a in by_sha.json()["items"]] == [thumb["id"]]
    assert by_sha.json()["total"] == 1

    # Filter by asset_type, source, status, is_primary, production_id, search
    by_filters = client.get(
        f"/api/gamecut/channel-assets?project_id={project['id']}"
        f"&deliverable_id={deliverable['id']}&production_id={production['id']}"
        "&asset_type=thumbnail&source=uploaded&status=approved&is_primary=true&search=Hero"
    )
    assert by_filters.status_code == 200
    assert [a["id"] for a in by_filters.json()["items"]] == [thumb["id"]]

    # Pagination & sorting
    page = client.get(
        f"/api/gamecut/channel-assets?project_id={project['id']}"
        "&sort_by=file_size_bytes&sort_dir=asc&limit=1&offset=0"
    )
    assert page.status_code == 200
    assert page.json()["total"] == 2
    assert [a["id"] for a in page.json()["items"]] == [sub["id"]]

    # Nested reads (primary sorted first on project/production helpers)
    proj_assets = client.get(f"/api/gamecut/projects/{project['id']}/channel-assets")
    assert proj_assets.status_code == 200
    assert [a["id"] for a in proj_assets.json()] == [thumb["id"], sub["id"]]

    prod_assets = client.get(f"/api/gamecut/productions/{production['id']}/channel-assets")
    assert prod_assets.status_code == 200
    assert [a["id"] for a in prod_assets.json()] == [thumb["id"]]

    # Update preserves SHA-256 and metadata when omitted
    updated = client.patch(
        f"/api/gamecut/channel-assets/{thumb['id']}",
        json={"status": "published", "label": "Final Hero Thumbnail"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["status"] == "published"
    assert updated.json()["label"] == "Final Hero Thumbnail"
    assert updated.json()["sha256"] == VALID_SHA_LOWER
    assert updated.json()["file_size_bytes"] == 204800

    # Delete and confirm 404
    deleted = client.delete(f"/api/gamecut/channel-assets/{sub['id']}")
    assert deleted.status_code == 204
    assert client.get(f"/api/gamecut/channel-assets/{sub['id']}").status_code == 404


def test_channel_assets_validation_missing_and_ownership_guards(client: TestClient) -> None:
    proj_a = _create_project(client, name="Project A")
    proj_b = _create_project(client, name="Project B")
    deliv_a1 = _create_deliverable(client, proj_a["id"], title="A1")
    deliv_a2 = _create_deliverable(client, proj_a["id"], title="A2")
    deliv_b = _create_deliverable(client, proj_b["id"], title="B1")
    prod_a1 = _create_production(client, proj_a["id"], deliverable_id=deliv_a1["id"], name="Prod A1")
    prod_b = _create_production(client, proj_b["id"], deliverable_id=deliv_b["id"], name="Prod B")

    # Missing referenced entities -> 404
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={"project_id": 9999, "asset_type": "thumbnail", "label": "Missing Proj"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={"deliverable_id": 9999, "asset_type": "thumbnail", "label": "Missing Deliv"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={"production_id": 9999, "asset_type": "thumbnail", "label": "Missing Prod"},
        ).status_code
        == 404
    )
    assert client.get("/api/gamecut/channel-assets/9999").status_code == 404
    assert client.patch("/api/gamecut/channel-assets/9999", json={"label": "Nope"}).status_code == 404
    assert client.delete("/api/gamecut/channel-assets/9999").status_code == 404
    assert client.get("/api/gamecut/projects/9999/channel-assets").status_code == 404
    assert client.get("/api/gamecut/productions/9999/channel-assets").status_code == 404

    # Ownership mismatches on CREATE -> 422
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={
                "project_id": proj_a["id"],
                "deliverable_id": deliv_b["id"],
                "asset_type": "thumbnail",
                "label": "Wrong Deliv Project",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={
                "project_id": proj_a["id"],
                "production_id": prod_b["id"],
                "asset_type": "thumbnail",
                "label": "Wrong Prod Project",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={
                "deliverable_id": deliv_a2["id"],
                "production_id": prod_a1["id"],
                "asset_type": "thumbnail",
                "label": "Mismatched Production Deliverable",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/gamecut/channel-assets",
            json={
                "deliverable_id": deliv_a1["id"],
                "production_id": prod_b["id"],
                "asset_type": "thumbnail",
                "label": "Cross-Project Deliv and Prod",
            },
        ).status_code
        == 422
    )

    # Path, filename, SHA-256, and query validation -> 422
    for bad_payload in [
        {"asset_type": "thumbnail", "label": "Bad Path", "file_path": "../secret/thumb.png"},
        {"asset_type": "thumbnail", "label": "Bad Win Path", "file_path": "exports\\..\\thumb.png"},
        {"asset_type": "thumbnail", "label": "Null Path", "file_path": "exports/\x00thumb.png"},
        {"asset_type": "thumbnail", "label": "Empty Path", "file_path": "   "},
        {"asset_type": "thumbnail", "label": "Nested Filename", "filename": "sub/thumb.png"},
        {"asset_type": "thumbnail", "label": "DotDot Filename", "filename": ".."},
        {"asset_type": "thumbnail", "label": "Bad SHA", "sha256": "not-a-sha"},
        {"asset_type": "thumbnail", "label": "Short SHA", "sha256": "abcdef"},
        {"asset_type": "thumbnail", "label": "Negative Size", "file_size_bytes": -5},
        {"asset_type": "thumbnail", "label": "Zero Width", "width": 0},
    ]:
        bad = client.post("/api/gamecut/channel-assets", json=bad_payload)
        assert bad.status_code == 422, (bad_payload, bad.text)

    assert client.get("/api/gamecut/channel-assets?sha256=bad").status_code == 422
    assert client.get("/api/gamecut/channel-assets?sort_by=nonexistent").status_code == 422

    # Valid asset then ownership mismatch & explicit null on PATCH -> 422
    asset = client.post(
        "/api/gamecut/channel-assets",
        json={
            "project_id": proj_a["id"],
            "deliverable_id": deliv_a1["id"],
            "production_id": prod_a1["id"],
            "asset_type": "thumbnail",
            "label": "Valid Asset",
        },
    )
    assert asset.status_code == 201, asset.text
    asset_id = asset.json()["id"]

    assert (
        client.patch(
            f"/api/gamecut/channel-assets/{asset_id}",
            json={"deliverable_id": deliv_a2["id"]},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/gamecut/channel-assets/{asset_id}",
            json={"project_id": proj_b["id"]},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/gamecut/channel-assets/{asset_id}",
            json={"label": None},
        ).status_code
        == 422
    )
