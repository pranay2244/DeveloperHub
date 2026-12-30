from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.modules.calendar.services.exceptions import (
    CalendarConflictError,
    CalendarNotFoundError,
    CalendarServiceError,
    CalendarValidationError,
)


def _error_payload(code: str, message: str) -> dict[str, str]:
    return {"code": code, "detail": message}


def register_calendar_exception_handlers(app: FastAPI) -> None:
    """Register consistent HTTP status mappings for shared Calendar domain exceptions."""

    @app.exception_handler(CalendarNotFoundError)
    async def _handle_not_found(_request: Request, exc: CalendarNotFoundError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content=_error_payload("not_found", exc.message),
        )

    @app.exception_handler(CalendarConflictError)
    async def _handle_conflict(_request: Request, exc: CalendarConflictError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content=_error_payload("conflict", exc.message),
        )

    @app.exception_handler(CalendarValidationError)
    async def _handle_validation(_request: Request, exc: CalendarValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=_error_payload("validation_error", exc.message),
        )

    @app.exception_handler(CalendarServiceError)
    async def _handle_service_error(_request: Request, exc: CalendarServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=_error_payload("calendar_error", exc.message),
        )
