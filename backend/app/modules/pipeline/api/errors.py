from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.modules.pipeline.services.exceptions import (
    PipelineConflictError,
    PipelineForbiddenError,
    PipelineNotFoundError,
    PipelineServiceError,
    PipelineServiceUnavailableError,
    PipelineValidationError,
)


def _error_payload(code: str, message: str) -> dict[str, str]:
    return {"code": code, "detail": message}


def register_pipeline_exception_handlers(app: FastAPI) -> None:
    """Register consistent HTTP status mappings for pipeline orchestration exceptions."""

    @app.exception_handler(PipelineNotFoundError)
    async def _handle_not_found(_request: Request, exc: PipelineNotFoundError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content=_error_payload("not_found", exc.message),
        )

    @app.exception_handler(PipelineConflictError)
    async def _handle_conflict(_request: Request, exc: PipelineConflictError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content=_error_payload("conflict", exc.message),
        )

    @app.exception_handler(PipelineValidationError)
    async def _handle_validation(_request: Request, exc: PipelineValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content=_error_payload("validation_error", exc.message),
        )

    @app.exception_handler(PipelineServiceUnavailableError)
    async def _handle_unavailable(
        _request: Request,
        exc: PipelineServiceUnavailableError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=_error_payload("service_unavailable", exc.message),
        )

    @app.exception_handler(PipelineForbiddenError)
    async def _handle_forbidden(_request: Request, exc: PipelineForbiddenError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN,
            content=_error_payload("forbidden", exc.message),
        )

    @app.exception_handler(PipelineServiceError)
    async def _handle_service_error(_request: Request, exc: PipelineServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=_error_payload("pipeline_error", exc.message),
        )
