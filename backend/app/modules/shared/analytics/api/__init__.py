from fastapi import APIRouter

from app.modules.shared.analytics.api.youtube import router as youtube_router

analytics_router = APIRouter()
analytics_router.include_router(youtube_router)

__all__ = ["analytics_router"]
