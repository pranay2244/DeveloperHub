from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.modules.gamecut.models import (
    Deliverable,
    ProductionJob,
    Project,
    Recording,
    VisionReview,
    VisionReviewCandidate,
    VisionReviewEditPlanRevision,
    VisionReviewProposedEdit,
    VisionReviewRecording,
)
from app.modules.gamecut.schemas.reviews import (
    VisionReviewCreate,
    VisionReviewEditPlanRevisionCreate,
    VisionReviewProposedEditCreate,
    VisionReviewProposedEditUpdate,
    VisionReviewUpdate,
)
from app.modules.gamecut.services.annotation_store import canonical_json_bytes, compute_sha256
from app.modules.gamecut.services.common import apply_updates, commit_or_conflict, count_total, escape_like
from app.modules.gamecut.services.exceptions import NotFoundError, RevisionConflictError, ValidationError


def _review_eager_options() -> tuple[object, ...]:
    return (
        selectinload(VisionReview.recording_links).joinedload(VisionReviewRecording.recording),
        selectinload(VisionReview.proposed_edits),
    )


def _validate_recordings(db: Session, recording_ids: list[int]) -> list[Recording]:
    if not recording_ids:
        raise ValidationError("A Review must include at least one source recording.")
    seen: set[int] = set()
    ordered: list[Recording] = []
    for rid in recording_ids:
        if rid < 1:
            raise ValidationError("recording_ids must contain positive integers.")
        if rid in seen:
            raise ValidationError(f"Duplicate recording_id {rid} in recording_ids.")
        seen.add(rid)
        rec = db.get(Recording, rid)
        if rec is None or rec.is_deleted:
            raise NotFoundError(f"Recording {rid} not found.")
        if rec.availability in {"missing", "offline"}:
            raise ValidationError(
                f"Recording {rid} ('{rec.filename}') is currently {rec.availability} and cannot be added to a review."
            )
        ordered.append(rec)
    return ordered


def _validate_project_deliverable(
    db: Session,
    *,
    project_id: int | None,
    deliverable_id: int | None,
) -> None:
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


def compute_edit_summary(edits: list[VisionReviewProposedEdit]) -> dict[str, int]:
    total = len(edits)
    approved = sum(1 for e in edits if e.approval_status == "approved")
    rejected = sum(1 for e in edits if e.approval_status == "rejected")
    pending = sum(1 for e in edits if e.approval_status == "pending")
    progress = round((approved / total) * 100) if total > 0 else 0
    return {
        "total": total,
        "pending": pending,
        "approved": approved,
        "rejected": rejected,
        "approval_progress_pct": progress,
    }


def serialize_review_summary(review: VisionReview) -> dict[str, Any]:
    summary = compute_edit_summary(review.proposed_edits)
    return {
        "id": review.id,
        "name": review.name,
        "instructions": review.instructions,
        "ai_review_enabled": review.ai_review_enabled,
        "ai_analysis_status": review.ai_analysis_status,
        "ai_analysis_error": review.ai_analysis_error,
        "lifecycle_status": review.lifecycle_status,
        "project_id": review.project_id,
        "deliverable_id": review.deliverable_id,
        "production_id": review.production_id,
        "render_status": review.render_status,
        "render_output_path": review.render_output_path,
        "scheduled_upload_at": review.scheduled_upload_at,
        "current_revision_number": review.current_revision_number,
        "current_revision_sha256": review.current_revision_sha256,
        "recording_count": len(review.recording_links),
        "proposed_edit_count": summary["total"],
        "approved_edit_count": summary["approved"],
        "rejected_edit_count": summary["rejected"],
        "pending_edit_count": summary["pending"],
        "approval_progress_pct": summary["approval_progress_pct"],
        "created_at": review.created_at,
        "updated_at": review.updated_at,
    }


def serialize_review_detail(review: VisionReview) -> dict[str, Any]:
    data = serialize_review_summary(review)
    data["recordings"] = list(review.recording_links)
    data["proposed_edits"] = list(review.proposed_edits)
    data["edit_summary"] = compute_edit_summary(review.proposed_edits)
    return data


def create_review(
    db: Session,
    payload: VisionReviewCreate,
    *,
    enqueue_ai_jobs: bool = True,
) -> VisionReview:
    name = payload.name.strip()
    if not name:
        raise ValidationError("Review name is required.")
    recordings = _validate_recordings(db, payload.recording_ids)
    _validate_project_deliverable(
        db,
        project_id=payload.project_id,
        deliverable_id=payload.deliverable_id,
    )

    ai_enabled = bool(payload.ai_review_enabled)
    review = VisionReview(
        name=name,
        instructions=payload.instructions.strip() if payload.instructions and payload.instructions.strip() else None,
        ai_review_enabled=ai_enabled,
        ai_analysis_status="queued" if ai_enabled else "disabled",
        lifecycle_status="queued_for_ai" if ai_enabled else "manual_review",
        project_id=payload.project_id,
        deliverable_id=payload.deliverable_id,
        scheduled_upload_at=payload.scheduled_upload_at,
    )
    db.add(review)
    db.flush()

    for sort_order, rec in enumerate(recordings):
        db.add(
            VisionReviewRecording(
                review_id=review.id,
                recording_id=rec.id,
                sort_order=sort_order,
            )
        )

    if ai_enabled and enqueue_ai_jobs:
        _enqueue_review_ai_jobs(db, review, recording_ids=[rec.id for rec in recordings])

    commit_or_conflict(db, "Failed to create review due to a constraint violation.")
    return get_review(db, review.id)


def _enqueue_review_ai_jobs(
    db: Session,
    review: VisionReview,
    *,
    recording_ids: list[int] | None = None,
) -> int:
    """Queue one durable AI planning job for each recording attached to a Vision Review."""
    if not review.ai_review_enabled:
        raise ValidationError("Enable AI Review before queueing local AI analysis.")
    if review.lifecycle_status in _PROTECTED_EDIT_LIFECYCLES:
        raise ValidationError(
            f"Cannot queue AI analysis while Review is '{review.lifecycle_status}'."
        )

    active_job = db.execute(
        select(ProductionJob.id)
        .where(
            ProductionJob.vision_review_id == review.id,
            ProductionJob.status.in_(("queued", "running")),
        )
        .limit(1)
    ).scalar_one_or_none()
    if active_job is not None:
        return 0

    attached_ids = recording_ids or [
        link.recording_id
        for link in sorted(review.recording_links, key=lambda item: (item.sort_order, item.id))
    ]
    if not attached_ids:
        raise ValidationError("A Review must include at least one source recording.")

    generation = int(review.ai_analysis_generation or 0) + 1
    review.ai_analysis_generation = generation
    review.ai_analysis_status = "queued"
    review.ai_analysis_error = None

    for sort_order, recording_id in enumerate(attached_ids):
        db.add(
            ProductionJob(
                production_id=None,
                vision_review_id=review.id,
                job_key=f"vision-review-{review.id}-g{generation}-recording-{recording_id}",
                job_type="plan",
                status="queued",
                sort_order=sort_order,
                priority=20,
                max_attempts=3,
                payload_json={
                    "vision_review_id": review.id,
                    "recording_id": recording_id,
                    "instructions": review.instructions,
                    "analysis_generation": generation,
                },
            )
        )
    return len(attached_ids)


def enqueue_review_ai_analysis(db: Session, review_id: int) -> VisionReview:
    """Queue or resume local AI analysis for a review, idempotently while jobs are active."""
    review = _get_review_for_write(db, review_id)
    _enqueue_review_ai_jobs(db, review)
    commit_or_conflict(db, f"Failed to queue AI analysis for Review {review_id}.")
    return get_review(db, review_id)


def list_reviews(
    db: Session,
    *,
    lifecycle_status: str | None = None,
    completed_only: bool = False,
    ai_analysis_status: str | None = None,
    project_id: int | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[VisionReview], int]:
    stmt = select(VisionReview)
    if lifecycle_status:
        stmt = stmt.where(VisionReview.lifecycle_status == lifecycle_status)
    elif completed_only:
        stmt = stmt.where(VisionReview.lifecycle_status.in_(_COMPLETED_REVIEW_LIFECYCLES))
    if ai_analysis_status:
        stmt = stmt.where(VisionReview.ai_analysis_status == ai_analysis_status)
    if project_id is not None:
        stmt = stmt.where(VisionReview.project_id == project_id)
    if search and search.strip():
        from sqlalchemy import exists

        from app.modules.gamecut.models import Game, Project

        cleaned_search = search.strip()
        pattern = f"%{escape_like(cleaned_search)}%"
        project_match = exists(
            select(1)
            .select_from(Project)
            .outerjoin(Game, Game.id == Project.game_id)
            .where(
                Project.id == VisionReview.project_id,
                or_(
                    Project.name.ilike(pattern, escape="\\"),
                    Game.title.ilike(pattern, escape="\\"),
                ),
            )
        )
        predicates = [
            VisionReview.name.ilike(pattern, escape="\\"),
            VisionReview.instructions.ilike(pattern, escape="\\"),
            project_match,
        ]
        if cleaned_search.isdigit():
            predicates.append(VisionReview.id == int(cleaned_search))
        stmt = stmt.where(or_(*predicates))

    total = count_total(db, stmt)
    items_stmt = (
        stmt.options(*_review_eager_options())
        .order_by(VisionReview.updated_at.desc(), VisionReview.id.desc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().all())
    return items, total


def get_review(db: Session, review_id: int) -> VisionReview:
    stmt = select(VisionReview).options(*_review_eager_options()).where(VisionReview.id == review_id)
    review = db.execute(stmt).scalar_one_or_none()
    if review is None:
        raise NotFoundError(f"Vision Review {review_id} not found.")
    return review


_EDITABLE_LIFECYCLES = frozenset({"draft", "queued_for_ai", "manual_review", "in_review", "approved"})
_PROTECTED_EDIT_LIFECYCLES = frozenset({"rendering", "rendered", "archived"})
_RENDER_READY_LIFECYCLES = frozenset({"approved", "rendering", "rendered"})
_COMPLETED_REVIEW_LIFECYCLES = frozenset({"approved", "rendered", "archived"})
_MAX_CONCURRENT_RETRIES = 6


def _sync_recordings_for_review_lifecycle(
    db: Session,
    review: VisionReview,
    previous_lifecycle: str,
) -> None:
    """Keep linked recordings in sync with completed/reopened Vision Review lifecycles."""
    next_lifecycle = review.lifecycle_status
    if previous_lifecycle == next_lifecycle:
        return
    recording_ids = [link.recording_id for link in review.recording_links]
    if not recording_ids:
        return

    recordings = list(
        db.execute(
            select(Recording).where(
                Recording.id.in_(recording_ids),
                Recording.is_deleted.is_(False),
            )
        )
        .scalars()
        .all()
    )
    if not recordings:
        return

    now = datetime.now(timezone.utc)
    if next_lifecycle in _COMPLETED_REVIEW_LIFECYCLES and previous_lifecycle not in _COMPLETED_REVIEW_LIFECYCLES:
        for recording in recordings:
            if recording.workflow_status != "completed" or recording.completed_at is None:
                recording.workflow_status = "completed"
                recording.completed_at = now
            if next_lifecycle in {"approved", "rendered"} and recording.review_status != "archived":
                recording.review_status = "reviewed"
    elif previous_lifecycle in _COMPLETED_REVIEW_LIFECYCLES and next_lifecycle not in _COMPLETED_REVIEW_LIFECYCLES:
        for recording in recordings:
            other_completed = db.execute(
                select(VisionReviewRecording.id)
                .join(VisionReview, VisionReview.id == VisionReviewRecording.review_id)
                .where(
                    VisionReviewRecording.recording_id == recording.id,
                    VisionReview.id != review.id,
                    VisionReview.lifecycle_status.in_(_COMPLETED_REVIEW_LIFECYCLES),
                )
                .limit(1)
            ).scalar_one_or_none()
            if other_completed is None:
                recording.workflow_status = "active"
                recording.completed_at = None
                if recording.review_status == "reviewed":
                    recording.review_status = "in_review"


def _get_review_for_write(db: Session, review_id: int) -> VisionReview:
    """Load a Review row with a write lock (row lock on Postgres) and fresh edits."""
    stmt = (
        select(VisionReview)
        .options(*_review_eager_options())
        .where(VisionReview.id == review_id)
        .with_for_update()
    )
    review = db.execute(stmt).scalar_one_or_none()
    if review is None:
        raise NotFoundError(f"Vision Review {review_id} not found.")
    return review


def _is_retryable_sqlite_conflict(exc: Exception) -> bool:
    message = str(exc).lower()
    return (
        "uq_gamecut_vr_plan_revisions_rev" in message
        or "unique constraint failed: gamecut_vision_review_edit_plan_revisions" in message
        or "database is locked" in message
    )


def _check_expected_sha(review: VisionReview, expected_sha256: str | None) -> None:
    if expected_sha256 != review.current_revision_sha256:
        raise RevisionConflictError(
            "Review edit-plan version mismatch. Reload the latest review state before saving.",
            current_sha256=review.current_revision_sha256,
            current_revision_number=review.current_revision_number,
            expected_sha256=expected_sha256,
        )


def _build_plan_snapshot(
    review: VisionReview,
    next_revision: int,
    *,
    edits: list[VisionReviewProposedEdit] | None = None,
    change_event: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ordered_edits = sorted(
        edits if edits is not None else review.proposed_edits,
        key=lambda e: (e.sort_order, e.id or 0),
    )
    snapshot: dict[str, Any] = {
        "schema_version": "1.0",
        "review_id": review.id,
        "revision_number": next_revision,
        "name": review.name,
        "instructions": review.instructions,
        "ai_review_enabled": review.ai_review_enabled,
        "ai_analysis_status": review.ai_analysis_status,
        "lifecycle_status": review.lifecycle_status,
        "render_status": review.render_status,
        "recording_ids": [link.recording_id for link in review.recording_links],
        "approval_summary": compute_edit_summary(ordered_edits),
        "proposed_edits": [
            {
                "id": edit.id,
                "recording_id": edit.recording_id,
                "candidate_id": edit.candidate_id,
                "source": edit.source,
                "action": edit.action,
                "title": edit.title,
                "rationale": edit.rationale,
                "start_seconds": edit.start_seconds,
                "end_seconds": edit.end_seconds,
                "approval_status": edit.approval_status,
                "alternative_group_key": edit.alternative_group_key,
                "is_selected_alternative": edit.is_selected_alternative,
                "sort_order": edit.sort_order,
            }
            for edit in ordered_edits
        ],
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }
    if change_event is not None:
        snapshot["change_event"] = change_event
    return snapshot


def _append_revision(
    db: Session,
    review: VisionReview,
    *,
    source: str,
    summary_note: str | None,
    edits: list[VisionReviewProposedEdit] | None = None,
    change_event: dict[str, Any] | None = None,
) -> VisionReviewEditPlanRevision:
    next_revision = review.current_revision_number + 1
    plan_json = _build_plan_snapshot(
        review,
        next_revision,
        edits=edits,
        change_event=change_event,
    )
    sha256 = compute_sha256(canonical_json_bytes(plan_json))

    revision = VisionReviewEditPlanRevision(
        review_id=review.id,
        revision_number=next_revision,
        sha256=sha256,
        parent_sha256=review.current_revision_sha256,
        source=source,
        lifecycle_status=review.lifecycle_status,
        instructions_snapshot=review.instructions,
        plan_json=plan_json,
        summary_note=summary_note,
    )
    review.current_revision_number = next_revision
    review.current_revision_sha256 = sha256
    db.add(revision)
    return revision


def _reconcile_review_lifecycle(
    review: VisionReview,
    edits: list[VisionReviewProposedEdit],
) -> tuple[str, str]:
    """Derive next lifecycle status from current edits without triggering rendering or AI."""
    previous = review.lifecycle_status
    if previous not in _EDITABLE_LIFECYCLES:
        return previous, previous
    summary = compute_edit_summary(edits)
    if summary["total"] > 0 and summary["pending"] == 0:
        review.lifecycle_status = "approved"
    elif summary["total"] > 0 and summary["pending"] > 0:
        review.lifecycle_status = "in_review"
    return previous, review.lifecycle_status


def _format_approval_note(
    *,
    edit_title: str,
    previous_approval: str,
    new_approval: str,
    previous_lifecycle: str,
    new_lifecycle: str,
) -> str:
    if new_approval == "approved":
        base = f"Approved edit '{edit_title}' ({previous_approval} -> approved)"
    elif new_approval == "rejected":
        base = f"Rejected edit '{edit_title}' ({previous_approval} -> rejected)"
    elif new_approval == "pending" and previous_approval != "pending":
        base = f"Reset edit '{edit_title}' to pending ({previous_approval} -> pending)"
    else:
        base = f"Updated edit '{edit_title}'"

    if previous_lifecycle != new_lifecycle:
        if new_lifecycle == "approved":
            return f"{base}; all edits resolved — Review approved (ready for render)"
        if new_lifecycle == "in_review" and previous_lifecycle == "approved":
            return f"{base}; Review returned to in review"
        return f"{base}; Review moved to {new_lifecycle.replace('_', ' ')}"
    return base


def update_review(
    db: Session,
    review_id: int,
    payload: VisionReviewUpdate,
) -> VisionReview:
    review = _get_review_for_write(db, review_id)
    updates = payload.model_dump(exclude_unset=True)
    recording_ids = updates.pop("recording_ids", None)

    next_project_id = updates.get("project_id", review.project_id)
    next_deliverable_id = updates.get("deliverable_id", review.deliverable_id)
    if "project_id" in updates or "deliverable_id" in updates:
        _validate_project_deliverable(
            db,
            project_id=next_project_id,
            deliverable_id=next_deliverable_id,
        )

    previous_lifecycle = review.lifecycle_status
    previous_ai_enabled = review.ai_review_enabled
    previous_name = review.name
    previous_instructions = review.instructions
    previous_rec_ids = [link.recording_id for link in review.recording_links]
    previous_scheduled_at = review.scheduled_upload_at

    if "lifecycle_status" in updates and updates["lifecycle_status"] in _RENDER_READY_LIFECYCLES:
        summary = compute_edit_summary(list(review.proposed_edits))
        if summary["pending"] > 0:
            raise ValidationError(
                f"Cannot transition Review to '{updates['lifecycle_status']}' while "
                f"{summary['pending']} proposed edit(s) remain pending."
            )

    if "ai_review_enabled" in updates and updates["ai_review_enabled"] is not None:
        enabled = bool(updates["ai_review_enabled"])
        if enabled and not review.ai_review_enabled:
            review.ai_analysis_status = "queued"
            if "lifecycle_status" not in updates and review.lifecycle_status == "manual_review":
                review.lifecycle_status = "queued_for_ai"
        elif not enabled and review.ai_review_enabled and review.ai_analysis_status in {"queued", "disabled"}:
            review.ai_analysis_status = "disabled"
            if "lifecycle_status" not in updates and review.lifecycle_status == "queued_for_ai":
                review.lifecycle_status = "manual_review"

    apply_updates(
        review,
        updates,
        non_nullable_fields=frozenset({"name", "ai_review_enabled", "lifecycle_status"}),
    )

    recordings_changed = False
    if recording_ids is not None:
        recordings = _validate_recordings(db, recording_ids)
        next_rec_ids = [rec.id for rec in recordings]
        if next_rec_ids != previous_rec_ids:
            recordings_changed = True
            review.recording_links.clear()
            db.flush()
            for sort_order, rec in enumerate(recordings):
                review.recording_links.append(
                    VisionReviewRecording(
                        review_id=review.id,
                        recording_id=rec.id,
                        sort_order=sort_order,
                    )
                )

    changed = (
        recordings_changed
        or review.name != previous_name
        or review.instructions != previous_instructions
        or review.ai_review_enabled != previous_ai_enabled
        or review.lifecycle_status != previous_lifecycle
        or review.project_id != next_project_id
        or review.deliverable_id != next_deliverable_id
        or review.scheduled_upload_at != previous_scheduled_at
        or "project_id" in updates
        or "deliverable_id" in updates
    )
    if review.lifecycle_status != previous_lifecycle:
        _sync_recordings_for_review_lifecycle(db, review, previous_lifecycle)

    if changed:
        _append_revision(
            db,
            review,
            source="manual",
            summary_note=(
                f"Updated Review metadata; lifecycle {previous_lifecycle} -> {review.lifecycle_status}"
                if previous_lifecycle != review.lifecycle_status
                else "Updated Review metadata"
            ),
            change_event={
                "event_type": "review_updated",
                "previous_lifecycle_status": previous_lifecycle,
                "new_lifecycle_status": review.lifecycle_status,
            },
        )

    if review.ai_review_enabled and not previous_ai_enabled:
        _enqueue_review_ai_jobs(db, review)

    commit_or_conflict(db, "Failed to update review due to a constraint violation.")
    return get_review(db, review.id)


def delete_review(db: Session, review_id: int) -> None:
    review = get_review(db, review_id)
    db.delete(review)
    db.commit()


def add_proposed_edit(
    db: Session,
    review_id: int,
    payload: VisionReviewProposedEditCreate,
) -> VisionReviewProposedEdit:
    from sqlalchemy.exc import IntegrityError, OperationalError

    has_expected_sha = "expected_sha256" in payload.model_fields_set
    attempts = 1 if has_expected_sha else _MAX_CONCURRENT_RETRIES

    for attempt in range(attempts):
        review = _get_review_for_write(db, review_id)
        if review.lifecycle_status in _PROTECTED_EDIT_LIFECYCLES:
            raise ValidationError(
                f"Cannot add proposed edits while Review is '{review.lifecycle_status}'."
            )
        if has_expected_sha:
            _check_expected_sha(review, payload.expected_sha256)

        if payload.recording_id is not None:
            attached_ids = {link.recording_id for link in review.recording_links}
            if payload.recording_id not in attached_ids:
                raise ValidationError(
                    f"Recording {payload.recording_id} is not attached to Review {review_id}."
                )
        if payload.candidate_id is not None and db.get(VisionReviewCandidate, payload.candidate_id) is None:
            raise NotFoundError(f"Vision Review candidate {payload.candidate_id} not found.")

        existing_edits = list(
            db.execute(
                select(VisionReviewProposedEdit).where(VisionReviewProposedEdit.review_id == review.id)
            )
            .scalars()
            .all()
        )
        edit = VisionReviewProposedEdit(
            review_id=review.id,
            recording_id=payload.recording_id,
            candidate_id=payload.candidate_id,
            source=payload.source,
            action=payload.action,
            title=payload.title.strip(),
            rationale=payload.rationale.strip() if payload.rationale and payload.rationale.strip() else None,
            start_seconds=payload.start_seconds,
            end_seconds=payload.end_seconds,
            # Every proposed edit — AI or manual — always starts pending individual approval.
            approval_status="pending",
            alternative_group_key=payload.alternative_group_key,
            is_selected_alternative=payload.is_selected_alternative,
            sort_order=payload.sort_order if payload.sort_order else len(existing_edits),
            metadata_json=payload.metadata_json,
        )
        db.add(edit)
        db.flush()

        all_edits = [*existing_edits, edit]
        prev_lc, next_lc = _reconcile_review_lifecycle(review, all_edits)
        _sync_recordings_for_review_lifecycle(db, review, prev_lc)
        note = f"Added proposed edit '{edit.title}' (pending approval)"
        if prev_lc == "approved" and next_lc == "in_review":
            note += "; Review returned to in review"
        _append_revision(
            db,
            review,
            source="ai_proposal" if edit.source in {"ai_proposal", "ai_alternative"} else "manual",
            summary_note=note,
            edits=all_edits,
            change_event={
                "event_type": "edit_added",
                "edit_id": edit.id,
                "edit_title": edit.title,
                "new_approval_status": "pending",
                "previous_lifecycle_status": prev_lc,
                "new_lifecycle_status": next_lc,
            },
        )

        try:
            db.commit()
            db.refresh(edit)
            return edit
        except (IntegrityError, OperationalError) as exc:
            db.rollback()
            if not has_expected_sha and attempt < attempts - 1 and _is_retryable_sqlite_conflict(exc):
                continue
            raise RevisionConflictError(
                "Concurrent Review update conflict. Reload the latest review state and retry.",
                current_sha256=None,
                current_revision_number=None,
                expected_sha256=payload.expected_sha256 if has_expected_sha else None,
            ) from exc

    raise RevisionConflictError(
        "Concurrent Review update conflict. Reload the latest review state and retry.",
        current_sha256=None,
        current_revision_number=None,
        expected_sha256=None,
    )


def update_proposed_edit(
    db: Session,
    review_id: int,
    edit_id: int,
    payload: VisionReviewProposedEditUpdate,
) -> VisionReviewProposedEdit:
    from sqlalchemy.exc import IntegrityError, OperationalError

    raw_updates = payload.model_dump(exclude_unset=True)
    has_expected_sha = "expected_sha256" in raw_updates
    expected_sha = raw_updates.pop("expected_sha256", None)
    attempts = 1 if has_expected_sha else _MAX_CONCURRENT_RETRIES

    for attempt in range(attempts):
        review = _get_review_for_write(db, review_id)
        if review.lifecycle_status in _PROTECTED_EDIT_LIFECYCLES:
            raise ValidationError(
                f"Cannot modify proposed edits while Review is '{review.lifecycle_status}'."
            )
        if has_expected_sha:
            _check_expected_sha(review, expected_sha)

        edit = db.get(VisionReviewProposedEdit, edit_id)
        if edit is None or edit.review_id != review.id:
            raise NotFoundError(f"Proposed edit {edit_id} not found in Review {review_id}.")

        updates = dict(raw_updates)
        if "recording_id" in updates and updates["recording_id"] is not None:
            attached_ids = {link.recording_id for link in review.recording_links}
            if updates["recording_id"] not in attached_ids:
                raise ValidationError(
                    f"Recording {updates['recording_id']} is not attached to Review {review_id}."
                )

        next_start = updates.get("start_seconds", edit.start_seconds)
        next_end = updates.get("end_seconds", edit.end_seconds)
        if next_start is not None and next_end is not None and next_end < next_start:
            raise ValidationError("end_seconds must be greater than or equal to start_seconds.")

        previous_values = {field: getattr(edit, field) for field in updates}
        previous_approval = edit.approval_status

        apply_updates(
            edit,
            updates,
            non_nullable_fields=frozenset(
                {"action", "title", "approval_status", "is_selected_alternative", "sort_order"}
            ),
        )

        field_changed = any(getattr(edit, field) != prev for field, prev in previous_values.items())
        if not field_changed:
            return edit

        db.flush()
        all_edits = list(
            db.execute(
                select(VisionReviewProposedEdit).where(VisionReviewProposedEdit.review_id == review.id)
            )
            .scalars()
            .all()
        )
        prev_lc, next_lc = _reconcile_review_lifecycle(review, all_edits)
        _sync_recordings_for_review_lifecycle(db, review, prev_lc)
        approval_changed = edit.approval_status != previous_approval
        event_type = (
            "edit_reset"
            if approval_changed and edit.approval_status == "pending"
            else "edit_approved"
            if approval_changed and edit.approval_status == "approved"
            else "edit_rejected"
            if approval_changed and edit.approval_status == "rejected"
            else "edit_updated"
        )
        note = _format_approval_note(
            edit_title=edit.title,
            previous_approval=previous_approval,
            new_approval=edit.approval_status,
            previous_lifecycle=prev_lc,
            new_lifecycle=next_lc,
        )
        _append_revision(
            db,
            review,
            source="approval_update" if approval_changed else "manual",
            summary_note=note,
            edits=all_edits,
            change_event={
                "event_type": event_type,
                "edit_id": edit.id,
                "edit_title": edit.title,
                "previous_approval_status": previous_approval,
                "new_approval_status": edit.approval_status,
                "previous_lifecycle_status": prev_lc,
                "new_lifecycle_status": next_lc,
            },
        )

        try:
            db.commit()
            db.refresh(edit)
            return edit
        except (IntegrityError, OperationalError) as exc:
            db.rollback()
            if not has_expected_sha and attempt < attempts - 1 and _is_retryable_sqlite_conflict(exc):
                continue
            raise RevisionConflictError(
                "Concurrent approval conflict detected. Reload the latest review state and retry.",
                current_sha256=None,
                current_revision_number=None,
                expected_sha256=expected_sha if has_expected_sha else None,
            ) from exc

    raise RevisionConflictError(
        "Concurrent approval conflict detected. Reload the latest review state and retry.",
        current_sha256=None,
        current_revision_number=None,
        expected_sha256=None,
    )


def save_review_revision(
    db: Session,
    review_id: int,
    payload: VisionReviewEditPlanRevisionCreate,
) -> VisionReviewEditPlanRevision:
    review = _get_review_for_write(db, review_id)
    _check_expected_sha(review, payload.expected_sha256)

    revision = _append_revision(
        db,
        review,
        source=payload.source,
        summary_note=payload.summary_note,
        change_event={
            "event_type": "manual_snapshot",
            "previous_lifecycle_status": review.lifecycle_status,
            "new_lifecycle_status": review.lifecycle_status,
        },
    )
    commit_or_conflict(db, "Failed to save review edit-plan revision due to a conflict.")
    db.refresh(revision)
    return revision


def list_review_revisions(db: Session, review_id: int) -> list[VisionReviewEditPlanRevision]:
    review = get_review(db, review_id)
    stmt = (
        select(VisionReviewEditPlanRevision)
        .where(VisionReviewEditPlanRevision.review_id == review.id)
        .order_by(VisionReviewEditPlanRevision.revision_number.desc())
    )
    return list(db.execute(stmt).scalars().all())


def get_review_revision(
    db: Session,
    review_id: int,
    revision_number: int,
) -> VisionReviewEditPlanRevision:
    review = get_review(db, review_id)
    stmt = select(VisionReviewEditPlanRevision).where(
        VisionReviewEditPlanRevision.review_id == review.id,
        VisionReviewEditPlanRevision.revision_number == revision_number,
    )
    revision = db.execute(stmt).scalar_one_or_none()
    if revision is None:
        raise NotFoundError(f"Revision {revision_number} for Review {review.id} not found.")
    return revision


_VALID_AI_ANALYSIS_STATUSES = frozenset({"disabled", "queued", "running", "completed", "failed"})


def set_ai_analysis_state(
    db: Session,
    review_id: int,
    *,
    status: str,
    error: str | None = None,
    production_id: int | None = None,
) -> VisionReview:
    """Internal helper to update AI analysis lifecycle state without bypassing human approval."""
    if status not in _VALID_AI_ANALYSIS_STATUSES:
        raise ValidationError(f"Invalid AI analysis status '{status}'.")
    review = _get_review_for_write(db, review_id)
    previous_lifecycle = review.lifecycle_status
    review.ai_analysis_status = status
    if status == "failed":
        cleaned = (error or "").strip()[:2000]
        review.ai_analysis_error = cleaned or "AI analysis failed."
        # A failed AI run must not leave the Review appearing permanently queued.
        # Return it to manual review so the user can retry or continue editing.
        if review.lifecycle_status == "queued_for_ai":
            review.lifecycle_status = "manual_review"
            _sync_recordings_for_review_lifecycle(db, review, previous_lifecycle)
    else:
        review.ai_analysis_error = None
    if production_id is not None and review.production_id is None:
        review.production_id = production_id
    commit_or_conflict(db, f"Failed to update AI analysis status for Review {review_id}.")
    return get_review(db, review_id)


def add_ai_proposed_edits_batch(
    db: Session,
    review_id: int,
    *,
    edits: list[dict[str, Any]],
    source_job_id: int,
    source_plan_id: int | None = None,
    recording_id: int | None = None,
    provider: str | None = None,
    model_name: str | None = None,
    schema_version: str = "1.0",
    production_id: int | None = None,
    summary_note: str | None = None,
) -> tuple[list[VisionReviewProposedEdit], bool]:
    """Atomically append AI-proposed edits (always pending) with one hash-chained revision.

    Idempotent per ``source_job_id``: retrying after persistence does not duplicate
    proposed edits or append extra revisions.
    """
    from sqlalchemy.exc import IntegrityError, OperationalError

    for attempt in range(_MAX_CONCURRENT_RETRIES):
        review = _get_review_for_write(db, review_id)
        if review.lifecycle_status in _PROTECTED_EDIT_LIFECYCLES:
            raise ValidationError(
                f"Cannot add AI proposed edits while Review is '{review.lifecycle_status}'."
            )

        if recording_id is not None:
            attached_ids = {link.recording_id for link in review.recording_links}
            if recording_id not in attached_ids:
                raise ValidationError(
                    f"Recording {recording_id} is not attached to Review {review_id}."
                )

        existing_edits = list(
            db.execute(
                select(VisionReviewProposedEdit)
                .where(VisionReviewProposedEdit.review_id == review.id)
                .order_by(VisionReviewProposedEdit.sort_order.asc(), VisionReviewProposedEdit.id.asc())
            )
            .scalars()
            .all()
        )
        matching_edits = [
            e
            for e in existing_edits
            if isinstance(e.metadata_json, dict) and e.metadata_json.get("source_job_id") == source_job_id
        ]
        if matching_edits:
            return matching_edits, False

        existing_revisions = list(
            db.execute(
                select(VisionReviewEditPlanRevision.plan_json).where(
                    VisionReviewEditPlanRevision.review_id == review.id
                )
            )
            .scalars()
            .all()
        )
        for rev_plan in existing_revisions:
            if (
                isinstance(rev_plan, dict)
                and isinstance(rev_plan.get("change_event"), dict)
                and rev_plan["change_event"].get("source_job_id") == source_job_id
            ):
                return [], False

        base_sort = len(existing_edits)
        inserted: list[VisionReviewProposedEdit] = []
        for idx, item in enumerate(edits):
            metadata: dict[str, Any] = {
                "source_job_id": source_job_id,
                "source_plan_id": source_plan_id,
                "provider": provider,
                "model_name": model_name,
                "schema_version": schema_version,
            }
            rationale_raw = item.get("rationale")
            rationale = (
                str(rationale_raw).strip()
                if isinstance(rationale_raw, str) and rationale_raw.strip()
                else None
            )
            edit = VisionReviewProposedEdit(
                review_id=review.id,
                recording_id=recording_id,
                candidate_id=None,
                # Hardcoded: AI output can never override source or approval_status.
                source="ai_proposal",
                action=str(item["action"]),
                title=str(item["title"]).strip()[:200],
                rationale=rationale,
                start_seconds=item.get("start_seconds"),
                end_seconds=item.get("end_seconds"),
                approval_status="pending",
                alternative_group_key=None,
                is_selected_alternative=False,
                sort_order=base_sort + idx,
                metadata_json=metadata,
            )
            db.add(edit)
            inserted.append(edit)

        if inserted:
            db.flush()

        if production_id is not None and review.production_id is None:
            review.production_id = production_id

        all_edits = [*existing_edits, *inserted]
        prev_lc = review.lifecycle_status
        if inserted:
            prev_lc, next_lc = _reconcile_review_lifecycle(review, all_edits)
            _sync_recordings_for_review_lifecycle(db, review, prev_lc)
        else:
            next_lc = prev_lc
            if review.lifecycle_status == "queued_for_ai":
                review.lifecycle_status = "manual_review"
                next_lc = "manual_review"

        # Standalone Vision Review jobs aggregate their status in the worker after
        # every recording-specific job finishes. Legacy Production-backed plan jobs
        # retain their existing single-job completion behaviour.
        if production_id is not None:
            review.ai_analysis_status = "completed"
            review.ai_analysis_error = None

        note = summary_note or (
            f"Added {len(inserted)} AI-proposed edit(s) pending human approval."
            if inserted
            else "AI analysis completed with 0 proposed edits."
        )
        _append_revision(
            db,
            review,
            source="ai_proposal",
            summary_note=note,
            edits=all_edits,
            change_event={
                "event_type": "ai_plan_proposals_added",
                "source_job_id": source_job_id,
                "source_plan_id": source_plan_id,
                "proposal_count": len(inserted),
                "provider": provider,
                "model_name": model_name,
                "previous_lifecycle_status": prev_lc,
                "new_lifecycle_status": next_lc,
            },
        )

        try:
            db.commit()
            for edit in inserted:
                db.refresh(edit)
            return inserted, True
        except (IntegrityError, OperationalError) as exc:
            db.rollback()
            if attempt < _MAX_CONCURRENT_RETRIES - 1 and _is_retryable_sqlite_conflict(exc):
                continue
            raise RevisionConflictError(
                "Concurrent Review update conflict while saving AI proposals.",
                current_sha256=None,
                current_revision_number=None,
                expected_sha256=None,
            ) from exc

    raise RevisionConflictError(
        "Concurrent Review update conflict while saving AI proposals.",
        current_sha256=None,
        current_revision_number=None,
        expected_sha256=None,
    )

