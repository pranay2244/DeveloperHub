from __future__ import annotations

import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.db.session import create_db_engine
from app.models import (
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    Project,
    YouTubeChannel,
    YouTubeUpload,
)
from app.modules.gamecut.models.publishing import (
    SENSITIVE_YOUTUBE_UPLOAD_COLUMNS,
    YOUTUBE_UPLOAD_ACTIVE_STATUSES,
    YOUTUBE_UPLOAD_STATUSES,
)
from app.modules.shared.analytics.services.youtube_client import YouTubeValidationError
from tests.conftest import make_alembic_config

PREVIOUS_MIGRATION_HEAD = "0008_pipeline_links"
CURRENT_MIGRATION_HEAD = "0016_recording_fingerprint_tasks"

SAMPLE_SHA256 = "a" * 64
SAMPLE_SESSION_URI = (
    "https://www.googleapis.com/upload/youtube/v3/videos"
    "?uploadType=resumable&upload_id=SUPER_SECRET_SESSION_TOKEN_987"
)
SAMPLE_VIDEO_ID = "dQw4w9WgXcQ"


def _seed_parents(
    db: Session,
    *,
    channel_key: str = "gamecut-main",
    job_key: str = "upload-deliverable-1",
    create_job: bool = True,
) -> dict[str, Any]:
    project = Project(name="Boss Highlights", status="active")
    db.add(project)
    db.flush()

    deliverable = Deliverable(
        project_id=project.id,
        title="Boss Guide Ep 1",
        deliverable_type="full_video",
        aspect_ratio="16:9",
        lifecycle="ready_to_upload",
    )
    channel = YouTubeChannel(
        channel_key=channel_key,
        service_scope="gamecut",
        youtube_channel_id=f"UC_{channel_key.upper().replace('-', '_')}",
        channel_title="GameCut Main",
    )
    db.add_all([deliverable, channel])
    db.flush()

    video_asset = ChannelAsset(
        project_id=project.id,
        deliverable_id=deliverable.id,
        asset_type="video",
        label="Master Export",
        file_path="exports/boss_ep1.mp4",
        mime_type="video/mp4",
        file_size_bytes=1024 * 1024,
        sha256=SAMPLE_SHA256,
        source="generated",
        status="approved",
    )
    thumb_asset = ChannelAsset(
        project_id=project.id,
        deliverable_id=deliverable.id,
        asset_type="thumbnail",
        label="Primary Thumbnail",
        file_path="thumbnails/boss_ep1.png",
        mime_type="image/png",
        file_size_bytes=120_000,
        sha256="b" * 64,
        source="generated",
        status="approved",
    )
    db.add_all([video_asset, thumb_asset])
    db.flush()

    job: ProductionJob | None = None
    if create_job:
        production = Production(
            project_id=project.id,
            deliverable_id=deliverable.id,
            run_number=1,
            name="Export Run",
            status="completed",
            progress_pct=100,
        )
        db.add(production)
        db.flush()
        job = ProductionJob(
            production_id=production.id,
            job_key=job_key,
            job_type="upload",
            status="queued",
            sort_order=1,
            max_attempts=3,
            payload_json={"deliverable_id": deliverable.id, "channel_key": channel_key},
        )
        db.add(job)
        db.flush()

    return {
        "project": project,
        "deliverable": deliverable,
        "channel": channel,
        "video_asset": video_asset,
        "thumb_asset": thumb_asset,
        "job": job,
    }


def _make_upload(parents: dict[str, Any], **overrides: Any) -> YouTubeUpload:
    job: ProductionJob | None = parents.get("job")
    defaults: dict[str, Any] = {
        "deliverable_id": parents["deliverable"].id,
        "production_job_id": job.id if job is not None else None,
        "youtube_channel_id": parents["channel"].id,
        "source_asset_id": parents["video_asset"].id,
        "thumbnail_asset_id": parents["thumb_asset"].id,
        "source_file_path": "exports/boss_ep1.mp4",
        "source_sha256": SAMPLE_SHA256,
        "source_size_bytes": 1024 * 1024,
        "source_mime_type": "video/mp4",
        "title": "Boss Guide Episode 1",
        "description": "Walkthrough and highlights.",
        "tags_json": ["gaming", "guide"],
        "category_id": "20",
        "privacy_status": "private",
        "self_declared_made_for_kids": False,
        "status": "queued",
        "bytes_uploaded": 0,
        "total_bytes": 1024 * 1024,
        "progress_pct": 0,
        "thumbnail_status": "pending",
        "idempotency_key": "idem-boss-ep1-v1",
        "retry_count": 0,
    }
    defaults.update(overrides)
    return YouTubeUpload(**defaults)


def test_youtube_upload_registered_with_expected_fks_and_indexes(migrated_engine: Engine) -> None:
    assert "gamecut_youtube_uploads" in set(Base.metadata.tables.keys())
    assert "resumable_session_uri" in SENSITIVE_YOUTUBE_UPLOAD_COLUMNS
    assert YouTubeUpload.__table__.c.resumable_session_uri.info.get("sensitive") is True

    inspector = inspect(migrated_engine)
    assert "gamecut_youtube_uploads" in set(inspector.get_table_names())

    fks = {
        tuple(fk["constrained_columns"]): (fk["referred_table"], fk.get("options", {}).get("ondelete"))
        for fk in inspector.get_foreign_keys("gamecut_youtube_uploads")
    }
    assert fks[("deliverable_id",)][0] == "gamecut_deliverables"
    assert fks[("production_job_id",)][0] == "gamecut_production_jobs"
    assert fks[("youtube_channel_id",)][0] == "analytics_youtube_channels"
    assert fks[("source_asset_id",)][0] == "gamecut_channel_assets"
    assert fks[("thumbnail_asset_id",)][0] == "gamecut_channel_assets"

    indexes = {idx["name"]: idx for idx in inspector.get_indexes("gamecut_youtube_uploads")}
    assert "uq_gamecut_youtube_uploads_active_deliverable" in indexes
    assert bool(indexes["uq_gamecut_youtube_uploads_active_deliverable"]["unique"]) is True
    assert "ix_gamecut_youtube_uploads_deliverable_created" in indexes
    assert "ix_gamecut_youtube_uploads_channel_status" in indexes
    assert "ix_gamecut_youtube_uploads_status_heartbeat" in indexes
    assert "ix_gamecut_youtube_uploads_status" in indexes
    assert "ix_gamecut_youtube_uploads_deliverable_id" in indexes
    assert "ix_gamecut_youtube_uploads_production_job_id" in indexes
    assert "ix_gamecut_youtube_uploads_youtube_channel_id" in indexes


def test_alembic_0009_upgrade_downgrade_and_reupgrade(
    test_settings: Settings,
    test_db_path: Path,
) -> None:
    alembic_cfg = make_alembic_config(test_settings.effective_database_url)
    command.upgrade(alembic_cfg, "head")
    assert test_db_path.exists()

    engine = create_db_engine(test_settings)
    try:
        tables_at_head = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert rev == CURRENT_MIGRATION_HEAD
        assert "gamecut_youtube_uploads" in tables_at_head
    finally:
        engine.dispose()

    command.downgrade(alembic_cfg, PREVIOUS_MIGRATION_HEAD)
    engine = create_db_engine(test_settings)
    try:
        tables_after_down = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            down_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert down_rev == PREVIOUS_MIGRATION_HEAD
        assert "gamecut_youtube_uploads" not in tables_after_down
        assert "gamecut_recording_fingerprint_tasks" not in tables_after_down
        assert tables_after_down == tables_at_head - {
            "gamecut_youtube_uploads",
            "analytics_youtube_video_cache",
            "analytics_youtube_video_snapshots",
            "settings_app_settings",
            "settings_vault_credentials",
            "settings_vault_audit_events",
            "settings_integration_connections",
            "settings_oauth_authorization_flows",
            "settings_ai_providers",
            "settings_ai_task_routes",
            "settings_auth_config",
            "settings_sessions",
            "gamecut_recording_fingerprint_tasks",
        }
    finally:
        engine.dispose()

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(test_settings)
    try:
        tables_after_reup = set(inspect(engine).get_table_names())
        with engine.connect() as conn:
            reup_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert reup_rev == CURRENT_MIGRATION_HEAD
        assert tables_after_reup == tables_at_head
    finally:
        engine.dispose()


def test_model_creation_relationships_and_history_preservation(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        parents = _seed_parents(db)
        upload = _make_upload(
            parents,
            resumable_session_uri=SAMPLE_SESSION_URI,
            bytes_uploaded=262_144,
            progress_pct=25,
            status="uploading",
            last_heartbeat_at=datetime(2026, 12, 29, 5, 0, tzinfo=timezone.utc),
        )
        db.add(upload)
        db.commit()

        reloaded = db.execute(select(YouTubeUpload).where(YouTubeUpload.id == upload.id)).scalar_one()
        assert reloaded.upload_key.startswith("ytup_")
        assert reloaded.deliverable.id == parents["deliverable"].id
        assert reloaded.production_job is not None
        assert reloaded.production_job.job_type == "upload"
        assert reloaded.production_job.youtube_upload is not None
        assert reloaded.production_job.youtube_upload.id == reloaded.id
        assert reloaded.youtube_channel.channel_key == "gamecut-main"
        assert reloaded.source_asset is not None
        assert reloaded.thumbnail_asset is not None
        assert len(reloaded.deliverable.youtube_uploads) == 1
        assert len(reloaded.youtube_channel.youtube_uploads) == 1

        # Deleting a ProductionJob or ChannelAsset sets FK to NULL and preserves the upload ledger.
        db.delete(parents["video_asset"])
        db.delete(parents["job"])
        db.commit()

        db.expire_all()
        preserved = db.execute(select(YouTubeUpload).where(YouTubeUpload.id == upload.id)).scalar_one()
        assert preserved.source_asset_id is None
        assert preserved.production_job_id is None
        assert preserved.source_file_path == "exports/boss_ep1.mp4"
        assert preserved.source_sha256 == SAMPLE_SHA256

        # Deleting Deliverable or YouTubeChannel while upload history exists is RESTRICTed.
        db.delete(parents["deliverable"])
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        channel_row = db.execute(
            select(YouTubeChannel).where(YouTubeChannel.id == parents["channel"].id)
        ).scalar_one()
        db.delete(channel_row)
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_active_upload_uniqueness_and_historical_completed_uploads(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        parents = _seed_parents(db, create_job=False)

        # Multiple historical settled uploads for the same deliverable are allowed.
        for idx, settled_status in enumerate(("failed", "cancelled", "uploaded", "scheduled", "published")):
            kwargs: dict[str, Any] = {
                "status": settled_status,
                "idempotency_key": f"idem-history-{idx}",
                "youtube_video_id": f"vid_hist_{idx:04d}" if settled_status in ("uploaded", "scheduled", "published") else None,
            }
            if settled_status == "scheduled":
                kwargs["publish_at"] = datetime(2027, 1, 5, 18, 0, tzinfo=timezone.utc)
            db.add(_make_upload(parents, **kwargs))
        db.commit()

        # First active upload succeeds.
        active = _make_upload(parents, status="queued", idempotency_key="idem-active-1")
        db.add(active)
        db.commit()

        # Any second active upload for the same deliverable must fail at the DB level.
        for active_status in YOUTUBE_UPLOAD_ACTIVE_STATUSES:
            duplicate = _make_upload(
                parents,
                status=active_status,
                idempotency_key=f"idem-active-dup-{active_status}",
            )
            db.add(duplicate)
            with pytest.raises(IntegrityError):
                db.flush()
            db.rollback()

        # Another deliverable can have its own concurrent active upload.
        other_parents = _seed_parents(db, channel_key="gamecut-alt", create_job=False)
        db.add(_make_upload(other_parents, status="uploading", idempotency_key="idem-other-active"))
        db.commit()

        history = db.execute(
            select(YouTubeUpload).where(YouTubeUpload.deliverable_id == parents["deliverable"].id)
        ).scalars().all()
        assert len(history) == 6
        assert all(status in YOUTUBE_UPLOAD_STATUSES for status in (u.status for u in history))


def test_uniqueness_and_idempotency_constraints(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        parents = _seed_parents(db)
        other_parents = _seed_parents(db, channel_key="gamecut-second", create_job=False)

        first = _make_upload(
            parents,
            upload_key="ytup_fixed_key_1",
            idempotency_key="idem-unique-1",
            youtube_video_id=SAMPLE_VIDEO_ID,
            status="uploaded",
        )
        db.add(first)
        db.commit()

        # Duplicate idempotency_key rejected.
        db.add(_make_upload(other_parents, idempotency_key="idem-unique-1"))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Duplicate upload_key rejected.
        db.add(
            _make_upload(
                other_parents,
                upload_key="ytup_fixed_key_1",
                idempotency_key="idem-unique-2",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Duplicate production_job_id rejected.
        db.add(
            _make_upload(
                other_parents,
                production_job_id=parents["job"].id,
                idempotency_key="idem-unique-3",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Duplicate non-null youtube_video_id rejected.
        db.add(
            _make_upload(
                other_parents,
                idempotency_key="idem-unique-4",
                youtube_video_id=SAMPLE_VIDEO_ID,
                status="published",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Multiple rows with NULL production_job_id and NULL youtube_video_id are allowed.
        db.add(
            _make_upload(
                other_parents,
                production_job_id=None,
                youtube_video_id=None,
                idempotency_key="idem-null-1",
                status="failed",
            )
        )
        db.add(
            _make_upload(
                other_parents,
                production_job_id=None,
                youtube_video_id=None,
                idempotency_key="idem-null-2",
                status="cancelled",
            )
        )
        db.commit()


@pytest.mark.parametrize(
    "overrides",
    [
        {"status": "unknown_status"},
        {"privacy_status": "friends_only"},
        {"privacy_status": "public", "publish_at": datetime(2027, 1, 1, 12, 0, tzinfo=timezone.utc)},
        {"bytes_uploaded": -1},
        {"bytes_uploaded": 2 * 1024 * 1024, "total_bytes": 1024 * 1024},
        {"total_bytes": 0, "bytes_uploaded": 0},
        {"progress_pct": -1},
        {"progress_pct": 101},
        {"source_sha256": "short"},
        {"source_size_bytes": 0},
        {"title": "   "},
        {"thumbnail_status": "bad_thumb_status"},
        {"retry_count": -1},
        {"youtube_processing_parts_processed": -1},
        {"youtube_processing_parts_total": -1},
    ],
)
def test_check_constraints_reject_invalid_values(
    db_session_factory: sessionmaker[Session],
    overrides: dict[str, Any],
) -> None:
    with db_session_factory() as db:
        parents = _seed_parents(db, create_job=False)
        db.add(_make_upload(parents, **overrides))
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()


def test_resumable_session_uri_excluded_from_repr_serialization_and_logs(
    db_session_factory: sessionmaker[Session],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    logger = logging.getLogger("test.youtube_upload_security")

    with db_session_factory() as db:
        parents = _seed_parents(db)
        upload = _make_upload(
            parents,
            resumable_session_uri=SAMPLE_SESSION_URI,
            last_error_message=f"Upload interrupted at {SAMPLE_SESSION_URI} with Bearer ya29.SECRET_TOKEN",
            thumbnail_error_message=f"Failed using {SAMPLE_SESSION_URI}",
        )
        db.add(upload)
        db.commit()
        upload_id = upload.id

    # Re-query fresh instance so deferred column resumable_session_uri is not even loaded.
    with db_session_factory() as db:
        fresh = db.execute(select(YouTubeUpload).where(YouTubeUpload.id == upload_id)).scalar_one()
        repr_text = repr(fresh)
        safe_dict = fresh.to_safe_dict()
        logger.info("Loaded upload record: %r safe=%s", fresh, safe_dict)

        assert "SUPER_SECRET_SESSION_TOKEN_987" not in repr_text
        assert SAMPLE_SESSION_URI not in repr_text
        assert "resumable_session_uri" not in safe_dict
        assert safe_dict["has_resumable_session"] is None  # deferred, unloaded
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in str(safe_dict)
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in (fresh.last_error_message or "")
        assert "ya29.SECRET_TOKEN" not in (fresh.last_error_message or "")
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in (fresh.thumbnail_error_message or "")
        assert "[REDACTED_UPLOAD_URL]" in (fresh.last_error_message or "")
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in caplog.text

        # Even after explicitly loading the URI, repr and to_safe_dict still exclude it.
        assert fresh.resumable_session_uri == SAMPLE_SESSION_URI
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in repr(fresh)
        loaded_dict = fresh.to_safe_dict()
        assert "resumable_session_uri" not in loaded_dict
        assert loaded_dict["has_resumable_session"] is True
        assert "SUPER_SECRET_SESSION_TOKEN_987" not in str(loaded_dict)

    # Validation rejects insecure or non-Google resumable session URIs.
    with pytest.raises(YouTubeValidationError):
        YouTubeUpload(
            deliverable_id=1,
            youtube_channel_id=1,
            source_file_path="x.mp4",
            source_sha256=SAMPLE_SHA256,
            source_size_bytes=1024,
            title="Insecure URI",
            total_bytes=1024,
            idempotency_key="idem-bad-uri",
            resumable_session_uri="http://evil.example.com/upload/youtube/v3/videos",
        )
