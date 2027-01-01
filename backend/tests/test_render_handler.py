from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.modules.gamecut.models import (
    AnalysisPlan,
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    Project,
    Recording,
    StorageVolume,
    VisionReview,
    VisionReviewProposedEdit,
    VisionReviewRecording,
)
from app.modules.gamecut.worker.handlers.render import (
    _probe_local_file,
    render_handler,
)
from app.modules.gamecut.worker.registry import JobHandlerError, build_default_registry
from app.modules.gamecut.worker.runner import GameCutWorker

pytestmark = pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg/ffprobe required for real video rendering tests",
)


def _generate_clip(path: Path, *, duration: float = 3.0, size: str = "640x360", with_audio: bool = True, color: str = "blue") -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s={size}:r=30:d={duration}",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"])
    cmd.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast"])
    if with_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "96k"])
    cmd.append(str(path))
    subprocess.run(cmd, check=True)


def _make_env(tmp_path: Path):
    media_root = tmp_path / "media"
    media_root.mkdir()
    workspace_dir = tmp_path / "workspace"
    workspace_dir.mkdir()
    thumbs_dir = tmp_path / "thumbs"
    thumbs_dir.mkdir()
    db_path = tmp_path / "render_test.db"

    settings = Settings(
        database_url=f"sqlite:///{db_path}",
        vision_review_media_roots=media_root.as_posix(),
        editing_workspace_dir=workspace_dir.as_posix(),
        thumbnails_cache_dir=thumbs_dir.as_posix(),
    )
    engine = create_engine(settings.database_url, future=True)

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    return settings, sf, media_root


def test_real_ffmpeg_render_trims_orders_and_registers_channel_asset(tmp_path: Path) -> None:
    settings, sf, media_root = _make_env(tmp_path)
    clip_a = media_root / "clip_a.mp4"
    clip_b = media_root / "clip_b.mp4"
    _generate_clip(clip_a, duration=3.0, with_audio=True, color="red")
    _generate_clip(clip_b, duration=3.0, with_audio=False, color="green")

    with sf() as db:
        vol = StorageVolume(
            name="Test Media",
            volume_key="test-media",
            mount_path=media_root.as_posix(),
            volume_type="local",
            is_online=True,
            is_default=True,
        )
        db.add(vol)
        db.flush()

        rec_a = Recording(
            storage_volume_id=vol.id,
            filename="clip_a.mp4",
            relative_path="clip_a.mp4",
            source_path=clip_a.as_posix(),
            file_extension=".mp4",
            availability="available",
            fingerprint_status="ready",
        )
        rec_b = Recording(
            storage_volume_id=vol.id,
            filename="clip_b.mp4",
            relative_path="clip_b.mp4",
            source_path=clip_b.as_posix(),
            file_extension=".mp4",
            availability="available",
            fingerprint_status="ready",
        )
        proj = Project(name="Render Test Project", status="active")
        db.add_all([rec_a, rec_b, proj])
        db.flush()

        deliv = Deliverable(
            project_id=proj.id,
            title="Highlight Cut",
            deliverable_type="full_video",
            lifecycle="in_review",
            aspect_ratio="16:9",
        )
        db.add(deliv)
        db.flush()

        review = VisionReview(
            name="Approved Cut",
            lifecycle_status="approved",
            render_status="not_started",
            deliverable_id=deliv.id,
        )
        db.add(review)
        db.flush()
        db.add_all(
            [
                VisionReviewRecording(review_id=review.id, recording_id=rec_a.id, sort_order=0),
                VisionReviewRecording(review_id=review.id, recording_id=rec_b.id, sort_order=1),
                VisionReviewProposedEdit(
                    review_id=review.id,
                    recording_id=rec_b.id,
                    action="highlight",
                    title="Intro from B",
                    start_seconds=0.5,
                    end_seconds=1.5,
                    sort_order=0,
                    approval_status="approved",
                ),
                VisionReviewProposedEdit(
                    review_id=review.id,
                    recording_id=rec_a.id,
                    action="keep",
                    title="Action from A",
                    start_seconds=1.0,
                    end_seconds=2.5,
                    sort_order=1,
                    approval_status="approved",
                ),
            ]
        )

        prod = Production(
            project_id=proj.id,
            deliverable_id=deliv.id,
            name="Final Render",
            status="queued",
        )
        db.add(prod)
        db.flush()

        job = ProductionJob(
            production_id=prod.id,
            job_key="render-test-1",
            job_type="render",
            status="queued",
            payload_json={
                "vision_review_id": review.id,
                "profile": "youtube_1080p_h264",
                "profile_overrides": {"width": 640, "height": 360, "fps": 30, "preset": "ultrafast"},
            },
        )
        db.add(job)
        db.commit()
        prod_id = prod.id
        deliv_id = deliv.id
        review_id = review.id

    worker = GameCutWorker(sf, settings, registry=build_default_registry(), worker_id="test-worker")
    summary = worker.run_once()
    assert summary.succeeded_jobs == 1

    with sf() as db:
        prod = db.get(Production, prod_id)
        deliv = db.get(Deliverable, deliv_id)
        review = db.get(VisionReview, review_id)
        assets = list(db.query(ChannelAsset).filter_by(production_id=prod_id).all())
        assert prod is not None and prod.status == "completed" and prod.progress_pct == 100
        assert deliv is not None and deliv.lifecycle == "rendered"
        assert deliv.review_done is False  # Never auto-approves publishing
        assert review is not None and review.render_status == "completed"
        assert len(assets) == 1
        asset = assets[0]
        assert asset.status == "ready"
        assert asset.source == "generated"
        assert asset.metadata_json is not None and asset.metadata_json["is_hdr"] is False
        assert asset.metadata_json["auto_published"] is False

        out_file = media_root / asset.file_path
        assert out_file.exists() and out_file.stat().st_size > 0
        dur, meta = _probe_local_file(shutil.which("ffprobe"), out_file)  # type: ignore[arg-type]
        assert 2.2 <= dur <= 2.9
        assert meta["width"] == 640 and meta["height"] == 360
        assert meta["audio_track_count"] >= 1


def test_render_rejects_unapproved_analysis_plan(tmp_path: Path) -> None:
    settings, sf, media_root = _make_env(tmp_path)
    clip = media_root / "src.mp4"
    _generate_clip(clip, duration=2.0)

    with sf() as db:
        vol = StorageVolume(
            name="Media",
            volume_key="media-vol",
            mount_path=media_root.as_posix(),
            volume_type="local",
            is_online=True,
        )
        db.add(vol)
        db.flush()
        rec = Recording(
            storage_volume_id=vol.id,
            filename="src.mp4",
            relative_path="src.mp4",
            source_path=clip.as_posix(),
            availability="available",
        )
        proj = Project(name="Draft Plan Project", status="active")
        db.add_all([rec, proj])
        db.flush()
        plan = AnalysisPlan(
            recording_id=rec.id,
            project_id=proj.id,
            version=1,
            title="Draft Plan",
            status="draft",
            plan_json={"proposed_edits": [{"action": "keep", "title": "Seg", "start_seconds": 0, "end_seconds": 1}]},
        )
        prod = Production(project_id=proj.id, analysis_plan_id=None, name="Unapproved Run", status="queued")
        db.add_all([plan, prod])
        db.flush()
        job = ProductionJob(
            production_id=prod.id,
            job_key="render-draft-reject",
            job_type="render",
            status="queued",
            max_attempts=2,
            payload_json={"analysis_plan_id": plan.id, "profile": "youtube_1080p_h264"},
        )
        db.add(job)
        db.commit()
        job_id = job.id

    worker = GameCutWorker(sf, settings, registry=build_default_registry(), worker_id="test-worker")
    summary = worker.run_once()
    assert summary.failed_jobs == 1
    assert summary.succeeded_jobs == 0

    with sf() as db:
        job = db.get(ProductionJob, job_id)
        assert job is not None and job.status == "failed"
        assert "approved" in (job.last_error or "").lower()
