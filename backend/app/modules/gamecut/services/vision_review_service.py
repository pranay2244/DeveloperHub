from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings
from app.modules.gamecut.models import (
    Deliverable,
    GameplayEvent,
    Project,
    Recording,
    VisionReviewCandidate,
    VisionReviewRevision,
)
from app.modules.gamecut.schemas.vision_review import (
    AnnotationSaveRequest,
    VisionReviewCandidateCreate,
)
from app.modules.gamecut.services.annotation_store import (
    annotation_rel_path,
    atomic_write_bytes,
    canonical_json_bytes,
    compute_sha256,
    create_backup_bytes,
    get_candidate_lock,
    read_annotation_file,
    resolve_within_dir,
    restore_previous_file,
    validate_candidate_key,
    write_revision_snapshot,
)
from app.modules.gamecut.services.common import commit_or_conflict, count_total, escape_like
from app.modules.gamecut.services.exceptions import (
    NotFoundError,
    RevisionConflictError,
    ValidationError,
)


def _candidate_eager_options() -> tuple[object, ...]:
    return (
        joinedload(VisionReviewCandidate.recording),
        joinedload(VisionReviewCandidate.project),
        joinedload(VisionReviewCandidate.deliverable),
    )


def _validate_candidate_refs(
    db: Session,
    *,
    recording_id: int,
    project_id: int | None,
    deliverable_id: int | None,
    gameplay_event_id: int | None,
) -> None:
    if db.get(Recording, recording_id) is None:
        raise NotFoundError(f"Recording {recording_id} not found.")
    if project_id is not None and db.get(Project, project_id) is None:
        raise NotFoundError(f"Project {project_id} not found.")
    if deliverable_id is not None:
        deliverable = db.get(Deliverable, deliverable_id)
        if deliverable is None:
            raise NotFoundError(f"Deliverable {deliverable_id} not found.")
        if project_id is not None and deliverable.project_id != project_id:
            raise ValidationError(
                f"Deliverable {deliverable_id} does not belong to project {project_id}."
            )
    if gameplay_event_id is not None and db.get(GameplayEvent, gameplay_event_id) is None:
        raise NotFoundError(f"Gameplay event {gameplay_event_id} not found.")


def _validate_optional_rel_path(rel_path: str | None) -> None:
    if rel_path is None:
        return
    if "\x00" in rel_path or "\\" in rel_path or rel_path.startswith("/") or ".." in rel_path.split("/"):
        raise ValidationError("Media relative paths must be safe relative paths without '..'.")


def create_candidate(
    db: Session,
    payload: VisionReviewCandidateCreate,
) -> VisionReviewCandidate:
    safe_key = validate_candidate_key(payload.candidate_key)
    _validate_candidate_refs(
        db,
        recording_id=payload.recording_id,
        project_id=payload.project_id,
        deliverable_id=payload.deliverable_id,
        gameplay_event_id=payload.gameplay_event_id,
    )
    _validate_optional_rel_path(payload.review_clip_rel_path)
    _validate_optional_rel_path(payload.thumbnail_rel_path)

    data = payload.model_dump()
    data["candidate_key"] = safe_key
    candidate = VisionReviewCandidate(**data)
    db.add(candidate)
    commit_or_conflict(db, f"Vision Review candidate '{safe_key}' already exists.")
    return get_candidate(db, safe_key)


def get_candidate(db: Session, candidate_key: str) -> VisionReviewCandidate:
    safe_key = validate_candidate_key(candidate_key)
    stmt = (
        select(VisionReviewCandidate)
        .options(*_candidate_eager_options())
        .where(VisionReviewCandidate.candidate_key == safe_key)
    )
    candidate = db.execute(stmt).scalar_one_or_none()
    if candidate is None:
        raise NotFoundError(f"Vision Review candidate '{safe_key}' not found.")
    return candidate


def list_candidates(
    db: Session,
    *,
    recording_id: int | None = None,
    project_id: int | None = None,
    deliverable_id: int | None = None,
    review_status: str | None = None,
    decision: str | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[VisionReviewCandidate], int]:
    stmt = select(VisionReviewCandidate)
    if recording_id is not None:
        stmt = stmt.where(VisionReviewCandidate.recording_id == recording_id)
    if project_id is not None:
        stmt = stmt.where(VisionReviewCandidate.project_id == project_id)
    if deliverable_id is not None:
        stmt = stmt.where(VisionReviewCandidate.deliverable_id == deliverable_id)
    if review_status:
        stmt = stmt.where(VisionReviewCandidate.review_status == review_status)
    if decision:
        stmt = stmt.where(VisionReviewCandidate.decision == decision)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                VisionReviewCandidate.candidate_key.ilike(pattern, escape="\\"),
                VisionReviewCandidate.title.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    items_stmt = (
        stmt.options(*_candidate_eager_options())
        .order_by(VisionReviewCandidate.id.asc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def get_review_state(
    db: Session,
    settings: Settings,
    *,
    project_id: int | None = None,
    recording_id: int | None = None,
) -> dict[str, Any]:
    candidates, total_candidates = list_candidates(
        db,
        project_id=project_id,
        recording_id=recording_id,
        limit=200,
        offset=0,
    )
    rec_stmt = select(Recording).where(Recording.is_deleted.is_(False))
    if recording_id is not None:
        rec_stmt = rec_stmt.where(Recording.id == recording_id)
    recordings = list(db.execute(rec_stmt.order_by(Recording.id.asc()).limit(200)).scalars().all())

    status_stmt = select(VisionReviewCandidate.review_status, func.count(VisionReviewCandidate.id))
    if project_id is not None:
        status_stmt = status_stmt.where(VisionReviewCandidate.project_id == project_id)
    if recording_id is not None:
        status_stmt = status_stmt.where(VisionReviewCandidate.recording_id == recording_id)
    status_rows = db.execute(status_stmt.group_by(VisionReviewCandidate.review_status)).all()
    status_counts = {str(st): int(cnt) for st, cnt in status_rows}

    return {
        "candidates": candidates,
        "recordings": recordings,
        "status_counts": status_counts,
        "total_candidates": total_candidates,
        "media_roots_configured": len(settings.effective_vision_review_media_roots),
    }


def get_annotation_state(
    db: Session,
    settings: Settings,
    candidate_key: str,
) -> dict[str, Any]:
    candidate = get_candidate(db, candidate_key)
    data_dir = settings.effective_vision_review_data_dir
    rel = candidate.annotation_rel_path or annotation_rel_path(candidate.candidate_key)
    file_path = resolve_within_dir(data_dir, rel)
    disk_state = read_annotation_file(file_path)

    if disk_state is not None:
        annotation_payload, sha256 = disk_state
        return {
            "candidate_key": candidate.candidate_key,
            "recording_id": candidate.recording_id,
            "revision_number": candidate.current_revision_number,
            "sha256": sha256,
            "review_status": candidate.review_status,
            "decision": candidate.decision,
            "annotation": annotation_payload,
            "annotation_rel_path": rel,
            "persisted": True,
        }

    return {
        "candidate_key": candidate.candidate_key,
        "recording_id": candidate.recording_id,
        "revision_number": candidate.current_revision_number,
        "sha256": candidate.current_sha256,
        "review_status": candidate.review_status,
        "decision": candidate.decision,
        "annotation": None,
        "annotation_rel_path": None,
        "persisted": False,
    }


def save_annotations(
    db: Session,
    settings: Settings,
    candidate_key: str,
    payload: AnnotationSaveRequest,
) -> dict[str, Any]:
    """Save candidate annotation atomically with optimistic concurrency and immutable history."""
    safe_key = validate_candidate_key(candidate_key)
    lock = get_candidate_lock(safe_key)

    with lock:
        candidate = get_candidate(db, safe_key)
        data_dir = settings.effective_vision_review_data_dir
        rel = annotation_rel_path(safe_key)
        target_path = resolve_within_dir(data_dir, rel)

        disk_state = read_annotation_file(target_path)
        current_sha256 = disk_state[1] if disk_state is not None else candidate.current_sha256
        previous_bytes = target_path.read_bytes() if target_path.exists() else None

        if payload.expected_sha256 != current_sha256:
            raise RevisionConflictError(
                "Annotation version mismatch. Reload latest state before saving.",
                current_sha256=current_sha256,
                current_revision_number=candidate.current_revision_number,
                expected_sha256=payload.expected_sha256,
            )

        next_revision = candidate.current_revision_number + 1
        saved_at = datetime.now(timezone.utc).isoformat()
        document: dict[str, Any] = {
            "schema_version": "1.0",
            "candidate_key": safe_key,
            "recording_id": candidate.recording_id,
            "revision_number": next_revision,
            "parent_sha256": current_sha256,
            "review_status": payload.review_status,
            "decision": payload.decision,
            "timestamp_mode": payload.timestamp_mode,
            "summary_note": payload.summary_note,
            "notes": payload.notes,
            "labels": list(payload.labels),
            "segments": [seg.model_dump() for seg in payload.segments],
            "saved_at": saved_at,
        }
        new_bytes = canonical_json_bytes(document)
        new_sha256 = compute_sha256(new_bytes)

        backup_rel: str | None = None
        if previous_bytes is not None and current_sha256 is not None:
            backup_rel = create_backup_bytes(data_dir, safe_key, previous_bytes, current_sha256)

        snapshot_rel = write_revision_snapshot(
            data_dir,
            safe_key,
            next_revision,
            new_bytes,
            new_sha256,
        )

        # Atomically replace current annotation file before committing DB state.
        atomic_write_bytes(target_path, new_bytes)

        revision = VisionReviewRevision(
            candidate_id=candidate.id,
            revision_number=next_revision,
            sha256=new_sha256,
            parent_sha256=current_sha256,
            review_status=payload.review_status,
            decision=payload.decision,
            timestamp_mode=payload.timestamp_mode,
            annotation_json=document,
            snapshot_rel_path=snapshot_rel,
            backup_rel_path=backup_rel,
            summary_note=payload.summary_note,
        )
        candidate.review_status = payload.review_status
        candidate.decision = payload.decision
        candidate.current_revision_number = next_revision
        candidate.current_sha256 = new_sha256
        candidate.annotation_rel_path = rel

        # Sync recording review status lightly without overwriting unrelated fields.
        recording = db.get(Recording, candidate.recording_id)
        if recording is not None:
            if payload.review_status == "approved":
                recording.review_status = "reviewed"
            elif payload.review_status == "in_review":
                recording.review_status = "in_review"
            elif payload.review_status == "needs_revision":
                recording.review_status = "flagged"

        try:
            db.add(revision)
            db.commit()
        except Exception:
            db.rollback()
            restore_previous_file(target_path, previous_bytes)
            raise

        db.refresh(revision)
        db.refresh(candidate)

        return {
            "candidate_key": candidate.candidate_key,
            "recording_id": candidate.recording_id,
            "revision_number": revision.revision_number,
            "sha256": revision.sha256,
            "parent_sha256": revision.parent_sha256,
            "review_status": revision.review_status,
            "decision": revision.decision,
            "backup_rel_path": revision.backup_rel_path,
            "snapshot_rel_path": revision.snapshot_rel_path,
            "annotation": document,
            "saved_at": revision.created_at,
        }


def reopen_candidate(
    db: Session,
    settings: Settings,
    candidate_key: str,
    *,
    expected_sha256: str | None,
    summary_note: str | None = None,
) -> dict[str, Any]:
    """Reopen a candidate into in_review as a new revision without deleting prior history."""
    current = get_annotation_state(db, settings, candidate_key)
    existing_doc = current["annotation"] or {}
    payload = AnnotationSaveRequest(
        expected_sha256=expected_sha256,
        review_status="in_review",
        decision=current["decision"],
        timestamp_mode=existing_doc.get("timestamp_mode", "source"),
        summary_note=summary_note or "Reopened for re-review",
        notes=existing_doc.get("notes"),
        labels=existing_doc.get("labels", []),
        segments=existing_doc.get("segments", []),
    )
    return save_annotations(db, settings, candidate_key, payload)


def list_revisions(db: Session, candidate_key: str) -> list[VisionReviewRevision]:
    candidate = get_candidate(db, candidate_key)
    stmt = (
        select(VisionReviewRevision)
        .where(VisionReviewRevision.candidate_id == candidate.id)
        .order_by(VisionReviewRevision.revision_number.desc())
    )
    return list(db.execute(stmt).scalars().all())


def get_revision(
    db: Session,
    candidate_key: str,
    revision_number: int,
) -> VisionReviewRevision:
    candidate = get_candidate(db, candidate_key)
    stmt = select(VisionReviewRevision).where(
        VisionReviewRevision.candidate_id == candidate.id,
        VisionReviewRevision.revision_number == revision_number,
    )
    revision = db.execute(stmt).scalar_one_or_none()
    if revision is None:
        raise NotFoundError(
            f"Revision {revision_number} for candidate '{candidate.candidate_key}' not found."
        )
    return revision
