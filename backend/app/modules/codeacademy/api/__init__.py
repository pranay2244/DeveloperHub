"""Aggregated FastAPI router for the CodeAcademy module (mounted at /api/codeacademy)."""

from fastapi import APIRouter

from app.modules.codeacademy.api import (
    content_pieces,
    production_runs,
    topics,
    workflow_templates,
    workflows,
)
from app.modules.codeacademy.api.errors import register_codeacademy_exception_handlers

codeacademy_router = APIRouter()
codeacademy_router.include_router(topics.router)
codeacademy_router.include_router(content_pieces.router)
codeacademy_router.include_router(production_runs.router)
codeacademy_router.include_router(workflow_templates.router)
codeacademy_router.include_router(workflows.router)

__all__ = ["codeacademy_router", "register_codeacademy_exception_handlers"]
