from __future__ import annotations

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.codeacademy.schemas.workflow import WorkflowStageInstanceUpdate
from app.modules.pipeline.schemas import (
    PipelineAiPlanRequest,
    PipelineAiPlanResponse,
    PipelineContentPieceViewResponse,
    PipelineInitiateRequest,
    PipelinePublishRequest,
    PipelineRunViewResponse,
    PipelineVisionReviewCreateRequest,
    PublishingChannelListResponse,
    YouTubeUploadActionRequest,
    YouTubeUploadCancelResponse,
    YouTubeUploadCreateRequest,
    YouTubeUploadDetailResponse,
    YouTubeUploadEnqueueResponse,
    YouTubeUploadListResponse,
    YouTubeUploadReadinessResponse,
)
from app.modules.pipeline.services import (
    build_content_piece_view,
    build_run_view,
    cancel_youtube_upload,
    create_vision_review_for_run,
    enqueue_ai_plan_for_run,
    enqueue_youtube_upload,
    evaluate_upload_readiness,
    get_youtube_upload,
    initiate_production,
    list_deliverable_youtube_uploads,
    list_publishing_channels,
    publish_run_deliverable,
    retry_youtube_upload,
    update_run_stage,
)

DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]

router = APIRouter(tags=["pipeline"])


@router.post(
    "/content-pieces/{content_piece_id}/initiate",
    response_model=PipelineRunViewResponse,
    status_code=status.HTTP_201_CREATED,
)
def initiate_content_piece_pipeline(
    content_piece_id: Annotated[int, Path(ge=1)],
    payload: PipelineInitiateRequest,
    response: Response,
    db: DbSession,
) -> dict[str, object]:
    """Initiate a production run, workflow, GameCut project/deliverable, and link.

    Idempotent per ProductionRun: returns HTTP 200 on replay without duplicating records.
    """
    view, created = initiate_production(db, content_piece_id, payload)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return view


@router.post(
    "/runs/{run_id}/vision-review",
    response_model=PipelineRunViewResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_run_vision_review(
    run_id: Annotated[int, Path(ge=1)],
    payload: PipelineVisionReviewCreateRequest,
    db: DbSession,
) -> dict[str, object]:
    """Create and link a Vision Review reusing existing GameCut project recordings."""
    return create_vision_review_for_run(db, run_id, payload)


@router.get(
    "/runs/{run_id}",
    response_model=PipelineRunViewResponse,
    status_code=status.HTTP_200_OK,
)
def get_pipeline_run(
    run_id: Annotated[int, Path(ge=1)],
    db: DbSession,
) -> dict[str, object]:
    """Return the unified read-only pipeline projection for a ProductionRun."""
    return build_run_view(db, run_id)


@router.get(
    "/content-pieces/{content_piece_id}",
    response_model=PipelineContentPieceViewResponse,
    status_code=status.HTTP_200_OK,
)
def get_pipeline_content_piece(
    content_piece_id: Annotated[int, Path(ge=1)],
    db: DbSession,
) -> dict[str, object]:
    """Return all orchestrated production runs for a ContentPiece."""
    return build_content_piece_view(db, content_piece_id)


@router.patch(
    "/runs/{run_id}/stages/{stage_instance_id}",
    response_model=PipelineRunViewResponse,
    status_code=status.HTTP_200_OK,
)
def patch_pipeline_run_stage(
    run_id: Annotated[int, Path(ge=1)],
    stage_instance_id: Annotated[int, Path(ge=1)],
    payload: WorkflowStageInstanceUpdate,
    db: DbSession,
) -> dict[str, object]:
    """Transition a workflow stage via CodeAcademy's engine and roll up run status."""
    return update_run_stage(db, run_id, stage_instance_id, payload)


@router.post(
    "/runs/{run_id}/publish",
    response_model=PipelineRunViewResponse,
    status_code=status.HTTP_200_OK,
)
def publish_pipeline_run(
    run_id: Annotated[int, Path(ge=1)],
    payload: PipelinePublishRequest,
    db: DbSession,
) -> dict[str, object]:
    """Manually record publishing completion after enforcing approval and review gates."""
    return publish_run_deliverable(db, run_id, payload)


@router.post(
    "/runs/{run_id}/ai-plan",
    response_model=PipelineAiPlanResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def queue_run_ai_plan(
    run_id: Annotated[int, Path(ge=1)],
    payload: PipelineAiPlanRequest,
    response: Response,
    db: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, object]:
    """Queue an idempotent AI editing-plan job for a production run (202 new, 200 replay)."""
    result, queued = enqueue_ai_plan_for_run(db, run_id, payload, settings=settings)
    response.status_code = status.HTTP_202_ACCEPTED if queued else status.HTTP_200_OK
    return result


# ---------------------------------------------------------------------------
# YouTube publishing APIs (Phase 8 Step 8.4)
# ---------------------------------------------------------------------------


@router.get(
    "/publishing/channels",
    response_model=PublishingChannelListResponse,
    status_code=status.HTTP_200_OK,
)
def get_publishing_channels(
    db: DbSession,
    settings: AppSettings,
) -> dict[str, object]:
    """List YouTube channels configured and evaluated for publishing eligibility."""
    return list_publishing_channels(db, settings)


@router.get(
    "/deliverables/{deliverable_id}/youtube/readiness",
    response_model=YouTubeUploadReadinessResponse,
    status_code=status.HTTP_200_OK,
)
def get_deliverable_youtube_readiness(
    deliverable_id: Annotated[int, Path(ge=1)],
    db: DbSession,
    settings: AppSettings,
    youtube_channel_id: Annotated[int | None, Query(ge=1)] = None,
    channel_key: Annotated[str | None, Query(min_length=1, max_length=80)] = None,
    source_asset_id: Annotated[int | None, Query(ge=1)] = None,
    thumbnail_asset_id: Annotated[int | None, Query(ge=1)] = None,
    title: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    privacy_status: Annotated[str | None, Query(min_length=1, max_length=16)] = None,
    publish_at: Annotated[datetime | None, Query()] = None,
) -> dict[str, object]:
    """Evaluate strict YouTube upload readiness for a GameCut Deliverable."""
    return evaluate_upload_readiness(
        db,
        deliverable_id,
        settings=settings,
        youtube_channel_id=youtube_channel_id,
        channel_key=channel_key,
        source_asset_id=source_asset_id,
        thumbnail_asset_id=thumbnail_asset_id,
        title=title,
        privacy_status=privacy_status,
        publish_at=publish_at,
    )


@router.post(
    "/deliverables/{deliverable_id}/youtube/uploads",
    response_model=YouTubeUploadEnqueueResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def create_deliverable_youtube_upload(
    deliverable_id: Annotated[int, Path(ge=1)],
    payload: YouTubeUploadCreateRequest,
    response: Response,
    db: DbSession,
    settings: AppSettings,
) -> dict[str, object]:
    """Human-triggered enqueue of a resumable YouTube upload job (202 new, 200 replay)."""
    result, created = enqueue_youtube_upload(db, deliverable_id, payload, settings=settings)
    response.status_code = status.HTTP_202_ACCEPTED if created else status.HTTP_200_OK
    return result


@router.get(
    "/deliverables/{deliverable_id}/youtube/uploads",
    response_model=YouTubeUploadListResponse,
    status_code=status.HTTP_200_OK,
)
def get_deliverable_youtube_upload_history(
    deliverable_id: Annotated[int, Path(ge=1)],
    db: DbSession,
    settings: AppSettings,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, object]:
    """List active and historical YouTube uploads for a GameCut Deliverable."""
    return list_deliverable_youtube_uploads(
        db,
        deliverable_id,
        settings=settings,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/youtube/uploads/{upload_id}",
    response_model=YouTubeUploadDetailResponse,
    status_code=status.HTTP_200_OK,
)
def get_youtube_upload_status(
    upload_id: Annotated[int, Path(ge=1)],
    db: DbSession,
    settings: AppSettings,
) -> dict[str, object]:
    """Retrieve safe status and attempt history for a single YouTube upload."""
    return get_youtube_upload(db, upload_id, settings=settings)


@router.post(
    "/youtube/uploads/{upload_id}/retry",
    response_model=YouTubeUploadDetailResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def post_retry_youtube_upload(
    upload_id: Annotated[int, Path(ge=1)],
    payload: YouTubeUploadActionRequest,
    db: DbSession,
    settings: AppSettings,
) -> dict[str, object]:
    """Human-triggered retry for an eligible failed YouTube upload."""
    return retry_youtube_upload(db, upload_id, payload, settings=settings)


@router.post(
    "/youtube/uploads/{upload_id}/cancel",
    response_model=YouTubeUploadCancelResponse,
    status_code=status.HTTP_200_OK,
)
def post_cancel_youtube_upload(
    upload_id: Annotated[int, Path(ge=1)],
    payload: YouTubeUploadActionRequest,
    db: DbSession,
    settings: AppSettings,
) -> dict[str, object]:
    """Human-triggered safe local cancellation (never claims remote video deletion)."""
    return cancel_youtube_upload(db, upload_id, payload, settings=settings)
