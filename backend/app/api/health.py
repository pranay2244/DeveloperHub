from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, Field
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


class StorageVolumeHealth(BaseModel):
    volume_key: str
    display_name: str
    status: Literal["connected", "disconnected", "permission_denied", "read_only", "unavailable"]
    readable: bool = False
    writable: bool = False
    permission_status: Literal["ok", "denied", "unknown"] = "unknown"
    availability_reason: str | None = None
    free_bytes: int | None = None
    total_bytes: int | None = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    environment: str
    database: DatabaseHealth
    storage: list[StorageVolumeHealth] = Field(default_factory=list)


@router.get("/health", response_model=HealthResponse, summary="Application and database health check")
def get_health(request: Request, response: Response, db: Session = Depends(get_db)) -> HealthResponse:
    """Return service, SQLite connectivity, and privacy-safe storage volume health."""
    settings = getattr(request.app.state, "settings", get_settings())
    try:
        db_info = check_database_health(db)
        storage_summary: list[StorageVolumeHealth] = []
        try:
            from app.modules.gamecut.services.volume_discovery_service import (
                get_storage_health_summary,
            )

            raw_items = get_storage_health_summary(db, settings)
            storage_summary = [StorageVolumeHealth(**item) for item in raw_items]
        except Exception:
            storage_summary = []

        return HealthResponse(
            status="ok",
            service=settings.app_name,
            environment=settings.app_env,
            database=DatabaseHealth(**db_info),
            storage=storage_summary,
        )
    except SQLAlchemyError as exc:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="degraded",
            service=settings.app_name,
            environment=settings.app_env,
            database=DatabaseHealth(status="error", error=str(exc.__class__.__name__)),
            storage=[],
        )
