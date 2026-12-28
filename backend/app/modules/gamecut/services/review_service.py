from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.modules.gamecut.models import (
    Deliverable,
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


def create_review(db: Session, payload: VisionReviewCreate) -> VisionReview:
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
    # No fake AI analysis: when enabled, the Review honestly enters the queued state
    # awaiting a future local AI analysis worker.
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

    commit_or_conflict(db, "Failed to create review due to a constraint violation.")
    return get_review(db, review.id)


def list_reviews(
    db: Session,
    *,
    lifecycle_status: str | None = None,
    ai_analysis_status: str | None = None,
    project_id: int | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[VisionReview], int]:
    stmt = select(VisionReview)
    if lifecycle_status:
        stmt = stmt.where(VisionReview.lifecycle_status == lifecycle_status)
    if ai_analysis_status:
        stmt = stmt.where(VisionReview.ai_analysis_status == ai_analysis_status)
    if project_id is not None:
        stmt = stmt.where(VisionReview.project_id == project_id)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                VisionReview.name.ilike(pattern, escape="\\"),
                VisionReview.instructions.ilike(pattern, escape="\\"),
            )
        )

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


def update_review(
    db: Session,
    review_id: int,
    payload: VisionReviewUpdate,
) -> VisionReview:
    review = get_review(db, review_id)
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

    if recording_ids is not None:
        recordings = _validate_recordings(db, recording_ids)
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
    review = get_review(db, review_id)
    if payload.recording_id is not None:
        attached_ids = {link.recording_id for link in review.recording_links}
        if payload.recording_id not in attached_ids:
            raise ValidationError(
                f"Recording {payload.recording_id} is not attached to Review {review_id}."
            )
    if payload.candidate_id is not None and db.get(VisionReviewCandidate, payload.candidate_id) is None:
        raise NotFoundError(f"Vision Review candidate {payload.candidate_id} not found.")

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
        sort_order=payload.sort_order if payload.sort_order else len(review.proposed_edits),
        metadata_json=payload.metadata_json,
    )
    if review.lifecycle_status == "manual_review":
        review.lifecycle_status = "in_review"
    db.add(edit)
    commit_or_conflict(db, "Failed to create proposed edit due to a constraint violation.")
    db.refresh(edit)
    return edit


def update_proposed_edit(
    db: Session,
    review_id: int,
    edit_id: int,
    payload: VisionReviewProposedEditUpdate,
) -> VisionReviewProposedEdit:
    review = get_review(db, review_id)
    edit = db.get(VisionReviewProposedEdit, edit_id)
    if edit is None or edit.review_id != review.id:
        raise NotFoundError(f"Proposed edit {edit_id} not found in Review {review_id}.")

    updates = payload.model_dump(exclude_unset=True)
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

    apply_updates(
        edit,
        updates,
        non_nullable_fields=frozenset({"action", "title", "approval_status", "is_selected_alternative", "sort_order"}),
    )

    commit_or_conflict(db, "Failed to update proposed edit due to a constraint violation.")
    db.refresh(edit)
    return edit


def _build_plan_snapshot(review: VisionReview, next_revision: int) -> dict[str, Any]:
    return {
        "schema_version": "1.0",
        "review_id": review.id,
        "revision_number": next_revision,
        "name": review.name,
        "instructions": review.instructions,
        "ai_review_enabled": review.ai_review_enabled,
        "ai_analysis_status": review.ai_analysis_status,
        "lifecycle_status": review.lifecycle_status,
        "recording_ids": [link.recording_id for link in review.recording_links],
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
            for edit in review.proposed_edits
        ],
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }


def save_review_revision(
    db: Session,
    review_id: int,
    payload: VisionReviewEditPlanRevisionCreate,
) -> VisionReviewEditPlanRevision:
    review = get_review(db, review_id)
    if payload.expected_sha256 != review.current_revision_sha256:
        raise RevisionConflictError(
            "Review edit-plan version mismatch. Reload the latest review state before saving.",
            current_sha256=review.current_revision_sha256,
            current_revision_number=review.current_revision_number,
            expected_sha256=payload.expected_sha256,
        )

    next_revision = review.current_revision_number + 1
    plan_json = _build_plan_snapshot(review, next_revision)
    sha256 = compute_sha256(canonical_json_bytes(plan_json))

    revision = VisionReviewEditPlanRevision(
        review_id=review.id,
        revision_number=next_revision,
        sha256=sha256,
        parent_sha256=review.current_revision_sha256,
        source=payload.source,
        lifecycle_status=review.lifecycle_status,
        instructions_snapshot=review.instructions,
        plan_json=plan_json,
        summary_note=payload.summary_note,
    )
    review.current_revision_number = next_revision
    review.current_revision_sha256 = sha256
    db.add(revision)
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
