"""Exception handlers for Settings authentication and security errors."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.modules.shared.settings.security.exceptions import SettingsSecurityError
from app.modules.shared.settings.security.guard import apply_security_headers


def register_settings_exception_handlers(app: FastAPI) -> None:
    """Register safe JSON handlers for SettingsSecurityError subclasses."""

    @app.exception_handler(SettingsSecurityError)
    async def _handle_settings_security_error(
        _request: Request,
        exc: SettingsSecurityError,
    ) -> JSONResponse:
        response = JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.message, "code": exc.code},
        )
        apply_security_headers(response.headers)
        return response
