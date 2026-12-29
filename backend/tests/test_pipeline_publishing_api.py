from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Generator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.main import create_app
from app.modules.codeacademy.models import (
    ContentPiece,
    ProductionRun,
    Topic,
    WorkflowInstance,
    WorkflowStageInstance,
)
from app.modules.gamecut.models import (
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    ProductionJobAttempt,
    Project,
    VisionReview,
    VisionReviewProposedEdit,
    YouTubeUpload,
)
from app.modules.pipeline.models import PipelineLink
from app.modules.shared.analytics.models.youtube import YouTubeChannel

FAKE_CLIENT_SECRET = "GOCSPX-api-test-secret-never-expose-99999"
FAKE_REFRESH_TOKEN = "1//0gAPI-TEST-REFRESH-TOKEN-NEVER-EXPOSE"
FAKE_SESSION_URI = (
    "https://www.googleapis.com/upload/youtube/v3/videos"
    "?uploadType=resumable&upload_id=SUPER_SECRET_API_SESSION"
)


def _make_settings(
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    *,
    publishing_enabled: bool = True,
    allowed_channel_keys: str = "gamecut-main",
    channels_override: list[dict[str, str]] | None = None,
) -> Settings:
    channels = channels_override if channels_override is not None else [
        {
            "channel_key": "gamecut-main",
            "service_scope": "gamecut",
            "channel_id": "UC_MAIN_123",
            "label": "GameCut Main",
            "refresh_token": FAKE_REFRESH_TOKEN,
        },
        {
            "channel_key": "gamecut-blocked",
            "service_scope": "gamecut",
            "channel_id": "UC_BLOCKED_456",
            "label": "GameCut Blocked",
            "refresh_token": FAKE_REFRESH_TOKEN,
        },
    ]
    return Settings(
        app_env="test",
        database_url=f"sqlite:///{test_db_path.as_posix()}",
        sqlite_busy_timeout_ms=5000,
        sqlite_wal_enabled=True,
        cors_origins="http://localhost:3000",
        vision_review_data_dir=test_vision_review_dir.as_posix(),
        vision_review_media_roots=test_media_root.as_posix(),
        youtube_oauth_client_id="api-test-client.apps.googleusercontent.com",
        youtube_oauth_client_secret=FAKE_CLIENT_SECRET,
        youtube_channels_json=json.dumps(channels),
        youtube_publishing_enabled=publishing_enabled,
        youtube_allowed_channel_keys=allowed_channel_keys,
        youtube_upload_chunk_bytes=256 * 1024,
        youtube_upload_timeout_seconds=30.0,
    )


def _make_client(
    settings: Settings,
    db_session_factory: sessionmaker[Session],
) -> Generator[TestClient, None, None]:
    application = create_app(settings)

    def _override_get_db() -> Generator[Session, None, None]:
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    application.dependency_overrides[get_db] = _override_get_db
    application.dependency_overrides[get_settings] = lambda: settings
    with TestClient(application) as tc:
        yield tc
    application.dependency_overrides.clear()


def _write_media(root: Path, rel_path: str, content: bytes = b"fake-mp4-video-bytes" * 100) -> tuple[Path, str, int]:
    path = root / rel_path
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path, hashlib.sha256(content).hexdigest(), len(content)


def _assert_no_secrets_or_abs_paths(body: Any, media_root: Path) -> None:
    text = json.dumps(body, default=str)
    for forbidden in (
        FAKE_CLIENT_SECRET,
        FAKE_REFRESH_TOKEN,
        FAKE_SESSION_URI,
        "SUPER_SECRET_API_SESSION",
        "resumable_session_uri",
        "refresh_token",
        "upload_id=",
        str(media_root.resolve()),
    ):
        assert forbidden not in text, f"Forbidden value leaked in API response: {forbidden}"


def _seed_ready_deliverable(
    db: Session,
    media_root: Path,
    *,
    key: str = "pub1",
    lifecycle: str = "ready_to_upload",
    review_done: bool = True,
    production_status: str = "completed",
    source_rel_path: str = "exports/final.mp4",
    source_asset_status: str = "approved",
    source_sha_override: str | None = None,
    source_size_override: int | None = None,
    create_source_asset: bool = True,
    with_thumbnail: bool = True,
    vision_review_status: str | None = "approved",
    with_pending_edit: bool = False,
    workflow_stage_status: str | None = "completed",
    channel_key: str = "gamecut-main",
    db_youtube_channel_id: str = "UC_MAIN_123",
    write_video_file: bool = True,
) -> dict[str, Any]:
    if write_video_file:
        _, sha, size = _write_media(media_root, source_rel_path)
    else:
        sha, size = "a" * 64, 1024

    thumb_rel = f"thumbs/{key}.jpg"
    if with_thumbnail:
        _write_media(media_root, thumb_rel, content=b"\xff\xd8\xff\xe0" + b"JPEG" * 40)

    project = Project(name=f"Proj {key}", status="active")
    db.add(project)
    db.flush()

    deliverable = Deliverable(
        project_id=project.id,
        title=f"Release {key}",
        deliverable_type="full_video",
        aspect_ratio="16:9",
        lifecycle=lifecycle,
        review_done=review_done,
    )
    db.add(deliverable)
    db.flush()

    production = Production(
        project_id=project.id,
        deliverable_id=deliverable.id,
        run_number=1,
        name=f"Prod {key}",
        status=production_status,
        output_path=source_rel_path,
    )
    db.add(production)
    db.flush()

    source_asset_id: int | None = None
    if create_source_asset:
        src = ChannelAsset(
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
            asset_type="video",
            label="Exported Master",
            file_path=source_rel_path,
            mime_type="video/mp4",
            file_size_bytes=source_size_override if source_size_override is not None else size,
            sha256=source_sha_override if source_sha_override is not None else sha,
            source="generated",
            status=source_asset_status,
            is_primary=True,
        )
        db.add(src)
        db.flush()
        source_asset_id = src.id

    thumb_asset_id: int | None = None
    if with_thumbnail:
        thumb = ChannelAsset(
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
            asset_type="thumbnail",
            label="Cover",
            file_path=thumb_rel,
            mime_type="image/jpeg",
            source="generated",
            status="approved",
            is_primary=True,
        )
        db.add(thumb)
        db.flush()
        thumb_asset_id = thumb.id

    channel = db.execute(
        select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
    ).scalar_one_or_none()
    if channel is None:
        channel = YouTubeChannel(
            channel_key=channel_key,
            service_scope="gamecut",
            youtube_channel_id=db_youtube_channel_id,
            channel_title=f"Channel {channel_key}",
        )
        db.add(channel)
        db.flush()

    if vision_review_status is not None:
        vr = VisionReview(
            name=f"VR {key}",
            lifecycle_status=vision_review_status,
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
        )
        db.add(vr)
        db.flush()
        if with_pending_edit:
            db.add(
                VisionReviewProposedEdit(
                    review_id=vr.id,
                    source="ai_proposal",
                    action="trim",
                    title="Needs decision",
                    approval_status="pending",
                    sort_order=0,
                )
            )

    run_id: int | None = None
    if workflow_stage_status is not None:
        topic = Topic(title=f"Topic {key}")
        db.add(topic)
        db.flush()
        piece = ContentPiece(
            topic_id=topic.id,
            title=f"Piece {key}",
            content_type="long_form",
            status="in_production",
        )
        db.add(piece)
        db.flush()
        run = ProductionRun(content_piece_id=piece.id, run_number=1, status="in_progress")
        db.add(run)
        db.flush()
        run_id = run.id
        wf = WorkflowInstance(
            production_run_id=run.id,
            template_name="Release",
            template_version=1,
            status="in_progress",
        )
        db.add(wf)
        db.flush()
        db.add(
            WorkflowStageInstance(
                workflow_instance_id=wf.id,
                stage_key="publishing",
                name="Publishing Approval",
                position=1,
                execution_type="manual",
                is_required=True,
                requires_approval=True,
                status=workflow_stage_status,
            )
        )
        db.add(
            PipelineLink(
                content_piece_id=piece.id,
                production_run_id=run.id,
                gamecut_project_id=project.id,
                gamecut_deliverable_id=deliverable.id,
                gamecut_production_id=production.id,
                role="primary",
            )
        )

    db.commit()
    return {
        "project_id": project.id,
        "deliverable_id": deliverable.id,
        "production_id": production.id,
        "source_asset_id": source_asset_id,
        "thumbnail_asset_id": thumb_asset_id,
        "channel_id": channel.id,
        "channel_key": channel_key,
        "run_id": run_id,
        "sha256": sha,
        "size": size,
    }


# ---------------------------------------------------------------------------
# 1. Channels listing & secret exclusion
# ---------------------------------------------------------------------------


def test_list_publishing_channels_reflects_allowlist_and_hides_secrets(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_settings(
        test_db_path,
        test_media_root,
        test_vision_review_dir,
        allowed_channel_keys="gamecut-main",
    )
    gen = _make_client(settings, db_session_factory)
    client = next(gen)
    try:
        res = client.get("/api/pipeline/publishing/channels")
        assert res.status_code == 200
        body = res.json()
        _assert_no_secrets_or_abs_paths(body, test_media_root)
        by_key = {item["channel_key"]: item for item in body["items"]}
        assert by_key["gamecut-main"]["allowed_for_publishing"] is True
        assert by_key["gamecut-main"]["credentials_ready"] is True
        assert by_key["gamecut-blocked"]["allowed_for_publishing"] is False
        assert by_key["gamecut-blocked"]["unavailable_reason"] is not None
    finally:
        next(gen, None)


# ---------------------------------------------------------------------------
# 2. Readiness success & blockers (no absolute paths or secrets)
# ---------------------------------------------------------------------------


def test_readiness_success_and_blockers(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    tmp_path: Path,
) -> None:
    settings = _make_settings(test_db_path, test_media_root, test_vision_review_dir)
    gen = _make_client(settings, db_session_factory)
    client = next(gen)
    try:
        with db_session_factory() as db:
            ready = _seed_ready_deliverable(db, test_media_root, key="ready")
            rendering = _seed_ready_deliverable(db, test_media_root, key="rendering", lifecycle="rendering")
            no_review = _seed_ready_deliverable(db, test_media_root, key="norev", review_done=False)
            bad_prod = _seed_ready_deliverable(db, test_media_root, key="badprod", production_status="failed")
            pending_vr = _seed_ready_deliverable(
                db, test_media_root, key="pvr", vision_review_status="approved", with_pending_edit=True
            )
            bad_wf = _seed_ready_deliverable(
                db, test_media_root, key="badwf", workflow_stage_status="awaiting_approval"
            )
            bad_sha = _seed_ready_deliverable(
                db, test_media_root, key="badsha", source_sha_override="0" * 64
            )
            missing_file = _seed_ready_deliverable(
                db,
                test_media_root,
                key="missfile",
                source_rel_path="exports/missing.mp4",
                write_video_file=False,
            )
            bad_owner = _seed_ready_deliverable(
                db,
                test_media_root,
                key="badowner",
                channel_key="gamecut-main",
                db_youtube_channel_id="UC_WRONG_ID",
            )
            # Symlink source
            outside = tmp_path / "outside.mp4"
            outside.write_bytes(b"SECRET")
            sym_path = test_media_root / "exports" / "sym.mp4"
            sym_path.parent.mkdir(parents=True, exist_ok=True)
            os.symlink(outside, sym_path)
            sym_deliv = _seed_ready_deliverable(
                db,
                test_media_root,
                key="sym",
                source_rel_path="exports/sym.mp4",
                write_video_file=False,
            )

        # Success case
        ok = client.get(
            f"/api/pipeline/deliverables/{ready['deliverable_id']}/youtube/readiness",
            params={"channel_key": "gamecut-main"},
        )
        assert ok.status_code == 200
        ok_body = ok.json()
        _assert_no_secrets_or_abs_paths(ok_body, test_media_root)
        assert ok_body["ready"] is True
        assert ok_body["blockers"] == []
        assert ok_body["source"]["filename"] == "final.mp4"

        # Verify each blocker code
        for info, expected_code in [
            (rendering, "deliverable_not_upload_ready"),
            (no_review, "deliverable_not_approved"),
            (bad_prod, "production_not_ready"),
            (pending_vr, "pending_vision_review_edits"),
            (bad_wf, "workflow_approval_incomplete"),
            (bad_sha, "source_sha256_mismatch"),
            (missing_file, "source_not_found"),
            (sym_deliv, "invalid_source_path"),
        ]:
            r = client.get(
                f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/readiness",
                params={"channel_key": "gamecut-main"},
            )
            assert r.status_code == 200
            rb = r.json()
            _assert_no_secrets_or_abs_paths(rb, test_media_root)
            assert rb["ready"] is False
            codes = {b["code"] for b in rb["blockers"]}
            assert expected_code in codes, f"Expected {expected_code} in {codes}"

        # Ownership mismatch via channel_id (create separate channel with mismatched youtube_channel_id)
        with db_session_factory() as db:
            bad_ch = YouTubeChannel(
                channel_key="gamecut-mismatch",
                service_scope="gamecut",
                youtube_channel_id="UC_OTHER_OWNER",
                channel_title="Mismatch",
            )
            db.add(bad_ch)
            db.commit()
            bad_ch_id = bad_ch.id
        settings_mismatch = _make_settings(
            test_db_path,
            test_media_root,
            test_vision_review_dir,
            allowed_channel_keys="gamecut-mismatch",
            channels_override=[
                {
                    "channel_key": "gamecut-mismatch",
                    "service_scope": "gamecut",
                    "channel_id": "UC_EXPECTED_OWNER",
                    "label": "Mismatch",
                    "refresh_token": FAKE_REFRESH_TOKEN,
                }
            ],
        )
        gen_m = _make_client(settings_mismatch, db_session_factory)
        client_m = next(gen_m)
        try:
            rm = client_m.get(
                f"/api/pipeline/deliverables/{bad_owner['deliverable_id']}/youtube/readiness",
                params={"youtube_channel_id": bad_ch_id},
            )
            assert rm.status_code == 200
            assert "channel_ownership_mismatch" in {b["code"] for b in rm.json()["blockers"]}
        finally:
            next(gen_m, None)
    finally:
        next(gen, None)


# ---------------------------------------------------------------------------
# 3. Enqueue success, idempotency, active duplicate, human-only & validation
# ---------------------------------------------------------------------------


def test_enqueue_success_human_only_idempotency_and_rollback(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = _make_settings(test_db_path, test_media_root, test_vision_review_dir)
    gen = _make_client(settings, db_session_factory)
    client = next(gen)
    try:
        with db_session_factory() as db:
            info = _seed_ready_deliverable(db, test_media_root, key="enq")

        future_iso = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat().replace("+00:00", "Z")
        base_payload = {
            "channel_key": "gamecut-main",
            "title": "Episode 1 Launch",
            "description": "Official release upload",
            "tags": ["gamecut", "launch"],
            "category_id": "20",
            "privacy_status": "private",
            "self_declared_made_for_kids": False,
            "publish_at": future_iso,
            "idempotency_key": "idem-ep1-launch",
            "actor_type": "human",
            "actor_name": "creator",
        }

        # Non-human actor rejected (403)
        for bad_actor in ("ai", "system"):
            res_forb = client.post(
                f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
                json={**base_payload, "actor_type": bad_actor},
            )
            assert res_forb.status_code == 403

        # Invalid schedule: public + publish_at (422)
        res_pub_sched = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={**base_payload, "privacy_status": "public"},
        )
        assert res_pub_sched.status_code == 422

        # Past publish_at rejected (422)
        past_iso = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        res_past = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={**base_payload, "publish_at": past_iso},
        )
        assert res_past.status_code == 422

        # Disallowed channel rejected (422)
        with db_session_factory() as db:
            db.add(
                YouTubeChannel(
                    channel_key="gamecut-blocked",
                    service_scope="gamecut",
                    youtube_channel_id="UC_BLOCKED_456",
                    channel_title="Blocked",
                )
            )
            db.commit()
        res_ch = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={**base_payload, "channel_key": "gamecut-blocked"},
        )
        assert res_ch.status_code == 422

        # Valid enqueue -> 202
        res = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json=base_payload,
        )
        assert res.status_code == 202
        body = res.json()
        _assert_no_secrets_or_abs_paths(body, test_media_root)
        assert body["queued"] is True
        assert body["upload"]["status"] == "queued"
        assert body["upload"]["thumbnail_status"] == "pending"
        assert body["job_status"] == "queued"
        upload_id = body["upload"]["id"]
        job_id = body["job_id"]

        # Exact idempotent replay -> 200
        replay = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json=base_payload,
        )
        assert replay.status_code == 200
        assert replay.json()["queued"] is False
        assert replay.json()["upload"]["id"] == upload_id

        # Mismatched idempotency key -> 409
        bad_replay = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={**base_payload, "title": "Different Title"},
        )
        assert bad_replay.status_code == 409

        # Different idempotency key while active upload exists -> 409
        dup_active = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={**base_payload, "idempotency_key": "idem-second-active"},
        )
        assert dup_active.status_code == 409

        # Verify manual "mark published" is blocked while active YouTube upload is in flight
        manual_pub = client.post(
            f"/api/pipeline/runs/{info['run_id']}/publish",
            json={
                "external_url": "https://www.youtube.com/watch?v=fakeManual1",
                "external_video_id": "fakeManual1",
                "actor_type": "human",
            },
        )
        assert manual_pub.status_code == 409

        # Verify job payload contains no secrets or absolute paths
        with db_session_factory() as db:
            job = db.get(ProductionJob, job_id)
            assert job is not None
            assert job.job_type == "upload"
            _assert_no_secrets_or_abs_paths(job.payload_json, test_media_root)

        # Rollback check: failing commit leaves zero orphan ProductionJob or YouTubeUpload
        with db_session_factory() as db:
            info2 = _seed_ready_deliverable(db, test_media_root, key="rollback")
            before_jobs = db.execute(select(func.count()).select_from(ProductionJob)).scalar_one()
            before_ups = db.execute(select(func.count()).select_from(YouTubeUpload)).scalar_one()

        from app.modules.pipeline.services import publishing_service

        def _boom(*_args: Any, **_kwargs: Any) -> None:
            raise RuntimeError("Simulated mid-transaction failure")

        monkeypatch.setattr(publishing_service, "_append_workflow_activity_for_links", _boom)
        with pytest.raises(RuntimeError, match="Simulated mid-transaction failure"):
            client.post(
                f"/api/pipeline/deliverables/{info2['deliverable_id']}/youtube/uploads",
                json={**base_payload, "idempotency_key": "idem-rollback"},
            )
        with db_session_factory() as db:
            assert db.execute(select(func.count()).select_from(ProductionJob)).scalar_one() == before_jobs
            assert db.execute(select(func.count()).select_from(YouTubeUpload)).scalar_one() == before_ups
    finally:
        next(gen, None)


# ---------------------------------------------------------------------------
# 4. Publishing disabled returns 503
# ---------------------------------------------------------------------------


def test_enqueue_fails_closed_when_publishing_disabled(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_settings(
        test_db_path,
        test_media_root,
        test_vision_review_dir,
        publishing_enabled=False,
    )
    gen = _make_client(settings, db_session_factory)
    client = next(gen)
    try:
        with db_session_factory() as db:
            info = _seed_ready_deliverable(db, test_media_root, key="disabled")
        res = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={
                "channel_key": "gamecut-main",
                "title": "Should Fail 503",
                "privacy_status": "private",
                "actor_type": "human",
            },
        )
        assert res.status_code == 503
    finally:
        next(gen, None)


# ---------------------------------------------------------------------------
# 5. Status/history secret exclusion, retry eligibility & safe cancellation
# ---------------------------------------------------------------------------


def test_status_history_retry_and_safe_cancel(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_settings(test_db_path, test_media_root, test_vision_review_dir)
    gen = _make_client(settings, db_session_factory)
    client = next(gen)
    try:
        with db_session_factory() as db:
            info = _seed_ready_deliverable(db, test_media_root, key="lifecycle")

        enq = client.post(
            f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads",
            json={
                "channel_key": "gamecut-main",
                "title": "Retryable Video",
                "privacy_status": "private",
                "actor_type": "human",
            },
        )
        assert enq.status_code == 202
        upload_id = enq.json()["upload"]["id"]
        job_id = enq.json()["job_id"]

        # Simulate retryable failure with stored resumable session URI + exhausted attempt
        with db_session_factory() as db:
            up = db.get(YouTubeUpload, upload_id)
            job = db.get(ProductionJob, job_id)
            assert up is not None and job is not None
            up.status = "failed"
            up.bytes_uploaded = 256 * 1024 if up.total_bytes >= 256 * 1024 else up.total_bytes // 2
            up.progress_pct = 50
            up.resumable_session_uri = FAKE_SESSION_URI
            up.last_error_code = "upstream_error"
            up.last_error_message = f"503 error {FAKE_SESSION_URI} {FAKE_REFRESH_TOKEN}"
            up.last_error_retryable = True
            job.status = "failed"
            job.max_attempts = 1
            db.add(
                ProductionJobAttempt(
                    production_job_id=job.id,
                    attempt_number=1,
                    status="failed",
                    error_code="upstream_error",
                    error_message=f"503 bearer {FAKE_REFRESH_TOKEN}",
                    started_at=datetime.now(timezone.utc),
                    finished_at=datetime.now(timezone.utc),
                )
            )
            db.commit()

        # GET detail & history must NEVER expose session URI or secrets
        detail = client.get(f"/api/pipeline/youtube/uploads/{upload_id}")
        assert detail.status_code == 200
        d_body = detail.json()
        _assert_no_secrets_or_abs_paths(d_body, test_media_root)
        assert d_body["has_resumable_session"] is True
        assert d_body["can_retry"] is True
        assert d_body["can_cancel"] is False
        assert len(d_body["attempts"]) == 1

        history = client.get(f"/api/pipeline/deliverables/{info['deliverable_id']}/youtube/uploads")
        assert history.status_code == 200
        _assert_no_secrets_or_abs_paths(history.json(), test_media_root)
        assert history.json()["total"] == 1

        # Non-human retry forbidden (403)
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/retry",
                json={"actor_type": "ai"},
            ).status_code
            == 403
        )

        # Human retry succeeds, preserves snapshot & resumable session URI, bumps max_attempts
        retried = client.post(
            f"/api/pipeline/youtube/uploads/{upload_id}/retry",
            json={"actor_type": "human", "reason": "Transient outage resolved"},
        )
        assert retried.status_code == 202
        r_body = retried.json()
        _assert_no_secrets_or_abs_paths(r_body, test_media_root)
        assert r_body["status"] == "queued"
        assert r_body["has_resumable_session"] is True
        assert r_body["progress_pct"] == 50
        assert r_body["job_max_attempts"] == 2
        assert r_body["title"] == "Retryable Video"

        # Non-human cancel forbidden (403)
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/cancel",
                json={"actor_type": "system"},
            ).status_code
            == 403
        )

        # Human cancel succeeds without claiming remote video deletion
        cancelled = client.post(
            f"/api/pipeline/youtube/uploads/{upload_id}/cancel",
            json={"actor_type": "human", "reason": "Holding launch"},
        )
        assert cancelled.status_code == 200
        c_body = cancelled.json()
        _assert_no_secrets_or_abs_paths(c_body, test_media_root)
        assert c_body["remote_video_deleted"] is False
        assert c_body["upload"]["status"] == "cancelled"
        assert c_body["upload"]["has_resumable_session"] is False

        # Cannot cancel again or retry a cancelled upload
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/cancel",
                json={"actor_type": "human"},
            ).status_code
            == 409
        )
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/retry",
                json={"actor_type": "human"},
            ).status_code
            == 409
        )

        # Permanent failure (auth_expired / quota_exceeded) must NOT be retryable
        with db_session_factory() as db:
            up = db.get(YouTubeUpload, upload_id)
            assert up is not None
            up.status = "failed"
            up.last_error_code = "quota_exceeded"
            up.last_error_retryable = False
            db.commit()
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/retry",
                json={"actor_type": "human"},
            ).status_code
            == 409
        )

        # Processing upload with confirmed youtube_video_id must NOT be cancellable
        with db_session_factory() as db:
            up = db.get(YouTubeUpload, upload_id)
            assert up is not None
            up.status = "processing"
            up.youtube_video_id = "ytRemoteVid99"
            db.commit()
        assert (
            client.post(
                f"/api/pipeline/youtube/uploads/{upload_id}/cancel",
                json={"actor_type": "human"},
            ).status_code
            == 409
        )
    finally:
        next(gen, None)
