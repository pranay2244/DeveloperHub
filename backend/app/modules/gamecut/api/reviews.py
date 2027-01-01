from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.common import PaginatedResponse
from app.modules.gamecut.schemas.reviews import (
    ReviewAiAnalysisStatus,
    ReviewLifecycleStatus,
    VisionReviewCreate,
    VisionReviewDetailResponse,
    VisionReviewEditPlanRevisionCreate,
    VisionReviewEditPlanRevisionResponse,
    VisionReviewProposedEditCreate,
    VisionReviewProposedEditResponse,
    VisionReviewProposedEditUpdate,
    VisionReviewSummaryResponse,
    VisionReviewUpdate,
)
from app.modules.gamecut.services import review_service

router = APIRouter(prefix="/vision-review/reviews", tags=["gamecut-vision-reviews"])


@router.post(
    "",
    response_model=VisionReviewDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a Vision Review with one or more source recordings",
)
def create_review(
    payload: VisionReviewCreate,
    db: Session = Depends(get_db),
) -> VisionReviewDetailResponse:
    review = review_service.create_review(db, payload)
    return VisionReviewDetailResponse(**review_service.serialize_review_detail(review))


@router.post(
    "/{review_id}/analyze",
    response_model=VisionReviewDetailResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Queue or resume local AI analysis for a Vision Review",
)
def enqueue_review_ai_analysis(
    review_id: int,
    db: Session = Depends(get_db),
) -> VisionReviewDetailResponse:
    review = review_service.enqueue_review_ai_analysis(db, review_id)
    return VisionReviewDetailResponse(**review_service.serialize_review_detail(review))


@router.get(
    "",
    response_model=PaginatedResponse[VisionReviewSummaryResponse],
    summary="List Vision Reviews",
)
def list_reviews(
    lifecycle_status: ReviewLifecycleStatus | None = Query(default=None),
    completed_only: bool = Query(default=False),
    ai_analysis_status: ReviewAiAnalysisStatus | None = Query(default=None),
    project_id: int | None = Query(default=None, ge=1),
    search: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[VisionReviewSummaryResponse]:
    items, total = review_service.list_reviews(
        db,
        lifecycle_status=lifecycle_status,
        completed_only=completed_only,
        ai_analysis_status=ai_analysis_status,
        project_id=project_id,
        search=search,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[
            VisionReviewSummaryResponse(**review_service.serialize_review_summary(item))
            for item in items
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{review_id}",
    response_model=VisionReviewDetailResponse,
    summary="Retrieve a Vision Review with attached recordings and proposed edits",
)
def get_review(
    review_id: int,
    db: Session = Depends(get_db),
) -> VisionReviewDetailResponse:
    review = review_service.get_review(db, review_id)
    return VisionReviewDetailResponse(**review_service.serialize_review_detail(review))


@router.patch(
    "/{review_id}",
    response_model=VisionReviewDetailResponse,
    summary="Update a Vision Review",
)
def update_review(
    review_id: int,
    payload: VisionReviewUpdate,
    db: Session = Depends(get_db),
) -> VisionReviewDetailResponse:
    review = review_service.update_review(db, review_id, payload)
    return VisionReviewDetailResponse(**review_service.serialize_review_detail(review))


@router.delete(
    "/{review_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a Vision Review (source recordings are preserved)",
)
def delete_review(
    review_id: int,
    db: Session = Depends(get_db),
) -> Response:
    review_service.delete_review(db, review_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{review_id}/edits",
    response_model=VisionReviewProposedEditResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a proposed edit to a Vision Review (always starts pending approval)",
)
def add_proposed_edit(
    review_id: int,
    payload: VisionReviewProposedEditCreate,
    db: Session = Depends(get_db),
) -> VisionReviewProposedEditResponse:
    edit = review_service.add_proposed_edit(db, review_id, payload)
    return VisionReviewProposedEditResponse.model_validate(edit)


@router.patch(
    "/{review_id}/edits/{edit_id}",
    response_model=VisionReviewProposedEditResponse,
    summary="Individually approve, reject, or update a proposed edit",
)
def update_proposed_edit(
    review_id: int,
    edit_id: int,
    payload: VisionReviewProposedEditUpdate,
    db: Session = Depends(get_db),
) -> VisionReviewProposedEditResponse:
    edit = review_service.update_proposed_edit(db, review_id, edit_id, payload)
    return VisionReviewProposedEditResponse.model_validate(edit)


@router.get(
    "/{review_id}/revisions",
    response_model=list[VisionReviewEditPlanRevisionResponse],
    summary="List immutable edit-plan revisions for a Vision Review",
)
def list_review_revisions(
    review_id: int,
    db: Session = Depends(get_db),
) -> list[VisionReviewEditPlanRevisionResponse]:
    revisions = review_service.list_review_revisions(db, review_id)
    return [VisionReviewEditPlanRevisionResponse.model_validate(rev) for rev in revisions]


@router.get(
    "/{review_id}/revisions/{revision_number}",
    response_model=VisionReviewEditPlanRevisionResponse,
    summary="Retrieve a specific edit-plan revision for a Vision Review",
)
def get_review_revision(
    review_id: int,
    revision_number: int,
    db: Session = Depends(get_db),
) -> VisionReviewEditPlanRevisionResponse:
    revision = review_service.get_review_revision(db, review_id, revision_number)
    return VisionReviewEditPlanRevisionResponse.model_validate(revision)


@router.post(
    "/{review_id}/revisions",
    response_model=VisionReviewEditPlanRevisionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Snapshot current Review edit plan as an immutable revision",
)
def save_review_revision(
    review_id: int,
    payload: VisionReviewEditPlanRevisionCreate,
    db: Session = Depends(get_db),
) -> VisionReviewEditPlanRevisionResponse:
    revision = review_service.save_review_revision(db, review_id, payload)
    return VisionReviewEditPlanRevisionResponse.model_validate(revision)
