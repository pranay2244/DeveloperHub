from __future__ import annotations

import logging
import os
import random
import socket
import threading
import time
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from typing import Any

from sqlalchemy import case, func, select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import (
    Production,
    ProductionJob,
    VisionReview,
    ProductionJobAttempt,
    YouTubeUpload,
)
from app.modules.gamecut.worker.ai_client import AIClient, redact_sensitive_text
from app.modules.gamecut.worker.registry import (
    HandlerRegistry,
    JobContext,
    JobHandlerError,
    build_default_registry,
)
from app.modules.shared.analytics.services.youtube_client import redact_youtube_secrets

logger = logging.getLogger(__name__)

_SQLITE_LOCK_RETRY_ATTEMPTS = 5


def default_worker_id() -> str:
    return f"{socket.gethostname()}-{os.getpid()}"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _elapsed_ms(started_at: datetime | None, finished_at: datetime) -> int:
    start_utc = _as_utc(started_at)
    if start_utc is None:
        return 0
    return max(0, int((finished_at - start_utc).total_seconds() * 1000))


def _is_sqlite_lock_error(exc: OperationalError) -> bool:
    msg = str(exc).lower()
    return "locked" in msg or "busy" in msg


@dataclass(frozen=True)
class WorkerPassSummary:
    recovered_jobs: int = 0
    claimed_jobs: int = 0
    succeeded_jobs: int = 0
    retried_jobs: int = 0
    failed_jobs: int = 0
    recovered_fingerprint_tasks: int = 0
    claimed_fingerprint_tasks: int = 0
    completed_fingerprint_tasks: int = 0
    retried_fingerprint_tasks: int = 0
    failed_fingerprint_tasks: int = 0


def _parse_iso_utc(raw: object) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return _as_utc(parsed)


def _latest_timestamp(*values: datetime | None) -> datetime | None:
    normalized = [_as_utc(v) for v in values if v is not None]
    return max(normalized) if normalized else None


def record_job_heartbeat(
    session_factory: sessionmaker[Session],
    *,
    job_id: int,
    attempt_id: int,
    bytes_uploaded: int | None = None,
    total_bytes: int | None = None,
    progress_pct: int | None = None,
    now: datetime | None = None,
) -> None:
    """Persist non-sensitive heartbeat timestamps on ProductionJobAttempt, ProductionJob, and YouTubeUpload."""
    current_time = _as_utc(now) or _utcnow()
    now_iso = current_time.isoformat()
    with session_factory() as db:
        attempt = db.get(ProductionJobAttempt, attempt_id)
        if attempt is not None and attempt.status == "running":
            metrics = dict(attempt.metrics_json) if isinstance(attempt.metrics_json, dict) else {}
            metrics["last_heartbeat_at"] = now_iso
            if bytes_uploaded is not None:
                metrics["bytes_uploaded"] = bytes_uploaded
            if total_bytes is not None:
                metrics["total_bytes"] = total_bytes
            if progress_pct is not None:
                metrics["progress_pct"] = progress_pct
            attempt.metrics_json = metrics
        job = db.get(ProductionJob, job_id)
        if job is not None and job.status == "running":
            job.updated_at = current_time
            if progress_pct is not None:
                job.progress_pct = progress_pct
        upload = db.execute(
            select(YouTubeUpload).where(YouTubeUpload.production_job_id == job_id)
        ).scalar_one_or_none()
        if upload is not None and upload.status in {"queued", "uploading", "processing"}:
            upload.last_heartbeat_at = current_time
            if bytes_uploaded is not None:
                upload.bytes_uploaded = bytes_uploaded
            if progress_pct is not None:
                upload.progress_pct = progress_pct
        db.commit()


def recover_stale_jobs(
    session_factory: sessionmaker[Session],
    *,
    stale_timeout_seconds: float,
    now: datetime | None = None,
) -> list[int]:
    """Recover jobs stuck in 'running' past stale_timeout_seconds.

    Active running attempts are marked 'timed_out' (worker_stale_timeout). If the job
    still has attempts remaining below max_attempts it is requeued; otherwise it is
    marked 'failed' so attempt history is preserved intact.
    """
    current_time = _as_utc(now) or _utcnow()
    cutoff = current_time - timedelta(seconds=stale_timeout_seconds)
    recovered_ids: list[int] = []
    recovered_review_ids: set[int] = set()

    with session_factory() as db:
        candidate_ids = list(
            db.execute(
                select(ProductionJob.id)
                .where(ProductionJob.status == "running")
                .order_by(ProductionJob.started_at.asc(), ProductionJob.id.asc())
            )
            .scalars()
            .all()
        )

    for job_id in candidate_ids:
        with session_factory() as db:
            job = db.get(ProductionJob, job_id)
            if job is None or job.status != "running":
                continue

            running_attempts = list(
                db.execute(
                    select(ProductionJobAttempt)
                    .where(
                        ProductionJobAttempt.production_job_id == job_id,
                        ProductionJobAttempt.status == "running",
                    )
                    .order_by(ProductionJobAttempt.attempt_number.asc())
                )
                .scalars()
                .all()
            )
            latest_attempt = running_attempts[-1] if running_attempts else None
            attempt_hb = (
                _parse_iso_utc(latest_attempt.metrics_json.get("last_heartbeat_at"))
                if latest_attempt is not None and isinstance(latest_attempt.metrics_json, dict)
                else None
            )
            upload_row = (
                db.execute(
                    select(YouTubeUpload).where(YouTubeUpload.production_job_id == job_id)
                ).scalar_one_or_none()
                if job.job_type == "upload"
                else None
            )
            upload_hb = _as_utc(upload_row.last_heartbeat_at) if upload_row is not None else None
            base_ref = _as_utc(latest_attempt.started_at) if latest_attempt is not None else _as_utc(job.started_at)
            reference_time = _latest_timestamp(base_ref, attempt_hb, upload_hb)
            if reference_time is not None and reference_time > cutoff:
                continue

            reason = (
                f"Recovered stale running job after exceeding "
                f"{stale_timeout_seconds:.1f}s timeout."
            )
            max_attempt = db.execute(
                select(func.max(ProductionJobAttempt.attempt_number)).where(
                    ProductionJobAttempt.production_job_id == job_id
                )
            ).scalar()
            attempts_used = int(max_attempt) if max_attempt is not None else 0

            is_upload_job = job.job_type == "upload"
            if attempts_used < job.max_attempts:
                new_status = "queued"
                new_error = reason
                claim_values: dict[str, object] = {
                    "status": new_status,
                    "started_at": None,
                    "completed_at": None,
                    "last_error": new_error,
                    "updated_at": current_time,
                }
                if not is_upload_job:
                    claim_values["progress_pct"] = 0
            else:
                new_status = "failed"
                new_error = f"{reason} Exhausted max_attempts ({job.max_attempts})."
                claim_values = {
                    "status": new_status,
                    "completed_at": current_time,
                    "last_error": new_error,
                    "updated_at": current_time,
                }

            where_clauses = [
                ProductionJob.id == job_id,
                ProductionJob.status == "running",
            ]
            if job.started_at is not None:
                where_clauses.append(ProductionJob.started_at == job.started_at)
            else:
                where_clauses.append(ProductionJob.started_at.is_(None))

            try:
                res = db.execute(
                    update(ProductionJob).where(*where_clauses).values(**claim_values)
                )
                if res.rowcount != 1:
                    db.rollback()
                    continue

                for attempt in running_attempts:
                    attempt.status = "timed_out"
                    attempt.error_code = "worker_stale_timeout"
                    attempt.error_message = reason
                    attempt.finished_at = current_time
                    attempt.duration_ms = _elapsed_ms(attempt.started_at, current_time)

                # Preserve resumable session URI and byte progress across retries for upload jobs.
                if upload_row is not None and upload_row.status in {"queued", "uploading", "processing"}:
                    upload_row.last_error_code = "worker_stale_timeout"
                    upload_row.last_error_message = redact_youtube_secrets(new_error, max_length=1000)
                    upload_row.last_attempt_at = current_time
                    if new_status == "queued":
                        upload_row.retry_count = (upload_row.retry_count or 0) + 1
                        upload_row.last_error_retryable = True
                    else:
                        upload_row.last_error_retryable = False
                        if upload_row.youtube_video_id is None:
                            upload_row.status = "failed"

                if job.job_type == "render":
                    prod = db.get(Production, job.production_id)
                    if prod is not None and prod.status != "cancelled":
                        if new_status == "queued":
                            prod.status = "queued"
                            prod.progress_pct = 0
                            prod.error_message = new_error
                        else:
                            prod.status = "failed"
                            prod.completed_at = current_time
                            prod.error_message = new_error

                db.commit()
                recovered_ids.append(job_id)
                if job.vision_review_id is not None:
                    recovered_review_ids.add(job.vision_review_id)
                logger.warning(
                    "Recovered stale job_id=%s attempts_used=%s/%s new_status=%s",
                    job_id,
                    attempts_used,
                    job.max_attempts,
                    new_status,
                )
            except OperationalError as exc:
                db.rollback()
                if not _is_sqlite_lock_error(exc):
                    raise
    for review_id in recovered_review_ids:
        with session_factory() as db:
            _sync_vision_review_ai_state(db, review_id)
    return recovered_ids


def claim_next_job(
    session_factory: sessionmaker[Session],
    *,
    worker_id: str,
    candidate_limit: int = 10,
    exclude_job_ids: Collection[int] | None = None,
    now: datetime | None = None,
) -> tuple[int, int] | None:
    """Atomically claim one queued ProductionJob and create its running attempt."""
    excluded = tuple(exclude_job_ids) if exclude_job_ids else ()
    for retry_idx in range(_SQLITE_LOCK_RETRY_ATTEMPTS):
        current_time = _as_utc(now) or _utcnow()
        with session_factory() as db:
            dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"
            try:
                candidate_stmt = select(ProductionJob.id).where(
                    ProductionJob.status == "queued"
                )
                if excluded:
                    candidate_stmt = candidate_stmt.where(
                        ProductionJob.id.not_in(excluded)
                    )
                candidate_stmt = candidate_stmt.order_by(
                    ProductionJob.priority.desc(),
                    ProductionJob.sort_order.asc(),
                    ProductionJob.id.asc(),
                ).limit(max(1, candidate_limit))
                if dialect_name == "postgresql":
                    candidate_stmt = candidate_stmt.with_for_update(skip_locked=True)

                candidate_ids = list(db.execute(candidate_stmt).scalars().all())
                if not candidate_ids:
                    return None

                for job_id in candidate_ids:
                    claim_result = db.execute(
                        update(ProductionJob)
                        .where(ProductionJob.id == job_id, ProductionJob.status == "queued")
                        .values(
                            status="running",
                            started_at=current_time,
                            progress_pct=case(
                                (ProductionJob.job_type == "upload", ProductionJob.progress_pct),
                                else_=0,
                            ),
                            updated_at=current_time,
                        )
                    )
                    if claim_result.rowcount != 1:
                        continue

                    job = db.get(ProductionJob, job_id)
                    if job is None:
                        db.rollback()
                        continue

                    current_max = db.execute(
                        select(func.max(ProductionJobAttempt.attempt_number)).where(
                            ProductionJobAttempt.production_job_id == job_id
                        )
                    ).scalar()
                    next_attempt = (int(current_max) if current_max is not None else 0) + 1

                    if next_attempt > job.max_attempts:
                        job.status = "failed"
                        job.completed_at = current_time
                        job.last_error = f"Exceeded max_attempts ({job.max_attempts})."
                        db.commit()
                        logger.warning(
                            "Marked exhausted job_id=%s failed (max_attempts=%s)",
                            job_id,
                            job.max_attempts,
                        )
                        continue

                    attempt = ProductionJobAttempt(
                        production_job_id=job_id,
                        attempt_number=next_attempt,
                        status="running",
                        worker_id=worker_id,
                        started_at=current_time,
                    )
                    db.add(attempt)
                    db.commit()
                    db.refresh(attempt)
                    return job_id, attempt.id

                db.rollback()
                return None
            except OperationalError as exc:
                db.rollback()
                if _is_sqlite_lock_error(exc) and retry_idx + 1 < _SQLITE_LOCK_RETRY_ATTEMPTS:
                    time.sleep(0.02 * (retry_idx + 1) + random.uniform(0.0, 0.03))
                    continue
                raise
    return None


def execute_claimed_job(
    session_factory: sessionmaker[Session],
    *,
    settings: Settings,
    registry: HandlerRegistry,
    job_id: int,
    attempt_id: int,
    worker_id: str,
    command_timeout_seconds: float,
    ai_client: AIClient | None = None,
    youtube_client: Any = None,
) -> str:
    """Execute an already-claimed job and persist its terminal attempt and job state.

    Returns one of: ``'succeeded'``, ``'retried'``, or ``'failed'``.
    """
    started_mono = time.monotonic()
    with session_factory() as db:
        job = db.get(ProductionJob, job_id)
        attempt = db.get(ProductionJobAttempt, attempt_id)
        if job is None or attempt is None:
            return "failed"
        production = db.get(Production, job.production_id) if job.production_id is not None else None
        if production is None and not (
            job.production_id is None
            and job.job_type == "plan"
            and job.vision_review_id is not None
        ):
            finished_at = _utcnow()
            attempt.status = "failed"
            attempt.error_code = "production_not_found"
            attempt.error_message = (
                f"Production {job.production_id} not found."
                if job.production_id is not None
                else "Job must belong to a Production or a Vision Review."
            )
            attempt.finished_at = finished_at
            attempt.duration_ms = int((time.monotonic() - started_mono) * 1000)
            job.status = "failed"
            job.last_error = attempt.error_message
            job.completed_at = finished_at
            db.commit()
            return "failed"

        handler = registry.get(job.job_type)
        try:
            if handler is None:
                raise JobHandlerError(
                    "unsupported_job_type",
                    f"Unsupported job type '{job.job_type}'. "
                    f"Supported types: {', '.join(registry.supported_types()) or 'none'}.",
                    retryable=False,
                )

            ctx = JobContext(
                db=db,
                settings=settings,
                job=job,
                attempt=attempt,
                production=production,
                worker_id=worker_id,
                command_timeout_seconds=command_timeout_seconds,
                ai_client=ai_client,
                youtube_client=youtube_client,
                session_factory=session_factory,
            )
            result = handler(ctx)
        except JobHandlerError as exc:
            db.rollback()
            return _persist_failure(
                session_factory,
                settings=settings,
                job_id=job_id,
                attempt_id=attempt_id,
                error_code=exc.error_code,
                error_message=exc.message,
                exit_code=exc.exit_code,
                retryable=exc.retryable,
                metrics_json=exc.metrics_json,
                started_mono=started_mono,
            )
        except Exception as exc:  # noqa: BLE001 - worker must durably record unexpected errors
            db.rollback()
            logger.exception("Unhandled worker error for job_id=%s attempt_id=%s", job_id, attempt_id)
            return _persist_failure(
                session_factory,
                settings=settings,
                job_id=job_id,
                attempt_id=attempt_id,
                error_code="unhandled_error",
                error_message=f"{type(exc).__name__}: {exc}",
                exit_code=None,
                retryable=True,
                metrics_json=None,
                started_mono=started_mono,
            )

        finished_at = _utcnow()
        elapsed = int((time.monotonic() - started_mono) * 1000)
        refreshed_job = db.get(ProductionJob, job_id)
        refreshed_attempt = db.get(ProductionJobAttempt, attempt_id)
        if refreshed_job is None or refreshed_attempt is None:
            db.rollback()
            return "failed"

        db.refresh(refreshed_job)
        if refreshed_job.status == "cancelled":
            refreshed_attempt.status = "cancelled"
            refreshed_attempt.error_code = "cancelled_by_user"
            refreshed_attempt.error_message = refreshed_job.last_error or "Job was cancelled."
            refreshed_attempt.finished_at = finished_at
            refreshed_attempt.duration_ms = int((time.monotonic() - started_mono) * 1000)
            db.commit()
            return "cancelled"

        db.refresh(refreshed_attempt)
        existing_metrics = (
            dict(refreshed_attempt.metrics_json)
            if isinstance(refreshed_attempt.metrics_json, dict)
            else {}
        )
        metrics = {**existing_metrics, **(dict(result.metrics_json) if result.metrics_json else {})}
        metrics.setdefault("duration_ms", elapsed)

        refreshed_attempt.status = "succeeded"
        refreshed_attempt.exit_code = int(metrics.get("exit_code", 0))
        refreshed_attempt.finished_at = finished_at
        refreshed_attempt.duration_ms = int(metrics.get("duration_ms", elapsed))
        refreshed_attempt.metrics_json = metrics
        refreshed_attempt.log_path = result.log_path

        refreshed_job.status = "succeeded"
        refreshed_job.progress_pct = 100
        refreshed_job.result_json = result.result_json
        refreshed_job.last_error = None
        refreshed_job.completed_at = finished_at
        review_owner_id = refreshed_job.vision_review_id
        db.commit()
        if review_owner_id is not None:
            with session_factory() as status_db:
                _sync_vision_review_ai_state(status_db, review_owner_id)
        logger.info(
            "Job succeeded job_id=%s job_type=%s attempt=%s worker_id=%s duration_ms=%s",
            job_id,
            refreshed_job.job_type,
            refreshed_attempt.attempt_number,
            worker_id,
            refreshed_attempt.duration_ms,
        )
        return "succeeded"


def _sync_vision_review_ai_state(db: Session, review_id: int) -> None:
    """Aggregate recording-specific plan jobs into one Vision Review AI status."""
    review = db.get(VisionReview, review_id)
    if review is None:
        return
    if not review.ai_review_enabled:
        review.ai_analysis_status = "disabled"
        review.ai_analysis_error = None
        db.commit()
        return

    from app.modules.gamecut.services import review_service

    jobs = list(
        db.execute(
            select(ProductionJob).where(ProductionJob.vision_review_id == review_id)
        ).scalars().all()
    )
    generation = int(review.ai_analysis_generation or 0)
    current_jobs = [
        job
        for job in jobs
        if isinstance(job.payload_json, dict)
        and job.payload_json.get("analysis_generation") == generation
    ]
    if not current_jobs:
        return

    active_jobs = [job for job in current_jobs if job.status in {"queued", "running"}]
    if active_jobs:
        next_status = (
            "running" if any(job.status == "running" for job in active_jobs) else "queued"
        )
        review_service.set_ai_analysis_state(db, review_id, status=next_status)
        return

    failed_jobs = [job for job in current_jobs if job.status == "failed"]
    if failed_jobs:
        errors = [
            f"Recording job #{job.id}: {job.last_error}"
            for job in failed_jobs
            if job.last_error
        ]
        review_service.set_ai_analysis_state(
            db,
            review_id,
            status="failed",
            error="\n".join(errors)[:2000] or "One or more recording analyses failed.",
        )
        return

    review_service.set_ai_analysis_state(db, review_id, status="completed")


def _sync_ai_plan_failure_state(
    session_factory: sessionmaker[Session],
    *,
    job_id: int,
    job_type: str,
    payload_json: dict[str, object] | None,
    should_retry: bool,
    error_code: str,
    safe_error: str,
) -> None:
    if job_type != "plan" or not isinstance(payload_json, dict):
        return

    review_id = payload_json.get("vision_review_id")
    workflow_id = payload_json.get("workflow_instance_id")
    stage_id = payload_json.get("stage_instance_id")

    if isinstance(review_id, int) and not isinstance(review_id, bool) and review_id >= 1:
        try:
            from app.modules.gamecut.services import review_service

            with session_factory() as db:
                owner_job = db.get(ProductionJob, job_id)
                if owner_job is not None and owner_job.vision_review_id is not None:
                    _sync_vision_review_ai_state(db, owner_job.vision_review_id)
                elif should_retry:
                    review_service.set_ai_analysis_state(db, review_id, status="queued")
                else:
                    review_service.set_ai_analysis_state(
                        db,
                        review_id,
                        status="failed",
                        error=f"[{error_code}] {safe_error}",
                    )
        except Exception:
            logger.exception("Failed to sync VisionReview %s AI error state for job_id=%s", review_id, job_id)

    if (
        not should_retry
        and isinstance(workflow_id, int)
        and not isinstance(workflow_id, bool)
        and workflow_id >= 1
    ):
        try:
            from app.modules.codeacademy.models import WorkflowActivityEvent, WorkflowStageInstance
            from app.modules.codeacademy.schemas.workflow import WorkflowStageInstanceUpdate
            from app.modules.codeacademy.services import workflow_service

            with session_factory() as db:
                message = f"[job:{job_id}] AI plan failed ({error_code}): {safe_error}"
                if isinstance(stage_id, int) and not isinstance(stage_id, bool) and stage_id >= 1:
                    stage = db.get(WorkflowStageInstance, stage_id)
                    if stage is not None and stage.workflow_instance_id == workflow_id and stage.status == "in_progress":
                        workflow_service.update_stage_instance(
                            db,
                            workflow_id,
                            stage_id,
                            WorkflowStageInstanceUpdate(
                                status="failed",
                                actor_type="ai",
                                actor_name="ai_worker",
                                message=message,
                            ),
                        )
                        return
                db.add(
                    WorkflowActivityEvent(
                        workflow_instance_id=workflow_id,
                        stage_instance_id=stage_id if isinstance(stage_id, int) and stage_id >= 1 else None,
                        event_type="ai_plan_failed",
                        actor_type="ai",
                        actor_name="ai_worker",
                        message=message,
                    )
                )
                db.commit()
        except Exception:
            logger.exception("Failed to sync workflow %s failure state for job_id=%s", workflow_id, job_id)


def _persist_failure(
    session_factory: sessionmaker[Session],
    *,
    settings: Settings | None = None,
    job_id: int,
    attempt_id: int,
    error_code: str,
    error_message: str,
    exit_code: int | None,
    retryable: bool,
    metrics_json: dict[str, object] | None,
    started_mono: float,
) -> str:
    finished_at = _utcnow()
    elapsed = int((time.monotonic() - started_mono) * 1000)
    secret_items: list[str] = []
    if settings is not None:
        if settings.ai_api_key:
            secret_items.append(settings.ai_api_key)
        if settings.youtube_oauth_client_secret:
            secret_items.append(settings.youtube_oauth_client_secret)
    safe_message = redact_youtube_secrets(
        redact_sensitive_text(error_message, secrets=tuple(secret_items), max_length=4000),
        secrets=tuple(secret_items),
        max_length=4000,
    )

    job_type = ""
    payload_snapshot: dict[str, object] | None = None
    with session_factory() as db:
        job = db.get(ProductionJob, job_id)
        attempt = db.get(ProductionJobAttempt, attempt_id)
        if job is None or attempt is None:
            return "failed"

        existing_metrics = (
            dict(attempt.metrics_json) if isinstance(attempt.metrics_json, dict) else {}
        )
        metrics = {**existing_metrics, **(dict(metrics_json) if metrics_json else {})}
        metrics.setdefault("duration_ms", elapsed)

        attempt.status = "timed_out" if "timeout" in error_code else "failed"
        attempt.error_code = error_code[:64]
        attempt.error_message = safe_message
        attempt.exit_code = exit_code
        attempt.finished_at = finished_at
        attempt.duration_ms = int(metrics.get("duration_ms", elapsed))
        attempt.metrics_json = metrics

        if job.status == "cancelled" or error_code == "render_cancelled":
            attempt.status = "cancelled"
            attempt.error_code = "render_cancelled"
            attempt.error_message = safe_message
            attempt.exit_code = exit_code
            attempt.finished_at = finished_at
            attempt.duration_ms = int(metrics.get("duration_ms", elapsed))
            attempt.metrics_json = metrics
            job.status = "cancelled"
            job.completed_at = finished_at
            job.last_error = safe_message
            if job.job_type == "render":
                prod = db.get(Production, job.production_id)
                if prod is not None:
                    prod.status = "cancelled"
                    prod.completed_at = finished_at
                    prod.error_message = safe_message
            db.commit()
            return "cancelled"

        should_retry = retryable and attempt.attempt_number < job.max_attempts
        if should_retry:
            job.status = "queued"
            if job.job_type != "upload":
                job.progress_pct = 0
            job.started_at = None
            job.completed_at = None
            job.last_error = safe_message
            outcome = "retried"
        else:
            job.status = "failed"
            job.completed_at = finished_at
            job.last_error = safe_message
            outcome = "failed"

        if job.job_type == "render":
            prod = db.get(Production, job.production_id)
            if prod is not None and prod.status != "cancelled":
                if should_retry:
                    prod.status = "queued"
                    prod.progress_pct = 0
                    prod.error_message = safe_message
                else:
                    prod.status = "failed"
                    prod.completed_at = finished_at
                    prod.error_message = safe_message

        if job.job_type == "upload":
            upload_row = db.execute(
                select(YouTubeUpload).where(YouTubeUpload.production_job_id == job_id)
            ).scalar_one_or_none()
            if upload_row is not None and upload_row.status in {"queued", "uploading", "processing"}:
                upload_row.last_attempt_at = finished_at
                upload_row.last_error_code = error_code[:64]
                upload_row.last_error_message = redact_youtube_secrets(safe_message, secrets=tuple(secret_items), max_length=1000)
                if should_retry:
                    upload_row.retry_count = (upload_row.retry_count or 0) + 1
                    upload_row.last_error_retryable = True
                else:
                    upload_row.last_error_retryable = False
                    # Never downgrade a confirmed remote video to 'failed' unless processing itself failed.
                    if upload_row.youtube_video_id is None or error_code == "youtube_processing_failed":
                        upload_row.status = "failed"

        job_type = job.job_type
        payload_snapshot = dict(job.payload_json) if isinstance(job.payload_json, dict) else None
        db.commit()
        logger.warning(
            "Job %s job_id=%s attempt=%s/%s error_code=%s error=%s",
            outcome,
            job_id,
            attempt.attempt_number,
            job.max_attempts,
            error_code,
            safe_message,
        )

    _sync_ai_plan_failure_state(
        session_factory,
        job_id=job_id,
        job_type=job_type,
        payload_json=payload_snapshot,
        should_retry=should_retry,
        error_code=error_code,
        safe_error=safe_message,
    )
    return outcome


class GameCutWorker:
    """Separately runnable polling worker for GameCut ProductionJobs."""

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        settings: Settings,
        *,
        registry: HandlerRegistry | None = None,
        ai_client: AIClient | None = None,
        youtube_client: Any = None,
        worker_id: str | None = None,
        poll_interval_seconds: float | None = None,
        batch_size: int | None = None,
        stale_job_timeout_seconds: float | None = None,
        command_timeout_seconds: float | None = None,
    ) -> None:
        self.session_factory = session_factory
        self.settings = settings
        self.registry = registry or build_default_registry()
        self.ai_client = ai_client
        self.youtube_client = youtube_client
        self.worker_id = (worker_id or settings.worker_id).strip() or default_worker_id()
        self.poll_interval_seconds = (
            float(poll_interval_seconds)
            if poll_interval_seconds is not None
            else settings.worker_poll_interval_seconds
        )
        self.batch_size = int(batch_size) if batch_size is not None else settings.worker_batch_size
        self.stale_job_timeout_seconds = (
            float(stale_job_timeout_seconds)
            if stale_job_timeout_seconds is not None
            else settings.worker_stale_job_timeout_seconds
        )
        self.command_timeout_seconds = (
            float(command_timeout_seconds)
            if command_timeout_seconds is not None
            else settings.worker_command_timeout_seconds
        )
        self._stop_event = threading.Event()

    @property
    def stop_requested(self) -> bool:
        return self._stop_event.is_set()

    def request_stop(self) -> None:
        """Signal the worker loop to exit cleanly after the current job completes."""
        self._stop_event.set()

    def run_once(self) -> WorkerPassSummary:
        """Recover stale jobs, then claim and execute up to batch_size queued jobs."""
        recovered = recover_stale_jobs(
            self.session_factory,
            stale_timeout_seconds=self.stale_job_timeout_seconds,
        )
        claimed = 0
        succeeded = 0
        retried = 0
        failed = 0

        attempted_job_ids: set[int] = set()
        for _ in range(self.batch_size):
            if self._stop_event.is_set():
                break
            claim = claim_next_job(
                self.session_factory,
                worker_id=self.worker_id,
                candidate_limit=self.batch_size,
                exclude_job_ids=attempted_job_ids,
            )
            if claim is None:
                break
            claimed += 1
            job_id, attempt_id = claim
            attempted_job_ids.add(job_id)
            outcome = execute_claimed_job(
                self.session_factory,
                settings=self.settings,
                registry=self.registry,
                job_id=job_id,
                attempt_id=attempt_id,
                worker_id=self.worker_id,
                command_timeout_seconds=self.command_timeout_seconds,
                ai_client=self.ai_client,
                youtube_client=self.youtube_client,
            )
            if outcome == "succeeded":
                succeeded += 1
            elif outcome == "retried":
                retried += 1
            elif outcome == "cancelled":
                pass
            else:
                failed += 1

        # Durable recording-scoped fingerprint tasks share the worker process without fake Productions.
        from app.modules.gamecut.services import fingerprint_task_service

        fp_summary = fingerprint_task_service.run_fingerprint_pass(
            self.session_factory,
            self.settings,
            worker_id=self.worker_id,
            batch_size=self.batch_size,
            stale_timeout_seconds=self.stale_job_timeout_seconds,
            stop_event=self._stop_event,
        )

        return WorkerPassSummary(
            recovered_jobs=len(recovered),
            claimed_jobs=claimed,
            succeeded_jobs=succeeded,
            retried_jobs=retried,
            failed_jobs=failed,
            recovered_fingerprint_tasks=fp_summary.recovered_tasks,
            claimed_fingerprint_tasks=fp_summary.claimed_tasks,
            completed_fingerprint_tasks=fp_summary.completed_tasks,
            retried_fingerprint_tasks=fp_summary.retried_tasks,
            failed_fingerprint_tasks=fp_summary.failed_tasks,
        )

    def run_forever(self, *, max_iterations: int | None = None) -> WorkerPassSummary:
        """Run polling passes until stopped or max_iterations is reached."""
        totals = WorkerPassSummary()
        iterations = 0
        logger.info(
            "Starting GameCut worker worker_id=%s poll_interval=%.2fs batch_size=%s "
            "stale_timeout=%.1fs command_timeout=%.1fs supported_handlers=%s",
            self.worker_id,
            self.poll_interval_seconds,
            self.batch_size,
            self.stale_job_timeout_seconds,
            self.command_timeout_seconds,
            ",".join(self.registry.supported_types()),
        )
        while not self._stop_event.is_set():
            summary = self.run_once()
            totals = WorkerPassSummary(
                recovered_jobs=totals.recovered_jobs + summary.recovered_jobs,
                claimed_jobs=totals.claimed_jobs + summary.claimed_jobs,
                succeeded_jobs=totals.succeeded_jobs + summary.succeeded_jobs,
                retried_jobs=totals.retried_jobs + summary.retried_jobs,
                failed_jobs=totals.failed_jobs + summary.failed_jobs,
                recovered_fingerprint_tasks=(
                    totals.recovered_fingerprint_tasks + summary.recovered_fingerprint_tasks
                ),
                claimed_fingerprint_tasks=(
                    totals.claimed_fingerprint_tasks + summary.claimed_fingerprint_tasks
                ),
                completed_fingerprint_tasks=(
                    totals.completed_fingerprint_tasks + summary.completed_fingerprint_tasks
                ),
                retried_fingerprint_tasks=(
                    totals.retried_fingerprint_tasks + summary.retried_fingerprint_tasks
                ),
                failed_fingerprint_tasks=(
                    totals.failed_fingerprint_tasks + summary.failed_fingerprint_tasks
                ),
            )
            iterations += 1
            if max_iterations is not None and iterations >= max_iterations:
                break
            if self._stop_event.wait(self.poll_interval_seconds):
                break
        logger.info("Stopped GameCut worker worker_id=%s", self.worker_id)
        return totals
