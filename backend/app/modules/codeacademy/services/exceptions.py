from __future__ import annotations


class CodeAcademyServiceError(Exception):
    """Base domain error raised by CodeAcademy services."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFoundError(CodeAcademyServiceError):
    """Raised when a requested CodeAcademy record or referenced parent does not exist."""


class ConflictError(CodeAcademyServiceError):
    """Raised when a write violates uniqueness or state integrity constraints."""


class ValidationError(CodeAcademyServiceError):
    """Raised when a request fails domain validation or workflow transition rules."""
