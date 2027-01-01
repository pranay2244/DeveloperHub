from __future__ import annotations

import hashlib
import json
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import (
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    ProductionJobAttempt,
    Project,
    Recording,
    StorageVolume,
)
from app.modules.gamecut.worker import (
    GameCutWorker,
    HandlerRegistry,
    JobContext,
    JobExecutionResult,
    JobHandlerError,
    build_default_registry,
    claim_next_job,
    recover_stale_jobs,
)
from app.modules.gamecut.worker.cli import main as worker_cli_main
from app.modules.gamecut.worker.handlers import probe as probe_module
from app.modules.gamecut.worker.handlers import thumbnail as thumbnail_module


def _seed_production(
    db: Session,
    *,
    name: str = "Worker Test Production",
) -> tuple[Project, Deliverable, Production]:
    project = Project(name=f"Project {name}", status="active")
    db.add(project)
    db.flush()
    deliverable = Deliverable(
        project_id=project.id,
        title=f"Deliverable {name}",
        deliverable_type="full_video",
        aspect_ratio="16:9",
    )
    db.add(deliverable)
    db.flush()
    production = Production(
        project_id=project.id,
        deliverable_id=deliverable.id,
        run_number=1,
        name=name,
    )
    db.add(production)
    db.commit()
    return project, deliverable, production


def _seed_job(
    db: Session,
    production_id: int,
    *,
    job_key: str,
    job_type: str = "custom",
    status: str = "queued",
    priority: int = 0,
    sort_order: int = 0,
    max_attempts: int = 3,
    payload_json: dict | None = None,
    started_at: datetime | None = None,
) -> ProductionJob:
    job = ProductionJob(
        production_id=production_id,
        job_key=job_key,
        job_type=job_type,
        status=status,
        priority=priority,
        sort_order=sort_order,
        max_attempts=max_attempts,
        payload_json=payload_json,
        started_at=started_at,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


# ---------------------------------------------------------------------------
# Registry, dispatch, claiming, concurrency, retries & stale recovery
# ---------------------------------------------------------------------------


def test_default_registry_exposes_supported_handlers() -> None:
    registry = build_default_registry()
    assert registry.supported_types() == ("plan", "probe", "render", "thumbnail", "upload")
    assert registry.get("plan") is not None
    assert registry.get("probe") is not None
    assert registry.get("render") is not None
    assert registry.get("thumbnail") is not None
    assert registry.get("upload") is not None
    assert registry.get("transcribe") is None


def test_claim_respects_priority_and_sort_order(
    db_session_factory: sessionmaker[Session],
) -> None:
    with db_session_factory() as db:
        _, _, prod = _seed_production(db)
        low = _seed_job(db, prod.id, job_key="low", priority=1, sort_order=0)
        high_later = _seed_job(db, prod.id, job_key="high-later", priority=10, sort_order=2)
        high_first = _seed_job(db, prod.id, job_key="high-first", priority=10, sort_order=1)

    first = claim_next_job(db_session_factory, worker_id="w1")
    second = claim_next_job(db_session_factory, worker_id="w1")
    third = claim_next_job(db_session_factory, worker_id="w1")
    empty = claim_next_job(db_session_factory, worker_id="w1")

    assert first is not None and first[0] == high_first.id
    assert second is not None and second[0] == high_later.id
    assert third is not None and third[0] == low.id
    assert empty is None


def test_concurrent_workers_claim_each_job_once(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> None:
    job_count = 6
    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="Concurrent Prod")
        job_ids = [
            _seed_job(db, prod.id, job_key=f"job-{idx}", job_type="custom", max_attempts=2).id
            for idx in range(job_count)
        ]

    executed_lock = threading.Lock()
    executed_ids: list[int] = []

    def _custom_handler(ctx: JobContext) -> JobExecutionResult:
        with executed_lock:
            executed_ids.append(ctx.job.id)
        return JobExecutionResult(
            result_json={"handled_by": ctx.worker_id, "job_id": ctx.job.id},
            metrics_json={"duration_ms": 5},
        )

    registry = HandlerRegistry()
    registry.register("custom", _custom_handler)

    def _run_worker(worker_num: int) -> int:
        worker = GameCutWorker(
            db_session_factory,
            test_settings,
            registry=registry,
            worker_id=f"worker-{worker_num}",
            batch_size=3,
        )
        total_succeeded = 0
        for _ in range(5):
            summary = worker.run_once()
            total_succeeded += summary.succeeded_jobs
            if summary.claimed_jobs == 0:
                break
        return total_succeeded

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(_run_worker, range(4)))

    assert sum(results) == job_count
    assert sorted(executed_ids) == sorted(job_ids)
    assert len(executed_ids) == len(set(executed_ids))

    with db_session_factory() as db:
        for job_id in job_ids:
            job = db.get(ProductionJob, job_id)
            assert job is not None and job.status == "succeeded"
            assert job.progress_pct == 100
            attempts = list(
                db.execute(
                    select(ProductionJobAttempt).where(
                        ProductionJobAttempt.production_job_id == job_id
                    )
                )
                .scalars()
                .all()
            )
            assert len(attempts) == 1
            assert attempts[0].status == "succeeded"
            assert attempts[0].attempt_number == 1


def test_retries_preserve_attempt_history_and_respect_max_attempts(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> None:
    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="Retry Prod")
        flaky = _seed_job(db, prod.id, job_key="flaky", job_type="custom", max_attempts=2)
        doomed = _seed_job(db, prod.id, job_key="doomed", job_type="custom", max_attempts=2)
        unsupported = _seed_job(db, prod.id, job_key="render-unsupported", job_type="render", max_attempts=3)

    calls: dict[str, int] = {"flaky": 0, "doomed": 0}

    def _custom_handler(ctx: JobContext) -> JobExecutionResult:
        if ctx.job.job_key == "flaky":
            calls["flaky"] += 1
            if calls["flaky"] == 1:
                raise JobHandlerError("transient_io", "Temporary read error", retryable=True)
            return JobExecutionResult(result_json={"recovered": True})
        calls["doomed"] += 1
        raise RuntimeError("Persistent crash")

    registry = HandlerRegistry()
    registry.register("custom", _custom_handler)

    worker = GameCutWorker(
        db_session_factory,
        test_settings,
        registry=registry,
        worker_id="retry-worker",
        batch_size=10,
    )

    first_pass = worker.run_once()
    assert first_pass.claimed_jobs == 3
    assert first_pass.retried_jobs == 2
    assert first_pass.failed_jobs == 1

    second_pass = worker.run_once()
    assert second_pass.claimed_jobs == 2
    assert second_pass.succeeded_jobs == 1
    assert second_pass.failed_jobs == 1

    with db_session_factory() as db:
        flaky_row = db.get(ProductionJob, flaky.id)
        assert flaky_row.status == "succeeded"
        flaky_attempts = list(
            db.execute(
                select(ProductionJobAttempt)
                .where(ProductionJobAttempt.production_job_id == flaky.id)
                .order_by(ProductionJobAttempt.attempt_number.asc())
            )
            .scalars()
            .all()
        )
        assert [(a.attempt_number, a.status, a.error_code) for a in flaky_attempts] == [
            (1, "failed", "transient_io"),
            (2, "succeeded", None),
        ]

        doomed_row = db.get(ProductionJob, doomed.id)
        assert doomed_row.status == "failed"
        doomed_attempts = list(
            db.execute(
                select(ProductionJobAttempt)
                .where(ProductionJobAttempt.production_job_id == doomed.id)
                .order_by(ProductionJobAttempt.attempt_number.asc())
            )
            .scalars()
            .all()
        )
        assert [(a.attempt_number, a.status, a.error_code) for a in doomed_attempts] == [
            (1, "failed", "unhandled_error"),
            (2, "failed", "unhandled_error"),
        ]

        unsupported_row = db.get(ProductionJob, unsupported.id)
        assert unsupported_row.status == "failed"
        unsupported_attempts = list(
            db.execute(
                select(ProductionJobAttempt).where(
                    ProductionJobAttempt.production_job_id == unsupported.id
                )
            )
            .scalars()
            .all()
        )
        assert len(unsupported_attempts) == 1
        assert unsupported_attempts[0].error_code == "unsupported_job_type"


def test_run_once_does_not_reclaim_retried_job_in_same_pass(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> None:
    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="No Starve Prod")
        high_retry = _seed_job(
            db, prod.id, job_key="high-retry", job_type="custom", priority=10, max_attempts=3
        )
        low_ok = _seed_job(
            db, prod.id, job_key="low-ok", job_type="custom", priority=1, max_attempts=1
        )

    def _handler(ctx: JobContext) -> JobExecutionResult:
        if ctx.job.job_key == "high-retry":
            raise JobHandlerError("transient_error", "Retry later", retryable=True)
        return JobExecutionResult(result_json={"ok": True})

    registry = HandlerRegistry()
    registry.register("custom", _handler)
    worker = GameCutWorker(
        db_session_factory,
        test_settings,
        registry=registry,
        worker_id="no-starve-worker",
        batch_size=5,
    )

    first = worker.run_once()
    assert first.claimed_jobs == 2
    assert first.retried_jobs == 1
    assert first.succeeded_jobs == 1
    assert first.failed_jobs == 0

    with db_session_factory() as db:
        assert db.get(ProductionJob, high_retry.id).status == "queued"
        assert db.get(ProductionJob, low_ok.id).status == "succeeded"
        attempts = list(
            db.execute(
                select(ProductionJobAttempt).where(
                    ProductionJobAttempt.production_job_id == high_retry.id
                )
            )
            .scalars()
            .all()
        )
        assert len(attempts) == 1
        assert attempts[0].attempt_number == 1


def test_stale_job_recovery_requeues_or_exhausts_jobs(
    db_session_factory: sessionmaker[Session],
) -> None:
    now = datetime(2027, 1, 1, 12, 0, tzinfo=timezone.utc)
    stale_time = now - timedelta(minutes=15)
    fresh_time = now - timedelta(seconds=30)

    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="Stale Prod")
        requeue_job = _seed_job(
            db, prod.id, job_key="stale-requeue", status="running", max_attempts=2, started_at=stale_time
        )
        exhaust_job = _seed_job(
            db, prod.id, job_key="stale-exhaust", status="running", max_attempts=1, started_at=stale_time
        )
        fresh_job = _seed_job(
            db, prod.id, job_key="fresh-running", status="running", max_attempts=2, started_at=fresh_time
        )
        db.add_all(
            [
                ProductionJobAttempt(
                    production_job_id=requeue_job.id,
                    attempt_number=1,
                    status="running",
                    worker_id="crashed-worker",
                    started_at=stale_time,
                ),
                ProductionJobAttempt(
                    production_job_id=exhaust_job.id,
                    attempt_number=1,
                    status="running",
                    worker_id="crashed-worker",
                    started_at=stale_time,
                ),
                ProductionJobAttempt(
                    production_job_id=fresh_job.id,
                    attempt_number=1,
                    status="running",
                    worker_id="healthy-worker",
                    started_at=fresh_time,
                ),
            ]
        )
        db.commit()

    recovered = recover_stale_jobs(
        db_session_factory,
        stale_timeout_seconds=300.0,
        now=now,
    )
    assert set(recovered) == {requeue_job.id, exhaust_job.id}

    with db_session_factory() as db:
        rj = db.get(ProductionJob, requeue_job.id)
        assert rj.status == "queued"
        ej = db.get(ProductionJob, exhaust_job.id)
        assert ej.status == "failed"
        fj = db.get(ProductionJob, fresh_job.id)
        assert fj.status == "running"

        ra = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == requeue_job.id)
        ).scalar_one()
        assert ra.status == "timed_out"
        assert ra.error_code == "worker_stale_timeout"
        assert ra.duration_ms is not None and ra.duration_ms >= 900_000


def test_graceful_shutdown_and_cli_once_mode(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> None:
    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="Shutdown Prod")
        _seed_job(db, prod.id, job_key="j1", job_type="custom")
        _seed_job(db, prod.id, job_key="j2", job_type="custom")

    handled: list[str] = []
    registry = HandlerRegistry()

    def _stop_after_first(ctx: JobContext) -> JobExecutionResult:
        handled.append(ctx.job.job_key)
        worker.request_stop()
        return JobExecutionResult(result_json={"ok": True})

    registry.register("custom", _stop_after_first)
    worker = GameCutWorker(
        db_session_factory,
        test_settings,
        registry=registry,
        worker_id="shutdown-worker",
        batch_size=5,
    )
    summary = worker.run_forever(max_iterations=3)
    assert summary.claimed_jobs == 1
    assert handled == ["j1"]

    # CLI --once mode completes cleanly against empty/queued DB without FastAPI.
    assert worker_cli_main(["--once", "--worker-id", "cli-test"], settings=test_settings) == 0


# ---------------------------------------------------------------------------
# probe & thumbnail handlers (mocked subprocess execution)
# ---------------------------------------------------------------------------


def test_probe_handler_success_errors_and_path_safety(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
    test_media_root: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    media_file = test_media_root / "clips" / "boss.mkv"
    media_file.parent.mkdir(parents=True, exist_ok=True)
    media_file.write_bytes(b"fake-mkv-payload")

    with db_session_factory() as db:
        _, _, prod = _seed_production(db, name="Probe Prod")
        vol = StorageVolume(
            name="Media Root",
            volume_key="media-root",
            mount_path=test_media_root.as_posix(),
            volume_type="local",
            is_online=True,
        )
        db.add(vol)
        db.flush()
        rec = Recording(
            storage_volume_id=vol.id,
            filename="boss.mkv",
            relative_path="clips/boss.mkv",
        )
        db.add(rec)
        db.commit()
        good_job = _seed_job(
            db,
            prod.id,
            job_key="probe-good",
            job_type="probe",
            payload_json={"recording_id": rec.id, "timeout_seconds": 15},
        )
        bad_path_job = _seed_job(
            db,
            prod.id,
            job_key="probe-traversal",
            job_type="probe",
            payload_json={"relative_path": "../secret.mkv"},
        )
        timeout_job = _seed_job(
            db,
            prod.id,
            job_key="probe-timeout",
            job_type="probe",
            max_attempts=2,
            payload_json={"recording_id": rec.id},
        )
        fail_job = _seed_job(
            db,
            prod.id,
            job_key="probe-fail",
            job_type="probe",
            payload_json={"recording_id": rec.id},
        )

    probe_json = {
        "format": {"format_name": "matroska,webm", "duration": "123.45", "bit_rate": "5000000"},
        "streams": [
            {
                "codec_type": "video",
                "codec_name": "hevc",
                "profile": "Main 10",
                "width": 3840,
                "height": 2160,
                "avg_frame_rate": "60/1",
                "color_transfer": "smpte2084",
                "nb_frames": "7407",
            },
            {"codec_type": "audio", "codec_name": "aac", "sample_rate": "48000", "channels": 2},
        ],
    }
    captured_calls: list[tuple[list[str], dict[str, object]]] = []

    def _fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        captured_calls.append((cmd, kwargs))
        assert kwargs.get("shell") is False
        assert isinstance(cmd, list)
        if len(captured_calls) == 1:
            return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(probe_json), stderr="")
        if len(captured_calls) == 2:
            raise subprocess.TimeoutExpired(cmd, timeout=120)
        return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="Invalid data found")

    monkeypatch.setattr(probe_module.shutil, "which", lambda name: "/usr/bin/ffprobe" if name == "ffprobe" else None)
    monkeypatch.setattr(probe_module.subprocess, "run", _fake_run)

    worker = GameCutWorker(db_session_factory, test_settings, worker_id="probe-worker", batch_size=10)
    summary = worker.run_once()
    assert summary.succeeded_jobs == 1
    assert summary.retried_jobs == 1
    assert summary.failed_jobs == 2

    with db_session_factory() as db:
        gj = db.get(ProductionJob, good_job.id)
        assert gj.status == "succeeded"
        assert gj.result_json["duration_seconds"] == pytest.approx(123.45)
        assert gj.result_json["metadata"]["video_codec"] == "hevc"
        assert gj.result_json["metadata"]["is_hdr"] is True
        assert gj.result_json["metadata"]["hdr_format"] == "HDR10"

        bj = db.get(ProductionJob, bad_path_job.id)
        assert bj.status == "failed"

        tj = db.get(ProductionJob, timeout_job.id)
        assert tj.status == "queued"
        ta = db.execute(
            select(ProductionJobAttempt).where(ProductionJobAttempt.production_job_id == timeout_job.id)
        ).scalar_one()
        assert ta.status == "timed_out"
        assert ta.error_code == "ffprobe_timeout"

        fj = db.get(ProductionJob, fail_job.id)
        assert fj.status == "failed"
        assert "Invalid data found" in (fj.last_error or "")


def test_thumbnail_handler_generates_registers_asset_and_prevents_overwrite(
    db_session_factory: sessionmaker[Session],
    test_settings: Settings,
    test_media_root: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    video_file = test_media_root / "raw" / "match.mp4"
    video_file.parent.mkdir(parents=True, exist_ok=True)
    video_file.write_bytes(b"fake-mp4-video")

    existing_untracked = test_media_root / "thumbs" / "existing.jpg"
    existing_untracked.parent.mkdir(parents=True, exist_ok=True)
    existing_untracked.write_bytes(b"do-not-clobber")

    thumb_bytes = b"\xff\xd8\xff\xe0fake-jpeg-data"
    expected_sha = hashlib.sha256(thumb_bytes).hexdigest()

    with db_session_factory() as db:
        project, deliverable, prod = _seed_production(db, name="Thumb Prod")
        create_job = _seed_job(
            db,
            prod.id,
            job_key="thumb-main",
            job_type="thumbnail",
            payload_json={
                "relative_path": "raw/match.mp4",
                "output_path": "thumbs/main.jpg",
                "timestamp_seconds": 12.5,
                "width": 1280,
                "height": 720,
                "quality": 3,
                "is_primary": True,
            },
        )
        no_clobber_job = _seed_job(
            db,
            prod.id,
            job_key="thumb-existing",
            job_type="thumbnail",
            payload_json={
                "relative_path": "raw/match.mp4",
                "output_path": "thumbs/existing.jpg",
            },
        )
        traversal_job = _seed_job(
            db,
            prod.id,
            job_key="thumb-bad-path",
            job_type="thumbnail",
            payload_json={
                "relative_path": "raw/match.mp4",
                "output_path": "../escape.jpg",
            },
        )
        bad_ext_job = _seed_job(
            db,
            prod.id,
            job_key="thumb-bad-ext",
            job_type="thumbnail",
            payload_json={
                "relative_path": "raw/match.mp4",
                "output_path": "thumbs/bad.exe",
            },
        )

    ffmpeg_calls: list[list[str]] = []

    def _fake_ffmpeg(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        assert kwargs.get("shell") is False
        assert isinstance(cmd, list)
        ffmpeg_calls.append(cmd)
        out_path = Path(cmd[-1])
        out_path.write_bytes(thumb_bytes)
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    monkeypatch.setattr(thumbnail_module.shutil, "which", lambda name: "/usr/bin/ffmpeg" if name == "ffmpeg" else None)
    monkeypatch.setattr(thumbnail_module.subprocess, "run", _fake_ffmpeg)

    worker = GameCutWorker(db_session_factory, test_settings, worker_id="thumb-worker", batch_size=10)
    summary = worker.run_once()
    assert summary.succeeded_jobs == 1
    assert summary.failed_jobs == 3
    assert len(ffmpeg_calls) == 1
    assert existing_untracked.read_bytes() == b"do-not-clobber"

    with db_session_factory() as db:
        cj = db.get(ProductionJob, create_job.id)
        assert cj.status == "succeeded"
        asset_id = cj.result_json["channel_asset_id"]
        assert cj.result_json["sha256"] == expected_sha
        asset = db.get(ChannelAsset, asset_id)
        assert asset is not None
        assert asset.project_id == project.id
        assert asset.deliverable_id == deliverable.id
        assert asset.production_id == prod.id
        assert asset.asset_type == "thumbnail"
        assert asset.source == "generated"
        assert asset.sha256 == expected_sha
        assert asset.file_size_bytes == len(thumb_bytes)
        assert asset.is_primary is True

        assert db.get(ProductionJob, no_clobber_job.id).status == "failed"
        assert db.get(ProductionJob, traversal_job.id).status == "failed"
        assert db.get(ProductionJob, bad_ext_job.id).status == "failed"

        # Idempotent replay on same output_path + existing ChannelAsset skips FFmpeg & duplicates.
        replay_job = _seed_job(
            db,
            prod.id,
            job_key="thumb-main-replay",
            job_type="thumbnail",
            payload_json={
                "relative_path": "raw/match.mp4",
                "output_path": "thumbs/main.jpg",
            },
        )

    replay_summary = worker.run_once()
    assert replay_summary.succeeded_jobs == 1
    assert len(ffmpeg_calls) == 1

    with db_session_factory() as db:
        rj = db.get(ProductionJob, replay_job.id)
        assert rj.result_json["already_existed"] is True
        assert rj.result_json["channel_asset_id"] == asset_id
        assert db.execute(select(func.count()).select_from(ChannelAsset)).scalar_one() == 1
