from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.modules.gamecut.services.exceptions import (
    ConflictError,
    CorruptedAnnotationError,
    GameCutServiceError,
    NotFoundError,
    PayloadTooLargeError,
    RangeNotSatisfiableError,
    RevisionConflictError,
    UnsupportedMediaTypeError,
    ValidationError,
    VolumeUnavailableError,
)


def _error_payload(code: str, message: str) -> dict[str, str]:
    return {"code": code, "detail": message}


def register_gamecut_exception_handlers(app: FastAPI) -> None:
    """Register consistent HTTP status mappings for GameCut domain exceptions."""

    @app.exception_handler(RevisionConflictError)
    async def _handle_revision_conflict(_request: Request, exc: RevisionConflictError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={
                "code": "conflict",
                "detail": exc.message,
                "current_sha256": exc.current_sha256,
                "current_revision_number": exc.current_revision_number,
                "expected_sha256": exc.expected_sha256,
            },
        )

    @app.exception_handler(CorruptedAnnotationError)
    async def _handle_corrupted_annotation(
        _request: Request,
        exc: CorruptedAnnotationError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content=_error_payload("corrupted_annotation", exc.message),
        )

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

    @app.exception_handler(RangeNotSatisfiableError)
    async def _handle_range_error(_request: Request, exc: RangeNotSatisfiableError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            content=_error_payload("range_not_satisfiable", exc.message),
            headers={"Content-Range": f"bytes */{exc.file_size}"},
        )

    @app.exception_handler(VolumeUnavailableError)
    async def _handle_volume_unavailable(_request: Request, exc: VolumeUnavailableError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=_error_payload("volume_unavailable", exc.message),
        )

    @app.exception_handler(PayloadTooLargeError)
    async def _handle_payload_too_large(_request: Request, exc: PayloadTooLargeError) -> JSONResponse:
        return JSONResponse(
            status_code=413,
            content=_error_payload("payload_too_large", exc.message),
        )

    @app.exception_handler(UnsupportedMediaTypeError)
    async def _handle_unsupported_media_type(
        _request: Request,
        exc: UnsupportedMediaTypeError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            content=_error_payload("unsupported_media_type", exc.message),
        )

    @app.exception_handler(GameCutServiceError)
    async def _handle_service_error(_request: Request, exc: GameCutServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=_error_payload("gamecut_error", exc.message),
        )
