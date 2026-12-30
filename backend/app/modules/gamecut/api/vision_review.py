from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import RecordingSummaryResponse
from app.modules.gamecut.schemas.common import PaginatedResponse
from app.modules.gamecut.schemas.vision_review import (
    AnnotationContractSaveRequest,
    AnnotationSaveRequest,
    AnnotationSaveResponse,
    AnnotationStateResponse,
    CandidateReopenRequest,
    MediaAssetKind,
    VisionReviewCandidateCreate,
    VisionReviewCandidateResponse,
    VisionReviewDecision,
    VisionReviewRevisionResponse,
    VisionReviewStateResponse,
    VisionReviewStatus,
)
from app.modules.gamecut.services import media_service, vision_review_service

router = APIRouter(prefix="/vision-review", tags=["gamecut-vision-review"])


def _get_app_settings(request: Request) -> Settings:
    return getattr(request.app.state, "settings", get_settings())


def _safe_header_filename(raw_name: str) -> str:
    """Strip CR/LF, control chars, quotes, and separators from a Content-Disposition filename."""
    cleaned = raw_name.replace("\\", "/").rsplit("/", 1)[-1]
    cleaned = "".join(ch for ch in cleaned if 32 <= ord(ch) < 127 and ch not in {'"', "\\"})
    return cleaned.strip() or "media"


def _build_media_response(
    request: Request,
    media: media_service.ResolvedMediaFile,
    range_header: str | None,
    chunk_size: int,
) -> Response:
    byte_range = media_service.parse_byte_range(range_header, media.file_size)
    safe_filename = _safe_header_filename(media.filename)
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(byte_range.content_length),
        "Content-Disposition": f'inline; filename="{safe_filename}"',
    }
    status_code = status.HTTP_200_OK
    if byte_range.is_partial:
        status_code = status.HTTP_206_PARTIAL_CONTENT
        headers["Content-Range"] = f"bytes {byte_range.start}-{byte_range.end}/{media.file_size}"

    if request.method == "HEAD" or byte_range.content_length == 0:
        return Response(status_code=status_code, media_type=media.media_type, headers=headers)

    return StreamingResponse(
        media_service.iter_file_range(
            media.path,
            byte_range.start,
            byte_range.content_length,
            chunk_size,
        ),
        status_code=status_code,
        media_type=media.media_type,
        headers=headers,
    )


@router.get("/state", response_model=VisionReviewStateResponse, summary="Get Vision Review workspace state")
def get_state(
    response: Response,
    project_id: int | None = Query(default=None, ge=1),
    recording_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> VisionReviewStateResponse:
    response.headers["Cache-Control"] = "no-store"
    state = vision_review_service.get_review_state(
        db,
        settings,
        project_id=project_id,
        recording_id=recording_id,
    )
    return VisionReviewStateResponse(
        candidates=[VisionReviewCandidateResponse.model_validate(c) for c in state["candidates"]],
        recordings=[RecordingSummaryResponse.model_validate(r) for r in state["recordings"]],
        status_counts=state["status_counts"],
        total_candidates=state["total_candidates"],
        media_roots_configured=state["media_roots_configured"],
    )


@router.post(
    "/candidates",
    response_model=VisionReviewCandidateResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a Vision Review candidate",
)
def create_candidate(
    payload: VisionReviewCandidateCreate,
    db: Session = Depends(get_db),
) -> VisionReviewCandidateResponse:
    return VisionReviewCandidateResponse.model_validate(vision_review_service.create_candidate(db, payload))


@router.get(
    "/candidates",
    response_model=PaginatedResponse[VisionReviewCandidateResponse],
    summary="List Vision Review candidates",
)
def list_candidates(
    recording_id: int | None = Query(default=None, ge=1),
    project_id: int | None = Query(default=None, ge=1),
    deliverable_id: int | None = Query(default=None, ge=1),
    review_status: VisionReviewStatus | None = Query(default=None),
    decision: VisionReviewDecision | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[VisionReviewCandidateResponse]:
    items, total = vision_review_service.list_candidates(
        db,
        recording_id=recording_id,
        project_id=project_id,
        deliverable_id=deliverable_id,
        review_status=review_status,
        decision=decision,
        search=search,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[VisionReviewCandidateResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/candidates/{candidate_key}",
    response_model=VisionReviewCandidateResponse,
    summary="Retrieve a Vision Review candidate",
)
def get_candidate(
    candidate_key: str,
    db: Session = Depends(get_db),
) -> VisionReviewCandidateResponse:
    return VisionReviewCandidateResponse.model_validate(
        vision_review_service.get_candidate(db, candidate_key)
    )


@router.get(
    "/candidates/{candidate_key}/annotations",
    response_model=AnnotationStateResponse,
    summary="Retrieve current annotation state for a candidate",
)
def get_annotations(
    candidate_key: str,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> AnnotationStateResponse:
    response.headers["Cache-Control"] = "no-store"
    state = vision_review_service.get_annotation_state(db, settings, candidate_key)
    return AnnotationStateResponse(**state)


@router.put(
    "/candidates/{candidate_key}/annotations",
    response_model=AnnotationSaveResponse,
    summary="Save annotations with expected_sha256 optimistic concurrency",
)
def save_annotations(
    candidate_key: str,
    payload: AnnotationSaveRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> AnnotationSaveResponse:
    result = vision_review_service.save_annotations(db, settings, candidate_key, payload)
    return AnnotationSaveResponse(**result)


@router.put(
    "/annotations",
    response_model=AnnotationSaveResponse,
    summary="Save annotations by candidate_key in request body (contract convenience route)",
)
def save_annotations_contract(
    payload: AnnotationContractSaveRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> AnnotationSaveResponse:
    save_payload = AnnotationSaveRequest(**payload.model_dump(exclude={"candidate_key"}))
    result = vision_review_service.save_annotations(db, settings, payload.candidate_key, save_payload)
    return AnnotationSaveResponse(**result)


@router.post(
    "/candidates/{candidate_key}/reopen",
    response_model=AnnotationSaveResponse,
    summary="Reopen a candidate for re-review as a new immutable revision",
)
def reopen_candidate(
    candidate_key: str,
    payload: CandidateReopenRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> AnnotationSaveResponse:
    result = vision_review_service.reopen_candidate(
        db,
        settings,
        candidate_key,
        expected_sha256=payload.expected_sha256,
        summary_note=payload.summary_note,
    )
    return AnnotationSaveResponse(**result)


@router.get(
    "/candidates/{candidate_key}/revisions",
    response_model=list[VisionReviewRevisionResponse],
    summary="List immutable revision history for a candidate",
)
def list_revisions(
    candidate_key: str,
    db: Session = Depends(get_db),
) -> list[VisionReviewRevisionResponse]:
    revisions = vision_review_service.list_revisions(db, candidate_key)
    return [VisionReviewRevisionResponse.model_validate(rev) for rev in revisions]


@router.get(
    "/candidates/{candidate_key}/revisions/{revision_number}",
    response_model=VisionReviewRevisionResponse,
    summary="Retrieve a specific historical annotation revision",
)
def get_revision(
    candidate_key: str,
    revision_number: int,
    db: Session = Depends(get_db),
) -> VisionReviewRevisionResponse:
    revision = vision_review_service.get_revision(db, candidate_key, revision_number)
    return VisionReviewRevisionResponse.model_validate(revision)


@router.get(
    "/media/recordings/{recording_id}",
    summary="Stream a recording media file with HTTP Range support",
)
@router.head(
    "/media/recordings/{recording_id}",
    summary="Retrieve recording media headers with HTTP Range support",
)
def stream_recording_media(
    recording_id: int,
    request: Request,
    range_header: str | None = Header(default=None, alias="Range"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> Response:
    media = media_service.resolve_recording_media(db, settings, recording_id)
    return _build_media_response(request, media, range_header, settings.media_stream_chunk_size)


@router.get(
    "/media/candidates/{candidate_key}/{asset_kind}",
    summary="Stream a candidate clip or thumbnail with HTTP Range support",
)
@router.head(
    "/media/candidates/{candidate_key}/{asset_kind}",
    summary="Retrieve candidate media headers with HTTP Range support",
)
def stream_candidate_media(
    candidate_key: str,
    asset_kind: MediaAssetKind,
    request: Request,
    range_header: str | None = Header(default=None, alias="Range"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> Response:
    candidate = vision_review_service.get_candidate(db, candidate_key)
    media = media_service.resolve_candidate_media(db, settings, candidate, asset_kind)
    return _build_media_response(request, media, range_header, settings.media_stream_chunk_size)
