from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import app.models  # noqa: F401 - register all SQLAlchemy mappers before configuring relationships
from app.api.router import api_router
from app.core.config import Settings, get_settings
from app.db.session import engine
from app.modules.calendar.api import register_calendar_exception_handlers
from app.modules.codeacademy.api import register_codeacademy_exception_handlers
from app.modules.gamecut.api import register_gamecut_exception_handlers
from app.modules.pipeline.api import register_pipeline_exception_handlers
from app.modules.shared.settings.api import register_settings_exception_handlers
from app.modules.shared.settings.security import (
    SettingsSecurityMiddleware,
    validate_external_bind_safety,
)


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Dispose the shared SQLAlchemy engine cleanly on application shutdown.

    Note: Schema creation is strictly handled by Alembic migrations, never create_all().
    """
    yield
    engine.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the unified DeveloperHub FastAPI application."""
    cfg = settings or get_settings()
    validate_external_bind_safety(cfg)

    application = FastAPI(
        title=cfg.app_name,
        version="0.1.0",
        description="Unified backend for GameCut, CodeAcademy, and shared DeveloperHub features.",
        lifespan=_lifespan,
    )
    application.state.settings = cfg

    # Starlette runs middleware LIFO; register SettingsSecurityMiddleware before
    # CORSMiddleware so CORS preflight OPTIONS and error headers work cleanly.
    application.add_middleware(SettingsSecurityMiddleware, settings=cfg)

    if cfg.cors_origin_list:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=cfg.cors_origin_list,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    register_gamecut_exception_handlers(application)
    register_codeacademy_exception_handlers(application)
    register_calendar_exception_handlers(application)
    register_pipeline_exception_handlers(application)
    register_settings_exception_handlers(application)
    application.include_router(api_router, prefix=cfg.api_prefix)
    return application


app = create_app()
