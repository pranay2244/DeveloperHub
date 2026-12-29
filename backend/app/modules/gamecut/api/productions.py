from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.analysis import ProductionAnalysisResponse
from app.modules.gamecut.schemas.channel_assets import ChannelAssetResponse
from app.modules.gamecut.schemas.common import PaginatedResponse, ProductionStatus, SortDirection
from app.modules.gamecut.schemas.production import (
    ProductionCreate,
    ProductionJobCreate,
    ProductionJobResponse,
    ProductionResponse,
    ProductionUpdate,
)
from app.modules.gamecut.services import (
    analysis_service,
    channel_asset_service,
    production_service,
)

router = APIRouter(prefix="/productions", tags=["gamecut-productions"])


@router.post(
    "",
    response_model=ProductionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a production run",
)
def create_production(
    payload: ProductionCreate,
    db: Session = Depends(get_db),
) -> ProductionResponse:
    return ProductionResponse.model_validate(production_service.create_production(db, payload))


@router.get("", response_model=PaginatedResponse[ProductionResponse], summary="List productions")
def list_productions(
    project_id: int | None = Query(default=None, ge=1),
    deliverable_id: int | None = Query(default=None, ge=1),
    status_filter: ProductionStatus | None = Query(default=None, alias="status"),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ProductionResponse]:
    items, total = production_service.list_productions(
        db,
        project_id=project_id,
        deliverable_id=deliverable_id,
        status=status_filter,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ProductionResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{production_id}", response_model=ProductionResponse, summary="Retrieve a production run")
def get_production(production_id: int, db: Session = Depends(get_db)) -> ProductionResponse:
    return ProductionResponse.model_validate(production_service.get_production(db, production_id))


@router.patch("/{production_id}", response_model=ProductionResponse, summary="Update a production run")
def update_production(
    production_id: int,
    payload: ProductionUpdate,
    db: Session = Depends(get_db),
) -> ProductionResponse:
    return ProductionResponse.model_validate(
        production_service.update_production(db, production_id, payload)
    )


@router.delete(
    "/{production_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a production run",
)
def delete_production(production_id: int, db: Session = Depends(get_db)) -> Response:
    production_service.delete_production(db, production_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{production_id}/jobs",
    response_model=ProductionJobResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a job inside a production run",
)
def create_production_job(
    production_id: int,
    payload: ProductionJobCreate,
    db: Session = Depends(get_db),
) -> ProductionJobResponse:
    return ProductionJobResponse.model_validate(
        production_service.create_production_job(db, production_id, payload)
    )


@router.get(
    "/{production_id}/channel-assets",
    response_model=list[ChannelAssetResponse],
    summary="List channel assets linked to a production run",
)
def list_production_channel_assets(
    production_id: int,
    db: Session = Depends(get_db),
) -> list[ChannelAssetResponse]:
    items = channel_asset_service.list_production_channel_assets(db, production_id)
    return [ChannelAssetResponse.model_validate(item) for item in items]


@router.get(
    "/{production_id}/analysis",
    response_model=ProductionAnalysisResponse,
    summary="Retrieve analysis plan and results linked to a production run",
)
def get_production_analysis(
    production_id: int,
    db: Session = Depends(get_db),
) -> ProductionAnalysisResponse:
    return ProductionAnalysisResponse.model_validate(
        analysis_service.get_production_analysis(db, production_id)
    )
