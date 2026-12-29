from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Response, status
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
)
from app.modules.pipeline.services import (
    build_content_piece_view,
    build_run_view,
    create_vision_review_for_run,
    enqueue_ai_plan_for_run,
    initiate_production,
    publish_run_deliverable,
    update_run_stage,
)

DbSession = Annotated[Session, Depends(get_db)]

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
