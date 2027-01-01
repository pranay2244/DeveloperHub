from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timezone
import hashlib
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.calendar.models.event import CalendarEvent, normalize_utc
from app.modules.calendar.services import event_service as calendar_event_service
from app.modules.codeacademy.models import (
    ContentPiece,
    ProductionRun,
    WorkflowActivityEvent,
    WorkflowInstance,
)
from app.modules.codeacademy.schemas.content import (
    ContentPieceUpdate,
    ProductionRunCreate,
    ProductionRunUpdate,
)
from app.modules.codeacademy.schemas.workflow import WorkflowStageInstanceUpdate
from app.modules.codeacademy.services import content_service, workflow_service
from app.modules.codeacademy.services.exceptions import (
    ConflictError as CodeAcademyConflictError,
    NotFoundError as CodeAcademyNotFoundError,
)
from app.modules.gamecut.models import (
    Deliverable,
    Production,
    ProductionJob,
    Project,
    VisionReview,
    YouTubeUpload,
)
from app.modules.gamecut.models.publishing import YOUTUBE_UPLOAD_ACTIVE_STATUSES
from app.modules.gamecut.schemas.production import ProductionCreate, ProductionJobCreate
from app.modules.gamecut.schemas.projects import (
    DeliverableUpdate,
    ProjectUpdate,
)
from app.modules.gamecut.schemas.reviews import VisionReviewCreate
from app.modules.gamecut.services import production_service, project_service, review_service
from app.modules.gamecut.services.exceptions import NotFoundError as GameCutNotFoundError
from app.modules.pipeline.models import PipelineLink
from app.modules.pipeline.schemas.orchestration import (
    PipelineAiPlanRequest,
    PipelineInitiateRequest,
    PipelinePublishRequest,
    PipelineVisionReviewCreateRequest,
)
from app.modules.pipeline.services.exceptions import (
    PipelineConflictError,
    PipelineNotFoundError,
    PipelineServiceUnavailableError,
    PipelineValidationError,
)

PIPELINE_CALENDAR_SOURCE_TYPE = "pipeline_run"
DELIVERABLE_CALENDAR_SOURCE_TYPE = "deliverable"
VISION_REVIEW_CALENDAR_SOURCE_TYPE = "vision_review"

_CONTENT_TYPE_TO_DELIVERABLE: dict[str, tuple[str, str]] = {
    "long_form": ("full_video", "16:9"),
    "short": ("short", "9:16"),
    "demo": ("full_video", "16:9"),
}

_PUBLISH_READY_REVIEW_LIFECYCLES: frozenset[str] = frozenset(
    {"approved", "rendering", "rendered"}
)
_PRESERVED_RUN_STATUSES: frozenset[str] = frozenset({"paused", "cancelled"})


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _get_content_piece_or_404(db: Session, content_piece_id: int) -> ContentPiece:
    try:
        return content_service.get_content_piece(db, content_piece_id)
    except CodeAcademyNotFoundError as exc:
        raise PipelineNotFoundError(exc.message) from exc


def _get_run_or_404(db: Session, run_id: int) -> ProductionRun:
    try:
        return content_service.get_production_run(db, run_id)
    except CodeAcademyNotFoundError as exc:
        raise PipelineNotFoundError(exc.message) from exc


def _get_workflow_or_none(db: Session, run_id: int) -> WorkflowInstance | None:
    try:
        return workflow_service.get_workflow_for_production_run(db, run_id)
    except CodeAcademyNotFoundError:
        return None


def _get_project_or_none(db: Session, project_id: int | None) -> Project | None:
    if project_id is None:
        return None
    try:
        return project_service.get_project(db, project_id)
    except GameCutNotFoundError:
        return None


def _get_deliverable_or_none(db: Session, deliverable_id: int | None) -> Deliverable | None:
    if deliverable_id is None:
        return None
    try:
        return project_service.get_deliverable(db, deliverable_id)
    except GameCutNotFoundError:
        return None


def _get_review_or_none(db: Session, review_id: int | None) -> VisionReview | None:
    if review_id is None:
        return None
    try:
        return review_service.get_review(db, review_id)
    except GameCutNotFoundError:
        return None


def _find_review_for_deliverable(db: Session, deliverable_id: int | None) -> VisionReview | None:
    if deliverable_id is None:
        return None
    review_id = db.execute(
        select(VisionReview.id)
        .where(VisionReview.deliverable_id == deliverable_id)
        .order_by(VisionReview.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    return _get_review_or_none(db, review_id)


def _list_run_links(db: Session, run_id: int) -> list[PipelineLink]:
    stmt = (
        select(PipelineLink)
        .where(PipelineLink.production_run_id == run_id)
        .order_by(PipelineLink.id.asc())
    )
    return list(db.execute(stmt).scalars().all())


def _find_primary_link(links: list[PipelineLink]) -> PipelineLink | None:
    for link in links:
        if link.role == "primary":
            return link
    return None


def _has_activity_event(db: Session, *, workflow_id: int, event_type: str) -> bool:
    stmt = (
        select(WorkflowActivityEvent.id)
        .where(
            WorkflowActivityEvent.workflow_instance_id == workflow_id,
            WorkflowActivityEvent.event_type == event_type,
        )
        .limit(1)
    )
    return db.execute(stmt).scalar_one_or_none() is not None


def _append_activity(
    db: Session,
    *,
    workflow_id: int,
    event_type: str,
    actor_type: str,
    actor_name: str | None,
    message: str,
    stage_instance_id: int | None = None,
) -> None:
    db.add(
        WorkflowActivityEvent(
            workflow_instance_id=workflow_id,
            stage_instance_id=stage_instance_id,
            event_type=event_type,
            actor_type=actor_type,
            actor_name=actor_name,
            message=message,
        )
    )


def compute_workflow_rollup_status(stages: Iterable[Any]) -> str:
    """Deterministically roll up stage instance statuses into an overall workflow status."""
    stage_list = list(stages)
    if not stage_list:
        return "pending"

    statuses = {s.status for s in stage_list}
    if "failed" in statuses:
        return "failed"
    if "in_progress" in statuses or "awaiting_approval" in statuses:
        return "in_progress"

    required = [s for s in stage_list if s.is_required]
    target_stages = required if required else stage_list
    optional_stages = [s for s in stage_list if not s.is_required]

    if all(s.status == "completed" for s in target_stages) and all(
        s.status in {"completed", "skipped"} for s in optional_stages
    ):
        return "completed"

    if "completed" in statuses or "skipped" in statuses:
        return "in_progress"

    return "pending"


def evaluate_publish_blockers(
    *,
    workflow: WorkflowInstance | None,
    deliverable: Deliverable | None,
    vision_review: VisionReview | None,
    exclude_stage_instance_id: int | None = None,
) -> list[str]:
    """Return human-readable reasons why publishing must currently be blocked."""
    blockers: list[str] = []

    if deliverable is None:
        blockers.append("No GameCut deliverable is linked to this production run.")

    if vision_review is not None:
        edit_summary = review_service.compute_edit_summary(list(vision_review.proposed_edits))
        if edit_summary["pending"] > 0:
            blockers.append(
                f"Vision Review {vision_review.id} has {edit_summary['pending']} pending edit(s)."
            )
        if vision_review.lifecycle_status not in _PUBLISH_READY_REVIEW_LIFECYCLES:
            blockers.append(
                f"Vision Review {vision_review.id} is in status '{vision_review.lifecycle_status}' "
                "and must be approved before publishing."
            )

    if workflow is not None:
        unapproved = sorted(
            stage.stage_key
            for stage in workflow.stage_instances
            if stage.requires_approval
            and stage.is_required
            and stage.status != "completed"
            and (exclude_stage_instance_id is None or stage.id != exclude_stage_instance_id)
        )
        if unapproved:
            blockers.append(
                f"Required approval stage(s) not completed: {', '.join(unapproved)}."
            )

    return blockers


def _sync_workflow_and_run_status(
    db: Session,
    *,
    run: ProductionRun,
    workflow: WorkflowInstance,
) -> str:
    rollup = compute_workflow_rollup_status(workflow.stage_instances)
    if workflow.status != rollup:
        workflow.status = rollup
        db.commit()
        db.refresh(workflow)

    if run.status in _PRESERVED_RUN_STATUSES:
        return rollup

    updates: dict[str, Any] = {}
    if run.status != rollup:
        updates["status"] = rollup

    now = _utcnow()
    if rollup == "in_progress" and run.started_at is None:
        updates["started_at"] = now
    elif rollup == "completed":
        if run.started_at is None:
            updates["started_at"] = now
        if run.completed_at is None:
            started_utc = normalize_utc(updates.get("started_at", run.started_at)) or now
            updates["completed_at"] = max(now, started_utc)

    if updates:
        content_service.update_production_run(db, run.id, ProductionRunUpdate(**updates))
    return rollup


def _collect_calendar_events(
    db: Session,
    *,
    run_id: int,
    deliverable_id: int | None,
    vision_review_id: int | None,
) -> list[CalendarEvent]:
    sources: list[tuple[str, str]] = [(PIPELINE_CALENDAR_SOURCE_TYPE, str(run_id))]
    if deliverable_id is not None:
        sources.append((DELIVERABLE_CALENDAR_SOURCE_TYPE, str(deliverable_id)))
    if vision_review_id is not None:
        sources.append((VISION_REVIEW_CALENDAR_SOURCE_TYPE, str(vision_review_id)))

    seen_ids: set[int] = set()
    events: list[CalendarEvent] = []
    for source_type, source_id in sources:
        items, _ = calendar_event_service.list_source_events(
            db,
            source_type,
            source_id,
            limit=200,
            offset=0,
        )
        for ev in items:
            if ev.id not in seen_ids:
                seen_ids.add(ev.id)
                events.append(ev)

    events.sort(
        key=lambda ev: (
            normalize_utc(ev.start_at) or datetime.min.replace(tzinfo=timezone.utc),
            ev.id,
        )
    )
    return events


def _build_run_view_dict(
    db: Session,
    *,
    piece: ContentPiece,
    run: ProductionRun,
) -> dict[str, Any]:
    links = _list_run_links(db, run.id)
    primary_link = _find_primary_link(links)
    workflow = _get_workflow_or_none(db, run.id)
    project = _get_project_or_none(db, primary_link.gamecut_project_id if primary_link else None)
    deliverable = _get_deliverable_or_none(
        db, primary_link.gamecut_deliverable_id if primary_link else None
    )

    vision_review = _get_review_or_none(
        db, primary_link.vision_review_id if primary_link else None
    )
    if vision_review is None and deliverable is not None:
        vision_review = _find_review_for_deliverable(db, deliverable.id)

    calendar_events = _collect_calendar_events(
        db,
        run_id=run.id,
        deliverable_id=deliverable.id if deliverable is not None else None,
        vision_review_id=vision_review.id if vision_review is not None else None,
    )

    rollup = (
        compute_workflow_rollup_status(workflow.stage_instances)
        if workflow is not None
        else run.status
    )
    blockers = evaluate_publish_blockers(
        workflow=workflow,
        deliverable=deliverable,
        vision_review=vision_review,
    )
    if deliverable is not None and deliverable.lifecycle == "published":
        blockers.append(f"Deliverable {deliverable.id} is already published.")

    return {
        "content_piece": piece,
        "production_run": run,
        "workflow": workflow_service.serialize_workflow_instance(workflow) if workflow else None,
        "workflow_rollup_status": rollup,
        "primary_link": primary_link,
        "links": links,
        "project": project,
        "deliverable": deliverable,
        "vision_review": (
            review_service.serialize_review_summary(vision_review) if vision_review else None
        ),
        "calendar_events": calendar_events,
        "can_publish": len(blockers) == 0,
        "publish_blockers": blockers,
    }


def build_run_view(db: Session, run_id: int) -> dict[str, Any]:
    """Return the unified read-only pipeline projection for a ProductionRun."""
    run = _get_run_or_404(db, run_id)
    piece = _get_content_piece_or_404(db, run.content_piece_id)
    return _build_run_view_dict(db, piece=piece, run=run)


def build_content_piece_view(db: Session, content_piece_id: int) -> dict[str, Any]:
    """Return all orchestrated production run projections for a ContentPiece."""
    piece = _get_content_piece_or_404(db, content_piece_id)
    runs, total = content_service.list_production_runs(
        db,
        content_piece_id,
        limit=200,
        offset=0,
    )
    return {
        "content_piece": piece,
        "runs": [_build_run_view_dict(db, piece=piece, run=run) for run in runs],
        "total_runs": total,
    }


def _resolve_workflow_template_id(
    db: Session,
    *,
    content_type: str,
    requested_template_id: int | None,
) -> int:
    if requested_template_id is not None:
        try:
            template = workflow_service.get_workflow_template(db, requested_template_id)
        except CodeAcademyNotFoundError as exc:
            raise PipelineNotFoundError(exc.message) from exc
        if not template.is_active:
            raise PipelineValidationError(
                f"Workflow template {requested_template_id} is not active."
            )
        if template.content_type != content_type:
            raise PipelineValidationError(
                f"Workflow template {requested_template_id} targets content type "
                f"'{template.content_type}', expected '{content_type}'."
            )
        return template.id

    templates, _ = workflow_service.list_workflow_templates(
        db,
        content_type=content_type,
        is_active=True,
        limit=1,
        offset=0,
    )
    if not templates:
        raise PipelineValidationError(
            f"No active workflow template found for content type '{content_type}'."
        )
    return templates[0].id


def _find_project_by_slug(db: Session, slug: str) -> Project | None:
    return db.execute(select(Project).where(Project.slug == slug)).scalar_one_or_none()


def _find_reusable_deliverable(
    db: Session,
    *,
    project_id: int,
    deliverable_type: str,
    aspect_ratio: str,
    title: str,
    excluded_ids: set[int],
) -> Deliverable | None:
    stmt = (
        select(Deliverable)
        .where(
            Deliverable.project_id == project_id,
            Deliverable.deliverable_type == deliverable_type,
            Deliverable.aspect_ratio == aspect_ratio,
        )
        .order_by(Deliverable.sort_order.asc(), Deliverable.id.asc())
    )
    if excluded_ids:
        stmt = stmt.where(Deliverable.id.not_in(excluded_ids))
    candidates = list(db.execute(stmt).scalars().all())
    if not candidates:
        return None
    for candidate in candidates:
        if candidate.title == title:
            return candidate
    return candidates[0]


def _ensure_gamecut_and_primary_link(
    db: Session,
    *,
    piece: ContentPiece,
    run: ProductionRun,
    existing_links: list[PipelineLink],
    primary_link: PipelineLink | None,
    payload: PipelineInitiateRequest,
) -> tuple[int, int, bool]:
    """Atomically ensure Project, primary Deliverable, and PipelineLink exist.

    Returns ``(project_id, deliverable_id, mutated)`` where ``mutated`` is ``False``
    when an already-complete link was adopted (including after a concurrent race).
    """
    piece_id = piece.id
    run_id = run.id
    run_number = run.run_number
    project_slug = f"ca-cp{piece_id}-r{run_number}-run{run_id}"
    project_name = payload.project_name or f"{piece.title} (Run {run_number})"
    deliverable_type, aspect_ratio = _CONTENT_TYPE_TO_DELIVERABLE[piece.content_type]
    deliverable_title = payload.deliverable_title or piece.title
    non_primary_deliverable_ids = {
        link.gamecut_deliverable_id
        for link in existing_links
        if link.role != "primary" and link.gamecut_deliverable_id is not None
    }

    deliverable = _get_deliverable_or_none(
        db, primary_link.gamecut_deliverable_id if primary_link else None
    )
    project = _get_project_or_none(db, primary_link.gamecut_project_id if primary_link else None)
    if project is None and deliverable is not None:
        project = _get_project_or_none(db, deliverable.project_id)
    if project is None:
        project = _find_project_by_slug(db, project_slug)

    if (
        primary_link is not None
        and project is not None
        and deliverable is not None
        and primary_link.gamecut_project_id == project.id
        and primary_link.gamecut_deliverable_id == deliverable.id
    ):
        return project.id, deliverable.id, False

    try:
        created_project = False
        if project is None:
            project = Project(
                name=project_name,
                slug=project_slug,
                description=piece.description,
                status="draft",
                target_publish_at=payload.target_publish_at,
            )
            db.add(project)
            created_project = True
            db.flush()

        if deliverable is None and not created_project:
            deliverable = _find_reusable_deliverable(
                db,
                project_id=project.id,
                deliverable_type=deliverable_type,
                aspect_ratio=aspect_ratio,
                title=deliverable_title,
                excluded_ids=non_primary_deliverable_ids,
            )

        if deliverable is None:
            deliverable = Deliverable(
                project_id=project.id,
                title=deliverable_title,
                deliverable_type=deliverable_type,
                description=piece.description,
                aspect_ratio=aspect_ratio,
                target_duration_seconds=piece.target_duration_seconds,
                lifecycle="planned",
                platform="youtube",
                scheduled_for=payload.target_publish_at,
            )
            db.add(deliverable)
            db.flush()

        if primary_link is None:
            primary_link = PipelineLink(
                content_piece_id=piece_id,
                production_run_id=run_id,
                gamecut_project_id=project.id,
                gamecut_deliverable_id=deliverable.id,
                role="primary",
            )
            db.add(primary_link)
        else:
            primary_link.gamecut_project_id = project.id
            primary_link.gamecut_deliverable_id = deliverable.id

        project_id = project.id
        deliverable_id = deliverable.id
        db.commit()
        return project_id, deliverable_id, True
    except IntegrityError as exc:
        db.rollback()
        raced_links = _list_run_links(db, run_id)
        raced_primary = _find_primary_link(raced_links)
        if (
            raced_primary is not None
            and raced_primary.gamecut_project_id is not None
            and raced_primary.gamecut_deliverable_id is not None
        ):
            raced_project = _get_project_or_none(db, raced_primary.gamecut_project_id)
            raced_deliverable = _get_deliverable_or_none(db, raced_primary.gamecut_deliverable_id)
            if raced_project is not None and raced_deliverable is not None:
                return raced_project.id, raced_deliverable.id, False
        raise PipelineConflictError(
            f"Primary pipeline link already exists for production run {run_id}."
        ) from exc
    except Exception:
        db.rollback()
        raise


def _ensure_optional_calendar_events(
    db: Session,
    *,
    piece: ContentPiece,
    run: ProductionRun,
    payload: PipelineInitiateRequest,
) -> int:
    """Idempotently ensure requested production/publishing Calendar events exist for this run."""
    existing_events, _ = calendar_event_service.list_source_events(
        db,
        PIPELINE_CALENDAR_SOURCE_TYPE,
        str(run.id),
        limit=200,
        offset=0,
    )
    existing_types = {ev.event_type for ev in existing_events}
    total_events = len(existing_events)

    if payload.schedule_start_at is not None and "production" not in existing_types:
        ev = calendar_event_service.create_source_event(
            db,
            source_type=PIPELINE_CALENDAR_SOURCE_TYPE,
            source_id=str(run.id),
            title=f"Production: {piece.title} (Run {run.run_number})",
            description=payload.notes,
            service="developerhub",
            event_type="production",
            status="scheduled",
            start_at=payload.schedule_start_at,
            end_at=payload.schedule_end_at,
            all_day=payload.all_day,
            timezone=payload.timezone,
            metadata_json={
                "content_piece_id": piece.id,
                "production_run_id": run.id,
                "run_number": run.run_number,
            },
        )
        if ev.id not in {item.id for item in existing_events}:
            total_events += 1
        existing_types.add("production")

    if payload.target_publish_at is not None and "publishing" not in existing_types:
        ev = calendar_event_service.create_source_event(
            db,
            source_type=PIPELINE_CALENDAR_SOURCE_TYPE,
            source_id=str(run.id),
            title=f"Publish: {piece.title} (Run {run.run_number})",
            description=payload.notes,
            service="developerhub",
            event_type="publishing",
            status="scheduled",
            start_at=payload.target_publish_at,
            all_day=payload.all_day,
            timezone=payload.timezone,
            metadata_json={
                "content_piece_id": piece.id,
                "production_run_id": run.id,
                "run_number": run.run_number,
            },
        )
        if ev.id not in {item.id for item in existing_events}:
            total_events += 1
        existing_types.add("publishing")

    return total_events


def initiate_production(
    db: Session,
    content_piece_id: int,
    payload: PipelineInitiateRequest,
) -> tuple[dict[str, Any], bool]:
    """Initiate a production pipeline for a ContentPiece (idempotent per ProductionRun).

    Retries for an existing ProductionRun recover missing GameCut/PipelineLink bindings
    without duplicating projects or deliverables and idempotently reconcile ContentPiece
    status, Calendar source events, and the ``pipeline_initiated`` activity event.

    Returns ``(view_dict, created)`` where ``created`` is ``False`` on an idempotent replay.
    """
    piece = _get_content_piece_or_404(db, content_piece_id)

    # Resolve any existing ProductionRun referenced explicitly by id or run_number.
    run: ProductionRun | None = None
    if payload.production_run_id is not None:
        run = _get_run_or_404(db, payload.production_run_id)
        if run.content_piece_id != piece.id:
            raise PipelineValidationError(
                f"Production run {run.id} does not belong to content piece {piece.id}."
            )
        if payload.run_number is not None and run.run_number != payload.run_number:
            raise PipelineValidationError(
                f"Production run {run.id} has run_number {run.run_number}, "
                f"expected {payload.run_number}."
            )
    elif payload.run_number is not None:
        run = db.execute(
            select(ProductionRun).where(
                ProductionRun.content_piece_id == piece.id,
                ProductionRun.run_number == payload.run_number,
            )
        ).scalar_one_or_none()

    existing_links = _list_run_links(db, run.id) if run is not None else []
    primary_link = _find_primary_link(existing_links)
    workflow = _get_workflow_or_none(db, run.id) if run is not None else None

    # Validate template BEFORE creating any new records so failures leave zero orphans.
    template_id: int | None = None
    if workflow is None:
        template_id = _resolve_workflow_template_id(
            db,
            content_type=piece.content_type,
            requested_template_id=payload.template_id,
        )

    created_core = False
    if run is None:
        run = content_service.create_production_run(
            db,
            piece.id,
            ProductionRunCreate(
                run_number=payload.run_number,
                status="pending",
                notes=payload.notes,
            ),
        )
        created_core = True

    if workflow is None:
        assert template_id is not None
        try:
            workflow = workflow_service.create_workflow_for_production_run(db, run.id, template_id)
            created_core = True
        except CodeAcademyConflictError:
            workflow = _get_workflow_or_none(db, run.id)
            if workflow is None:
                raise

    project_id, deliverable_id, link_mutated = _ensure_gamecut_and_primary_link(
        db,
        piece=piece,
        run=run,
        existing_links=existing_links,
        primary_link=primary_link,
        payload=payload,
    )
    if link_mutated:
        created_core = True

    # Reload scalars/entities cleanly after any commit/rollback boundary.
    piece = _get_content_piece_or_404(db, content_piece_id)
    run = _get_run_or_404(db, run.id)
    workflow = _get_workflow_or_none(db, run.id)

    # Always reconcile required side effects idempotently, even on replay of a linked run.
    if piece.status in {"idea", "planned"}:
        piece = content_service.update_content_piece(
            db,
            piece.id,
            ContentPieceUpdate(status="in_production"),
        )

    calendar_event_count = _ensure_optional_calendar_events(
        db,
        piece=piece,
        run=run,
        payload=payload,
    )

    if workflow is not None and not _has_activity_event(
        db,
        workflow_id=workflow.id,
        event_type="pipeline_initiated",
    ):
        calendar_note = (
            f" Linked {calendar_event_count} calendar event(s)."
            if calendar_event_count
            else ""
        )
        _append_activity(
            db,
            workflow_id=workflow.id,
            event_type="pipeline_initiated",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Initiated production pipeline for content piece {piece.id} (run {run.run_number}): "
                f"project {project_id}, deliverable {deliverable_id}.{calendar_note}"
            ),
        )
        try:
            db.commit()
        except Exception:
            db.rollback()
            raise

    return _build_run_view_dict(db, piece=piece, run=run), created_core


def create_vision_review_for_run(
    db: Session,
    run_id: int,
    payload: PipelineVisionReviewCreateRequest,
) -> dict[str, Any]:
    """Create and link a GameCut VisionReview for an orchestrated ProductionRun."""
    run = _get_run_or_404(db, run_id)
    piece = _get_content_piece_or_404(db, run.content_piece_id)
    links = _list_run_links(db, run.id)
    primary_link = _find_primary_link(links)

    if primary_link is None or primary_link.gamecut_project_id is None:
        raise PipelineValidationError(
            f"Production run {run.id} is not linked to a GameCut project."
        )
    if primary_link.gamecut_deliverable_id is None:
        raise PipelineValidationError(
            f"Production run {run.id} is not linked to a GameCut deliverable."
        )
    if primary_link.vision_review_id is not None:
        raise PipelineConflictError(
            f"Production run {run.id} already has linked Vision Review {primary_link.vision_review_id}."
        )

    existing_for_deliverable = _find_review_for_deliverable(db, primary_link.gamecut_deliverable_id)
    if existing_for_deliverable is not None:
        raise PipelineConflictError(
            f"Deliverable {primary_link.gamecut_deliverable_id} already has "
            f"Vision Review {existing_for_deliverable.id}."
        )

    project_id = primary_link.gamecut_project_id
    deliverable_id = primary_link.gamecut_deliverable_id

    project_recordings = project_service.list_project_recordings(db, project_id)
    if not project_recordings:
        raise PipelineValidationError(
            f"Project {project_id} has no attached recordings to create a Vision Review."
        )

    attached_ids = {rec_link.recording_id for rec_link in project_recordings}
    if payload.recording_ids is not None:
        invalid_ids = [rid for rid in payload.recording_ids if rid not in attached_ids]
        if invalid_ids:
            raise PipelineValidationError(
                f"Recording(s) not attached to project {project_id}: "
                f"{', '.join(str(rid) for rid in invalid_ids)}."
            )
        selected_recording_ids = list(payload.recording_ids)
    else:
        selected_recording_ids = [rec_link.recording_id for rec_link in project_recordings]

    review_name = payload.name or f"{piece.title} — Run {run.run_number} Review"
    review = review_service.create_review(
        db,
        VisionReviewCreate(
            name=review_name,
            recording_ids=selected_recording_ids,
            ai_review_enabled=payload.ai_review_enabled,
            instructions=payload.instructions,
            project_id=project_id,
            deliverable_id=deliverable_id,
            scheduled_upload_at=payload.scheduled_upload_at,
        ),
        # This legacy orchestration path owns its AI plan via the ProductionJob pipeline endpoint.
        enqueue_ai_jobs=False,
    )

    primary_link.vision_review_id = review.id
    db.commit()

    if primary_link.gamecut_production_id is not None and review.production_id is None:
        review_service.set_ai_analysis_state(
            db,
            review.id,
            status=review.ai_analysis_status,
            production_id=primary_link.gamecut_production_id,
        )

    project = _get_project_or_none(db, project_id)
    if project is not None and project.status in {"draft", "active"}:
        project_service.update_project(db, project_id, ProjectUpdate(status="in_review"))

    deliverable = _get_deliverable_or_none(db, deliverable_id)
    if deliverable is not None and deliverable.lifecycle == "planned":
        project_service.update_deliverable(
            db,
            deliverable_id,
            DeliverableUpdate(lifecycle="in_review"),
        )

    workflow = _get_workflow_or_none(db, run.id)
    if workflow is not None:
        _append_activity(
            db,
            workflow_id=workflow.id,
            event_type="vision_review_linked",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Created and linked Vision Review {review.id} ('{review.name}') "
                f"with {len(selected_recording_ids)} recording(s)."
            ),
        )
        db.commit()

    return _build_run_view_dict(db, piece=piece, run=run)


def update_run_stage(
    db: Session,
    run_id: int,
    stage_instance_id: int,
    payload: WorkflowStageInstanceUpdate,
) -> dict[str, Any]:
    """Advance a workflow stage using CodeAcademy's engine and roll up run status."""
    run = _get_run_or_404(db, run_id)
    piece = _get_content_piece_or_404(db, run.content_piece_id)
    workflow = _get_workflow_or_none(db, run.id)
    if workflow is None:
        raise PipelineNotFoundError(f"No workflow instance found for production run {run.id}.")

    try:
        stage = workflow_service.get_stage_instance(db, workflow.id, stage_instance_id)
    except CodeAcademyNotFoundError as exc:
        raise PipelineNotFoundError(exc.message) from exc

    if (
        stage.stage_key == "publishing"
        and "status" in payload.model_fields_set
        and payload.status in {"in_progress", "completed"}
    ):
        links = _list_run_links(db, run.id)
        primary_link = _find_primary_link(links)
        deliverable = _get_deliverable_or_none(
            db, primary_link.gamecut_deliverable_id if primary_link else None
        )
        vision_review = _get_review_or_none(
            db, primary_link.vision_review_id if primary_link else None
        )
        if vision_review is None and deliverable is not None:
            vision_review = _find_review_for_deliverable(db, deliverable.id)

        blockers = evaluate_publish_blockers(
            workflow=workflow,
            deliverable=deliverable,
            vision_review=vision_review,
            exclude_stage_instance_id=stage.id,
        )
        if blockers:
            raise PipelineValidationError(
                "Cannot advance publishing stage: " + " ".join(blockers)
            )

    workflow_service.update_stage_instance(db, workflow.id, stage_instance_id, payload)
    refreshed_workflow = workflow_service.get_workflow_instance(db, workflow.id)
    refreshed_run = _get_run_or_404(db, run.id)
    _sync_workflow_and_run_status(db, run=refreshed_run, workflow=refreshed_workflow)

    refreshed_run = _get_run_or_404(db, run.id)
    return _build_run_view_dict(db, piece=piece, run=refreshed_run)


def _complete_publishing_calendar_events(
    db: Session,
    *,
    run_id: int,
    deliverable_id: int,
    vision_review_id: int | None,
    external_url: str,
) -> list[int]:
    completed_ids: list[int] = []
    sources: list[tuple[str, str]] = [
        (PIPELINE_CALENDAR_SOURCE_TYPE, str(run_id)),
        (DELIVERABLE_CALENDAR_SOURCE_TYPE, str(deliverable_id)),
    ]
    if vision_review_id is not None:
        sources.append((VISION_REVIEW_CALENDAR_SOURCE_TYPE, str(vision_review_id)))

    seen_ids: set[int] = set()
    for source_type, source_id in sources:
        events, _ = calendar_event_service.list_source_events(
            db,
            source_type,
            source_id,
            limit=200,
            offset=0,
        )
        for ev in events:
            if ev.id in seen_ids:
                continue
            seen_ids.add(ev.id)
            if ev.event_type == "publishing" and ev.status == "scheduled":
                calendar_event_service.update_source_event(
                    db,
                    source_type=source_type,
                    source_id=source_id,
                    event_id=ev.id,
                    updates={"status": "completed", "external_url": external_url},
                )
                completed_ids.append(ev.id)
    return completed_ids


def _try_complete_publishing_stage(
    db: Session,
    *,
    workflow: WorkflowInstance,
    actor_type: str,
    actor_name: str | None,
    external_url: str,
) -> None:
    publishing_stage = next(
        (s for s in workflow.stage_instances if s.stage_key == "publishing"),
        None,
    )
    if publishing_stage is None or publishing_stage.status == "completed":
        return

    # Never bypass approval requirements on a publishing stage.
    if publishing_stage.requires_approval and publishing_stage.status != "awaiting_approval":
        return

    if publishing_stage.status in {"pending", "failed", "skipped"}:
        workflow_service.update_stage_instance(
            db,
            workflow.id,
            publishing_stage.id,
            WorkflowStageInstanceUpdate(
                status="in_progress",
                actor_type=actor_type,
                actor_name=actor_name,
                message=f"Publishing recorded for {external_url}.",
            ),
        )
        publishing_stage = workflow_service.get_stage_instance(
            db, workflow.id, publishing_stage.id
        )

    if publishing_stage.status in {"in_progress", "awaiting_approval"}:
        workflow_service.update_stage_instance(
            db,
            workflow.id,
            publishing_stage.id,
            WorkflowStageInstanceUpdate(
                status="completed",
                actor_type=actor_type,
                actor_name=actor_name,
                message=f"Published deliverable at {external_url}.",
            ),
        )


def publish_run_deliverable(
    db: Session,
    run_id: int,
    payload: PipelinePublishRequest,
) -> dict[str, Any]:
    """Manually record publishing completion after enforcing review and approval gates."""
    run = _get_run_or_404(db, run_id)
    piece = _get_content_piece_or_404(db, run.content_piece_id)
    links = _list_run_links(db, run.id)
    primary_link = _find_primary_link(links)

    if payload.deliverable_id is not None:
        target_link = next(
            (link for link in links if link.gamecut_deliverable_id == payload.deliverable_id),
            None,
        )
        if target_link is None:
            raise PipelineValidationError(
                f"Deliverable {payload.deliverable_id} is not linked to production run {run.id}."
            )
    else:
        target_link = primary_link

    if target_link is None or target_link.gamecut_deliverable_id is None:
        raise PipelineValidationError(
            f"Production run {run.id} is not linked to a GameCut deliverable."
        )

    deliverable = _get_deliverable_or_none(db, target_link.gamecut_deliverable_id)
    if deliverable is None:
        raise PipelineNotFoundError(
            f"Deliverable {target_link.gamecut_deliverable_id} not found."
        )
    if deliverable.lifecycle == "published":
        raise PipelineConflictError(f"Deliverable {deliverable.id} is already published.")

    active_upload = db.execute(
        select(YouTubeUpload.id, YouTubeUpload.status)
        .where(
            YouTubeUpload.deliverable_id == deliverable.id,
            YouTubeUpload.status.in_(YOUTUBE_UPLOAD_ACTIVE_STATUSES),
        )
        .limit(1)
    ).first()
    if active_upload is not None:
        raise PipelineConflictError(
            f"Deliverable {deliverable.id} has active YouTube upload {active_upload[0]} "
            f"in status '{active_upload[1]}'. Wait for it to finish or cancel it before manually marking published."
        )

    workflow = _get_workflow_or_none(db, run.id)
    vision_review = _get_review_or_none(db, target_link.vision_review_id)
    if vision_review is None:
        vision_review = _find_review_for_deliverable(db, deliverable.id)

    blockers = evaluate_publish_blockers(
        workflow=workflow,
        deliverable=deliverable,
        vision_review=vision_review,
    )
    if blockers:
        raise PipelineValidationError("Publishing is blocked: " + " ".join(blockers))

    # Ensure completing the publishing stage cannot fail after mutating deliverable state.
    if workflow is not None:
        publishing_stage = next(
            (s for s in workflow.stage_instances if s.stage_key == "publishing"),
            None,
        )
        if publishing_stage is not None and publishing_stage.status != "completed":
            if publishing_stage.requires_approval and publishing_stage.status != "awaiting_approval":
                raise PipelineValidationError(
                    "Publishing is blocked: Stage 'publishing' requires approval and must "
                    "transition through 'awaiting_approval' before publishing."
                )
            prereq_ids = {link.depends_on_stage_instance_id for link in publishing_stage.dependency_links}
            if prereq_ids:
                incomplete_prereqs = sorted(
                    s.stage_key
                    for s in workflow.stage_instances
                    if s.id in prereq_ids and s.status != "completed"
                )
                if incomplete_prereqs:
                    raise PipelineValidationError(
                        "Publishing is blocked: Prerequisite stage(s) for 'publishing' are "
                        f"incomplete: {', '.join(incomplete_prereqs)}."
                    )

    published_at = payload.published_at or _utcnow()
    project_service.update_deliverable(
        db,
        deliverable.id,
        DeliverableUpdate(
            lifecycle="published",
            review_done=True,
            external_url=payload.external_url,
            external_video_id=payload.external_video_id,
            published_at=published_at,
        ),
    )

    if target_link.role == "primary":
        piece = content_service.update_content_piece(
            db,
            piece.id,
            ContentPieceUpdate(status="published"),
        )

    completed_event_ids = _complete_publishing_calendar_events(
        db,
        run_id=run.id,
        deliverable_id=deliverable.id,
        vision_review_id=vision_review.id if vision_review is not None else None,
        external_url=payload.external_url,
    )

    if workflow is not None:
        _try_complete_publishing_stage(
            db,
            workflow=workflow,
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            external_url=payload.external_url,
        )
        refreshed_workflow = workflow_service.get_workflow_instance(db, workflow.id)
        refreshed_run = _get_run_or_404(db, run.id)
        _sync_workflow_and_run_status(db, run=refreshed_run, workflow=refreshed_workflow)

        calendar_note = (
            f" Completed {len(completed_event_ids)} publishing calendar event(s)."
            if completed_event_ids
            else ""
        )
        _append_activity(
            db,
            workflow_id=workflow.id,
            event_type="deliverable_published",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Recorded publish for deliverable {deliverable.id} "
                f"(video '{payload.external_video_id}', {payload.external_url}).{calendar_note}"
            ),
        )
        db.commit()

    refreshed_run = _get_run_or_404(db, run.id)
    return _build_run_view_dict(db, piece=piece, run=refreshed_run)


_PROTECTED_REVIEW_LIFECYCLES_FOR_AI = frozenset({"rendering", "rendered", "archived"})


def enqueue_ai_plan_for_run(
    db: Session,
    run_id: int,
    payload: PipelineAiPlanRequest,
    *,
    settings: Settings,
) -> tuple[dict[str, Any], bool]:
    """Queue an idempotent AI editing-plan ProductionJob for a ProductionRun.

    Fails closed with HTTP 503 when AI is disabled or misconfigured. Never runs
    inference inside the API request handler and never approves or publishes.
    Returns ``(response_dict, queued)`` where ``queued`` is ``False`` on replay.
    """
    config_error = settings.ai_configuration_error()
    if config_error is not None:
        raise PipelineServiceUnavailableError(config_error)

    run = _get_run_or_404(db, run_id)
    piece = _get_content_piece_or_404(db, run.content_piece_id)
    links = _list_run_links(db, run.id)
    primary_link = _find_primary_link(links)

    if primary_link is None or primary_link.gamecut_project_id is None:
        raise PipelineValidationError(
            f"Production run {run.id} is not linked to a GameCut project."
        )
    if primary_link.gamecut_deliverable_id is None:
        raise PipelineValidationError(
            f"Production run {run.id} is not linked to a GameCut deliverable."
        )

    project = _get_project_or_none(db, primary_link.gamecut_project_id)
    if project is None:
        raise PipelineNotFoundError(f"GameCut project {primary_link.gamecut_project_id} not found.")
    deliverable = _get_deliverable_or_none(db, primary_link.gamecut_deliverable_id)
    if deliverable is None:
        raise PipelineNotFoundError(
            f"GameCut deliverable {primary_link.gamecut_deliverable_id} not found."
        )

    project_recordings = project_service.list_project_recordings(db, project.id)
    if not project_recordings:
        raise PipelineValidationError(
            f"Project {project.id} has no attached recordings to plan."
        )
    attached_recording_ids = [rec_link.recording_id for rec_link in project_recordings]
    if payload.recording_id is not None:
        if payload.recording_id not in attached_recording_ids:
            raise PipelineValidationError(
                f"Recording {payload.recording_id} is not attached to project {project.id}."
            )
        recording_id = payload.recording_id
    else:
        recording_id = attached_recording_ids[0]

    # Validate optional linked Vision Review.
    review: VisionReview | None = None
    if payload.vision_review_id is not None:
        review = _get_review_or_none(db, payload.vision_review_id)
        if review is None:
            raise PipelineNotFoundError(f"Vision Review {payload.vision_review_id} not found.")
        if review.project_id is not None and review.project_id != project.id:
            raise PipelineValidationError(
                f"Vision Review {review.id} does not belong to project {project.id}."
            )
        if review.deliverable_id is not None and review.deliverable_id != deliverable.id:
            raise PipelineValidationError(
                f"Vision Review {review.id} does not belong to deliverable {deliverable.id}."
            )
    else:
        review = _get_review_or_none(db, primary_link.vision_review_id)
        if review is None:
            review = _find_review_for_deliverable(db, deliverable.id)

    if review is not None and review.lifecycle_status in _PROTECTED_REVIEW_LIFECYCLES_FOR_AI:
        raise PipelineValidationError(
            f"Cannot queue AI planning while Vision Review {review.id} is '{review.lifecycle_status}'."
        )

    # Validate optional AI-assisted workflow stage.
    workflow = _get_workflow_or_none(db, run.id)
    stage_instance = None
    if payload.stage_instance_id is not None:
        if workflow is None:
            raise PipelineNotFoundError(f"No workflow instance found for production run {run.id}.")
        try:
            stage_instance = workflow_service.get_stage_instance(
                db, workflow.id, payload.stage_instance_id
            )
        except CodeAcademyNotFoundError as exc:
            raise PipelineNotFoundError(exc.message) from exc
        if stage_instance.execution_type != "ai_assisted":
            raise PipelineValidationError(
                f"Stage '{stage_instance.stage_key}' has execution_type "
                f"'{stage_instance.execution_type}', expected 'ai_assisted'."
            )
        if stage_instance.status not in {"pending", "in_progress", "failed"}:
            raise PipelineValidationError(
                f"Stage '{stage_instance.stage_key}' is in status '{stage_instance.status}' "
                "and cannot start an AI planning job."
            )

    # Reuse or create the GameCut Production bound to this pipeline link.
    production: Production | None = None
    if primary_link.gamecut_production_id is not None:
        production = db.get(Production, primary_link.gamecut_production_id)
    if production is None:
        production = production_service.create_production(
            db,
            ProductionCreate(
                project_id=project.id,
                deliverable_id=deliverable.id,
                name=f"{piece.title} — Production Run {run.run_number}",
                status="queued",
            ),
        )
        primary_link.gamecut_production_id = production.id
        db.commit()

    snapshot_material = {
        "production_run_id": run.id,
        "project_id": project.id,
        "deliverable_id": deliverable.id,
        "recording_id": recording_id,
        "vision_review_id": review.id if review is not None else None,
        "stage_instance_id": stage_instance.id if stage_instance is not None else None,
        "instructions": payload.instructions,
        "target_duration_seconds": payload.target_duration_seconds,
        "provider": settings.effective_ai_provider,
        "model": settings.ai_model.strip(),
    }
    input_snapshot_sha256 = hashlib.sha256(
        json.dumps(snapshot_material, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    job_key = payload.job_key or f"ai-plan-r{run.id}-{input_snapshot_sha256[:16]}"

    existing_job = db.execute(
        select(ProductionJob).where(
            ProductionJob.production_id == production.id,
            ProductionJob.job_key == job_key,
        )
    ).scalar_one_or_none()
    if existing_job is not None:
        refreshed_run = _get_run_or_404(db, run.id)
        return (
            {
                "run": _build_run_view_dict(db, piece=piece, run=refreshed_run),
                "production_id": production.id,
                "job": existing_job,
                "queued": False,
            },
            False,
        )

    # Keep credentials and internal endpoint URLs strictly out of job payloads.
    job_payload: dict[str, Any] = {
        "content_piece_id": piece.id,
        "production_run_id": run.id,
        "workflow_instance_id": workflow.id if workflow is not None else None,
        "stage_instance_id": stage_instance.id if stage_instance is not None else None,
        "recording_id": recording_id,
        "vision_review_id": review.id if review is not None else None,
        "instructions": payload.instructions,
        "target_duration_seconds": payload.target_duration_seconds,
        "max_output_tokens": payload.max_output_tokens,
        "input_snapshot_sha256": input_snapshot_sha256,
    }
    job = production_service.create_production_job(
        db,
        production.id,
        ProductionJobCreate(
            job_key=job_key,
            job_type="plan",
            status="queued",
            max_attempts=payload.max_attempts,
            payload_json=job_payload,
        ),
    )

    if review is not None:
        review_service.set_ai_analysis_state(
            db,
            review.id,
            status="queued",
            production_id=production.id,
        )

    if workflow is not None:
        if stage_instance is not None and stage_instance.status in {"pending", "failed"}:
            workflow_service.update_stage_instance(
                db,
                workflow.id,
                stage_instance.id,
                WorkflowStageInstanceUpdate(
                    status="in_progress",
                    actor_type=payload.actor_type,
                    actor_name=payload.actor_name,
                    message=(
                        f"[job:{job.id}] Queued AI editing-plan job '{job.job_key}' "
                        f"for recording {recording_id}."
                    ),
                ),
            )
            refreshed_workflow = workflow_service.get_workflow_instance(db, workflow.id)
            refreshed_run = _get_run_or_404(db, run.id)
            _sync_workflow_and_run_status(db, run=refreshed_run, workflow=refreshed_workflow)
        else:
            _append_activity(
                db,
                workflow_id=workflow.id,
                stage_instance_id=stage_instance.id if stage_instance is not None else None,
                event_type="ai_plan_queued",
                actor_type=payload.actor_type,
                actor_name=payload.actor_name,
                message=(
                    f"[job:{job.id}] Queued AI editing-plan job '{job.job_key}' "
                    f"for recording {recording_id}."
                ),
            )
            db.commit()

    refreshed_run = _get_run_or_404(db, run.id)
    return (
        {
            "run": _build_run_view_dict(db, piece=piece, run=refreshed_run),
            "production_id": production.id,
            "job": job,
            "queued": True,
        },
        True,
    )
