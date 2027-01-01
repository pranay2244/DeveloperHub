from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.modules.gamecut.models import (
    AnalysisPlan,
    Production,
    ProductionJob,
    ProductionJobAttempt,
)
from app.modules.gamecut.schemas.common import SortDirection
from app.modules.gamecut.schemas.production import (
    ProductionCreate,
    ProductionJobAttemptCreate,
    ProductionJobAttemptUpdate,
    ProductionJobCreate,
    ProductionJobUpdate,
    ProductionUpdate,
)
from app.modules.gamecut.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    resolve_sort_clause,
)
from app.modules.gamecut.services.exceptions import ConflictError, NotFoundError, ValidationError
from app.modules.gamecut.services.project_service import get_deliverable, get_project

PRODUCTION_SORT_COLUMNS = {
    "id": Production.id,
    "run_number": Production.run_number,
    "status": Production.status,
    "created_at": Production.created_at,
}

JOB_SORT_COLUMNS = {
    "id": ProductionJob.id,
    "sort_order": ProductionJob.sort_order,
    "priority": ProductionJob.priority,
    "status": ProductionJob.status,
    "created_at": ProductionJob.created_at,
}


def _production_eager_options() -> tuple[object, ...]:
    return (selectinload(Production.jobs).selectinload(ProductionJob.attempts),)


def _validate_production_refs(
    db: Session,
    *,
    project_id: int,
    deliverable_id: int | None,
    analysis_plan_id: int | None,
) -> None:
    if deliverable_id is not None:
        deliverable = get_deliverable(db, deliverable_id)
        if deliverable.project_id != project_id:
            raise ValidationError(
                f"Deliverable {deliverable_id} does not belong to project {project_id}."
            )
    if analysis_plan_id is not None:
        plan = db.get(AnalysisPlan, analysis_plan_id)
        if plan is None:
            raise NotFoundError(f"Analysis plan {analysis_plan_id} not found.")
        if plan.project_id is not None and plan.project_id != project_id:
            raise ValidationError(
                f"Analysis plan {analysis_plan_id} does not belong to project {project_id}."
            )


# --- Productions ---


def create_production(db: Session, payload: ProductionCreate) -> Production:
    get_project(db, payload.project_id)
    _validate_production_refs(
        db,
        project_id=payload.project_id,
        deliverable_id=payload.deliverable_id,
        analysis_plan_id=payload.analysis_plan_id,
    )

    run_number = payload.run_number
    if run_number is None:
        current_max = db.execute(
            select(func.max(Production.run_number)).where(Production.project_id == payload.project_id)
        ).scalar()
        run_number = (int(current_max) if current_max is not None else 0) + 1

    data = payload.model_dump(exclude={"jobs", "run_number"})
    production = Production(run_number=run_number, **data)

    if payload.jobs:
        seen_keys: set[str] = set()
        for job_payload in payload.jobs:
            if job_payload.job_key in seen_keys:
                raise ConflictError(f"Duplicate job_key '{job_payload.job_key}' in production request.")
            seen_keys.add(job_payload.job_key)
            production.jobs.append(ProductionJob(**job_payload.model_dump()))

    db.add(production)
    commit_or_conflict(
        db,
        f"Production run_number {run_number} already exists for project {payload.project_id}.",
    )
    return get_production(db, production.id)


def list_productions(
    db: Session,
    *,
    project_id: int | None = None,
    deliverable_id: int | None = None,
    status: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Production], int]:
    stmt = select(Production)
    if project_id is not None:
        stmt = stmt.where(Production.project_id == project_id)
    if deliverable_id is not None:
        stmt = stmt.where(Production.deliverable_id == deliverable_id)
    if status:
        stmt = stmt.where(Production.status == status)

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, PRODUCTION_SORT_COLUMNS)
    items_stmt = (
        stmt.options(*_production_eager_options())
        .order_by(order_clause, Production.id.desc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def get_production(db: Session, production_id: int) -> Production:
    stmt = (
        select(Production)
        .options(*_production_eager_options())
        .where(Production.id == production_id)
    )
    production = db.execute(stmt).scalar_one_or_none()
    if production is None:
        raise NotFoundError(f"Production {production_id} not found.")
    return production


def update_production(
    db: Session,
    production_id: int,
    payload: ProductionUpdate,
) -> Production:
    production = get_production(db, production_id)
    updates = payload.model_dump(exclude_unset=True)

    _validate_production_refs(
        db,
        project_id=production.project_id,
        deliverable_id=updates.get("deliverable_id"),
        analysis_plan_id=updates.get("analysis_plan_id"),
    )

    apply_updates(
        production,
        updates,
        non_nullable_fields=frozenset({"name", "status", "progress_pct"}),
    )
    commit_or_conflict(db, "Update conflicts with production constraints.")
    return get_production(db, production_id)


def delete_production(db: Session, production_id: int) -> None:
    production = get_production(db, production_id)
    db.delete(production)
    db.commit()


# --- Production Jobs & Attempts (state tracking only; no video execution) ---


def create_production_job(
    db: Session,
    production_id: int,
    payload: ProductionJobCreate,
) -> ProductionJob:
    get_production(db, production_id)
    job = ProductionJob(production_id=production_id, **payload.model_dump())
    db.add(job)
    commit_or_conflict(
        db,
        f"Job with job_key '{payload.job_key}' already exists for production {production_id}.",
    )
    return get_production_job(db, job.id)


def list_production_jobs(
    db: Session,
    *,
    production_id: int | None = None,
    job_type: str | None = None,
    status: str | None = None,
    sort_by: str = "sort_order",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[ProductionJob], int]:
    stmt = select(ProductionJob)
    if production_id is not None:
        stmt = stmt.where(ProductionJob.production_id == production_id)
    if job_type:
        stmt = stmt.where(ProductionJob.job_type == job_type)
    if status:
        stmt = stmt.where(ProductionJob.status == status)

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, JOB_SORT_COLUMNS)
    items_stmt = (
        stmt.options(selectinload(ProductionJob.attempts))
        .order_by(order_clause, ProductionJob.id.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def get_production_job(db: Session, job_id: int) -> ProductionJob:
    stmt = (
        select(ProductionJob)
        .options(selectinload(ProductionJob.attempts))
        .where(ProductionJob.id == job_id)
    )
    job = db.execute(stmt).scalar_one_or_none()
    if job is None:
        raise NotFoundError(f"Production job {job_id} not found.")
    return job


def update_production_job(
    db: Session,
    job_id: int,
    payload: ProductionJobUpdate,
) -> ProductionJob:
    job = get_production_job(db, job_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(
        job,
        updates,
        non_nullable_fields=frozenset({"status", "sort_order", "priority", "max_attempts", "progress_pct"}),
    )
    commit_or_conflict(db, "Update conflicts with production job constraints.")
    return get_production_job(db, job_id)


def create_job_attempt(
    db: Session,
    job_id: int,
    payload: ProductionJobAttemptCreate,
) -> ProductionJobAttempt:
    job = get_production_job(db, job_id)

    attempt_number = payload.attempt_number
    if attempt_number is None:
        current_max = db.execute(
            select(func.max(ProductionJobAttempt.attempt_number)).where(
                ProductionJobAttempt.production_job_id == job_id
            )
        ).scalar()
        attempt_number = (int(current_max) if current_max is not None else 0) + 1

    if attempt_number > job.max_attempts:
        raise ValidationError(
            f"Attempt number {attempt_number} exceeds job max_attempts ({job.max_attempts})."
        )

    data = payload.model_dump(exclude={"attempt_number", "started_at"})
    if payload.started_at is not None:
        data["started_at"] = payload.started_at

    attempt = ProductionJobAttempt(
        production_job_id=job_id,
        attempt_number=attempt_number,
        **data,
    )
    db.add(attempt)
    commit_or_conflict(
        db,
        f"Attempt number {attempt_number} already exists for production job {job_id}.",
    )
    db.refresh(attempt)
    return attempt


def update_job_attempt(
    db: Session,
    job_id: int,
    attempt_id: int,
    payload: ProductionJobAttemptUpdate,
) -> ProductionJobAttempt:
    attempt = db.execute(
        select(ProductionJobAttempt).where(
            ProductionJobAttempt.id == attempt_id,
            ProductionJobAttempt.production_job_id == job_id,
        )
    ).scalar_one_or_none()
    if attempt is None:
        raise NotFoundError(f"Attempt {attempt_id} for production job {job_id} not found.")

    updates = payload.model_dump(exclude_unset=True)
    apply_updates(attempt, updates, non_nullable_fields=frozenset({"status"}))
    commit_or_conflict(db, "Update conflicts with production job attempt constraints.")
    db.refresh(attempt)
    return attempt


def enqueue_render_job(
    db: Session,
    production_id: int,
    *,
    profile: str | None = None,
    analysis_plan_id: int | None = None,
    vision_review_id: int | None = None,
    profile_overrides: dict[str, object] | None = None,
    output_extension: str = ".mp4",
    cleanup_workspace: bool = True,
    force_rerender: bool = False,
    priority: int = 10,
    max_attempts: int = 2,
) -> ProductionJob:
    """Validate approved editing plan and enqueue a real FFmpeg render job for the standalone worker.

    Never executes FFmpeg inside the API request, never marks Production/Deliverable
    complete on queue, and never triggers YouTube publishing.
    """
    import uuid
    from app.modules.gamecut.models import VisionReview
    from app.modules.gamecut.worker.handlers.render import (
        RENDER_PROFILES,
        _resolve_approved_segments_from_plan,
        _resolve_approved_segments_from_review,
        resolve_render_profile,
    )
    from app.modules.gamecut.worker.registry import JobHandlerError

    production = get_production(db, production_id)

    active_render = db.execute(
        select(ProductionJob).where(
            ProductionJob.production_id == production_id,
            ProductionJob.job_type == "render",
            ProductionJob.status.in_(("queued", "running")),
        )
    ).scalar_one_or_none()
    if active_render is not None:
        raise ConflictError(
            f"Production #{production_id} already has an active render job (#{active_render.id}, status='{active_render.status}')."
        )

    eff_review_id = vision_review_id
    eff_plan_id = analysis_plan_id if analysis_plan_id is not None else production.analysis_plan_id

    if eff_review_id is not None:
        review = db.get(VisionReview, eff_review_id)
        if review is None:
            raise NotFoundError(f"VisionReview {eff_review_id} not found.")
        try:
            _resolve_approved_segments_from_review(db, review)
        except JobHandlerError as exc:
            raise ValidationError(exc.message) from exc
    elif eff_plan_id is not None:
        plan = db.get(AnalysisPlan, eff_plan_id)
        if plan is None:
            raise NotFoundError(f"Analysis plan {eff_plan_id} not found.")
        if plan.project_id is not None and plan.project_id != production.project_id:
            raise ValidationError(
                f"Analysis plan {eff_plan_id} does not belong to project {production.project_id}."
            )
        try:
            _resolve_approved_segments_from_plan(plan)
        except JobHandlerError as exc:
            raise ValidationError(exc.message) from exc
        production.analysis_plan_id = plan.id
    else:
        raise ValidationError(
            "An approved analysis_plan_id or vision_review_id is required to start rendering."
        )

    deliverable = (
        get_deliverable(db, production.deliverable_id) if production.deliverable_id else None
    )
    try:
        resolved_profile = resolve_render_profile(
            profile,
            dict(profile_overrides) if profile_overrides else None,
            deliverable=deliverable,
        )
    except JobHandlerError as exc:
        raise ValidationError(exc.message) from exc

    if resolved_profile.key not in RENDER_PROFILES:
        raise ValidationError(f"Unknown render profile '{resolved_profile.key}'.")

    clean_ext = output_extension.strip().lower()
    if not clean_ext.startswith("."):
        clean_ext = f".{clean_ext}"
    if clean_ext not in {".mp4", ".mov", ".mkv"}:
        raise ValidationError("output_extension must be '.mp4', '.mov', or '.mkv'.")

    existing_max_order = db.execute(
        select(func.max(ProductionJob.sort_order)).where(
            ProductionJob.production_id == production_id
        )
    ).scalar()
    sort_order = (int(existing_max_order) if existing_max_order is not None else -1) + 1
    job_key = f"render-{production_id}-{uuid.uuid4().hex[:10]}"

    payload_json: dict[str, object] = {
        "profile": resolved_profile.key,
        "output_extension": clean_ext,
        "cleanup_workspace": bool(cleanup_workspace),
        "force_rerender": bool(force_rerender),
    }
    if profile_overrides:
        payload_json["profile_overrides"] = dict(profile_overrides)
    if eff_review_id is not None:
        payload_json["vision_review_id"] = eff_review_id
    if eff_plan_id is not None:
        payload_json["analysis_plan_id"] = eff_plan_id

    job = ProductionJob(
        production_id=production_id,
        job_key=job_key,
        job_type="render",
        status="queued",
        sort_order=sort_order,
        priority=int(priority),
        max_attempts=max(1, min(int(max_attempts), 5)),
        progress_pct=0,
        payload_json=payload_json,
    )
    db.add(job)

    production.status = "queued"
    production.progress_pct = 0
    production.error_message = None
    production.completed_at = None

    if eff_review_id is not None:
        rev = db.get(VisionReview, eff_review_id)
        if rev is not None:
            rev.render_status = "queued"
            rev.production_id = production.id

    db.commit()
    return get_production_job(db, job.id)


def cancel_production_job(db: Session, job_id: int) -> ProductionJob:
    """Cooperatively cancel a queued or running production job."""
    from datetime import datetime, timezone

    job = get_production_job(db, job_id)
    if job.status not in {"queued", "running"}:
        raise ConflictError(
            f"Job #{job_id} cannot be cancelled from status '{job.status}'."
        )
    now = datetime.now(timezone.utc)
    job.status = "cancelled"
    job.completed_at = now
    job.last_error = "Cancelled by user."

    if job.job_type == "render":
        prod = db.get(Production, job.production_id)
        if prod is not None and prod.status in {"queued", "running", "paused"}:
            prod.status = "cancelled"
            prod.completed_at = now
            prod.error_message = "Render cancelled by user."

    db.commit()
    return get_production_job(db, job_id)


def retry_production_job(db: Session, job_id: int) -> ProductionJob:
    """Requeue a failed or cancelled production job without duplicating records."""
    job = get_production_job(db, job_id)
    if job.status not in {"failed", "cancelled"}:
        raise ConflictError(
            f"Job #{job_id} can only be retried from 'failed' or 'cancelled' status (current: '{job.status}')."
        )
    attempts_used = len(job.attempts)
    if attempts_used >= job.max_attempts:
        job.max_attempts = attempts_used + 1

    job.status = "queued"
    job.progress_pct = 0
    job.started_at = None
    job.completed_at = None
    job.last_error = None

    if job.job_type == "render":
        prod = db.get(Production, job.production_id)
        if prod is not None:
            prod.status = "queued"
            prod.progress_pct = 0
            prod.completed_at = None
            prod.error_message = None

    db.commit()
    return get_production_job(db, job_id)

