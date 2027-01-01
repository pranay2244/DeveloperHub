from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings
from app.db.base import Base
from app.modules.gamecut.models import (
    Production,
    Recording,
    RecordingFingerprintTask,
    StorageVolume,
)
from app.modules.gamecut.services import fingerprint_task_service


def _setup(tmp_path: Path):
    media_root = tmp_path / "media"
    media_root.mkdir()
    db_path = tmp_path / "fp_test.db"
    settings = Settings(
        database_url=f"sqlite:///{db_path}",
        vision_review_media_roots=media_root.as_posix(),
        editing_workspace_dir=(tmp_path / "workspace").as_posix(),
        thumbnails_cache_dir=(tmp_path / "thumbs").as_posix(),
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


def test_fingerprint_task_dedupe_no_fake_production_and_recovery(tmp_path: Path) -> None:
    settings, sf, media_root = _setup(tmp_path)
    src = media_root / "clip.mp4"
    src.write_bytes(b"deterministic-media-payload-0123456789")

    with sf() as db:
        vol = StorageVolume(
            name="Media",
            volume_key="media-vol",
            mount_path=media_root.as_posix(),
            volume_type="local",
            is_online=True,
            is_default=True,
        )
        db.add(vol)
        db.flush()
        rec = Recording(
            storage_volume_id=vol.id,
            filename="clip.mp4",
            relative_path="clip.mp4",
            source_path=src.as_posix(),
            availability="unverified",
            fingerprint_status="pending",
        )
        db.add(rec)
        db.commit()
        rec_id = rec.id

        t1 = fingerprint_task_service.enqueue_fingerprint_task_record(db, rec_id)
        t2 = fingerprint_task_service.enqueue_fingerprint_task_record(db, rec_id)
        assert t1.id == t2.id
        # Strictly zero fake Production records created for fingerprint tasks
        assert db.query(Production).count() == 0

    # Simulate crashed worker holding an expired lease
    past = datetime.now(timezone.utc) - timedelta(minutes=10)
    with sf() as db:
        task = db.get(RecordingFingerprintTask, t1.id)
        assert task is not None
        task.status = "running"
        task.attempt_count = 1
        task.lease_owner = "dead-worker"
        task.lease_expires_at = past
        task.heartbeat_at = past
        task.started_at = past
        db.commit()

    recovered = fingerprint_task_service.recover_stale_fingerprint_tasks(sf, stale_timeout_seconds=60.0)
    assert recovered == [t1.id]

    summary = fingerprint_task_service.run_fingerprint_pass(
        sf,
        settings,
        worker_id="live-worker",
        batch_size=4,
        stale_timeout_seconds=60.0,
    )
    assert summary.completed_tasks == 1

    with sf() as db:
        rec = db.get(Recording, rec_id)
        task = db.get(RecordingFingerprintTask, t1.id)
        assert rec is not None and rec.fingerprint_status == "ready"
        assert rec.sha256 is not None and len(rec.sha256) == 64
        assert task is not None and task.status == "completed"
        assert task.lease_owner is None
        assert db.query(Production).count() == 0


def test_fingerprint_task_handles_missing_source_without_infinite_retry(tmp_path: Path) -> None:
    settings, sf, media_root = _setup(tmp_path)
    missing = media_root / "gone.mp4"

    with sf() as db:
        vol = StorageVolume(
            name="Media",
            volume_key="media-vol",
            mount_path=media_root.as_posix(),
            volume_type="local",
            is_online=True,
            is_default=True,
        )
        db.add(vol)
        db.flush()
        rec = Recording(
            storage_volume_id=vol.id,
            filename="gone.mp4",
            relative_path="gone.mp4",
            source_path=missing.as_posix(),
            availability="unverified",
            fingerprint_status="pending",
        )
        db.add(rec)
        db.commit()
        rec_id = rec.id
        task = fingerprint_task_service.enqueue_fingerprint_task_record(db, rec_id, max_attempts=3)
        task_id = task.id

    summary = fingerprint_task_service.run_fingerprint_pass(sf, settings, worker_id="w1")
    assert summary.failed_tasks == 1

    with sf() as db:
        task = db.get(RecordingFingerprintTask, task_id)
        rec = db.get(Recording, rec_id)
        assert task is not None and task.status == "failed"
        assert rec is not None and rec.fingerprint_status == "failed"
