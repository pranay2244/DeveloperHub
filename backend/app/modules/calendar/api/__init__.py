"""Aggregated FastAPI router for the shared Calendar module (mounted at /api/calendar)."""

from fastapi import APIRouter

from app.modules.calendar.api import events
from app.modules.calendar.api.errors import register_calendar_exception_handlers

calendar_router = APIRouter()
calendar_router.include_router(events.router)

__all__ = ["calendar_router", "register_calendar_exception_handlers"]
