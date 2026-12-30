from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import check_database_health, get_db

router = APIRouter(tags=["health"])


class DatabaseHealth(BaseModel):
    status: Literal["ok", "error"]
    dialect: str | None = None
    foreign_keys: bool | None = None
    journal_mode: str | None = None
    busy_timeout_ms: int | None = None
    error: str | None = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    environment: str
    database: DatabaseHealth


@router.get("/health", response_model=HealthResponse, summary="Application and database health check")
def get_health(response: Response, db: Session = Depends(get_db)) -> HealthResponse:
    """Return service and SQLite connectivity status without fabricating healthy responses."""
    settings = get_settings()
    try:
        db_info = check_database_health(db)
        return HealthResponse(
            status="ok",
            service=settings.app_name,
            environment=settings.app_env,
            database=DatabaseHealth(**db_info),
        )
    except SQLAlchemyError as exc:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="degraded",
            service=settings.app_name,
            environment=settings.app_env,
            database=DatabaseHealth(status="error", error=str(exc.__class__.__name__)),
        )
