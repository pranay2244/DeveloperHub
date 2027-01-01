from __future__ import annotations

import logging
import random
import threading
import time
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import (
    FINGERPRINT_TASK_ACTIVE_STATUSES,
    Recording,
    RecordingFingerprintTask,
)
from app.modules.gamecut.services import catalog_service, ingest_service, source_reference_service
from app.modules.gamecut.services.exceptions import GameCutServiceError, NotFoundError, VolumeUnavailableError

logger = logging.getLogger(__name__)

_SQLITE_LOCK_RETRY_ATTEMPTS = 5
_DEFAULT_LEASE_SECONDS = 120.0
_DEFAULT_MAX_ATTEMPTS = 3
_RETRY_BACKOFF_BASE_SECONDS = 5.0


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _is_sqlite_lock_error(exc: OperationalError) -> bool:
    msg = str(exc).lower()
    return "locked" in msg or "busy" in msg


@dataclass(frozen=True)
class FingerprintPassSummary:
    recovered_tasks: int = 0
    claimed_tasks: int = 0
    completed_tasks: int = 0
    retried_tasks: int = 0
    failed_tasks: int = 0


def enqueue_fingerprint_task_record(
    db: Session,
    recording_id: int,
    *,
    priority: int = 0,
    max_attempts: int = _DEFAULT_MAX_ATTEMPTS,
    force_requeue: bool = False,
    now: datetime | None = None,
) -> RecordingFingerprintTask:
    """Persist a durable, deduplicated recording fingerprint task.

    Never creates Production rows. Enforces at most one active ('queued'|'running')
    task per recording via the partial unique index and application lookup.
    """
    recording = catalog_service.get_recording(db, recording_id)
    current_time = _as_utc(now) or _utcnow()

    existing = db.execute(
        select(RecordingFingerprintTask).where(
            RecordingFingerprintTask.recording_id == recording_id,
            RecordingFingerprintTask.status.in_(FINGERPRINT_TASK_ACTIVE_STATUSES),
        )
    ).scalar_one_or_none()
    if existing is not None:
        if force_requeue and existing.status == "queued":
            existing.priority = max(existing.priority, int(priority))
            existing.available_at = current_time
            existing.updated_at = current_time
            db.commit()
            db.refresh(existing)
        return existing

    task = RecordingFingerprintTask(
        recording_id=recording_id,
        status="queued",
        priority=int(priority),
        attempt_count=0,
        max_attempts=max(1, int(max_attempts)),
        progress_pct=0,
        available_at=current_time,
        source_path_snapshot=recording.source_path,
    )
    if recording.fingerprint_status not in {"ready", "in_progress"} or force_requeue:
        recording.fingerprint_status = "pending"
        recording.fingerprint_progress_pct = 0 if force_requeue else recording.fingerprint_progress_pct
        recording.fingerprint_error = None

    db.add(task)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing_after_race = db.execute(
            select(RecordingFingerprintTask).where(
                RecordingFingerprintTask.recording_id == recording_id,
                RecordingFingerprintTask.status.in_(FINGERPRINT_TASK_ACTIVE_STATUSES),
            )
        ).scalar_one_or_none()
        if existing_after_race is not None:
            return existing_after_race
        raise
    db.refresh(task)
    return task


def get_active_fingerprint_task(
    db: Session,
    recording_id: int,
) -> RecordingFingerprintTask | None:
    return db.execute(
        select(RecordingFingerprintTask).where(
            RecordingFingerprintTask.recording_id == recording_id,
            RecordingFingerprintTask.status.in_(FINGERPRINT_TASK_ACTIVE_STATUSES),
        )
    ).scalar_one_or_none()


def recover_stale_fingerprint_tasks(
    session_factory: sessionmaker[Session],
    *,
    stale_timeout_seconds: float,
    now: datetime | None = None,
) -> list[int]:
    """Recover running fingerprint tasks whose lease expired or heartbeat went stale."""
    current_time = _as_utc(now) or _utcnow()
    heartbeat_cutoff = current_time - timedelta(seconds=max(1.0, float(stale_timeout_seconds)))
    recovered_ids: list[int] = []

    with session_factory() as db:
        candidate_ids = list(
            db.execute(
                select(RecordingFingerprintTask.id)
                .where(RecordingFingerprintTask.status == "running")
                .order_by(RecordingFingerprintTask.started_at.asc(), RecordingFingerprintTask.id.asc())
            )
            .scalars()
            .all()
        )

    for task_id in candidate_ids:
        with session_factory() as db:
            task = db.get(RecordingFingerprintTask, task_id)
            if task is None or task.status != "running":
                continue

            lease_exp = _as_utc(task.lease_expires_at)
            hb = _as_utc(task.heartbeat_at) or _as_utc(task.started_at)
            lease_expired = lease_exp is not None and lease_exp <= current_time
            hb_stale = hb is not None and hb <= heartbeat_cutoff
            if not (lease_expired or hb_stale):
                continue

            reason = (
                f"Recovered stale fingerprint task after lease/heartbeat expiry "
                f"(timeout {stale_timeout_seconds:.1f}s)."
            )
            has_retries_left = task.attempt_count < task.max_attempts
            new_status = "queued" if has_retries_left else "failed"
            values: dict[str, object] = {
                "status": new_status,
                "lease_owner": None,
                "lease_expires_at": None,
                "last_error_code": "worker_stale_timeout",
                "last_error": reason if has_retries_left else f"{reason} Exhausted max_attempts ({task.max_attempts}).",
                "updated_at": current_time,
            }
            if has_retries_left:
                values["available_at"] = current_time
                values["started_at"] = None
                values["completed_at"] = None
                values["progress_pct"] = 0
            else:
                values["completed_at"] = current_time

            try:
                res = db.execute(
                    update(RecordingFingerprintTask)
                    .where(
                        RecordingFingerprintTask.id == task_id,
                        RecordingFingerprintTask.status == "running",
                    )
                    .values(**values)
                )
                if res.rowcount != 1:
                    db.rollback()
                    continue

                recording = db.get(Recording, task.recording_id)
                if recording is not None and not recording.is_deleted:
                    if has_retries_left:
                        if recording.fingerprint_status != "ready":
                            recording.fingerprint_status = "pending"
                            recording.fingerprint_progress_pct = 0
                            recording.fingerprint_error = reason
                    else:
                        if recording.fingerprint_status != "ready":
                            recording.fingerprint_status = "failed"
                            recording.fingerprint_error = str(values["last_error"])

                db.commit()
                recovered_ids.append(task_id)
                logger.warning(
                    "Recovered stale fingerprint task_id=%s recording_id=%s new_status=%s attempts=%s/%s",
                    task_id,
                    task.recording_id,
                    new_status,
                    task.attempt_count,
                    task.max_attempts,
                )
            except OperationalError as exc:
                db.rollback()
                if not _is_sqlite_lock_error(exc):
                    raise
    return recovered_ids


def claim_next_fingerprint_task(
    session_factory: sessionmaker[Session],
    *,
    worker_id: str,
    lease_seconds: float = _DEFAULT_LEASE_SECONDS,
    exclude_task_ids: Collection[int] | None = None,
    now: datetime | None = None,
) -> int | None:
    """Atomically claim one due queued fingerprint task with a bounded lease."""
    excluded = tuple(exclude_task_ids) if exclude_task_ids else ()
    lease_duration = timedelta(seconds=max(10.0, float(lease_seconds)))

    for retry_idx in range(_SQLITE_LOCK_RETRY_ATTEMPTS):
        current_time = _as_utc(now) or _utcnow()
        lease_expires = current_time + lease_duration
        with session_factory() as db:
            dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
            try:
                stmt = select(RecordingFingerprintTask.id).where(
                    RecordingFingerprintTask.status == "queued",
                    (
                        RecordingFingerprintTask.available_at.is_(None)
                        | (RecordingFingerprintTask.available_at <= current_time)
                    ),
                )
                if excluded:
                    stmt = stmt.where(RecordingFingerprintTask.id.not_in(excluded))
                stmt = stmt.order_by(
                    RecordingFingerprintTask.priority.desc(),
                    RecordingFingerprintTask.id.asc(),
                ).limit(10)
                if dialect_name == "postgresql":
                    stmt = stmt.with_for_update(skip_locked=True)

                candidate_ids = list(db.execute(stmt).scalars().all())
                if not candidate_ids:
                    return None

                for task_id in candidate_ids:
                    task = db.get(RecordingFingerprintTask, task_id)
                    if task is None or task.status != "queued":
                        continue
                    next_attempt = int(task.attempt_count or 0) + 1
                    if next_attempt > int(task.max_attempts or _DEFAULT_MAX_ATTEMPTS):
                        task.status = "failed"
                        task.completed_at = current_time
                        task.last_error_code = "max_attempts_exhausted"
                        task.last_error = f"Exceeded max_attempts ({task.max_attempts})."
                        rec = db.get(Recording, task.recording_id)
                        if rec is not None and rec.fingerprint_status != "ready":
                            rec.fingerprint_status = "failed"
                            rec.fingerprint_error = task.last_error
                        db.commit()
                        continue

                    res = db.execute(
                        update(RecordingFingerprintTask)
                        .where(
                            RecordingFingerprintTask.id == task_id,
                            RecordingFingerprintTask.status == "queued",
                        )
                        .values(
                            status="running",
                            attempt_count=next_attempt,
                            lease_owner=worker_id,
                            lease_expires_at=lease_expires,
                            heartbeat_at=current_time,
                            started_at=current_time,
                            progress_pct=0,
                            updated_at=current_time,
                        )
                    )
                    if res.rowcount != 1:
                        continue

                    rec = db.get(Recording, task.recording_id)
                    if rec is not None and not rec.is_deleted and rec.fingerprint_status != "ready":
                        rec.fingerprint_status = "in_progress"
                        rec.fingerprint_progress_pct = 0
                        rec.fingerprint_error = None
                    db.commit()
                    return task_id

                db.rollback()
                return None
            except OperationalError as exc:
                db.rollback()
                if _is_sqlite_lock_error(exc) and retry_idx + 1 < _SQLITE_LOCK_RETRY_ATTEMPTS:
                    time.sleep(0.02 * (retry_idx + 1) + random.uniform(0.0, 0.03))
                    continue
                raise
    return None


def record_fingerprint_heartbeat(
    session_factory: sessionmaker[Session],
    *,
    task_id: int,
    worker_id: str,
    lease_seconds: float = _DEFAULT_LEASE_SECONDS,
    progress_pct: int | None = None,
    now: datetime | None = None,
) -> None:
    current_time = _as_utc(now) or _utcnow()
    lease_expires = current_time + timedelta(seconds=max(10.0, float(lease_seconds)))
    values: dict[str, object] = {
        "heartbeat_at": current_time,
        "lease_expires_at": lease_expires,
        "updated_at": current_time,
    }
    if progress_pct is not None:
        values["progress_pct"] = max(0, min(100, int(progress_pct)))
    with session_factory() as db:
        db.execute(
            update(RecordingFingerprintTask)
            .where(
                RecordingFingerprintTask.id == task_id,
                RecordingFingerprintTask.status == "running",
                RecordingFingerprintTask.lease_owner == worker_id,
            )
            .values(**values)
        )
        db.commit()


def _classify_fingerprint_error(recording: Recording) -> tuple[str, bool]:
    """Classify recording fingerprint failure as (error_code, retryable)."""
    msg = (recording.fingerprint_error or "").lower()
    if recording.availability == "missing" or "missing" in msg or "no longer exists" in msg:
        return "source_missing", False
    if not recording.source_path or "no canonical source path" in msg:
        return "missing_source_path", False
    if "permission denied" in msg or "full disk access" in msg:
        return "permission_denied", True
    if recording.availability == "disconnected" or "disconnected" in msg or "unavailable" in msg:
        return "volume_unavailable", True
    return "fingerprint_failed", True


def _finalize_task_failure(
    session_factory: sessionmaker[Session],
    *,
    task_id: int,
    worker_id: str,
    error_code: str,
    error_message: str,
    retryable: bool,
    now: datetime | None = None,
) -> str:
    current_time = _as_utc(now) or _utcnow()
    with session_factory() as db:
        task = db.get(RecordingFingerprintTask, task_id)
        if task is None:
            return "failed"
        if task.status != "running" or task.lease_owner != worker_id:
            return "cancelled" if task.status == "cancelled" else "failed"

        should_retry = retryable and task.attempt_count < task.max_attempts
        if should_retry:
            backoff = timedelta(
                seconds=_RETRY_BACKOFF_BASE_SECONDS * (2 ** max(0, task.attempt_count - 1))
            )
            task.status = "queued"
            task.available_at = current_time + backoff
            task.started_at = None
            task.progress_pct = 0
            outcome = "retried"
        else:
            task.status = "failed"
            task.completed_at = current_time
            outcome = "failed"

        task.lease_owner = None
        task.lease_expires_at = None
        task.last_error_code = error_code[:64]
        task.last_error = error_message[:4000]

        rec = db.get(Recording, task.recording_id)
        if rec is not None and not rec.is_deleted and rec.fingerprint_status != "ready":
            rec.fingerprint_status = "pending" if should_retry else "failed"
            rec.fingerprint_error = error_message[:4000]
            if should_retry:
                rec.fingerprint_progress_pct = 0
        db.commit()
        return outcome


def execute_claimed_fingerprint_task(
    session_factory: sessionmaker[Session],
    *,
    settings: Settings,
    task_id: int,
    worker_id: str,
    lease_seconds: float = _DEFAULT_LEASE_SECONDS,
) -> str:
    """Execute one claimed fingerprint task reusing existing SHA-256 & source-identity logic.

    Returns one of: ``'completed'``, ``'retried'``, ``'failed'``, or ``'cancelled'``.
    """
    with session_factory() as db:
        task = db.get(RecordingFingerprintTask, task_id)
        if task is None or task.status != "running" or task.lease_owner != worker_id:
            return "failed"
        recording_id = task.recording_id

    stop_hb = threading.Event()
    hb_interval = max(1.0, min(15.0, float(lease_seconds) / 3.0))

    def _heartbeat_loop() -> None:
        while not stop_hb.wait(hb_interval):
            try:
                record_fingerprint_heartbeat(
                    session_factory,
                    task_id=task_id,
                    worker_id=worker_id,
                    lease_seconds=lease_seconds,
                )
            except Exception:
                logger.debug("Fingerprint heartbeat update skipped for task_id=%s", task_id)

    hb_thread = threading.Thread(
        target=_heartbeat_loop,
        name=f"fp-hb-{task_id}",
        daemon=True,
    )
    hb_thread.start()

    try:
        with session_factory() as db:
            # Handle deleted recording gracefully without retrying forever.
            rec = db.get(Recording, recording_id)
            if rec is None or rec.is_deleted:
                task = db.get(RecordingFingerprintTask, task_id)
                if task is not None and task.status == "running" and task.lease_owner == worker_id:
                    task.status = "cancelled"
                    task.lease_owner = None
                    task.lease_expires_at = None
                    task.completed_at = _utcnow()
                    task.last_error_code = "recording_deleted"
                    task.last_error = "Recording no longer exists or was deleted."
                    db.commit()
                return "cancelled"

            try:
                source_reference_service._probe_and_persist_metadata(db, settings, recording_id)
            except Exception:
                db.rollback()

            updated_rec = source_reference_service.compute_and_persist_fingerprint(
                db,
                settings,
                recording_id,
            )

            # Reconcile task status strictly with actual recording outcome.
            if updated_rec.fingerprint_status == "ready":
                try:
                    source_reference_service._generate_background_thumbnail(db, settings, recording_id)
                except Exception:
                    db.rollback()

                task = db.get(RecordingFingerprintTask, task_id)
                if task is not None and task.status == "running" and task.lease_owner == worker_id:
                    now = _utcnow()
                    task.status = "completed"
                    task.progress_pct = 100
                    task.lease_owner = None
                    task.lease_expires_at = None
                    task.heartbeat_at = now
                    task.completed_at = now
                    task.last_error_code = None
                    task.last_error = None
                    db.commit()
                return "completed"

            err_code, retryable = _classify_fingerprint_error(updated_rec)
            err_msg = updated_rec.fingerprint_error or "Recording fingerprinting failed."

        return _finalize_task_failure(
            session_factory,
            task_id=task_id,
            worker_id=worker_id,
            error_code=err_code,
            error_message=err_msg,
            retryable=retryable,
        )
    except NotFoundError as exc:
        return _finalize_task_failure(
            session_factory,
            task_id=task_id,
            worker_id=worker_id,
            error_code="recording_not_found",
            error_message=exc.message,
            retryable=False,
        )
    except (VolumeUnavailableError, GameCutServiceError) as exc:
        return _finalize_task_failure(
            session_factory,
            task_id=task_id,
            worker_id=worker_id,
            error_code=exc.code if hasattr(exc, "code") else "source_error",
            error_message=exc.message,
            retryable=True,
        )
    except Exception as exc:  # noqa: BLE001 - worker must durably persist unexpected failure
        logger.exception("Unhandled fingerprint worker error task_id=%s recording_id=%s", task_id, recording_id)
        return _finalize_task_failure(
            session_factory,
            task_id=task_id,
            worker_id=worker_id,
            error_code="unhandled_error",
            error_message=f"{type(exc).__name__}: {exc}",
            retryable=True,
        )
    finally:
        stop_hb.set()
        hb_thread.join(timeout=2.0)


def run_fingerprint_pass(
    session_factory: sessionmaker[Session],
    settings: Settings,
    *,
    worker_id: str,
    batch_size: int = 4,
    stale_timeout_seconds: float = 300.0,
    lease_seconds: float = _DEFAULT_LEASE_SECONDS,
    stop_event: threading.Event | None = None,
) -> FingerprintPassSummary:
    """Recover stale fingerprint tasks and execute up to batch_size due queued tasks."""
    recovered = recover_stale_fingerprint_tasks(
        session_factory,
        stale_timeout_seconds=stale_timeout_seconds,
    )
    claimed = 0
    completed = 0
    retried = 0
    failed = 0
    attempted_ids: set[int] = set()

    for _ in range(max(1, int(batch_size))):
        if stop_event is not None and stop_event.is_set():
            break
        task_id = claim_next_fingerprint_task(
            session_factory,
            worker_id=worker_id,
            lease_seconds=lease_seconds,
            exclude_task_ids=attempted_ids,
        )
        if task_id is None:
            break
        claimed += 1
        attempted_ids.add(task_id)
        outcome = execute_claimed_fingerprint_task(
            session_factory,
            settings=settings,
            task_id=task_id,
            worker_id=worker_id,
            lease_seconds=lease_seconds,
        )
        if outcome == "completed":
            completed += 1
        elif outcome == "retried":
            retried += 1
        else:
            failed += 1

    return FingerprintPassSummary(
        recovered_tasks=len(recovered),
        claimed_tasks=claimed,
        completed_tasks=completed,
        retried_tasks=retried,
        failed_tasks=failed,
    )
