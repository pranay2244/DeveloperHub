from __future__ import annotations

from fastapi import APIRouter

from app.api.health import router as health_router
from app.modules.calendar.api import calendar_router
from app.modules.codeacademy.api import codeacademy_router
from app.modules.gamecut.api import gamecut_router
from app.modules.pipeline.api import pipeline_router
from app.modules.shared.analytics.api import analytics_router
from app.modules.shared.settings.api import settings_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(gamecut_router, prefix="/gamecut")
api_router.include_router(codeacademy_router, prefix="/codeacademy")
api_router.include_router(calendar_router, prefix="/calendar")
api_router.include_router(analytics_router, prefix="/analytics")
api_router.include_router(pipeline_router, prefix="/pipeline")
api_router.include_router(settings_router, prefix="/settings")
