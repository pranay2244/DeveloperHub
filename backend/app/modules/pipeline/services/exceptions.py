from __future__ import annotations


class PipelineServiceError(Exception):
    """Base exception for pipeline orchestration domain errors."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class PipelineNotFoundError(PipelineServiceError):
    """Raised when a referenced pipeline or cross-module record does not exist (404)."""


class PipelineConflictError(PipelineServiceError):
    """Raised when an orchestration action conflicts with existing linked state (409)."""


class PipelineValidationError(PipelineServiceError):
    """Raised when a pipeline precondition, approval gate, or input is invalid (422)."""


class PipelineServiceUnavailableError(PipelineServiceError):
    """Raised when a required server-side capability (such as AI) is disabled or unconfigured (503)."""


class PipelineForbiddenError(PipelineServiceError):
    """Raised when a non-human actor attempts a restricted human-only action (403)."""
