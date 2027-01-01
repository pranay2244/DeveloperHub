from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import Production, ProductionJob, ProductionJobAttempt
from app.modules.gamecut.worker.ai_client import AIClient


class JobHandlerError(Exception):
    """Structured error raised by GameCut worker job handlers."""

    def __init__(
        self,
        error_code: str,
        message: str,
        *,
        exit_code: int | None = None,
        retryable: bool = True,
        metrics_json: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.exit_code = exit_code
        self.retryable = retryable
        self.metrics_json = metrics_json


@dataclass(frozen=True)
class JobContext:
    """Execution context supplied to each registered job handler."""

    db: Session
    settings: Settings
    job: ProductionJob
    attempt: ProductionJobAttempt
    production: Production | None
    worker_id: str
    command_timeout_seconds: float
    ai_client: AIClient | None = None
    youtube_client: Any = None
    session_factory: sessionmaker[Session] | None = None


@dataclass(frozen=True)
class JobExecutionResult:
    """Structured output returned by a successful job handler."""

    result_json: dict[str, Any] = field(default_factory=dict)
    metrics_json: dict[str, Any] | None = None
    log_path: str | None = None


JobHandler = Callable[[JobContext], JobExecutionResult]


class HandlerRegistry:
    """Registry mapping ProductionJob.job_type values to executable handlers."""

    def __init__(self) -> None:
        self._handlers: dict[str, JobHandler] = {}

    def register(self, job_type: str, handler: JobHandler) -> None:
        clean_type = job_type.strip().lower()
        if not clean_type:
            raise ValueError("Handler job_type cannot be empty.")
        self._handlers[clean_type] = handler

    def get(self, job_type: str) -> JobHandler | None:
        return self._handlers.get(job_type.strip().lower())

    def supported_types(self) -> tuple[str, ...]:
        return tuple(sorted(self._handlers))


def build_default_registry() -> HandlerRegistry:
    """Build the default GameCut worker registry with supported handlers."""
    from app.modules.gamecut.worker.handlers import (
        plan_handler,
        probe_handler,
        render_handler,
        thumbnail_handler,
        upload_handler,
    )

    registry = HandlerRegistry()
    registry.register("plan", plan_handler)
    registry.register("probe", probe_handler)
    registry.register("render", render_handler)
    registry.register("thumbnail", thumbnail_handler)
    registry.register("upload", upload_handler)
    return registry
