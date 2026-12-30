"""Settings API router exports."""

from fastapi import APIRouter

from app.modules.shared.settings.api.auth import router as auth_router
from app.modules.shared.settings.api.errors import register_settings_exception_handlers

settings_router = APIRouter()
settings_router.include_router(auth_router)

__all__ = ["register_settings_exception_handlers", "settings_router"]
