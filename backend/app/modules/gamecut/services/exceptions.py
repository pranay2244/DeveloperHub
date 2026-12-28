from __future__ import annotations


class GameCutServiceError(Exception):
    """Base domain error raised by GameCut services."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFoundError(GameCutServiceError):
    """Raised when a requested GameCut record or referenced parent does not exist."""


class ConflictError(GameCutServiceError):
    """Raised when a write violates uniqueness or state integrity constraints."""


class ValidationError(GameCutServiceError):
    """Raised when a request fails domain validation rules."""
