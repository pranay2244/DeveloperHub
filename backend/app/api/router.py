from __future__ import annotations

from fastapi import APIRouter

from app.api.health import router as health_router
from app.modules.calendar.api import calendar_router
from app.modules.codeacademy.api import codeacademy_router
from app.modules.gamecut.api import gamecut_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(gamecut_router, prefix="/gamecut")
api_router.include_router(codeacademy_router, prefix="/codeacademy")
api_router.include_router(calendar_router, prefix="/calendar")

# Future phase module routers will be registered here:
# api_router.include_router(shared_router, prefix="/shared", tags=["shared"])
