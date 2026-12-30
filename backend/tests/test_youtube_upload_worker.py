from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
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
from app.modules.gamecut.worker import (
    GameCutWorker,
    record_job_heartbeat,
    recover_stale_jobs,
)
from app.modules.pipeline.models import PipelineLink
from app.modules.shared.analytics.models.youtube import YouTubeChannel
from app.modules.shared.analytics.services.youtube_client import (
    YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES,
    ChunkUploadResult,
    ResumableProbeResult,
    ResumableSession,
    YouTubeApiError,
    YouTubeAuthError,
    YouTubeMissingScopeError,
    YouTubeQuotaError,
    YouTubeSessionExpiredError,
    YouTubeThumbnailResult,
    YouTubeUpstreamError,
    YouTubeVideoMetadata,
    YouTubeVideoUploadResult,
)

FAKE_CLIENT_SECRET = "GOCSPX-test-secret-value-never-leak-12345"
FAKE_REFRESH_TOKEN = "1//0gTEST-REFRESH-TOKEN-NEVER-LEAK-67890"
FAKE_ACCESS_TOKEN = "ya29.a0TEST-ACCESS-TOKEN-NEVER-LEAK-ABCDE"
FAKE_SESSION_URL_1 = (
    "https://www.googleapis.com/upload/youtube/v3/videos"
    "?uploadType=resumable&upload_id=SECRET_SESSION_ID_1"
)
FAKE_SESSION_URL_2 = (
    "https://www.googleapis.com/upload/youtube/v3/videos"
    "?uploadType=resumable&upload_id=SECRET_SESSION_ID_2"
)
CHUNK_256K = YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES


class _FakeYouTubeUploadClient:
    """In-memory mock implementing YouTubeUploadClient (no network calls)."""

    def __init__(self) -> None:
        self.initiate_calls: list[dict[str, Any]] = []
        self.probe_calls: list[dict[str, Any]] = []
        self.chunk_calls: list[dict[str, Any]] = []
        self.thumbnail_calls: list[dict[str, Any]] = []

        self.initiate_side_effects: list[ResumableSession | Exception] = []
        self.probe_side_effects: list[ResumableProbeResult | Exception] = []
        self.chunk_side_effects: list[ChunkUploadResult | Exception] = []
        self.thumbnail_side_effects: list[YouTubeThumbnailResult | Exception] = []

        self.video_id = "ytVid_Test123"
        self.video_privacy = "private"
        self.video_upload_status = "uploaded"
        self.video_processing_status = "succeeded"
        self._init_counter = 0

    def initiate_resumable_upload(
        self,
        *,
        metadata: YouTubeVideoMetadata,
        content_length: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: Any = None,
        timeout_seconds: float | None = None,
    ) -> ResumableSession:
        self.initiate_calls.append(
            {
                "metadata": metadata,
                "content_length": content_length,
                "mime_type": mime_type,
                "has_refresh_token": bool(refresh_token),
            }
        )
        if self.initiate_side_effects:
            outcome = self.initiate_side_effects.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        self._init_counter += 1
        url = FAKE_SESSION_URL_1 if self._init_counter == 1 else FAKE_SESSION_URL_2
        return ResumableSession(
            upload_url=url,
            total_size_bytes=content_length,
            mime_type=mime_type,
        )

    def probe_resumable_upload(
        self,
        *,
        session_url: str,
        total_size_bytes: int,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: Any = None,
        timeout_seconds: float | None = None,
    ) -> ResumableProbeResult:
        self.probe_calls.append(
            {
                "session_url": session_url,
                "total_size_bytes": total_size_bytes,
            }
        )
        if self.probe_side_effects:
            outcome = self.probe_side_effects.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        return ResumableProbeResult(status="incomplete", bytes_uploaded=0, video=None)

    def upload_resumable_chunk(
        self,
        *,
        session_url: str,
        file_path: Path,
        offset: int,
        total_size_bytes: int,
        chunk_size_bytes: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: Any = None,
        timeout_seconds: float | None = None,
    ) -> ChunkUploadResult:
        self.chunk_calls.append(
            {
                "session_url": session_url,
                "file_path": file_path,
                "offset": offset,
                "total_size_bytes": total_size_bytes,
                "chunk_size_bytes": chunk_size_bytes,
                "mime_type": mime_type,
            }
        )
        if self.chunk_side_effects:
            outcome = self.chunk_side_effects.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        next_offset = min(total_size_bytes, offset + chunk_size_bytes)
        if next_offset >= total_size_bytes:
            return ChunkUploadResult(
                status="completed",
                bytes_uploaded=total_size_bytes,
                video=YouTubeVideoUploadResult(
                    video_id=self.video_id,
                    youtube_url=f"https://www.youtube.com/watch?v={self.video_id}",
                    title="Uploaded Video",
                    privacy_status=self.video_privacy,
                    upload_status=self.video_upload_status,
                    processing_status=self.video_processing_status,
                ),
            )
        return ChunkUploadResult(status="incomplete", bytes_uploaded=next_offset, video=None)

    def set_video_thumbnail(
        self,
        *,
        video_id: str,
        file_path: Path,
        mime_type: str | None = None,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: Any = None,
        timeout_seconds: float | None = None,
    ) -> YouTubeThumbnailResult:
        self.thumbnail_calls.append(
            {
                "video_id": video_id,
                "file_path": file_path,
                "mime_type": mime_type,
            }
        )
        if self.thumbnail_side_effects:
            outcome = self.thumbnail_side_effects.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome
        return YouTubeThumbnailResult(
            video_id=video_id,
            uploaded=True,
            default_url=f"https://i.ytimg.com/vi/{video_id}/default.jpg",
        )


def _make_publishing_settings(
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    *,
    publishing_enabled: bool = True,
    allowed_channel_keys: str = "gamecut-main",
    chunk_bytes: int = CHUNK_256K,
    stale_timeout_seconds: float = 60.0,
) -> Settings:
    channels = [
        {
            "channel_key": "gamecut-main",
            "service_scope": "gamecut",
            "channel_id": "UC_TEST_MAIN",
            "label": "GameCut Main",
            "refresh_token": FAKE_REFRESH_TOKEN,
        },
        {
            "channel_key": "gamecut-other",
            "service_scope": "gamecut",
            "channel_id": "UC_TEST_OTHER",
            "label": "GameCut Other",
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
        youtube_oauth_client_id="test-client-id.apps.googleusercontent.com",
        youtube_oauth_client_secret=FAKE_CLIENT_SECRET,
        youtube_channels_json=json.dumps(channels),
        youtube_publishing_enabled=publishing_enabled,
        youtube_upload_chunk_bytes=chunk_bytes,
        youtube_upload_timeout_seconds=30.0,
        youtube_allowed_channel_keys=allowed_channel_keys,
        worker_stale_job_timeout_seconds=stale_timeout_seconds,
    )


def _write_video(root: Path, rel_path: str = "exports/final.mp4", size: int = CHUNK_256K * 2 + 1234) -> tuple[Path, str, int]:
    target = root / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = (b"MP4DATA!" * ((size // 8) + 1))[:size]
    target.write_bytes(payload)
    digest = hashlib.sha256(payload).hexdigest()
    return target, digest, len(payload)


def _write_thumbnail(root: Path, rel_path: str = "thumbs/cover.jpg") -> Path:
    target = root / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"\xff\xd8\xff\xe0" + b"JFIF-THUMB" * 20)
    return target


def _seed_upload_fixture(
    db: Session,
    *,
    source_rel_path: str,
    source_sha256: str,
    source_size_bytes: int,
    source_mime_type: str = "video/mp4",
    channel_key: str = "gamecut-main",
    deliverable_lifecycle: str = "ready_to_upload",
    review_done: bool = True,
    production_status: str = "completed",
    source_asset_status: str | None = "approved",
    thumbnail_rel_path: str | None = None,
    upload_status: str = "queued",
    privacy_status: str = "private",
    publish_at: datetime | None = None,
    resumable_session_uri: str | None = None,
    bytes_uploaded: int = 0,
    youtube_video_id: str | None = None,
    youtube_upload_status: str | None = None,
    youtube_processing_status: str | None = None,
    thumbnail_status: str = "none",
    job_key: str = "upload-1",
    job_status: str = "queued",
    max_attempts: int = 3,
    job_started_at: datetime | None = None,
    last_heartbeat_at: datetime | None = None,
    with_idempotency_key: str | None = None,
    create_vision_review: str | None = None,
    with_pending_edit: bool = False,
    with_workflow_stage_status: str | None = None,
    production_deliverable_mismatch: bool = False,
) -> dict[str, int]:
    project = Project(name=f"Project {job_key}", status="active")
    db.add(project)
    db.flush()

    deliverable = Deliverable(
        project_id=project.id,
        title=f"Deliverable {job_key}",
        deliverable_type="full_video",
        aspect_ratio="16:9",
        lifecycle=deliverable_lifecycle,
        review_done=review_done,
    )
    db.add(deliverable)
    db.flush()

    prod_deliverable_id = deliverable.id
    if production_deliverable_mismatch:
        other_deliv = Deliverable(
            project_id=project.id,
            title=f"Other Deliverable {job_key}",
            deliverable_type="short",
            aspect_ratio="9:16",
            lifecycle="ready_to_upload",
            review_done=True,
        )
        db.add(other_deliv)
        db.flush()
        prod_deliverable_id = other_deliv.id

    production = Production(
        project_id=project.id,
        deliverable_id=prod_deliverable_id,
        run_number=1,
        name=f"Prod {job_key}",
        status=production_status,
    )
    db.add(production)
    db.flush()

    source_asset_id: int | None = None
    if source_asset_status is not None:
        src_asset = ChannelAsset(
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
            asset_type="video",
            label="Master Export",
            file_path=source_rel_path,
            mime_type=source_mime_type,
            file_size_bytes=source_size_bytes,
            sha256=source_sha256,
            source="generated",
            status=source_asset_status,
        )
        db.add(src_asset)
        db.flush()
        source_asset_id = src_asset.id

    thumb_asset_id: int | None = None
    if thumbnail_rel_path is not None:
        thumb_asset = ChannelAsset(
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
            asset_type="thumbnail",
            label="Cover Thumbnail",
            file_path=thumbnail_rel_path,
            mime_type="image/jpeg",
            source="generated",
            status="approved",
        )
        db.add(thumb_asset)
        db.flush()
        thumb_asset_id = thumb_asset.id
        if thumbnail_status == "none":
            thumbnail_status = "pending"

    channel = db.execute(
        select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
    ).scalar_one_or_none()
    if channel is None:
        channel = YouTubeChannel(
            channel_key=channel_key,
            service_scope="gamecut",
            youtube_channel_id=f"UC_{channel_key.upper().replace('-', '_')}",
            channel_title=f"Title {channel_key}",
        )
        db.add(channel)
        db.flush()

    if create_vision_review is not None:
        review = VisionReview(
            name=f"Review {job_key}",
            lifecycle_status=create_vision_review,
            project_id=project.id,
            deliverable_id=deliverable.id,
            production_id=production.id,
        )
        db.add(review)
        db.flush()
        if with_pending_edit:
            db.add(
                VisionReviewProposedEdit(
                    review_id=review.id,
                    source="ai_proposal",
                    action="trim",
                    title="Pending trim",
                    approval_status="pending",
                    sort_order=0,
                )
            )

    if with_workflow_stage_status is not None:
        topic = Topic(title=f"Topic {job_key}")
        db.add(topic)
        db.flush()
        piece = ContentPiece(
            topic_id=topic.id,
            title=f"Piece {job_key}",
            content_type="long_form",
            status="in_production",
        )
        db.add(piece)
        db.flush()
        run = ProductionRun(content_piece_id=piece.id, run_number=1, status="in_progress")
        db.add(run)
        db.flush()
        wf = WorkflowInstance(
            production_run_id=run.id,
            template_name="Release Workflow",
            template_version=1,
            status="in_progress",
        )
        db.add(wf)
        db.flush()
        db.add(
            WorkflowStageInstance(
                workflow_instance_id=wf.id,
                stage_key="final_approval",
                name="Final Approval",
                position=1,
                execution_type="manual",
                is_required=True,
                requires_approval=True,
                status=with_workflow_stage_status,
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

    job = ProductionJob(
        production_id=production.id,
        job_key=job_key,
        job_type="upload",
        status=job_status,
        max_attempts=max_attempts,
        payload_json={"deliverable_id": deliverable.id},
        started_at=job_started_at,
    )
    db.add(job)
    db.flush()

    progress_pct = int((bytes_uploaded * 100) // source_size_bytes) if source_size_bytes > 0 else 0
    upload = YouTubeUpload(
        deliverable_id=deliverable.id,
        production_job_id=job.id,
        youtube_channel_id=channel.id,
        source_asset_id=source_asset_id,
        thumbnail_asset_id=thumb_asset_id,
        source_file_path=source_rel_path,
        source_sha256=source_sha256,
        source_size_bytes=source_size_bytes,
        source_mime_type=source_mime_type,
        title=f"Video {job_key}",
        description="Approved release upload.",
        tags_json=["gaming", "developerhub"],
        category_id="20",
        privacy_status=privacy_status,
        self_declared_made_for_kids=False,
        publish_at=publish_at,
        status=upload_status,
        bytes_uploaded=bytes_uploaded,
        total_bytes=source_size_bytes,
        progress_pct=min(100, progress_pct),
        resumable_session_uri=resumable_session_uri,
        youtube_video_id=youtube_video_id,
        youtube_url=f"https://www.youtube.com/watch?v={youtube_video_id}" if youtube_video_id else None,
        youtube_upload_status=youtube_upload_status,
        youtube_processing_status=youtube_processing_status,
        thumbnail_status=thumbnail_status,
        last_heartbeat_at=last_heartbeat_at,
        idempotency_key=with_idempotency_key or f"idem-{job_key}",
    )
    db.add(upload)
    db.commit()
    return {
        "project_id": project.id,
        "deliverable_id": deliverable.id,
        "production_id": production.id,
        "job_id": job.id,
        "upload_id": upload.id,
        "channel_id": channel.id,
    }


def _assert_no_secrets_leaked(blob: object) -> None:
    text = json.dumps(blob, default=str)
    for forbidden in (
        FAKE_CLIENT_SECRET,
        FAKE_REFRESH_TOKEN,
        FAKE_ACCESS_TOKEN,
        FAKE_SESSION_URL_1,
        FAKE_SESSION_URL_2,
        "SECRET_SESSION_ID_1",
        "SECRET_SESSION_ID_2",
        "upload_id=",
    ):
        assert forbidden not in text, f"Secret leaked in serialized payload: {forbidden}"


# ---------------------------------------------------------------------------
# 1. Multi-chunk success & secret hygiene
# ---------------------------------------------------------------------------


def test_multichunk_upload_success_and_secret_hygiene(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/final.mp4", size=CHUNK_256K * 2 + 1234)
    _write_thumbnail(test_media_root, "thumbs/cover.jpg")
    fake_client = _FakeYouTubeUploadClient()
    fake_client.video_privacy = "public"

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/final.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            privacy_status="public",
            thumbnail_rel_path="thumbs/cover.jpg",
            create_vision_review="approved",
            with_workflow_stage_status="completed",
        )

    worker = GameCutWorker(
        db_session_factory,
        settings,
        youtube_client=fake_client,
        worker_id="yt-worker-1",
        batch_size=5,
    )
    with caplog.at_level(logging.DEBUG):
        summary = worker.run_once()

    assert summary.claimed_jobs == 1
    assert summary.succeeded_jobs == 1
    assert summary.failed_jobs == 0
    assert len(fake_client.initiate_calls) == 1
    assert len(fake_client.probe_calls) == 0
    assert [c["offset"] for c in fake_client.chunk_calls] == [0, CHUNK_256K, CHUNK_256K * 2]
    assert all(c["chunk_size_bytes"] == CHUNK_256K for c in fake_client.chunk_calls)
    assert len(fake_client.thumbnail_calls) == 1

    with db_session_factory() as db:
        upload = db.get(YouTubeUpload, ids["upload_id"])
        job = db.get(ProductionJob, ids["job_id"])
        deliv = db.get(Deliverable, ids["deliverable_id"])
        attempt = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids["job_id"])
        ).scalar_one()

        assert upload is not None and job is not None and deliv is not None
        assert upload.status == "published"
        assert upload.bytes_uploaded == size
        assert upload.progress_pct == 100
        assert upload.resumable_session_uri is None
        assert upload.youtube_video_id == fake_client.video_id
        assert upload.thumbnail_status == "uploaded"
        assert upload.last_heartbeat_at is not None

        assert job.status == "succeeded"
        assert job.progress_pct == 100
        assert job.result_json["chunks_uploaded"] == 3
        assert attempt.status == "succeeded"
        assert "last_heartbeat_at" in (attempt.metrics_json or {})

        assert deliv.lifecycle == "published"
        assert deliv.external_video_id == fake_client.video_id
        assert deliv.published_at is not None

        _assert_no_secrets_leaked(job.payload_json)
        _assert_no_secrets_leaked(job.result_json)
        _assert_no_secrets_leaked(attempt.metrics_json)
        _assert_no_secrets_leaked(caplog.text)


# ---------------------------------------------------------------------------
# 2. Resume from existing resumable session URI
# ---------------------------------------------------------------------------


def test_resumes_existing_session_from_probed_offset(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/resume.mp4", size=CHUNK_256K * 3)
    fake_client = _FakeYouTubeUploadClient()
    fake_client.probe_side_effects.append(
        ResumableProbeResult(status="incomplete", bytes_uploaded=CHUNK_256K * 2, video=None)
    )

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/resume.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            bytes_uploaded=CHUNK_256K,  # DB lagged behind YouTube confirmed offset
            job_key="upload-resume",
        )

    worker = GameCutWorker(db_session_factory, settings, youtube_client=fake_client)
    summary = worker.run_once()
    assert summary.succeeded_jobs == 1
    assert len(fake_client.initiate_calls) == 0
    assert len(fake_client.probe_calls) == 1
    assert [c["offset"] for c in fake_client.chunk_calls] == [CHUNK_256K * 2]

    with db_session_factory() as db:
        upload = db.get(YouTubeUpload, ids["upload_id"])
        assert upload is not None
        assert upload.status == "uploaded"  # private video MUST NOT become 'published'
        assert upload.bytes_uploaded == size
        assert upload.resumable_session_uri is None


# ---------------------------------------------------------------------------
# 3. Expired resumable session on probe and on chunk upload
# ---------------------------------------------------------------------------


def test_session_expiry_on_probe_reinitiates_once_and_completes(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/expire-probe.mp4", size=CHUNK_256K)
    fake_client = _FakeYouTubeUploadClient()
    fake_client.probe_side_effects.append(YouTubeSessionExpiredError("Session expired (410)"))

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/expire-probe.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            bytes_uploaded=CHUNK_256K // 2,
            job_key="upload-expire-probe",
        )

    worker = GameCutWorker(db_session_factory, settings, youtube_client=fake_client)
    summary = worker.run_once()
    assert summary.succeeded_jobs == 1
    assert len(fake_client.probe_calls) == 1
    assert len(fake_client.initiate_calls) == 1
    assert [c["offset"] for c in fake_client.chunk_calls] == [0]

    with db_session_factory() as db:
        job = db.get(ProductionJob, ids["job_id"])
        assert job is not None and job.result_json["reinitiated_after_expiry"] is True


def test_session_expiry_on_chunk_reinitiates_once_and_blocks_repeat_expiry(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/expire-chunk.mp4", size=CHUNK_256K)

    # First case: single expiry during chunk upload recovers cleanly.
    client_ok = _FakeYouTubeUploadClient()
    client_ok.chunk_side_effects.append(YouTubeSessionExpiredError("Expired mid-upload"))
    with db_session_factory() as db:
        ids_ok = _seed_upload_fixture(
            db,
            source_rel_path="exports/expire-chunk.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            job_key="upload-expire-chunk-ok",
        )
    assert GameCutWorker(db_session_factory, settings, youtube_client=client_ok).run_once().succeeded_jobs == 1
    assert len(client_ok.initiate_calls) == 1
    assert len(client_ok.chunk_calls) == 2

    # Second case: repeated expiry fails non-retryably instead of looping forever.
    client_fail = _FakeYouTubeUploadClient()
    client_fail.chunk_side_effects.extend(
        [
            YouTubeSessionExpiredError("Expired #1"),
            YouTubeSessionExpiredError("Expired #2"),
        ]
    )
    with db_session_factory() as db:
        ids_fail = _seed_upload_fixture(
            db,
            source_rel_path="exports/expire-chunk.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            job_key="upload-expire-chunk-fail",
        )
    assert GameCutWorker(db_session_factory, settings, youtube_client=client_fail).run_once().failed_jobs == 1
    with db_session_factory() as db:
        assert db.get(ProductionJob, ids_fail["job_id"]).status == "failed"
        assert db.get(YouTubeUpload, ids_fail["upload_id"]).status == "failed"
        assert db.get(YouTubeUpload, ids_ok["upload_id"]).status == "uploaded"


# ---------------------------------------------------------------------------
# 4. Crash recovery after remote completion & already-confirmed video ID
# ---------------------------------------------------------------------------


def test_crash_recovery_via_probe_when_youtube_already_completed(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/crash.mp4", size=CHUNK_256K)
    fake_client = _FakeYouTubeUploadClient()
    fake_client.probe_side_effects.append(
        ResumableProbeResult(
            status="completed",
            bytes_uploaded=size,
            video=YouTubeVideoUploadResult(
                video_id="ytRecovered99",
                youtube_url="https://www.youtube.com/watch?v=ytRecovered99",
                privacy_status="private",
                upload_status="uploaded",
                processing_status="processing",
            ),
        )
    )

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/crash.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            bytes_uploaded=CHUNK_256K // 2,
            job_key="upload-crash-probe",
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.succeeded_jobs == 1
    assert len(fake_client.chunk_calls) == 0
    assert len(fake_client.initiate_calls) == 0

    with db_session_factory() as db:
        upload = db.get(YouTubeUpload, ids["upload_id"])
        job = db.get(ProductionJob, ids["job_id"])
        assert upload is not None and job is not None
        assert upload.youtube_video_id == "ytRecovered99"
        assert upload.status == "processing"
        assert upload.resumable_session_uri is None
        assert job.result_json["recovered_from_probe"] is True


def test_confirmed_video_id_skips_video_reupload_and_finishes_thumbnail(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/confirmed.mp4", size=CHUNK_256K)
    _write_thumbnail(test_media_root, "thumbs/retry-thumb.jpg")
    fake_client = _FakeYouTubeUploadClient()

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/confirmed.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            thumbnail_rel_path="thumbs/retry-thumb.jpg",
            thumbnail_status="pending",
            upload_status="processing",
            youtube_video_id="ytAlreadyUp1",
            youtube_upload_status="uploaded",
            youtube_processing_status="processing",
            bytes_uploaded=size,
            job_key="upload-confirmed-thumb",
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.succeeded_jobs == 1
    assert len(fake_client.initiate_calls) == 0
    assert len(fake_client.probe_calls) == 0
    assert len(fake_client.chunk_calls) == 0
    assert len(fake_client.thumbnail_calls) == 1

    with db_session_factory() as db:
        upload = db.get(YouTubeUpload, ids["upload_id"])
        assert upload is not None
        assert upload.status == "processing"
        assert upload.thumbnail_status == "uploaded"


# ---------------------------------------------------------------------------
# 5. Source integrity mismatches (SHA-256 & byte size)
# ---------------------------------------------------------------------------


def test_source_sha256_and_size_mismatch_rejected_before_api_calls(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, real_sha, real_size = _write_video(test_media_root, "exports/mutated.mp4", size=CHUNK_256K)
    fake_client = _FakeYouTubeUploadClient()

    with db_session_factory() as db:
        ids_sha = _seed_upload_fixture(
            db,
            source_rel_path="exports/mutated.mp4",
            source_sha256="0" * 64,
            source_size_bytes=real_size,
            job_key="upload-bad-sha",
        )
        ids_size = _seed_upload_fixture(
            db,
            source_rel_path="exports/mutated.mp4",
            source_sha256=real_sha,
            source_size_bytes=real_size + 512,
            job_key="upload-bad-size",
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.failed_jobs == 2
    assert len(fake_client.initiate_calls) == 0
    assert len(fake_client.chunk_calls) == 0

    with db_session_factory() as db:
        a1 = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_sha["job_id"])
        ).scalar_one()
        a2 = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_size["job_id"])
        ).scalar_one()
        assert a1.error_code == "source_sha256_mismatch"
        assert a2.error_code == "source_size_mismatch"


# ---------------------------------------------------------------------------
# 6. Mandatory approval gates
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("override", "expected_code"),
    [
        ({"deliverable_lifecycle": "rendering"}, "deliverable_not_upload_ready"),
        ({"review_done": False}, "deliverable_not_approved"),
        ({"production_status": "failed"}, "production_not_ready"),
        ({"source_asset_status": "draft"}, "source_asset_not_approved"),
        ({"create_vision_review": "in_review"}, "vision_review_not_approved"),
        ({"create_vision_review": "approved", "with_pending_edit": True}, "pending_vision_review_edits"),
        ({"with_workflow_stage_status": "awaiting_approval"}, "workflow_approval_incomplete"),
    ],
)
def test_approval_gates_block_upload_without_api_calls(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    override: dict[str, Any],
    expected_code: str,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/gated.mp4", size=CHUNK_256K)
    fake_client = _FakeYouTubeUploadClient()

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/gated.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            job_key=f"gate-{expected_code}",
            **override,
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.failed_jobs == 1
    assert len(fake_client.initiate_calls) == 0

    with db_session_factory() as db:
        attempt = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids["job_id"])
        ).scalar_one()
        assert attempt.error_code == expected_code


# ---------------------------------------------------------------------------
# 7. Publishing kill switch & channel allowlist
# ---------------------------------------------------------------------------


def test_publishing_disabled_and_channel_allowlist_rejected(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    _, sha, size = _write_video(test_media_root, "exports/policy.mp4", size=CHUNK_256K)
    fake_client = _FakeYouTubeUploadClient()

    disabled_settings = _make_publishing_settings(
        test_db_path,
        test_media_root,
        test_vision_review_dir,
        publishing_enabled=False,
    )
    with db_session_factory() as db:
        ids_disabled = _seed_upload_fixture(
            db,
            source_rel_path="exports/policy.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            job_key="upload-disabled",
        )
    assert GameCutWorker(db_session_factory, disabled_settings, youtube_client=fake_client).run_once().failed_jobs == 1

    allowlist_settings = _make_publishing_settings(
        test_db_path,
        test_media_root,
        test_vision_review_dir,
        publishing_enabled=True,
        allowed_channel_keys="gamecut-main",
    )
    with db_session_factory() as db:
        ids_blocked = _seed_upload_fixture(
            db,
            source_rel_path="exports/policy.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            channel_key="gamecut-other",
            job_key="upload-disallowed-channel",
        )
    assert GameCutWorker(db_session_factory, allowlist_settings, youtube_client=fake_client).run_once().failed_jobs == 1
    assert len(fake_client.initiate_calls) == 0

    with db_session_factory() as db:
        a_dis = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_disabled["job_id"])
        ).scalar_one()
        a_blk = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_blocked["job_id"])
        ).scalar_one()
        assert a_dis.error_code == "publishing_disabled"
        assert a_blk.error_code == "channel_not_allowed"


# ---------------------------------------------------------------------------
# 8. Strict source path safety (traversal, symlink, extension, empty file)
# ---------------------------------------------------------------------------


def test_unsafe_source_paths_rejected(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
    tmp_path: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    outside = tmp_path / "outside.mp4"
    outside.write_bytes(b"SECRET_OUTSIDE_DATA")
    symlink_path = test_media_root / "exports" / "link.mp4"
    symlink_path.parent.mkdir(parents=True, exist_ok=True)
    os.symlink(outside, symlink_path)

    bad_ext = test_media_root / "exports" / "payload.exe"
    bad_ext.write_bytes(b"MZFAKE")
    empty_mp4 = test_media_root / "exports" / "empty.mp4"
    empty_mp4.write_bytes(b"")

    fake_client = _FakeYouTubeUploadClient()
    with db_session_factory() as db:
        ids_trav = _seed_upload_fixture(
            db,
            source_rel_path="../outside.mp4",
            source_sha256="a" * 64,
            source_size_bytes=100,
            source_asset_status=None,
            job_key="upload-traversal",
        )
        ids_link = _seed_upload_fixture(
            db,
            source_rel_path="exports/link.mp4",
            source_sha256="a" * 64,
            source_size_bytes=100,
            source_asset_status=None,
            job_key="upload-symlink",
        )
        ids_ext = _seed_upload_fixture(
            db,
            source_rel_path="exports/payload.exe",
            source_sha256="a" * 64,
            source_size_bytes=6,
            source_asset_status=None,
            job_key="upload-bad-ext",
        )
        ids_empty = _seed_upload_fixture(
            db,
            source_rel_path="exports/empty.mp4",
            source_sha256=hashlib.sha256(b"").hexdigest(),
            source_size_bytes=1,
            source_asset_status=None,
            job_key="upload-empty",
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.failed_jobs == 4
    assert len(fake_client.initiate_calls) == 0

    with db_session_factory() as db:
        codes = {
            name: db.execute(
                select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids["job_id"])
            )
            .scalar_one()
            .error_code
            for name, ids in (
                ("trav", ids_trav),
                ("link", ids_link),
                ("ext", ids_ext),
                ("empty", ids_empty),
            )
        }
        assert codes["trav"] == "invalid_source_path"
        assert codes["link"] == "invalid_source_path"
        assert codes["ext"] == "invalid_source_extension"
        assert codes["empty"] == "empty_source_file"


# ---------------------------------------------------------------------------
# 9. Heartbeat updates & stale recovery behaviour
# ---------------------------------------------------------------------------


def test_stale_recovery_respects_heartbeats_and_preserves_upload_progress(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    _ = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/hb.mp4", size=CHUNK_256K * 2)
    now = datetime(2027, 2, 1, 12, 0, tzinfo=timezone.utc)
    stale_start = now - timedelta(minutes=20)
    fresh_hb = now - timedelta(seconds=15)

    with db_session_factory() as db:
        healthy = _seed_upload_fixture(
            db,
            source_rel_path="exports/hb.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            bytes_uploaded=CHUNK_256K,
            job_key="upload-healthy-hb",
            job_status="running",
            job_started_at=stale_start,
            last_heartbeat_at=fresh_hb,
        )
        stale_requeue = _seed_upload_fixture(
            db,
            source_rel_path="exports/hb.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_1,
            bytes_uploaded=CHUNK_256K,
            job_key="upload-stale-requeue",
            job_status="running",
            max_attempts=3,
            job_started_at=stale_start,
            last_heartbeat_at=stale_start,
        )
        stale_exhaust = _seed_upload_fixture(
            db,
            source_rel_path="exports/hb.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="uploading",
            resumable_session_uri=FAKE_SESSION_URL_2,
            bytes_uploaded=CHUNK_256K,
            job_key="upload-stale-exhaust",
            job_status="running",
            max_attempts=1,
            job_started_at=stale_start,
            last_heartbeat_at=stale_start,
        )
        stale_confirmed = _seed_upload_fixture(
            db,
            source_rel_path="exports/hb.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="processing",
            youtube_video_id="ytConfirmedKeep",
            bytes_uploaded=size,
            job_key="upload-stale-confirmed",
            job_status="running",
            max_attempts=1,
            job_started_at=stale_start,
            last_heartbeat_at=stale_start,
        )
        # Seed running attempts
        h_attempt = ProductionJobAttempt(
            production_job_id=healthy["job_id"],
            attempt_number=1,
            status="running",
            worker_id="w-healthy",
            started_at=stale_start,
        )
        db.add_all(
            [
                h_attempt,
                ProductionJobAttempt(
                    production_job_id=stale_requeue["job_id"],
                    attempt_number=1,
                    status="running",
                    worker_id="w-dead",
                    started_at=stale_start,
                ),
                ProductionJobAttempt(
                    production_job_id=stale_exhaust["job_id"],
                    attempt_number=1,
                    status="running",
                    worker_id="w-dead",
                    started_at=stale_start,
                ),
                ProductionJobAttempt(
                    production_job_id=stale_confirmed["job_id"],
                    attempt_number=1,
                    status="running",
                    worker_id="w-dead",
                    started_at=stale_start,
                ),
            ]
        )
        # Set progress_pct = 50 on stale_requeue job to confirm preservation on requeue & reclaim
        db.get(ProductionJob, stale_requeue["job_id"]).progress_pct = 50
        db.commit()
        h_attempt_id = h_attempt.id

    record_job_heartbeat(
        db_session_factory,
        job_id=healthy["job_id"],
        attempt_id=h_attempt_id,
        bytes_uploaded=CHUNK_256K,
        total_bytes=size,
        progress_pct=50,
        now=fresh_hb,
    )

    recovered = recover_stale_jobs(
        db_session_factory,
        stale_timeout_seconds=120.0,
        now=now,
    )
    assert healthy["job_id"] not in recovered
    assert set(recovered) == {
        stale_requeue["job_id"],
        stale_exhaust["job_id"],
        stale_confirmed["job_id"],
    }

    with db_session_factory() as db:
        assert db.get(ProductionJob, healthy["job_id"]).status == "running"

        sr_job = db.get(ProductionJob, stale_requeue["job_id"])
        sr_up = db.get(YouTubeUpload, stale_requeue["upload_id"])
        assert sr_job.status == "queued"
        assert sr_job.progress_pct == 50
        assert sr_up.resumable_session_uri == FAKE_SESSION_URL_1
        assert sr_up.bytes_uploaded == CHUNK_256K
        assert sr_up.retry_count == 1
        assert sr_up.last_error_retryable is True

        se_up = db.get(YouTubeUpload, stale_exhaust["upload_id"])
        assert se_up.status == "failed"
        assert se_up.last_error_retryable is False

        # Exhausted job with confirmed youtube_video_id MUST NOT downgrade ledger to 'failed'
        sc_up = db.get(YouTubeUpload, stale_confirmed["upload_id"])
        assert sc_up.status == "processing"
        assert sc_up.youtube_video_id == "ytConfirmedKeep"


# ---------------------------------------------------------------------------
# 10. Retryable vs permanent errors & secret redaction
# ---------------------------------------------------------------------------


def test_retryable_vs_permanent_errors_and_secret_redaction(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/errors.mp4", size=CHUNK_256K)

    # Permanent errors: quota (non-retryable), auth, missing scope
    # (run first because each terminates in 'failed', leaving no queued job for later passes)
    for exc, key in [
        (YouTubeQuotaError("Quota exceeded", retryable=False), "upload-perm-quota"),
        (YouTubeAuthError(f"Bad refresh token {FAKE_REFRESH_TOKEN}"), "upload-perm-auth"),
        (YouTubeMissingScopeError("Missing youtube.upload scope"), "upload-perm-scope"),
    ]:
        client_p = _FakeYouTubeUploadClient()
        client_p.initiate_side_effects.append(exc)
        with db_session_factory() as db:
            ids_p = _seed_upload_fixture(
                db,
                source_rel_path="exports/errors.mp4",
                source_sha256=sha,
                source_size_bytes=size,
                max_attempts=3,
                job_key=key,
            )
        sp = GameCutWorker(db_session_factory, settings, youtube_client=client_p).run_once()
        assert sp.claimed_jobs == 1
        assert sp.failed_jobs == 1
        with db_session_factory() as db:
            job_p = db.get(ProductionJob, ids_p["job_id"])
            up_p = db.get(YouTubeUpload, ids_p["upload_id"])
            att_p = db.execute(
                select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_p["job_id"])
            ).scalar_one()
            assert job_p.status == "failed"
            assert up_p.status == "failed"
            assert up_p.last_error_retryable is False
            _assert_no_secrets_leaked(job_p.last_error)
            _assert_no_secrets_leaked(att_p.error_message)
            _assert_no_secrets_leaked(up_p.last_error_message)

    # Retryable upstream 503 with secret text inside error message
    c_retry = _FakeYouTubeUploadClient()
    c_retry.chunk_side_effects.append(
        YouTubeUpstreamError(
            f"Upstream 503 bearer {FAKE_ACCESS_TOKEN} url={FAKE_SESSION_URL_1} secret={FAKE_CLIENT_SECRET}",
            retryable=True,
        )
    )
    with db_session_factory() as db:
        ids_retry = _seed_upload_fixture(
            db,
            source_rel_path="exports/errors.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            max_attempts=3,
            job_key="upload-retryable-503",
        )
    s1 = GameCutWorker(db_session_factory, settings, youtube_client=c_retry).run_once()
    assert s1.claimed_jobs == 1
    assert s1.retried_jobs == 1

    with db_session_factory() as db:
        rj = db.get(ProductionJob, ids_retry["job_id"])
        ru = db.get(YouTubeUpload, ids_retry["upload_id"])
        ra = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == ids_retry["job_id"])
        ).scalar_one()
        assert rj.status == "queued"
        assert ru.retry_count == 1
        assert ru.last_error_retryable is True
        _assert_no_secrets_leaked(rj.last_error)
        _assert_no_secrets_leaked(ra.error_message)
        _assert_no_secrets_leaked(ru.last_error_message)


# ---------------------------------------------------------------------------
# 11. Non-fatal thumbnail failure
# ---------------------------------------------------------------------------


def test_thumbnail_failure_is_non_fatal_and_never_reuploads_video(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/thumb-fail.mp4", size=CHUNK_256K)
    _write_thumbnail(test_media_root, "thumbs/fail.jpg")

    fake_client = _FakeYouTubeUploadClient()
    fake_client.thumbnail_side_effects.append(
        YouTubeApiError(
            "thumbnail_rejected",
            f"Thumbnail rejected bearer {FAKE_ACCESS_TOKEN} {FAKE_SESSION_URL_1}",
            status_code=403,
            retryable=False,
        )
    )

    with db_session_factory() as db:
        ids = _seed_upload_fixture(
            db,
            source_rel_path="exports/thumb-fail.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            thumbnail_rel_path="thumbs/fail.jpg",
            job_key="upload-thumb-fail",
        )

    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client).run_once()
    assert summary.succeeded_jobs == 1
    assert len(fake_client.chunk_calls) == 1
    assert len(fake_client.thumbnail_calls) == 1

    with db_session_factory() as db:
        upload = db.get(YouTubeUpload, ids["upload_id"])
        job = db.get(ProductionJob, ids["job_id"])
        assert upload.status == "uploaded"
        assert upload.youtube_video_id == fake_client.video_id
        assert upload.thumbnail_status == "failed"
        assert upload.thumbnail_error_code == "thumbnail_rejected"
        _assert_no_secrets_leaked(upload.thumbnail_error_message)
        assert job.status == "succeeded"
        assert job.result_json["thumbnail_status"] == "failed"


# ---------------------------------------------------------------------------
# 12. Invalid/duplicate records, privacy & scheduled semantics
# ---------------------------------------------------------------------------


def test_invalid_upload_records_and_scheduled_vs_unlisted_semantics(
    db_session_factory: sessionmaker[Session],
    test_db_path: Path,
    test_media_root: Path,
    test_vision_review_dir: Path,
) -> None:
    settings = _make_publishing_settings(test_db_path, test_media_root, test_vision_review_dir)
    _, sha, size = _write_video(test_media_root, "exports/states.mp4", size=CHUNK_256K)
    future_publish = datetime.now(timezone.utc) + timedelta(days=3)

    with db_session_factory() as db:
        # Missing YouTubeUpload ledger row
        project = Project(name="Orphan Project", status="active")
        db.add(project)
        db.flush()
        prod = Production(project_id=project.id, run_number=1, name="Orphan Prod", status="completed")
        db.add(prod)
        db.flush()
        orphan_job = ProductionJob(
            production_id=prod.id,
            job_key="upload-missing-row",
            job_type="upload",
            status="queued",
            max_attempts=3,
        )
        db.add(orphan_job)
        db.commit()
        orphan_job_id = orphan_job.id

        ids_mismatch = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            production_deliverable_mismatch=True,
            job_key="upload-mismatch",
        )
        ids_cancelled = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="cancelled",
            job_key="upload-cancelled",
        )
        ids_published = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="published",
            youtube_video_id="ytAlreadyPub1",
            job_key="upload-already-published",
        )

    fake_client = _FakeYouTubeUploadClient()
    summary = GameCutWorker(db_session_factory, settings, youtube_client=fake_client, batch_size=10).run_once()
    assert summary.failed_jobs == 4
    assert len(fake_client.initiate_calls) == 0

    with db_session_factory() as db:
        codes = {
            name: db.execute(
                select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == jid)
            )
            .scalar_one()
            .error_code
            for name, jid in (
                ("orphan", orphan_job_id),
                ("mismatch", ids_mismatch["job_id"]),
                ("cancelled", ids_cancelled["job_id"]),
                ("published", ids_published["job_id"]),
            )
        }
        assert codes == {
            "orphan": "upload_record_missing",
            "mismatch": "upload_deliverable_mismatch",
            "cancelled": "upload_cancelled",
            "published": "upload_already_completed",
        }

    # Unlisted never becomes 'published'
    c_unlisted = _FakeYouTubeUploadClient()
    c_unlisted.video_privacy = "unlisted"
    with db_session_factory() as db:
        ids_unlisted = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            privacy_status="unlisted",
            job_key="upload-unlisted",
        )
    assert GameCutWorker(db_session_factory, settings, youtube_client=c_unlisted).run_once().succeeded_jobs == 1
    with db_session_factory() as db:
        assert db.get(YouTubeUpload, ids_unlisted["upload_id"]).status == "uploaded"
        assert db.get(Deliverable, ids_unlisted["deliverable_id"]).lifecycle == "ready_to_upload"

    # Private + publish_at becomes 'scheduled'
    c_sched = _FakeYouTubeUploadClient()
    c_sched.video_id = "ytScheduled12"
    c_sched.video_privacy = "private"
    with db_session_factory() as db:
        ids_sched = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            privacy_status="private",
            publish_at=future_publish,
            job_key="upload-scheduled",
        )
    assert GameCutWorker(db_session_factory, settings, youtube_client=c_sched).run_once().succeeded_jobs == 1
    with db_session_factory() as db:
        up_s = db.get(YouTubeUpload, ids_sched["upload_id"])
        deliv_s = db.get(Deliverable, ids_sched["deliverable_id"])
        assert up_s.status == "scheduled"
        assert deliv_s.lifecycle == "scheduled"
        assert deliv_s.scheduled_for is not None

    # DB-enforced active upload uniqueness remains intact
    with db_session_factory() as db:
        ids_active = _seed_upload_fixture(
            db,
            source_rel_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            upload_status="queued",
            job_key="upload-active-1",
        )
        dup = YouTubeUpload(
            deliverable_id=ids_active["deliverable_id"],
            youtube_channel_id=ids_active["channel_id"],
            source_file_path="exports/states.mp4",
            source_sha256=sha,
            source_size_bytes=size,
            source_mime_type="video/mp4",
            title="Duplicate active upload",
            description="",
            tags_json=[],
            category_id="20",
            privacy_status="private",
            self_declared_made_for_kids=False,
            status="queued",
            bytes_uploaded=0,
            total_bytes=size,
            progress_pct=0,
            thumbnail_status="none",
            idempotency_key="idem-active-dup",
        )
        db.add(dup)
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()
