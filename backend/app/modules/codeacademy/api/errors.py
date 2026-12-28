from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.modules.codeacademy.services.exceptions import (
    CodeAcademyServiceError,
    ConflictError,
    NotFoundError,
    ValidationError,
)


def _error_payload(code: str, message: str) -> dict[str, str]:
    return {"code": code, "detail": message}


def register_codeacademy_exception_handlers(app: FastAPI) -> None:
    """Register consistent HTTP status mappings for CodeAcademy domain exceptions."""

    @app.exception_handler(NotFoundError)
    async def _handle_not_found(_request: Request, exc: NotFoundError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content=_error_payload("not_found", exc.message),
        )

    @app.exception_handler(ConflictError)
    async def _handle_conflict(_request: Request, exc: ConflictError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content=_error_payload("conflict", exc.message),
        )

    @app.exception_handler(ValidationError)
    async def _handle_validation(_request: Request, exc: ValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=_error_payload("validation_error", exc.message),
        )

    @app.exception_handler(CodeAcademyServiceError)
    async def _handle_service_error(_request: Request, exc: CodeAcademyServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=_error_payload("codeacademy_error", exc.message),
        )
