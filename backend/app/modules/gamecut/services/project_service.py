from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import exists, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.modules.gamecut.models import (
    Deliverable,
    Game,
    Project,
    ProjectRecording,
    VisionReview,
    VisionReviewCandidate,
    VisionReviewEditPlanRevision,
    VisionReviewRevision,
)
from app.modules.gamecut.models.common import utcnow
from app.modules.gamecut.schemas.common import SortDirection
from app.modules.gamecut.schemas.projects import (
    DeliverableCreate,
    DeliverableUpdate,
    ProjectCreate,
    ProjectDeliverableCreate,
    ProjectRecordingAttach,
    ProjectUpdate,
)
from app.modules.gamecut.services.catalog_service import get_game, get_recording
from app.modules.gamecut.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
    resolve_sort_clause,
)
from app.modules.gamecut.services.exceptions import ConflictError, NotFoundError

PROJECT_SORT_COLUMNS = {
    "id": Project.id,
    "name": Project.name,
    "status": Project.status,
    "target_publish_at": Project.target_publish_at,
    "completed_at": Project.completed_at,
    "created_at": Project.created_at,
}

DELIVERABLE_SORT_COLUMNS = {
    "id": Deliverable.id,
    "title": Deliverable.title,
    "sort_order": Deliverable.sort_order,
    "lifecycle": Deliverable.lifecycle,
    "scheduled_for": Deliverable.scheduled_for,
    "created_at": Deliverable.created_at,
}


def _project_eager_options() -> tuple[object, ...]:
    return (
        selectinload(Project.recording_links).joinedload(ProjectRecording.recording),
        selectinload(Project.deliverables),
    )


# --- Projects ---


def create_project(db: Session, payload: ProjectCreate) -> Project:
    if payload.game_id is not None:
        get_game(db, payload.game_id)
    data = payload.model_dump()
    if data.get("target_publish_at") is not None:
        data["target_publish_at"] = _normalize_utc_timestamp(data["target_publish_at"])
    completed_at = utcnow() if data.get("status") == "completed" else None
    project = Project(**data, completed_at=completed_at)
    db.add(project)
    commit_or_conflict(db, f"Project with slug '{payload.slug}' already exists.")
    return get_project(db, project.id)


def list_projects(
    db: Session,
    *,
    game_id: int | None = None,
    status: str | None = None,
    exclude_status: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Project], int]:
    stmt = select(Project)
    if game_id is not None:
        stmt = stmt.where(Project.game_id == game_id)
    if status:
        stmt = stmt.where(Project.status == status)
    if exclude_status:
        stmt = stmt.where(Project.status != exclude_status)
    if search and search.strip():
        pattern = f"%{escape_like(search.strip())}%"
        game_match = exists(
            select(1).where(
                Game.id == Project.game_id,
                Game.title.ilike(pattern, escape="\\"),
            )
        )
        stmt = stmt.where(
            or_(
                Project.name.ilike(pattern, escape="\\"),
                Project.slug.ilike(pattern, escape="\\"),
                Project.description.ilike(pattern, escape="\\"),
                game_match,
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, PROJECT_SORT_COLUMNS)
    items_stmt = (
        stmt.options(*_project_eager_options())
        .order_by(order_clause, Project.id.desc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def get_project(db: Session, project_id: int) -> Project:
    stmt = select(Project).options(*_project_eager_options()).where(Project.id == project_id)
    project = db.execute(stmt).scalar_one_or_none()
    if project is None:
        raise NotFoundError(f"Project {project_id} not found.")
    return project


def update_project(db: Session, project_id: int, payload: ProjectUpdate) -> Project:
    project = get_project(db, project_id)
    previous_status = project.status
    updates = payload.model_dump(exclude_unset=True)
    if "game_id" in updates and updates["game_id"] is not None:
        get_game(db, updates["game_id"])
    if updates.get("target_publish_at") is not None:
        updates["target_publish_at"] = _normalize_utc_timestamp(updates["target_publish_at"])
    apply_updates(project, updates, non_nullable_fields=frozenset({"name", "status"}))
    next_status = project.status
    if next_status == "completed":
        if previous_status != "completed" or project.completed_at is None:
            project.completed_at = utcnow()
    elif previous_status == "completed":
        project.completed_at = None
    commit_or_conflict(db, "Update conflicts with an existing project slug.")
    return get_project(db, project_id)


def delete_project(db: Session, project_id: int) -> None:
    project = get_project(db, project_id)
    db.delete(project)
    db.commit()


# --- Project <-> Recording Associations ---


def attach_recording_to_project(
    db: Session,
    project_id: int,
    payload: ProjectRecordingAttach,
) -> ProjectRecording:
    get_project(db, project_id)
    get_recording(db, payload.recording_id)

    existing = db.execute(
        select(ProjectRecording).where(
            ProjectRecording.project_id == project_id,
            ProjectRecording.recording_id == payload.recording_id,
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise ConflictError(
            f"Recording {payload.recording_id} is already associated with project {project_id}."
        )

    link = ProjectRecording(project_id=project_id, **payload.model_dump())
    db.add(link)
    commit_or_conflict(
        db,
        f"Recording {payload.recording_id} is already associated with project {project_id}.",
    )
    return db.execute(
        select(ProjectRecording)
        .options(joinedload(ProjectRecording.recording))
        .where(ProjectRecording.id == link.id)
    ).scalar_one()


def list_project_recordings(db: Session, project_id: int) -> list[ProjectRecording]:
    get_project(db, project_id)
    stmt = (
        select(ProjectRecording)
        .options(joinedload(ProjectRecording.recording))
        .where(ProjectRecording.project_id == project_id)
        .order_by(ProjectRecording.sort_order.asc(), ProjectRecording.id.asc())
    )
    return list(db.execute(stmt).scalars().all())


def detach_recording_from_project(db: Session, project_id: int, recording_id: int) -> None:
    get_project(db, project_id)
    link = db.execute(
        select(ProjectRecording).where(
            ProjectRecording.project_id == project_id,
            ProjectRecording.recording_id == recording_id,
        )
    ).scalar_one_or_none()
    if link is None:
        raise NotFoundError(
            f"Recording {recording_id} is not associated with project {project_id}."
        )
    db.delete(link)
    db.commit()


# --- Deliverables (multiple deliverables per project supported) ---


def create_deliverable(db: Session, payload: DeliverableCreate) -> Deliverable:
    get_project(db, payload.project_id)
    deliverable = Deliverable(**payload.model_dump())
    db.add(deliverable)
    commit_or_conflict(db, "Failed to create deliverable due to a constraint violation.")
    db.refresh(deliverable)
    return deliverable


def create_project_deliverable(
    db: Session,
    project_id: int,
    payload: ProjectDeliverableCreate,
) -> Deliverable:
    get_project(db, project_id)
    deliverable = Deliverable(project_id=project_id, **payload.model_dump())
    db.add(deliverable)
    commit_or_conflict(db, "Failed to create deliverable due to a constraint violation.")
    db.refresh(deliverable)
    return deliverable


def list_deliverables(
    db: Session,
    *,
    project_id: int | None = None,
    deliverable_type: str | None = None,
    lifecycle: str | None = None,
    platform: str | None = None,
    review_done: bool | None = None,
    search: str | None = None,
    sort_by: str = "sort_order",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Deliverable], int]:
    stmt = select(Deliverable)
    if project_id is not None:
        stmt = stmt.where(Deliverable.project_id == project_id)
    if deliverable_type:
        stmt = stmt.where(Deliverable.deliverable_type == deliverable_type)
    if lifecycle:
        stmt = stmt.where(Deliverable.lifecycle == lifecycle)
    if platform:
        stmt = stmt.where(Deliverable.platform == platform.strip())
    if review_done is not None:
        stmt = stmt.where(Deliverable.review_done.is_(review_done))
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                Deliverable.title.ilike(pattern, escape="\\"),
                Deliverable.description.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, DELIVERABLE_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, Deliverable.id.asc()).limit(limit).offset(offset)).scalars().all()
    )
    return items, total


def list_project_deliverables(db: Session, project_id: int) -> list[Deliverable]:
    get_project(db, project_id)
    stmt = (
        select(Deliverable)
        .where(Deliverable.project_id == project_id)
        .order_by(Deliverable.sort_order.asc(), Deliverable.id.asc())
    )
    return list(db.execute(stmt).scalars().all())


def get_deliverable(db: Session, deliverable_id: int) -> Deliverable:
    deliverable = db.get(Deliverable, deliverable_id)
    if deliverable is None:
        raise NotFoundError(f"Deliverable {deliverable_id} not found.")
    return deliverable


def update_deliverable(
    db: Session,
    deliverable_id: int,
    payload: DeliverableUpdate,
) -> Deliverable:
    deliverable = get_deliverable(db, deliverable_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(
        deliverable,
        updates,
        non_nullable_fields=frozenset(
            {
                "title",
                "deliverable_type",
                "aspect_ratio",
                "lifecycle",
                "review_done",
                "platform",
                "sort_order",
            }
        ),
    )
    commit_or_conflict(db, "Update conflicts with deliverable constraints.")
    db.refresh(deliverable)
    return deliverable


def delete_deliverable(db: Session, deliverable_id: int) -> None:
    deliverable = get_deliverable(db, deliverable_id)
    db.delete(deliverable)
    db.commit()


def _normalize_utc_timestamp(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def list_deliverable_history(db: Session, deliverable_id: int) -> list[dict[str, Any]]:
    """Aggregate candidate annotation revisions and review edit-plan revisions for a deliverable."""
    get_deliverable(db, deliverable_id)

    entries: list[dict[str, Any]] = []

    candidate_stmt = (
        select(VisionReviewRevision, VisionReviewCandidate)
        .join(
            VisionReviewCandidate,
            VisionReviewRevision.candidate_id == VisionReviewCandidate.id,
        )
        .where(VisionReviewCandidate.deliverable_id == deliverable_id)
    )
    for rev, candidate in db.execute(candidate_stmt).all():
        entries.append(
            {
                "record_type": "candidate_revision",
                "id": rev.id,
                "parent_id": candidate.id,
                "candidate_id": candidate.id,
                "candidate_key": candidate.candidate_key,
                "candidate_title": candidate.title,
                "review_id": None,
                "review_name": None,
                "revision_number": rev.revision_number,
                "sha256": rev.sha256,
                "parent_sha256": rev.parent_sha256,
                "status": rev.review_status,
                "decision": rev.decision,
                "source": None,
                "timestamp_mode": rev.timestamp_mode,
                "summary_note": rev.summary_note,
                "created_at": rev.created_at,
            }
        )

    plan_stmt = (
        select(VisionReviewEditPlanRevision, VisionReview)
        .join(
            VisionReview,
            VisionReviewEditPlanRevision.review_id == VisionReview.id,
        )
        .where(VisionReview.deliverable_id == deliverable_id)
    )
    for rev, review in db.execute(plan_stmt).all():
        entries.append(
            {
                "record_type": "review_edit_plan_revision",
                "id": rev.id,
                "parent_id": review.id,
                "candidate_id": None,
                "candidate_key": None,
                "candidate_title": None,
                "review_id": review.id,
                "review_name": review.name,
                "revision_number": rev.revision_number,
                "sha256": rev.sha256,
                "parent_sha256": rev.parent_sha256,
                "status": rev.lifecycle_status,
                "decision": None,
                "source": rev.source,
                "timestamp_mode": None,
                "summary_note": rev.summary_note,
                "created_at": rev.created_at,
            }
        )

    entries.sort(
        key=lambda item: (
            _normalize_utc_timestamp(item["created_at"]),
            item["revision_number"],
            item["record_type"],
            item["id"],
        ),
        reverse=True,
    )
    return entries
