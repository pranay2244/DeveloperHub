from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.common import JobStatus, JobType, PaginatedResponse, SortDirection
from app.modules.gamecut.schemas.production import (
    ProductionJobAttemptCreate,
    ProductionJobAttemptResponse,
    ProductionJobAttemptUpdate,
    ProductionJobResponse,
    ProductionJobUpdate,
)
from app.modules.gamecut.services import production_service

router = APIRouter(prefix="/production-jobs", tags=["gamecut-production-jobs"])


@router.get("", response_model=PaginatedResponse[ProductionJobResponse], summary="List production jobs")
def list_production_jobs(
    production_id: int | None = Query(default=None, ge=1),
    job_type: JobType | None = Query(default=None),
    status_filter: JobStatus | None = Query(default=None, alias="status"),
    sort_by: str = Query(default="sort_order"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ProductionJobResponse]:
    items, total = production_service.list_production_jobs(
        db,
        production_id=production_id,
        job_type=job_type,
        status=status_filter,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ProductionJobResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{job_id}", response_model=ProductionJobResponse, summary="Retrieve a production job")
def get_production_job(job_id: int, db: Session = Depends(get_db)) -> ProductionJobResponse:
    return ProductionJobResponse.model_validate(production_service.get_production_job(db, job_id))


@router.patch("/{job_id}", response_model=ProductionJobResponse, summary="Update a production job")
def update_production_job(
    job_id: int,
    payload: ProductionJobUpdate,
    db: Session = Depends(get_db),
) -> ProductionJobResponse:
    return ProductionJobResponse.model_validate(
        production_service.update_production_job(db, job_id, payload)
    )


@router.post(
    "/{job_id}/attempts",
    response_model=ProductionJobAttemptResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record a production job attempt",
)
def create_job_attempt(
    job_id: int,
    payload: ProductionJobAttemptCreate,
    db: Session = Depends(get_db),
) -> ProductionJobAttemptResponse:
    return ProductionJobAttemptResponse.model_validate(
        production_service.create_job_attempt(db, job_id, payload)
    )


@router.patch(
    "/{job_id}/attempts/{attempt_id}",
    response_model=ProductionJobAttemptResponse,
    summary="Update a production job attempt",
)
def update_job_attempt(
    job_id: int,
    attempt_id: int,
    payload: ProductionJobAttemptUpdate,
    db: Session = Depends(get_db),
) -> ProductionJobAttemptResponse:
    return ProductionJobAttemptResponse.model_validate(
        production_service.update_job_attempt(db, job_id, attempt_id, payload)
    )


@router.post(
    "/{job_id}/cancel",
    response_model=ProductionJobResponse,
    summary="Cancel a queued or running production job",
)
def cancel_production_job(
    job_id: int,
    db: Session = Depends(get_db),
) -> ProductionJobResponse:
    return ProductionJobResponse.model_validate(
        production_service.cancel_production_job(db, job_id)
    )


@router.post(
    "/{job_id}/retry",
    response_model=ProductionJobResponse,
    summary="Retry a failed or cancelled production job",
)
def retry_production_job(
    job_id: int,
    db: Session = Depends(get_db),
) -> ProductionJobResponse:
    return ProductionJobResponse.model_validate(
        production_service.retry_production_job(db, job_id)
    )

