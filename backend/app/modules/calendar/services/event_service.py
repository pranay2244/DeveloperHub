from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.calendar.models.event import (
    CALENDAR_EVENT_TYPES,
    CALENDAR_SERVICES,
    CALENDAR_STATUSES,
    CalendarEvent,
    normalize_utc,
    validate_iana_timezone,
)
from app.modules.calendar.schemas.event import CalendarEventCreate, CalendarEventUpdate
from app.modules.calendar.services.exceptions import (
    CalendarConflictError,
    CalendarNotFoundError,
    CalendarValidationError,
)

_IMMUTABLE_FIELDS: frozenset[str] = frozenset({"id", "created_at", "updated_at"})
_NON_NULLABLE_FIELDS: frozenset[str] = frozenset(
    {"title", "service", "event_type", "status", "start_at", "all_day", "timezone"}
)
_ALLOWED_MUTABLE_FIELDS: frozenset[str] = frozenset(
    {
        "title",
        "description",
        "service",
        "event_type",
        "status",
        "start_at",
        "end_at",
        "all_day",
        "timezone",
        "location",
        "external_url",
        "source_type",
        "source_id",
        "metadata_json",
    }
)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _count_total(db: Session, stmt: Select[Any]) -> int:
    return int(db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one())


def _validate_choice(field_name: str, value: str, allowed: tuple[str, ...]) -> str:
    if not isinstance(value, str) or value not in allowed:
        joined = ", ".join(allowed)
        raise CalendarValidationError(f"Invalid {field_name} '{value}'. Allowed values: {joined}.")
    return value


def _validate_required_text(field_name: str, value: Any, *, max_length: int) -> str:
    if not isinstance(value, str):
        raise CalendarValidationError(f"Field '{field_name}' must be a string.")
    stripped = value.strip()
    if not stripped:
        raise CalendarValidationError(f"Field '{field_name}' cannot be empty.")
    if len(stripped) > max_length:
        raise CalendarValidationError(f"Field '{field_name}' exceeds maximum length of {max_length}.")
    return stripped


def _validate_optional_text(field_name: str, value: Any, *, max_length: int | None = None) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise CalendarValidationError(f"Field '{field_name}' must be a string or null.")
    stripped = value.strip()
    if max_length is not None and len(stripped) > max_length:
        raise CalendarValidationError(f"Field '{field_name}' exceeds maximum length of {max_length}.")
    return stripped


def _validate_source_pair(source_type: str | None, source_id: str | None) -> tuple[str | None, str | None]:
    if source_type is None and source_id is None:
        return None, None
    if source_type is None or source_id is None:
        raise CalendarValidationError("source_type and source_id must either both be provided or both be null.")
    clean_type = _validate_required_text("source_type", source_type, max_length=64)
    clean_id = _validate_required_text("source_id", source_id, max_length=128)
    return clean_type, clean_id


def _validate_timezone(value: Any) -> str:
    try:
        return validate_iana_timezone(value)
    except ValueError as exc:
        raise CalendarValidationError(str(exc)) from exc


def _validate_all_day(value: Any) -> bool:
    if not isinstance(value, bool):
        raise CalendarValidationError("Field 'all_day' must be a boolean.")
    return value


def _validate_time_window(start_at: datetime | None, end_at: datetime | None) -> tuple[datetime, datetime | None]:
    start_utc = normalize_utc(start_at)
    if start_utc is None:
        raise CalendarValidationError("Field 'start_at' is required.")
    end_utc = normalize_utc(end_at)
    if end_utc is not None and end_utc < start_utc:
        raise CalendarValidationError("end_at cannot be earlier than start_at.")
    return start_utc, end_utc


def _commit_or_conflict(db: Session, message: str) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise CalendarConflictError(message) from exc


def _find_source_event_by_key(
    db: Session,
    *,
    source_type: str,
    source_id: str,
    event_type: str,
    start_at: datetime,
) -> CalendarEvent | None:
    start_utc = normalize_utc(start_at)
    stmt = select(CalendarEvent).where(
        CalendarEvent.source_type == source_type,
        CalendarEvent.source_id == source_id,
        CalendarEvent.event_type == event_type,
        CalendarEvent.start_at == start_utc,
    )
    return db.execute(stmt).scalar_one_or_none()


def _resolve_updates_mapping(updates: CalendarEventUpdate | Mapping[str, Any]) -> dict[str, Any]:
    if isinstance(updates, CalendarEventUpdate):
        return updates.model_dump(exclude_unset=True)
    if not isinstance(updates, Mapping):
        raise CalendarValidationError("updates must be a CalendarEventUpdate or mapping.")
    return dict(updates)


def _apply_validated_updates(
    event: CalendarEvent,
    raw_updates: Mapping[str, Any],
    *,
    allow_source_change: bool = True,
) -> None:
    for key in raw_updates:
        if key in _IMMUTABLE_FIELDS:
            raise CalendarValidationError(f"Field '{key}' cannot be modified.")
        if key not in _ALLOWED_MUTABLE_FIELDS:
            raise CalendarValidationError(f"Unknown field '{key}'.")
        if not allow_source_change and key in {"source_type", "source_id"}:
            raise CalendarValidationError(f"Field '{key}' cannot be changed via update_source_event.")

    for key, value in raw_updates.items():
        if value is None and key in _NON_NULLABLE_FIELDS:
            raise CalendarValidationError(f"Field '{key}' cannot be null.")

    merged_source_type = raw_updates["source_type"] if "source_type" in raw_updates else event.source_type
    merged_source_id = raw_updates["source_id"] if "source_id" in raw_updates else event.source_id
    clean_source_type, clean_source_id = _validate_source_pair(merged_source_type, merged_source_id)

    merged_start = raw_updates["start_at"] if "start_at" in raw_updates else event.start_at
    merged_end = raw_updates["end_at"] if "end_at" in raw_updates else event.end_at
    start_utc, end_utc = _validate_time_window(merged_start, merged_end)

    if "title" in raw_updates:
        event.title = _validate_required_text("title", raw_updates["title"], max_length=200)
    if "description" in raw_updates:
        event.description = _validate_optional_text("description", raw_updates["description"])
    if "service" in raw_updates:
        event.service = _validate_choice("service", raw_updates["service"], CALENDAR_SERVICES)
    if "event_type" in raw_updates:
        event.event_type = _validate_choice("event_type", raw_updates["event_type"], CALENDAR_EVENT_TYPES)
    if "status" in raw_updates:
        event.status = _validate_choice("status", raw_updates["status"], CALENDAR_STATUSES)
    if "start_at" in raw_updates:
        event.start_at = start_utc
    if "end_at" in raw_updates:
        event.end_at = end_utc
    if "all_day" in raw_updates:
        event.all_day = _validate_all_day(raw_updates["all_day"])
    if "timezone" in raw_updates:
        event.timezone = _validate_timezone(raw_updates["timezone"])
    if "location" in raw_updates:
        event.location = _validate_optional_text("location", raw_updates["location"], max_length=255)
    if "external_url" in raw_updates:
        event.external_url = _validate_optional_text("external_url", raw_updates["external_url"], max_length=2048)
    if "source_type" in raw_updates or "source_id" in raw_updates:
        event.source_type = clean_source_type
        event.source_id = clean_source_id
    if "metadata_json" in raw_updates:
        event.metadata_json = raw_updates["metadata_json"]


def _resolve_target_source_event(
    db: Session,
    *,
    source_type: str,
    source_id: str,
    event_id: int | None = None,
    event_type: str | None = None,
    start_at: datetime | None = None,
) -> CalendarEvent:
    clean_type, clean_id = _validate_source_pair(source_type, source_id)
    assert clean_type is not None and clean_id is not None

    if event_id is not None:
        event = db.execute(
            select(CalendarEvent).where(
                CalendarEvent.id == event_id,
                CalendarEvent.source_type == clean_type,
                CalendarEvent.source_id == clean_id,
            )
        ).scalar_one_or_none()
        if event is None:
            raise CalendarNotFoundError(
                f"Calendar event {event_id} for source '{clean_type}:{clean_id}' was not found."
            )
        return event

    stmt = select(CalendarEvent).where(
        CalendarEvent.source_type == clean_type,
        CalendarEvent.source_id == clean_id,
    )
    if event_type is not None:
        stmt = stmt.where(CalendarEvent.event_type == _validate_choice("event_type", event_type, CALENDAR_EVENT_TYPES))
    if start_at is not None:
        stmt = stmt.where(CalendarEvent.start_at == normalize_utc(start_at))

    matches = list(db.execute(stmt.order_by(CalendarEvent.start_at.asc(), CalendarEvent.id.asc())).scalars().all())
    if not matches:
        raise CalendarNotFoundError(f"No matching calendar event found for source '{clean_type}:{clean_id}'.")
    if len(matches) > 1:
        raise CalendarConflictError(
            f"Multiple calendar events match source '{clean_type}:{clean_id}'. "
            "Specify event_id or both event_type and start_at to target a single event."
        )
    return matches[0]


def create_event(db: Session, payload: CalendarEventCreate) -> CalendarEvent:
    """Create a calendar event and raise CalendarConflictError (409) on duplicate source/type/start."""
    title = _validate_required_text("title", payload.title, max_length=200)
    service = _validate_choice("service", payload.service, CALENDAR_SERVICES)
    event_type = _validate_choice("event_type", payload.event_type, CALENDAR_EVENT_TYPES)
    status = _validate_choice("status", payload.status, CALENDAR_STATUSES)
    start_utc, end_utc = _validate_time_window(payload.start_at, payload.end_at)
    all_day = _validate_all_day(payload.all_day)
    tz = _validate_timezone(payload.timezone)
    source_type, source_id = _validate_source_pair(payload.source_type, payload.source_id)

    event = CalendarEvent(
        title=title,
        description=_validate_optional_text("description", payload.description),
        service=service,
        event_type=event_type,
        status=status,
        start_at=start_utc,
        end_at=end_utc,
        all_day=all_day,
        timezone=tz,
        location=_validate_optional_text("location", payload.location, max_length=255),
        external_url=_validate_optional_text("external_url", payload.external_url, max_length=2048),
        source_type=source_type,
        source_id=source_id,
        metadata_json=payload.metadata_json,
    )
    db.add(event)
    _commit_or_conflict(
        db,
        "A calendar event already exists for this source_type, source_id, event_type, and start_at.",
    )
    db.refresh(event)
    return event


def get_event(db: Session, event_id: int) -> CalendarEvent:
    """Retrieve a calendar event by ID or raise CalendarNotFoundError (404)."""
    event = db.get(CalendarEvent, event_id)
    if event is None:
        raise CalendarNotFoundError(f"Calendar event {event_id} was not found.")
    return event


def list_events(
    db: Session,
    *,
    start_at_from: datetime | None = None,
    start_at_to: datetime | None = None,
    service: str | None = None,
    event_type: str | None = None,
    status: str | None = None,
    source_type: str | None = None,
    source_id: str | None = None,
    search: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[CalendarEvent], int]:
    """List calendar events with UTC interval-overlap filtering, search, and pagination."""
    if limit < 1 or limit > 200:
        raise CalendarValidationError("limit must be between 1 and 200.")
    if offset < 0:
        raise CalendarValidationError("offset must be greater than or equal to 0.")

    from_utc = normalize_utc(start_at_from)
    to_utc = normalize_utc(start_at_to)
    if from_utc is not None and to_utc is not None and to_utc < from_utc:
        raise CalendarValidationError("start_at_to cannot be earlier than start_at_from.")

    stmt = select(CalendarEvent)

    if from_utc is not None:
        # Interval overlap: events with end_at NULL behave as point-in-time events ending at start_at.
        effective_end = func.coalesce(CalendarEvent.end_at, CalendarEvent.start_at)
        stmt = stmt.where(effective_end >= from_utc)
    if to_utc is not None:
        stmt = stmt.where(CalendarEvent.start_at <= to_utc)

    if service is not None:
        stmt = stmt.where(CalendarEvent.service == _validate_choice("service", service, CALENDAR_SERVICES))
    if event_type is not None:
        stmt = stmt.where(
            CalendarEvent.event_type == _validate_choice("event_type", event_type, CALENDAR_EVENT_TYPES)
        )
    if status is not None:
        stmt = stmt.where(CalendarEvent.status == _validate_choice("status", status, CALENDAR_STATUSES))

    if source_type is not None:
        stmt = stmt.where(CalendarEvent.source_type == _validate_required_text("source_type", source_type, max_length=64))
    if source_id is not None:
        stmt = stmt.where(CalendarEvent.source_id == _validate_required_text("source_id", source_id, max_length=128))

    if search is not None and search.strip():
        pattern = f"%{_escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                CalendarEvent.title.ilike(pattern, escape="\\"),
                CalendarEvent.description.ilike(pattern, escape="\\"),
            )
        )

    total = _count_total(db, stmt)
    items = list(
        db.execute(
            stmt.order_by(CalendarEvent.start_at.asc(), CalendarEvent.id.asc())
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    return items, total


def update_event(db: Session, event_id: int, payload: CalendarEventUpdate) -> CalendarEvent:
    """Apply a partial PATCH update to an existing calendar event."""
    event = get_event(db, event_id)
    raw_updates = _resolve_updates_mapping(payload)
    if raw_updates:
        _apply_validated_updates(event, raw_updates, allow_source_change=True)
        _commit_or_conflict(
            db,
            "Updating this event conflicts with an existing event for the same source_type, source_id, event_type, and start_at.",
        )
        db.refresh(event)
    return event


def update_event_status(db: Session, event_id: int, status: str) -> CalendarEvent:
    """Update only the status field of a calendar event."""
    event = get_event(db, event_id)
    clean_status = _validate_choice("status", status, CALENDAR_STATUSES)
    event.status = clean_status
    _commit_or_conflict(db, "Failed to update calendar event status due to a database conflict.")
    db.refresh(event)
    return event


def delete_event(db: Session, event_id: int) -> None:
    """Delete a calendar event by ID or raise CalendarNotFoundError (404)."""
    event = get_event(db, event_id)
    db.delete(event)
    _commit_or_conflict(db, "Failed to delete calendar event due to a database conflict.")


def list_source_events(
    db: Session,
    source_type: str,
    source_id: str,
    *,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[CalendarEvent], int]:
    """List events linked to a specific (source_type, source_id), ordered by start_at ascending."""
    clean_type, clean_id = _validate_source_pair(source_type, source_id)
    if limit < 1 or limit > 200:
        raise CalendarValidationError("limit must be between 1 and 200.")
    if offset < 0:
        raise CalendarValidationError("offset must be greater than or equal to 0.")

    stmt = select(CalendarEvent).where(
        CalendarEvent.source_type == clean_type,
        CalendarEvent.source_id == clean_id,
    )
    total = _count_total(db, stmt)
    items = list(
        db.execute(
            stmt.order_by(CalendarEvent.start_at.asc(), CalendarEvent.id.asc())
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    return items, total


# ---------------------------------------------------------------------------
# Integration-ready methods for other DeveloperHub modules
# ---------------------------------------------------------------------------


def create_source_event(
    db: Session,
    *,
    source_type: str,
    source_id: str,
    title: str,
    service: str,
    event_type: str,
    start_at: datetime,
    end_at: datetime | None = None,
    description: str | None = None,
    status: str = "scheduled",
    all_day: bool = False,
    timezone: str = "UTC",
    location: str | None = None,
    external_url: str | None = None,
    metadata_json: dict[str, Any] | None = None,
) -> CalendarEvent:
    """Idempotently create a source-linked calendar event.

    Matches the partial unique index (source_type, source_id, event_type, start_at).
    If an event already exists for that exact key, returns it unchanged without
    duplicating or overwriting its fields.
    """
    clean_source_type, clean_source_id = _validate_source_pair(source_type, source_id)
    assert clean_source_type is not None and clean_source_id is not None
    clean_title = _validate_required_text("title", title, max_length=200)
    clean_service = _validate_choice("service", service, CALENDAR_SERVICES)
    clean_event_type = _validate_choice("event_type", event_type, CALENDAR_EVENT_TYPES)
    clean_status = _validate_choice("status", status, CALENDAR_STATUSES)
    start_utc, end_utc = _validate_time_window(start_at, end_at)
    clean_all_day = _validate_all_day(all_day)
    clean_tz = _validate_timezone(timezone)

    existing = _find_source_event_by_key(
        db,
        source_type=clean_source_type,
        source_id=clean_source_id,
        event_type=clean_event_type,
        start_at=start_utc,
    )
    if existing is not None:
        return existing

    event = CalendarEvent(
        title=clean_title,
        description=_validate_optional_text("description", description),
        service=clean_service,
        event_type=clean_event_type,
        status=clean_status,
        start_at=start_utc,
        end_at=end_utc,
        all_day=clean_all_day,
        timezone=clean_tz,
        location=_validate_optional_text("location", location, max_length=255),
        external_url=_validate_optional_text("external_url", external_url, max_length=2048),
        source_type=clean_source_type,
        source_id=clean_source_id,
        metadata_json=metadata_json,
    )
    db.add(event)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        existing_after_race = _find_source_event_by_key(
            db,
            source_type=clean_source_type,
            source_id=clean_source_id,
            event_type=clean_event_type,
            start_at=start_utc,
        )
        if existing_after_race is not None:
            return existing_after_race
        raise CalendarConflictError(
            "Failed to create source calendar event due to a database constraint conflict."
        ) from exc

    db.refresh(event)
    return event


def update_source_event(
    db: Session,
    *,
    source_type: str,
    source_id: str,
    updates: CalendarEventUpdate | Mapping[str, Any],
    event_id: int | None = None,
    event_type: str | None = None,
    start_at: datetime | None = None,
) -> CalendarEvent:
    """Update a single targeted calendar event belonging to (source_type, source_id).

    Refuses to modify unrelated events or change source ownership. Raises
    CalendarConflictError when multiple events match without an explicit event_id
    or (event_type, start_at) selector.
    """
    event = _resolve_target_source_event(
        db,
        source_type=source_type,
        source_id=source_id,
        event_id=event_id,
        event_type=event_type,
        start_at=start_at,
    )
    raw_updates = _resolve_updates_mapping(updates)
    if raw_updates:
        _apply_validated_updates(event, raw_updates, allow_source_change=False)
        _commit_or_conflict(
            db,
            "Updating this source event conflicts with an existing event for the same source_type, source_id, event_type, and start_at.",
        )
        db.refresh(event)
    return event


def cancel_source_event(
    db: Session,
    *,
    source_type: str,
    source_id: str,
    event_id: int | None = None,
    event_type: str | None = None,
    start_at: datetime | None = None,
) -> CalendarEvent:
    """Mark a single targeted source-linked calendar event as cancelled."""
    event = _resolve_target_source_event(
        db,
        source_type=source_type,
        source_id=source_id,
        event_id=event_id,
        event_type=event_type,
        start_at=start_at,
    )
    if event.status != "cancelled":
        event.status = "cancelled"
        _commit_or_conflict(db, "Failed to cancel source calendar event due to a database conflict.")
        db.refresh(event)
    return event
