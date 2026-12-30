"""Reusable service layer and domain exceptions for the shared Calendar module."""

from app.modules.calendar.services.event_service import (
    cancel_source_event,
    create_event,
    create_source_event,
    delete_event,
    get_event,
    list_events,
    list_source_events,
    update_event,
    update_event_status,
    update_source_event,
)
from app.modules.calendar.services.exceptions import (
    CalendarConflictError,
    CalendarNotFoundError,
    CalendarServiceError,
    CalendarValidationError,
)

__all__ = [
    "CalendarConflictError",
    "CalendarNotFoundError",
    "CalendarServiceError",
    "CalendarValidationError",
    "cancel_source_event",
    "create_event",
    "create_source_event",
    "delete_event",
    "get_event",
    "list_events",
    "list_source_events",
    "update_event",
    "update_event_status",
    "update_source_event",
]
