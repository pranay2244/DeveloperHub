"""Aggregated FastAPI router for the GameCut module (mounted at /api/gamecut)."""

from fastapi import APIRouter

from app.modules.gamecut.api import (
    analysis,
    channel_assets,
    deliverables,
    games,
    production_jobs,
    productions,
    projects,
    recordings,
    reviews,
    storage_volumes,
    vision_review,
)
from app.modules.gamecut.api.errors import register_gamecut_exception_handlers

gamecut_router = APIRouter()
gamecut_router.include_router(games.router)
gamecut_router.include_router(storage_volumes.router)
gamecut_router.include_router(recordings.router)
gamecut_router.include_router(projects.router)
gamecut_router.include_router(deliverables.router)
gamecut_router.include_router(productions.router)
gamecut_router.include_router(production_jobs.router)
gamecut_router.include_router(channel_assets.router)
gamecut_router.include_router(analysis.router)
gamecut_router.include_router(vision_review.router)
gamecut_router.include_router(reviews.router)

__all__ = ["gamecut_router", "register_gamecut_exception_handlers"]
