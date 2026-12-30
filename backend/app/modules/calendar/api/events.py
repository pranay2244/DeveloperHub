from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.calendar.schemas.event import (
    CalendarEventCreate,
    CalendarEventListResponse,
    CalendarEventResponse,
    CalendarEventStatusUpdate,
    CalendarEventType,
    CalendarEventUpdate,
    CalendarService,
    CalendarStatus,
)
from app.modules.calendar.services import event_service

router = APIRouter(tags=["calendar"])


@router.post(
    "/events",
    response_model=CalendarEventResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a calendar event",
)
def create_event(payload: CalendarEventCreate, db: Session = Depends(get_db)) -> CalendarEventResponse:
    return CalendarEventResponse.model_validate(event_service.create_event(db, payload))


@router.get(
    "/events",
    response_model=CalendarEventListResponse,
    summary="List calendar events with interval-overlap filtering and pagination",
)
def list_events(
    start_at_from: datetime | None = Query(default=None),
    start_at_to: datetime | None = Query(default=None),
    service: CalendarService | None = Query(default=None),
    event_type: CalendarEventType | None = Query(default=None),
    status_filter: CalendarStatus | None = Query(default=None, alias="status"),
    source_type: str | None = Query(default=None, min_length=1, max_length=64),
    source_id: str | None = Query(default=None, min_length=1, max_length=128),
    search: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> CalendarEventListResponse:
    items, total = event_service.list_events(
        db,
        start_at_from=start_at_from,
        start_at_to=start_at_to,
        service=service,
        event_type=event_type,
        status=status_filter,
        source_type=source_type,
        source_id=source_id,
        search=search,
        limit=limit,
        offset=offset,
    )
    return CalendarEventListResponse(
        items=[CalendarEventResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/events/{event_id}",
    response_model=CalendarEventResponse,
    summary="Retrieve a calendar event",
)
def get_event(event_id: int = Path(..., ge=1), db: Session = Depends(get_db)) -> CalendarEventResponse:
    return CalendarEventResponse.model_validate(event_service.get_event(db, event_id))


@router.patch(
    "/events/{event_id}",
    response_model=CalendarEventResponse,
    summary="Partially update a calendar event",
)
def update_event(
    payload: CalendarEventUpdate,
    event_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> CalendarEventResponse:
    return CalendarEventResponse.model_validate(event_service.update_event(db, event_id, payload))


@router.patch(
    "/events/{event_id}/status",
    response_model=CalendarEventResponse,
    summary="Update a calendar event's status",
)
def update_event_status(
    payload: CalendarEventStatusUpdate,
    event_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> CalendarEventResponse:
    return CalendarEventResponse.model_validate(event_service.update_event_status(db, event_id, payload.status))


@router.delete(
    "/events/{event_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a calendar event",
)
def delete_event(event_id: int = Path(..., ge=1), db: Session = Depends(get_db)) -> Response:
    event_service.delete_event(db, event_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/sources/{source_type}/{source_id}/events",
    response_model=CalendarEventListResponse,
    summary="List calendar events for a source reference ordered by start_at ascending",
)
def list_source_events(
    source_type: str = Path(..., min_length=1, max_length=64),
    source_id: str = Path(..., min_length=1, max_length=128),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> CalendarEventListResponse:
    items, total = event_service.list_source_events(
        db,
        source_type,
        source_id,
        limit=limit,
        offset=offset,
    )
    return CalendarEventListResponse(
        items=[CalendarEventResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )
