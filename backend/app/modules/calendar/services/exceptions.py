from __future__ import annotations


class CalendarServiceError(Exception):
    """Base domain error raised by Calendar services."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class CalendarNotFoundError(CalendarServiceError):
    """Raised when a requested calendar event or source event does not exist."""


class CalendarConflictError(CalendarServiceError):
    """Raised when a write violates uniqueness constraints or targets an ambiguous source event."""


class CalendarValidationError(CalendarServiceError):
    """Raised when a request fails domain validation rules."""
