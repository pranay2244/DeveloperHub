from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import app.models  # noqa: F401 - register all SQLAlchemy mappers before configuring relationships
from app.api.router import api_router
from app.core.config import Settings, get_settings
from app.db.session import SessionLocal, engine
from app.modules.calendar.api import register_calendar_exception_handlers
from app.modules.codeacademy.api import register_codeacademy_exception_handlers
from app.modules.gamecut.api import register_gamecut_exception_handlers
from app.modules.gamecut.worker import GameCutWorker
from app.modules.pipeline.api import register_pipeline_exception_handlers
from app.modules.shared.settings.api import register_settings_exception_handlers
from app.modules.shared.settings.security import (
    SettingsSecurityMiddleware,
    validate_external_bind_safety,
)


logger = logging.getLogger(__name__)


@asynccontextmanager
async def _lifespan(application: FastAPI) -> AsyncIterator[None]:
    """Run the optional GameCut queue worker inside this API process.

    The worker is a managed thread, not another Python server or listening process.
    It shares the API's SQLAlchemy session factory and durable database-backed queue.
    Deployments with multiple API replicas can disable this embedded worker and use
    a separately managed worker service instead.
    """
    settings: Settings = getattr(application.state, "settings", None) or get_settings()
    worker: GameCutWorker | None = None
    worker_thread: threading.Thread | None = None

    try:
        if settings.gamecut_worker_enabled:
            worker = GameCutWorker(
                SessionLocal,
                settings=settings,
                worker_id=settings.worker_id or None,
            )
            worker_thread = threading.Thread(
                target=worker.run_forever,
                name="gamecut-background-worker",
                daemon=False,
            )
            application.state.gamecut_worker = worker
            application.state.gamecut_worker_thread = worker_thread
            worker_thread.start()
            logger.info(
                "Started embedded GameCut worker in API process "
                "(poll_interval=%.2fs, batch_size=%s).",
                settings.worker_poll_interval_seconds,
                settings.worker_batch_size,
            )
        yield
    finally:
        if worker is not None:
            worker.request_stop()
        if worker_thread is not None and worker_thread.ident is not None:
            # Let the current durable job finish before disposing the shared DB engine.
            await asyncio.to_thread(worker_thread.join)
            logger.info("Embedded GameCut worker stopped.")
        application.state.gamecut_worker = None
        application.state.gamecut_worker_thread = None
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
    application.state.gamecut_worker = None
    application.state.gamecut_worker_thread = None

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
