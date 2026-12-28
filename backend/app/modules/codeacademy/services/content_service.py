from __future__ import annotations

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.modules.codeacademy.models import ContentPiece, ProductionRun, Topic
from app.modules.codeacademy.models.common import normalize_utc
from app.modules.codeacademy.schemas.common import SortDirection
from app.modules.codeacademy.schemas.content import (
    ContentPieceCreate,
    ContentPieceUpdate,
    ProductionRunCreate,
    ProductionRunUpdate,
    TopicCreate,
    TopicUpdate,
)
from app.modules.codeacademy.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
    resolve_sort_clause,
)
from app.modules.codeacademy.services.exceptions import NotFoundError, ValidationError

_TOPIC_SORT_COLUMNS = {
    "id": Topic.id,
    "title": Topic.title,
    "status": Topic.status,
    "created_at": Topic.created_at,
    "updated_at": Topic.updated_at,
}

_CONTENT_PIECE_SORT_COLUMNS = {
    "id": ContentPiece.id,
    "title": ContentPiece.title,
    "content_type": ContentPiece.content_type,
    "status": ContentPiece.status,
    "created_at": ContentPiece.created_at,
    "updated_at": ContentPiece.updated_at,
}

_TOPIC_NON_NULLABLE = frozenset({"title", "status"})
_CONTENT_PIECE_NON_NULLABLE = frozenset({"topic_id", "title", "content_type", "status"})
_PRODUCTION_RUN_NON_NULLABLE = frozenset({"status"})


# ---------------------------------------------------------------------------
# Topics
# ---------------------------------------------------------------------------


def create_topic(db: Session, payload: TopicCreate) -> Topic:
    topic = Topic(**payload.model_dump())
    db.add(topic)
    commit_or_conflict(db, "Topic could not be created due to a conflict.")
    db.refresh(topic)
    return topic


def get_topic(db: Session, topic_id: int) -> Topic:
    topic = db.get(Topic, topic_id)
    if topic is None:
        raise NotFoundError(f"Topic {topic_id} not found.")
    return topic


def list_topics(
    db: Session,
    *,
    status: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Topic], int]:
    stmt = select(Topic)
    if status:
        stmt = stmt.where(Topic.status == status)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                Topic.title.ilike(pattern, escape="\\"),
                Topic.description.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, _TOPIC_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, Topic.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def update_topic(db: Session, topic_id: int, payload: TopicUpdate) -> Topic:
    topic = get_topic(db, topic_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(topic, updates, non_nullable_fields=_TOPIC_NON_NULLABLE)
    commit_or_conflict(db, f"Topic {topic_id} update conflicted with existing data.")
    db.refresh(topic)
    return topic


def delete_topic(db: Session, topic_id: int) -> None:
    topic = get_topic(db, topic_id)
    db.delete(topic)
    commit_or_conflict(db, f"Topic {topic_id} could not be deleted.")


# ---------------------------------------------------------------------------
# Content Pieces
# ---------------------------------------------------------------------------


def create_content_piece(db: Session, payload: ContentPieceCreate) -> ContentPiece:
    # Ensure referenced Topic exists (404 instead of FK IntegrityError).
    get_topic(db, payload.topic_id)
    piece = ContentPiece(**payload.model_dump())
    db.add(piece)
    commit_or_conflict(db, "Content piece could not be created due to a conflict.")
    db.refresh(piece)
    return piece


def get_content_piece(db: Session, content_piece_id: int) -> ContentPiece:
    piece = db.get(ContentPiece, content_piece_id)
    if piece is None:
        raise NotFoundError(f"Content piece {content_piece_id} not found.")
    return piece


def list_content_pieces(
    db: Session,
    *,
    topic_id: int | None = None,
    content_type: str | None = None,
    status: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[ContentPiece], int]:
    stmt = select(ContentPiece)
    if topic_id is not None:
        stmt = stmt.where(ContentPiece.topic_id == topic_id)
    if content_type is not None:
        stmt = stmt.where(ContentPiece.content_type == content_type)
    if status is not None:
        stmt = stmt.where(ContentPiece.status == status)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                ContentPiece.title.ilike(pattern, escape="\\"),
                ContentPiece.description.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, _CONTENT_PIECE_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, ContentPiece.id.asc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def update_content_piece(
    db: Session,
    content_piece_id: int,
    payload: ContentPieceUpdate,
) -> ContentPiece:
    piece = get_content_piece(db, content_piece_id)
    updates = payload.model_dump(exclude_unset=True)
    if "topic_id" in updates and updates["topic_id"] is not None:
        get_topic(db, updates["topic_id"])
    apply_updates(piece, updates, non_nullable_fields=_CONTENT_PIECE_NON_NULLABLE)
    commit_or_conflict(db, f"Content piece {content_piece_id} update conflicted with existing data.")
    db.refresh(piece)
    return piece


def delete_content_piece(db: Session, content_piece_id: int) -> None:
    piece = get_content_piece(db, content_piece_id)
    db.delete(piece)
    commit_or_conflict(db, f"Content piece {content_piece_id} could not be deleted.")


# ---------------------------------------------------------------------------
# Production Runs
# ---------------------------------------------------------------------------


def create_production_run(
    db: Session,
    content_piece_id: int,
    payload: ProductionRunCreate,
) -> ProductionRun:
    get_content_piece(db, content_piece_id)

    run_number = payload.run_number
    if run_number is None:
        current_max = db.execute(
            select(func.max(ProductionRun.run_number)).where(
                ProductionRun.content_piece_id == content_piece_id
            )
        ).scalar_one_or_none()
        run_number = int(current_max or 0) + 1

    run = ProductionRun(
        content_piece_id=content_piece_id,
        run_number=run_number,
        status=payload.status,
        notes=payload.notes,
        started_at=normalize_utc(payload.started_at),
        completed_at=normalize_utc(payload.completed_at),
    )
    db.add(run)
    commit_or_conflict(
        db,
        f"Production run number {run_number} already exists for content piece {content_piece_id}.",
    )
    db.refresh(run)
    return run


def get_production_run(db: Session, production_run_id: int) -> ProductionRun:
    run = db.get(ProductionRun, production_run_id)
    if run is None:
        raise NotFoundError(f"Production run {production_run_id} not found.")
    return run


def list_production_runs(
    db: Session,
    content_piece_id: int,
    *,
    status: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[ProductionRun], int]:
    get_content_piece(db, content_piece_id)
    stmt = select(ProductionRun).where(ProductionRun.content_piece_id == content_piece_id)
    if status:
        stmt = stmt.where(ProductionRun.status == status)

    total = count_total(db, stmt)
    items = list(
        db.execute(
            stmt.order_by(ProductionRun.run_number.asc(), ProductionRun.id.asc())
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    return items, total


def update_production_run(
    db: Session,
    production_run_id: int,
    payload: ProductionRunUpdate,
) -> ProductionRun:
    run = get_production_run(db, production_run_id)
    updates = payload.model_dump(exclude_unset=True)

    if "started_at" in updates:
        updates["started_at"] = normalize_utc(updates["started_at"])
    if "completed_at" in updates:
        updates["completed_at"] = normalize_utc(updates["completed_at"])

    next_started = normalize_utc(updates.get("started_at", run.started_at))
    next_completed = normalize_utc(updates.get("completed_at", run.completed_at))
    if next_started is not None and next_completed is not None and next_completed < next_started:
        raise ValidationError("completed_at cannot be earlier than started_at.")

    apply_updates(run, updates, non_nullable_fields=_PRODUCTION_RUN_NON_NULLABLE)
    commit_or_conflict(db, f"Production run {production_run_id} update conflicted with existing data.")
    db.refresh(run)
    return run
