"""Standalone database-backed background worker for GameCut ProductionJobs."""

from app.modules.gamecut.worker.registry import (
    HandlerRegistry,
    JobContext,
    JobExecutionResult,
    JobHandlerError,
    build_default_registry,
)
from app.modules.gamecut.worker.runner import (
    GameCutWorker,
    WorkerPassSummary,
    claim_next_job,
    execute_claimed_job,
    record_job_heartbeat,
    recover_stale_jobs,
)

__all__ = [
    "GameCutWorker",
    "HandlerRegistry",
    "JobContext",
    "JobExecutionResult",
    "JobHandlerError",
    "WorkerPassSummary",
    "build_default_registry",
    "claim_next_job",
    "execute_claimed_job",
    "record_job_heartbeat",
    "recover_stale_jobs",
]
