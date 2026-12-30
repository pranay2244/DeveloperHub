from __future__ import annotations

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.codeacademy.schemas.common import PaginatedResponse
from app.modules.codeacademy.schemas.content import (
    ProductionRunCreate,
    ProductionRunResponse,
    ProductionRunUpdate,
)
from app.modules.codeacademy.services import content_service

router = APIRouter(tags=["codeacademy-production-runs"])


@router.post(
    "/content-pieces/{content_piece_id}/production-runs",
    response_model=ProductionRunResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a production run for a content piece",
)
def create_production_run(
    payload: ProductionRunCreate,
    content_piece_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> ProductionRunResponse:
    return ProductionRunResponse.model_validate(
        content_service.create_production_run(db, content_piece_id, payload)
    )


@router.get(
    "/content-pieces/{content_piece_id}/production-runs",
    response_model=PaginatedResponse[ProductionRunResponse],
    summary="List production runs for a content piece",
)
def list_production_runs(
    content_piece_id: int = Path(..., ge=1),
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ProductionRunResponse]:
    items, total = content_service.list_production_runs(
        db,
        content_piece_id,
        status=status_filter,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ProductionRunResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/production-runs/{production_run_id}",
    response_model=ProductionRunResponse,
    summary="Retrieve a production run",
)
def get_production_run(
    production_run_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> ProductionRunResponse:
    return ProductionRunResponse.model_validate(
        content_service.get_production_run(db, production_run_id)
    )


@router.patch(
    "/production-runs/{production_run_id}",
    response_model=ProductionRunResponse,
    summary="Update a production run",
)
def update_production_run(
    payload: ProductionRunUpdate,
    production_run_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> ProductionRunResponse:
    return ProductionRunResponse.model_validate(
        content_service.update_production_run(db, production_run_id, payload)
    )
