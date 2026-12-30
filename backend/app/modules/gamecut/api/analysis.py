from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.analysis import (
    AnalysisPlanCreate,
    AnalysisPlanResponse,
    AnalysisPlanResultsResponse,
    AnalysisPlanUpdate,
    EvidenceCreate,
    EvidenceResponse,
    EvidenceUpdate,
    GameplayEventCreate,
    GameplayEventResponse,
    GameplayEventUpdate,
    TranscriptionCreate,
    TranscriptionResponse,
    TranscriptionUpdate,
    VisualSamplingCreate,
    VisualSamplingResponse,
    VisualSamplingUpdate,
)
from app.modules.gamecut.schemas.common import (
    AnalysisPlanMode,
    AnalysisPlanStatus,
    EvidenceType,
    GameplayEventDecision,
    PaginatedResponse,
    SortDirection,
    VisualSamplingStrategy,
)
from app.modules.gamecut.services import analysis_service

router = APIRouter(tags=["gamecut-analysis"])


# --- Analysis Plans ---


@router.post(
    "/analysis-plans",
    response_model=AnalysisPlanResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create an analysis plan",
)
def create_analysis_plan(
    payload: AnalysisPlanCreate,
    db: Session = Depends(get_db),
) -> AnalysisPlanResponse:
    return AnalysisPlanResponse.model_validate(analysis_service.create_analysis_plan(db, payload))


@router.get(
    "/analysis-plans",
    response_model=PaginatedResponse[AnalysisPlanResponse],
    summary="List analysis plans",
)
def list_analysis_plans(
    project_id: int | None = Query(default=None, ge=1),
    recording_id: int | None = Query(default=None, ge=1),
    mode: AnalysisPlanMode | None = Query(default=None),
    status_filter: AnalysisPlanStatus | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[AnalysisPlanResponse]:
    items, total = analysis_service.list_analysis_plans(
        db,
        project_id=project_id,
        recording_id=recording_id,
        mode=mode,
        status=status_filter,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[AnalysisPlanResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/analysis-plans/{plan_id}",
    response_model=AnalysisPlanResponse,
    summary="Retrieve an analysis plan",
)
def get_analysis_plan(plan_id: int, db: Session = Depends(get_db)) -> AnalysisPlanResponse:
    return AnalysisPlanResponse.model_validate(analysis_service.get_analysis_plan(db, plan_id))


@router.get(
    "/analysis-plans/{plan_id}/results",
    response_model=AnalysisPlanResultsResponse,
    summary="Retrieve an analysis plan together with its linked analysis records",
)
def get_analysis_plan_results(
    plan_id: int,
    db: Session = Depends(get_db),
) -> AnalysisPlanResultsResponse:
    return AnalysisPlanResultsResponse.model_validate(
        analysis_service.get_analysis_plan_results(db, plan_id)
    )


@router.patch(
    "/analysis-plans/{plan_id}",
    response_model=AnalysisPlanResponse,
    summary="Update an analysis plan",
)
def update_analysis_plan(
    plan_id: int,
    payload: AnalysisPlanUpdate,
    db: Session = Depends(get_db),
) -> AnalysisPlanResponse:
    return AnalysisPlanResponse.model_validate(
        analysis_service.update_analysis_plan(db, plan_id, payload)
    )


@router.delete(
    "/analysis-plans/{plan_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an analysis plan",
)
def delete_analysis_plan(plan_id: int, db: Session = Depends(get_db)) -> Response:
    analysis_service.delete_analysis_plan(db, plan_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Transcriptions ---


@router.post(
    "/transcriptions",
    response_model=TranscriptionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a transcription segment",
)
def create_transcription(
    payload: TranscriptionCreate,
    db: Session = Depends(get_db),
) -> TranscriptionResponse:
    return TranscriptionResponse.model_validate(analysis_service.create_transcription(db, payload))


@router.get(
    "/transcriptions",
    response_model=PaginatedResponse[TranscriptionResponse],
    summary="List transcription segments",
)
def list_transcriptions(
    recording_id: int | None = Query(default=None, ge=1),
    analysis_plan_id: int | None = Query(default=None, ge=1),
    language: str | None = Query(default=None),
    speaker: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="start_seconds"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[TranscriptionResponse]:
    items, total = analysis_service.list_transcriptions(
        db,
        recording_id=recording_id,
        analysis_plan_id=analysis_plan_id,
        language=language,
        speaker=speaker,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[TranscriptionResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/transcriptions/{transcription_id}",
    response_model=TranscriptionResponse,
    summary="Retrieve a transcription segment",
)
def get_transcription(
    transcription_id: int,
    db: Session = Depends(get_db),
) -> TranscriptionResponse:
    return TranscriptionResponse.model_validate(
        analysis_service.get_transcription(db, transcription_id)
    )


@router.patch(
    "/transcriptions/{transcription_id}",
    response_model=TranscriptionResponse,
    summary="Update a transcription segment",
)
def update_transcription(
    transcription_id: int,
    payload: TranscriptionUpdate,
    db: Session = Depends(get_db),
) -> TranscriptionResponse:
    return TranscriptionResponse.model_validate(
        analysis_service.update_transcription(db, transcription_id, payload)
    )


@router.delete(
    "/transcriptions/{transcription_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a transcription segment",
)
def delete_transcription(transcription_id: int, db: Session = Depends(get_db)) -> Response:
    analysis_service.delete_transcription(db, transcription_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Evidence ---


@router.post(
    "/evidence",
    response_model=EvidenceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create an analysis evidence record",
)
def create_evidence(
    payload: EvidenceCreate,
    db: Session = Depends(get_db),
) -> EvidenceResponse:
    return EvidenceResponse.model_validate(analysis_service.create_evidence(db, payload))


@router.get(
    "/evidence",
    response_model=PaginatedResponse[EvidenceResponse],
    summary="List analysis evidence records",
)
def list_evidence(
    recording_id: int | None = Query(default=None, ge=1),
    analysis_plan_id: int | None = Query(default=None, ge=1),
    evidence_type: EvidenceType | None = Query(default=None),
    source: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="start_seconds"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[EvidenceResponse]:
    items, total = analysis_service.list_evidence(
        db,
        recording_id=recording_id,
        analysis_plan_id=analysis_plan_id,
        evidence_type=evidence_type,
        source=source,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[EvidenceResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/evidence/{evidence_id}",
    response_model=EvidenceResponse,
    summary="Retrieve an evidence record",
)
def get_evidence(evidence_id: int, db: Session = Depends(get_db)) -> EvidenceResponse:
    return EvidenceResponse.model_validate(analysis_service.get_evidence(db, evidence_id))


@router.patch(
    "/evidence/{evidence_id}",
    response_model=EvidenceResponse,
    summary="Update an evidence record",
)
def update_evidence(
    evidence_id: int,
    payload: EvidenceUpdate,
    db: Session = Depends(get_db),
) -> EvidenceResponse:
    return EvidenceResponse.model_validate(
        analysis_service.update_evidence(db, evidence_id, payload)
    )


@router.delete(
    "/evidence/{evidence_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an evidence record",
)
def delete_evidence(evidence_id: int, db: Session = Depends(get_db)) -> Response:
    analysis_service.delete_evidence(db, evidence_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Gameplay Events ---


@router.post(
    "/gameplay-events",
    response_model=GameplayEventResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a gameplay event",
)
def create_gameplay_event(
    payload: GameplayEventCreate,
    db: Session = Depends(get_db),
) -> GameplayEventResponse:
    return GameplayEventResponse.model_validate(
        analysis_service.create_gameplay_event(db, payload)
    )


@router.get(
    "/gameplay-events",
    response_model=PaginatedResponse[GameplayEventResponse],
    summary="List gameplay events",
)
def list_gameplay_events(
    recording_id: int | None = Query(default=None, ge=1),
    analysis_plan_id: int | None = Query(default=None, ge=1),
    evidence_id: int | None = Query(default=None, ge=1),
    event_type: str | None = Query(default=None),
    decision: GameplayEventDecision | None = Query(default=None),
    source: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="start_seconds"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[GameplayEventResponse]:
    items, total = analysis_service.list_gameplay_events(
        db,
        recording_id=recording_id,
        analysis_plan_id=analysis_plan_id,
        evidence_id=evidence_id,
        event_type=event_type,
        decision=decision,
        source=source,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[GameplayEventResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/gameplay-events/{event_id}",
    response_model=GameplayEventResponse,
    summary="Retrieve a gameplay event",
)
def get_gameplay_event(event_id: int, db: Session = Depends(get_db)) -> GameplayEventResponse:
    return GameplayEventResponse.model_validate(analysis_service.get_gameplay_event(db, event_id))


@router.patch(
    "/gameplay-events/{event_id}",
    response_model=GameplayEventResponse,
    summary="Update a gameplay event",
)
def update_gameplay_event(
    event_id: int,
    payload: GameplayEventUpdate,
    db: Session = Depends(get_db),
) -> GameplayEventResponse:
    return GameplayEventResponse.model_validate(
        analysis_service.update_gameplay_event(db, event_id, payload)
    )


@router.delete(
    "/gameplay-events/{event_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a gameplay event",
)
def delete_gameplay_event(event_id: int, db: Session = Depends(get_db)) -> Response:
    analysis_service.delete_gameplay_event(db, event_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Visual Samplings ---


@router.post(
    "/visual-samplings",
    response_model=VisualSamplingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a visual sampling record",
)
def create_visual_sampling(
    payload: VisualSamplingCreate,
    db: Session = Depends(get_db),
) -> VisualSamplingResponse:
    return VisualSamplingResponse.model_validate(
        analysis_service.create_visual_sampling(db, payload)
    )


@router.get(
    "/visual-samplings",
    response_model=PaginatedResponse[VisualSamplingResponse],
    summary="List visual sampling records",
)
def list_visual_samplings(
    recording_id: int | None = Query(default=None, ge=1),
    analysis_plan_id: int | None = Query(default=None, ge=1),
    strategy: VisualSamplingStrategy | None = Query(default=None),
    sha256: str | None = Query(default=None),
    sort_by: str = Query(default="timestamp_seconds"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[VisualSamplingResponse]:
    items, total = analysis_service.list_visual_samplings(
        db,
        recording_id=recording_id,
        analysis_plan_id=analysis_plan_id,
        strategy=strategy,
        sha256=sha256,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[VisualSamplingResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/visual-samplings/{sampling_id}",
    response_model=VisualSamplingResponse,
    summary="Retrieve a visual sampling record",
)
def get_visual_sampling(
    sampling_id: int,
    db: Session = Depends(get_db),
) -> VisualSamplingResponse:
    return VisualSamplingResponse.model_validate(
        analysis_service.get_visual_sampling(db, sampling_id)
    )


@router.patch(
    "/visual-samplings/{sampling_id}",
    response_model=VisualSamplingResponse,
    summary="Update a visual sampling record",
)
def update_visual_sampling(
    sampling_id: int,
    payload: VisualSamplingUpdate,
    db: Session = Depends(get_db),
) -> VisualSamplingResponse:
    return VisualSamplingResponse.model_validate(
        analysis_service.update_visual_sampling(db, sampling_id, payload)
    )


@router.delete(
    "/visual-samplings/{sampling_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a visual sampling record",
)
def delete_visual_sampling(sampling_id: int, db: Session = Depends(get_db)) -> Response:
    analysis_service.delete_visual_sampling(db, sampling_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
